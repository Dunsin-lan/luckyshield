// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IRandomNumbers} from '../IRandomNumbers.sol';

interface IReceiver {
    function rawFulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) external;
}

/// @title Plays Chainlink's part in the tests, where the test decides the number. Never put this on a public network.
contract PretendRandomNumbers is IRandomNumbers {
    uint256 public constant FEE = 0.001 ether;

    struct Request {
        address asker;
        uint32 gasLimit;
    }

    uint256 public lastRequest = 1000;
    mapping(uint256 id => Request) private _requests;

    event Answered(uint256 indexed request, bool worked);

    error NotLocal();
    error WrongRequest();

    constructor() {
        if (block.chainid != 31337) revert NotLocal();
    }

    function calculateRequestPriceNative(uint32, uint32) external pure returns (uint256) {
        return FEE;
    }

    /// Refuses the same mistakes as the real one.
    function requestRandomWordsInNative(
        uint32 callbackGasLimit,
        uint16 requestConfirmations,
        uint32 numWords,
        bytes calldata extraArgs
    ) external payable returns (uint256 request) {
        bytes memory payInBnb = abi.encodeWithSelector(bytes4(keccak256('VRF ExtraArgsV1')), true);
        if (msg.value != FEE || requestConfirmations < 3 || numWords != 1) revert WrongRequest();
        if (callbackGasLimit > 2_500_000 || keccak256(extraArgs) != keccak256(payInBnb)) revert WrongRequest();
        request = ++lastRequest;
        _requests[request] = Request(msg.sender, callbackGasLimit);
    }

    /// Like the real one: a limited amount of gas, and no second try after an error.
    function answer(uint256 request, uint256 random) external {
        uint256[] memory words = new uint256[](1);
        words[0] = random;
        Request memory r = _requests[request];
        try IReceiver(r.asker).rawFulfillRandomWords{gas: r.gasLimit}(request, words) {
            emit Answered(request, true);
        } catch {
            emit Answered(request, false);
        }
    }
}
