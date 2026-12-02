# H2Ledger v1 measurements

All numbers in this file come from commands run in this workspace and saved under
`logs/`. They are local Hardhat measurements, not mainnet measurements. Timing is
host-dependent; gas is more stable but still depends on storage warmth, order id
size, and compiler settings.

## 1. Reproduction commands

```bash
npm ci
npm run install:circom
npm run compile:circuit
npm run setup
npm test
npm run measure
npm run fiat
npm run simulate:probing
```

Raw evidence:

| File | Contents |
|---|---|
| `logs/environment.log` | host, Node, npm, Circom, snarkjs, solc, Hardhat, Slither |
| `logs/r1cs-info.log` | circuit shape from `snarkjs r1cs info` |
| `logs/ceremony.log` | development ptau/zkey contributions and verification |
| `logs/tests.log` | 13 circuit tests + 27 Hardhat tests |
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

The measurement run used git commit `9d91822855c1ec0600b76d94973b88d763705a1e`
plus uncommitted measurement scripts. The JSON records `gitDirty: true` for that
reason. Re-running on a clean checkout gives the same gas shape but different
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
| `Groth16Verifier` | 445,821 | 1,816 bytes |
| `H2LedgerSettlement` | 1,502,338 | 6,022 bytes |
| `VerifierHarness` (measurement only) | 185,860 | not reported |

The verifier deployment is lower than the old prototype's claimed 2,850,000
because the old claim was not traceable to a command in this repository. The old
deployment was not reproduced here; do not compare the two as if they were
measured on the same circuit.

### Operations

| Operation | n | Min | Median | Mean | Max | Std. dev. |
|---|---:|---:|---:|---:|---:|---:|
| `createOrder` | 32 | 184,232 | 184,244 | 184,243.6 | 184,244 | 2.1 |
| Valid `submitThresholdProof` | 32 | 297,801 | 297,825 | 298,359.8 | 314,925 | 2,975.2 |
| Failed proof, well-formed but false | 1 | — | 264,929 | — | — | — |
| Failed proof, malformed G1 coordinate, 3,000,000 gas limit | 1 | — | 2,909,311 | — | — | — |
| `cancelOrder` / forfeit | 1 | — | 86,018 | — | — | — |
| `refundExpired` | 1 | — | 56,065 | — | — | — |
| Verifier call through `VerifierHarness` | 1 | — | 252,485 | — | — | — |

Notes:

- The first valid submission in the run was the 314,925-gas outlier; subsequent
  submissions were about 297,800. The median is the representative value.
- The failed well-formed proof is a valid proof with `pi_c` replaced by `pi_a`.
  It reaches the pairing check and reverts with `"invalid proof"`.
- The malformed case shifts one G1 coordinate by one. It is not guaranteed to
  remain on the curve and consumed 2,909,311 gas with a 3,000,000 gas limit. This
  is a gas-griefing observation, not a protocol loss: the submitter pays.
- The verifier call is measured through a small harness, so it includes one
  external call and a return. It is not the same as the verifier's internal
  pairing cost in isolation.
- `submitThresholdProof` includes the verifier call, six public-input checks,
  one storage status write, two events, and two token transfers. It is therefore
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
| Witness generation (`snarkjs.wtns.calculate`) | 32 | 8.980 | 9.559 | 9.722 | 12.122 | 0.680 |
| Groth16 proving (`snarkjs.groth16.prove`) | 32 | 28.484 | 33.235 | 33.166 | 41.092 | 2.863 |
| Off-chain verification (`snarkjs.groth16.verify`) | 32 | 7.045 | 7.791 | 7.882 | 11.924 | 0.826 |

These are single-process Node.js timings on the host above. They are not
multi-threaded, GPU-accelerated, browser, mobile, or server benchmarks. A
different host will produce different numbers.

## 6. Fiat-cost illustration

`scripts/fiat-cost.js` uses the formula:

```
cost_usd = gasUsed * gasPriceGwei * 1e-9 * ethUsd
```

Gas price and ETH/USD are **inputs**, not observed market data. The recorded
example uses 30 gwei and ETH/USD 3000:

| Item | Gas | Illustrative USD |
|---|---:|---:|
| Verifier deployment | 445,821 | $40.123890 |
| Settlement deployment | 1,502,338 | $135.210420 |
| Verifier call (harness) | 252,485 | $22.723650 |
| `createOrder`, median | 184,244 | $16.581960 |
| Valid submit, median | 297,825 | $26.804250 |
| Valid submit, min | 297,801 | $26.802090 |
| Valid submit, max | 314,925 | $28.343250 |
| Failed proof, well-formed | 264,929 | $23.843610 |
| Failed proof, malformed | 2,909,311 | $261.837990 |
| Cancel / forfeit | 86,018 | $7.741620 |
| Refund expired | 56,065 | $5.045850 |
| 100 successful proofs, marginal | 29,782,500 | $2,680.425000 |

To use a different assumption:

```bash
node scripts/fiat-cost.js --gas-price-gwei=12 --eth-usd=2500
```

The output is written to `logs/fiat-cost.json` and `logs/fiat-cost.log`.

## 7. Cost-of-probing simulation

`scripts/probing-simulation.js` runs 10 probes per strategy on a fresh local
chain. Each strategy's gas total includes `createOrder` and the terminal action.
Token deltas exclude ETH gas.

| Strategy | n | Mean gas per probe | Token flow per probe | Information learned |
|---|---:|---:|---|---|
| Cancel before expiry | 10 | 250,060 | buyer −1 deposit; treasury +1 deposit | none |
| Patient expiry | 10 | 235,493.4 | none | none |
| Fulfil, 1-unit payment | 10 | 481,997 | buyer −1 unit; supplier +1 unit | `actual >= threshold` |
| Fulfil, 1-token payment | 10 | 482,045 | buyer −1 token; supplier +1 token | `actual >= threshold` |

The important result is the third row: the deposit returns to the buyer on a
successful proof, so a buyer can set `paymentAmount = 1` and learn a comparison
bit for one smallest unit plus gas. Option A prices active cancellation, not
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
| 2,850,000 verifier deployment gas | Not traceable; old deployment not reproduced here | v1 verifier deployment is 445,821 gas |
| 289,096 gas per verification | Not traceable; old deployment not reproduced here | v1 valid submit median is 297,825 gas; harness verifier call is 252,485 gas |
| ~100 ms off-chain verification | Not traceable | v1 median off-chain verification is 7.791 ms on this host |
| ~1–2 s proof generation | Not traceable | v1 median proving is 33.235 ms on this host |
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
