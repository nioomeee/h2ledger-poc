# H2Ledger reference implementation (v1)

Status: **research reference implementation**. No external security review has
been performed. This is **not a production deployment**. The Groth16 setup
included here is **DEVELOPMENT-ONLY** and provides no protection against a setup
compromise.

This repository replaces the original H2Ledger prototype with a corrected
threshold circuit, a generated verifier, a hardened ERC-20 settlement contract,
a test suite, and measurements that can be reproduced from the commands below.

The prototype's central defect was real and is reproduced in
`logs/old-defects.log`: a proof for `actualAmount = 5 < threshold = 10` verified
successfully, because the circuit's `isValid` output was unconstrained and
neither input was range-checked. The v1 circuit rejects that statement at witness
generation.

## What v1 proves

For a supplier address `S`, order id `O`, threshold `T`, chain id `C`, settlement
contract address `V`, and registry epoch `E`, the prover knows an integer `A` such
that:

```
0 <= A < 2^64
0 <= T < 2^64
A >= T
```

The proof reveals `T, O, S, C, V, E`. It does not reveal `A`.

This is a **narrow** privacy property. Thresholds, payment amounts, addresses,
timing, token balances, order counts, the payment token, the probe deposit, and
the registry epoch are public. See `docs/LIMITATIONS.md`.

## Public inputs

The circuit has no output signal. `isValid` was removed rather than constrained
to `1`. The inequality is enforced by `lt.out === 0`.

| Index | Signal | Width | Supplied by | Contract check |
|---:|---|---:|---|---|
| 0 | `threshold` | `< 2^64` | order | `== order.threshold` |
| 1 | `orderId` | `uint256` | order id | `== orderId` |
| 2 | `supplier` | `uint160` | order supplier | `== uint256(uint160(order.supplier))` |
| 3 | `chainId` | `uint256` | `block.chainid` | `== block.chainid` |
| 4 | `verifyingContract` | `uint160` | `address(this)` | `== uint256(uint160(address(this)))` |
| 5 | `registryEpoch` | `uint256` | contract state | `== registryEpoch` |

`snarkjs` orders outputs first. With zero outputs, the public inputs appear in
declaration order. This was observed, not assumed: the generated verifier takes
`uint256[6]` and the integration test calls it directly.

## Settlement state machine

```
                    createOrder
                        |
                        v
                    +---------+
                    | Created |
                    +---------+
                     /  |   \
       submitProof  /   |    \  refundExpired (after expiry, anyone)
       (valid)     /    |     \
                  v     |      v
           +----------+ |  +---------+
           |Fulfilled | |  | Expired |
           +----------+ |  +---------+
                        |
                        | cancelOrder (buyer, before expiry)
                        v
                  +-----------+
                  | Cancelled |
                  +-----------+
```

Terminal states have no exit. `submitThresholdProof` is one-shot and only the
order's supplier may call it.

### Deposit rule (Option A, approved by the authors)

The buyer escrows `paymentAmount + probeDeposit` at creation. The deposit is a
governance-set absolute amount in the payment token's smallest unit.

| Outcome | Payment | Deposit |
|---|---|---|
| Valid proof before expiry | supplier | buyer |
| Buyer cancels before expiry | buyer | treasury |
| Anyone refunds after expiry | buyer | buyer |

This prices active cancellation. It does **not** price patient expiry or a
successful micro-payment probe; see `docs/THREAT_MODEL.md` and
`logs/probing-simulation.log`.

## Quick start

Prerequisites: Node.js 20 or newer, npm, and a C++ toolchain is **not** required
because the Circom binary is downloaded prebuilt. The suite was verified on
Node 20.20.2, 22.23.5, and 24.15.0; `package.json` sets `engines` to `>=20`.

```bash
npm ci
npm test                     # 19 circuit tests + 50 Hardhat tests; uses committed key material
npm run measure              # 32 distinct proofs, gas, timing; logs/measurements.*
npm run fiat                 # illustrative fiat conversion; logs/fiat-cost.*
npm run simulate:probing     # cost-of-probing simulation; logs/probing-simulation.*
```

The proving key, the r1cs and the wasm are committed under `keys/`, so a fresh
clone runs the whole suite with no Circom download and no ceremony. To
regenerate the DEVELOPMENT-ONLY key - which rewrites `keys/*` and
`contracts/Verifier.sol` and therefore invalidates every recorded gas figure:

```bash
npm run install:circom       # pinned Circom 2.2.3 binary; Windows hash pinned
npm run compile:circuit      # writes build/circuit and logs/circuit-compile.log
npm run setup -- --write-repo # DEVELOPMENT-ONLY; rewrites keys/ and contracts/Verifier.sol
```

`npm run setup` is **not** reproducible, despite the public `-e=` strings:
`snarkjs` seeds every contribution with `crypto.randomBytes(64)` before mixing
in that string (`node_modules/snarkjs/src/misc.js`, `getRandomRng`), so each run
produces a different key, a different `keys/verification_key.json` and a
different `contracts/Verifier.sol`. The key committed under `keys/` is
therefore the single source of truth - it is what the tests and the
measurements use - and `npm run setup` writes nothing tracked unless you pass
`--write-repo`. The setup is useful for tests and for paper artifacts; it is
not evidence of setup security.

### One command

```bash
node scripts/reproduce.js
# or, from a Bash shell:
./reproduce.sh
```

This runs the environment record, the old-defect regression, circuit compilation,
the development setup, all tests, measurements, fiat conversion, and the probing
simulation. Add `--fresh` to run `npm ci` first; add `--skip-old` to skip the old
prototype regression. Output is appended to `logs/reproduce.log`.

## Recorded results

All numbers below are from the committed logs in `logs/` — primarily
`logs/measurements.json`, plus `logs/r1cs-info.log` and `logs/fiat-cost.log` —
recorded on a local Hardhat network
(chain id 31337, cancun, solc 0.8.28, optimizer 200). They are **not** mainnet
numbers. The host was a 13th Gen Intel Core i7-13650HX with 20 logical cores,
16.9 GB RAM, Node 24.15.0, on Windows.

| Metric | Result | Source |
|---|---:|---|
| Circuit constraints (total) | 198 (193 non-linear) | `logs/r1cs-info.log` |
| Circuit wires | 202 | `logs/r1cs-info.log` |
| Public inputs / outputs | 6 / 0 | `logs/r1cs-info.log` |
| Verifier deployment gas | 445,773 | `logs/measurements.json` |
| Settlement deployment gas | 1,536,308 | `logs/measurements.json` |
| Verifier call gas (measurement harness) | 252,485 | `logs/measurements.json` |
| `createOrder` gas, median (n=32) | 184,266 | `logs/measurements.json` |
| Valid `submitThresholdProof` gas, median (n=32) | 297,733 | `logs/measurements.json` |
| Failed-proof revert gas (well-formed) | 264,849 | `logs/measurements.json` |
| Malformed-proof revert gas (3,000,000 gas limit) | 2,909,309 | `logs/measurements.json` |
| `cancelOrder` / forfeit gas | 86,040 | `logs/measurements.json` |
| `refundExpired` gas | 56,068 | `logs/measurements.json` |
| Witness generation, median (n=32) | 9.783 ms | `logs/measurements.json` |
| Groth16 proving, median (n=32) | 32.75 ms | `logs/measurements.json` |
| Off-chain verification, median (n=32) | 7.325 ms | `logs/measurements.json` |
| Proof size, canonical | 256 bytes | Groth16/BN254 |
| Submit calldata (proof + order id + 6 signals) | 480 bytes | `logs/measurements.json` |

Valid submissions ranged 297,697–314,833 gas (median 297,733, mean 298,264.8);
the max is the first submission's cold-storage outlier. Off-chain timings are
host- and run-dependent: on this host complete runs gave proving medians of
31.556 ms, 31.662 ms, and 32.75 ms and verification medians of 6.966 ms,
6.811 ms, and 7.325 ms
(`logs/fixes/F2-green-reproduce.log`, `logs/fixes/F8-green-reproduce.log`,
`logs/measurements.log`). Treat timing as an order of magnitude, not a
guarantee.

At an **assumed** 30 gwei and ETH/USD 3000, the median successful submission is
about **$26.80**; the verifier call alone is about **$22.72**; settlement
deployment is about **$138.27**. Gas price and ETH/USD are inputs, not observed
market data. See `logs/fiat-cost.log`.

## Tests

```bash
npm test
```

Recorded result: **69 passing** (19 circuit tests via `node:test`, 50 Hardhat
tests). Raw output: `logs/tests.log`. The suite includes:

- committed-key self-checks: artifact presence, `keys/ceremony.json` hashes,
  circuit-source hash, `Verifier.sol` vs `verification_key.json`, and a proof
  generated and verified from committed material only;
- circuit acceptance/rejection cases, including `actual < threshold`,
  `actual = 2^64`, `threshold = 2^64`, `threshold = p-1`, `actual = p-1`;
- mutation of each of the six public inputs;
- tampered proof and tampered witness rejection;
- generated verifier ABI and signal order;
- supplier-only submission, one-shot fulfilment, expiry and refund;
- cross-order, cross-chain, cross-contract, and stale-epoch rejection;
- fee-on-transfer and false-return token rejection;
- reentrancy attempt through a malicious token;
- randomized escrow-conservation sequence (not a formal invariant proof).

## Repository layout

```
circuits/ThresholdProof.circom      corrected v1 circuit
circuits/credit_proof.circom        old defective circuit, kept for regression
contracts/H2LedgerSettlement.sol    hardened settlement contract
contracts/Verifier.sol              generated Groth16 verifier (GPL-3.0)
contracts/interfaces/               verifier and future credit-asset interfaces
contracts/mocks/                    test tokens and measurement harness
test/circuit/                       node:test circuit tests
test/settlement/                    Hardhat contract tests
scripts/                            setup, compile, measurements, reproduction
keys/                               verification key + development ceremony record
logs/                               raw evidence (old defects, tests, gas, timing)
docs/                               specification, threat model, claims, limitations
```

## Old prototype defects

The old circuit and old generated artifacts are preserved only as a regression
fixture. `logs/old-defects.log` records three verified failures of the old
circuit, and `logs/old-abi.log` records the old verifier/README ABI mismatch.
`docs/OLD_DEFECTS.md` maps the brief's defect list to the evidence and the v1
change. `npm run test:old` writes `build/old/old-defects.log` and does not touch
tracked files; run `npm run test:old:publish` to refresh the tracked copy at
`logs/old-defects.log`. Old generated proof files and the old hand-written gas
script were removed because they encoded the defective circuit and untraceable
numbers.

## Licensing

The repository is MIT-licensed except `contracts/Verifier.sol`. That file is
generated by snarkjs and remains under its **GPL-3.0** notice; it is a separate
file and is not relicensed under MIT. The full GPL-3.0 text is kept alongside it
in `contracts/Verifier.LICENSE`, and the repository notice is in
`contracts/LICENSE`.

Distributing the GPL-3.0 verifier together with the MIT-licensed settlement code
may have licensing consequences. This repository does not give a legal
conclusion about that combination. Obtain legal advice before distributing a
combined work.

## Citation

See `CITATION.cff`.

## Contact

Niomi Langaliya, `nioomeee@gmail.com`.

## What is not claimed

No external security review, no formal verification, no production ceremony, no
mainnet or testnet deployment, no registry binding, no credit-asset transfer or
retirement, no post-quantum resistance, no recursion or aggregation, no
multi-attribute proofs, and no claim that threshold probing is prevented. The
full list is in `docs/LIMITATIONS.md`; the evidence table is
`docs/CLAIMS.md`.
