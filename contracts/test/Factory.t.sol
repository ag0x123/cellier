// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./Base.t.sol";
import {CellierFactory} from "../src/CellierFactory.sol";
import {CellierVault} from "../src/CellierVault.sol";

contract FactoryTest is Base {
    function test_thePredictedAddressIsWhereTheVaultLands() public {
        address predicted = factory.vaultFor(owner, dabao, hotKey, REPLACE_DELAY, bytes32("x"));
        vm.prank(owner);
        CellierVault v = factory.deploy(owner, dabao, hotKey, REPLACE_DELAY, bytes32("x"));
        assertEq(address(v), predicted);
    }

    function test_theAddressDoesNotDependOnTheChain() public {
        // This is the property the setup code relies on: one vault address for both
        // chains. It holds as long as the factory itself is at the same address.
        address onGnosis = factory.vaultFor(owner, dabao, hotKey, REPLACE_DELAY, bytes32("x"));
        vm.chainId(84532);
        address onBase = factory.vaultFor(owner, dabao, hotKey, REPLACE_DELAY, bytes32("x"));
        assertEq(onGnosis, onBase);
    }

    function test_adifferentSaltIsAdifferentVault() public {
        assertTrue(
            factory.vaultFor(owner, dabao, hotKey, REPLACE_DELAY, bytes32("a"))
                != factory.vaultFor(owner, dabao, hotKey, REPLACE_DELAY, bytes32("b"))
        );
    }

    function test_theHotKeyIsPartOfTheAddressBecauseItIsInTheInitCode() public {
        // Worth a test because it is the easiest way to end up with two different
        // addresses while believing the arguments matched.
        assertTrue(
            factory.vaultFor(owner, dabao, hotKey, REPLACE_DELAY, bytes32("a"))
                != factory.vaultFor(owner, dabao, stranger, REPLACE_DELAY, bytes32("a"))
        );
        assertTrue(
            factory.vaultFor(owner, dabao, hotKey, REPLACE_DELAY, bytes32("a"))
                != factory.vaultFor(owner, dabao, hotKey, 2 days, bytes32("a"))
        );
    }

    function test_deployingTheSameVaultTwiceIsRefusedClearly() public {
        vm.prank(owner);
        CellierVault v = factory.deploy(owner, dabao, hotKey, REPLACE_DELAY, bytes32("x"));
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(CellierFactory.AlreadyDeployed.selector, address(v)));
        factory.deploy(owner, dabao, hotKey, REPLACE_DELAY, bytes32("x"));
    }

    function test_theSenderDoesNotBecomeAnyoneInTheVault() public {
        // Deployment is not an authorisation: the roles are the arguments. A stranger
        // paying the gas changes nothing.
        vm.prank(stranger);
        CellierVault v = factory.deploy(owner, dabao, hotKey, REPLACE_DELAY, bytes32("y"));
        assertEq(v.owner(), owner);
        assertEq(v.dabao(), dabao);
        assertEq(v.hotKey(), hotKey);
    }

    function test_aVaultWithoutAnOwnerOrADabaoCannotExist() public {
        vm.expectRevert(CellierVault.ZeroAddress.selector);
        factory.deploy(address(0), dabao, hotKey, REPLACE_DELAY, bytes32("z"));
        vm.expectRevert(CellierVault.ZeroAddress.selector);
        factory.deploy(owner, address(0), hotKey, REPLACE_DELAY, bytes32("z"));
    }

    function test_theVaultTakesNativeFundsOnPlainTransfer() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(vault).call{value: 1 ether}("");
        assertTrue(ok);
    }
}
