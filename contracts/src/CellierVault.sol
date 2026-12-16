// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Policy, AllowedCall, TokenCap, AddressLimit, policyHash} from "./Policy.sol";

interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @title CellierVault
/// @notice Holds funds for a server. A hot key on that server may spend them, but only
///         through calls the policy allows and only up to the day's remaining budget.
///         The policy itself can be changed only with a signature from the Dabao, sent
///         by the owner's EOA.
///
/// @dev Three roles, deliberately unequal:
///      - `owner`  — an EOA. Changes nothing on its own except `freeze` and `withdraw`.
///      - `dabao`  — a signing key, never a sender. Authorises policy, rotation, unfreeze.
///      - `hotKey` — the server. Can only call `execute`, and only inside the policy.
///
///      The hot key is the key most likely to be stolen, so everything it can reach is
///      bounded on chain: the (target, selector) pairs, the per-call native ceiling, the
///      daily caps, and who an ERC20 may be sent to. A stolen hot key cannot change any
///      of that, cannot withdraw, and cannot call back into the vault.
contract CellierVault {
    // --- roles -------------------------------------------------------------------

    address public immutable owner;
    /// @notice Seconds the owner must wait between proposing a new Dabao and confirming it.
    uint256 public immutable replaceDelay;

    address public dabao;
    address public hotKey;

    // --- state -------------------------------------------------------------------

    bool public frozen;

    /// @notice Consumed by every Dabao-authorised action, in order, so a signature is
    ///         good exactly once.
    uint256 public nonce;

    /// @notice Hash of the policy now in force. Zero until the first `setPolicy`.
    bytes32 public currentPolicyHash;

    /// @dev Incremented on every policy change. Every rule lookup is keyed by it, so a
    ///      new policy supersedes the old one without having to clear its arrays — which
    ///      for a large allowlist could cost more gas than a block allows.
    uint256 public epoch;

    mapping(uint256 epoch => mapping(bytes32 callKey => bool)) public allowedCall;
    mapping(uint256 epoch => mapping(address recipient => bool)) public allowedRecipient;
    mapping(uint256 epoch => mapping(address token => uint256)) public dailyCap;
    mapping(uint256 epoch => mapping(address token => bool)) public dailyCapSet;
    mapping(uint256 epoch => mapping(address token => mapping(address who => uint256)))
        public addressCap;
    mapping(uint256 epoch => mapping(address token => mapping(address who => bool)))
        public addressCapSet;
    mapping(uint256 epoch => uint256) public maxNativePerCall;
    mapping(uint256 epoch => address) public postageStamp;
    mapping(uint256 epoch => address) public postageToken;

    /// @dev Spending is *not* keyed by epoch. A policy change must not hand the hot key
    ///      a fresh day's budget, or changing the policy twice would be a way to spend
    ///      without limit.
    mapping(address token => mapping(uint256 day => uint256)) public spentToday;
    mapping(address token => mapping(address who => mapping(uint256 day => uint256)))
        public spentTodayTo;

    /// @notice A Dabao replacement in flight: the proposed key and the time it may be
    ///         confirmed.
    address public pendingDabao;
    uint256 public pendingDabaoAt;

    // --- EIP-712 -----------------------------------------------------------------

    bytes32 private constant _DOMAIN_TYPEHASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 private constant _NAME_HASH = keccak256("Cellier");
    bytes32 private constant _VERSION_HASH = keccak256("1");

    /// @dev One press has to authorise every chain at once, so the policy message cannot
    ///      live in a domain that names a chain or a contract: a signature made under
    ///      this chain's domain would be meaningless on the next one. The root message
    ///      therefore uses a deliberately chain-agnostic domain — name and version only,
    ///      which EIP-712 allows — and the chain, the vault and the nonce move into the
    ///      leaf instead, where each vault checks its own.
    bytes32 private constant _ROOT_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version)");
    bytes32 private constant _SET_POLICY_ROOT_TYPEHASH =
        keccak256("SetPolicyRoot(bytes32 root,uint256 deadline)");
    bytes32 private constant _SET_HOT_KEY_TYPEHASH = keccak256(
        "SetHotKey(uint256 chainId,address vault,address hotKey,uint256 nonce,uint256 deadline)"
    );
    bytes32 private constant _UNFREEZE_TYPEHASH = keccak256(
        "Unfreeze(uint256 chainId,address vault,uint256 nonce,uint256 deadline)"
    );
    bytes32 private constant _CONFIRM_DABAO_TYPEHASH = keccak256(
        "ConfirmDabao(uint256 chainId,address vault,address dabao,uint256 nonce,uint256 deadline)"
    );

    // --- selectors -----------------------------------------------------------------

    bytes4 private constant _TRANSFER = bytes4(keccak256("transfer(address,uint256)"));
    bytes4 private constant _APPROVE = bytes4(keccak256("approve(address,uint256)"));
    bytes4 private constant _TRANSFER_FROM =
        bytes4(keccak256("transferFrom(address,address,uint256)"));
    bytes4 private constant _INCREASE_ALLOWANCE =
        bytes4(keccak256("increaseAllowance(address,uint256)"));
    bytes4 private constant _PERMIT = bytes4(
        keccak256("permit(address,address,uint256,uint256,uint8,bytes32,bytes32)")
    );
    bytes4 private constant _TOP_UP = bytes4(keccak256("topUp(bytes32,uint256)"));

    // --- events ---------------------------------------------------------------------

    event PolicySet(uint256 indexed epoch, bytes32 indexed policyHash, uint64 version);
    event HotKeySet(address indexed previous, address indexed current);
    event Frozen();
    event Unfrozen();
    event DabaoProposed(address indexed dabao, uint256 executableAt);
    event DabaoReplaced(address indexed previous, address indexed current);
    event DabaoProposalCancelled(address indexed dabao);
    event Executed(address indexed target, bytes4 indexed selector, uint256 value);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);

    // --- errors -----------------------------------------------------------------------

    error NotOwner();
    error NotHotKey();
    error IsFrozen();
    error NotFrozen();
    error BadSignature();
    error BadNonce(uint256 expected);
    error Expired();
    error ZeroAddress();
    error CallNotAllowed(address target, bytes4 selector);
    error RecipientNotAllowed(address recipient);
    error SelectorNotSupported(bytes4 selector);
    error NativeValueTooLarge(uint256 value, uint256 limit);
    error NoCapForToken(address token);
    error DailyCapExceeded(address token, uint256 wouldBe, uint256 cap);
    error AddressCapExceeded(address token, address who, uint256 wouldBe, uint256 cap);
    error ReentrantCall();
    error MalformedCalldata();
    error BatchNotOurs(bytes32 batchId);
    error NotInRoot(bytes32 leaf);
    error NoPendingDabao();
    error TimelockPending(uint256 executableAt);
    error CallReverted(bytes returndata);
    error TransferFailed();

    // --- modifiers ---------------------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    uint256 private _entered;

    modifier nonReentrant() {
        if (_entered == 1) revert ReentrantCall();
        _entered = 1;
        _;
        _entered = 0;
    }

    constructor(address owner_, address dabao_, address hotKey_, uint256 replaceDelay_) {
        if (owner_ == address(0) || dabao_ == address(0)) revert ZeroAddress();
        owner = owner_;
        dabao = dabao_;
        hotKey = hotKey_;
        replaceDelay = replaceDelay_;
    }

    receive() external payable {}

    // --- the hot key's one entry point --------------------------------------------------

    /// @notice Make a call the policy allows, inside the day's budget.
    /// @dev Everything is checked before the call, and the budget is charged before it
    ///      too, so a target that calls back in finds the spend already counted.
    function execute(address target, uint256 value, bytes calldata data)
        external
        nonReentrant
        returns (bytes memory)
    {
        if (msg.sender != hotKey) revert NotHotKey();
        if (frozen) revert IsFrozen();
        if (data.length != 0 && data.length < 4) revert MalformedCalldata();

        // Calling back into the vault would let the hot key reach `withdraw` and the
        // role setters through whatever the policy happened to allow.
        if (target == address(this)) revert CallNotAllowed(target, bytes4(0));

        bytes4 selector = data.length == 0 ? bytes4(0) : bytes4(data[0:4]);
        uint256 e = epoch;
        if (!allowedCall[e][_callKey(target, selector)]) revert CallNotAllowed(target, selector);

        if (value != 0) {
            uint256 limit = maxNativePerCall[e];
            if (value > limit) revert NativeValueTooLarge(value, limit);
            _charge(e, address(0), target, value);
        }

        // An ERC20 move is only as bounded as the recipient check on it, so the
        // selectors that move tokens to an address this contract cannot see are refused
        // outright rather than passed through as "some allowed call".
        if (
            selector == _TRANSFER_FROM || selector == _INCREASE_ALLOWANCE
                || selector == _PERMIT
        ) {
            revert SelectorNotSupported(selector);
        }

        if (selector == _TRANSFER || selector == _APPROVE) {
            if (data.length != 68) revert MalformedCalldata();
            (address to, uint256 amount) = abi.decode(data[4:], (address, uint256));
            if (!allowedRecipient[e][to]) revert RecipientNotAllowed(to);
            // An approval is spending authority, so it is charged like a transfer.
            _charge(e, target, to, amount);
        }

        if (selector == _TOP_UP && target == postageStamp[e] && target != address(0)) {
            if (data.length != 68) revert MalformedCalldata();
            (bytes32 batchId, uint256 amount) = abi.decode(data[4:], (bytes32, uint256));
            if (!_ownsBatch(target, batchId)) revert BatchNotOurs(batchId);
            _charge(e, postageToken[e], target, amount);
        }

        emit Executed(target, selector, value);

        (bool ok, bytes memory ret) = target.call{value: value}(data);
        if (!ok) revert CallReverted(ret);
        return ret;
    }

    // --- policy -------------------------------------------------------------------------

    /// @notice Put a new rule set in force, from a signature that covers several chains.
    ///
    /// @dev The Dabao signs one root. Each chain's `(chainId, vault, policyHash, nonce)`
    ///      is a leaf under it, and each vault accepts only its own leaf — so the same
    ///      signature deploys three policies and still cannot move one chain's rules onto
    ///      another, because a leaf naming a different chain or vault is not this leaf.
    ///
    ///      A single-chain policy is the degenerate case: a one-leaf tree, `root == leaf`
    ///      and an empty proof. There is only one code path.
    ///
    /// @param root The signed root. `proof` must carry this leaf up to it.
    function setPolicy(
        Policy calldata p,
        uint256 nonce_,
        uint256 deadline,
        bytes32 root,
        bytes32[] calldata proof,
        bytes calldata sig
    ) external onlyOwner {
        bytes32 h = policyHash(_copy(p));
        _useNonce(nonce_, deadline);

        bytes32 leaf = policyLeaf(block.chainid, address(this), h, nonce_);
        if (_rootOf(leaf, proof) != root) revert NotInRoot(leaf);

        _requireDabao(
            keccak256(abi.encode(_SET_POLICY_ROOT_TYPEHASH, root, deadline)),
            sig,
            dabao,
            _rootDomainSeparator()
        );

        currentPolicyHash = h;
        _install(++epoch, p);
        emit PolicySet(epoch, h, p.version);
    }

    /// @dev Split out of `setPolicy` because the root, the proof and the signature
    ///      together put that function over the stack limit. Nothing here decides
    ///      anything; by this point the policy is already authorised.
    function _install(uint256 e, Policy calldata p) private {
        maxNativePerCall[e] = p.maxNativePerCall;
        postageStamp[e] = p.postageStamp;
        postageToken[e] = p.postageToken;

        for (uint256 i; i < p.calls.length; ++i) {
            allowedCall[e][_callKey(p.calls[i].target, p.calls[i].selector)] = true;
        }
        for (uint256 i; i < p.recipients.length; ++i) {
            allowedRecipient[e][p.recipients[i]] = true;
        }
        for (uint256 i; i < p.caps.length; ++i) {
            dailyCap[e][p.caps[i].token] = p.caps[i].perDay;
            dailyCapSet[e][p.caps[i].token] = true;
        }
        for (uint256 i; i < p.limits.length; ++i) {
            addressCap[e][p.limits[i].token][p.limits[i].who] = p.limits[i].perDay;
            addressCapSet[e][p.limits[i].token][p.limits[i].who] = true;
        }
    }

    // --- roles ----------------------------------------------------------------------------

    /// @notice Rotate the server's key. Dabao signs, owner sends.
    function setHotKey(address newHotKey, uint256 nonce_, uint256 deadline, bytes calldata sig)
        external
        onlyOwner
    {
        _useNonce(nonce_, deadline);
        _requireDabao(
            keccak256(
                abi.encode(
                    _SET_HOT_KEY_TYPEHASH,
                    block.chainid,
                    address(this),
                    newHotKey,
                    nonce_,
                    deadline
                )
            ),
            sig,
            dabao,
            domainSeparator()
        );
        emit HotKeySet(hotKey, newHotKey);
        hotKey = newHotKey;
    }

    /// @notice Stop the hot key immediately. The owner alone, no signature, no delay —
    ///         the one action that should never be waiting on a device being found.
    function freeze() external onlyOwner {
        frozen = true;
        emit Frozen();
    }

    /// @notice Start again. Needs the Dabao, because resuming is not an emergency.
    function unfreeze(uint256 nonce_, uint256 deadline, bytes calldata sig) external onlyOwner {
        if (!frozen) revert NotFrozen();
        _useNonce(nonce_, deadline);
        _requireDabao(
            keccak256(
                abi.encode(_UNFREEZE_TYPEHASH, block.chainid, address(this), nonce_, deadline)
            ),
            sig,
            dabao,
            domainSeparator()
        );
        frozen = false;
        emit Unfrozen();
    }

    // --- losing the Dabao ----------------------------------------------------------------

    /// @notice Propose a replacement signing device. Confirmable after `replaceDelay`.
    /// @dev The delay is the whole protection: if the owner key is the one that was
    ///      stolen, this window is when the real owner notices and freezes.
    function proposeDabao(address newDabao) external onlyOwner {
        if (newDabao == address(0)) revert ZeroAddress();
        pendingDabao = newDabao;
        pendingDabaoAt = block.timestamp + replaceDelay;
        emit DabaoProposed(newDabao, pendingDabaoAt);
    }

    function cancelDabao() external onlyOwner {
        address was = pendingDabao;
        if (was == address(0)) revert NoPendingDabao();
        pendingDabao = address(0);
        pendingDabaoAt = 0;
        emit DabaoProposalCancelled(was);
    }

    /// @notice Finish the replacement. The signature must come from the *new* device,
    ///         which is what proves it exists and holds the key it claims.
    function confirmDabao(uint256 nonce_, uint256 deadline, bytes calldata sig)
        external
        onlyOwner
    {
        address next = pendingDabao;
        if (next == address(0)) revert NoPendingDabao();
        if (block.timestamp < pendingDabaoAt) revert TimelockPending(pendingDabaoAt);

        _useNonce(nonce_, deadline);
        _requireDabao(
            keccak256(
                abi.encode(
                    _CONFIRM_DABAO_TYPEHASH, block.chainid, address(this), next, nonce_, deadline
                )
            ),
            sig,
            next,
            domainSeparator()
        );

        emit DabaoReplaced(dabao, next);
        dabao = next;
        pendingDabao = address(0);
        pendingDabaoAt = 0;
    }

    // --- the owner's way out -----------------------------------------------------------

    /// @notice Move funds out, to an allowlisted address only.
    /// @dev No free `to`: an attacker holding the owner key would otherwise need nothing
    ///      else. Changing the allowlist needs the Dabao.
    function withdraw(address token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (!allowedRecipient[epoch][to]) revert RecipientNotAllowed(to);
        emit Withdrawn(token, to, amount);
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            _safeTransfer(token, to, amount);
        }
    }

    // --- views ----------------------------------------------------------------------------

    function today() public view returns (uint256) {
        return block.timestamp / 1 days;
    }

    /// @notice What the hot key may still spend of `token` today, and to `who` today.
    function remaining(address token, address who)
        external
        view
        returns (uint256 tokenLeft, uint256 addressLeft, bool capped)
    {
        uint256 e = epoch;
        uint256 d = today();
        capped = dailyCapSet[e][token];
        if (capped) {
            uint256 cap = dailyCap[e][token];
            uint256 used = spentToday[token][d];
            tokenLeft = used >= cap ? 0 : cap - used;
        }
        if (addressCapSet[e][token][who]) {
            uint256 cap = addressCap[e][token][who];
            uint256 used = spentTodayTo[token][who][d];
            addressLeft = used >= cap ? 0 : cap - used;
        } else {
            addressLeft = type(uint256).max;
        }
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(_DOMAIN_TYPEHASH, _NAME_HASH, _VERSION_HASH, block.chainid, address(this))
        );
    }

    /// @notice This vault's leaf for a given policy and nonce. The UI builds the tree out
    ///         of one of these per chain.
    function policyLeaf(uint256 chainId, address vault, bytes32 h, uint256 nonce_)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(chainId, vault, h, nonce_));
    }

    /// @notice The digest the Dabao is asked to sign: one root for every chain.
    function setPolicyDigest(bytes32 root, uint256 deadline) external pure returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                "\x19\x01",
                _rootDomainSeparator(),
                keccak256(abi.encode(_SET_POLICY_ROOT_TYPEHASH, root, deadline))
            )
        );
    }

    /// @dev Name and version only: the same bytes on every chain, which is the point.
    function _rootDomainSeparator() private pure returns (bytes32) {
        return keccak256(abi.encode(_ROOT_DOMAIN_TYPEHASH, _NAME_HASH, _VERSION_HASH));
    }

    /// @dev Sorted-pair Merkle, so a proof carries no left/right flags and a leaf cannot
    ///      be reinterpreted at another position in the tree.
    function _rootOf(bytes32 leaf, bytes32[] calldata proof) private pure returns (bytes32) {
        bytes32 node = leaf;
        for (uint256 i; i < proof.length; ++i) {
            bytes32 sibling = proof[i];
            node = node < sibling
                ? keccak256(abi.encodePacked(node, sibling))
                : keccak256(abi.encodePacked(sibling, node));
        }
        return node;
    }

    // --- internals ---------------------------------------------------------------------

    function _callKey(address target, bytes4 selector) private pure returns (bytes32) {
        return keccak256(abi.encodePacked(target, selector));
    }

    function _charge(uint256 e, address token, address who, uint256 amount) private {
        if (!dailyCapSet[e][token]) revert NoCapForToken(token);
        uint256 d = today();

        uint256 wouldBe = spentToday[token][d] + amount;
        uint256 cap = dailyCap[e][token];
        if (wouldBe > cap) revert DailyCapExceeded(token, wouldBe, cap);
        spentToday[token][d] = wouldBe;

        if (addressCapSet[e][token][who]) {
            uint256 toBe = spentTodayTo[token][who][d] + amount;
            uint256 acap = addressCap[e][token][who];
            if (toBe > acap) revert AddressCapExceeded(token, who, toBe, acap);
            spentTodayTo[token][who][d] = toBe;
        } else {
            spentTodayTo[token][who][d] += amount;
        }
    }

    /// @dev PostageStamp returns a batch struct whose first field is the owner. Only
    ///      that first word is decoded, so a node running a slightly different struct
    ///      layout behind it still answers the one question being asked.
    function _ownsBatch(address stamp, bytes32 batchId) private view returns (bool) {
        (bool ok, bytes memory ret) =
            stamp.staticcall(abi.encodeWithSignature("batches(bytes32)", batchId));
        if (!ok || ret.length < 32) return false;
        address batchOwner = abi.decode(ret, (address));
        return batchOwner == address(this) || batchOwner == hotKey;
    }

    function _useNonce(uint256 nonce_, uint256 deadline) private {
        if (block.timestamp > deadline) revert Expired();
        uint256 expected = nonce;
        if (nonce_ != expected) revert BadNonce(expected);
        nonce = expected + 1;
    }

    function _digest(bytes32 structHash, bytes32 domain) private pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _requireDabao(
        bytes32 structHash,
        bytes calldata sig,
        address expected,
        bytes32 domain
    ) private pure {
        if (sig.length != 65) revert BadSignature();
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        // Reject the high-s half: the same approval with two valid encodings is a
        // signature that can be replayed past a check that remembers the first one.
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            revert BadSignature();
        }
        address rec = ecrecover(_digest(structHash, domain), v, r, s);
        if (rec == address(0) || rec != expected) revert BadSignature();
    }

    /// @dev Some tokens return nothing, some return false, some revert.
    function _safeTransfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory ret) =
            token.call(abi.encodeCall(IERC20Minimal.transfer, (to, amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    /// @dev `policyHash` takes memory; calldata structs with nested arrays cannot be
    ///      cast to memory implicitly, so this copies the one field layout that matters.
    function _copy(Policy calldata p) private pure returns (Policy memory m) {
        m.version = p.version;
        m.maxNativePerCall = p.maxNativePerCall;
        m.postageStamp = p.postageStamp;
        m.postageToken = p.postageToken;
        m.calls = p.calls;
        m.recipients = p.recipients;
        m.caps = p.caps;
        m.limits = p.limits;
    }
}
