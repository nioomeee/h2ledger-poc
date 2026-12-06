// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IGroth16Verifier} from "./interfaces/IGroth16Verifier.sol";

/// @title H2LedgerSettlement
/// @notice Escrows one ERC-20 payment for a supplier threshold proof.
/// @dev v1 scope:
///      - one payment token per deployment;
///      - the probe deposit is denominated in that token's smallest unit;
///      - no price oracle, no credit-asset transfer, no registry integration;
///      - the proof binds threshold, order id, supplier, chain id, this contract,
///        and a governance-set registry epoch.
contract H2LedgerSettlement is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Maximum threshold accepted by the contract and the circuit.
    uint256 public constant MAX_THRESHOLD = type(uint64).max; // 2^64 - 1

    /// @notice BN254/BN128 scalar field modulus r (matches `r` in Verifier.sol).
    /// @dev The generated verifier rejects public signals >= r, so a registry
    ///      epoch >= r would make every subsequent proof submission revert while
    ///      setRegistryEpoch only increases. Bound it at the source.
    uint256 public constant SNARK_SCALAR_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    enum OrderStatus {
        None,
        Created,
        Fulfilled,
        Cancelled,
        Expired
    }

    struct Order {
        address buyer;
        address supplier;
        uint256 paymentAmount;
        uint256 depositAmount;
        uint64 threshold;
        uint64 expiry;
        OrderStatus status;
    }

    IERC20 public immutable paymentToken;
    IGroth16Verifier public immutable verifier;

    address public treasury;
    uint256 public probeDeposit;
    uint256 public registryEpoch;
    uint256 public nextOrderId = 1;

    mapping(uint256 orderId => Order order) public orders;

    event OrderCreated(
        uint256 indexed orderId,
        address indexed buyer,
        address indexed supplier,
        uint256 paymentAmount,
        uint256 depositAmount,
        uint256 threshold,
        uint64 expiry
    );
    event OrderFulfilled(
        uint256 indexed orderId,
        address indexed supplier,
        uint256 paymentAmount,
        uint256 depositAmount
    );
    event OrderCancelled(
        uint256 indexed orderId,
        address indexed buyer,
        uint256 paymentAmount,
        uint256 depositAmount
    );
    event OrderExpired(
        uint256 indexed orderId,
        address indexed buyer,
        uint256 paymentAmount,
        uint256 depositAmount
    );
    event ProbeDepositUpdated(uint256 oldDeposit, uint256 newDeposit);
    event RegistryEpochUpdated(uint256 oldEpoch, uint256 newEpoch);
    event TreasuryUpdated(address oldTreasury, address newTreasury);

    constructor(
        IERC20 paymentToken_,
        IGroth16Verifier verifier_,
        address treasury_,
        uint256 probeDeposit_,
        uint256 registryEpoch_
    ) Ownable(msg.sender) {
        require(address(paymentToken_) != address(0), "zero token");
        require(address(verifier_) != address(0), "zero verifier");
        require(treasury_ != address(0) && treasury_ != address(this), "bad treasury");
        require(probeDeposit_ > 0, "zero deposit");
        require(registryEpoch_ < SNARK_SCALAR_FIELD, "epoch out of field");

        paymentToken = paymentToken_;
        verifier = verifier_;
        treasury = treasury_;
        probeDeposit = probeDeposit_;
        registryEpoch = registryEpoch_;
    }

    /// @notice Create an order and escrow paymentAmount + probeDeposit.
    /// @dev The order state is written before the token pull (CEI). The pull is
    ///      exact: fee-on-transfer tokens are rejected by the balance delta check.
    function createOrder(
        address supplier,
        uint256 paymentAmount,
        uint256 threshold,
        uint64 expiry
    ) external nonReentrant returns (uint256 orderId) {
        require(supplier != address(0) && supplier != address(this), "bad supplier");
        require(paymentAmount > 0, "zero payment");
        require(threshold <= MAX_THRESHOLD, "threshold >= 2^64");
        require(expiry > block.timestamp, "expiry not future");
        require(probeDeposit > 0, "deposit disabled");

        uint256 deposit = probeDeposit;
        uint256 total = paymentAmount + deposit; // checked arithmetic in Solidity 0.8

        orderId = nextOrderId++;
        orders[orderId] = Order({
            buyer: msg.sender,
            supplier: supplier,
            paymentAmount: paymentAmount,
            depositAmount: deposit,
            threshold: uint64(threshold),
            expiry: expiry,
            status: OrderStatus.Created
        });

        emit OrderCreated(orderId, msg.sender, supplier, paymentAmount, deposit, threshold, expiry);

        _pullExact(msg.sender, total);
    }

    /// @notice Submit a Groth16 proof for an open order.
    /// @dev One-shot: the first successful call moves the order to Fulfilled.
    ///      The proof is bound to every public signal checked below.
    function submitThresholdProof(
        uint256 orderId,
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[6] calldata pubSignals
    ) external nonReentrant {
        Order storage order = orders[orderId];
        require(order.status == OrderStatus.Created, "order not open");
        require(msg.sender == order.supplier, "not supplier");
        require(block.timestamp < order.expiry, "order expired");

        require(pubSignals[0] == order.threshold, "threshold mismatch");
        require(pubSignals[1] == orderId, "orderId mismatch");
        require(pubSignals[2] == uint256(uint160(order.supplier)), "supplier mismatch");
        require(pubSignals[3] == block.chainid, "chainId mismatch");
        require(pubSignals[4] == uint256(uint160(address(this))), "verifyingContract mismatch");
        require(pubSignals[5] == registryEpoch, "registry epoch mismatch");

        require(verifier.verifyProof(pA, pB, pC, pubSignals), "invalid proof");

        // Effects before interactions.
        order.status = OrderStatus.Fulfilled;
        emit OrderFulfilled(orderId, order.supplier, order.paymentAmount, order.depositAmount);

        _pushExact(order.supplier, order.paymentAmount);
        _pushExact(order.buyer, order.depositAmount);
    }

    /// @notice Buyer cancels an open order before expiry. The deposit is forfeited
    ///         to the treasury; the payment is refunded to the buyer.
    function cancelOrder(uint256 orderId) external nonReentrant {
        Order storage order = orders[orderId];
        require(order.status == OrderStatus.Created, "order not open");
        require(msg.sender == order.buyer, "not buyer");
        require(block.timestamp < order.expiry, "expired; use refundExpired");

        order.status = OrderStatus.Cancelled;
        emit OrderCancelled(orderId, order.buyer, order.paymentAmount, order.depositAmount);

        _pushExact(order.buyer, order.paymentAmount);
        _pushExact(treasury, order.depositAmount);
    }

    /// @notice After expiry, anyone may return payment + deposit to the buyer.
    /// @dev Callable by anyone so funds cannot be stranded; the recipient is fixed.
    function refundExpired(uint256 orderId) external nonReentrant {
        Order storage order = orders[orderId];
        require(order.status == OrderStatus.Created, "order not open");
        require(block.timestamp >= order.expiry, "not expired");

        order.status = OrderStatus.Expired;
        emit OrderExpired(orderId, order.buyer, order.paymentAmount, order.depositAmount);

        _pushExact(order.buyer, order.paymentAmount + order.depositAmount);
    }

    /// @notice Governance-set deposit for future orders. Existing orders keep
    ///         the deposit stored at creation.
    function setProbeDeposit(uint256 newDeposit) external onlyOwner {
        require(newDeposit > 0, "zero deposit");
        uint256 old = probeDeposit;
        probeDeposit = newDeposit;
        emit ProbeDepositUpdated(old, newDeposit);
    }

    /// @notice Advance the registry epoch. Must increase monotonically.
    /// @dev Proofs generated for an older epoch stop verifying after this call.
    function setRegistryEpoch(uint256 newEpoch) external onlyOwner {
        require(newEpoch > registryEpoch, "epoch must increase");
        require(newEpoch < SNARK_SCALAR_FIELD, "epoch out of field");
        uint256 old = registryEpoch;
        registryEpoch = newEpoch;
        emit RegistryEpochUpdated(old, newEpoch);
    }

    /// @notice Change the treasury that receives forfeited deposits.
    function setTreasury(address newTreasury) external onlyOwner {
        require(newTreasury != address(0) && newTreasury != address(this), "bad treasury");
        address old = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(old, newTreasury);
    }

    /// @dev Pull an exact amount. A fee-on-transfer token makes the delta smaller
    ///      than requested, so creation reverts instead of under-escrowing.
    function _pullExact(address from, uint256 amount) internal {
        uint256 beforeBalance = paymentToken.balanceOf(address(this));
        paymentToken.safeTransferFrom(from, address(this), amount);
        uint256 afterBalance = paymentToken.balanceOf(address(this));
        require(afterBalance - beforeBalance == amount, "fee-on-transfer unsupported");
    }

    /// @dev Push an exact amount. This also rejects fee-on-transfer tokens on the
    ///      outgoing leg. Tokens with rebasing or transfer hooks are unsupported.
    function _pushExact(address to, uint256 amount) internal {
        uint256 beforeBalance = paymentToken.balanceOf(to);
        paymentToken.safeTransfer(to, amount);
        uint256 afterBalance = paymentToken.balanceOf(to);
        require(afterBalance - beforeBalance == amount, "fee-on-transfer unsupported");
    }
}
