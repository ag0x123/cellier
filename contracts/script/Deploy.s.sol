// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {CellierFactory} from "../src/CellierFactory.sol";
import {CellierVault} from "../src/CellierVault.sol";

/// @notice Deploys the factory, then the owner's vault.
///
/// @dev The factory itself is created with a salt, so forge routes it through the
///      canonical CREATE2 deployer at 0x4e59b44847b379578588920cA78FbF26c0B4956C. That
///      is what makes the factory land at the same address on both chains regardless of
///      the deployer's nonce — but it means that deployer contract must exist on the
///      chain. It does on Gnosis Chiado and Base Sepolia; check before adding a third.
///
///      The script prints the factory and the predicted vault so the two runs can be
///      compared before the second one is paid for. Nothing here is deployed by the
///      build: there is no funded key in this repo.
contract Deploy is Script {
    function run() external {
        uint256 pk = vm.envUint("OWNER_PRIVATE_KEY");
        address owner = vm.addr(pk);
        address dabao = vm.envAddress("DABAO_ADDRESS");
        address hotKey = vm.envAddress("HOT_KEY_ADDRESS");
        uint256 replaceDelay = vm.envOr("REPLACE_DELAY", uint256(1 days));
        bytes32 salt = vm.envOr("VAULT_SALT", bytes32("cellier-v1"));

        vm.startBroadcast(pk);

        CellierFactory factory = new CellierFactory{salt: bytes32(0)}();
        address predicted = factory.vaultFor(owner, dabao, hotKey, replaceDelay, salt);
        CellierVault vault = factory.deploy(owner, dabao, hotKey, replaceDelay, salt);

        vm.stopBroadcast();

        require(address(vault) == predicted, "address mismatch");

        console.log("chain      ", block.chainid);
        console.log("deployer   ", owner);
        console.log("factory    ", address(factory));
        console.log("vault      ", address(vault));
        console.log("dabao      ", dabao);
        console.log("hot key    ", hotKey);
        console.log("delay (s)  ", replaceDelay);
        console.log("");
        console.log("No policy is set yet: the vault refuses every call until one is.");
        console.log("Sign one in the local UI and send it with the owner key.");
    }
}

/// @notice Prints where a vault would land, without sending anything.
contract Predict is Script {
    function run() external view {
        CellierFactory factory = CellierFactory(vm.envAddress("FACTORY_ADDRESS"));
        console.log(
            "vault",
            factory.vaultFor(
                vm.envAddress("OWNER_ADDRESS"),
                vm.envAddress("DABAO_ADDRESS"),
                vm.envAddress("HOT_KEY_ADDRESS"),
                vm.envOr("REPLACE_DELAY", uint256(1 days)),
                vm.envOr("VAULT_SALT", bytes32("cellier-v1"))
            )
        );
    }
}
