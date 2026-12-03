# H2Ledger v1 specification

Status: implementation specification for the code in this repository. It
describes what the code does, not what a production system should do. The
limitations are in `docs/LIMITATIONS.md`; the threat model is in
`docs/THREAT_MODEL.md`.

## 1. Scope

v1 has two components:

1. `circuits/ThresholdProof.circom`: a Groth16 circuit over BN254 proving
   `actualAmount >= threshold`, with both values in `[0, 2^64)`.
2. `contracts/H2LedgerSettlement.sol`: a single-token ERC-20 escrow that creates
   orders, accepts one valid proof per order from the order's supplier, and
   releases or refunds funds according to a fixed state machine.

The generated verifier is `contracts/Verifier.sol`. It is produced by snarkjs from
the development setup and must not be hand-edited.

Out of scope: registry binding, credit-asset transfer or retirement, post-quantum
proofs, recursion or aggregation, range or multi-attribute proofs, mainnet or
testnet deployment, frontend/SDK, dispute resolution, and legal or regulatory
compliance.

## 2. Actors and assets

| Actor | Role |
|---|---|
| Buyer | Creates an order, escrows payment + deposit, may cancel before expiry |
| Supplier | The only address allowed to submit a proof for the order |
| Anyone | May call `refundExpired` after expiry; recipient is fixed to the buyer |
| Owner | Governance address; sets deposit, treasury, and registry epoch |
| Treasury | Receives forfeited deposits on buyer cancellation |

Assets held by the settlement contract are the payment token balances for open
orders. The contract holds no ETH and has no payable functions.

## 3. Circuit statement

Private witness:

- `actualAmount`: integer in `[0, 2^64)`.

Public inputs, in ABI order:

| Index | Name | Meaning |
|---:|---|---|
| 0 | `threshold` | order threshold, in `[0, 2^64)` |
| 1 | `orderId` | settlement order id |
| 2 | `supplier` | supplier address widened to a field element |
| 3 | `chainId` | `block.chainid` |
| 4 | `verifyingContract` | settlement address widened to a field element |
| 5 | `registryEpoch` | governance-set monotonic counter |

There is no output signal. The circuit enforces:

```
actualBits = Num2Bits(64)(actualAmount)
thresholdBits = Num2Bits(64)(threshold)
lt = LessThan(64)(actualAmount, threshold)
lt.out === 0
```

`Num2Bits(64)` is applied to **both** inputs. `LessThan(64)` alone decomposes
`in[0] + 2^64 - in[1]` into 65 bits and assumes both inputs already fit in 64
bits. Without the two range checks, `threshold = p - 1` can make a false
statement provable. The old prototype did exactly that; see
`logs/old-defects.log`.

The public inputs do not need a dummy R1CS constraint to be bound. Groth16 binds
all public inputs through the verifier's IC points, so changing any public input
changes the verification equation. The tests mutate each of the six inputs and
expect rejection. The Circom `--inspect` warnings CA01 (public inputs not in
constraints) and CA02 (unused `Num2Bits` outputs in the parent) are expected and
triaged in `docs/TOOL_FINDINGS.md`.

### Compiled shape

Recorded from `snarkjs r1cs info` in `logs/r1cs-info.log`:

```
Curve: bn-128
# of Wires: 202
# of Constraints: 198
# of Private Inputs: 1
# of Public Inputs: 6
# of Labels: 207
# of Outputs: 0
```

Circom reported 193 non-linear constraints and 5 linear constraints.

## 4. Settlement contract

### 4.1 Immutable configuration

| Field | Type | Set at deployment |
|---|---|---|
| `paymentToken` | `IERC20` | immutable |
| `verifier` | `IGroth16Verifier` | immutable |
| `MAX_THRESHOLD` | `uint256` constant | `2^64 - 1` |

`paymentToken` and `verifier` cannot be changed. A new token or verifier requires
a new deployment.

### 4.2 Mutable governance state

| Field | Type | Setter | Rule |
|---|---|---|---|
| `treasury` | `address` | `setTreasury` | non-zero, not the contract |
| `probeDeposit` | `uint256` | `setProbeDeposit` | non-zero; applies to future orders only |
| `registryEpoch` | `uint256` | `setRegistryEpoch` | strictly increasing and `< SNARK_SCALAR_FIELD` |
| `nextOrderId` | `uint256` | internal | starts at 1, increments per order |

Governance uses OpenZeppelin `Ownable2Step`. Ownership transfer is two-step.
There is no timelock, multisig requirement, or pause in v1. The owner can change
the treasury, change the deposit for future orders, and advance the epoch. It
cannot move funds out of an open order, change an existing order's supplier or
amount, or bypass proof verification.

`registryEpoch` is also bounded by `SNARK_SCALAR_FIELD` (the BN254 scalar field
modulus `r`, the same constant as in `contracts/Verifier.sol`) in both the
constructor and `setRegistryEpoch`. The generated verifier rejects public
signals `>= r`, so an epoch `>= r` would make every subsequent
`submitThresholdProof` revert while the epoch can only increase. The bound
keeps governance from bricking fulfilment by misconfiguration.

### 4.3 Order storage

```solidity
struct Order {
    address buyer;
    address supplier;
    uint256 paymentAmount;
    uint256 depositAmount;
    uint64 threshold;
    uint64 expiry;
    OrderStatus status;
}
```

`OrderStatus` is `None, Created, Fulfilled, Cancelled, Expired` (0..4). The
mapping is public: `orders(uint256)`. The deposit is stored per order at creation,
so later `setProbeDeposit` calls do not change existing orders.

### 4.4 State machine

```
Created -> Fulfilled   submitThresholdProof, supplier only, now < expiry, valid proof
Created -> Cancelled   cancelOrder, buyer only, now < expiry
Created -> Expired     refundExpired, anyone, now >= expiry
```

`Fulfilled`, `Cancelled`, and `Expired` are terminal. There is no transition out
of a terminal state.

Boundary semantics:

- `createOrder` requires `expiry > block.timestamp`.
- `submitThresholdProof` requires `block.timestamp < expiry`.
- `cancelOrder` requires `block.timestamp < expiry`.
- `refundExpired` requires `block.timestamp >= expiry`.

An order is live while `block.timestamp < expiry` and expired when
`block.timestamp >= expiry`. At exactly `expiry` the order is expired: proof
submission and cancellation are rejected and the refund is available. There is
no timestamp at which no action is possible.

### 4.5 Functions

```solidity
function createOrder(
    address supplier,
    uint256 paymentAmount,
    uint256 threshold,
    uint64 expiry
) external returns (uint256 orderId);

function submitThresholdProof(
    uint256 orderId,
    uint256[2] calldata pA,
    uint256[2][2] calldata pB,
    uint256[2] calldata pC,
    uint256[6] calldata pubSignals
) external;

function cancelOrder(uint256 orderId) external;
function refundExpired(uint256 orderId) external;
```

`createOrder` validation:

- `supplier != address(0)` and `supplier != address(this)`;
- `paymentAmount > 0`;
- `threshold <= 2^64 - 1`;
- `expiry > block.timestamp`;
- `probeDeposit > 0`.

It writes the order before pulling tokens (CEI), then pulls exactly
`paymentAmount + probeDeposit`. A fee-on-transfer token makes the measured
balance delta smaller than the requested amount and the call reverts with
`"fee-on-transfer unsupported"`.

`submitThresholdProof` validation order:

1. order status is `Created`;
2. caller is `order.supplier`;
3. `block.timestamp <= order.expiry`;
4. `pubSignals[0] == order.threshold`;
5. `pubSignals[1] == orderId`;
6. `pubSignals[2] == uint256(uint160(order.supplier))`;
7. `pubSignals[3] == block.chainid`;
8. `pubSignals[4] == uint256(uint160(address(this)))`;
9. `pubSignals[5] == registryEpoch`;
10. `verifier.verifyProof(pA, pB, pC, pubSignals)` returns true.

Only then does it set `status = Fulfilled`, emit `OrderFulfilled`, push
`paymentAmount` to the supplier and `depositAmount` to the buyer. The state write
precedes the token interactions, and the function is `nonReentrant`.

`cancelOrder` sets `status = Cancelled`, refunds `paymentAmount` to the buyer,
and sends `depositAmount` to the treasury. `refundExpired` sets
`status = Expired` and returns `paymentAmount + depositAmount` to the buyer. Both
are `nonReentrant` and use `SafeERC20`.

### 4.6 Events

| Event | Fields |
|---|---|
| `OrderCreated` | `orderId`, `buyer`, `supplier`, `paymentAmount`, `depositAmount`, `threshold`, `expiry` |
| `OrderFulfilled` | `orderId`, `supplier`, `paymentAmount`, `depositAmount` |
| `OrderCancelled` | `orderId`, `buyer`, `paymentAmount`, `depositAmount` |
| `OrderExpired` | `orderId`, `buyer`, `paymentAmount`, `depositAmount` |
| `ProbeDepositUpdated` | `oldDeposit`, `newDeposit` |
| `RegistryEpochUpdated` | `oldEpoch`, `newEpoch` |
| `TreasuryUpdated` | `oldTreasury`, `newTreasury` |

### 4.7 Invariants

For a standard ERC-20 with no external balance changes and no rebasing:

- The contract's token balance equals the sum of
  `paymentAmount + depositAmount` over all `Created` orders.
- Every terminal order contributes zero to that sum.
- An order id is never reused.
- A fulfilled order cannot be fulfilled again, cancelled, or expired.
- A cancelled order cannot be refunded or fulfilled.
- An expired order cannot be fulfilled or cancelled.

The randomized test in `test/settlement/conservation.test.js` checks the balance
invariant after each operation and drains all open orders at the end. This is a
test, not a formal proof.

### 4.8 Token assumptions

v1 supports standard ERC-20 tokens that:

- return `true` on success or revert on failure;
- transfer exactly the requested amount (no fee-on-transfer);
- do not rebase;
- do not have transfer hooks that change the settlement contract's accounting;
- do not block transfers selectively.

`SafeERC20` handles tokens that return no data or `false`. Exact balance-delta
checks reject fee-on-transfer on both the pull and the push. Rebasing tokens and
tokens with external balance changes are unsupported and can break the
conservation invariant. There is no allowlist and no token upgrade path; a new
token requires a new deployment.

### 4.9 Deposit rule

The deposit is a single absolute amount in the payment token's smallest unit,
set by governance. It is not a percentage and not a USD amount. There is no
oracle.

Option A, as approved by the authors:

- success: deposit returns to the buyer;
- buyer cancellation before expiry: deposit goes to the treasury;
- expiry: deposit returns to the buyer with the payment.

The contract does not enforce a minimum `paymentAmount`. A buyer can create an
order with `paymentAmount = 1` smallest unit. If the supplier fulfils it, the
buyer pays one unit and learns one comparison bit. This is a documented residual
weakness, not a hidden guarantee. See `docs/THREAT_MODEL.md` and
`logs/probing-simulation.log`.

## 5. Verification key and setup

`keys/verification_key.json` and `contracts/Verifier.sol` are generated from the
ceremony zkey. The key material the suite needs - `keys/ThresholdProof.r1cs`,
`keys/ThresholdProof.wasm` and `keys/ThresholdProof.zkey` - is committed, so a
fresh clone runs `npm ci && npm test` without a ceremony. `keys/ceremony.json`
records SHA-256 hashes of each of those artifacts, of the ptau, and of
`circuits/ThresholdProof.circom`.

The setup is **DEVELOPMENT-ONLY**. `scripts/setup-ceremony.js` uses public fixed
entropy strings and performs three ptau contributions plus three zkey
contributions, but a run is **not** reproducible: `snarkjs` seeds every
contribution with 64 CSPRNG bytes, so each run yields a different key.
`snarkjs powersoftau verify` and `snarkjs zkey verify` both pass
(`logs/ceremony.log`), but that only checks transcript consistency. It does not
establish that no contributor retained toxic waste. The script writes only to
`build/` unless `--write-repo` is passed. A real deployment needs a separate
ceremony with independent contributors and a published transcript.

## 6. Reproducibility contract

The recorded results are tied to:

- Node.js 24.15.0, npm 11.12.1;
- Circom 2.2.3 (official Windows binary, SHA-256 pinned in
  `scripts/install-circom.js`);
- snarkjs 0.7.6, circomlib 2.0.5;
- solc 0.8.28, optimizer 200, EVM target cancun;
- Hardhat 2.26.3, chain id 31337;
- OpenZeppelin Contracts 5.4.0, ethers 6.15.0.

Different hosts will produce different off-chain timing. Gas is more stable but
can vary with storage warmth, order id size, and compiler settings. The
measurement script prints the exact environment and the git commit.

`node scripts/reproduce.js` never re-keys: it runs the regression, the circuit
compile, the tests, the measurements and the simulations, then fails unless
`npm run check:clean` finds no tracked file outside `logs/` modified.

## 7. Interfaces and files

- `contracts/interfaces/IGroth16Verifier.sol`: structural interface for the
  generated verifier. The generated contract does not inherit it; the integration
  test checks the ABI and signal order.
- `contracts/interfaces/ICreditAsset.sol`: reserved boundary for a future
  credit-asset transfer/retirement design. v1 does not deploy or call it.
- `contracts/mocks/`: test tokens and `VerifierHarness`. The harness is
  measurement-only and is not part of the settlement protocol.

## 8. Versioning

This is v1.0.0 of the reference implementation. The public-input layout is
**not** backward compatible with the prototype: the old verifier took
`uint[2]` and the old README passed `uint[1]`. Any old proof, key, or verifier is
invalid for this circuit.
