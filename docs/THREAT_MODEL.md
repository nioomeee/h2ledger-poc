# H2Ledger v1 threat model

Status: design-time threat model for the reference implementation. It is not a
substitute for an external security review. It records what the code does, what
it assumes, and what remains weak.

## 1. Assets

| Asset | Owner | Loss condition |
|---|---|---|
| Escrowed payment | Buyer | Released to the wrong party, stuck, or double-spent |
| Payment claim | Supplier | Valid proof not honoured, or payment stuck |
| Probe deposit | Buyer | Forfeited on cancellation, or stuck |
| Privacy of `actualAmount` | Supplier | Exact quantity inferred from proof or metadata |
| Governance controls | Protocol | Owner key compromise changes deposit, treasury, or epoch |
| Liveness | Both parties | Order cannot be fulfilled, cancelled, or refunded |

## 2. Adversaries

| Adversary | Capabilities | Not assumed to have |
|---|---|---|
| Malicious buyer | Creates orders, chooses supplier, payment, threshold, expiry; can cancel; can deploy arbitrary contracts; can observe chain | Cannot forge Groth16 proofs; cannot change another buyer's order |
| Malicious supplier | Holds private `actualAmount`; can generate proofs; can choose when to submit; can deploy arbitrary contracts | Cannot submit for another supplier's order; cannot change order terms |
| Third party | Can observe, front-run, spam, call `refundExpired`; can deploy tokens | Cannot move funds to an address other than the fixed recipient |
| Malicious token | Arbitrary ERC-20 behavior, including fee-on-transfer, false return, reentrancy, rebasing, selective blocking | Cannot break `SafeERC20`/balance-delta checks silently; can still cause reverts or accounting drift if it rebases |
| Governance attacker | Controls the owner key; can set deposit, treasury, epoch | Cannot move open-order escrow directly; can grief proofs by advancing epoch and can redirect future forfeitures |
| Setup attacker | May have retained toxic waste from the development setup | In this repository the development proving key is committed and public, so this is not a meaningful assumption |
| Observer / sequencer | Sees transactions, public inputs, timing, token flows; can reorder or censor | Cannot break the pairing equation or the signature-free proof binding |
| Quantum adversary | Future capability | Not addressed; Groth16/BN254 is not post-quantum |

## 3. Threats and dispositions

### T1. False statement accepted (old defect)

**Threat:** A supplier proves `actualAmount < threshold` and the contract pays.

**v1 mitigation:** `Num2Bits(64)` on both inputs; `LessThan(64)`; `lt.out === 0`;
no output signal. The old false statement is a regression fixture and is rejected
at witness generation. Evidence: `logs/old-defects.log`,
`test/circuit/threshold.test.js`.

**Residual:** The circuit is small and hand-written, but it has not been formally
verified. A compiler or circomlib bug is not excluded.

### T2. Range-check bypass

**Threat:** A field element outside `[0, 2^64)` is used to make a false
comparison true.

**v1 mitigation:** Both comparands are decomposed with `Num2Bits(64)`. The tests
reject `actual = 2^64`, `threshold = 2^64`, `threshold = p-1`, and
`actual = p-1`. Evidence: `test/circuit/threshold.test.js`,
`logs/prototype.log`.

**Residual:** None known within the stated statement. The 64-bit bound is a
design choice; amounts above `2^64 - 1` cannot be represented.

### T3. Public-input substitution / replay

**Threat:** A valid proof for one order, supplier, chain, contract, or epoch is
reused elsewhere.

**v1 mitigation:** All six public inputs are checked against order state and
chain context; `orderId` is unique; status is one-shot. Tests cover cross-order,
cross-chain, cross-contract, and stale-epoch rejection. Evidence:
`test/settlement/security.test.js`, `test/settlement/admin.test.js`.

**Residual:** A proof is not bound to a buyer address. If two orders have the
same `orderId`, `threshold`, `supplier`, `chainId`, `verifyingContract`, and
`registryEpoch`, a proof could be reused. `orderId` is globally unique per
deployment, so this requires a collision or a different deployment with the same
address and id, which is out of scope. A proof is also not bound to
`paymentAmount` or `expiry`; changing those does not invalidate the proof, but
the contract state still controls release.

### T4. Unauthorized submission

**Threat:** Anyone submits a valid proof for an order and redirects payment.

**v1 mitigation:** `msg.sender == order.supplier`; payment recipient is the stored
supplier. Test: `rejects a proof submitted by someone other than the order
supplier`.

**Residual:** The supplier can be a contract with arbitrary logic. The settlement
contract does not validate that the supplier is the entity that owns the credits.

### T5. Double fulfilment / reentrancy

**Threat:** A fulfilled order is paid twice, or a token callback re-enters.

**v1 mitigation:** `OrderStatus` terminal state, `nonReentrant` on every
token-moving entry point (`createOrder`, `submitThresholdProof`, `cancelOrder`,
`refundExpired`), effects before interactions, `SafeERC20`. Test: second
fulfilment reverts; reentrant `createOrder` is blocked by a malicious token.

**Residual:** A token with a transfer hook can still revert or consume gas. The
contract's accounting assumes exact transfers.

### T6. Fee-on-transfer / false-return / rebasing token

**Threat:** The contract credits more than it received or sends less than the
order says.

**v1 mitigation:** `SafeERC20`; exact balance-delta check on pull and push.
Fee-on-transfer is rejected. Tests use `FeeOnTransferERC20`,
`FalseReturnERC20`, and a reentrant token.

**Residual:** Rebasing tokens and tokens with external balance changes can break
the conservation invariant. There is no token allowlist. A token that becomes
fee-on-transfer after orders are open can make pushes revert, leaving the order
open. This is documented as unsupported.

### T7. Stuck funds / liveness

**Threat:** An order cannot be fulfilled or refunded, so escrow is stranded.

**v1 mitigation:** `refundExpired` is callable by anyone after expiry and always
pays the buyer; terminal states are reachable; no admin withdrawal. Tests cover
refund after expiry and cancellation before expiry.

**Residual:** If the token itself blocks transfers to the buyer or treasury, the
push reverts and the order stays `Created`. If the chain censors the refund
transaction, funds stay escrowed. There is no emergency pause or admin rescue,
which is deliberate but also a liveness trade-off.

### T8. Threshold probing

Amounts in this section are in base units of the payment token. The measured
test token uses the OpenZeppelin ERC-20 default of 18 decimals, so
`paymentAmount = 1` is one base unit and one whole token is
`1,000,000,000,000,000,000` base units. These decimals are a property of the
token, not of the settlement contract.

**Threat:** A buyer creates many orders at different thresholds to learn the
supplier's `actualAmount` range.

**v1 mitigation (partial):** The probe deposit is forfeited to the treasury on
buyer cancellation before expiry. This prices active cancel-after-probing.

**Residual (important):**

- **Patient expiry:** a buyer can create an order, wait for expiry, and call
  `refundExpired`; payment and deposit return. The cost is gas plus capital
  lockup, not the deposit.
- **Micro-payment success:** `paymentAmount` has no minimum. A buyer can set
  `paymentAmount = 1`, one base unit. If the supplier fulfils, the buyer pays
  that one base unit and learns one comparison bit; the deposit returns to the
  buyer. This is the cheapest probing path in the current design.
- **No rate limit / sybil resistance:** the contract does not limit orders per
  address, require identity, or charge a protocol fee.
- **Supplier cooperation:** a proof only reveals a comparison if the supplier
  chooses to submit. A supplier can refuse to answer.

The simulation in `logs/probing-simulation.log` measures these paths. At the
recorded local gas costs and N=10:

| Strategy | Mean gas per probe | Token flow per probe | Information |
|---|---:|---|---|
| Cancel before expiry | 250,104 | buyer −1 deposit; treasury +1 deposit | none |
| Patient expiry | 235,522 | none | none |
| Fulfil with 1 smallest-unit payment | 481,929.4 | buyer −1 base unit; supplier +1 base unit | `actual >= threshold` |
| Fulfil with 1 whole-token payment | 481,977.4 | buyer −1 whole token; supplier +1 whole token | `actual >= threshold` |

The gas figures include `createOrder` and the terminal action. They are local
Hardhat numbers, not mainnet. The table shows that the deposit does not price the
success path or the patient-expiry path.

**Possible fixes (not implemented in v1):** minimum `paymentAmount` (for example
`paymentAmount >= probeDeposit`), a separate non-refundable probe fee, a
per-address rate limit, or an eligibility gate. Each changes the economics and
needs author approval.

### T9. Governance compromise

**Threat:** The owner key changes the treasury to an attacker, sets the deposit
to an extreme value, or advances the epoch to invalidate in-flight proofs.

**v1 mitigation:** `Ownable2Step`; no direct escrow withdrawal; existing orders
keep their stored deposit; epoch must increase.

**Residual:** The owner can redirect future forfeited deposits, make future orders
expensive, and grief proofs by advancing the epoch. There is no timelock,
multisig, or on-chain delay. The owner cannot change an existing order's supplier
or amount. Governance trust is explicit, not removed.

### T10. Setup compromise

**Threat:** A party with toxic waste can forge proofs for false statements.

**v1 mitigation:** The setup is clearly labelled development-only; the script
records SHA-256 hashes of every artifact and verifies the transcript. The
resulting proving key is committed under `keys/` so a fresh clone can run the
suite, which makes it public by construction: it must never be treated as a
secret, and it is not evidence of setup security.

**Residual:** The development setup provides **no** security against a setup
compromise. A real deployment needs a separate ceremony with independent
contributors, a published transcript, and a verification procedure. That is out
of scope for v1.

### T11. Privacy leakage beyond `actualAmount`

**Threat:** The proof or transaction metadata reveals more than the exact
quantity.

**v1 mitigation:** The circuit reveals only the six public inputs; `actualAmount`
is private. The verifier learns the comparison result implicitly by whether the
transaction succeeds.

**Residual:** Thresholds, payment amounts, addresses, timing, token, deposit,
epoch, order count, and gas patterns are public. The proof does not hide the fact
that a proof was submitted or which supplier submitted it. Off-chain timing and
memory usage may leak side-channel information about the witness. There is no
formal zero-knowledge analysis in this repository; the claim relies on the
Groth16 construction and the circuit's public/private partition.

### T12. Malformed proof gas griefing

**Threat:** A supplier submits a malformed proof that consumes a large amount of
gas before reverting.

**Observation:** In the recorded run at `68e089b`, a proof with an off-curve G1
coordinate and a 3,000,000 gas limit consumed 2,909,309 gas before reverting. A
well-formed but false proof consumed 264,849 gas. Both are recorded in
`logs/measurements.json`; the malformed case is a single observation, not a
distribution.

**Residual:** The submitter pays the gas, so this is self-griefing unless the
submitter is subsidised or a relayer pays. The contract does not cap the gas
forwarded to the verifier. A production design may want a gas limit or a
pre-check, but that is not implemented.

### T13. Off-chain data authenticity

**Threat:** `actualAmount` is asserted by the supplier and is not linked to a
registry, certificate, or audit.

**v1 mitigation:** None. This is out of scope. The circuit proves a comparison
about a private number; it does not prove that the number corresponds to real
credits.

**Residual:** A supplier can prove a true statement about a false or
uncertified quantity. Registry binding is a separate design problem.

### T14. Post-quantum

**Threat:** A future quantum computer breaks BN254 discrete logarithms.

**v1 mitigation:** None. Groth16/BN254 is not post-quantum.

**Residual:** No post-quantum claim is made.

### T15. Implementation and supply-chain risk

**Threat:** A compiler bug, a malicious dependency, a generated-verifier bug, or
a deployment mistake.

**v1 mitigation:** Pinned versions and hashes; generated verifier is checked in;
tests exercise the ABI and signal order; Slither was run and triaged.

**Residual:** No external review, no formal verification, no reproducible-build
attestation for every dependency, and no deployment scripts for a public network.
The Windows Circom binary hash is pinned; other platforms are pinned by version
only.

## 4. Trust assumptions

1. Groth16 over BN254 is sound and zero-knowledge under its standard assumptions.
2. The circuit source and the generated verifier correspond to the same R1CS and
   zkey. The hashes in `keys/ceremony.json` and the test suite support this, but
   there is no independent build attestation.
3. The payment token behaves as a standard ERC-20 with exact transfers.
4. The owner is a legitimate governance address. There is no on-chain constraint
   on how that address is controlled.
5. The supplier's `actualAmount` is meaningful off-chain data. The circuit does
   not establish this.
6. The development setup is not trusted for security; it is a reproducible test
   artifact.

## 5. Out-of-scope threats

- Mainnet MEV, proposer-builder separation, and chain reorgs.
- Bridge or L2-specific failure modes.
- Legal enforceability of the payment or the credit.
- Identity, sybil resistance, and sanctions screening.
- Front-end phishing and key management.
- Denial of service at the RPC or wallet layer.
- Multi-token accounting and price oracles.
- Credit-asset retirement and double-retirement.
- Recursion, aggregation, and proof compression.
- Post-quantum security.

## 6. Open questions for the authors

1. Should `paymentAmount` have a minimum (for example `>= probeDeposit`) to price
   micro-payment probing?
2. Should patient expiry forfeit the deposit, or is the current refund the
   intended buyer protection?
3. Should governance be a timelock or multisig before any public deployment?
4. Is a separate probe fee acceptable, or does it break the intended commercial
   flow?
5. Should the proof bind `paymentAmount` and `expiry` as additional public
   inputs? This would reduce substitution flexibility but increase circuit size
   and reveal more.
6. Which registry, if any, should `registryEpoch` commit to?
