// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CellierVault} from "../src/CellierVault.sol";

/// @dev Enough of an ERC20 for the vault's purposes, including the two return
///      conventions the vault has to tolerate.
contract MockERC20 {
    string public name = "Mock";
    string public symbol = "MCK";
    uint8 public decimals = 18;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    bool public returnsNothing;
    bool public failTransfers;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function setReturnsNothing(bool v) external {
        returnsNothing = v;
    }

    function setFailTransfers(bool v) external {
        failTransfers = v;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        if (failTransfers) return _ret(false);
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return _ret(true);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return _ret(true);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "allowance");
        require(balanceOf[from] >= amount, "balance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return _ret(true);
    }

    /// @dev A token that returns no data at all is common enough that the vault must
    ///      not read the empty returndata as `false`.
    function _ret(bool v) private view returns (bool) {
        if (returnsNothing) {
            assembly {
                return(0, 0)
            }
        }
        return v;
    }
}

/// @dev The one call the Swarm hook makes, plus the batch registry it reads.
contract MockPostageStamp {
    struct Batch {
        address owner;
        uint8 depth;
        uint8 bucketDepth;
        bool immutableFlag;
        uint256 normalisedBalance;
        uint256 lastUpdatedBlockNumber;
    }

    mapping(bytes32 => Batch) internal _batches;
    mapping(bytes32 => uint256) public toppedUp;

    function setBatchOwner(bytes32 batchId, address owner) external {
        _batches[batchId] = Batch(owner, 20, 16, false, 0, block.number);
    }

    function batches(bytes32 batchId)
        external
        view
        returns (address, uint8, uint8, bool, uint256, uint256)
    {
        Batch memory b = _batches[batchId];
        return (
            b.owner, b.depth, b.bucketDepth, b.immutableFlag, b.normalisedBalance,
            b.lastUpdatedBlockNumber
        );
    }

    function topUp(bytes32 batchId, uint256 amount) external {
        toppedUp[batchId] += amount;
    }
}

/// @dev A target that calls back into the vault, to prove the guard holds.
contract Reenterer {
    CellierVault public vault;

    constructor(CellierVault v) {
        vault = v;
    }

    function ping() external returns (bytes memory) {
        return vault.execute(address(this), 0, abi.encodeCall(Reenterer.ping, ()));
    }
}

/// @dev Refuses native funds, so the withdraw failure path is reachable.
contract RejectsEther {
    receive() external payable {
        revert("no");
    }
}
