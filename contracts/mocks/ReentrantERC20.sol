// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {MockERC20} from "./MockERC20.sol";

/// @notice Token that attempts one arbitrary call during transferFrom.
/// @dev The settlement contract's ReentrancyGuard should reject the nested call.
///      The token records whether the nested call succeeded and does not revert
///      the outer transfer, so the test can inspect the result.
contract ReentrantERC20 is MockERC20 {
    address public target;
    bytes public payload;
    bool public reentryAttempted;
    bool public reentrySucceeded;

    constructor() MockERC20("Reentrant", "REENT") {}

    function setReentry(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
        reentryAttempted = false;
        reentrySucceeded = false;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        bool ok = super.transferFrom(from, to, value);
        if (target != address(0)) {
            reentryAttempted = true;
            (bool success, ) = target.call(payload);
            reentrySucceeded = success;
        }
        return ok;
    }
}
