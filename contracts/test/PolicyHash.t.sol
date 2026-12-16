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
