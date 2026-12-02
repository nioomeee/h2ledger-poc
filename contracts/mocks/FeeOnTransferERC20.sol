// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Token that can take a 1% fee on pulls and/or pushes.
/// @dev Used to verify that the settlement contract rejects under-escrowed pulls
///      and under-delivered pushes. Fees go to a locked sink, not to the contract.
contract FeeOnTransferERC20 is ERC20 {
    address public constant FEE_SINK = address(0xdead);

    bool public feeOnPull = true;
    bool public feeOnPush = true;
    bool private _inTransferFrom;

    constructor() ERC20("Fee On Transfer", "FEE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setFeeOnPull(bool enabled) external {
        feeOnPull = enabled;
    }

    function setFeeOnPush(bool enabled) external {
        feeOnPush = enabled;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        _inTransferFrom = true;
        bool ok = super.transferFrom(from, to, value);
        _inTransferFrom = false;
        return ok;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && value > 0) {
            bool charge = (_inTransferFrom && feeOnPull) || (!_inTransferFrom && feeOnPush);
            if (charge) {
                uint256 fee = value / 100;
                if (fee > 0) {
                    super._update(from, FEE_SINK, fee);
                    super._update(from, to, value - fee);
                    return;
                }
            }
        }
        super._update(from, to, value);
    }
}
