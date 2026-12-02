// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Interface reserved for future credit-asset delivery/retirement.
/// @dev v1 DOES NOT deploy, transfer, or retire any credit asset. The settlement
///      contract only escrows an ERC-20 payment. This interface exists so the
///      boundary is explicit and so a future version can be reviewed separately.
interface ICreditAsset {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);

    function retire(uint256 amount, bytes32 registryCertificateId) external;
}
