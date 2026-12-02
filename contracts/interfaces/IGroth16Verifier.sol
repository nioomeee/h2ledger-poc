// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice ABI of the snarkjs-generated Groth16 verifier for circuits/ThresholdProof.circom.
/// @dev The public signal order is:
///      0 threshold, 1 orderId, 2 supplier, 3 chainId, 4 verifyingContract, 5 registryEpoch.
///      The generated verifier uses `uint` aliases; the ABI is identical.
interface IGroth16Verifier {
    function verifyProof(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[6] calldata pubSignals
    ) external view returns (bool);
}
