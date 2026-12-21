// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

// BH14 W1 regression: permissionless execute() lets anyone pass minAmountOutHint = 0 (or 1),
// so the DCA slippage floor is derived only from the live spot quote, which the caller can
// move in the same block. Invariant: a DCA run must not fill worse than the plan's
// maxSlippageBps below the pre-manipulation market price when the run is triggered by a third party
// during a sandwich. FAILS on 137b4f1, PASSES with w1-dca-spot-sandwich.patch.

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RecurringVault} from "../src/RecurringVault.sol";
import {IQwapRouter} from "../src/interfaces/IQwapRouter.sol";

contract W1Tok is ERC20 {
    uint8 private immutable d;
    constructor(string memory s, uint8 d_) ERC20(s, s) { d = d_; }
    function decimals() public view override returns (uint8) { return d; }
    function mint(address to, uint256 a) external { _mint(to, a); }
}

contract W1Amm is IQwapRouter {
    address public immutable override WQMS;
    address public immutable override factory = address(0xFAC);
    mapping(bytes32 => uint256) public r;
    constructor(address w) { WQMS = w; }
    function _k(address a, address b) internal pure returns (bytes32) { return keccak256(abi.encode(a, b)); }
    function reserve(address a, address b) external view returns (uint256) { return r[_k(a, b)]; }
    function addLiquidity(address a, address b, uint256 aa, uint256 bb) external {
        IERC20(a).transferFrom(msg.sender, address(this), aa);
        IERC20(b).transferFrom(msg.sender, address(this), bb);
        r[_k(a, b)] += aa; r[_k(b, a)] += bb;
    }
    function _get(uint256 amtIn, address a, address b) internal view returns (uint256) {
        uint256 rin = r[_k(a, b)]; uint256 rout = r[_k(b, a)];
        uint256 f = amtIn * 997;
        return (f * rout) / (rin * 1000 + f);
    }
    function swapIn(address a, address b, uint256 amtIn, address to) external returns (uint256 out) {
        IERC20(a).transferFrom(msg.sender, address(this), amtIn);
        out = _get(amtIn, a, b);
        r[_k(a, b)] += amtIn; r[_k(b, a)] -= out;
        IERC20(b).transfer(to, out);
    }
    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory amounts) {
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i; i < path.length - 1; ++i) amounts[i + 1] = _get(amounts[i], path[i], path[i + 1]);
    }
    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external returns (uint256[] memory amounts)
    {
        require(deadline >= block.timestamp, "EXPIRED");
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        IERC20(path[0]).transferFrom(msg.sender, address(this), amountIn);
        for (uint256 i; i < path.length - 1; ++i) {
            uint256 o = _get(amounts[i], path[i], path[i + 1]);
            r[_k(path[i], path[i + 1])] += amounts[i];
            r[_k(path[i + 1], path[i])] -= o;
            amounts[i + 1] = o;
            IERC20(path[i + 1]).transfer(i == path.length - 2 ? to : address(this), o);
        }
        require(amounts[path.length - 1] >= amountOutMin, "INSUFFICIENT_OUTPUT_AMOUNT");
    }
}

contract W1DcaSpotSandwichTest is Test {
    address admin = makeAddr("admin");
    address alice = makeAddr("alice");
    address keeper = makeAddr("keeper");
    address attacker = makeAddr("attacker");
    W1Tok wqms; W1Tok usdc; W1Amm router; RecurringVault vault;
    uint256 planId;

    function setUp() public {
        vm.warp(1_700_000_000);
        wqms = new W1Tok("WQMS", 18);
        usdc = new W1Tok("USDC", 6);
        router = new W1Amm(address(wqms));
        address lp = makeAddr("lp");
        usdc.mint(lp, 1_000_000e6); wqms.mint(lp, 2_000_000e18);
        vm.startPrank(lp);
        usdc.approve(address(router), type(uint256).max); wqms.approve(address(router), type(uint256).max);
        router.addLiquidity(address(usdc), address(wqms), 1_000_000e6, 2_000_000e18);
        vm.stopPrank();

        address[] memory al = new address[](2); al[0] = address(wqms); al[1] = address(usdc);
        vault = new RecurringVault(admin, address(router), al);

        usdc.mint(alice, 20_000e6);
        usdc.mint(attacker, 10_000_000e6);
        wqms.mint(attacker, 10_000_000e18);

        RecurringVault.CreatePlanParams memory p = RecurringVault.CreatePlanParams({
            actionType: RecurringVault.ActionType.DcaSwap,
            tokenIn: address(usdc), tokenOut: address(wqms), recipient: address(0),
            amountPerRun: 10_000e6, intervalSeconds: 3600, startAt: 0, maxRuns: 0, expiresAt: 0,
            maxSlippageBps: 100, dailyCap: 0, swapPath: new address[](0), initialFunding: 20_000e6
        });
        vm.startPrank(alice);
        usdc.approve(address(vault), 20_000e6);
        planId = vault.createPlan(p);
        vm.stopPrank();
    }

    function _fair() internal view returns (uint256) {
        address[] memory p = new address[](2); p[0] = address(usdc); p[1] = address(wqms);
        return router.getAmountsOut(10_000e6, p)[1];
    }

    /// Control: the plan owner triggers the run with no manipulation -> full output.
    function test_Control_HonestExecutionUnaffected() public {
        uint256 fair = _fair();
        vm.prank(alice);
        uint256 out = vault.execute(planId, fair * 9900 / 10000);
        assertApproxEqRel(out, fair, 0.001e18);
    }

    /// Third party front-runs with a large buy, triggers the due DCA run itself with hint 0 or 1, back-runs.
    function test_ThirdPartySandwichCannotBeatPlanSlippage() public {
        uint256 fair = _fair();
        uint256 floor = fair * (10_000 - 100) / 10_000;

        vm.startPrank(attacker);
        usdc.approve(address(router), type(uint256).max);
        wqms.approve(address(router), type(uint256).max);
        uint256 got = router.swapIn(address(usdc), address(wqms), 500_000e6, attacker);
        vm.stopPrank();

        uint256 before = wqms.balanceOf(alice);
        vm.prank(attacker);
        try vault.execute(planId, 1) {} catch {}
        uint256 received = wqms.balanceOf(alice) - before;

        vm.prank(attacker);
        router.swapIn(address(wqms), address(usdc), got, attacker);

        if (received == 0) {
            // run was refused: plan must be untouched and still executable later by the honest keeper
            assertEq(vault.getPlan(planId).balance, 20_000e6, "refused run must not debit plan");
            assertEq(vault.getPlan(planId).runsCompleted, 0);
        } else {
            assertGe(received, floor, "DCA filled worse than plan maxSlippageBps vs pre-manipulation price");
        }
    }
}
