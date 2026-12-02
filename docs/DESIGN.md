# H2Ledger v1 design note (historical)

Status: **historical**. This note records the design proposal that preceded the
implementation. The authors approved Option A (deposit rule), a single ERC-20 per
deployment, and forfeited deposits to a governance treasury. The implemented
specification is `docs/SPEC.md`; this file is retained for provenance. Statements
below about "proposed" or "awaiting approval" describe the design stage, not the
current code.

Everything marked VERIFIED below was run in this workspace; the raw output is in
`logs/`.

## 1. What v1 proves

For a supplier address `S`, an order id `O`, a threshold `T`, the deployment chain
id `C`, the settlement contract address `V`, and a registry epoch `E`, the prover
knows an integer `A` such that:

```
0 <= A < 2^64
0 <= T < 2^64
A >= T
```

The proof reveals `T, O, S, C, V, E`. It does not reveal `A`.

This is a narrow privacy claim. Thresholds, payment amounts, addresses, timing,
token balances, and order counts are public. See `docs/LIMITATIONS.md` (to be
written) and the threat model.

## 2. Public-input layout (proposed)

The circuit has **no output signal**. `isValid` is removed rather than constrained
to `1`. The inequality is enforced by `lt.out === 0`. This avoids an unnecessary
public input and removes the old interface ambiguity.

| Index | Signal | Width | Supplied by | Contract check |
|---:|---|---:|---|---|
| 0 | `threshold` | `< 2^64` | order | `== order.threshold` |
| 1 | `orderId` | `uint256` | order id | `== orderId` |
| 2 | `supplier` | `uint160` | order supplier | `== uint256(uint160(order.supplier))` |
| 3 | `chainId` | `uint256` | `block.chainid` | `== block.chainid` |
| 4 | `verifyingContract` | `uint160` | `address(this)` | `== uint256(uint160(address(this)))` |
| 5 | `registryEpoch` | `uint256` | contract state | `== registryEpoch` |

Circom orders outputs first. With zero outputs, the public inputs appear in the
order they are declared in the main component. This was observed, not assumed:

- Prototype `build/prototype/ThresholdProof.circom` compiled to
  `public inputs: 6`, `public outputs: 0`, `non-linear constraints: 193`,
  `constraints: 198`, `wires: 202`.
- A valid proof for `threshold=3000, orderId=1, supplier=161, chainId=31337,
  verifyingContract=178, registryEpoch=1` produced
  `public.json = ["3000","1","161","31337","178","1"]`.
- Changing only `orderId` in `public.json` made `snarkjs groth16 verify` reject
  the proof (`status=1`).
- Raw output: `logs/prototype.log`.

### Why there is no "dummy square" binding constraint

Groth16 binds every public input through the verifier's IC points. A public input
does not need to appear in a non-trivial R1CS constraint to be bound: changing it
changes the verification equation. The prototype confirms this for `orderId`.
The final tests will tamper with each of the six public inputs individually and
expect rejection.

A dummy constraint would add cost without adding binding. We do not add one.

## 3. Circuit (proposed final shape)

```circom
pragma circom 2.1.0;

include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

template ThresholdProof() {
    signal input actualAmount;       // private
    signal input threshold;          // public
    signal input orderId;            // public
    signal input supplier;           // public, uint160
    signal input chainId;            // public
    signal input verifyingContract;  // public, uint160
    signal input registryEpoch;      // public

    component actualBits = Num2Bits(64);
    actualBits.in <== actualAmount;

    component thresholdBits = Num2Bits(64);
    thresholdBits.in <== threshold;

    component lt = LessThan(64);
    lt.in[0] <== actualAmount;
    lt.in[1] <== threshold;
    lt.out === 0;
}

component main {
    public [threshold, orderId, supplier, chainId, verifyingContract, registryEpoch]
} = ThresholdProof();
```

`Num2Bits(64)` on both inputs is required. `LessThan(64)` only decomposes
`in[0] + 2^64 - in[1]` into 65 bits; it assumes both inputs already fit in 64
bits. The prototype rejected `a < t`, `t = 2^64`, `t = p-1`, `a = 2^64`, and
`a = p-1` at witness generation, and accepted `a > t`, `a == t`, `a = 0, t = 0`,
and `a = t = 2^64-1` (`logs/prototype.log`).

## 4. State machine (proposed)

```
                    createOrder
                        |
                        v
                    +--------+
                    |Created |
                    +--------+
                     /  |   \
       submitProof  /   |    \  refundExpired (after expiry)
       (valid)     /    |     \
                  v     |      v
           +-----------+|   +---------+
           | Fulfilled ||   | Expired |
           +-----------+|   +---------+
                        | cancelOrder (buyer, before expiry)
                        v
                  +-----------+
                  | Cancelled |
                  +-----------+
```

Terminal states: `Fulfilled`, `Cancelled`, `Expired`. No transition out of a
terminal state.

| Transition | Caller | Preconditions | Token movements |
|---|---|---|---|
| `createOrder` | buyer | valid addresses, `paymentAmount > 0`, `threshold < 2^64`, `expiry > now` | buyer -> contract: `paymentAmount + probeDeposit` |
| `submitThresholdProof` | supplier only | `Created`, `now <= expiry`, all six public signals match, verifier returns true | contract -> supplier: `paymentAmount`; contract -> buyer: `probeDeposit` |
| `cancelOrder` | buyer only | `Created`, `now <= expiry` | contract -> buyer: `paymentAmount`; contract -> treasury: `probeDeposit` |
| `refundExpired` | anyone | `Created`, `now > expiry` | contract -> buyer: `paymentAmount + probeDeposit` |

`submitThresholdProof` is one-shot: the first successful call sets `Fulfilled`.
A replayed proof for the same order reverts. A proof for order `O1` cannot be used
for order `O2` because `orderId` is a public input and is checked. A proof for
another chain or another settlement contract fails the `chainId` /
`verifyingContract` checks. A proof for an old registry epoch fails after
`setRegistryEpoch`.

## 5. Contract interface (proposed)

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

The generated verifier will expose exactly:

```solidity
function verifyProof(
    uint[2] calldata _pA,
    uint[2][2] calldata _pB,
    uint[2] calldata _pC,
    uint[6] calldata _pubSignals
) public view returns (bool);
```

The integration test will compile the generated verifier and assert that this
ABI is what the settlement contract calls.

## 6. Deposit rule (decision needed)

**Recommendation (Option A):** one `probeDeposit` per order, denominated in the
payment token's smallest unit. The contract is deployed for a single ERC-20
payment token; there is no price oracle. `probeDeposit` is a governance-set
absolute amount, stored per order at creation. On success the deposit returns to
the buyer; on buyer cancellation before expiry it goes to the treasury; on expiry
it returns to the buyer with the payment.

Why: it gives a real refund path (the old design had none), it prices active
cancel-after-probing, and it avoids a USD/wei unit mismatch. It does **not** fully
price a patient attacker who lets orders expire. That residual is stated in the
threat model and the probing simulation.

**Option B (stronger, harsher):** refund the deposit only on successful
fulfilment; forfeit it to the treasury on both cancellation and expiry. This
prices every unfulfilled order, including passive expiry, but an honest buyer
whose supplier never responds loses the deposit.

**Option C:** split the deposit on cancellation between supplier and treasury.
Not recommended for v1: it gives a supplier an incentive to induce cancellation.

**Decision (recorded after this proposal): Option A was approved.** The
implementation follows Option A. The residual probing weakness is documented in
`docs/THREAT_MODEL.md` and measured in `logs/probing-simulation.log`.

## 7. Security properties and residual risks (proposal)

- **Soundness of the inequality:** enforced by `Num2Bits(64)` on both inputs and
  `lt.out === 0`. The old false-statement proof is a regression fixture and must
  fail on the new circuit.
- **Range checks:** both inputs are 64-bit. `a = 2^64`, `t = 2^64`, `t = p-1`,
  `a = p-1` fail witness generation.
- **Replay:** order id, supplier, chain id, verifying contract, and registry
  epoch are public inputs checked by the contract; order status is one-shot.
- **Cross-order reuse:** rejected by the `orderId` check.
- **Cross-chain / cross-contract reuse:** rejected by `chainId` and
  `verifyingContract`.
- **Stale proofs:** rejected after `registryEpoch` changes.
- **Reentrancy:** `ReentrancyGuard` on all state-changing entry points; state is
  updated before token transfers. The verifier call is `view` (staticcall).
- **Unsafe ERC-20:** `SafeERC20`; incoming and outgoing fee-on-transfer are
  rejected by exact balance-delta checks. Rebasing tokens and tokens with
  external balance changes are unsupported and documented as such.
- **Escrow conservation:** for a standard token with no external balance changes,
  `token.balanceOf(contract) == sum(paymentAmount + depositAmount)` over
  `Created` orders. Tested with randomized operation sequences; not a formal
  proof.
- **Setup compromise:** the recorded setup is a **development ceremony** with
  three scripted contributions. It is not a production ceremony. A retained
  toxic-waste transcript could forge proofs. See `docs/THREAT_MODEL.md`.
- **Threshold probing:** priced, not prevented. The deposit is the price
  parameter; the simulation will state its assumptions.
- **Public metadata:** thresholds, payment amounts, addresses, timing, token,
  deposit, and epoch are public. Only the exact quantity is hidden.
- **Post-quantum:** Groth16/BN254 is not post-quantum safe. No PQC claim will be
  made.
- **Licensing:** the snarkjs-generated verifier is GPL-3.0. The rest of the repo
  is MIT. The combined-work licensing question is flagged for the authors.

## 8. Measurement plan (proposal)

1. Generate at least 30 distinct valid proofs with different `actualAmount`,
   `threshold`, and binding values.
2. Record receipts on a local Hardhat network with printed hardfork, solc version,
   optimizer settings, and chain id.
3. Report `gasUsed` for verifier deployment, settlement deployment, createOrder,
   successful submitThresholdProof, failed-proof revert, cancel/refund, and
   expiry refund. Separate the 21,000 intrinsic base, calldata, verifier
   execution, and storage/token transfer components where the data allows.
4. Off-chain: measure witness generation and proving time in-process, after
   warm-up, N >= 30; report mean, standard deviation, min, max, CPU, RAM, Node
   version, and whether any multi-threading was configured.
5. Fiat cost: explicit formula with dated or parameterised gas price and ETH
   price; arithmetic done by script, not by hand.

## 9. Decisions requested from the authors (historical)

The implementation stage resolved the first four items as follows:

1. **Deposit rule:** Option A (approved).
2. **Payment token:** single ERC-20 per deployment (approved).
3. **Treasury:** forfeited deposits go to a governance-controlled treasury
   address, not the supplier (approved).
4. **Registry epoch:** a governance-set monotonic counter is the v1 placeholder.
   No CertifHy/I-REC/GO integration is claimed.

Still open for the authors:

5. **Licensing:** the repository contains a GPL-3.0 generated verifier and MIT
   code. The combined-work question is flagged, not resolved. See
   `contracts/LICENSE`.
6. **Proof system scope:** no PQC, recursion, aggregation, or multi-attribute
   proofs are claimed in v1. This remains the v1 scope.
7. **Probing economics:** whether to add a minimum payment or separate probe fee
   to price micro-payment and patient-expiry probing. See
   `docs/THREAT_MODEL.md`.
