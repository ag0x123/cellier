// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./Base.t.sol";
import {CellierVault} from "../src/CellierVault.sol";
import {CellierFactory} from "../src/CellierFactory.sol";
import {Policy, AllowedCall, TokenCap, AddressLimit, policyHash} from "../src/Policy.sol";
import {MockERC20, Reenterer, RejectsEther} from "./Mocks.sol";

contract VaultTest is Base {
    // --- what the hot key may and may not reach -------------------------------------

    function test_hotKeySendsNativeToAnAllowlistedTarget() public {
        setPolicy(basePolicy());
        uint256 before = payout.balance;
        asHotKey(payout, 1 ether, "");
        assertEq(payout.balance - before, 1 ether);
    }

    function test_aCallThePolicyDoesNotNameIsRefused() public {
        setPolicy(basePolicy());
        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(CellierVault.CallNotAllowed.selector, stranger, bytes4(0))
        );
        vault.execute(stranger, 1 ether, "");
    }

    function test_nobodyButTheHotKeyCanExecute() public {
        setPolicy(basePolicy());
        for (uint256 i; i < 3; ++i) {
            address who = [owner, dabao, stranger][i];
            vm.prank(who);
            vm.expectRevert(CellierVault.NotHotKey.selector);
            vault.execute(payout, 1 ether, "");
        }
    }

    function test_theHotKeyCannotCallBackIntoTheVault() public {
        // Otherwise an allowlisted (vault, selector) pair would reach `withdraw` or the
        // role setters, which is the whole thing the hot key is kept away from.
        setPolicy(basePolicy());
        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.CallNotAllowed.selector, address(vault), bytes4(0)
            )
        );
        vault.execute(address(vault), 0, abi.encodeCall(CellierVault.freeze, ()));
    }

    function test_aTargetThatCallsBackInIsStopped() public {
        Reenterer r = new Reenterer(vault);
        Policy memory p = basePolicy();
        p.calls = new AllowedCall[](1);
        p.calls[0] = AllowedCall(address(r), Reenterer.ping.selector);
        setPolicy(p);

        vm.prank(hotKey);
        vm.expectRevert();
        vault.execute(address(r), 0, abi.encodeCall(Reenterer.ping, ()));
    }

    function test_calldataShorterThanASelectorIsRefused() public {
        setPolicy(basePolicy());
        vm.prank(hotKey);
        vm.expectRevert(CellierVault.MalformedCalldata.selector);
        vault.execute(payout, 0, hex"abcd");
    }

    // --- native value ------------------------------------------------------------------

    function test_aCallOverTheNativePerCallCeilingIsRefused() public {
        setPolicy(basePolicy());
        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.NativeValueTooLarge.selector, 1 ether + 1, 1 ether
            )
        );
        vault.execute(payout, 1 ether + 1, "");
    }

    function test_aZeroCeilingMeansNoNativeSpendingAtAll() public {
        Policy memory p = basePolicy();
        p.maxNativePerCall = 0;
        setPolicy(p);

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(CellierVault.NativeValueTooLarge.selector, 1, 0)
        );
        vault.execute(payout, 1, "");
    }

    // --- daily caps -----------------------------------------------------------------

    function test_theDailyCapIsTheSumOfTheDaysCalls() public {
        setPolicy(basePolicy()); // 2 ether/day, 1 ether/call
        asHotKey(payout, 1 ether, "");
        asHotKey(payout, 1 ether, "");

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.DailyCapExceeded.selector, address(0), 3 ether, 2 ether
            )
        );
        vault.execute(payout, 1 ether, "");
    }

    function test_theBudgetComesBackTheNextDay() public {
        setPolicy(basePolicy());
        asHotKey(payout, 1 ether, "");
        asHotKey(payout, 1 ether, "");
        vm.warp(block.timestamp + 1 days);
        asHotKey(payout, 1 ether, "");
        assertEq(payout.balance, 3 ether);
    }

    function test_anAssetWithNoCapCannotBeSpent() public {
        // Deny by default: a token nobody wrote a limit for is not "unlimited".
        MockERC20 other = new MockERC20();
        other.mint(address(vault), 100e18);

        Policy memory p = basePolicy();
        p.calls = new AllowedCall[](1);
        p.calls[0] =
            AllowedCall(address(other), bytes4(keccak256("transfer(address,uint256)")));
        setPolicy(p);

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(CellierVault.NoCapForToken.selector, address(other))
        );
        vault.execute(address(other), 0, transferCall(payout, 1e18));
    }

    function test_changingThePolicyDoesNotRefillTheDay() public {
        // Otherwise two policy changes a day would be an unlimited budget.
        setPolicy(basePolicy());
        asHotKey(payout, 1 ether, "");
        asHotKey(payout, 1 ether, "");

        setPolicy(basePolicy());

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.DailyCapExceeded.selector, address(0), 3 ether, 2 ether
            )
        );
        vault.execute(payout, 1 ether, "");
    }

    // --- ERC20 ---------------------------------------------------------------------------

    function test_aTokenTransferGoesOnlyToAnAllowlistedRecipient() public {
        setPolicy(basePolicy());
        asHotKey(address(token), 0, transferCall(payout, 10e18));
        assertEq(token.balanceOf(payout), 10e18);

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(CellierVault.RecipientNotAllowed.selector, stranger)
        );
        vault.execute(address(token), 0, transferCall(stranger, 1e18));
    }

    function test_anApprovalIsChargedLikeASpend() public {
        // An allowance is permission to take the money later; counting it as zero would
        // make the daily cap a formality.
        Policy memory p = basePolicy();
        p.calls = new AllowedCall[](2);
        p.calls[0] = AllowedCall(address(token), bytes4(keccak256("transfer(address,uint256)")));
        p.calls[1] = AllowedCall(address(token), bytes4(keccak256("approve(address,uint256)")));
        setPolicy(p);

        asHotKey(address(token), 0, abi.encodeWithSignature("approve(address,uint256)", payout, 600e18));

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.DailyCapExceeded.selector, address(token), 1200e18, 1000e18
            )
        );
        vault.execute(address(token), 0, transferCall(payout, 600e18));
    }

    function test_theSelectorsThatMoveTokensPastTheRecipientCheckAreRefused() public {
        Policy memory p = basePolicy();
        p.calls = new AllowedCall[](3);
        p.calls[0] = AllowedCall(
            address(token), bytes4(keccak256("transferFrom(address,address,uint256)"))
        );
        p.calls[1] = AllowedCall(
            address(token), bytes4(keccak256("increaseAllowance(address,uint256)"))
        );
        p.calls[2] = AllowedCall(
            address(token),
            bytes4(keccak256("permit(address,address,uint256,uint256,uint8,bytes32,bytes32)"))
        );
        setPolicy(p);

        bytes[3] memory calls = [
            abi.encodeWithSignature(
                "transferFrom(address,address,uint256)", address(vault), stranger, 1e18
            ),
            abi.encodeWithSignature("increaseAllowance(address,uint256)", stranger, 1e18),
            abi.encodeWithSignature(
                "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
                address(vault),
                stranger,
                uint256(1e18),
                uint256(0),
                uint8(27),
                bytes32(0),
                bytes32(0)
            )
        ];

        for (uint256 i; i < calls.length; ++i) {
            vm.prank(hotKey);
            vm.expectRevert(
                abi.encodeWithSelector(
                    CellierVault.SelectorNotSupported.selector, bytes4(calls[i])
                )
            );
            vault.execute(address(token), 0, calls[i]);
        }
    }

    function test_aTruncatedTransferIsRefusedRatherThanDecodedLoosely() public {
        setPolicy(basePolicy());
        vm.prank(hotKey);
        vm.expectRevert(CellierVault.MalformedCalldata.selector);
        vault.execute(
            address(token), 0, abi.encodePacked(bytes4(keccak256("transfer(address,uint256)")), payout)
        );
    }

    // --- per-address limits ---------------------------------------------------------------

    function test_aPerAddressLimitBindsOnTopOfTheAssetCap() public {
        Policy memory p = basePolicy();
        p.limits = new AddressLimit[](1);
        p.limits[0] = AddressLimit(address(token), payout, 15e18);
        setPolicy(p);

        asHotKey(address(token), 0, transferCall(payout, 10e18));

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.AddressCapExceeded.selector, address(token), payout, 20e18, 15e18
            )
        );
        vault.execute(address(token), 0, transferCall(payout, 10e18));
    }

    function test_oneAddressRunningOutDoesNotStopAnother() public {
        address second = makeAddr("second");
        Policy memory p = basePolicy();
        p.recipients = new address[](2);
        p.recipients[0] = payout;
        p.recipients[1] = second;
        p.limits = new AddressLimit[](1);
        p.limits[0] = AddressLimit(address(token), payout, 10e18);
        setPolicy(p);

        asHotKey(address(token), 0, transferCall(payout, 10e18));

        vm.prank(hotKey);
        vm.expectRevert();
        vault.execute(address(token), 0, transferCall(payout, 1));

        asHotKey(address(token), 0, transferCall(second, 50e18));
        assertEq(token.balanceOf(second), 50e18);
    }

    function test_remainingReportsWhatIsLeft() public {
        setPolicy(basePolicy());
        asHotKey(payout, 1 ether, "");
        (uint256 left,, bool capped) = vault.remaining(address(0), payout);
        assertTrue(capped);
        assertEq(left, 1 ether);
    }

    // --- signature rules ----------------------------------------------------------------

    function test_aPolicySignatureIsGoodOnceOnly() public {
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        vm.prank(owner);
        vault.setPolicy(p, n, deadline, root, noProof(), sig);

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(CellierVault.BadNonce.selector, n + 1));
        vault.setPolicy(p, n, deadline, root, noProof(), sig);
    }

    function test_aPolicySignatureExpires() public {
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        vm.warp(deadline + 1);
        vm.prank(owner);
        vm.expectRevert(CellierVault.Expired.selector);
        vault.setPolicy(p, n, deadline, root, noProof(), sig);
    }

    function test_aSignatureFromAnyOtherKeyIsRefused() public {
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), n);
        bytes memory sig = signPolicyRoot(OTHER_PK, root, deadline);

        vm.prank(owner);
        vm.expectRevert(CellierVault.BadSignature.selector);
        vault.setPolicy(p, n, deadline, root, noProof(), sig);
    }

    function test_onlyTheOwnerMaySendADabaoAuthorisedCall() public {
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        vm.prank(stranger);
        vm.expectRevert(CellierVault.NotOwner.selector);
        vault.setPolicy(p, n, deadline, root, noProof(), sig);
    }

    // --- one press, every chain ------------------------------------------------------------

    function test_onePressAuthorisesEveryChain() public {
        // Three leaves: this vault on this chain, and two stand-ins for the same policy on
        // other chains. One signature over the root covers all three.
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;

        bytes32 mine = leafFor(vault, policyHash(p), n);
        bytes32 onBase = keccak256(abi.encode(uint256(84532), address(vault), policyHash(p), n));
        bytes32 onArb = keccak256(abi.encode(uint256(421614), address(vault), policyHash(p), n));

        bytes32 root = parent(parent(mine, onBase), onArb);
        bytes32[] memory proof = new bytes32[](2);
        proof[0] = onBase;
        proof[1] = onArb;

        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);
        vm.prank(owner);
        vault.setPolicy(p, n, deadline, root, proof, sig);

        assertEq(vault.currentPolicyHash(), policyHash(p));
    }

    function test_theRootIsSignedUnderADomainThatNamesNoChain() public {
        // This is what makes one signature usable on three chains: the domain carries only
        // the name and version, so it is byte-identical everywhere. The chain is pinned in
        // the leaf instead.
        bytes32 here = rootDomainSeparator();
        vm.chainId(421614);
        assertEq(rootDomainSeparator(), here);
        // And the per-chain domain, used for rotation and unfreeze, still is not.
        assertTrue(vault.domainSeparator() != here);
    }

    function test_aLeafForAnotherChainIsNotThisVaultsLeaf() public {
        // The signature verifies — it is chain-agnostic by design — but the leaf this
        // vault computes on the other chain is not in the root, so nothing is set.
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        vm.chainId(84532);
        bytes32 wouldBe = leafFor(vault, policyHash(p), n);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(CellierVault.NotInRoot.selector, wouldBe));
        vault.setPolicy(p, n, deadline, root, noProof(), sig);
    }

    function test_aLeafForAnotherVaultIsRefused() public {
        vm.prank(owner);
        CellierVault other = factory.deploy(owner, dabao, hotKey, REPLACE_DELAY, bytes32("v2"));

        Policy memory p = basePolicy();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), 0);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.NotInRoot.selector, leafFor(other, policyHash(p), 0)
            )
        );
        other.setPolicy(p, 0, deadline, root, noProof(), sig);
    }

    function test_aPolicyThatWasNotTheOneSignedIsRefused() public {
        // The root commits to the policy hash, so editing the policy after the signature
        // leaves the leaf outside the root.
        Policy memory signedPolicy = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(signedPolicy), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        Policy memory tampered = basePolicy();
        tampered.caps[0].perDay = 100 ether;

        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.NotInRoot.selector, leafFor(vault, policyHash(tampered), n)
            )
        );
        vault.setPolicy(tampered, n, deadline, root, noProof(), sig);
    }

    function test_aProofThatDoesNotReachTheRootIsRefused() public {
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        bytes32[] memory junk = new bytes32[](1);
        junk[0] = keccak256("not a sibling");

        vm.prank(owner);
        vm.expectRevert();
        vault.setPolicy(p, n, deadline, root, junk, sig);
    }

    function test_aMalleableSignatureIsRefused() public {
        Policy memory p = basePolicy();
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 root = leafFor(vault, policyHash(p), n);
        bytes memory sig = signPolicyRoot(DABAO_PK, root, deadline);

        // Flip (r, s, v) to the other valid encoding of the same signature.
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        uint256 n_ = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory flipped =
            abi.encodePacked(r, bytes32(n_ - uint256(s)), v == 27 ? uint8(28) : uint8(27));

        vm.prank(owner);
        vm.expectRevert(CellierVault.BadSignature.selector);
        vault.setPolicy(p, n, deadline, root, noProof(), flipped);
    }

    function test_aSignatureOfTheWrongLengthIsRefused() public {
        Policy memory p = basePolicy();
        uint256 deadline = block.timestamp + 1 hours;
        vm.prank(owner);
        vm.expectRevert(CellierVault.BadSignature.selector);
        vault.setPolicy(p, 0, deadline, leafFor(vault, policyHash(p), 0), noProof(), hex"1234");
    }

    // --- freeze ---------------------------------------------------------------------------

    function test_theOwnerFreezesAloneAndTheHotKeyStops() public {
        setPolicy(basePolicy());
        vm.prank(owner);
        vault.freeze();

        vm.prank(hotKey);
        vm.expectRevert(CellierVault.IsFrozen.selector);
        vault.execute(payout, 1 ether, "");
    }

    function test_unfreezingNeedsTheDabao() public {
        setPolicy(basePolicy());
        vm.prank(owner);
        vault.freeze();

        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;

        vm.prank(owner);
        vm.expectRevert(CellierVault.BadSignature.selector);
        vault.unfreeze(n, deadline, sign(OTHER_PK, keccak256(
            abi.encode(UNFREEZE_TYPEHASH, block.chainid, address(vault), n, deadline)
        )));

        vm.prank(owner);
        vault.unfreeze(n, deadline, signUnfreeze(n, deadline));
        assertFalse(vault.frozen());
        asHotKey(payout, 1 ether, "");
    }

    function test_unfreezingSomethingNotFrozenIsRefused() public {
        uint256 n = vault.nonce();
        vm.prank(owner);
        vm.expectRevert(CellierVault.NotFrozen.selector);
        vault.unfreeze(n, block.timestamp + 1 hours, signUnfreeze(n, block.timestamp + 1 hours));
    }

    // --- rotation ---------------------------------------------------------------------------

    function test_rotatingTheHotKeyMovesTheRightToSpend() public {
        setPolicy(basePolicy());
        address next = makeAddr("next");

        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        vm.prank(owner);
        vault.setHotKey(next, n, deadline, signSetHotKey(next, n, deadline));

        vm.prank(hotKey);
        vm.expectRevert(CellierVault.NotHotKey.selector);
        vault.execute(payout, 1 ether, "");

        vm.prank(next);
        vault.execute(payout, 1 ether, "");
        assertEq(payout.balance, 1 ether);
    }

    function test_rotationDoesNotResetTheDaysSpending() public {
        setPolicy(basePolicy());
        asHotKey(payout, 1 ether, "");

        address next = makeAddr("next");
        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;
        vm.prank(owner);
        vault.setHotKey(next, n, deadline, signSetHotKey(next, n, deadline));

        vm.prank(next);
        vault.execute(payout, 1 ether, "");

        vm.prank(next);
        vm.expectRevert();
        vault.execute(payout, 1 ether, "");
    }

    // --- replacing a lost Dabao ------------------------------------------------------------

    function test_replacingTheDabaoWaitsOutTheTimelock() public {
        vm.prank(owner);
        vault.proposeDabao(newDabao);

        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 10 days;

        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.TimelockPending.selector, block.timestamp + REPLACE_DELAY
            )
        );
        vault.confirmDabao(n, deadline, signConfirmDabao(NEW_DABAO_PK, newDabao, n, deadline));

        vm.warp(block.timestamp + REPLACE_DELAY);
        vm.prank(owner);
        vault.confirmDabao(n, deadline, signConfirmDabao(NEW_DABAO_PK, newDabao, n, deadline));
        assertEq(vault.dabao(), newDabao);
    }

    function test_theReplacementMustProveItHoldsTheNewKey() public {
        vm.prank(owner);
        vault.proposeDabao(newDabao);
        vm.warp(block.timestamp + REPLACE_DELAY);

        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 1 hours;

        // Signed by the device being replaced, not the new one.
        vm.prank(owner);
        vm.expectRevert(CellierVault.BadSignature.selector);
        vault.confirmDabao(n, deadline, signConfirmDabao(DABAO_PK, newDabao, n, deadline));
    }

    function test_theOldDabaoIsRevokedOnceReplaced() public {
        vm.prank(owner);
        vault.proposeDabao(newDabao);
        vm.warp(block.timestamp + REPLACE_DELAY);

        uint256 n = vault.nonce();
        uint256 deadline = block.timestamp + 10 days;
        vm.prank(owner);
        vault.confirmDabao(n, deadline, signConfirmDabao(NEW_DABAO_PK, newDabao, n, deadline));

        Policy memory p = basePolicy();
        uint256 n2 = vault.nonce();
        bytes32 root = leafFor(vault, policyHash(p), n2);
        bytes memory stale = signPolicyRoot(DABAO_PK, root, deadline);
        vm.prank(owner);
        vm.expectRevert(CellierVault.BadSignature.selector);
        vault.setPolicy(p, n2, deadline, root, noProof(), stale);
    }

    function test_theOwnerCanCallOffAReplacement() public {
        vm.prank(owner);
        vault.proposeDabao(newDabao);
        vm.prank(owner);
        vault.cancelDabao();

        vm.warp(block.timestamp + REPLACE_DELAY);
        uint256 n = vault.nonce();
        vm.prank(owner);
        vm.expectRevert(CellierVault.NoPendingDabao.selector);
        vault.confirmDabao(n, block.timestamp + 1 hours, signConfirmDabao(NEW_DABAO_PK, newDabao, n, block.timestamp + 1 hours));
    }

    // --- the Swarm hook ------------------------------------------------------------------------

    function test_stampsAreToppedUpOnlyForOurOwnBatches() public {
        setPolicy(basePolicy());
        bytes32 ours = keccak256("ours");
        bytes32 theirs = keccak256("theirs");
        postage.setBatchOwner(ours, address(vault));
        postage.setBatchOwner(theirs, stranger);

        asHotKey(address(postage), 0, abi.encodeWithSignature("topUp(bytes32,uint256)", ours, 100e18));
        assertEq(postage.toppedUp(ours), 100e18);

        vm.prank(hotKey);
        vm.expectRevert(abi.encodeWithSelector(CellierVault.BatchNotOurs.selector, theirs));
        vault.execute(address(postage), 0, abi.encodeWithSignature("topUp(bytes32,uint256)", theirs, 1e18));
    }

    function test_aBatchOwnedByTheHotKeyCounts() public {
        setPolicy(basePolicy());
        bytes32 id = keccak256("hot");
        postage.setBatchOwner(id, hotKey);
        asHotKey(address(postage), 0, abi.encodeWithSignature("topUp(bytes32,uint256)", id, 1e18));
        assertEq(postage.toppedUp(id), 1e18);
    }

    function test_stampTopUpsAreChargedAgainstTheStampTokensCap() public {
        setPolicy(basePolicy()); // token cap is 1000e18
        bytes32 id = keccak256("ours");
        postage.setBatchOwner(id, address(vault));

        asHotKey(address(postage), 0, abi.encodeWithSignature("topUp(bytes32,uint256)", id, 900e18));

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(
                CellierVault.DailyCapExceeded.selector, address(token), 1100e18, 1000e18
            )
        );
        vault.execute(address(postage), 0, abi.encodeWithSignature("topUp(bytes32,uint256)", id, 200e18));
    }

    // --- withdraw -----------------------------------------------------------------------------

    function test_theOwnerWithdrawsOnlyToAnAllowlistedAddress() public {
        setPolicy(basePolicy());

        vm.prank(owner);
        vault.withdraw(address(0), payout, 5 ether);
        assertEq(payout.balance, 5 ether);

        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(CellierVault.RecipientNotAllowed.selector, stranger)
        );
        vault.withdraw(address(0), stranger, 1 ether);
    }

    function test_aWithdrawalIsNotChargedAgainstTheHotKeysBudget() public {
        // The caps bound the server, not the owner taking their own money out.
        setPolicy(basePolicy());
        vm.prank(owner);
        vault.withdraw(address(0), payout, 10 ether);
        asHotKey(payout, 1 ether, "");
        assertEq(payout.balance, 11 ether);
    }

    function test_aTokenThatReturnsNothingStillWithdraws() public {
        setPolicy(basePolicy());
        token.setReturnsNothing(true);
        vm.prank(owner);
        vault.withdraw(address(token), payout, 1e18);
        assertEq(token.balanceOf(payout), 1e18);
    }

    function test_aFailedWithdrawalReverts() public {
        setPolicy(basePolicy());
        token.setFailTransfers(true);
        vm.prank(owner);
        vm.expectRevert(CellierVault.TransferFailed.selector);
        vault.withdraw(address(token), payout, 1e18);
    }

    function test_aRecipientThatRefusesNativeFundsRevertsRatherThanLosingThem() public {
        RejectsEther r = new RejectsEther();
        Policy memory p = basePolicy();
        p.recipients = new address[](1);
        p.recipients[0] = address(r);
        setPolicy(p);

        vm.prank(owner);
        vm.expectRevert(CellierVault.TransferFailed.selector);
        vault.withdraw(address(0), address(r), 1 ether);
    }

    function test_onlyTheOwnerWithdraws() public {
        setPolicy(basePolicy());
        for (uint256 i; i < 2; ++i) {
            address who = [hotKey, stranger][i];
            vm.prank(who);
            vm.expectRevert(CellierVault.NotOwner.selector);
            vault.withdraw(address(0), payout, 1 ether);
        }
    }

    // --- bookkeeping ---------------------------------------------------------------------------

    function test_thePolicyHashOnChainIsTheOneThatWasSigned() public {
        Policy memory p = basePolicy();
        setPolicy(p);
        assertEq(vault.currentPolicyHash(), policyHash(p));
        assertEq(vault.epoch(), 1);
    }

    function test_theOldAllowlistStopsApplyingOnceReplaced() public {
        setPolicy(basePolicy());
        Policy memory p = basePolicy();
        p.calls = new AllowedCall[](0);
        setPolicy(p);

        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(CellierVault.CallNotAllowed.selector, payout, bytes4(0))
        );
        vault.execute(payout, 1 ether, "");
    }

    function test_nothingMayBeSpentBeforeAPolicyExists() public {
        vm.prank(hotKey);
        vm.expectRevert(
            abi.encodeWithSelector(CellierVault.CallNotAllowed.selector, payout, bytes4(0))
        );
        vault.execute(payout, 1 ether, "");
    }
}
