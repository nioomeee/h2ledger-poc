# Verifier Swap Design Note

## Owner powers

The settlement contract uses `Ownable2Step`, which grants the owner ( initially the deployer ) the following powers:

| Function | Effect |
|---|---|
| `setProbeDeposit(uint256 newDeposit)` | Changes the deposit amount for future orders. Existing orders keep their original deposit. |
| `setRegistryEpoch(uint256 newEpoch)` | Advances the registry epoch. Proofs generated for an older epoch stop verifying after this call. |
| `setTreasury(address newTreasury)` | Changes the treasury that receives forfeited deposits from cancelled orders. |
| `transferOwnership(address newOwner)` (Ownable2Step) | Transfers the owner role to a new address. After transfer, only the new owner can call owner-only functions. |

**Compromised owner impact:** If the owner key is compromised, the attacker can:

1. **Set an arbitrary probe deposit** - This affects only future orders; existing orders are unaffected.
2. **Advance the registry epoch** - Proofs generated for the old epoch will revert on submission, effectively stranding those proofs. The attacker cannot directly steal funds, but can invalidate in-flight proofs.
3. **Change the treasury** - Divert forfeited deposits from cancelled orders to an attacker-controlled address.
4. **Transfer ownership** - Give control to another address, which can then exercise all the above powers.

**Mitigations not implemented in v1:**

- **Timelock:** No timelock on owner actions. Any owner change takes effect immediately.
- **Multisig:** No multisig wallet; a single private key controls all owner powers.
- **Graceful upgrade path:** No mechanism to reverse a malicious owner action after the fact.

## Timelock design (proposed, not implemented)

A governed verifier swap would typically include:

- **Timelock controller** with a minimum delay (e.g., 48 hours, 1 week).
- **Proposal threshold** - A minimum number of signatories to create a swap proposal.
- **Executable actions:** Change verifier address, change probe deposit, change treasury, change epoch.
- **Cancellation window** - Anyone can cancel a proposal before execution.
- **Emergency pause** - A separate mechanism to pause all owner actions in case of key compromise.

**Example flow:**

1. Owner creates a proposal to change the verifier address.
2. Proposal enters a timelock queue (e.g., 7 days).
3. During the timelock period, anyone can review the proposal.
4. After the timelock, the proposal executes automatically, changing the verifier.
5. Old proofs remain valid until the epoch changes; new proofs use the new verifier.

## Pause behaviour

The contract has no built-in pause function for the core settlement logic. The `Ownable2Step` only restricts who can call owner functions. If a pause is needed:

- **Custom pause function** could be added to the contract, pausing `createOrder`, `submitThresholdProof`, `cancelOrder`, and `refundExpired`.
- **Effect:** All state-changing transactions would revert until the pause is lifted.
- **Risk:** A paused contract can strand user funds (deposits stuck in orders, payments unable to be submitted or refunded).

**Not implemented in v1:** No pause function, no emergency stop mechanism.

## What a compromised owner can do: concrete list

1. `setProbeDeposit(newDeposit)` - Change deposit for future orders only.
2. `setRegistryEpoch(newEpoch)` - Invalidate proofs for old epochs.
3. `setTreasury(newTreasury)` - Divert forfeited deposits.
4. `transferOwnership(newOwner)` - Give control to another key.
5. Deploy a new `Verifier.sol` and (if applicable) swap the address (no timelock or governance in v1).

**What a compromised owner CANNOT do directly:**

- Steal escrowed funds without forfeiture (deposits are forfeited to treasury on cancellation, payments refunded on expiry).
- Change the balance of any order without going through the `createOrder`/`submitThresholdProof`/`cancelOrder`/`refundExpired` functions.
- Modify the circuit or the verification key without deploying a new contract.

## Conclusion

The v1 settlement contract gives the owner significant but bounded powers. Without a timelock or multisig, the security model relies on the owner key being kept safe. Any verifier swap or upgrade mechanism should include a timelock and ideally a multisig or DAO governance to prevent a compromised key from immediately invalidating proofs or diverting funds.