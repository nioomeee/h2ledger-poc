# H2Ledger v1 limitations

This file lists what the reference implementation does not do, what it assumes,
and what remains weak. It is deliberately blunt. The evidence table is
`docs/CLAIMS.md`.

## 1. Review and assurance

- **No external security review.** No third-party audit report exists.
- **No formal verification.** The circuit, verifier, and settlement contract are
  tested, not proved.
- **No exhaustive state-space exploration.** The conservation test is randomized
  with a fixed seed.
- **No reproducible-build attestation.** Versions and hashes are recorded, but
  dependency builds are not independently reproduced.
- **Generated code is not hand-reviewed line by line.** `contracts/Verifier.sol`
  is snarkjs output. It is tested through its ABI and signal order.

## 2. Trusted setup

- The included Groth16 setup is **DEVELOPMENT-ONLY**.
- `scripts/setup-ceremony.js` uses public fixed entropy strings, but a run is
  **not** reconstructable: `snarkjs` also seeds every contribution with 64
  CSPRNG bytes (`node_modules/snarkjs/src/misc.js`, `getRandomRng`). Each run
  produces a different key.
- Because of that, the key material the suite needs is committed under `keys/`
  (`ThresholdProof.r1cs`, `ThresholdProof.wasm`, `ThresholdProof.zkey`) and is
  the single source of truth. Anyone reading this repository holds the
  development proving key and can therefore produce proofs that the committed
  `contracts/Verifier.sol` accepts. That is deliberate - a fresh clone must be
  able to run `npm ci && npm test` - and it means the committed verifier is
  **not** a security boundary for anything deployed with this key.
- The setup performs three ptau contributions and three zkey contributions, and
  `snarkjs` verifies the transcript. That proves transcript consistency, not that
  no contributor retained toxic waste.
- A real deployment needs a separate ceremony with independent contributors, a
  published transcript, and an independent verification procedure. That is not
  done here.
- `keys/ceremony.json` records SHA-256 hashes of every committed artifact and of
  `circuits/ThresholdProof.circom`;
  `test/circuit/committed-keys.test.js` re-checks them. The ptau and the
  intermediate contributions stay under `build/` and are not committed.

## 3. Privacy

- Only `actualAmount` is private. The following are public: threshold, order id,
  supplier address, buyer address, chain id, settlement address, registry epoch,
  payment amount, deposit amount, token, expiry, order count, timing, and gas
  patterns.
- The proof does not hide that a proof was submitted or which supplier submitted
  it.
- Off-chain proving may leak side-channel information about the witness through
  timing, memory, or power. No side-channel study was performed.
- There is no formal zero-knowledge analysis. The privacy claim relies on the
  Groth16 construction and the circuit's public/private partition.
- A successful proof reveals the comparison result implicitly: the transaction
  succeeds only if `actualAmount >= threshold`.
- The contract does not hide order history. Public state and events are readable.

## 4. Threshold probing

Option A prices active cancellation, not all probing:

- **Patient expiry:** a buyer can wait for expiry and get payment + deposit back.
  The cost is gas and capital lockup.
- **Micro-payment success:** `paymentAmount` has no minimum. A buyer can set
  `paymentAmount = 1` smallest unit. If the supplier fulfils, the buyer pays one
  unit and learns one comparison bit; the deposit returns.
- **No rate limit or sybil resistance:** one address can create many orders.
- **Supplier cooperation:** the supplier can refuse to answer, so probing is not
  guaranteed to succeed.
- **No protocol fee:** there is no separate charge for creating or cancelling an
  order beyond gas and the deposit rule.

The simulation in `logs/probing-simulation.log` quantifies these paths. Possible
fixes (minimum payment, separate probe fee, rate limit, eligibility gate) are not
implemented. They need author approval because they change the commercial flow.

A minimum payment of one token was simulated without changing the contract; the
raw run is `logs/fixes/f11-min-payment-simulation.log`. Per successful micro
probe the buyer's token cost rises from 1 smallest unit to
1,000,000,000,000,000,000 smallest units, an increase of
999,999,999,999,999,999. Measured gas rises by 60 (481,928.2 to 481,988.2) because
the larger payment amount has fewer zero bytes in calldata. This is a simulation
of a rule only; v1 still has no minimum payment.

## 5. Registry and credit semantics

- `registryEpoch` is a governance-set monotonic counter. It is a placeholder, not
  a binding to CertifHy, I-REC, Guarantees of Origin, or any registry.
- The circuit proves a comparison about a private number. It does not prove that
  the number corresponds to real, certified, or unretired credits.
- No credit-asset transfer or retirement is implemented.
  `contracts/interfaces/ICreditAsset.sol` is a reserved boundary only.
- No double-retirement protection, certificate id binding, vintage, location, or
  production-method attributes are proven.
- No multi-attribute or range proof is implemented.

## 6. Payment token assumptions

- One ERC-20 payment token per deployment. A new token requires a new deployment.
- Standard exact-transfer tokens only. Fee-on-transfer is rejected on both pull
  and push.
- Rebasing tokens and tokens with external balance changes are unsupported and
  can break the conservation invariant.
- Blacklisting and pausable ERC-20 tokens are unsupported. Transfers to or from
  blacklisted accounts revert, and paused tokens prevent every token-moving
  entry point from succeeding. The exact outcomes are in the table below.
- Tokens with transfer hooks can revert or consume gas. There is no token
  allowlist and no upgrade path.
- A token that becomes fee-on-transfer after orders are open can make pushes
  revert, leaving orders `Created`.
- The contract holds no ETH and has no payable functions.
- The deposit is an absolute amount in token smallest units, not a USD amount.
  There is no oracle.

### Blacklisted or paused token outcomes

`test/settlement/security.test.js` asserts the exact revert, the resulting order
state, and the token balances for each row. "Recoverable" means a normal on-chain
path exists without the token admin; "funds locked until token admin acts" means
no settlement-contract or owner call can move the escrow.

| Token condition | Action | Exact revert | Order state | Token balances | Outcome |
|---|---|---|---|---|---|
| Buyer blacklisted | `refundExpired` after expiry | `blacklisted` | `Created` | escrow unchanged; buyer unchanged | **Funds locked until token admin acts.** The buyer can do nothing on-chain: there is no pull/withdraw path and the owner has no rescue. The token admin must unblacklist the buyer; then anyone can call `refundExpired`. |
| Treasury blacklisted | `cancelOrder` before expiry | `blacklisted` | `Created` | whole transaction rolls back; buyer, old treasury, and escrow unchanged | **Recoverable.** The owner calls `setTreasury(cleanAddress)`; `cancelOrder` then succeeds and pays the payment to the buyer and the deposit to the new treasury. |
| Supplier blacklisted | `submitThresholdProof` | `blacklisted` | `Created` | escrow unchanged; supplier unchanged | **Recoverable.** The buyer is not blocked, so after expiry `refundExpired` returns payment + deposit. |
| Token paused | `createOrder` | `paused` | no order (`None`); `nextOrderId` unchanged | no balances move | **Recoverable after unpause**; nothing is escrowed yet. |
| Token paused | `submitThresholdProof` | `paused` | `Created` | escrow unchanged; supplier unchanged | **Funds locked until token admin acts.** After unpause, the same proof can be submitted. |
| Token paused | `cancelOrder` | `paused` | `Created` | escrow unchanged; buyer unchanged | **Funds locked until token admin acts.** After unpause, cancellation succeeds. |
| Token paused | `refundExpired` | `paused` | `Created` | escrow unchanged; buyer unchanged | **Funds locked until token admin acts.** After unpause, the refund succeeds. |

## 7. Governance and operations

- The owner can change the treasury, change the probe deposit for future orders,
  and advance the registry epoch.
- Advancing the epoch invalidates proofs for the old epoch. The owner can grief
  in-flight proofs.
- The owner can redirect future forfeited deposits by changing the treasury.
- There is no timelock, multisig requirement, pause, or emergency rescue.
- There is no admin withdrawal of open-order escrow. That protects funds but also
  means a stuck token or censored chain has no admin fallback.
- Ownership transfer is two-step (`Ownable2Step`), but the new owner is not
  validated beyond being non-zero.
- There is no deployment script for a public network, no address book, and no
  upgrade path.

## 8. Liveness and expiry

- Expiry uses `block.timestamp`. Miner or sequencer drift affects the exact
  boundary. An order is live while `block.timestamp < expiry` and expired when
  `block.timestamp >= expiry`: at exactly `expiry`, submission and cancellation
  are rejected and the refund is available.
- If the token blocks a transfer to the buyer or treasury, the terminal action
  reverts and the order stays `Created`.
- If the chain censors the refund transaction, funds stay escrowed.
- There is no dispute resolution or arbitration.
- A supplier can choose not to submit; the buyer can cancel before expiry or wait
  for a refund after expiry.

## 9. Proof and circuit scope

- 64-bit amounts only. Values at or above `2^64` are rejected at witness
  generation.
- The circuit proves only `actualAmount >= threshold`. It does not prove an upper
  bound, a range, a sum, a set membership, or a multi-attribute statement.
- The proof is not bound to `paymentAmount`, `expiry`, or the buyer address. The
  contract state still controls release, but a proof can be reused across two
  orders only if all six public inputs collide. `orderId` is unique per
  deployment.
- No recursion, aggregation, or proof compression.
- No post-quantum security. Groth16/BN254 is not post-quantum.
- The circuit is small, but a Circom or circomlib bug is not excluded.

## 10. Gas and denial of service

- A malformed proof can consume a large amount of gas before reverting. In the
  recorded run, an off-curve G1 coordinate with a 3,000,000 gas limit consumed
  2,909,308 gas. The submitter pays, so this is self-griefing unless a relayer or
  subsidy pays. The contract does not cap forwarded gas.
- The verifier call is a pairing check. Gas can vary with input validity and EVM
  implementation.
- There is no batch verification and no aggregation.
- There is no rate limit, so order creation can be spammed if the caller can pay
  gas and the deposit.

## 11. Measurement scope

- All gas and timing numbers are from a local Hardhat network on one Windows
  host. They are not mainnet, L2, multi-client, browser, mobile, GPU, or
  multi-threaded numbers.
- Off-chain timing varies by host and load. The recorded medians are not a
  performance guarantee.
- Fiat costs use caller-supplied gas price and ETH/USD inputs, not observed market
  data.
- The old prototype's claimed 2,850,000 deployment gas, 289,096 verification gas,
  128 constraints, and ~$0.87 figures were not reproduced. They are not used.
- The verifier-call gas is measured through a small harness and includes an
  external call; it is not the pairing cost in isolation.

## 12. Testing gaps

- Hardhat EVM only. No Geth, Erigon, Reth, or other client.
- Mock ERC-20 tokens only. No real stablecoin or token with unusual behavior.
- No fuzzing of the circuit or the verifier.
- No symbolic execution of the circuit.
- No test of governance key compromise or timelock behavior (none exists).
- No test of multi-order proof replay with identical public inputs (requires an
  order-id collision or a second deployment at the same address).
- No test of chain reorgs, mempool privacy, or MEV.
- No test of a production ceremony or a real registry.

## 13. Licensing

- `contracts/Verifier.sol` is generated by snarkjs and is GPL-3.0.
- The rest of the repository is MIT.
- Whether the GPL-3.0 verifier can be combined with the MIT settlement contract
  in a given distribution is a legal question. It is not resolved here.
- See `contracts/LICENSE` and `contracts/Verifier.LICENSE`.

## 14. Open decisions for the authors

1. Minimum payment (for example `paymentAmount >= probeDeposit`) or a separate
   probe fee to price micro-payment probing?
2. Forfeit the deposit on patient expiry, or keep the current full refund?
3. Timelock or multisig for governance before any public deployment?
4. Bind `paymentAmount` and `expiry` as additional public inputs?
5. Which registry, if any, should `registryEpoch` commit to?
6. Is the GPL-3.0 verifier acceptable in the intended distribution?
7. Is a real ceremony in scope, or is the development setup the final artifact
   for the paper?
