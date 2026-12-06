// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test token whose operator can blacklist accounts.
/// @dev Any transfer or transferFrom touching a blacklisted account reverts.
contract BlacklistingERC20 is ERC20 {
    mapping(address => bool) public blacklisted;
    address public immutable blacklister;

    event BlacklistUpdated(address indexed account, bool indexed isBlacklisted);

    constructor() ERC20("Blacklisting Token", "BLK") {
        blacklister = msg.sender;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function blacklist(address account, bool isBlacklisted) external {
        require(msg.sender == blacklister, "only blacklister");
        blacklisted[account] = isBlacklisted;
        emit BlacklistUpdated(account, isBlacklisted);
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blacklisted[from] && !blacklisted[to], "blacklisted");
        super._update(from, to, value);
    }
}
