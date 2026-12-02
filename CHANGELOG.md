# Changelog

All notable changes to this reference implementation. The project is a research
artifact; version numbers do not imply production readiness.

## 1.0.0 — 2026-12-02

### Added

- Corrected `circuits/ThresholdProof.circom` with `Num2Bits(64)` on both
  comparands, `LessThan(64)`, `lt.out === 0`, and no output signal.
- Six public inputs binding threshold, order id, supplier, chain id, verifying
  contract, and registry epoch.
- DEVELOPMENT-ONLY Groth16 setup with three ptau contributions and three zkey
  contributions; hashes in `keys/ceremony.json`; verification in
  `logs/ceremony.log`.
- Generated `contracts/Verifier.sol` (`uint256[6]`) and
  `keys/verification_key.json`.
- `contracts/H2LedgerSettlement.sol` with escrow, lifecycle, supplier-only
  one-shot fulfilment, replay binding, `SafeERC20`, exact balance-delta checks,
  `ReentrancyGuard`, `Ownable2Step`, cancellation, and permissionless expiry
  refund.
- 13 circuit tests and 27 Hardhat tests (40 total).
- 32-proof measurement run with gas, witness/proving/verification timing, and
  fiat-cost formula.
- Cost-of-probing simulation with cancel, patient-expiry, micro-payment, and
  normal-payment strategies.
- `docs/SPEC.md`, `docs/THREAT_MODEL.md`, `docs/MEASUREMENTS.md`,
  `docs/CLAIMS.md`, `docs/LIMITATIONS.md`, `docs/OLD_DEFECTS.md`,
  `docs/TOOL_FINDINGS.md`.
- `scripts/reproduce.js`, `reproduce.sh`, and CI workflow.
- `CITATION.cff`, `contracts/LICENSE`, `contracts/Verifier.LICENSE`,
  `circuits/LICENSE`.

### Changed

- Replaced the old README with an evidence-based version.
- Marked `docs/DESIGN.md` as historical and recorded the approved Option A
  deposit rule.
- `package.json` now pins the toolchain and exposes `test`, `test:circuit`,
  `test:old`, `measure`, `fiat`, `simulate:probing`, and `reproduce`.

### Removed

- `proofs/proof_pass.json`, `proofs/public_pass.json`, and
  `proofs/gas_metrics.json` (encoded the defective circuit and untraceable
  numbers).
- `scripts/verify_metrics.js` (hand-written gas estimates presented as metrics).
- Old README claims that were not reproducible, including "perfect ZK",
  "zero information leakage", "2^-254 soundness", the 2,850,000 deployment gas,
  the 289,096 verification gas, the 128-constraint count, and the ~$0.87 cost.

### Breaking changes

- Public-input layout changed from `[isValid, threshold]` to
  `[threshold, orderId, supplier, chainId, verifyingContract, registryEpoch]`.
- The circuit has no output signal.
- Old proofs, old verification keys, and the old generated verifier are invalid.
- The settlement contract is new; there is no migration from the prototype.

### Known issues

- Development-only setup; no security against a setup compromise.
- No external security review or formal verification.
- Narrow privacy: only `actualAmount` is hidden.
- No registry binding or credit-asset transfer/retirement.
- No minimum payment; micro-payment probing is cheap on success.
- Patient expiry returns the deposit; active cancellation is the only priced
  probing path.
- No mainnet or testnet deployment.
- GPL-3.0 generated verifier mixed with MIT code; legal review needed.

## 0.1.0 — 2026-05 (old prototype)

- Initial H2Ledger proof-of-concept.
- Unconstrained `isValid` output; no range checks; ABI/public-signal mismatch;
  untraceable metrics; no escrow, replay binding, supplier authorization,
  one-shot fulfilment, token safety, or reentrancy protection.
- Defects reproduced in `logs/old-defects.log` and `logs/old-abi.log` for v1.
