pragma circom 2.1.0;

include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

/*
 * H2Ledger v1 threshold statement.
 *
 * Private witness:
 *   actualAmount : integer in [0, 2^64)
 *
 * Public statement:
 *   threshold, orderId, supplier, chainId, verifyingContract, registryEpoch
 *
 * The circuit proves:
 *   0 <= actualAmount < 2^64
 *   0 <= threshold    < 2^64
 *   actualAmount >= threshold
 *
 * There is deliberately no output signal. The proof itself is the assertion;
 * the verifier returns true only if the R1CS is satisfied. Removing the old
 * isValid output eliminates the unconstrained-output defect instead of merely
 * constraining that output to 1.
 *
 * The public inputs are part of the Groth16 verification equation through the
 * verifier's IC points. Changing any of them invalidates the proof. The
 * settlement contract additionally checks each one against its order state.
 */
template ThresholdProof() {
    // Private.
    signal input actualAmount;

    // Public. Declaration order is the ABI order (there are no outputs).
    signal input threshold;
    signal input orderId;
    signal input supplier;           // uint160 address, widened to a field element
    signal input chainId;
    signal input verifyingContract;  // uint160 address, widened to a field element
    signal input registryEpoch;

    // Both comparands must be range-checked. LessThan(n) only decomposes
    // in[0] + 2^n - in[1] into n+1 bits; it assumes both inputs already fit in
    // n bits. Without these two checks, threshold = p-1 makes a false
    // statement provable.
    component actualBits = Num2Bits(64);
    actualBits.in <== actualAmount;

    component thresholdBits = Num2Bits(64);
    thresholdBits.in <== threshold;

    component lt = LessThan(64);
    lt.in[0] <== actualAmount;
    lt.in[1] <== threshold;

    // LessThan returns 1 when actualAmount < threshold. The statement requires
    // the opposite, so the comparator output is constrained to zero.
    lt.out === 0;
}

component main {
    public [threshold, orderId, supplier, chainId, verifyingContract, registryEpoch]
} = ThresholdProof();
