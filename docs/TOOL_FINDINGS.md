# Tool findings and triage

This file records the static-analysis and compiler-warning output, and what was
done with each finding. It is not an external review.

## 1. Commands

```bash
npm run env
slither . --filter-paths "node_modules|contracts/mocks"
npm run compile:circuit      # includes circom --inspect
npm test
```

Raw output:

- `logs/environment.log`
- `logs/slither.log`
- `logs/circuit-compile.log`
- `logs/tests.log`

## 2. Slither

Version: 0.11.3. Command:

```bash
slither . --filter-paths "node_modules|contracts/mocks"
```

Result: `21 contracts with 100 detectors, 63 result(s) found`. The results fall
into seven detector categories. None is a high/medium logic finding in
`H2LedgerSettlement.sol`; most are generated-verifier style or expected
properties.

| Detector | Where | Triage | Rationale |
|---|---|---|---|
| `incorrect-return-in-assembly` | `contracts/Verifier.sol` (`checkField`, `g1_mulAccC`, `checkPairing`) | Accepted (generated code) | snarkjs-generated assembly returns `(0, 0x20)` to signal failure. The verifier is tested through its ABI; it is not hand-edited. |
| `dangerous-strict-equalities` | `H2LedgerSettlement._pullExact`, `_pushExact` | Accepted (intentional) | The strict equality is the exact-transfer check that rejects fee-on-transfer. It is not an accounting comparison over an untrusted balance. |
| `block-timestamp` | `createOrder`, `submitThresholdProof`, `cancelOrder`, `refundExpired` | Accepted (inherent) | Expiry is a time condition. There is no randomness or payout ratio derived from the timestamp. Miner/sequencer drift is documented in `docs/LIMITATIONS.md`. |
| `assembly-usage` | `contracts/Verifier.sol` | Accepted (generated code) | Standard snarkjs verifier implementation. Not modified. |
| `incorrect-versions-of-solidity` | `contracts/Verifier.sol` pragma `>=0.7.0 <0.9.0` | Accepted (generated code) | The project compiles it with solc 0.8.28. The wide pragma is part of the generated file. |
| `missing-inheritance` | `Groth16Verifier` does not inherit `IGroth16Verifier` | Accepted | The interface is structural; the generated file is not edited. The integration test calls `verifyProof` with `uint256[6]` and checks the result. |
| `conformance-to-solidity-naming-conventions` | `contracts/Verifier.sol` constants/parameters | Accepted (generated code) | Style only. Renaming generated symbols would make regeneration noisy and is not worth the risk. |

Slither is not a formal verifier and does not analyze the Circom circuit. It also
does not model token semantics beyond the Solidity code. A clean Slither run would
not establish absence of bugs.

## 3. Circom `--inspect` warnings

`scripts/compile-circuit.js` runs `circom ... --inspect`. The compile log contains:

| Warning | Where | Triage | Rationale |
|---|---|---|---|
| `CA01` | `chainId`, `registryEpoch`, `supplier`, `orderId`, `verifyingContract` do not appear in a constraint | Expected | Public inputs are bound by Groth16 IC points, not by a dummy R1CS constraint. The circuit tests mutate each public input and the verifier rejects the mutation. |
| `CA02` | `actualBits.out`, `thresholdBits.out`, and `LessThan`'s internal `n2b.out` are not used in the parent | Expected | `Num2Bits` constrains its output bits internally. The parent only needs the range-check side effect. This is the standard circomlib pattern. |

The warnings are not suppressed. They are recorded in
`logs/circuit-compile.log` and explained here. A reviewer who wants a
constraint-level binding check can add dummy constraints, but that adds cost
without adding Groth16 binding.

## 4. Tests

`npm test` recorded 19 circuit tests and 43 Hardhat tests, all passing
(`logs/tests.log`). The tests are behavioral, not a proof. Coverage includes:

- false statement and range boundaries;
- each public-input mutation;
- tampered proof and witness;
- verifier ABI/signal order;
- supplier authorization and one-shot fulfilment;
- replay binding (order, supplier, chain, contract, epoch);
- cancellation, expiry, refund;
- fee-on-transfer, false-return, reentrancy;
- randomized escrow conservation.

## 5. Tools not run

| Tool | Status | Why |
|---|---|---|
| `circomspect` | NOT RUN | Not installed in this workspace. |
| `picus` | NOT RUN | Not installed in this workspace. |
| `ecdsa`/`halmos`/`certora` | NOT RUN | Not part of this reference implementation. |
| Mainnet fork tests | NOT RUN | No RPC or fork configuration. |
| L2 tests | NOT RUN | No L2 deployment. |

`npm run env` records these as `NOT RUN / NOT FOUND` when the executable is
absent.

## 6. Known tool limitations

- Slither's generated-verifier output is noisy; the verifier is not hand-written.
- Slither does not reason about the Circom R1CS or the Groth16 setup.
- Circom `--inspect` is a heuristic; CA01/CA02 are not proofs of unsoundness.
- The tests use mock tokens, not real stablecoins or unusual ERC-20s.
- Hardhat's EVM is not a multi-client consensus environment.
- The measurement harness adds an external call; verifier-call gas is not the
  pairing cost in isolation.
