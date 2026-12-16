// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Policy, AllowedCall, TokenCap, AddressLimit, policyHash} from "../src/Policy.sol";

/// @dev The one value both halves of the system have to agree on. The UI computes a
///      policy hash in TypeScript, the Dabao signs that hash, and the vault recomputes
///      it from the struct it is handed — so if the two encodings ever differ, every
///      signature is rejected with no clue as to why. This fixture is asserted here and
///      in `shared/test/policy.test.ts` against the same constant.
contract PolicyHashTest is Test {
    /// @dev The same fixture on the other side of the wire: `shared/test/merkle.test.ts`
    ///      asserts these exact values. The leaf and the root are what one Dabao press
    ///      covers, so a disagreement here means a signature that no vault will accept.
    function test_theMerkleFixtureMatchesTypescript() public pure {
        bytes32 h = bytes32(0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd);
        bytes32 leaf0 = keccak256(abi.encode(uint256(11155111), address(0xa1), h, uint256(0)));
        bytes32 leaf1 = keccak256(abi.encode(uint256(84532), address(0xa2), h, uint256(0)));
        bytes32 leaf2 = keccak256(abi.encode(uint256(421614), address(0xa3), h, uint256(0)));

        assertEq(leaf0, 0x9dabc6dc6131e506223b408439f2214d439b699a478e6bdb8cb28d4b7e5e7676);
        assertEq(leaf1, 0xfeb1d053cad44e4259d6ba2d317e7e1e6ae0508366cb64eeaa43337dbea04ab6);
        assertEq(leaf2, 0x5f3f091d8328a0a88696721992ebf661978b81e826f295e68f03b61d1938dbe0);

        bytes32 root = _pair(_pair(leaf0, leaf1), leaf2);
        assertEq(root, 0x551dea49bf8f0ffcf6de36fb25aad01babe6d1c83830711b59c4d230e8505cf9);
    }

    function _pair(bytes32 a, bytes32 b) private pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    bytes32 constant EXPECTED =
        0x798911d5624ec9d4937c3838e41435a794b3fb21ef6ac1ca85435c034c72cf3d;

    function test_theFixtureHashesTheSameHereAsInTypescript() public pure {
        Policy memory p;
        p.version = 1;
        p.maxNativePerCall = 1e18;
        p.postageStamp = address(0xaa);
        p.postageToken = address(0xbb);

        p.calls = new AllowedCall[](2);
        p.calls[0] = AllowedCall(address(0xcc), bytes4(0));
        p.calls[1] = AllowedCall(address(0xbb), bytes4(keccak256("transfer(address,uint256)")));

        p.recipients = new address[](1);
        p.recipients[0] = address(0xcc);

        p.caps = new TokenCap[](2);
        p.caps[0] = TokenCap(address(0), 2e18);
        p.caps[1] = TokenCap(address(0xbb), 1000e18);

        p.limits = new AddressLimit[](1);
        p.limits[0] = AddressLimit(address(0xbb), address(0xcc), 5e18);

        assertEq(policyHash(p), EXPECTED);
    }
}
