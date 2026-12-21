// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {RecurringVault} from "../src/RecurringVault.sol";
import {IQwapRouter} from "../src/interfaces/IQwapRouter.sol";

contract MockERC20 is ERC20 {
    uint8 private immutable _decimals;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _decimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract FeeOnTransferERC20 is ERC20 {
    uint256 public immutable feeBps;

    constructor(uint256 feeBps_) ERC20("FeeToken", "FEE") {
        feeBps = feeBps_;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && feeBps > 0) {
            uint256 fee = (value * feeBps) / 10_000;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

contract ReentrantERC20 is ERC20 {
    RecurringVault public targetVault;
    uint256 public attackPlanId;
    bool public attackWithdraw;

    constructor() ERC20("ReentrantToken", "REENT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function armWithdrawAttack(RecurringVault vault_, uint256 planId_) external {
        targetVault = vault_;
        attackPlanId = planId_;
        attackWithdraw = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (attackWithdraw && from == address(targetVault)) {
            attackWithdraw = false;
            targetVault.withdrawPlan(attackPlanId, value);
        }
    }
}

contract MockQwapRouter is IQwapRouter {
    address public immutable override WQMS;
    address public immutable override factory;

    // rate[tokenIn][tokenOut] = amountOut per 1e18 amountIn
    mapping(address => mapping(address => uint256)) public rateE18;
    // actualOutputBps: 10000 = matches quote, <10000 simulates execution slippage
    uint256 public actualOutputBps = 10_000;
    // If true, bypass router's own amountOutMin check to test vault's defense-in-depth check
    bool public skipRouterMinOutCheck;

    // Reentrancy attack hook
    bool public reenterExecute;
    RecurringVault public reenterVault;
    uint256 public reenterPlanId;

    constructor(address wqms_, address factory_) {
        WQMS = wqms_;
        factory = factory_;
    }

    function setRate(address tokenIn, address tokenOut, uint256 outPer1e18) external {
        rateE18[tokenIn][tokenOut] = outPer1e18;
    }

    function setActualOutputBps(uint256 bps) external {
        actualOutputBps = bps;
    }

    function setSkipRouterMinOutCheck(bool skip) external {
        skipRouterMinOutCheck = skip;
    }

    function armReenterExecute(RecurringVault vault_, uint256 planId_) external {
        reenterVault = vault_;
        reenterPlanId = planId_;
        reenterExecute = true;
    }

    function getAmountsOut(uint256 amountIn, address[] calldata path)
        external
        view
        override
        returns (uint256[] memory amounts)
    {
        require(path.length >= 2, "INVALID_PATH");
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i = 0; i < path.length - 1; ++i) {
            uint256 rate = rateE18[path[i]][path[i + 1]];
            require(rate > 0, "NO_PAIR");
            amounts[i + 1] = (amounts[i] * rate) / 1e18;
        }
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external override returns (uint256[] memory amounts) {
        require(deadline >= block.timestamp, "EXPIRED");
        require(path.length >= 2, "INVALID_PATH");

        if (reenterExecute) {
            reenterExecute = false;
            reenterVault.execute(reenterPlanId, 1);
        }

        IERC20(path[0]).transferFrom(msg.sender, address(this), amountIn);

        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i = 0; i < path.length - 1; ++i) {
            uint256 rate = rateE18[path[i]][path[i + 1]];
            require(rate > 0, "NO_PAIR");
            amounts[i + 1] = (amounts[i] * rate) / 1e18;
        }

        uint256 finalOut = (amounts[path.length - 1] * actualOutputBps) / 10_000;
        amounts[path.length - 1] = finalOut;

        if (!skipRouterMinOutCheck) {
            require(finalOut >= amountOutMin, "INSUFFICIENT_OUTPUT_AMOUNT");
        }

        MockERC20(path[path.length - 1]).mint(to, finalOut);
    }
}

/// @notice Simulates a PQAccountV2.2 ERC-4337 smart account executing calls as msg.sender.
contract MockPQAccount {
    function executeCall(address target, uint256 value, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }
}

contract RecurringVaultTest is Test {
    address internal admin = makeAddr("admin");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal keeper = makeAddr("keeper");
    address internal stranger = makeAddr("stranger");

    MockERC20 internal wqms;
    MockERC20 internal usdc;
    MockERC20 internal weth;
    MockERC20 internal unlisted;
    MockQwapRouter internal router;
    RecurringVault internal vault;
    MockPQAccount internal pqAccount;

    function setUp() public {
        vm.warp(1_700_000_000);

        wqms = new MockERC20("Wrapped QMS", "WQMS", 18);
        usdc = new MockERC20("USD Coin", "USDC", 6);
        weth = new MockERC20("Wrapped Ether", "WETH", 18);
        unlisted = new MockERC20("Unlisted", "UNL", 18);

        router = new MockQwapRouter(address(wqms), makeAddr("qwapFactory"));
        // 1 USDC (1e6) -> 2 WQMS (2e18): rate = 2e18 * 1e18 / 1e6 = 2e30
        router.setRate(address(usdc), address(wqms), 2e30);
        // 1 WQMS (1e18) -> 0.0002 WETH (2e14): rate = 2e14
        router.setRate(address(wqms), address(weth), 2e14);
        // 1 WQMS (1e18) -> 0.5 USDC (5e5): rate = 5e5
        router.setRate(address(wqms), address(usdc), 5e5);

        address[] memory allowlist = new address[](3);
        allowlist[0] = address(wqms);
        allowlist[1] = address(usdc);
        allowlist[2] = address(weth);

        vault = new RecurringVault(admin, address(router), allowlist);
        vm.prank(admin);
        vault.setKeeperAuthorization(keeper, true);
        pqAccount = new MockPQAccount();

        usdc.mint(alice, 10_000e6);
        wqms.mint(alice, 10_000e18);
        usdc.mint(address(pqAccount), 10_000e6);
    }

    function _defaultDcaParams(uint256 amountPerRun, uint256 initialFunding)
        internal
        view
        returns (RecurringVault.CreatePlanParams memory)
    {
        return RecurringVault.CreatePlanParams({
            actionType: RecurringVault.ActionType.DcaSwap,
            tokenIn: address(usdc),
            tokenOut: address(wqms),
            recipient: address(0),
            amountPerRun: amountPerRun,
            intervalSeconds: 300,
            startAt: 0,
            maxRuns: 0,
            expiresAt: 0,
            maxSlippageBps: 100, // 1%
            dailyCap: 0,
            swapPath: new address[](0),
            initialFunding: initialFunding
        });
    }

    function _defaultSendParams(uint256 amountPerRun, uint256 initialFunding)
        internal
        view
        returns (RecurringVault.CreatePlanParams memory)
    {
        return RecurringVault.CreatePlanParams({
            actionType: RecurringVault.ActionType.RecurringSend,
            tokenIn: address(usdc),
            tokenOut: address(0),
            recipient: bob,
            amountPerRun: amountPerRun,
            intervalSeconds: 300,
            startAt: 0,
            maxRuns: 0,
            expiresAt: 0,
            maxSlippageBps: 0,
            dailyCap: 0,
            swapPath: new address[](0),
            initialFunding: initialFunding
        });
    }

    function test_DcaSwap_DirectPair_HappyPath() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 500e6);
        uint256 planId = vault.createPlan(_defaultDcaParams(100e6, 500e6));
        vm.stopPrank();

        assertTrue(vault.isPlanDue(planId));
        uint256 aliceWqmsBefore = wqms.balanceOf(alice);

        vm.prank(keeper);
        uint256 amountOut = vault.execute(planId, 1);

        // 100 USDC -> 200 WQMS
        assertEq(amountOut, 200e18);
        assertEq(wqms.balanceOf(alice) - aliceWqmsBefore, 200e18);
        assertEq(usdc.allowance(address(vault), address(router)), 0);

        RecurringVault.Plan memory plan = vault.getPlan(planId);
        assertEq(plan.balance, 400e6);
        assertEq(plan.runsCompleted, 1);
        assertEq(plan.nextRunAt, block.timestamp + 300);
        assertFalse(vault.isPlanDue(planId));
    }

    function test_DcaSwap_TwoHopViaWqms() public {
        address[] memory path = new address[](3);
        path[0] = address(usdc);
        path[1] = address(wqms);
        path[2] = address(weth);

        RecurringVault.CreatePlanParams memory params = _defaultDcaParams(100e6, 300e6);
        params.tokenOut = address(weth);
        params.swapPath = path;

        vm.startPrank(alice);
        usdc.approve(address(vault), 300e6);
        uint256 planId = vault.createPlan(params);
        vm.stopPrank();

        address[] memory storedPath = vault.getPlanSwapPath(planId);
        assertEq(storedPath.length, 3);
        assertEq(storedPath[0], address(usdc));
        assertEq(storedPath[1], address(wqms));
        assertEq(storedPath[2], address(weth));

        vm.prank(keeper);
        uint256 amountOut = vault.execute(planId, 1);

        // 100 USDC -> 200 WQMS -> 0.04 WETH (4e16)
        assertEq(amountOut, 4e16);
        assertEq(weth.balanceOf(alice), 4e16);
    }

    function test_RecurringSend_HappyPath() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 250e6);
        uint256 planId = vault.createPlan(_defaultSendParams(50e6, 250e6));
        vm.stopPrank();

        uint256 bobBefore = usdc.balanceOf(bob);

        vm.prank(keeper);
        uint256 sent = vault.execute(planId, 0);

        assertEq(sent, 50e6);
        assertEq(usdc.balanceOf(bob) - bobBefore, 50e6);
        assertEq(vault.getPlan(planId).balance, 200e6);
        assertEq(vault.getPlan(planId).runsCompleted, 1);
    }

    function test_SmartContractOwner_PQAccountSimulation() public {
        // PQAccount approves and creates+funds a plan in minimal UserOps
        pqAccount.executeCall(
            address(usdc), 0, abi.encodeCall(IERC20.approve, (address(vault), 400e6))
        );

        bytes memory createRet = pqAccount.executeCall(
            address(vault), 0, abi.encodeCall(RecurringVault.createPlan, (_defaultDcaParams(100e6, 400e6)))
        );
        uint256 planId = abi.decode(createRet, (uint256));

        assertEq(vault.getPlan(planId).owner, address(pqAccount));
        assertEq(vault.getOwnerPlanIds(address(pqAccount)).length, 1);

        // Permissionless keeper executes while PQAccount burns 0 LMS leaves
        vm.prank(keeper);
        uint256 out = vault.execute(planId, 1);
        assertEq(out, 200e18);
        assertEq(wqms.balanceOf(address(pqAccount)), 200e18);

        // PQAccount pauses, withdraws partial, then cancels and receives remaining balance
        pqAccount.executeCall(address(vault), 0, abi.encodeCall(RecurringVault.pausePlan, (planId)));
        assertEq(uint256(vault.getPlan(planId).status), uint256(RecurringVault.PlanStatus.Paused));

        uint256 pqUsdcBefore = usdc.balanceOf(address(pqAccount));
        pqAccount.executeCall(address(vault), 0, abi.encodeCall(RecurringVault.withdrawPlan, (planId, 100e6)));
        assertEq(usdc.balanceOf(address(pqAccount)) - pqUsdcBefore, 100e6);
        assertEq(vault.getPlan(planId).balance, 200e6);

        pqAccount.executeCall(address(vault), 0, abi.encodeCall(RecurringVault.cancelPlan, (planId)));
        assertEq(usdc.balanceOf(address(pqAccount)) - pqUsdcBefore, 300e6);
        assertEq(vault.getPlan(planId).balance, 0);
        assertEq(uint256(vault.getPlan(planId).status), uint256(RecurringVault.PlanStatus.Cancelled));
    }

    function test_FeeOnTransfer_CreditsExactDelta() public {
        FeeOnTransferERC20 feeToken = new FeeOnTransferERC20(500); // 5% fee
        vm.prank(admin);
        vault.setTokenAllowlist(address(feeToken), true);

        feeToken.mint(alice, 1000e18);

        RecurringVault.CreatePlanParams memory params = _defaultSendParams(100e18, 0);
        params.tokenIn = address(feeToken);

        vm.startPrank(alice);
        uint256 planId = vault.createPlan(params);
        feeToken.approve(address(vault), 1000e18);
        vault.fundPlan(planId, 1000e18);
        vm.stopPrank();

        // 5% fee taken on transferFrom => vault received 950e18
        assertEq(vault.getPlan(planId).balance, 950e18);
    }

    function test_KeeperCannotMutateOrWithdrawPlan() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 300e6);
        uint256 planId = vault.createPlan(_defaultSendParams(100e6, 300e6));
        vm.stopPrank();

        vm.startPrank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.NotPlanOwner.selector, planId, keeper));
        vault.pausePlan(planId);

        vm.expectRevert(abi.encodeWithSelector(RecurringVault.NotPlanOwner.selector, planId, keeper));
        vault.cancelPlan(planId);

        vm.expectRevert(abi.encodeWithSelector(RecurringVault.NotPlanOwner.selector, planId, keeper));
        vault.withdrawPlan(planId, 100e6);

        vm.expectRevert(abi.encodeWithSelector(RecurringVault.NotPlanOwner.selector, planId, keeper));
        vault.fundPlan(planId, 100e6);
        vm.stopPrank();
    }

    function test_DoubleExecutionBlocked_SameBlockAndBeforeInterval() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 500e6);
        uint256 planId = vault.createPlan(_defaultDcaParams(100e6, 500e6));
        vm.stopPrank();

        vm.prank(keeper);
        vault.execute(planId, 1);

        uint256 expectedNext = block.timestamp + 300;

        // Same block revert
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.PlanNotDue.selector, planId, expectedNext, block.timestamp));
        vault.execute(planId, 1);

        // 299 seconds later still reverts
        skip(299);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.PlanNotDue.selector, planId, expectedNext, block.timestamp));
        vault.execute(planId, 1);

        // Long downtime (10 intervals late): executes ONCE and advances strictly to block.timestamp + interval
        skip(3001);
        vm.prank(keeper);
        vault.execute(planId, 1);

        uint256 newNext = block.timestamp + 300;
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.PlanNotDue.selector, planId, newNext, block.timestamp));
        vault.execute(planId, 1);
    }

    function test_SlippageReverts_OnChainFloorAndKeeperHint() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 500e6);
        // maxSlippageBps = 100 (1%): expected 200 WQMS => onChainMinOut = 198 WQMS
        uint256 planId = vault.createPlan(_defaultDcaParams(100e6, 500e6));
        vm.stopPrank();

        // Case 1: Router delivers 98% (196 WQMS < 198 WQMS) => reverts even if keeper passes low hint=1
        router.setActualOutputBps(9800);
        vm.prank(keeper);
        vm.expectRevert(bytes("INSUFFICIENT_OUTPUT_AMOUNT"));
        vault.execute(planId, 1);

        // Case 2: Defense-in-depth check in vault even if router skipped minOut check
        router.setSkipRouterMinOutCheck(true);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.SlippageExceeded.selector, 196e18, 198e18));
        vault.execute(planId, 1);

        // Case 3: Router delivers 99.5% (199 WQMS >= 198), but keeper passes stricter hint = 199.5 WQMS
        router.setActualOutputBps(9950);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.SlippageExceeded.selector, 199e18, 1995e17));
        vault.execute(planId, 1995e17);

        // Case 4: Within slippage floor (199 WQMS >= 198 WQMS) succeeds
        router.setSkipRouterMinOutCheck(false);
        vm.prank(keeper);
        uint256 out = vault.execute(planId, 198e18);
        assertEq(out, 199e18);
    }

    function test_DailyCap_EnforcedAndResetsAfter24h() public {
        RecurringVault.CreatePlanParams memory params = _defaultSendParams(100e6, 500e6);
        params.intervalSeconds = 60;
        params.dailyCap = 200e6;

        vm.startPrank(alice);
        usdc.approve(address(vault), 500e6);
        uint256 planId = vault.createPlan(params);
        vm.stopPrank();

        // Run 1: spentInDay = 100
        vm.prank(keeper);
        vault.execute(planId, 0);

        // Run 2 after 60s: spentInDay = 200
        skip(60);
        vm.prank(keeper);
        vault.execute(planId, 0);

        // Run 3 after another 60s: exceeds 200 dailyCap
        skip(60);
        assertFalse(vault.isPlanDue(planId));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.DailyCapExceeded.selector, planId, 200e6, 100e6, 200e6));
        vault.execute(planId, 0);

        // After 24h from dayWindowStart: window resets and run succeeds
        skip(1 days);
        assertTrue(vault.isPlanDue(planId));
        vm.prank(keeper);
        vault.execute(planId, 0);
        assertEq(vault.getPlan(planId).runsCompleted, 3);
        assertEq(vault.getPlan(planId).spentInDay, 100e6);
    }

    function test_MaxRuns_And_ExpiresAt_Enforced() public {
        // Max runs = 2
        RecurringVault.CreatePlanParams memory params = _defaultSendParams(50e6, 500e6);
        params.maxRuns = 2;
        params.intervalSeconds = 60;

        vm.startPrank(alice);
        usdc.approve(address(vault), 500e6);
        uint256 planId = vault.createPlan(params);
        vm.stopPrank();

        vm.prank(keeper);
        vault.execute(planId, 0);

        skip(60);
        vm.prank(keeper);
        vault.execute(planId, 0);

        skip(60);
        assertFalse(vault.isPlanDue(planId));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.MaxRunsReached.selector, planId, 2));
        vault.execute(planId, 0);

        // Expiry check
        RecurringVault.CreatePlanParams memory expParams = _defaultSendParams(50e6, 200e6);
        expParams.expiresAt = block.timestamp + 120;
        expParams.intervalSeconds = 60;

        vm.startPrank(alice);
        usdc.approve(address(vault), 200e6);
        uint256 expPlanId = vault.createPlan(expParams);
        vm.stopPrank();

        vm.warp(expParams.expiresAt);
        assertFalse(vault.isPlanDue(expPlanId));
        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(RecurringVault.PlanExpired.selector, expPlanId, expParams.expiresAt, block.timestamp)
        );
        vault.execute(expPlanId, 0);
    }

    function test_InsufficientBalance_Reverts() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 150e6);
        uint256 planId = vault.createPlan(_defaultSendParams(100e6, 150e6));
        vm.stopPrank();

        vm.prank(keeper);
        vault.execute(planId, 0);

        skip(300);
        assertFalse(vault.isPlanDue(planId));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.InsufficientPlanBalance.selector, planId, 50e6, 100e6));
        vault.execute(planId, 0);
    }

    function test_Reentrancy_ExecuteAndWithdrawBlocked() public {
        // 1. Reentrancy into execute() via malicious router
        vm.startPrank(alice);
        usdc.approve(address(vault), 500e6);
        uint256 planId = vault.createPlan(_defaultDcaParams(100e6, 500e6));
        vm.stopPrank();

        router.armReenterExecute(vault, planId);
        vm.prank(keeper);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vault.execute(planId, 1);

        // 2. Reentrancy into withdrawPlan() via malicious ERC20
        ReentrantERC20 badToken = new ReentrantERC20();
        vm.prank(admin);
        vault.setTokenAllowlist(address(badToken), true);
        badToken.mint(alice, 500e18);

        RecurringVault.CreatePlanParams memory params = _defaultSendParams(100e18, 500e18);
        params.tokenIn = address(badToken);

        vm.startPrank(alice);
        badToken.approve(address(vault), 500e18);
        uint256 badPlanId = vault.createPlan(params);
        badToken.armWithdrawAttack(vault, badPlanId);

        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vault.withdrawPlan(badPlanId, 100e18);
        vm.stopPrank();
    }

    function test_WithdrawAndCancelAlwaysWork_WhenPlanPausedAndGlobalPaused() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 600e6);
        uint256 planA = vault.createPlan(_defaultSendParams(100e6, 300e6));
        uint256 planB = vault.createPlan(_defaultSendParams(100e6, 300e6));
        vault.pausePlan(planA);
        vm.stopPrank();

        // Global emergency pause by admin
        vm.prank(admin);
        vault.pause();

        // Keeper cannot execute while global paused
        vm.prank(keeper);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.execute(planB, 0);

        // Alice can STILL withdraw from paused planA while global vault is paused
        uint256 aliceBefore = usdc.balanceOf(alice);
        vm.startPrank(alice);
        vault.withdrawPlan(planA, 150e6);
        assertEq(usdc.balanceOf(alice) - aliceBefore, 150e6);
        assertEq(vault.getPlan(planA).balance, 150e6);

        // Alice can STILL cancel paused planA and active planB while global vault is paused
        vault.cancelPlan(planA);
        vault.cancelPlan(planB);
        vm.stopPrank();

        assertEq(usdc.balanceOf(alice) - aliceBefore, 600e6);
        assertEq(vault.getPlan(planA).balance, 0);
        assertEq(vault.getPlan(planB).balance, 0);
        assertEq(uint256(vault.getPlan(planA).status), uint256(RecurringVault.PlanStatus.Cancelled));
        assertEq(uint256(vault.getPlan(planB).status), uint256(RecurringVault.PlanStatus.Cancelled));
    }

    function test_CreatePlan_ValidationAndNonAllowlistedTokenRejected() public {
        vm.startPrank(alice);

        // Unlisted tokenIn
        RecurringVault.CreatePlanParams memory p1 = _defaultDcaParams(100e6, 0);
        p1.tokenIn = address(unlisted);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.TokenNotAllowlisted.selector, address(unlisted)));
        vault.createPlan(p1);

        // Unlisted tokenOut
        RecurringVault.CreatePlanParams memory p2 = _defaultDcaParams(100e6, 0);
        p2.tokenOut = address(unlisted);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.TokenNotAllowlisted.selector, address(unlisted)));
        vault.createPlan(p2);

        // Interval < 60s
        RecurringVault.CreatePlanParams memory p3 = _defaultDcaParams(100e6, 0);
        p3.intervalSeconds = 59;
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.InvalidInterval.selector, 59));
        vault.createPlan(p3);

        // Slippage out of bounds
        RecurringVault.CreatePlanParams memory p4 = _defaultDcaParams(100e6, 0);
        p4.maxSlippageBps = 1001;
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.InvalidSlippageBps.selector, 1001));
        vault.createPlan(p4);

        // Daily cap < amountPerRun
        RecurringVault.CreatePlanParams memory p5 = _defaultDcaParams(100e6, 0);
        p5.dailyCap = 50e6;
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.InvalidDailyCap.selector, 50e6, 100e6));
        vault.createPlan(p5);

        // Invalid 3-hop path (middle hop is not WQMS)
        address[] memory badPath = new address[](3);
        badPath[0] = address(usdc);
        badPath[1] = address(weth);
        badPath[2] = address(wqms);
        RecurringVault.CreatePlanParams memory p6 = _defaultDcaParams(100e6, 0);
        p6.swapPath = badPath;
        vm.expectRevert(RecurringVault.InvalidSwapPath.selector);
        vault.createPlan(p6);

        // RecurringSend to address(0) or vault itself
        RecurringVault.CreatePlanParams memory p7 = _defaultSendParams(100e6, 0);
        p7.recipient = address(0);
        vm.expectRevert(RecurringVault.InvalidRecipient.selector);
        vault.createPlan(p7);

        p7.recipient = address(vault);
        vm.expectRevert(RecurringVault.InvalidRecipient.selector);
        vault.createPlan(p7);

        vm.stopPrank();
    }

    function test_AdminAccessControl_AndTwoStepOwnership() public {
        vm.prank(stranger);
        vm.expectRevert();
        vault.pause();

        vm.prank(stranger);
        vm.expectRevert();
        vault.setTokenAllowlist(address(unlisted), true);

        address newAdmin = makeAddr("newAdmin");
        vm.prank(admin);
        vault.transferOwnership(newAdmin);
        assertEq(vault.owner(), admin);

        vm.prank(newAdmin);
        vault.acceptOwnership();
        assertEq(vault.owner(), newAdmin);
    }

    function test_ZeroMinAmountOut_Reverts() public {
        // Set rate so tiny amountIn yields expectedOut == 0
        router.setRate(address(usdc), address(wqms), 1);

        vm.startPrank(alice);
        usdc.approve(address(vault), 100);
        uint256 planId = vault.createPlan(_defaultDcaParams(10, 100));
        vm.stopPrank();

        vm.prank(keeper);
        vm.expectRevert(RecurringVault.ZeroMinAmountOut.selector);
        vault.execute(planId, 1);
    }

    function test_PauseAndResume_BlocksExecutionWhilePausedAndResetsStaleNextRun() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 300e6);
        uint256 planId = vault.createPlan(_defaultSendParams(100e6, 300e6));
        vault.pausePlan(planId);
        vm.stopPrank();

        assertFalse(vault.isPlanDue(planId));
        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(RecurringVault.PlanNotActive.selector, planId, RecurringVault.PlanStatus.Paused)
        );
        vault.execute(planId, 0);

        skip(3600);
        uint256 resumedAt = vm.getBlockTimestamp();

        vm.prank(alice);
        vault.resumePlan(planId);

        assertEq(vault.getPlan(planId).nextRunAt, resumedAt);
        assertTrue(vault.isPlanDue(planId));

        vm.prank(keeper);
        vault.execute(planId, 0);
        assertEq(vault.getPlan(planId).runsCompleted, 1);
    }

    // -------------------------------------------------------------------------
    // BH14-01: DCA Keeper Authorization & Nonzero Hint Guard
    // -------------------------------------------------------------------------

    function test_DcaExecute_RevertsForUnauthorizedCaller() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 200e6);
        uint256 planId = vault.createPlan(_defaultDcaParams(100e6, 200e6));
        vm.stopPrank();

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.DcaExecutorNotAuthorized.selector, planId, stranger));
        vault.execute(planId, 198e18);
    }

    function test_DcaExecute_RevertsWhenAuthorizedKeeperPassesZeroHint() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 200e6);
        uint256 planId = vault.createPlan(_defaultDcaParams(100e6, 200e6));
        vm.stopPrank();

        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.MissingMinAmountOutHint.selector, planId));
        vault.execute(planId, 0);
    }

    function test_DcaExecute_AllowsPlanOwnerDirectlyWithOrWithoutHint() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 200e6);
        uint256 planId = vault.createPlan(_defaultDcaParams(100e6, 200e6));
        uint256 out = vault.execute(planId, 0);
        vm.stopPrank();

        assertEq(out, 200e18);
        assertEq(vault.getPlan(planId).runsCompleted, 1);
    }

    function test_SetKeeperAuthorization_OnlyOwnerAndRejectsZeroAddress() public {
        vm.prank(stranger);
        vm.expectRevert();
        vault.setKeeperAuthorization(stranger, true);

        vm.prank(admin);
        vm.expectRevert(RecurringVault.ZeroAddress.selector);
        vault.setKeeperAuthorization(address(0), true);

        vm.prank(admin);
        vault.setKeeperAuthorization(keeper, false);
        assertFalse(vault.authorizedKeepers(keeper));
    }

    function test_RecurringSend_RemainsPermissionlessWithZeroHint() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 200e6);
        uint256 planId = vault.createPlan(_defaultSendParams(100e6, 200e6));
        vm.stopPrank();

        vm.prank(stranger);
        uint256 sent = vault.execute(planId, 0);
        assertEq(sent, 100e6);
        assertEq(usdc.balanceOf(bob), 100e6);
    }
}
