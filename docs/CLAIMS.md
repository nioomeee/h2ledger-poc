# H2Ledger v1 claims and evidence

This table is the only source the paper should cite for empirical claims. A claim
may be cited only if its status is **VERIFIED**. **REASONED** means it follows from
the code or from a stated assumption but was not directly measured. **NOT RUN**
means exactly that; it is not evidence of absence.

| Claim | Evidence (file/command) | Status | Caveats |
|---|---|---|---|
| The v1 circuit rejects `actualAmount < threshold` at witness generation. | `test/circuit/threshold.test.js`; `npm test`; `logs/tests.log` | VERIFIED | Witness generation failure, not a proof that verifies false. Test uses `actual=5, threshold=10`. |
| The v1 circuit rejects `actualAmount = 2^64`, `threshold = 2^64`, `threshold = p-1`, and `actualAmount = p-1`. | `test/circuit/threshold.test.js`; `logs/tests.log` | VERIFIED | These are the recorded boundary cases; other field elements are covered by the same `Num2Bits(64)` constraints. |
| The v1 circuit has 198 total constraints (193 non-linear), 202 wires, 6 public inputs, and 0 outputs. | `npm run compile:circuit`; `snarkjs r1cs info`; `logs/r1cs-info.log` | VERIFIED | Shape is specific to Circom 2.2.3, circomlib 2.0.5, and the checked-in source. |
| The old prototype accepted a false statement `actual=5, threshold=10` with public signals `["0","10"]` and a verifying proof. | `npm run test:old`; `logs/old-defects.log` | VERIFIED | Old circuit and development setup only; this is a regression fixture. |
| The old prototype accepted `threshold = p-1` and `actual = 2^64` with verifying proofs. | `npm run test:old`; `logs/old-defects.log` | VERIFIED | Same fixture. The old circuit had no `Num2Bits` range checks. |
| The old generated verifier took `uint[2]` public signals while the old README passed `uint[1]` and compared index 0 to `threshold`. | `logs/old-abi.log`; old `README.md` in git history | VERIFIED | The old README has been replaced; the log preserves the mismatch. |
| The generated v1 verifier takes `uint256[6]` and the six public signals are in the documented order. | `contracts/Verifier.sol`; `test/settlement/security.test.js`; `logs/tests.log` | VERIFIED | ABI/signal order is checked by a direct verifier call in the test. |
| Mutating any one of the six public inputs makes off-chain verification fail. | `test/circuit/threshold.test.js`; `logs/tests.log` | VERIFIED | Off-chain `snarkjs.groth16.verify`; on-chain mutation checks are separate rows. |
| The settlement rejects a proof for a different order id, supplier, chain id, verifying contract, or registry epoch. | `test/settlement/security.test.js`; `test/settlement/admin.test.js`; `logs/tests.log` | VERIFIED | These checks happen before the verifier call. A proof is not bound to `paymentAmount` or `expiry`. |
| Only the order's supplier can submit a proof. | `test/settlement/settlement.test.js`; `logs/tests.log` | VERIFIED | The supplier may be a contract; the contract does not establish off-chain identity. |
| A fulfilled order cannot be fulfilled a second time. | `test/settlement/settlement.test.js`; `logs/tests.log` | VERIFIED | Terminal state is `Fulfilled`; replay of the same proof reverts. |
| A buyer can cancel before expiry; the payment is refunded and the deposit goes to the treasury. | `test/settlement/settlement.test.js`; `logs/tests.log` | VERIFIED | Exact token flows are asserted with `MockERC20`. |
| Anyone can refund an expired order; payment + deposit go to the buyer. | `test/settlement/settlement.test.js`; `logs/tests.log` | VERIFIED | Recipient is fixed; caller cannot redirect funds. |
| A fee-on-transfer token is rejected on the pull and on the push. | `test/settlement/security.test.js`; `logs/tests.log` | VERIFIED | Exact balance-delta checks; rebasing tokens are not supported. |
| A false-returning ERC-20 is rejected. | `test/settlement/security.test.js`; `logs/tests.log` | VERIFIED | `SafeERC20`; test token returns `false`. |
| A reentrant token cannot re-enter `createOrder` successfully. | `test/settlement/security.test.js`; `logs/tests.log` | VERIFIED | `ReentrancyGuard`; test records that the attempt occurred and failed. |
| The contract's token balance equals the sum of open-order escrow after each operation in a randomized sequence. | `test/settlement/conservation.test.js`; `logs/tests.log` | VERIFIED | Randomized test with a fixed seed, not a formal invariant proof. Standard token assumptions apply. |
| The full test suite passes: 19 circuit tests + 50 Hardhat tests = 69. | `npm test`; `logs/tests.log` | VERIFIED | Recorded on the host and toolchain in `logs/environment.log`. |
| The full reproduction driver completes end-to-end. | `node scripts/reproduce.js`; `logs/reproduce.log` | VERIFIED | Local Windows host; it runs the environment record, pinned Circom install, old-defect fixture, compile, tests, measurements, fiat, probing, and the clean-tree check. It does not re-key. Not a CI run. |
| The checked-in CI workflow has run successfully on GitHub-hosted runners. | `.github/workflows/ci.yml`; no workflow run URL exists | NOT RUN | The workflow is checked in but has not been executed here. |
| The development setup performs 3 ptau contributions and 3 zkey contributions and both `verify` commands pass. | `npm run setup`; `logs/ceremony.log`; `keys/ceremony.json` | VERIFIED | Transcript consistency only. The `-e=` strings are public, but snarkjs also mixes CSPRNG bytes into every contribution, so a run is not reconstructable; the committed key under `keys/` is the source of truth and provides no security against a setup compromise. |
| The v1 verifier deployment uses 445,773 gas on local Hardhat. | `npm run measure`; `logs/measurements.json` | VERIFIED | Local chain id 31337, solc 0.8.28, optimizer 200, cancun. Not mainnet. |
| The v1 settlement deployment uses 1,536,308 gas on local Hardhat. | `npm run measure`; `logs/measurements.json` | VERIFIED | Same environment. |
| A valid `submitThresholdProof` uses a median of 297,733 gas over 32 distinct proofs. | `npm run measure`; `logs/measurements.json` | VERIFIED | Local Hardhat; min 297,697, max 314,833 (first submission outlier). Per-proof gas varies by a few gas between runs because Groth16 proofs are randomised. |
| A well-formed but false proof reverts at 264,849 gas. | `npm run measure`; `logs/measurements.json` | VERIFIED | `pi_c` replaced by `pi_a`; reaches the pairing check and reverts `"invalid proof"`. |
| A malformed G1 coordinate with a 3,000,000 gas limit consumed 2,909,309 gas before reverting. | `npm run measure`; `logs/measurements.json` | VERIFIED | Single observation; gas-griefing path, submitter pays. Not a protocol loss. |
| `cancelOrder` / forfeit uses 86,040 gas and `refundExpired` uses 56,068 gas. | `npm run measure`; `logs/measurements.json` | VERIFIED | Single measured order each; local Hardhat. |
| Off-chain witness generation, proving, and verification medians are 9.783 ms, 32.75 ms, and 7.325 ms over 32 proofs. | `npm run measure`; `logs/measurements.json` | VERIFIED | Host- and run-dependent; single-process Node.js; one warm-up excluded. Earlier runs on the same host gave 9.408 / 31.556 / 6.966 ms (`logs/fixes/F2-green-reproduce.log`) and 9.632 / 31.662 / 6.811 ms (`logs/fixes/F8-green-reproduce.log`). |
| The canonical proof is 256 bytes and the submit calldata is 480 bytes. | `logs/measurements.json`; `contracts/H2LedgerSettlement.sol` | VERIFIED | 480 bytes includes selector, `orderId`, proof, and six signals. |
| At assumed 30 gwei and ETH/USD 3000, the median valid submit is about $26.80. | `node scripts/fiat-cost.js`; `logs/fiat-cost.log` | VERIFIED | The arithmetic is verified; the gas price and ETH/USD are caller-supplied inputs, not observed prices. |
| Active cancellation costs the buyer the deposit; patient expiry returns it. | `npm run simulate:probing`; `logs/probing-simulation.json` | VERIFIED | N=10 per strategy; local Hardhat. Token deltas exclude gas. |
| A successful micro-payment probe (`paymentAmount=1`) costs the buyer 1 smallest unit plus gas and reveals one comparison bit. | `npm run simulate:probing`; `logs/probing-simulation.json` | VERIFIED | N=10; the supplier must choose to fulfil. This is a residual weakness, not a prevention claim. |
| The circuit's inequality is sound under the standard Groth16/BN254 assumptions. | Circuit source; `docs/SPEC.md`; `test/circuit/threshold.test.js` | REASONED | No formal proof, no independent cryptographic review. The development setup is not trusted for security. |
| The proof hides `actualAmount` and reveals only the six public inputs. | Circuit source; `docs/SPEC.md` | REASONED | Relies on Groth16 zero-knowledge and the public/private partition. No formal ZK analysis or side-channel study. Thresholds, addresses, amounts, and timing are public. |
| The escrow conservation invariant holds for standard tokens. | `test/settlement/conservation.test.js` | REASONED | Randomized test only; rebasing and fee-on-transfer tokens are unsupported. |
| The owner can redirect future forfeited deposits, change the deposit for future orders, and invalidate in-flight proofs by advancing the epoch. | `contracts/H2LedgerSettlement.sol`; `test/settlement/admin.test.js` | VERIFIED | Governance trust is explicit; no timelock or multisig. |
| The contract does not enforce a minimum payment, so micro-payment probing is possible. | `contracts/H2LedgerSettlement.sol`; `logs/probing-simulation.log` | VERIFIED | `createOrder` only requires `paymentAmount > 0`. |
| No external security review has been performed. | This repository; no audit report exists | NOT RUN | Absence of evidence, not evidence of absence. |
| No mainnet or public testnet deployment has been performed. | This repository; no deployment scripts or tx hashes | NOT RUN | No on-chain addresses are claimed. |
| No formal verification or exhaustive state-space exploration has been performed. | This repository | NOT RUN | Tests and Slither are not formal verification. |
| No production trusted setup has been performed. | `scripts/setup-ceremony.js`; `keys/ceremony.json` | NOT RUN | The included setup is DEVELOPMENT-ONLY with public entropy. |
| No registry binding, credit-asset transfer, or credit retirement is implemented. | `contracts/interfaces/ICreditAsset.sol`; `docs/SPEC.md` | NOT RUN | Interface is reserved only; v1 does not call it. |
| No post-quantum security is claimed. | `docs/LIMITATIONS.md` | NOT RUN | Groth16/BN254 is not post-quantum. |
| No recursion, aggregation, range proof, or multi-attribute proof is implemented. | `circuits/ThresholdProof.circom`; `docs/SPEC.md` | NOT RUN | Out of scope for v1. |
| No L2, multi-client, browser, mobile, GPU, or multi-threaded benchmark was run. | `logs/measurements.json`; `docs/MEASUREMENTS.md` | NOT RUN | Measurements are single-process Node.js on one host. |
| The old README's 2,850,000 deployment gas, 289,096 verification gas, 128 constraints, and ~$0.87 figures are reproducible. | Old README; `logs/old-defects.log`; `logs/measurements.json` | NOT RUN | The old deployment was not reproduced. The old circuit has 69 constraints, not 128. The old numbers are not used. |
| The GPL-3.0 verifier can be combined with the MIT settlement contract in any distribution. | `contracts/Verifier.sol`; `contracts/LICENSE` | NOT RUN | Legal question for the authors; not resolved here. |

## How to use this table

- Cite only **VERIFIED** rows as empirical results.
- If a sentence depends on an assumption (Groth16 soundness, token behavior,
  governance honesty), cite the **REASONED** row and state the assumption.
- Do not turn a **NOT RUN** row into a negative claim. "Not measured" is not
  "does not work".
- The old README is not a source. It has been replaced.
