// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {ERC20} from '@openzeppelin/contracts/token/ERC20/ERC20.sol';

/// @title Free test money for the giveaways. It is worth nothing, and anyone can take some.
contract TestUSDT is ERC20 {
    uint256 public constant PER_CALL = 1000 ether;

    constructor() ERC20('Test USDT (no value)', 'tUSDT') {}

    function takeSome() external {
        _mint(msg.sender, PER_CALL);
    }
}
