// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGroth16Verifier} from "../interfaces/IGroth16Verifier.sol";

/// @notice Measurement-only harness. It exists so the gas of a verifier call can
///         be read from a transaction receipt instead of estimated.
/// @dev Not part of the settlement protocol and not deployed by the settlement
///      contract. The call is a STATICCALL because verifyProof is view.
contract VerifierHarness {
    IGroth16Verifier public immutable verifier;

    constructor(IGroth16Verifier verifier_) {
        verifier = verifier_;
    }

    function verify(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[6] calldata pubSignals
    ) external returns (bool) {
        return verifier.verifyProof(pA, pB, pC, pubSignals);
    }
}
