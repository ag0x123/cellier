// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CellierVault} from "./CellierVault.sol";

/// @title CellierFactory
/// @notice Deploys vaults at an address that is the same on every chain, so the setup
///         code the server is handed names one address rather than one per chain.
///
/// @dev CREATE2 only gives that if three things match everywhere: this factory's own
///      address, the salt, and the init code — which includes the constructor
///      arguments. So the factory has to be deployed from the same deployer at the same
///      nonce on each chain, and `deploy` has to be called with identical arguments.
///      `vaultFor` is the check: call it on both chains before paying for either.
contract CellierFactory {
    event VaultDeployed(
        address indexed vault,
        address indexed owner,
        address indexed dabao,
        address hotKey,
        uint256 replaceDelay,
        bytes32 salt
    );

    error AlreadyDeployed(address vault);

    /// @notice Deploy a vault. Re-running it on another chain with the same arguments
    ///         gives the same address.
    function deploy(
        address owner,
        address dabao,
        address hotKey,
        uint256 replaceDelay,
        bytes32 userSalt
    ) external returns (CellierVault vault) {
        address predicted = vaultFor(owner, dabao, hotKey, replaceDelay, userSalt);
        if (predicted.code.length != 0) revert AlreadyDeployed(predicted);

        vault = new CellierVault{salt: _salt(owner, dabao, userSalt)}(
            owner, dabao, hotKey, replaceDelay
        );
        emit VaultDeployed(address(vault), owner, dabao, hotKey, replaceDelay, userSalt);
    }

    /// @notice Where that vault will be, or already is.
    function vaultFor(
        address owner,
        address dabao,
        address hotKey,
        uint256 replaceDelay,
        bytes32 userSalt
    ) public view returns (address) {
        bytes32 initCodeHash = keccak256(
            abi.encodePacked(
                type(CellierVault).creationCode, abi.encode(owner, dabao, hotKey, replaceDelay)
            )
        );
        return address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            bytes1(0xff),
                            address(this),
                            _salt(owner, dabao, userSalt),
                            initCodeHash
                        )
                    )
                )
            )
        );
    }

    /// @dev The salt binds the two keys that cannot change without ceremony. The hot
    ///      key is rotatable, so it is not in the salt — but it *is* in the init code,
    ///      and therefore in the address.
    function _salt(address owner, address dabao, bytes32 userSalt)
        private
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(owner, dabao, userSalt));
    }
}
