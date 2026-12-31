// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {IQwapRouter} from "./interfaces/IQwapRouter.sol";

contract RecurringVault is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MIN_INTERVAL_SECONDS = 60;
    uint256 public constant MAX_INTERVAL_SECONDS = 365 days;
    uint16 public constant MAX_SLIPPAGE_BPS = 1000;
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant DAY_SECONDS = 1 days;

    enum ActionType {
        DcaSwap,
        RecurringSend
    }

    enum PlanStatus {
        Active,
        Paused,
        Cancelled
    }

    struct Plan {
        address owner;
        ActionType actionType;
        PlanStatus status;
        address tokenIn;
        address tokenOut;
        address recipient;
        uint256 amountPerRun;
        uint256 intervalSeconds;
        uint256 nextRunAt;
        uint256 maxRuns;
        uint256 runsCompleted;
        uint256 expiresAt;
        uint16 maxSlippageBps;
        uint256 dailyCap;
        uint256 dayWindowStart;
        uint256 spentInDay;
        uint256 balance;
    }

    struct CreatePlanParams {
        ActionType actionType;
        address tokenIn;
        address tokenOut;
        address recipient;
        uint256 amountPerRun;
        uint256 intervalSeconds;
        uint256 startAt;
        uint256 maxRuns;
        uint256 expiresAt;
        uint16 maxSlippageBps;
        uint256 dailyCap;
        address[] swapPath;
        uint256 initialFunding;
    }

    IQwapRouter public immutable qwapRouter;
    address public immutable wqms;

    uint256 public nextPlanId = 1;

    mapping(address => bool) public allowlistedTokens;
    mapping(uint256 => Plan) private _plans;
    mapping(uint256 => address[]) private _planSwapPaths;
    mapping(address => uint256[]) private _ownerPlanIds;

    /// @dev Keepers trusted to quote off-chain and supply a pre-trade minAmountOutHint for DCA runs.
    mapping(address => bool) public authorizedKeepers;

    error ZeroAddress();
    error TokenNotAllowlisted(address token);
    error InvalidAmount();
    error InvalidInterval(uint256 intervalSeconds);
    error InvalidSlippageBps(uint16 maxSlippageBps);
    error InvalidDailyCap(uint256 dailyCap, uint256 amountPerRun);
    error InvalidExpiry(uint256 expiresAt);
    error InvalidRecipient();
    error InvalidTokenPair();
    error InvalidSwapPath();
    error PlanNotFound(uint256 planId);
    error NotPlanOwner(uint256 planId, address caller);
    error PlanNotActive(uint256 planId, PlanStatus status);
    error PlanNotPaused(uint256 planId, PlanStatus status);
    error PlanAlreadyCancelled(uint256 planId);
    error PlanNotDue(uint256 planId, uint256 nextRunAt, uint256 currentTime);
    error PlanExpired(uint256 planId, uint256 expiresAt, uint256 currentTime);
    error MaxRunsReached(uint256 planId, uint256 maxRuns);
    error InsufficientPlanBalance(uint256 planId, uint256 available, uint256 required);
    error DailyCapExceeded(uint256 planId, uint256 spentInDay, uint256 amountPerRun, uint256 dailyCap);
    error ZeroMinAmountOut();
    error DcaExecutorNotAuthorized(uint256 planId, address caller);
    error MissingMinAmountOutHint(uint256 planId);
    error SlippageExceeded(uint256 amountOut, uint256 minAmountOut);
    error InsufficientFunderBalance(address token, address funder, uint256 available, uint256 required);
    error InsufficientFunderAllowance(address token, address funder, uint256 available, uint256 required);

    event TokenAllowlistUpdated(address indexed token, bool allowed);
    event KeeperAuthorizationUpdated(address indexed keeper, bool authorized);
    event PlanCreated(
        uint256 indexed planId,
        address indexed owner,
        ActionType actionType,
        address indexed tokenIn,
        address tokenOut,
        address recipient,
        uint256 amountPerRun,
        uint256 intervalSeconds,
        uint256 nextRunAt,
        uint256 maxRuns,
        uint256 expiresAt,
        uint16 maxSlippageBps,
        uint256 dailyCap
    );
    event PlanFunded(uint256 indexed planId, address indexed owner, uint256 amountReceived, uint256 newBalance);
    event PlanExecuted(
        uint256 indexed planId,
        address indexed keeper,
        ActionType actionType,
        uint256 amountIn,
        uint256 amountOut,
        uint256 runsCompleted,
        uint256 nextRunAt,
        uint256 remainingBalance
    );
    event PlanPaused(uint256 indexed planId, address indexed owner);
    event PlanResumed(uint256 indexed planId, address indexed owner, uint256 nextRunAt);
    event PlanCancelled(uint256 indexed planId, address indexed owner, uint256 refundedBalance);
    event PlanWithdrawn(uint256 indexed planId, address indexed owner, uint256 amount, uint256 remainingBalance);

    constructor(address initialOwner, address qwapRouter_, address[] memory initialAllowlistedTokens)
        Ownable(initialOwner)
    {
        if (qwapRouter_ == address(0)) revert ZeroAddress();
        address wqms_ = IQwapRouter(qwapRouter_).WQMS();
        if (wqms_ == address(0)) revert ZeroAddress();

        qwapRouter = IQwapRouter(qwapRouter_);
        wqms = wqms_;

        uint256 len = initialAllowlistedTokens.length;
        for (uint256 i = 0; i < len; ++i) {
            address token = initialAllowlistedTokens[i];
            if (token == address(0)) revert ZeroAddress();
            allowlistedTokens[token] = true;
            emit TokenAllowlistUpdated(token, true);
        }
    }

    function setTokenAllowlist(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        allowlistedTokens[token] = allowed;
        emit TokenAllowlistUpdated(token, allowed);
    }

    function setKeeperAuthorization(address keeper, bool authorized) external onlyOwner {
        if (keeper == address(0)) revert ZeroAddress();
        authorizedKeepers[keeper] = authorized;
        emit KeeperAuthorizationUpdated(keeper, authorized);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function createPlan(CreatePlanParams calldata params)
        external
        nonReentrant
        whenNotPaused
        returns (uint256 planId)
    {
        if (!allowlistedTokens[params.tokenIn]) revert TokenNotAllowlisted(params.tokenIn);
        if (params.amountPerRun == 0) revert InvalidAmount();
        if (params.intervalSeconds < MIN_INTERVAL_SECONDS || params.intervalSeconds > MAX_INTERVAL_SECONDS) {
            revert InvalidInterval(params.intervalSeconds);
        }
        if (params.dailyCap != 0 && params.dailyCap < params.amountPerRun) {
            revert InvalidDailyCap(params.dailyCap, params.amountPerRun);
        }

        if (params.initialFunding > 0) {
            _checkFunderBalanceAndAllowance(params.tokenIn, msg.sender, params.initialFunding);
        }

        uint256 firstRunAt = params.startAt > block.timestamp ? params.startAt : block.timestamp;
        if (params.expiresAt != 0 && params.expiresAt <= firstRunAt) {
            revert InvalidExpiry(params.expiresAt);
        }

        address recipient;
        address tokenOut;
        uint16 slippageBps;

        planId = nextPlanId++;

        if (params.actionType == ActionType.DcaSwap) {
            if (!allowlistedTokens[params.tokenOut]) revert TokenNotAllowlisted(params.tokenOut);
            if (params.tokenOut == params.tokenIn) revert InvalidTokenPair();
            if (params.maxSlippageBps == 0 || params.maxSlippageBps > MAX_SLIPPAGE_BPS) {
                revert InvalidSlippageBps(params.maxSlippageBps);
            }

            if (params.recipient != address(0) && params.recipient != msg.sender) {
                revert InvalidRecipient();
            }
            recipient = msg.sender;
            tokenOut = params.tokenOut;
            slippageBps = params.maxSlippageBps;

            _storeValidatedSwapPath(planId, params.tokenIn, params.tokenOut, params.swapPath);
        } else {
            if (params.recipient == address(0) || params.recipient == address(this)) {
                revert InvalidRecipient();
            }
            if (params.tokenOut != address(0)) revert InvalidTokenPair();
            if (params.maxSlippageBps != 0) revert InvalidSlippageBps(params.maxSlippageBps);
            if (params.swapPath.length != 0) revert InvalidSwapPath();

            recipient = params.recipient;
            tokenOut = address(0);
            slippageBps = 0;
        }

        _plans[planId] = Plan({
            owner: msg.sender,
            actionType: params.actionType,
            status: PlanStatus.Active,
            tokenIn: params.tokenIn,
            tokenOut: tokenOut,
            recipient: recipient,
            amountPerRun: params.amountPerRun,
            intervalSeconds: params.intervalSeconds,
            nextRunAt: firstRunAt,
            maxRuns: params.maxRuns,
            runsCompleted: 0,
            expiresAt: params.expiresAt,
            maxSlippageBps: slippageBps,
            dailyCap: params.dailyCap,
            dayWindowStart: 0,
            spentInDay: 0,
            balance: 0
        });

        _ownerPlanIds[msg.sender].push(planId);

        _emitPlanCreated(planId);

        if (params.initialFunding > 0) {
            _fundPlan(planId, msg.sender, params.initialFunding);
        }
    }

    function fundPlan(uint256 planId, uint256 amount) external nonReentrant whenNotPaused {
        Plan storage plan = _getOwnedPlan(planId);
        if (plan.status == PlanStatus.Cancelled) revert PlanAlreadyCancelled(planId);
        if (!allowlistedTokens[plan.tokenIn]) revert TokenNotAllowlisted(plan.tokenIn);
        if (amount == 0) revert InvalidAmount();
        _checkFunderBalanceAndAllowance(plan.tokenIn, msg.sender, amount);

        _fundPlan(planId, msg.sender, amount);
    }

    function pausePlan(uint256 planId) external {
        Plan storage plan = _getOwnedPlan(planId);
        if (plan.status != PlanStatus.Active) revert PlanNotActive(planId, plan.status);

        plan.status = PlanStatus.Paused;
        emit PlanPaused(planId, msg.sender);
    }

    function resumePlan(uint256 planId) external whenNotPaused {
        Plan storage plan = _getOwnedPlan(planId);
        if (plan.status != PlanStatus.Paused) revert PlanNotPaused(planId, plan.status);

        plan.status = PlanStatus.Active;
        if (plan.nextRunAt < block.timestamp) {
            plan.nextRunAt = block.timestamp;
        }

        emit PlanResumed(planId, msg.sender, plan.nextRunAt);
    }

    function withdrawPlan(uint256 planId, uint256 amount) external nonReentrant {
        Plan storage plan = _getOwnedPlan(planId);
        if (amount == 0) revert InvalidAmount();
        if (amount > plan.balance) revert InsufficientPlanBalance(planId, plan.balance, amount);

        plan.balance -= amount;
        uint256 remaining = plan.balance;

        IERC20(plan.tokenIn).safeTransfer(plan.owner, amount);
        emit PlanWithdrawn(planId, msg.sender, amount, remaining);
    }

    function cancelPlan(uint256 planId) external nonReentrant {
        Plan storage plan = _getOwnedPlan(planId);
        if (plan.status == PlanStatus.Cancelled) revert PlanAlreadyCancelled(planId);

        plan.status = PlanStatus.Cancelled;
        uint256 refund = plan.balance;
        if (refund > 0) {
            plan.balance = 0;
            IERC20(plan.tokenIn).safeTransfer(plan.owner, refund);
            emit PlanWithdrawn(planId, msg.sender, refund, 0);
        }

        emit PlanCancelled(planId, msg.sender, refund);
    }

    function execute(uint256 planId, uint256 minAmountOutHint)
        external
        nonReentrant
        whenNotPaused
        returns (uint256 amountOut)
    {
        Plan storage plan = _plans[planId];
        if (plan.owner == address(0)) revert PlanNotFound(planId);
        if (plan.status != PlanStatus.Active) revert PlanNotActive(planId, plan.status);
        if (!allowlistedTokens[plan.tokenIn]) revert TokenNotAllowlisted(plan.tokenIn);
        if (plan.actionType == ActionType.DcaSwap) {
            if (msg.sender != plan.owner) {
                if (!authorizedKeepers[msg.sender]) revert DcaExecutorNotAuthorized(planId, msg.sender);
                if (minAmountOutHint == 0) revert MissingMinAmountOutHint(planId);
            }
            if (!allowlistedTokens[plan.tokenOut]) revert TokenNotAllowlisted(plan.tokenOut);
            if (_planSwapPaths[planId].length == 3 && !allowlistedTokens[wqms]) {
                revert TokenNotAllowlisted(wqms);
            }
        }
        if (plan.expiresAt != 0 && block.timestamp >= plan.expiresAt) {
            revert PlanExpired(planId, plan.expiresAt, block.timestamp);
        }
        if (block.timestamp < plan.nextRunAt) {
            revert PlanNotDue(planId, plan.nextRunAt, block.timestamp);
        }
        if (plan.maxRuns != 0 && plan.runsCompleted >= plan.maxRuns) {
            revert MaxRunsReached(planId, plan.maxRuns);
        }
        if (plan.balance < plan.amountPerRun) {
            revert InsufficientPlanBalance(planId, plan.balance, plan.amountPerRun);
        }

        if (plan.dailyCap != 0) {
            if (plan.dayWindowStart == 0 || block.timestamp >= plan.dayWindowStart + DAY_SECONDS) {
                plan.dayWindowStart = block.timestamp;
                plan.spentInDay = 0;
            }
            if (plan.spentInDay + plan.amountPerRun > plan.dailyCap) {
                revert DailyCapExceeded(planId, plan.spentInDay, plan.amountPerRun, plan.dailyCap);
            }
            plan.spentInDay += plan.amountPerRun;
        }

        uint256 amountIn = plan.amountPerRun;
        uint256 nextRun = block.timestamp + plan.intervalSeconds;
        plan.nextRunAt = nextRun;
        plan.runsCompleted += 1;
        plan.balance -= amountIn;

        uint256 runsCompleted = plan.runsCompleted;
        uint256 remainingBalance = plan.balance;
        ActionType actionType = plan.actionType;

        if (actionType == ActionType.DcaSwap) {
            amountOut = _executeDcaSwap(planId, plan, amountIn, minAmountOutHint);
        } else {
            IERC20(plan.tokenIn).safeTransfer(plan.recipient, amountIn);
            amountOut = amountIn;
        }

        emit PlanExecuted(
            planId, msg.sender, actionType, amountIn, amountOut, runsCompleted, nextRun, remainingBalance
        );
    }

    function getPlan(uint256 planId) external view returns (Plan memory) {
        Plan memory plan = _plans[planId];
        if (plan.owner == address(0)) revert PlanNotFound(planId);
        return plan;
    }

    function getPlanSwapPath(uint256 planId) external view returns (address[] memory) {
        if (_plans[planId].owner == address(0)) revert PlanNotFound(planId);
        return _planSwapPaths[planId];
    }

    function getOwnerPlanIds(address owner_) external view returns (uint256[] memory) {
        return _ownerPlanIds[owner_];
    }

    function getOwnerPlanIdsPaginated(address owner_, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory page)
    {
        uint256[] storage ids = _ownerPlanIds[owner_];
        uint256 total = ids.length;
        if (offset >= total || limit == 0) {
            return new uint256[](0);
        }
        uint256 end = offset + limit;
        if (end > total) end = total;
        uint256 len = end - offset;
        page = new uint256[](len);
        for (uint256 i = 0; i < len; ++i) {
            page[i] = ids[offset + i];
        }
    }

    function isPlanDue(uint256 planId) external view returns (bool) {
        if (paused()) return false;
        Plan storage plan = _plans[planId];
        if (plan.owner == address(0)) return false;
        if (plan.status != PlanStatus.Active) return false;
        if (!allowlistedTokens[plan.tokenIn]) return false;
        if (plan.actionType == ActionType.DcaSwap) {
            if (!allowlistedTokens[plan.tokenOut]) return false;
            if (_planSwapPaths[planId].length == 3 && !allowlistedTokens[wqms]) return false;
        }
        if (plan.expiresAt != 0 && block.timestamp >= plan.expiresAt) return false;
        if (block.timestamp < plan.nextRunAt) return false;
        if (plan.maxRuns != 0 && plan.runsCompleted >= plan.maxRuns) return false;
        if (plan.balance < plan.amountPerRun) return false;
        if (plan.dailyCap != 0) {
            uint256 spent = (plan.dayWindowStart == 0 || block.timestamp >= plan.dayWindowStart + DAY_SECONDS)
                ? 0
                : plan.spentInDay;
            if (spent + plan.amountPerRun > plan.dailyCap) return false;
        }
        return true;
    }

    function _executeDcaSwap(
        uint256 planId,
        Plan storage plan,
        uint256 amountIn,
        uint256 minAmountOutHint
    ) internal returns (uint256 amountOut) {
        address[] memory path = _planSwapPaths[planId];
        uint256 effectiveMinOut;
        {
            uint256[] memory quote = qwapRouter.getAmountsOut(amountIn, path);
            uint256 onChainMinOut =
                (quote[quote.length - 1] * (BPS_DENOMINATOR - plan.maxSlippageBps)) / BPS_DENOMINATOR;
            if (onChainMinOut == 0) revert ZeroMinAmountOut();
            effectiveMinOut = minAmountOutHint > onChainMinOut ? minAmountOutHint : onChainMinOut;
        }

        address owner_ = plan.owner;
        IERC20 tokenIn = IERC20(plan.tokenIn);
        IERC20 tokenOut = IERC20(plan.tokenOut);
        uint256 outBefore = tokenOut.balanceOf(owner_);

        tokenIn.forceApprove(address(qwapRouter), amountIn);
        qwapRouter.swapExactTokensForTokens(amountIn, effectiveMinOut, path, owner_, block.timestamp);
        tokenIn.forceApprove(address(qwapRouter), 0);

        amountOut = tokenOut.balanceOf(owner_) - outBefore;
        if (amountOut < effectiveMinOut) revert SlippageExceeded(amountOut, effectiveMinOut);
    }

    function _emitPlanCreated(uint256 planId) internal {
        Plan storage plan = _plans[planId];
        emit PlanCreated(
            planId,
            plan.owner,
            plan.actionType,
            plan.tokenIn,
            plan.tokenOut,
            plan.recipient,
            plan.amountPerRun,
            plan.intervalSeconds,
            plan.nextRunAt,
            plan.maxRuns,
            plan.expiresAt,
            plan.maxSlippageBps,
            plan.dailyCap
        );
    }

    function _getOwnedPlan(uint256 planId) internal view returns (Plan storage plan) {
        plan = _plans[planId];
        if (plan.owner == address(0)) revert PlanNotFound(planId);
        if (plan.owner != msg.sender) revert NotPlanOwner(planId, msg.sender);
    }

    function _checkFunderBalanceAndAllowance(address token_, address funder, uint256 amount) internal view {
        IERC20 token = IERC20(token_);
        uint256 available = token.balanceOf(funder);
        if (available < amount) {
            revert InsufficientFunderBalance(token_, funder, available, amount);
        }
        uint256 allowed = token.allowance(funder, address(this));
        if (allowed < amount) {
            revert InsufficientFunderAllowance(token_, funder, allowed, amount);
        }
    }

    function _fundPlan(uint256 planId, address funder, uint256 amount) internal {
        Plan storage plan = _plans[planId];
        IERC20 token = IERC20(plan.tokenIn);

        uint256 balanceBefore = token.balanceOf(address(this));
        token.safeTransferFrom(funder, address(this), amount);
        uint256 balanceAfter = token.balanceOf(address(this));
        uint256 received = balanceAfter - balanceBefore;
        if (received == 0) revert InvalidAmount();

        plan.balance += received;
        emit PlanFunded(planId, funder, received, plan.balance);
    }

    function _storeValidatedSwapPath(
        uint256 planId,
        address tokenIn,
        address tokenOut,
        address[] calldata swapPath
    ) internal {
        if (swapPath.length == 0) {
            _planSwapPaths[planId].push(tokenIn);
            _planSwapPaths[planId].push(tokenOut);
            return;
        }

        if (swapPath.length == 2) {
            if (swapPath[0] != tokenIn || swapPath[1] != tokenOut) revert InvalidSwapPath();
            _planSwapPaths[planId].push(tokenIn);
            _planSwapPaths[planId].push(tokenOut);
            return;
        }

        if (swapPath.length == 3) {
            if (
                swapPath[0] != tokenIn || swapPath[1] != wqms || swapPath[2] != tokenOut || tokenIn == wqms
                    || tokenOut == wqms || !allowlistedTokens[wqms]
            ) {
                revert InvalidSwapPath();
            }
            _planSwapPaths[planId].push(tokenIn);
            _planSwapPaths[planId].push(wqms);
            _planSwapPaths[planId].push(tokenOut);
            return;
        }

        revert InvalidSwapPath();
    }
}
