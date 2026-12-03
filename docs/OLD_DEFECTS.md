# Old prototype defects and v1 dispositions

This file maps the defect list from the mission brief to the evidence in this
repository and to the v1 change. The numbering follows the working list used in
this repository. If the brief's numbering differs, the defect descriptions and
evidence still apply.

Status meanings:

- **FIXED** — v1 implements a change and a test exercises it.
- **SCOPED OUT** — v1 explicitly does not implement it and says so.
- **DOCUMENTED** — v1 keeps a known weakness but states it and, where possible,
  measures it.
- **NOT RUN** — no evidence was produced.

| # | Old defect | Evidence | v1 disposition | Residual |
|---:|---|---|---|---|
| 1 | The circuit's `isValid` output was unconstrained, so a proof for `actual < threshold` verified. | `logs/old-defects.log`: `actual=5, threshold=10` produced public signals `["0","10"]` and `snarkjs groth16 verify` returned OK. | **FIXED.** `isValid` was removed; the statement is enforced by `lt.out === 0`. `test/circuit/threshold.test.js` rejects the false statement at witness generation. | The circuit is not formally verified. |
| 2 | Neither comparand was range-checked. `LessThan(64)` assumes 64-bit inputs. | `logs/old-defects.log`: `threshold = p-1` and `actual = 2^64` both produced verifying proofs. | **FIXED.** `Num2Bits(64)` on both `actualAmount` and `threshold`; tests reject `2^64`, `p-1`, and boundary cases. | 64-bit bound is a design choice; larger amounts are unsupported. |
| 3 | The generated verifier's ABI/public-signal order did not match the README example. | `logs/old-abi.log`: generated verifier took `uint[2]`; README passed `uint[1]` and compared `_pubSignals[0]` to `threshold`, which was actually `isValid`. | **FIXED.** No output signal; generated verifier takes `uint256[6]`; integration test calls it directly and checks signal order. | ABI changes are breaking; old proofs/keys are invalid. |
| 4 | Performance and size numbers were not reproducible or were arithmetically inconsistent. | Old README claimed 128 constraints, 193 wires, 2,850,000 deployment gas, 289,096 verification gas, ~100 ms verification, ~1–2 s proving, and ~$0.87 per verification. Old R1CS actually has 69 constraints and 71 wires (`logs/old-defects.log`). | **FIXED for v1.** `logs/measurements.json` records 198 constraints, 202 wires, 445,821 verifier deployment gas, 297,825 median submit gas, 7.743 ms median off-chain verification, 32.067 ms median proving. Old numbers are not cited. | Old deployment was not reproduced; v1 numbers are local Hardhat, not mainnet. |
| 5 | No replay binding: the old example only checked `threshold` and told applications to add nonces/timestamps. | Old README "What is Not Protected"; old example contract had no order id, chain id, contract address, or epoch binding. | **FIXED.** Public inputs bind `orderId`, `supplier`, `chainId`, `verifyingContract`, and `registryEpoch`; contract checks all six. Tests cover cross-order, cross-chain, cross-contract, and stale-epoch rejection. | Proof is not bound to `paymentAmount`, `expiry`, or buyer address. |
| 6 | No escrow, lifecycle, cancellation, or refund path. | Old repository had only a verifier and a README example that set `order.fulfilled = true`; no token escrow. | **FIXED.** `H2LedgerSettlement` implements the `Created` to `Fulfilled`, `Cancelled`, or `Expired` lifecycle, escrow, cancellation, and permissionless expiry refund. Tests assert exact token flows. | No dispute resolution; token liveness assumptions apply. |
| 7 | No supplier authorization. | Old example did not check `msg.sender`; anyone could submit a proof. | **FIXED.** `require(msg.sender == order.supplier, "not supplier")`; test covers another account. | Supplier may be a contract; off-chain identity is not established. |
| 8 | No one-shot fulfilment. | Old example set a boolean but did not prevent repeated calls or define terminal states. | **FIXED.** `OrderStatus` terminal state; second fulfilment reverts with `"order not open"`; test covers it. | None known within the state machine. |
| 9 | Unsafe ERC-20 handling was not addressed. | Old code had no token transfers; the README example had no `SafeERC20`, balance checks, or token assumptions. | **FIXED for standard tokens.** `SafeERC20`; exact balance-delta checks on pull and push; fee-on-transfer and false-return tests. | Rebasing and hook tokens are unsupported; no allowlist. |
| 10 | No reentrancy protection or CEI discipline. | Old code had no token interactions, so the issue was latent in the design. | **FIXED.** `ReentrancyGuard` on every token-moving entry point (`createOrder`, `submitThresholdProof`, `cancelOrder`, `refundExpired`); state writes before token pushes; malicious-token reentrancy test. | A token can still revert or consume gas. |
| 11 | The trusted setup was a simulated/dev setup but presented without a clear security boundary. | Old README described a "simulated MPC ceremony" and implied production mitigation; no ceremony record or hashes. | **FIXED for self-containment, not for security.** `scripts/setup-ceremony.js` is explicitly DEVELOPMENT-ONLY; 3 ptau + 3 zkey contributions; `keys/ceremony.json` records hashes of the committed key material; the resulting key is committed under `keys/` so a fresh clone can run the suite; `logs/ceremony.log` shows both verify commands pass. | The setup provides no security against a setup compromise - the proving key is public by construction. A real ceremony is NOT RUN. |

## Additional documentation overclaims

These were not in the numbered list but were present in the old README and are
removed:

| Old claim | Disposition |
|---|---|
| "Perfect ZK" and "zero information leakage" | Removed. Only `actualAmount` is private; thresholds, addresses, amounts, timing, token, deposit, and epoch are public. No formal ZK analysis. |
| "Soundness 2^-254" | Removed as an unsupported numeric claim. Soundness relies on Groth16/BN254 assumptions and is not formally verified here. |
| "~$0.87 per verification" | Removed. Fiat cost is a parameterised formula with caller-supplied gas price and ETH/USD. |
| "Compatible with Arbitrum/Optimism" | Removed as an untested deployment claim. No L2 deployment was run. |
| "Enterprise markets ... 2^40 headroom" | Removed as marketing. The circuit supports 64-bit integers; domain adequacy is not measured. |
| "Production" framing | Removed. The repository is a research reference implementation with a development-only setup. |

## Old artifacts removed

The following old generated files were removed because they encoded the
defective circuit or untraceable numbers:

- `proofs/proof_pass.json`, `proofs/public_pass.json`, `proofs/gas_metrics.json`;
- `scripts/verify_metrics.js`;
- the old `README.md` content (replaced by this repository's README).

The old circuit source (`circuits/credit_proof.circom`) and its checked-in
`credit_proof.r1cs`/`.sym` remain so the old defects can be reproduced with
`npm run test:old`. The old generated verifier is preserved in git history, not
as the active verifier.
