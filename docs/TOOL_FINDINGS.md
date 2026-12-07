# Slither tool findings: per-finding triage

## Run metadata

| Field | Value |
|---|---|
| Tool | Slither 0.11.3 |
| Command | `slither . --filter-paths "node_modules"` |
| Source state | `1cf3b38` (the code commit checked out for the run; the log and this document are committed afterwards) |
| Raw output | `logs/slither.log` |
| Raw summary | `INFO:Slither:. analyzed (24 contracts with 100 detectors), 67 result(s) found` (line 117) |
| Contracts analysed | 24 |
| Detectors | 100 |
| Results | 67 |
| Slither exit code | 1 (findings present) |

The contract and result counts below are not a single time series on one
command. They changed for two independent reasons: source additions and path
filters. The raw logs for each step are committed under `logs/fixes/` so the
history can be checked without re-running Slither.

## Count history: 63 -> 75 -> 67

- `9d91822`: `slither . --filter-paths "node_modules|contracts/mocks"` ->
  **21 contracts, 63 results**. Raw:
  `logs/fixes/Q4-before-slither-9d91822.log` line 132.
- `31e4fab`, same filter: **22 contracts, 63 results**. Raw:
  `logs/fixes/Q4-slither-31e4fab-filtered-63.log` line 132.
- `31e4fab`, unfiltered `slither .`: **22 contracts, 75 results**. Raw:
  `logs/fixes/Q4-slither-31e4fab-unfiltered-75.log` line 253.
- `1cf3b38` (HEAD for the current run),
  `slither . --filter-paths "node_modules"`: **24 contracts, 67 results**.
  Raw: `logs/slither.log` line 117.

**63 -> 75 is a filter change, not a code change.** Both runs are at
`31e4fab`, on the same 22 contracts. Dropping both filters adds 12 results: 4
in test-only mocks (F-06, F-07, F-08, F-18; raw log lines 31-49) and 8 in
OpenZeppelin under `node_modules` (one missing zero check, two assembly uses,
one different-pragma warning and four known-version warnings; raw log lines
37-39, 68-73, 85-114 and 116-179).

`VerifierHarness` was added at `31e4fab`. It changed the contract count from 21
to 22 but produced no results, so the filtered count stayed at 63.

**75 -> 67 is the documented filter plus two new mocks.** At `1cf3b38` the
command filters only `node_modules`, so it keeps the 4 mock results but drops
the 8 `node_modules` results: 75 - 8 = 67. The two F4 mocks added at
`87ec8e8` (`BlacklistingERC20`, `PausableERC20`) changed the contract count
from 22 to 24 and produced no results. The 63 -> 67 change is therefore the
four test-mock findings entering the report, not a regression in deployed
code.

Triage states used below:

- **FALSE POSITIVE**: the detector result is real but not a defect in deployed code.
- **ACCEPTED**: the behaviour is intentional; the residual risk is stated.
- **FIXED**: a code change on this branch addressed the result. There are none in
  this set; every current result is generated-verifier output, intentional
  behaviour, or a test-only mock.

## Findings

`Line` means a line or inclusive line range in `logs/slither.log`; the range
covers the complete finding block.

### Incorrect return in assembly (3)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-01 | `Groth16Verifier.verifyProof` calls `asm_0.checkField`, halting `return(0,0x20)` | FALSE POSITIVE | The halt is the generated verifier's failure path. It returns 0 rather than reverting, and the malformed-proof test asserts that submission is rejected. | L5 |
| F-02 | `Groth16Verifier.verifyProof` calls `asm_0.checkPairing`, halting `return(0,0x20)` | FALSE POSITIVE | Same generated failure path as F-01. | L6 |
| F-03 | `Groth16Verifier.verifyProof.asm_0.checkPairing` calls `g1_mulAccC`, halting `return(0,0x20)` | FALSE POSITIVE | Same generated failure path as F-01. | L7 |

### Dangerous strict equality (2)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-04 | `H2LedgerSettlement._pullExact`, `afterBalance - beforeBalance == amount` | ACCEPTED | Exactness is the guard that rejects fee-on-transfer and rebasing tokens. Risk: such tokens are unsupported, which is documented in `docs/LIMITATIONS.md`. | L10-11 |
| F-05 | `H2LedgerSettlement._pushExact`, `afterBalance - beforeBalance == amount` | ACCEPTED | Same guard on the outgoing leg. Risk: a token that changes balances on transfer makes the order unfulfillable until it is refunded after expiry. | L12-13 |

### Write-after-write (1)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-06 | `FeeOnTransferERC20._inTransferFrom` written `true` then `false` | FALSE POSITIVE | Test-only mock. The flag classifies whether the current transfer is a pull or a push so the mock can charge a fee on one leg. It holds no funds and is not deployed by the settlement. | L16-18 |

### Missing zero-address validation (1)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-07 | `ReentrantERC20.setReentry(address,bytes).target_` | FALSE POSITIVE | Test-only reentrancy harness. A zero target merely makes the low-level call return false; the variable only drives a test. | L21-22 |

### Reentrancy (1)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-08 | `ReentrantERC20.transferFrom` writes `reentrySucceeded` after `target.call` | FALSE POSITIVE | The mock exists to re-enter `createOrder`; the write is a test observation flag. The production path is covered by `ReentrancyGuard` and the reentrancy test. | L25-30 |

### Block timestamp (4)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-09 | `H2LedgerSettlement.createOrder`, `expiry > block.timestamp` | ACCEPTED | Expiry is an order clock. Validator drift is seconds and only moves the boundary. Risk: a miner can delay inclusion near the boundary; F3 tests pin the exact `now < expiry` rule. | L32-34 |
| F-10 | `H2LedgerSettlement.submitThresholdProof`, `block.timestamp < order.expiry` | ACCEPTED | Same clock. Submitting in the boundary block is intentionally rejected; F3 tests cover expiry-1, expiry, and expiry+1. | L35-37 |
| F-11 | `H2LedgerSettlement.cancelOrder`, `block.timestamp < order.expiry` | ACCEPTED | Same clock; cancellation after expiry is rejected so the buyer must use `refundExpired`. | L38-40 |
| F-12 | `H2LedgerSettlement.refundExpired`, `block.timestamp >= order.expiry` | ACCEPTED | Same clock; refund is live at and after expiry. | L41-43 |

### Assembly usage (4)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-13 | `Groth16Verifier.verifyProof` inline assembly | ACCEPTED | snarkjs-generated pairing code; it uses the BN254 precompiles. Hand-rewriting it would invalidate the embedded verification key and is outside this branch. | L46-47 |
| F-14 | `Groth16Verifier.verifyProof.asm_0.checkField` | ACCEPTED | Same generated file. | L48-49 |
| F-15 | `Groth16Verifier.verifyProof.asm_0.g1_mulAccC` | ACCEPTED | Same generated file. | L50-51 |
| F-16 | `Groth16Verifier.verifyProof.asm_0.checkPairing` | ACCEPTED | Same generated file. | L52-53 |

### Incorrect Solidity version (1)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-17 | `contracts/Verifier.sol` pragma `>=0.7.0<0.9.0` | ACCEPTED | Generated by snarkjs. The project pins and records solc 0.8.28 in `logs/environment.log`; editing the generated pragma would be overwritten by `npm run setup -- --write-repo`. | L56-58 |

### Low-level call (1)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-18 | `ReentrantERC20.transferFrom` uses `target.call(payload)` | FALSE POSITIVE | Test-only mock; the low-level call is the mechanism that triggers reentrancy in the settlement test. | L61-62 |

### Missing inheritance (1)

| ID | Location | Triage | Reason | Line |
|---|---|---|---|---|
| F-19 | `Groth16Verifier` does not declare `is IGroth16Verifier` | ACCEPTED | The generated contract exposes the matching `verifyProof` ABI and is consumed through `IGroth16Verifier`. Adding the inheritance clause to generated code is not durable; functional tests exercise the call through the interface. | L65 |

### Naming conventions (48)

All 48 results are in the snarkjs-generated `contracts/Verifier.sol`. They are
cosmetic. Renaming would diverge from the generator template and from the
verification key embedded at generation time, with no runtime benefit, so all are
accepted as generated-file style.

| ID | Symbol | Triage | Line |
|---|---|---|---|
| F-20 | parameter `_pA` | ACCEPTED | L68 |
| F-21 | parameter `_pB` | ACCEPTED | L69 |
| F-22 | parameter `_pC` | ACCEPTED | L70 |
| F-23 | parameter `_pubSignals` | ACCEPTED | L71 |
| F-24 | parameter `v_verifyProof_asm_0_checkField` | ACCEPTED | L72 |
| F-25 | function `g1_mulAccC` | ACCEPTED | L73 |
| F-26 | parameter `pR_verifyProof_asm_0_g1_mulAccC` | ACCEPTED | L74 |
| F-27 | parameter `x_verifyProof_asm_0_g1_mulAccC` | ACCEPTED | L75 |
| F-28 | parameter `y_verifyProof_asm_0_g1_mulAccC` | ACCEPTED | L76 |
| F-29 | parameter `s_verifyProof_asm_0_g1_mulAccC` | ACCEPTED | L77 |
| F-30 | parameter `pA_verifyProof_asm_0_checkPairing` | ACCEPTED | L78 |
| F-31 | parameter `pB_verifyProof_asm_0_checkPairing` | ACCEPTED | L79 |
| F-32 | parameter `pC_verifyProof_asm_0_checkPairing` | ACCEPTED | L80 |
| F-33 | parameter `pubSignals_verifyProof_asm_0_checkPairing` | ACCEPTED | L81 |
| F-34 | parameter `pMem_verifyProof_asm_0_checkPairing` | ACCEPTED | L82 |
| F-35 | constant `r` | ACCEPTED | L83 |
| F-36 | constant `q` | ACCEPTED | L84 |
| F-37 | constant `alphax` | ACCEPTED | L85 |
| F-38 | constant `alphay` | ACCEPTED | L86 |
| F-39 | constant `betax1` | ACCEPTED | L87 |
| F-40 | constant `betax2` | ACCEPTED | L88 |
| F-41 | constant `betay1` | ACCEPTED | L89 |
| F-42 | constant `betay2` | ACCEPTED | L90 |
| F-43 | constant `gammax1` | ACCEPTED | L91 |
| F-44 | constant `gammax2` | ACCEPTED | L92 |
| F-45 | constant `gammay1` | ACCEPTED | L93 |
| F-46 | constant `gammay2` | ACCEPTED | L94 |
| F-47 | constant `deltax1` | ACCEPTED | L95 |
| F-48 | constant `deltax2` | ACCEPTED | L96 |
| F-49 | constant `deltay1` | ACCEPTED | L97 |
| F-50 | constant `deltay2` | ACCEPTED | L98 |
| F-51 | constant `IC0x` | ACCEPTED | L99 |
| F-52 | constant `IC0y` | ACCEPTED | L100 |
| F-53 | constant `IC1x` | ACCEPTED | L101 |
| F-54 | constant `IC1y` | ACCEPTED | L102 |
| F-55 | constant `IC2x` | ACCEPTED | L103 |
| F-56 | constant `IC2y` | ACCEPTED | L104 |
| F-57 | constant `IC3x` | ACCEPTED | L105 |
| F-58 | constant `IC3y` | ACCEPTED | L106 |
| F-59 | constant `IC4x` | ACCEPTED | L107 |
| F-60 | constant `IC4y` | ACCEPTED | L108 |
| F-61 | constant `IC5x` | ACCEPTED | L109 |
| F-62 | constant `IC5y` | ACCEPTED | L110 |
| F-63 | constant `IC6x` | ACCEPTED | L111 |
| F-64 | constant `IC6y` | ACCEPTED | L112 |
| F-65 | constant `pVk` | ACCEPTED | L113 |
| F-66 | constant `pPairing` | ACCEPTED | L114 |
| F-67 | constant `pLastMem` | ACCEPTED | L115 |

## Where the mock findings are

| Mock contract | Findings | IDs | Current log lines |
|---|---:|---|---|
| `FeeOnTransferERC20` | 1 | F-06 | L16-18 |
| `ReentrantERC20` | 3 | F-07, F-08, F-18 | L21-30, L61-62 |
| `BlacklistingERC20` | 0 | none | none |
| `PausableERC20` | 0 | none | none |

The settlement and circuit source contain no mock-only result. F-01 to F-05 and
F-09 to F-17, plus F-19 to F-67, are either generated verifier output or
intentional settlement behaviour.

## Test evidence for this triage

`npm test` records **19 circuit tests and 50 Hardhat tests** in `logs/tests.log`.
The malformed-proof, reentrancy, fee-on-transfer, expiry-boundary, and token
handling tests that back the reasons above are in that log.
