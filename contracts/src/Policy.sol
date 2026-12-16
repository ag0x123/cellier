// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice One allowed call shape: a contract and one function on it.
/// @dev An empty `data` (a plain native transfer) is matched as selector `0x00000000`,
///      so sending xDAI to the hot key for gas is an allowlist entry like any other.
struct AllowedCall {
    address target;
    bytes4 selector;
}

/// @notice A per-day spending ceiling for one asset. `token == address(0)` is native.
struct TokenCap {
    address token;
    uint256 perDay;
}

/// @notice A per-day ceiling for one asset going to one address.
/// @dev Applied on top of the asset's own cap, never instead of it.
struct AddressLimit {
    address token;
    address who;
    uint256 perDay;
}

/// @notice The whole rule set. One of these is signed on the Dabao and set by the owner.
/// @dev Everything chain-specific lives here rather than in the vault's constructor,
///      because the constructor arguments are part of the CREATE2 init code and have to
///      be identical on every chain for the vault to share one address.
struct Policy {
    /// @dev Informational, for the UI. Not interpreted on chain.
    uint64 version;
    /// @dev Ceiling on `value` in a single call. Zero means the hot key may not move
    ///      native funds at all.
    uint256 maxNativePerCall;
    /// @dev Gnosis PostageStamp, or the zero address to disable the Swarm hook.
    address postageStamp;
    /// @dev The token PostageStamp pulls on `topUp` (xBZZ). Its daily cap is what
    ///      bounds stamp spending.
    address postageToken;
    AllowedCall[] calls;
    /// @dev Recipients an ERC20 transfer or approve may name, and the only addresses
    ///      the owner may withdraw to.
    address[] recipients;
    TokenCap[] caps;
    AddressLimit[] limits;
}

/// @notice Canonical hash of a policy: what the Dabao signs and what the UI shows.
function policyHash(Policy memory p) pure returns (bytes32) {
    return keccak256(abi.encode(p));
}
