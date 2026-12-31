// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RecurringVault} from "../src/RecurringVault.sol";
import {IQwapRouter} from "../src/interfaces/IQwapRouter.sol";

contract AuditToken is ERC20 {
    uint8 private immutable _dec;
    constructor(string memory name_, string memory sym_, uint8 dec_) ERC20(name_, sym_) {
        _dec = dec_;
    }
    function decimals() public view override returns (uint8) { return _dec; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract AuditFeeToken is ERC20 {
    uint16 public feeBps;
    address public feeSink = address(0xFEE);
    constructor(string memory sym_, uint16 feeBps_) ERC20(sym_, sym_) { feeBps = feeBps_; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && to != feeSink && feeBps > 0) {
            uint256 fee = (value * feeBps) / 10_000;
            super._update(from, feeSink, fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

contract AuditAmmRouter is IQwapRouter {
    address public immutable override WQMS;
    address public immutable override factory = address(0xFAC);
    mapping(bytes32 => uint256) public reserves;

    constructor(address wqms_) { WQMS = wqms_; }

    function _k(address a, address b) internal pure returns (bytes32) {
        return keccak256(abi.encode(a, b));
    }

    function addLiquidity(address a, address b, uint256 amtA, uint256 amtB) external {
        IERC20(a).transferFrom(msg.sender, address(this), amtA);
        IERC20(b).transferFrom(msg.sender, address(this), amtB);
        reserves[_k(a, b)] += amtA;
        reserves[_k(b, a)] += amtB;
    }

    function _out(uint256 amtIn, address a, address b) internal view returns (uint256) {
        uint256 rin = reserves[_k(a, b)];
        uint256 rout = reserves[_k(b, a)];
        if (rin == 0 || rout == 0) return 0;
        uint256 inWithFee = amtIn * 997;
        return (inWithFee * rout) / (rin * 1000 + inWithFee);
    }

    function swapSpot(address a, address b, uint256 amtIn, address to) external returns (uint256 out) {
        IERC20(a).transferFrom(msg.sender, address(this), amtIn);
        out = _out(amtIn, a, b);
        reserves[_k(a, b)] += amtIn;
        reserves[_k(b, a)] -= out;
        IERC20(b).transfer(to, out);
    }

    function getAmountsOut(uint256 amountIn, address[] calldata path)
        external
        view
        returns (uint256[] memory amounts)
    {
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i; i < path.length - 1; ++i) {
            amounts[i + 1] = _out(amounts[i], path[i], path[i + 1]);
        }
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts) {
        require(deadline >= block.timestamp, "EXPIRED");
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        IERC20(path[0]).transferFrom(msg.sender, address(this), amountIn);
        for (uint256 i; i < path.length - 1; ++i) {
            uint256 o = _out(amounts[i], path[i], path[i + 1]);
            reserves[_k(path[i], path[i + 1])] += amounts[i];
            reserves[_k(path[i + 1], path[i])] -= o;
            amounts[i + 1] = o;
            if (i == path.length - 2) {
                IERC20(path[i + 1]).transfer(to, o);
            }
        }
        require(amounts[path.length - 1] >= amountOutMin, "INSUFFICIENT_OUTPUT_AMOUNT");
    }
}

contract RecurringVaultAuditPoCTest is Test {
    AuditToken wqms;
    AuditToken usdc;
    AuditToken weth;
    AuditFeeToken fotOut;
    AuditAmmRouter router;
    RecurringVault vault;

    address admin = makeAddr("admin");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address keeper = makeAddr("keeper");
    address searcher = makeAddr("searcher");

    function setUp() public {
        vm.warp(1_700_000_000);
        wqms = new AuditToken("Wrapped QMS", "WQMS", 18);
        usdc = new AuditToken("USD Coin", "USDC", 6);
        weth = new AuditToken("Wrapped Ether", "WETH", 18);
        fotOut = new AuditFeeToken("FOT", 500); // 5% transfer fee

        router = new AuditAmmRouter(address(wqms));

        address[] memory allow = new address[](4);
        allow[0] = address(wqms);
        allow[1] = address(usdc);
        allow[2] = address(weth);
        allow[3] = address(fotOut);

        vault = new RecurringVault(admin, address(router), allow);
        vm.prank(admin);
        vault.setKeeperAuthorization(keeper, true);

        // Seed deep liquidity
        wqms.mint(address(this), 1_000_000e18);
        usdc.mint(address(this), 1_000_000e6);
        weth.mint(address(this), 1_000e18);
        fotOut.mint(address(this), 1_000_000e18);

        wqms.approve(address(router), type(uint256).max);
        usdc.approve(address(router), type(uint256).max);
        weth.approve(address(router), type(uint256).max);
        fotOut.approve(address(router), type(uint256).max);

        router.addLiquidity(address(wqms), address(usdc), 100_000e18, 50_000e6);
        router.addLiquidity(address(wqms), address(weth), 100_000e18, 50e18);
        router.addLiquidity(address(usdc), address(fotOut), 100_000e6, 200_000e18);

        wqms.mint(alice, 1_000e18);
        usdc.mint(alice, 1_000e6);
    }

    function _dcaParams(address tokenIn, address tokenOut, uint256 amt, uint256 funding)
        internal
        view
        returns (RecurringVault.CreatePlanParams memory)
    {
        return RecurringVault.CreatePlanParams({
            actionType: RecurringVault.ActionType.DcaSwap,
            tokenIn: tokenIn,
            tokenOut: tokenOut,
            recipient: alice,
            amountPerRun: amt,
            intervalSeconds: 300,
            startAt: 0,
            maxRuns: 0,
            expiresAt: 0,
            maxSlippageBps: 100, // 1%
            dailyCap: 0,
            swapPath: new address[](0),
            initialFunding: funding
        });
    }

    // VC-01: createPlan & fundPlan must fail fast with typed InsufficientFunderBalance / InsufficientFunderAllowance
    // BEFORE doing expensive storage writes.
    function test_VC01_CreatePlan_ChecksBalanceBeforeStateWrites() public {
        // Alice has 1,000 USDC, approves 5,000 USDC, tries to fund 5,000 USDC
        vm.startPrank(alice);
        usdc.approve(address(vault), 5_000e6);

        bytes4 sel = bytes4(keccak256("InsufficientFunderBalance(address,address,uint256,uint256)"));
        vm.expectRevert(abi.encodeWithSelector(sel, address(usdc), alice, 1_000e6, 5_000e6));
        vault.createPlan(_dcaParams(address(usdc), address(wqms), 100e6, 5_000e6));

        // Also check InsufficientFunderAllowance when balance is sufficient but allowance is 0
        usdc.approve(address(vault), 0);
        bytes4 allowSel = bytes4(keccak256("InsufficientFunderAllowance(address,address,uint256,uint256)"));
        vm.expectRevert(abi.encodeWithSelector(allowSel, address(usdc), alice, 0, 100e6));
        vault.createPlan(_dcaParams(address(usdc), address(wqms), 100e6, 100e6));
        vm.stopPrank();
    }

    // VC-02: Fee-on-transfer tokenOut must be measured by actual recipient balance delta,
    // so a 5% fee tokenOut cannot bypass a 1% maxSlippageBps floor.
    function test_VC02_FeeOnTransfer_TokenOut_EnforcesActualReceivedMinOut() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 500e6);
        uint256 planId = vault.createPlan(_dcaParams(address(usdc), address(fotOut), 100e6, 500e6));
        vm.stopPrank();

        // Quote says ~199.2 FOT (1% slippage floor ~197.2 FOT).
        // Because fotOut charges a 5% transfer fee on router->alice transfer, alice only receives ~189.2 FOT (< 197.2).
        // Vault MUST revert with SlippageExceeded instead of succeeding and emitting inflated amountOut.
        address[] memory path = vault.getPlanSwapPath(planId);
        uint256[] memory q = router.getAmountsOut(100e6, path);
        uint256 expectedFloor = (q[1] * 9900) / 10_000;

        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(
                RecurringVault.SlippageExceeded.selector,
                q[1] - (q[1] * 500) / 10_000,
                expectedFloor
            )
        );
        vault.execute(planId, expectedFloor);
    }

        // VC-03: Unbounded intervalSeconds causes block.timestamp + intervalSeconds overflow on execute().
    // createPlan must reject excessively large intervals with InvalidInterval.
    function test_VC03_CreatePlan_RejectsOverflowingIntervalSeconds() public {
        RecurringVault.CreatePlanParams memory p = _dcaParams(address(usdc), address(wqms), 100e6, 100e6);
        p.intervalSeconds = type(uint256).max;
        p.maxRuns = 1;

        vm.startPrank(alice);
        usdc.approve(address(vault), 100e6);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.InvalidInterval.selector, type(uint256).max));
        vault.createPlan(p);
        vm.stopPrank();
    }

    // VC-04: Delisting a token via setTokenAllowlist(token, false) must halt fundPlan and execute (and isPlanDue),
    // while keeping withdrawPlan and cancelPlan open for user exit.
    function test_VC04_DelistedToken_BlocksExecuteAndFund_AllowsWithdraw() public {
        vm.startPrank(alice);
        wqms.approve(address(vault), 500e18);
        uint256 planId = vault.createPlan(_dcaParams(address(wqms), address(usdc), 100e18, 300e18));
        vm.stopPrank();

        // Owner delists USDC (tokenOut)
        vm.prank(admin);
        vault.setTokenAllowlist(address(usdc), false);

        assertFalse(vault.isPlanDue(planId), "delisted tokenOut plan must not be due");

        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.TokenNotAllowlisted.selector, address(usdc)));
        vault.execute(planId, 1);

        // Owner delists WQMS (tokenIn) -> fundPlan must revert, withdrawPlan must still succeed
        vm.prank(admin);
        vault.setTokenAllowlist(address(wqms), false);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.TokenNotAllowlisted.selector, address(wqms)));
        vault.fundPlan(planId, 100e18);

        uint256 balBefore = wqms.balanceOf(alice);
        vm.prank(alice);
        vault.withdrawPlan(planId, 300e18);
        assertEq(wqms.balanceOf(alice) - balBefore, 300e18);
    }

    // VC-05: createPlan for DcaSwap must not silently overwrite a distinct non-zero params.recipient.
    function test_VC05_DcaSwap_RejectsDistinctRecipientInsteadOfSilentlyIgnoring() public {
        RecurringVault.CreatePlanParams memory p = _dcaParams(address(usdc), address(wqms), 100e6, 100e6);
        p.recipient = bob; // distinct from msg.sender (alice)

        vm.startPrank(alice);
        usdc.approve(address(vault), 100e6);
        vm.expectRevert(RecurringVault.InvalidRecipient.selector);
        vault.createPlan(p);
        vm.stopPrank();
    }

    // VC-06: Unauthorized DcaSwap caller must get DcaExecutorNotAuthorized even if router quote is 0.
    function test_VC06_DcaSwap_AuthCheckedBeforeRouterQuote() public {
        // Create a token with no liquidity in router
        AuditToken illiquid = new AuditToken("Illiquid", "ILL", 18);
        vm.prank(admin);
        vault.setTokenAllowlist(address(illiquid), true);

        vm.startPrank(alice);
        usdc.approve(address(vault), 100e6);
        uint256 planId = vault.createPlan(_dcaParams(address(usdc), address(illiquid), 100e6, 100e6));
        vm.stopPrank();

        // Unauthorized caller executes: must revert with DcaExecutorNotAuthorized, NOT ZeroMinAmountOut
        vm.prank(searcher);
        vm.expectRevert(abi.encodeWithSelector(RecurringVault.DcaExecutorNotAuthorized.selector, planId, searcher));
        vault.execute(planId, 1);
    }

    // VC-07: Paginated view helpers exist so keepers/dashboards are not forced into O(N) unpaginated reads.
    function test_VC07_PaginatedOwnerPlanIdsAndDueScan() public {
        vm.startPrank(alice);
        for (uint256 i = 0; i < 5; ++i) {
            vault.createPlan(_dcaParams(address(usdc), address(wqms), 10e6, 0));
        }
        vm.stopPrank();

        (bool ok, bytes memory ret) = address(vault).staticcall(
            abi.encodeWithSignature("getOwnerPlanIdsPaginated(address,uint256,uint256)", alice, 1, 3)
        );
        assertTrue(ok, "getOwnerPlanIdsPaginated should exist");
        uint256[] memory page = abi.decode(ret, (uint256[]));
        assertEq(page.length, 3);
        assertEq(page[0], 2);
        assertEq(page[1], 3);
        assertEq(page[2], 4);
    }
}
