// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CellierFactory} from "../src/CellierFactory.sol";
import {CellierVault} from "../src/CellierVault.sol";
import {
    Policy, AllowedCall, TokenCap, AddressLimit, policyHash
} from "../src/Policy.sol";
import {MockERC20, MockPostageStamp} from "./Mocks.sol";

/// @dev Shared set-up: one vault, one token, one postage contract, and helpers that
///      sign the four Dabao-authorised messages the way the device would.
abstract contract Base is Test {
    uint256 internal constant DABAO_PK = 0xDAB40;
    uint256 internal constant OTHER_PK = 0xBAD;
    uint256 internal constant NEW_DABAO_PK = 0xDAB41;
    uint256 internal constant REPLACE_DELAY = 1 days;

    address internal dabao = vm.addr(DABAO_PK);
    address internal newDabao = vm.addr(NEW_DABAO_PK);
    address internal owner = makeAddr("owner");
    address internal hotKey = makeAddr("hotKey");
    address internal payout = makeAddr("payout");
    address internal stranger = makeAddr("stranger");

    CellierFactory internal factory;
    CellierVault internal vault;
    MockERC20 internal token;
    MockPostageStamp internal postage;

    bytes32 internal constant ROOT_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version)");
    bytes32 internal constant SET_POLICY_ROOT_TYPEHASH =
        keccak256("SetPolicyRoot(bytes32 root,uint256 deadline)");
    bytes32 internal constant SET_HOT_KEY_TYPEHASH = keccak256(
        "SetHotKey(uint256 chainId,address vault,address hotKey,uint256 nonce,uint256 deadline)"
    );
    bytes32 internal constant UNFREEZE_TYPEHASH = keccak256(
        "Unfreeze(uint256 chainId,address vault,uint256 nonce,uint256 deadline)"
    );
    bytes32 internal constant CONFIRM_DABAO_TYPEHASH = keccak256(
        "ConfirmDabao(uint256 chainId,address vault,address dabao,uint256 nonce,uint256 deadline)"
    );

    function setUp() public virtual {
        // Day 0 is a degenerate case for a timestamp-derived day index; start somewhere
        // ordinary instead.
        vm.warp(1_765_000_000);

        factory = new CellierFactory();
        token = new MockERC20();
        postage = new MockPostageStamp();

        vm.prank(owner);
        vault = factory.deploy(owner, dabao, hotKey, REPLACE_DELAY, bytes32("v1"));

        vm.deal(address(vault), 100 ether);
        token.mint(address(vault), 1_000_000e18);
    }

    // --- policy building ---------------------------------------------------------

    /// @dev The policy most tests start from: the hot key may send native funds to
    ///      `payout` and move the token to `payout`, each capped per day.
    function basePolicy() internal view returns (Policy memory p) {
        p.version = 1;
        p.maxNativePerCall = 1 ether;
        p.postageStamp = address(postage);
        p.postageToken = address(token);

        p.calls = new AllowedCall[](3);
        p.calls[0] = AllowedCall(payout, bytes4(0)); // a plain native transfer
        p.calls[1] = AllowedCall(address(token), bytes4(keccak256("transfer(address,uint256)")));
        p.calls[2] = AllowedCall(address(postage), bytes4(keccak256("topUp(bytes32,uint256)")));

        p.recipients = new address[](1);
        p.recipients[0] = payout;

        p.caps = new TokenCap[](2);
        p.caps[0] = TokenCap(address(0), 2 ether);
        p.caps[1] = TokenCap(address(token), 1000e18);

        p.limits = new AddressLimit[](0);
    }

    function setPolicy(Policy memory p) internal {
        setPolicyOn(vault, p);
    }

    function setPolicyOn(CellierVault v, Policy memory p) internal {
        uint256 n = v.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(v, policyHash(p), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);
        vm.prank(owner);
        v.setPolicy(p, n, deadline, root, noProof(), sig);
    }

    /// @dev A one-chain policy is a one-leaf tree: the root is the leaf and there is
    ///      nothing to prove.
    function noProof() internal pure returns (bytes32[] memory) {
        return new bytes32[](0);
    }

    function leafFor(CellierVault v, bytes32 h, uint256 n) internal view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(v), h, n));
    }

    /// @dev Sorted-pair parent, matching the vault's own `_rootOf`.
    function parent(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    // --- signing -------------------------------------------------------------------

    /// @dev Built here rather than read from the vault: `vm.prank` applies to the next
    ///      call, and an external read while composing a signature would eat it.
    function domainSeparator() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256("Cellier"),
                keccak256("1"),
                block.chainid,
                address(vault)
            )
        );
    }

    /// @dev The chain-agnostic domain the policy root is signed under: name and version
    ///      only, so one signature is good on every chain.
    function rootDomainSeparator() internal pure returns (bytes32) {
        return keccak256(
            abi.encode(ROOT_DOMAIN_TYPEHASH, keccak256("Cellier"), keccak256("1"))
        );
    }

    function digest(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    function sign(uint256 pk, bytes32 structHash) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest(structHash));
        return abi.encodePacked(r, s, v);
    }

    function signPolicyRoot(uint256 pk, bytes32 root, uint256 deadline)
        internal
        pure
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(abi.encode(SET_POLICY_ROOT_TYPEHASH, root, deadline));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", rootDomainSeparator(), structHash)));
        return abi.encodePacked(r, s, v);
    }

    function signSetHotKey(address newHotKey, uint256 n, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        return sign(
            DABAO_PK,
            keccak256(
                abi.encode(
                    SET_HOT_KEY_TYPEHASH, block.chainid, address(vault), newHotKey, n, deadline
                )
            )
        );
    }

    function signUnfreeze(uint256 n, uint256 deadline) internal view returns (bytes memory) {
        return sign(
            DABAO_PK,
            keccak256(abi.encode(UNFREEZE_TYPEHASH, block.chainid, address(vault), n, deadline))
        );
    }

    function signConfirmDabao(uint256 pk, address next, uint256 n, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        return sign(
            pk,
            keccak256(
                abi.encode(
                    CONFIRM_DABAO_TYPEHASH, block.chainid, address(vault), next, n, deadline
                )
            )
        );
    }

    // --- shorthands ------------------------------------------------------------------

    function asHotKey(address target, uint256 value, bytes memory data)
        internal
        returns (bytes memory)
    {
        vm.prank(hotKey);
        return vault.execute(target, value, data);
    }

    function transferCall(address to, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeWithSignature("transfer(address,uint256)", to, amount);
    }
}
