// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {RecurringVault} from "../src/RecurringVault.sol";
import {IQwapRouter} from "../src/interfaces/IQwapRouter.sol";

contract StressToken is ERC20 {
    uint8 private immutable _d;
    constructor(string memory n, uint8 d) ERC20(n, n) { _d = d; }
    function decimals() public view override returns (uint8) { return _d; }
    function mint(address to, uint256 a) external { _mint(to, a); }
}

contract StressRouter is IQwapRouter {
    address public immutable override WQMS;
    address public immutable override factory;
    mapping(address => mapping(address => uint256)) public rateE18;
    constructor(address w) { WQMS = w; factory = address(0xfac); }
    function setRate(address a, address b, uint256 r) external { rateE18[a][b] = r; }
    function getAmountsOut(uint256 amountIn, address[] calldata path) external view override returns (uint256[] memory amounts) {
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i = 0; i < path.length - 1; ++i) {
            amounts[i + 1] = (amounts[i] * rateE18[path[i]][path[i + 1]]) / 1e18;
        }
    }
    function swapExactTokensForTokens(uint256 amountIn, uint256 minOut, address[] calldata path, address to, uint256)
        external override returns (uint256[] memory amounts)
    {
        StressToken(path[0]).transferFrom(msg.sender, address(this), amountIn);
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i = 0; i < path.length - 1; ++i) {
            amounts[i + 1] = (amounts[i] * rateE18[path[i]][path[i + 1]]) / 1e18;
        }
        require(amounts[path.length - 1] >= minOut, "INSUFFICIENT_OUTPUT_AMOUNT");
        StressToken(path[path.length - 1]).mint(to, amounts[path.length - 1]);
    }
}

contract RecurringVaultStressTest is Test {
    address admin = makeAddr("admin");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address keeper = makeAddr("keeper");
    address stranger = makeAddr("stranger");
    StressToken usdc;
    StressToken wqms;
    StressRouter router;
    RecurringVault vault;

    function setUp() public {
        vm.warp(1_700_000_000);
        usdc = new StressToken("USDC", 6);
        wqms = new StressToken("WQMS", 18);
        router = new StressRouter(address(wqms));
        router.setRate(address(usdc), address(wqms), 2e30);
        address[] memory allow = new address[](2);
        allow[0] = address(usdc);
        allow[1] = address(wqms);
        vault = new RecurringVault(admin, address(router), allow);
        vm.prank(admin);
        vault.setKeeperAuthorization(keeper, true);
        usdc.mint(alice, 1_000_000e6);
        usdc.mint(bob, 1_000_000e6);
        vm.prank(alice);
        usdc.approve(address(vault), type(uint256).max);
        vm.prank(bob);
        usdc.approve(address(vault), type(uint256).max);
    }

    function _send(uint256 amt, uint256 fund) internal view returns (RecurringVault.CreatePlanParams memory p) {
        p.actionType = RecurringVault.ActionType.RecurringSend;
        p.tokenIn = address(usdc);
        p.recipient = bob;
        p.amountPerRun = amt;
        p.intervalSeconds = 60;
        p.swapPath = new address[](0);
        p.initialFunding = fund;
    }

    function _dca(uint256 amt, uint256 fund) internal view returns (RecurringVault.CreatePlanParams memory p) {
        p = _send(amt, fund);
        p.actionType = RecurringVault.ActionType.DcaSwap;
        p.recipient = address(0);
        p.tokenOut = address(wqms);
        p.maxSlippageBps = 100;
    }

    function _create(address who, RecurringVault.CreatePlanParams memory p) internal returns (uint256 id) {
        vm.prank(who);
        id = vault.createPlan(p);
    }

    function _exec(address who, uint256 id, uint256 hint) internal {
        vm.prank(who);
        vault.execute(id, hint);
    }

    // ---------- Daily cap ----------

    function test_Stress_DailyCap_ExactBoundary_86399_vs_86400() public {
        RecurringVault.CreatePlanParams memory p = _send(100e6, 1000e6);
        p.dailyCap = 100e6;
        uint256 id = _create(alice, p);
        _exec(keeper, id, 0);
        uint256 start = vault.getPlan(id).dayWindowStart;
        assertEq(start, block.timestamp);

        vm.warp(start + 86400 - 1);
        assertFalse(vault.isPlanDue(id), "still capped at 86399");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.DailyCapExceeded.selector, id, 100e6, 100e6, 100e6));
        vault.execute(id, 0);

        vm.warp(start + 86400);
        assertTrue(vault.isPlanDue(id), "reset exactly at 86400");
        _exec(keeper, id, 0);
        RecurringVault.Plan memory pl = vault.getPlan(id);
        assertEq(pl.dayWindowStart, start + 86400);
        assertEq(pl.spentInDay, 100e6);
        assertEq(pl.runsCompleted, 2);
    }

    function test_Stress_DailyCap_PartialSpendThenReset() public {
        RecurringVault.CreatePlanParams memory p = _send(100e6, 1000e6);
        p.dailyCap = 250e6; // allows 2 runs/day
        uint256 id = _create(alice, p);
        _exec(keeper, id, 0);
        skip(60);
        _exec(keeper, id, 0);
        assertEq(vault.getPlan(id).spentInDay, 200e6);
        skip(60);
        assertFalse(vault.isPlanDue(id)); // 200 + 100 > 250
        uint256 start = vault.getPlan(id).dayWindowStart;
        vm.warp(start + 86400);
        _exec(keeper, id, 0);
        assertEq(vault.getPlan(id).spentInDay, 100e6, "partial spend reset");
    }

    function testFuzz_Stress_DailyCap_RunsPerWindow(uint8 runsRaw, uint16 gapRaw) public {
        uint256 runs = bound(runsRaw, 1, 6);
        uint256 gap = bound(gapRaw, 60, 3600);
        RecurringVault.CreatePlanParams memory p = _send(10e6, 10_000e6);
        p.dailyCap = runs * 10e6;
        uint256 id = _create(alice, p);
        uint256 start = block.timestamp;
        for (uint256 i = 0; i < runs; ++i) {
            _exec(keeper, id, 0);
            vm.warp(block.timestamp + gap);
        }
        // still inside the window? runs*gap could exceed a day; only assert when inside
        if (block.timestamp < start + 86400) {
            assertFalse(vault.isPlanDue(id));
            vm.prank(keeper);
            vm.expectRevert();
            vault.execute(id, 0);
        }
        vm.warp(start + 86400);
        assertTrue(vault.isPlanDue(id));
        _exec(keeper, id, 0);
        assertEq(vault.getPlan(id).spentInDay, 10e6);
    }

    function test_Stress_DailyCap_FailedRunDoesNotConsumeCap() public {
        RecurringVault.CreatePlanParams memory p = _send(100e6, 100e6);
        p.dailyCap = 300e6;
        uint256 id = _create(alice, p);
        _exec(keeper, id, 0); // balance now 0
        skip(60);
        vm.prank(keeper);
        vm.expectRevert();
        vault.execute(id, 0);
        assertEq(vault.getPlan(id).spentInDay, 100e6, "reverted run must not count");
    }

    // ---------- Expiry ----------

    function test_Stress_Expiry_BoundaryAndZeroNeverExpires() public {
        RecurringVault.CreatePlanParams memory p = _send(10e6, 100e6);
        p.expiresAt = block.timestamp + 1000;
        uint256 id = _create(alice, p);
        vm.warp(p.expiresAt - 1);
        assertTrue(vault.isPlanDue(id));
        vm.warp(p.expiresAt);
        assertFalse(vault.isPlanDue(id), "expired exactly at expiresAt");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.PlanExpired.selector, id, p.expiresAt, block.timestamp));
        vault.execute(id, 0);

        uint256 id2 = _create(alice, _send(10e6, 100e6));
        vm.warp(block.timestamp + 3650 days);
        assertTrue(vault.isPlanDue(id2), "expiresAt == 0 never expires");
        _exec(keeper, id2, 0);
    }

    function test_Stress_Expiry_MustBeAfterFirstRun() public {
        RecurringVault.CreatePlanParams memory p = _send(10e6, 0);
        p.expiresAt = block.timestamp;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.InvalidExpiry.selector, p.expiresAt));
        vault.createPlan(p);
        p.startAt = block.timestamp + 500;
        p.expiresAt = block.timestamp + 500;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.InvalidExpiry.selector, p.expiresAt));
        vault.createPlan(p);
    }

    // ---------- maxRuns & lifecycle on finished plans ----------

    function test_Stress_MaxRunsZeroUnlimited_AndCompletedLifecycle() public {
        uint256 unl = _create(alice, _send(10e6, 50e6));
        for (uint256 i = 0; i < 5; ++i) { _exec(keeper, unl, 0); skip(60); }
        assertEq(vault.getPlan(unl).runsCompleted, 5);

        RecurringVault.CreatePlanParams memory p = _send(10e6, 50e6);
        p.maxRuns = 1;
        uint256 id = _create(alice, p);
        _exec(keeper, id, 0);
        skip(60);
        assertFalse(vault.isPlanDue(id));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.MaxRunsReached.selector, id, 1));
        vault.execute(id, 0);

        // Completed: funding is technically accepted on-chain (documented), withdraw & cancel work.
        vm.prank(alice);
        vault.fundPlan(id, 5e6);
        assertEq(vault.getPlan(id).balance, 45e6);
        vm.prank(alice);
        vault.withdrawPlan(id, 45e6);
        assertEq(vault.getPlan(id).balance, 0);

        // Completed + paused: pause allowed, resume allowed, still cannot execute.
        vm.prank(alice);
        vault.pausePlan(id);
        vm.prank(alice);
        vault.resumePlan(id);
        skip(60);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.MaxRunsReached.selector, id, 1));
        vault.execute(id, 0);
        vm.prank(alice);
        vault.cancelPlan(id);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.PlanAlreadyCancelled.selector, id));
        vault.fundPlan(id, 1e6);
    }

    function test_Stress_ExpiredAndPaused_WithdrawCancelFund() public {
        RecurringVault.CreatePlanParams memory p = _send(10e6, 50e6);
        p.expiresAt = block.timestamp + 100;
        uint256 id = _create(alice, p);
        vm.prank(alice);
        vault.pausePlan(id);
        vm.warp(p.expiresAt + 1);
        vm.prank(alice);
        vault.fundPlan(id, 1e6); // allowed on-chain
        vm.prank(alice);
        vault.withdrawPlan(id, 51e6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.NotPlanOwner.selector, id, bob));
        vault.withdrawPlan(id, 1);
        vm.prank(alice);
        vault.cancelPlan(id);
    }

    // ---------- DCA authorization & slippage ----------

    function test_Stress_Dca_AuthorizationMatrix() public {
        uint256 id = _create(alice, _dca(10e6, 100e6));
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.DcaExecutorNotAuthorized.selector, id, stranger));
        vault.execute(id, 1);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.DcaExecutorNotAuthorized.selector, id, bob));
        vault.execute(id, 1);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.MissingMinAmountOutHint.selector, id));
        vault.execute(id, 0);

        // revoked keeper loses access
        vm.prank(admin);
        vault.setKeeperAuthorization(keeper, false);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.DcaExecutorNotAuthorized.selector, id, keeper));
        vault.execute(id, 1e18);
        vm.prank(admin);
        vault.setKeeperAuthorization(keeper, true);

        _exec(keeper, id, 19e18); // quote 20 WQMS, 1% floor 19.8 -> hint lower, ok
        assertEq(vault.getPlan(id).runsCompleted, 1);
        skip(60);
        _exec(alice, id, 0); // owner may run with zero hint
        assertEq(vault.getPlan(id).runsCompleted, 2);
        skip(60);
        vm.prank(keeper);
        vm.expectRevert();
        vault.execute(id, 25e18); // hint above achievable output
    }

    function testFuzz_Stress_Dca_HintNeverWeakensFloor(uint256 hint) public {
        uint256 id = _create(alice, _dca(10e6, 100e6));
        hint = bound(hint, 1, 20e18);
        uint256 before = wqms.balanceOf(alice);
        _exec(keeper, id, hint);
        uint256 got = wqms.balanceOf(alice) - before;
        assertGe(got, 198 * 1e17 / 10, "never below 1% floor of 20 WQMS");
        assertGe(got, hint);
    }

    function test_Stress_Dca_ZeroMinOutReverts() public {
        router.setRate(address(usdc), address(wqms), 1); // dust quote
        uint256 id = _create(alice, _dca(1, 100));
        vm.prank(alice);
        vm.expectRevert(RecurringVault.ZeroMinAmountOut.selector);
        vault.execute(id, 0);
    }

    // ---------- Global vs per-plan pause ----------

    function test_Stress_GlobalPause_vs_PlanPause() public {
        uint256 a = _create(alice, _send(10e6, 50e6));
        uint256 b = _create(alice, _send(10e6, 50e6));
        vm.prank(alice);
        vault.pausePlan(b);

        vm.prank(stranger);
        vm.expectRevert();
        vault.pause();
        vm.prank(admin);
        vault.pause();

        assertFalse(vault.isPlanDue(a));
        vm.prank(keeper);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.execute(a, 0);
        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.fundPlan(a, 1e6);
        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.resumePlan(b);
        vm.prank(alice);
        vault.pausePlan(a); // per-plan pause still allowed
        vm.prank(alice);
        vault.withdrawPlan(a, 1e6);

        vm.prank(admin);
        vault.unpause();
        vm.prank(alice);
        vault.resumePlan(a);
        vm.prank(alice);
        vault.resumePlan(b);
        assertTrue(vault.isPlanDue(a));
        assertTrue(vault.isPlanDue(b));
        _exec(keeper, a, 0);
        _exec(keeper, b, 0);
    }

    // ---------- Accounting invariants across plans sharing a token ----------

    function testFuzz_Stress_SharedTokenAccounting(uint8[6] memory ops, uint96[6] memory amts) public {
        uint256 a = _create(alice, _send(10e6, 100e6));
        RecurringVault.CreatePlanParams memory pb = _send(5e6, 60e6);
        pb.recipient = alice;
        uint256 b = _create(bob, pb);
        uint256 c = _create(alice, _dca(7e6, 70e6));

        for (uint256 i = 0; i < 6; ++i) {
            uint256 target = [a, b, c][ops[i] % 3];
            address owner = vault.getPlan(target).owner;
            uint256 amt = bound(amts[i], 1, 30e6);
            uint8 op = (ops[i] / 3) % 4;
            if (op == 0) {
                vm.prank(owner);
                try vault.fundPlan(target, amt) {} catch {}
            } else if (op == 1) {
                vm.prank(owner);
                try vault.withdrawPlan(target, amt) {} catch {}
            } else if (op == 2) {
                vm.prank(keeper);
                try vault.execute(target, 0) {} catch {}
            } else {
                vm.prank(owner);
                try vault.cancelPlan(target) {} catch {}
            }
            skip(61);
            uint256 sum = vault.getPlan(a).balance + vault.getPlan(b).balance + vault.getPlan(c).balance;
            assertEq(usdc.balanceOf(address(vault)), sum, "vault token balance == sum of plan balances");
        }
    }
}
