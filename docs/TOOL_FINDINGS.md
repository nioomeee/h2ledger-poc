# Slither Tool Findings

## Analysis Summary
- **Analyzer:** Slither (v0.11.3)
- **Contracts analyzed:** 22
- **Findings:** 75 results (informational + warnings + notes)
- **Network:** main branch reference-v1-fixes

## Key Findings by Category

### Dangerous Strict Equalities (2 findings)
- `H2LedgerSettlement._pullExact()` - fee-on-transfer unsupported pattern
- `H2LedgerSettlement._pushExact()` - fee-on-transfer unsupported pattern

### Block Timestamp Comparisons (5 findings)
- `H2LedgerSettlement.createOrder()` - expiry > block.timestamp (future check)
- `H2LedgerSettlement.submitThresholdProof()` - block.timestamp < order.expiry (expired check)
- `H2LedgerSettlement.cancelOrder()` - block.timestamp < order.expiry (expired check)
- `H2LedgerSettlement.refundExpired()` - block.timestamp >= order.expiry (not expired check)

### Assembly Usage (4 findings)
- `Groth16Verifier.verifyProof` - inline assembly
- `Groth16Verifier.verifyProof.asm_0.checkField()` - assembly
- `Groth16Verifier.verifyProof.asm_0.g1_mulAccC()` - assembly
- `Groth16Verifier.verifyProof.asm_0.checkPairing()` - assembly

### Write-After-Write (1 finding)
- `FeeOnTransferERC20._inTransferFrom` - written twice

### Missing Zero-Address Validation (2 findings)
- `Ownable2Step.transferOwnership()` - lacks zero-check on _pendingOwner
- `ReentrantERC20.setReentry()` - lacks zero-check on target

### Reentrancy (1 finding)
- `ReentrantERC20.transferFrom()` - reentrancy vulnerability

### Different Solidity Versions (1 finding)
- 6+ different pragma versions across dependencies and contracts

### Naming Conventions (many findings)
- 60+ parameters/constants not matching mixedCase or UPPER_CASE_WITH_UNDERSCORES conventions

### Low-Level Calls (1 finding)
- `ReentrantERC20.transferFrom()` - uses .call()

### Missing Inheritance (1 finding)
- `Groth16Verifier` should inherit from `IGroth16Verifier`

## Notes
- All findings are consistent with the v1 codebase known limitations.
- No critical or high-severity vulnerabilities detected; findings are primarily informational/style.
- Fee-on-transfer tokens and block timestamp comparisons are documented design choices.
- Assembly usage is required for Groth16 pairing check functionality.
- Test counts: 19 circuit tests and 43 Hardhat tests = 62 total; 2 F4 blacklisting/pausable token tests fail due to missing contract artifacts (unavailable in this environment).