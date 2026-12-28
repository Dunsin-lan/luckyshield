// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC20} from '@openzeppelin/contracts/token/ERC20/IERC20.sol';
import {SafeERC20} from '@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol';
import {ECDSA} from '@openzeppelin/contracts/utils/cryptography/ECDSA.sol';
import {EIP712} from '@openzeppelin/contracts/utils/cryptography/EIP712.sol';

import {IRandomNumbers} from './IRandomNumbers.sol';

/**
 * @title Giveaways with scratch cards. For test networks only.
 * @notice The host locks all prizes first. Then each guest ties one card to their phone, before the winners are drawn.
 * Winners are paid in private ZEC, outside this chain. The one who sent the ZEC then gets the USDT of that prize.
 *
 * Every card has a secret code. The code makes a key, and this contract only knows the address of that key. The phone
 * makes a key of its own. To join, the card's key signs the phone's address. So the code never appears on the chain, a
 * copied message only helps the same phone, and after joining the code alone is worth nothing.
 *
 * This chain cannot see private ZEC payments, so it trusts one address, the service, to say that a payment arrived. The
 * service can only send prize money to the fixed payer, and only for a prize that its winner has claimed.
 */
contract LuckyShield is EIP712 {
    using SafeERC20 for IERC20;

    /// A group of equal prizes, for example ten of 20 USDT.
    struct Prize {
        uint128 amount;
        uint32 count;
    }

    struct Giveaway {
        address host;
        uint40 joinFrom;
        uint40 joinUntil;
        uint32 cards;
        uint32 joined;
        uint32 prizes;
        /// When the random number was last asked for. Zero means that the draw is not open yet.
        uint40 openedAt;
        /// When the random number arrived. Zero means that there are no winners yet.
        uint40 drawnAt;
        bool finished;
        uint256 locked;
        /// Prize money that was claimed. It never goes back to the host.
        uint256 claimed;
        uint256 random;
    }

    struct Claim {
        uint128 amount;
        /// The amount of ZEC in its smallest unit. One ZEC is 100,000,000 of them.
        uint64 zatoshi;
        uint40 claimedAt;
        bool settled;
        /// A fingerprint of the ZEC address and its encrypted copy. The address itself is never on this chain.
        bytes32 addressHash;
        /// The payment that settled this prize. Zero after settling means that the winner took the USDT.
        bytes32 zecTransaction;
    }

    /// All cards must fit in one transaction.
    uint256 public constant MAX_CARDS = 500;
    uint256 public constant MAX_PRIZE_GROUPS = 10;
    /// A wrong date must not lock the money for years.
    uint256 public constant MAX_WAIT = 90 days;
    /// How long winners can claim, from the moment of the draw.
    uint256 public constant CLAIM_TIME = 30 days;
    /// How long the ZEC payer has, before the winner can take the USDT instead.
    uint256 public constant PAY_TIME = 7 days;
    /// If no random number came after this time, anyone can ask again.
    uint256 public constant ASK_AGAIN_AFTER = 1 days;
    /// If there is still no draw this long after joining ended, the prizes go back to the host.
    uint256 public constant DRAW_TIME = 30 days;

    /// Receiving the random number only stores it, so this is plenty.
    uint32 public constant CALLBACK_GAS = 150_000;
    uint16 private constant CONFIRMATIONS = 3;
    /// Tells Chainlink that the fee is paid in BNB.
    bytes private constant PAY_IN_BNB = abi.encodeWithSelector(bytes4(keccak256('VRF ExtraArgsV1')), true);

    bytes32 private constant JOIN_TYPEHASH = keccak256('Join(uint256 giveaway,address phone)');
    bytes32 private constant CLAIM_TYPEHASH = keccak256(
        'Claim(uint256 giveaway,uint32 card,uint64 zatoshi,bytes32 addressHash)'
    );
    bytes32 private constant TAKE_TYPEHASH = keccak256('TakeUsdt(uint256 giveaway,uint32 card,address to)');

    IERC20 public immutable USDT;
    IRandomNumbers public immutable RANDOM_NUMBERS;
    /// Confirms the ZEC payments.
    address public immutable SERVICE;
    /// Sends the ZEC, and gets the USDT for it.
    address public immutable PAYER;
    /// Winners encrypt their ZEC address with this public key (X25519). Only the payer has the other half.
    bytes32 public immutable PAYER_KEY;

    uint256 public giveawayCount;
    mapping(uint256 id => Giveaway) private _giveaways;
    mapping(uint256 id => Prize[]) private _prizes;
    /// The number on the card, from 1. Zero means that the card does not belong to the giveaway.
    mapping(uint256 id => mapping(address card => uint32 number)) public cardNumber;
    mapping(uint256 id => mapping(uint32 number => address phone)) public phoneOf;
    mapping(uint256 id => uint32[] numbers) private _joinedCards;
    mapping(uint256 request => uint256 id) private _giveawayOf;
    mapping(uint256 id => mapping(uint32 number => Claim)) private _claims;
    /// One ZEC payment can pay one prize only.
    mapping(bytes32 zecTransaction => bool) public isUsed;

    event Created(uint256 indexed id, address indexed host, uint256 locked, uint256 cards);
    event Joined(uint256 indexed id, uint32 indexed number, address phone);
    event Opened(uint256 indexed id, uint256 request);
    event Drawn(uint256 indexed id, uint256 random);
    event Claimed(uint256 indexed id, uint32 indexed number, uint256 amount, uint64 zatoshi, bytes32 addressHash);
    event Paid(uint256 indexed id, uint32 indexed number, uint256 amount, bytes32 zecTransaction);
    event TookUsdt(uint256 indexed id, uint32 indexed number, uint256 amount, address to);
    event Finished(uint256 indexed id, uint256 returned);

    error NoSuchGiveaway();
    error WrongDates();
    error WrongPrizes();
    error WrongCards();
    error JoiningIsClosed();
    error NotACard();
    error AlreadyJoined();
    error WrongPhone();
    error TestNetworksOnly();
    error WrongSetup();
    error TooEarly();
    error TooLate();
    error NobodyJoined();
    error AlreadyDrawn();
    error FeeTooLow();
    error RefundFailed();
    error OnlyRandomNumbers();
    error NotDrawnYet();
    error NoPrize();
    error WrongClaim();
    error AlreadyClaimed();
    error NotClaimed();
    error AlreadySettled();
    error OnlyService();
    error PaymentAlreadyUsed();
    error WrongPayment();
    error WrongReceiver();

    constructor(
        IERC20 usdt,
        IRandomNumbers randomNumbers,
        address service,
        address payer,
        bytes32 payerKey
    ) EIP712('LuckyShield', '1') {
        // BNB testnet, and the local test chain. This contract is not ready for real money.
        if (block.chainid != 97 && block.chainid != 31337) revert TestNetworksOnly();
        if (address(usdt).code.length == 0 || address(randomNumbers).code.length == 0) revert WrongSetup();
        if (service == address(0) || payer == address(0) || payerKey == 0) revert WrongSetup();
        USDT = usdt;
        RANDOM_NUMBERS = randomNumbers;
        SERVICE = service;
        PAYER = payer;
        PAYER_KEY = payerKey;
    }

    /**
     * @notice Creates a giveaway and takes all of its prize money at once. Nothing can be changed afterwards.
     * @param prizes The groups of prizes, from the largest amount to the smallest.
     * @param cards The addresses of the cards. The first one is card number 1.
     * @param joinFrom When guests can start to join. A time in the past means at once.
     * @param joinUntil When joining ends, if the host has not opened the draw before that.
     */
    function create(
        Prize[] calldata prizes,
        address[] calldata cards,
        uint40 joinFrom,
        uint40 joinUntil
    ) external returns (uint256 id) {
        if (joinUntil <= block.timestamp || joinUntil <= joinFrom || joinUntil > block.timestamp + MAX_WAIT) {
            revert WrongDates();
        }
        if (cards.length == 0 || cards.length > MAX_CARDS) revert WrongCards();
        if (prizes.length == 0 || prizes.length > MAX_PRIZE_GROUPS) revert WrongPrizes();

        id = ++giveawayCount;

        uint256 locked;
        uint256 prizeCount;
        for (uint256 i = 0; i < prizes.length; ++i) {
            Prize calldata prize = prizes[i];
            bool inOrder = i == 0 || prize.amount < prizes[i - 1].amount;
            if (prize.amount == 0 || prize.count == 0 || !inOrder) revert WrongPrizes();
            locked += uint256(prize.amount) * prize.count;
            prizeCount += prize.count;
            _prizes[id].push(prize);
        }
        // One card can win one prize, so more prizes than cards could never be given out.
        if (prizeCount > cards.length) revert WrongPrizes();

        for (uint32 i = 0; i < cards.length; ++i) {
            address card = cards[i];
            if (card == address(0) || cardNumber[id][card] != 0) revert WrongCards();
            cardNumber[id][card] = i + 1;
        }

        _giveaways[id] = Giveaway({
            host: msg.sender,
            joinFrom: joinFrom,
            joinUntil: joinUntil,
            cards: uint32(cards.length),
            joined: 0,
            prizes: uint32(prizeCount),
            openedAt: 0,
            drawnAt: 0,
            finished: false,
            locked: locked,
            claimed: 0,
            random: 0
        });
        emit Created(id, msg.sender, locked, cards.length);

        USDT.safeTransferFrom(msg.sender, address(this), locked);
    }

    /**
     * @notice Ties a card to a phone. Anyone may send this for the guest, so the guest needs no wallet and pays no fee.
     * @param phone The address of the key that the guest's phone made for this card.
     * @param signature The card's key signs the giveaway and the phone.
     */
    function join(uint256 id, address phone, bytes calldata signature) external returns (uint32 number) {
        if (!isJoining(id)) revert JoiningIsClosed();
        if (phone == address(0)) revert WrongPhone();

        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(JOIN_TYPEHASH, id, phone)));
        address card = ECDSA.recover(digest, signature);
        number = cardNumber[id][card];
        if (number == 0) revert NotACard();
        if (phoneOf[id][number] != address(0)) revert AlreadyJoined();

        phoneOf[id][number] = phone;
        _joinedCards[id].push(number);
        ++_giveaways[id].joined;
        emit Joined(id, number, phone);
    }

    /**
     * @notice Ends joining and asks Chainlink for the random number that decides who wins. The host can do this as soon
     * as somebody joined. After joining ended, anyone can. Send a little more BNB than the fee: the rest comes back.
     */
    function open(uint256 id) external payable {
        Giveaway storage g = _existing(id);
        if (g.drawnAt != 0) revert AlreadyDrawn();
        if (g.finished) revert TooLate();
        if (g.openedAt != 0) {
            // Both numbers would be fair. The first one that arrives counts, so asking again cannot remove a result.
            if (block.timestamp < g.openedAt + ASK_AGAIN_AFTER) revert TooEarly();
        } else {
            if (msg.sender != g.host && block.timestamp < g.joinUntil) revert TooEarly();
            if (g.joined == 0) revert NobodyJoined();
        }
        g.openedAt = uint40(block.timestamp);

        uint256 fee = RANDOM_NUMBERS.calculateRequestPriceNative(CALLBACK_GAS, 1);
        if (msg.value < fee) revert FeeTooLow();
        uint256 request = RANDOM_NUMBERS.requestRandomWordsInNative{value: fee}(
            CALLBACK_GAS,
            CONFIRMATIONS,
            1,
            PAY_IN_BNB
        );
        _giveawayOf[request] = id;
        emit Opened(id, request);

        if (msg.value > fee) {
            (bool returned, ) = msg.sender.call{value: msg.value - fee}('');
            if (!returned) revert RefundFailed();
        }
    }

    /**
     * @notice Chainlink brings the random number here, once for each request. It never tries again after an error, so
     * this only stores the number, and ignores one that is no longer needed.
     */
    function rawFulfillRandomWords(uint256 request, uint256[] calldata words) external {
        if (msg.sender != address(RANDOM_NUMBERS)) revert OnlyRandomNumbers();
        uint256 id = _giveawayOf[request];
        Giveaway storage g = _giveaways[id];
        if (id == 0 || g.drawnAt != 0 || g.finished) return;
        g.drawnAt = uint40(block.timestamp);
        g.random = words[0];
        emit Drawn(id, words[0]);
    }

    /**
     * @notice The numbers of the winning cards. The first one has the largest prize. Anyone can repeat this with the
     * list of joined cards and the random number.
     */
    function winners(uint256 id) public view returns (uint32[] memory cards) {
        Giveaway storage g = _existing(id);
        if (g.drawnAt == 0) revert NotDrawnYet();
        cards = _joinedCards[id];
        uint256 random = g.random;
        uint256 left = cards.length;
        uint256 count = left < g.prizes ? left : g.prizes;
        // Like taking cards out of a hat, one for each prize: every card that is still in it has the same chance.
        for (uint256 i = 0; i < count; ++i) {
            uint256 pick = i + (uint256(keccak256(abi.encode(random, i))) % (left - i));
            (cards[i], cards[pick]) = (cards[pick], cards[i]);
        }
        // Only the winners stay in the list.
        assembly ('memory-safe') {
            mstore(cards, count)
        }
    }

    /// @notice What this card won in USDT, or zero.
    function prizeOf(uint256 id, uint32 number) public view returns (uint128) {
        uint32[] memory cards = winners(id);
        uint256 place = 0;
        while (place < cards.length && cards[place] != number) ++place;
        if (place == cards.length) return 0;
        Prize[] storage prizes = _prizes[id];
        uint256 group = 0;
        while (place >= prizes[group].count) place -= prizes[group++].count;
        return prizes[group].amount;
    }

    /**
     * @notice Asks for a prize in private ZEC. Anyone may send this for the winner, so it needs no wallet and no fee.
     * @param zatoshi The amount of ZEC that the winner saw and agreed to.
     * @param addressHash The fingerprint of the ZEC address and its encrypted copy, which only the payer can open.
     * @param signature The phone's key signs all of this.
     */
    function claim(uint256 id, uint32 number, uint64 zatoshi, bytes32 addressHash, bytes calldata signature) external {
        Giveaway storage g = _existing(id);
        if (g.drawnAt == 0) revert NotDrawnYet();
        if (block.timestamp >= g.drawnAt + CLAIM_TIME) revert TooLate();
        if (zatoshi == 0 || addressHash == 0) revert WrongClaim();
        _checkPhone(id, number, keccak256(abi.encode(CLAIM_TYPEHASH, id, number, zatoshi, addressHash)), signature);
        Claim storage c = _claims[id][number];
        if (c.claimedAt != 0) revert AlreadyClaimed();
        uint128 amount = prizeOf(id, number);
        if (amount == 0) revert NoPrize();

        g.claimed += amount;
        _claims[id][number] = Claim({
            amount: amount,
            zatoshi: zatoshi,
            claimedAt: uint40(block.timestamp),
            settled: false,
            addressHash: addressHash,
            zecTransaction: 0
        });
        emit Claimed(id, number, amount, zatoshi, addressHash);
    }

    /// @notice The service saw the private ZEC payment for this prize, so the payer gets the USDT.
    function confirmPaid(uint256 id, uint32 number, bytes32 zecTransaction) external {
        if (msg.sender != SERVICE) revert OnlyService();
        if (zecTransaction == 0) revert WrongPayment();
        if (isUsed[zecTransaction]) revert PaymentAlreadyUsed();
        isUsed[zecTransaction] = true;
        uint256 amount = _settle(id, number, zecTransaction);
        emit Paid(id, number, amount, zecTransaction);
        USDT.safeTransfer(PAYER, amount);
    }

    /// @notice Nobody paid the ZEC in time, so the winner takes the USDT. The phone's key signs where it goes.
    function takeUsdt(uint256 id, uint32 number, address to, bytes calldata signature) external {
        _checkPhone(id, number, keccak256(abi.encode(TAKE_TYPEHASH, id, number, to)), signature);
        if (to == address(0) || to == address(this)) revert WrongReceiver();
        uint256 amount = _settle(id, number, 0);
        if (block.timestamp < _claims[id][number].claimedAt + PAY_TIME) revert TooEarly();
        emit TookUsdt(id, number, amount, to);
        USDT.safeTransfer(to, amount);
    }

    /**
     * @notice Returns to the host what nobody won or claimed. Anyone can do this after the claim time. Without a draw it
     * returns everything: at once when nobody joined, and otherwise some time after joining ended.
     */
    function finish(uint256 id) external {
        Giveaway storage g = _existing(id);
        if (g.finished) revert AlreadySettled();
        uint256 from = uint256(g.joinUntil);
        if (g.drawnAt != 0) from = g.drawnAt + CLAIM_TIME;
        else if (g.joined != 0) from += DRAW_TIME;
        if (block.timestamp < from) revert TooEarly();

        g.finished = true;
        uint256 left = g.locked - g.claimed;
        emit Finished(id, left);
        USDT.safeTransfer(g.host, left);
    }

    function isJoining(uint256 id) public view returns (bool) {
        Giveaway storage g = _existing(id);
        return block.timestamp >= g.joinFrom && block.timestamp < g.joinUntil && g.openedAt == 0;
    }

    function giveaway(uint256 id) external view returns (Giveaway memory) {
        return _existing(id);
    }

    function prizesOf(uint256 id) external view returns (Prize[] memory) {
        _existing(id);
        return _prizes[id];
    }

    /// @notice The numbers of the cards that joined, in the order in which they joined.
    function joinedCards(uint256 id) external view returns (uint32[] memory) {
        _existing(id);
        return _joinedCards[id];
    }

    function claimOf(uint256 id, uint32 number) external view returns (Claim memory) {
        _existing(id);
        return _claims[id][number];
    }

    function _settle(uint256 id, uint32 number, bytes32 zecTransaction) private returns (uint256) {
        Claim storage c = _claims[id][number];
        if (c.claimedAt == 0) revert NotClaimed();
        if (c.settled) revert AlreadySettled();
        c.settled = true;
        if (zecTransaction != 0) c.zecTransaction = zecTransaction;
        return c.amount;
    }

    /// Only the phone that joined with this card can speak for it.
    function _checkPhone(uint256 id, uint32 number, bytes32 structHash, bytes calldata signature) private view {
        address phone = phoneOf[id][number];
        if (phone == address(0) || ECDSA.recover(_hashTypedDataV4(structHash), signature) != phone) revert WrongPhone();
    }

    function _existing(uint256 id) private view returns (Giveaway storage g) {
        g = _giveaways[id];
        if (g.host == address(0)) revert NoSuchGiveaway();
    }
}
