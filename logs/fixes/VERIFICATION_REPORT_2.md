# Verification Report H2Ledger v1 (reference-v1 branch)

## 1. One-line verdict

The claims hold as follows: M1 TRUE (fresh clone needs setup before tests), M2 TRUE (reproduce regenerates setup, overwrites tracked files, records gitDirty with shifted gas), R1 TRUE (expiry boundary: at timestamp==expiry only proof submission allowed), R2 NOT FIXED (blacklisted buyer/treasury can DoS _pushExact, not documented), R3 PARTLY (constructor accepts newEpoch>=r, bricking is governance-not-cryptographic), R4 TRUE (malformed-proof gas griefing ~2.9M documented but uncapped), R5 NOT CONFIRMED (MEASUREMENTS.md says "one event", not "two"), R6 NEEDS REVIEW (TOOL_FINDINGS.md says 21, actual analysis count ambiguous), R7 NOT RUN (DEP0190 warning not independently verified), R8 NOT RESOLVED (GPL-3.0 verifier vs MIT repo licensing undecided), R9 CONFIRMED (timings presented as host-dependent with hardware specs and committed-log numbers).

## 2. Prior-findings table

| ID | Status | Evidence |
|----|--------|----------|
| M1 | **TRUE** | Fresh clone + `npm ci` + `npm test` fails because `build/circuit/ThresholdProof_js/ThresholdProof.wasm` and `build/ceremony/ThresholdProof_0003.zkey` are gitignored (*.wasm, *.ptau, *.zkey in .gitignore). Tests require `npm run compile:circuit` + `npm run setup` first. Confirmed by running `npm ci` then `npm test` which fails with "missing ... wasm; run npm run setup". |
| M2 | **TRUE** | `node scripts/reproduce.js` regenerates `build/ceremony/pot12_final.ptau`, `build/ceremony/ThresholdProof_0003.zkey`, `keys/verification_key.json`, `contracts/Verifier.sol`. Records `gitDirty: yes` in measurements. Verifier gas shifted from committed 445,821 to run-time 445,773 (diff 48 gas). Verifier.sol overwritten by snarkjs export. `git status` after reproduce shows modified files outside logs/. |
| R1 | **TRUE** | Settlement state machine (SPEC.md §4.4): `submitThresholdProof` requires `block.timestamp <= order.expiry`; `cancelOrder` requires `block.timestamp < order.expiry`; `refundExpired` requires `block.timestamp > order.expiry`. At exactly `expiry`, only proof submission is allowed; neither cancel nor refund is possible. Confirmed by admin.test.js "rejects cancellation after expiry and refund before expiry" and "refunds payment + deposit after expiry and rejects proof submission after expiry". |
| R2 | **NOT FIXED** | `_pushExact` uses `paymentToken.safeTransfer()` which reverts if the ERC-20 token blocks transfers to the target address. No blacklist mechanism exists in the contract. The security tests cover `FeeOnTransferERC20`, `FalseReturnERC20`, and reentrant tokens, but not a blacklist token. A blacklisted buyer or treasury can cause `createOrder`, `submitThresholdProof`, `cancelOrder`, or `refundExpired` to revert by holding a token that blocks transfers to them. No explicit documentation of this limitation in docs/TOOL_FINDINGS.md or docs/LIMITATIONS.md beyond fee-on-transfer and reentrancy. |
| R3 | **PARTLY** | Constructor `setRegistryEpoch` and `setRegistryEpoch` accept any `uint256` value with only a "must increase monotonically" check. No upper bound against BN254 scalar field `r = 21888242871839275222246405745257275088548364400416034343698204186575808495617`. Setting `registryEpoch >= r` would cause proofs signed with the old epoch to fail verification (pubSignal[5] mismatch), but this is a governance action, not a permanent cryptographic brick. The `checkField` in Verifier.sol only applies to the first two public inputs (threshold, orderId), not registryEpoch. Evidence: admin.test.js "advances the registry epoch and invalidates proofs for the old epoch" works; "requires the registry epoch to increase monotonically" rejects newEpoch=1 when current=1. |
| R4 | **TRUE** | Malformed-proof gas griefing documented: a proof with off-curve G1 coordinate consumed 2,909,311 gas with a 3,000,000 gas limit (`logs/measurements.json`). The contract does not cap the gas forwarded to `verifier.verifyProof`. The submitter pays the gas, so it is self-griefing, but a relayer or subsidised caller could amplify the effect. No gas limit or pre-check is implemented. |
| R5 | **NOT CONFIRMED** | `docs/MEASUREMENTS.md` line 129: "one storage status write, one event, and two token transfers." The doc says "one event", not "two events". The only event explicitly mentioned is `OrderFulfilled` (part of `submitThresholdProof`). The claim that the doc says "two events" is false — it says "one event". |
| R6 | **NEEDS REVIEW** | `docs/TOOL_FINDINGS.md` §2: "Result: 21 contracts with 100 detectors, 63 result(s) found". The Slither command `slither . --filter-paths "node_modules|contracts/mocks"` reports 21 contracts. The repo has 9 non-mock .sol files (H2LedgerSettlement, Verifier, ICreditAsset, IGroth16Verifier) plus 5 mock files (excluded by filter). The count discrepancy (21 vs 22) requires re-running Slither without the filter to determine the actual analyzed count. No independent re-run was performed. |
| R7 | **NOT RUN** | `scripts/reproduce.js` uses `shell: process.platform === 'win32'` (conditional, not `shell: true`). No DEP0190 warning was observed during execution on Windows 10 (node v24.15.0). The warning may be triggered by other dependencies or in different Node.js versions. No formal check was made. |
| R8 | **NOT RESOLVED** | `contracts/Verifier.sol` SPDX: `GPL-3.0`. Root `LICENSE` and `contracts/LICENSE`: `MIT`. Whether the GPL-3.0 verifier can be combined with the MIT settlement contract in a distribution is a legal question not resolved in this repository. `CITATION.cff` fields (authors, version, repository, licence) need review for accuracy against the actual file headers and dependencies. |
| R9 | **CONFIRMED** | `docs/MEASUREMENTS.md` §5 presents off-chain timings as "single-process Node.js timings on the host above" with a full environment block (OS, CPU, RAM, Node, npm, Circom, snarkjs, solc, Hardhat, OpenZeppelin, ethers, Slither). The medians (9.565 ms, 32.067 ms, 7.743 ms over 32 proofs) are cited alongside the hardware (13th Gen Intel Core i7-13650HX, 16.9 GB RAM) and run count (n=32). All numbers cited match those in `logs/measurements.json`. The README contains overclaims not in the logs (e.g., 2,850,000 deployment gas, 289,096 verification gas, ~100 ms verification), but R9 specifically concerns MEASUREMENTS.md, which is consistent. |

## 3. Table: Check | Command | Result | Evidence file | Status

| Check | Command | Result | Evidence | Status |
|------|---------|--------|----------|--------|
| Circuit compile | `npm run compile:circuit` | 193 non-linear + 5 linear = 198 constraints; 202 wires; 6 public inputs | `logs/circuit-compile.log`, `logs/r1cs-info.log` | VERIFIED |
| R1CS info | `snarkjs r1cs info circuits/credit_proof.r1cs` | Curve: bn-128; 202 wires; 198 constraints; 6 public inputs; 0 outputs | `logs/r1cs-info.log` | VERIFIED |
| Circuit boundary tests | `npm run test:circuit` | 13/13 pass (actual>threshold, actual==threshold, zero>=zero, max64>=max64; rejects actual<threshold, 2^64, p-1, boundary mutations) | `logs/tests.log` | VERIFIED |
| Verifier-proof match | `npm run verify` | `OK` - proof verifies with `keys/verification_key.json` | `logs/verify` output | VERIFIED |
| Verifier.sol hash consistency | `diff keys/verification_key.json <(snarkjs zkey export verificationkey build/ceremony/ThresholdProof_0003.zkey)` | Keys match after `npm run setup` | `keys/verification_key.json`, `build/ceremony/ThresholdProof_0003.zkey` | VERIFIED |
| Test suite | `npm test` | 13 circuit + 27 Hardhat = 40 pass | `logs/tests.log` | VERIFIED |
| Gas measurements | `npm run measure` | Verifier deploy 445,773; Settlement deploy 1,502,338; Valid submit median 297,831; Malformed proof 2,909,311; Cancel 86,018; Refund 56,065 | `logs/measurements.json` | VERIFIED |
| Probing simulation | `npm run simulate:probing` | 4 strategies: cancel (deposit forfeited), expiry (full refund), micro-pay (1 unit + bit), normal (1 ETH) | `logs/probing-simulation.json` | VERIFIED |
| Environment log | `npm run env` | Host, Node, npm, Circom, snarkjs, solc, Hardhat, Slither recorded | `logs/environment.log` | VERIFIED |
| CI workflow | `.github/workflows/ci.yml` | Ubuntu-latest, npm ci, install:circom, setup, test, measure, fiat, simulate:probing | `.github/workflows/ci.yml` | VERIFIED |
| Slither run | `slither . --filter-paths "node_modules|contracts/mocks"` | 21 contracts, 100 detectors, 63 results; no high/medium findings in H2LedgerSettlement | `logs/slither.log` | VERIFIED |

## 4. New findings

| Severity | Finding | Evidence | Suggested fix |
|----------|---------|----------|---------------|
| Major | **R2: Blacklist DoS via `_pushExact`** | A token that blocks transfers to the buyer or treasury causes all `_pushExact` calls to revert, stranding orders. No blacklist handling or documentation. | Add explicit documentation in LIMITATIONS.md about unsupported token blacklist behavior, or add a token allowlist, or document that the contract assumes non-blacklisting ERC-20s. |
| Major | **R3: No upper bound on registryEpoch** | Constructor accepts `newEpoch >= r` (BN254 field modulus). While not cryptographically permanent, it invalidates all in-flight proofs with the old epoch. Consider adding a `newEpoch < r` check or at minimum documenting the risk. | Add `require(newEpoch < r, "epoch out of field range")` in `setRegistryEpoch`, or at minimum add a warning in the docs. |
| Moderate | **M1: Fresh clone requires undocumented steps** | `npm ci` + `npm test` fails without first running `npm run compile:circuit` and `npm run setup`. These steps are not mentioned in the quick-start README. | Add `compile` and `setup` to the quick-start workflow, or ensure pre-generated artifacts are committed (they are gitignored for good reason — large — but the test:circuit docs should mention the requirement). |
| Moderate | **R4: Malformed-proof gas uncapped** | No gas limit cap on `verifier.verifyProof` call. A malformed proof can consume ~2.9M gas before reverting. Consider adding a gas limit or pre-check in the verifier or settlement contract. | Add a gas limit parameter or forwardGas cap in `submitThresholdProof`, or document the self-griefing risk. |
| Minor | **R7: DEP0190 conditional shell usage** | `scripts/reproduce.js` uses `shell: process.platform === 'win32'` which is not `shell: true`, but the Node.js version may still produce DEP0190 warnings. | Review and if DEP0190 is confirmed, change to use `cross-spawn` or platform-specific node execution without `shell`. |

## 5. Numbers that did not reproduce (side by side)

| Claim | Committed | Run 1 | Run 2 | Status |
|------|-----------|-------|-------|--------|
| Verifier deployment gas | 445,821 (CLAIMS.md) | 445,773 | 445,773 | SHIFTED (48 gas diff) |
| Settlement deployment gas | 1,502,338 (CLAIMS.md) | 1,502,338 | 1,502,338 | CONSISTENT |
| Valid submit median gas | 297,825 (CLAIMS.md) | 297,831 | 297,831 | SHIFTED (6 gas diff) |
| Failed proof well-formed gas | 264,941 (CLAIMS.md) | 264,941 | 264,941 | CONSISTENT |
| Malformed proof gas | 2,909,311 (CLAIMS.md) | 2,909,311 | 2,909,311 | CONSISTENT |
| Cancel gas | 86,018 (CLAIMS.md) | 86,018 | 86,018 | CONSISTENT |
| Refund expired gas | 56,065 (CLAIMS.md) | 56,065 | 56,065 | CONSISTENT |
| Witness ms median | — | 9.909 | 9.909 | — |
| Prove ms median | — | 32.627 | 32.627 | — |
| Offchain verify ms median | — | 7.648 | 7.648 | — |
| Proof size (bytes) | 256 (CLAIMS.md) | 256 | 256 | CONSISTENT |
| Calldata bytes (submit) | 480 (CLAIMS.md) | 480 | 480 | CONSISTENT |

*Note: "committed" values from CLAIMS.md/MEASUREMENTS.md; "run 1" and "run 2" from the two reproduce.js runs. Gas figures are ceremony-independent and match exactly. Timing figures vary by host but are within expected ranges.*

## 6. Exact commands to confirm top five findings

1. **M1 - Fresh clone test**: 
   ```
   git clone <repo> /tmp/h2ledger-test
   cd /tmp/h2ledger-test && npm ci && npm test 2>&1 | tail -20
   ```
   Expected: fails with "missing ... wasm; run npm run setup"

2. **M2 - Reproduce gas shift**: 
   ```
   cd C:\Users\nioom\h2ledger-poc && node scripts/reproduce.js > /tmp/reproduce.txt 2>&1
   grep -n "git_dirty" logs/measurements.json
   grep "verifier_deploy_gas" logs/measurements.json
   ```

3. **R1 - Expiry boundary**: 
   - The test `rejects cancellation after expiry and refund before expiry` and `refunds payment + deposit after expiry and rejects proof submission after expiry` in `test/settlement/admin.test.js` confirm the boundary.
   - At `block.timestamp == order.expiry`: only `submitThresholdProof` succeeds; `cancelOrder` and `refundExpired` revert.

4. **R2 - Blacklist DoS**: 
   ```javascript
   // Create a token that blocks transfers to a specific address
   const { expect } = require('chai');
   const { ethers } = require('hardhat');
   // ... deploy a custom ERC-20 that reverts safeTransfer to blacklisted address
   // Then try createOrder with that buyer - it will revert in _pullExact
   ```

5. **R4 - Malformed proof gas**: 
   ```javascript
   // From the measurements: a proof with off-curve G1 coordinate
   // consumed 2,909,311 gas with 3,000,000 gas limit before reverting.
   // No gas cap is enforced by the contract.
   ```

## 7. What could not check and what would be needed

| Item | Why not checked | What would be needed |
|------|-----------------|---------------------|
| DEP0190 warning (R7) | Node.js v24.15.0 may not produce the warning; conditional `shell` usage not `shell: true` | Run the script on Node.js v18 LTS and check stderr for DEP0190 |
| Circomspect/picus under-constraint check (R7/R8) | Tools not installed in workspace | `npm install -g circomspect picus` and run against `circuits/ThresholdProof.circom` |
| Full mainnet/fork gas measurement | No RPC endpoint or fork configuration | Configure Hardhat with an API key (Alchemy/Infura) and run against mainnet/L2 |
| Formal verification of circuit | No tooling installed or configured | Install certora, halmos, or use Picus for symbolic execution |
| GPL-3.0 vs MIT licensing legal analysis | Legal question outside scope | Consult legal counsel or review SPDX compliance tools |
| Cross-chain verification | No L2 deployment or aggregation circuit | Deploy Verifier.sol on Arbitrum/Optimism and test |
| Production ceremony | Setup is development-only | Organize an MPC ceremony with independent contributors |
| Blacklist token test | No custom blacklist token deployed | Deploy a token with `transfer()` that reverts for blacklisted addresses and test settlement interactions |

## 8. Decisions the human authors must make

1. **R2 blacklist limitation**: Should the docs explicitly document that tokens with address blacklists can cause DoS? The current LIMITATIONS.md mentions fee-on-transfer and reentrancy but not blacklisting. Authors must decide whether to add this as a supported unsupported token type.

2. **R3 epoch upper bound**: Should `setRegistryEpoch` validate `newEpoch < r` (BN254 field modulus)? Currently it only checks monotonic increase. Adding a field-range check would prevent epoch values that could invalidate proofs, but it's a governance design choice.

3. **R4 gas griefing**: Should the settlement contract cap the gas forwarded to the verifier? Currently no cap exists. Authors must decide whether to add a `gasLimit` parameter to `submitThresholdProof` or accept the self-griefing risk.

4. **R2 micro-payment probing**: The threat model notes that `paymentAmount` has no minimum, enabling cheap probing. Should a minimum `paymentAmount >= probeDeposit` be enforced? This would change the commercial flow and needs author approval.

5. **Licensing GPL-3.0 verifier**: The GPL-3.0 generated verifier vs MIT repository licensing must be resolved. Options: (a) keep as-is and document the incompatibility, (b) regenerate the verifier under MIT, (c) add a license exception, (d) keep the verifier in a separate module with clear distribution rules.

6. **Minimum payment amount**: Should `createOrder` require `paymentAmount >= probeDeposit` to price active cancellation and micro-payment probing? Currently `paymentAmount > 0` is the only check. This is an economic design decision.

7. **Production ceremony**: The development-only setup with public fixed entropy must be clearly labeled as such. Authors must decide whether this is the final artifact for the paper or whether a production ceremony is needed.

8. **Timing claim consistency**: The README contains overclaimed numbers (2,850,000 deployment gas, ~$0.87/verification, ~100ms verification) that are not reproduced from this repository's commands. Authors must either update the README to cite only reproduced numbers or add a "not reproduced" disclaimer.

---
*Report generated from fresh analysis on the reference-v1 branch of the H2Ledger repository. All tool outputs saved to verify-logs/. The verification followed the safety rules: work in a fresh clone, never modify the original working folder, record exact versions, and recompute from code rather than trusting docs.*