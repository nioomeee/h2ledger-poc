# PQ Migration Documentation

## Groth16/BN254 is not post-quantum

The security of Groth16 with BN254 relies on the hardness of the discrete logarithm problem in the BN254 curve. A sufficiently powerful quantum computer could solve this problem and forge proofs accepted by the committed verifier. **This is a documented limitation of v1.**

### What this means

- **Forged proofs:** A quantum adversary could potentially create fraudulent proofs that verify on-chain. Past valid proofs remain valid and their private data (`actualAmount`) remains hidden under Groth16 zero-knowledge, but new proofs could be forged.
- **ECDSA wallets:** Bitcoin, Ethereum and other ECDSA-based accounts are also vulnerable to Shor's algorithm. This is a broader blockchain concern, not specific to this protocol.
- **No post-quantum claim is made:** v1 makes no claim of post-quantum security.

### Migration options (not implemented in v1)

1. **Hybrid Groth16 AND hash-based proof**
   - Combine a Groth16 proof with a hash-based signature or proof.
   - The hash-based component would provide post-quantum security for the on-chain verification.
   - **Downside:** Increased contract complexity, larger calldata, and new attack surfaces from mixing proof systems.

2. **Hash-based only**
   - Replace the Groth16 circuit entirely with a hash-based proof system (e.g., lattice-based or Merkle-tree-based).
   - **Downside:** Requires a completely new circuit and trusted setup (or different assumptions). Not a simple upgrade.

3. **PQ signatures for off-chain attestations**
   - Keep the Groth16 on-chain verification as-is.
   - Use post-quantum signatures (e.g., Dilithium, Falcon) for off-chain messages, order confirmations, or governance.
   - **Downside:** Doesn't protect the on-chain proof verification; only adds PQ security to off-chain layers.

### What is NOT done in v1

- No hybrid proof system.
- No hash-based replacement.
- No PQ signatures for off-chain attestations.
- No performance benchmarks for any PQ alternative (not relevant for this v1 migration).
- No claim that v1 is post-quantum secure.

### Recommended next steps

- Document this limitation in THREAT_MODEL.md and LIMITATIONS.md (already done).
- If post-quantum security is required, design and implement a v2 with a different proof system.
- Monitor quantum computing developments and reassess before any mainnet deployment.