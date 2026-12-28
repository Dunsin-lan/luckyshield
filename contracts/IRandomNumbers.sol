// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

/// @title The two parts of Chainlink's VRFV2PlusWrapper that we use.
/// @dev On BNB testnet it is 0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94.
interface IRandomNumbers {
    /// @notice The fee in BNB. It depends on the gas price of the transaction that asks.
    function calculateRequestPriceNative(uint32 callbackGasLimit, uint32 numWords) external view returns (uint256);

    /// @notice Asks for random numbers. They come later, through rawFulfillRandomWords.
    function requestRandomWordsInNative(
        uint32 callbackGasLimit,
        uint16 requestConfirmations,
        uint32 numWords,
        bytes calldata extraArgs
    ) external payable returns (uint256 requestId);
}
