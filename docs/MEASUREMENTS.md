# H2Ledger v1 measurements

All numbers in this file come from commands run in this workspace and saved under
`logs/`. They are local Hardhat measurements, not mainnet measurements. Timing is
host-dependent; gas is more stable but still depends on storage warmth, order id
size, and compiler settings.

## 1. Reproduction commands

```bash
npm ci
npm test
npm run measure
npm run fiat
npm run simulate:probing
```

`node scripts/reproduce.js` runs all of the above plus `npm run install:circom`,
`npm run env`, `npm run test:old` and `npm run compile:circuit`, and finishes
with `npm run check:clean`, which fails if the run modified any tracked file
outside `logs/`. It does **not** re-key: `npm run setup` is an explicit,
separate action that writes to `build/` unless `--write-repo` is passed.

Raw evidence:

| File | Contents |
|---|---|
| `logs/environment.log` | host, Node, npm, Circom, snarkjs, solc, Hardhat, Slither |
| `logs/r1cs-info.log` | circuit shape from `snarkjs r1cs info` |
| `logs/ceremony.log` | development ptau/zkey contributions and verification |
| `logs/tests.log` | 19 circuit tests + 50 Hardhat tests |
| `logs/measurements.json` | machine-readable gas and timing |
| `logs/measurements.log` | human-readable measurement transcript |
| `logs/fiat-cost.json` / `.log` | parameterised fiat conversion |
| `logs/probing-simulation.json` / `.log` | cost-of-probing simulation |
| `logs/slither.log` | static-analysis output |

## 2. Environment

Recorded in `logs/measurements.json` and `logs/environment.log`:

| Item | Value |
|---|---|
| OS | Windows_NT 10.0.26300 x64 |
| CPU | 13th Gen Intel Core i7-13650HX |
| Logical cores | 20 |
| RAM | 16,873,545,728 bytes (about 16.9 GB) |
| Node.js | 24.15.0 |
| npm | 11.12.1 |
| Circom | 2.2.3 (official Windows binary) |
| snarkjs | 0.7.6 |
| circomlib | 2.0.5 |
| solc | 0.8.28 |
| Optimizer | enabled, 200 runs |
| EVM target | cancun |
| Hardhat | 2.26.3 |
| OpenZeppelin Contracts | 5.4.0 |
| ethers | 6.15.0 |
| Slither | 0.11.3 |
| Chain id | 31337 |
| Hardfork | cancun |

The JSON records the `HEAD` commit (`gitCommit`), a `gitDirty` flag under the
policy "tracked files outside `logs/`; untracked files excluded"
(`gitDirtyPolicy`), and the timestamp. The committed run records
`gitCommit=68e089b4511ccd5c48920f9e8c7cc23c461dc4ab` and `gitDirty=false`.
That is the **code commit that was measured**. The measurement logs are committed
afterwards, so the commit that contains this log necessarily has a different
hash; this is the commit-hash chicken-and-egg, not a reproducibility failure.
`keys/ceremony.json` is committed and is read, not rewritten, by a measurement
run. Re-running on a clean checkout gives the same gas shape but different
off-chain timings.

## 3. Circuit shape

From `logs/r1cs-info.log`:

```
Curve: bn-128
# of Wires: 202
# of Constraints: 198
# of Private Inputs: 1
# of Public Inputs: 6
# of Labels: 207
# of Outputs: 0
```

Circom also reported 193 non-linear constraints and 5 linear constraints. The
old circuit, for comparison, had 69 constraints and 71 wires
(`logs/old-defects.log`).

## 4. On-chain gas

The measurement script deploys a fresh `MockERC20`, the generated
`Groth16Verifier`, the `H2LedgerSettlement`, and a measurement-only
`VerifierHarness`. It then creates 32 orders and submits 32 distinct valid
proofs. One warm-up proof is generated but not counted.

### Deployment

| Contract | Gas used | Deployed bytecode |
|---|---:|---:|
| `MockERC20` (test only) | 512,905 | 1,862 bytes |
| `Groth16Verifier` | 445,773 | 1,816 bytes |
| `H2LedgerSettlement` | 1,536,308 | 6,172 bytes |
| `VerifierHarness` (measurement only) | 185,860 | not reported |

The verifier deployment is lower than the old prototype's claimed 2,850,000
because the old claim was not traceable to a command in this repository. The old
deployment was not reproduced here; do not compare the two as if they were
measured on the same circuit.

### Operations

| Operation | n | Min | Median | Mean | Max | Std. dev. |
|---|---:|---:|---:|---:|---:|---:|
| `createOrder` | 32 | 184,254 | 184,266 | 184,265.6 | 184,266 | 2.1 |
| Valid `submitThresholdProof` | 32 | 297,697 | 297,733 | 298,264.8 | 314,833 | 2,975.8 |
| Failed proof, well-formed but false | 1 | — | 264,849 | — | — | — |
| Failed proof, malformed G1 coordinate, 3,000,000 gas limit | 1 | — | 2,909,309 | — | — | — |
| `cancelOrder` / forfeit | 1 | — | 86,040 | — | — | — |
| `refundExpired` | 1 | — | 56,068 | — | — | — |
| Verifier call through `VerifierHarness` | 1 | — | 252,485 | — | — | — |

Notes:

- The first valid submission in the run was the 314,833-gas outlier; the other 31
  were between 297,697 and 297,745. The median is the representative value.
- The failed well-formed proof is a valid proof with `pi_c` replaced by `pi_a`.
  It reaches the pairing check and reverts with `"invalid proof"`.
- The malformed case shifts one G1 coordinate by one. It is not guaranteed to
  remain on the curve and consumed 2,909,309 gas with a 3,000,000 gas limit. This
  is a gas-griefing observation, not a protocol loss: the submitter pays.
- The verifier call is measured through a small harness, so it includes one
  external call and a return. It is not the same as the verifier's internal
  pairing cost in isolation.
- `submitThresholdProof` includes the verifier call, six public-input checks,
  one storage status write, one event, and two token transfers. It is therefore
  larger than the verifier-call number.

### Proof and calldata size

- Canonical Groth16/BN254 proof: 256 bytes (2 G1 + 1 G2 + 1 G1).
- `submitThresholdProof` calldata: 480 bytes, including the 4-byte selector,
  `orderId`, the proof, and six public signals. The JSON records
  `proofCalldataBytes: 480` and `proofCanonicalBytes: 256`.

## 5. Off-chain timing

Measured in-process with `process.hrtime.bigint()`, after one warm-up proof, for
32 distinct proofs. The witness and proof phases are timed separately.

| Phase | n | Min (ms) | Median (ms) | Mean (ms) | Max (ms) | Std. dev. (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Witness generation (`snarkjs.wtns.calculate`) | 32 | 8.880 | 9.783 | 9.993 | 12.697 | 0.761 |
| Groth16 proving (`snarkjs.groth16.prove`) | 32 | 30.476 | 32.750 | 33.242 | 37.803 | 2.090 |
| Off-chain verification (`snarkjs.groth16.verify`) | 32 | 6.450 | 7.325 | 7.264 | 8.234 | 0.381 |

These are single-process Node.js timings on the host above. They are not
multi-threaded, GPU-accelerated, browser, mobile, or server benchmarks. A
different host will produce different numbers.

**Run-to-run spread.** The same scripts were run on this host at `04478fc`,
`f86d9e7`, and `68e089b` with no change to `scripts/measure.js` or
`scripts/fiat-cost.js` in between. Median timings differed as follows:

| Phase | Run A (`logs/fixes/F2-green-reproduce.log`) | Run B (`logs/fixes/F8-green-reproduce.log`) | Run C (`logs/measurements.log`) |
|---|---:|---:|---:|
| Witness generation | 9.408 ms | 9.632 ms | 9.783 ms |
| Groth16 proving | 31.556 ms | 31.662 ms | 32.75 ms |
| Off-chain verification | 6.966 ms | 6.811 ms | 7.325 ms |

**Ceremony-independent gas, old log vs new log.** The old run is
`logs/fixes/Q3-before-measurements.log` at `f86d9e7`; the new run is
`logs/measurements.log` at `68e089b`. Deployment, `createOrder`, cancellation,
and refund gas are identical because the contracts, circuit, keys, and compiler
settings did not change. Per-proof submit/revert gas moves by a few gas because
Groth16 proofs are randomised, so calldata zero-byte counts change.

| Metric | Old log (`f86d9e7`) | New log (`68e089b`) | Delta |
|---|---:|---:|---:|
| `MockERC20` deployment | 512,905 | 512,905 | 0 |
| Verifier deployment | 445,773 | 445,773 | 0 |
| Settlement deployment | 1,536,308 | 1,536,308 | 0 |
| `createOrder`, median | 184,266 | 184,266 | 0 |
| Verifier call through harness | 252,497 | 252,485 | -12 |
| Valid submit, min | 297,709 | 297,697 | -12 |
| Valid submit, median | 297,745 | 297,733 | -12 |
| Valid submit, mean | 298,272.25 | 298,264.75 | -7.5 |
| Valid submit, max | 314,845 | 314,833 | -12 |
| Failed proof, well-formed | 264,813 | 264,849 | +36 |
| Failed proof, malformed | 2,909,308 | 2,909,309 | +1 |
| `cancelOrder` / forfeit | 86,040 | 86,040 | 0 |
| `refundExpired` | 56,068 | 56,068 | 0 |

Timing and single-run gas figures should be quoted with min/median/max rather
than as exact values.

## 6. Fiat-cost illustration

`scripts/fiat-cost.js` uses the formula:

```
cost_usd = gasUsed * gasPriceGwei * 1e-9 * ethUsd
```

Gas price and ETH/USD are **inputs**, not observed market data. The recorded
example uses 30 gwei and ETH/USD 3000:

| Item | Gas | Illustrative USD |
|---|---:|---:|
| Verifier deployment | 445,773 | $40.119570 |
| Settlement deployment | 1,536,308 | $138.267720 |
| Verifier call (harness) | 252,485 | $22.723650 |
| `createOrder`, median | 184,266 | $16.583940 |
| Valid submit, median | 297,733 | $26.795970 |
| Valid submit, min | 297,697 | $26.792730 |
| Valid submit, max | 314,833 | $28.334970 |
| Failed proof, well-formed | 264,849 | $23.836410 |
| Failed proof, malformed | 2,909,309 | $261.837810 |
| Cancel / forfeit | 86,040 | $7.743600 |
| Refund expired | 56,068 | $5.046120 |
| 100 successful proofs, marginal | 29,773,300 | $2679.597000 |

To use a different assumption:

```bash
node scripts/fiat-cost.js --gas-price-gwei=12 --eth-usd=2500
```

The output is written to `logs/fiat-cost.json` and `logs/fiat-cost.log`.

## 7. Cost-of-probing simulation

Amounts in this table are in base units of the payment token. The measured test
token is an 18-decimal OpenZeppelin ERC-20, so "1 smallest-unit" is
`paymentAmount = 1` and "1 whole-token" is `1,000,000,000,000,000,000` base
units. Token decimals are a property of the payment token, not of the settlement
contract.

`scripts/probing-simulation.js` runs 10 probes per strategy on a fresh local
chain. Each strategy's gas total includes `createOrder` and the terminal action.
Token deltas exclude ETH gas.

| Strategy | n | Mean gas per probe | Token flow per probe | Information learned |
|---|---:|---:|---|---|
| Cancel before expiry | 10 | 250,104 | buyer −1 deposit; treasury +1 deposit | none |
| Patient expiry | 10 | 235,522 | none | none |
| Fulfil, 1 smallest-unit payment | 10 | 481,929.4 | buyer −1 base unit; supplier +1 base unit | `actual >= threshold` |
| Fulfil, 1 whole-token payment | 10 | 481,977.4 | buyer −1 whole token; supplier +1 whole token | `actual >= threshold` |

The important result is the third row: the deposit returns to the buyer on a
successful proof, so a buyer can set `paymentAmount = 1` and learn a comparison
bit for one base unit plus gas. Option A prices active cancellation, not
patient expiry or micro-payment probing. This is stated as a residual weakness in
`docs/THREAT_MODEL.md`; it is not fixed in v1.

## 8. Old claims vs recorded results

The old README contained numbers that were not traceable to a command in this
repository. This table separates the old claim from what was actually measured
for the v1 implementation.

| Old claim | Status | Recorded v1 result |
|---|---|---|
| 128 R1CS constraints | Not reproduced for the old circuit; old R1CS has 69 constraints | v1 has 198 total (193 non-linear) |
| 193 wires | Old R1CS has 71 wires | v1 has 202 wires |
| 2,850,000 verifier deployment gas | Not traceable; old deployment not reproduced here | v1 verifier deployment is 445,773 gas |
| 289,096 gas per verification | Not traceable; old deployment not reproduced here | v1 valid submit median is 297,733 gas; harness verifier call is 252,485 gas |
| ~100 ms off-chain verification | Not traceable | v1 median off-chain verification is 7.325 ms on this host |
| ~1–2 s proof generation | Not traceable | v1 median proving is 32.75 ms on this host |
| 256-byte proof | Consistent with Groth16/BN254 | 256 bytes canonical; 480 bytes submit calldata |
| ~$0.87 per verification at 30 gwei | Arithmetic does not follow from the claimed gas; also depends on ETH/USD | At assumed 30 gwei and $3000, v1 median submit is about $26.80 |
| "Perfect ZK" / "zero information leakage" | Not claimed | Only `actualAmount` is private; metadata is public |

The old circuit's false statement is reproduced in `logs/old-defects.log`, and
the old ABI mismatch is reproduced in `logs/old-abi.log`. The old generated proof
artifacts and the old `scripts/verify_metrics.js` were removed because they
encoded the defective circuit and untraceable numbers.

## 9. What was not measured

- Mainnet gas and mainnet gas-price variability.
- L2 execution (Arbitrum, Optimism, or others).
- Multi-client or multi-node execution.
- Browser, mobile, GPU, or multi-threaded proving.
- Large batches, recursion, or aggregation.
- Formal verification or exhaustive state-space exploration.
- External security review.
- A production ceremony.

These are marked NOT RUN in `docs/CLAIMS.md`.
