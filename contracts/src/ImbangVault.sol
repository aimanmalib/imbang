// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Pqc} from "./lib/Pqc.sol";
import {Text} from "./lib/Text.sol";

interface IERC20 {
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function transfer(address to, uint256 value) external returns (bool);
}

/// The part of Mentari (github.com/aimanmalib/mentari) that Imbang reads.
interface IMentari {
    struct Retirement {
        address holder;
        uint64 wh;
        uint64 receiptId;
        uint64 timestamp;
    }

    function retirement(uint256 n) external view returns (Retirement memory);
}

/// @title ImbangVault
/// @notice Holds the mandates a building manager signs for an energy-offset agent, and is the only contract the
/// agent may call to pay. Three rules, all checked here, on chain:
/// 1. A mandate counts only with the manager's ML-DSA-87 signature over its plain-text terms (`pqcVerify`, with the
///    key the manager registered on chain, read through `pqcKeyStatus`). The text is the QoreX `signArbitrary`
///    format, so the manager can sign it in the QoreX wallet and read every term before signing.
/// 2. Registering a mandate moves its whole budget (`maxFusd`) from the manager into this vault, in escrow. `pay`
///    sends escrowed fUSD to the mandate's producer only: called from the manager's own account (in Imbang, by the
///    agent's linked key, whose spending rule allows this one call and no token at all), never above the mandate's
///    watt-hours or fUSD, never after its deadline. Because the budget leaves the manager's account at
///    registration, the linked key needs no token in its rule, and the chain refuses any direct token transfer by it.
/// 3. `report` closes a mandate with the agent's ML-DSA-87 signature over what it did, and only when the Mentari
///    retirement it names belongs to the agent and retired exactly the watt-hours paid for.
/// Whatever was not paid goes back to the manager when the mandate closes: by report, by the manager, or by anyone
/// once the deadline has passed. Version 2 (decision D12); version 1 kept fUSD in the manager's account.
contract ImbangVault {
    /// What the manager signs. `id` is the manager's own counter; (manager, id) names a mandate.
    struct Terms {
        address manager;
        address agent;
        address payee;
        uint64 maxWh;
        uint64 maxFusd;
        uint64 until;
        uint64 id;
        string building;
    }

    struct Mandate {
        Terms terms;
        uint64 usedWh;
        uint64 paidFusd;
        uint64 registeredAt;
        uint64 retirement;
        bool closed;
    }

    /// The fUSD token (6 decimals) on the QoreChain testnet.
    IERC20 public immutable fusd;
    /// The Mentari certificate contract whose retirements reports point to.
    IMentari public immutable mentari;
    /// The Cosmos chain id QoreX puts in front of every signed message, e.g. "qorechain-diana".
    string public chainName;

    uint8 public constant FUSD_DECIMALS = 6;
    uint256 public constant MAX_BUILDING_LENGTH = 48;

    mapping(bytes32 => Mandate) internal _mandates;
    /// A Mentari retirement can close one mandate only.
    mapping(uint256 => bytes32) public retirementUsedBy;
    bytes32[] internal _keys;

    event MandateRegistered(
        bytes32 indexed key,
        address indexed manager,
        address indexed agent,
        address payee,
        uint64 maxWh,
        uint64 maxFusd,
        uint64 until
    );
    event Paid(bytes32 indexed key, address indexed payee, uint64 wh, uint64 fusd, uint64 usedWh, uint64 paidFusd);
    event Reported(bytes32 indexed key, address indexed agent, uint256 indexed retirement, uint64 wh, uint64 fusd);
    event Closed(bytes32 indexed key);
    event Escrowed(bytes32 indexed key, uint64 fusd);
    event Refunded(bytes32 indexed key, address indexed manager, uint64 fusd);

    error ZeroAddress();
    error BadTerms();
    error BadBuildingName();
    error AlreadyExpired(uint64 until, uint256 nowTs);
    error MandateExists(bytes32 key);
    error UnknownMandate(bytes32 key);
    error NotManager(address caller);
    error NotAgent(address caller);
    error MandateClosed(bytes32 key);
    error MandateExpired(bytes32 key, uint64 until);
    error ZeroAmount();
    error OverWattHours(uint64 asked, uint64 left);
    error OverBudget(uint64 asked, uint64 left);
    error TransferFailed();
    error NothingPaid(bytes32 key);
    error RetirementTaken(uint256 n, bytes32 by);
    error RetirementNotAgents(uint256 n, address holder);
    error RetirementWrongAmount(uint256 n, uint64 wh, uint64 paidWh);
    error RetirementTooOld(uint256 n, uint64 at, uint64 registeredAt);
    error NotExpired(bytes32 key, uint64 until);

    constructor(address fusd_, address mentari_, string memory chainName_) {
        if (fusd_ == address(0) || mentari_ == address(0)) revert ZeroAddress();
        if (bytes(chainName_).length == 0) revert BadTerms();
        fusd = IERC20(fusd_);
        mentari = IMentari(mentari_);
        chainName = chainName_;
    }

    // ---------------------------------------------------------------- mandates

    /// Registers a mandate. Anyone may submit it (in Imbang the agent does, after checking the signature itself);
    /// the manager's ML-DSA-87 signature is what authorises it.
    function registerMandate(Terms calldata t, bytes calldata signature) external returns (bytes32 key) {
        if (t.manager == address(0) || t.agent == address(0) || t.payee == address(0)) revert ZeroAddress();
        if (t.maxWh == 0 || t.maxFusd == 0 || t.agent == t.manager || t.payee == t.manager) revert BadTerms();
        if (!Text.isPlainName(t.building, MAX_BUILDING_LENGTH)) revert BadBuildingName();
        if (t.until <= block.timestamp) revert AlreadyExpired(t.until, block.timestamp);
        key = keyOf(t.manager, t.id);
        if (_mandates[key].terms.manager != address(0)) revert MandateExists(key);
        Pqc.requireSignature(t.manager, mandateMessage(t), signature);

        Mandate storage m = _mandates[key];
        m.terms = t;
        // forge-lint: disable-next-line(unsafe-typecast) seconds since 1970 fit in 64 bits
        m.registeredAt = uint64(block.timestamp);
        _keys.push(key);
        emit MandateRegistered(key, t.manager, t.agent, t.payee, t.maxWh, t.maxFusd, t.until);
        emit Escrowed(key, t.maxFusd);
        if (!fusd.transferFrom(t.manager, address(this), t.maxFusd)) revert TransferFailed();
    }

    /// Pays the mandate's producer `fusdAmount` for `wh` watt-hours, from the mandate's escrow. Only the manager's
    /// account can call it (in Imbang, the agent's linked key acting for that account).
    function pay(bytes32 key, uint64 wh, uint64 fusdAmount) external {
        Mandate storage m = _open(key);
        if (msg.sender != m.terms.manager) revert NotManager(msg.sender);
        if (wh == 0 || fusdAmount == 0) revert ZeroAmount();
        uint64 whLeft = m.terms.maxWh - m.usedWh;
        if (wh > whLeft) revert OverWattHours(wh, whLeft);
        uint64 fusdLeft = m.terms.maxFusd - m.paidFusd;
        if (fusdAmount > fusdLeft) revert OverBudget(fusdAmount, fusdLeft);
        m.usedWh += wh;
        m.paidFusd += fusdAmount;
        emit Paid(key, m.terms.payee, wh, fusdAmount, m.usedWh, m.paidFusd);
        if (!fusd.transfer(m.terms.payee, fusdAmount)) revert TransferFailed();
    }

    /// Closes the mandate with the agent's signed report. The Mentari retirement `n` must belong to the agent,
    /// be no older than the mandate, and retire exactly the watt-hours that were paid for.
    function report(bytes32 key, uint256 n, bytes calldata signature) external {
        Mandate storage m = _known(key);
        if (m.closed) revert MandateClosed(key);
        if (msg.sender != m.terms.agent) revert NotAgent(msg.sender);
        if (m.usedWh == 0) revert NothingPaid(key);
        if (retirementUsedBy[n] != bytes32(0)) revert RetirementTaken(n, retirementUsedBy[n]);
        IMentari.Retirement memory r = mentari.retirement(n);
        if (r.holder != m.terms.agent) revert RetirementNotAgents(n, r.holder);
        if (r.wh != m.usedWh) revert RetirementWrongAmount(n, r.wh, m.usedWh);
        if (r.timestamp < m.registeredAt) revert RetirementTooOld(n, r.timestamp, m.registeredAt);
        Pqc.requireSignature(m.terms.agent, reportMessage(key, n), signature);

        retirementUsedBy[n] = key;
        // forge-lint: disable-next-line(unsafe-typecast) Mentari numbers retirements from 1; 2^64 is out of reach
        m.retirement = uint64(n);
        emit Reported(key, m.terms.agent, n, m.usedWh, m.paidFusd);
        _closeAndRefund(key, m);
    }

    /// The manager stops a mandate early. Nothing more can be paid or reported under it.
    function close(bytes32 key) external {
        Mandate storage m = _known(key);
        if (msg.sender != m.terms.manager) revert NotManager(msg.sender);
        if (m.closed) revert MandateClosed(key);
        _closeAndRefund(key, m);
    }

    /// After the deadline anyone may close an open mandate; its unpaid escrow goes back to the manager.
    function expire(bytes32 key) external {
        Mandate storage m = _known(key);
        if (m.closed) revert MandateClosed(key);
        if (block.timestamp <= m.terms.until) revert NotExpired(key, m.terms.until);
        _closeAndRefund(key, m);
    }

    /// fUSD the vault holds for this mandate now.
    function escrowOf(bytes32 key) public view returns (uint64) {
        Mandate storage m = _known(key);
        return m.closed ? 0 : m.terms.maxFusd - m.paidFusd;
    }

    // ---------------------------------------------------------------- messages

    function keyOf(address manager, uint64 id) public pure returns (bytes32) {
        return keccak256(abi.encode(manager, id));
    }

    /// The exact bytes the manager's ML-DSA-87 key signs: QoreX's `signArbitrary` prefix, then the terms as text.
    function mandateMessage(Terms calldata t) public view returns (bytes memory) {
        return _qorex(mandateText(t));
    }

    function mandateText(Terms calldata t) public view returns (string memory) {
        return string.concat(
            "Imbang mandate v1\n",
            "building: ",
            t.building,
            "\n",
            "offset up to: ",
            Text.dec(t.maxWh),
            " Wh\n",
            "pay at most: ",
            Text.amount(t.maxFusd, FUSD_DECIMALS),
            " fUSD\n",
            "to producer: ",
            Text.addr(t.payee),
            "\n",
            "agent: ",
            Text.addr(t.agent),
            "\n",
            "until: ",
            Text.dec(t.until),
            " (unix time)\n",
            "mandate id: ",
            Text.dec(t.id),
            "\n",
            _where()
        );
    }

    /// The exact bytes the agent's ML-DSA-87 key signs to close a mandate.
    function reportMessage(bytes32 key, uint256 n) public view returns (bytes memory) {
        return _qorex(reportText(key, n));
    }

    function reportText(bytes32 key, uint256 n) public view returns (string memory) {
        Mandate storage m = _known(key);
        return string.concat(
            "Imbang report v1\n",
            "mandate: ",
            Text.hex32(key),
            "\n",
            "offset: ",
            Text.dec(m.usedWh),
            " Wh, Mentari retirement ",
            Text.dec(n),
            "\n",
            "paid: ",
            Text.amount(m.paidFusd, FUSD_DECIMALS),
            " fUSD to ",
            Text.addr(m.terms.payee),
            "\n",
            _where()
        );
    }

    // ---------------------------------------------------------------- views

    function mandate(bytes32 key) external view returns (Mandate memory) {
        return _known(key);
    }

    function mandatesCount() external view returns (uint256) {
        return _keys.length;
    }

    function mandateKey(uint256 i) external view returns (bytes32) {
        return _keys[i];
    }

    // ---------------------------------------------------------------- internal

    function _where() internal view returns (string memory) {
        return string.concat("vault: ", Text.addr(address(this)), " on EVM chain ", Text.dec(block.chainid));
    }

    function _qorex(string memory text) internal view returns (bytes memory) {
        return bytes(string.concat("qorechain-msg-v1|", chainName, "|", text));
    }

    function _closeAndRefund(bytes32 key, Mandate storage m) internal {
        uint64 left = m.terms.maxFusd - m.paidFusd;
        m.closed = true;
        emit Closed(key);
        if (left > 0) {
            emit Refunded(key, m.terms.manager, left);
            if (!fusd.transfer(m.terms.manager, left)) revert TransferFailed();
        }
    }

    function _known(bytes32 key) internal view returns (Mandate storage m) {
        m = _mandates[key];
        if (m.terms.manager == address(0)) revert UnknownMandate(key);
    }

    function _open(bytes32 key) internal view returns (Mandate storage m) {
        m = _known(key);
        if (m.closed) revert MandateClosed(key);
        if (block.timestamp > m.terms.until) revert MandateExpired(key, m.terms.until);
    }
}
