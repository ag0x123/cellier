// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./Base.t.sol";
import {CellierVault} from "../src/CellierVault.sol";
import {Policy, AllowedCall, TokenCap, AddressLimit} from "../src/Policy.sol";

/// @dev The caps are the part a bug in would be worth money, so they are fuzzed rather
///      than sampled: the property is that the day's total can never exceed the cap,
///      whatever sequence of calls the hot key makes.
contract CapsTest is Base {
    function _capped(uint256 perDay, uint256 perCall) internal returns (Policy memory p) {
        p = basePolicy();
        p.maxNativePerCall = perCall;
        p.caps = new TokenCap[](2);
        p.caps[0] = TokenCap(address(0), perDay);
        p.caps[1] = TokenCap(address(token), perDay);
        setPolicy(p);
    }

    function testFuzz_aSingleTokenSpendIsAllowedExactlyUpToTheCap(uint256 cap, uint256 amount)
        public
    {
        cap = bound(cap, 1, 1_000_000e18);
        amount = bound(amount, 1, 2_000_000e18);
        _capped(cap, 1 ether);

        if (amount <= cap) {
            asHotKey(address(token), 0, transferCall(payout, amount));
            assertEq(token.balanceOf(payout), amount);
        } else {
            vm.prank(hotKey);
            vm.expectRevert(
                abi.encodeWithSelector(
                    CellierVault.DailyCapExceeded.selector, address(token), amount, cap
                )
            );
            vault.execute(address(token), 0, transferCall(payout, amount));
        }
    }

    function testFuzz_theDaysTotalNeverPassesTheCap(uint256 cap, uint8 n, uint256 each) public {
        cap = bound(cap, 1, 100_000e18);
        each = bound(each, 1, 20_000e18);
        _capped(cap, 1 ether);

        uint256 sent;
        for (uint256 i; i < n; ++i) {
            if (sent + each > cap) {
                vm.prank(hotKey);
                vm.expectRevert();
                vault.execute(address(token), 0, transferCall(payout, each));
            } else {
                asHotKey(address(token), 0, transferCall(payout, each));
                sent += each;
            }
        }
        assertEq(token.balanceOf(payout), sent);
        assertLe(sent, cap);
        assertEq(vault.spentToday(address(token), vault.today()), sent);
    }

    function testFuzz_aPerAddressLimitIsNeverTheLooserOfTheTwo(
        uint256 cap,
        uint256 limit,
        uint256 amount
    ) public {
        cap = bound(cap, 1, 1_000_000e18);
        limit = bound(limit, 1, 1_000_000e18);
        amount = bound(amount, 1, 1_000_000e18);

        Policy memory p = basePolicy();
        p.caps = new TokenCap[](1);
        p.caps[0] = TokenCap(address(token), cap);
        p.limits = new AddressLimit[](1);
        p.limits[0] = AddressLimit(address(token), payout, limit);
        setPolicy(p);

        bool allowed = amount <= cap && amount <= limit;
        if (allowed) {
            asHotKey(address(token), 0, transferCall(payout, amount));
            assertEq(token.balanceOf(payout), amount);
        } else {
            vm.prank(hotKey);
            vm.expectRevert();
            vault.execute(address(token), 0, transferCall(payout, amount));
            assertEq(token.balanceOf(payout), 0);
        }
    }

    function testFuzz_theDayIndexIsUtcMidnight(uint256 ts) public {
        // Documented behaviour rather than a rolling window: a cap of X per day permits
        // 2X across a midnight boundary, and the README says so.
        ts = bound(ts, 1, 4_000_000_000);
        vm.warp(ts);
        assertEq(vault.today(), ts / 1 days);
    }

    function testFuzz_nativeSpendingObeysBothTheCallCeilingAndTheDayCap(
        uint256 perCall,
        uint256 perDay,
        uint256 amount
    ) public {
        perCall = bound(perCall, 0, 50 ether);
        perDay = bound(perDay, 1, 50 ether);
        amount = bound(amount, 1, 60 ether);
        _capped(perDay, perCall);
        vm.deal(address(vault), 1000 ether);

        if (amount > perCall) {
            vm.prank(hotKey);
            vm.expectRevert(
                abi.encodeWithSelector(
                    CellierVault.NativeValueTooLarge.selector, amount, perCall
                )
            );
            vault.execute(payout, amount, "");
        } else if (amount > perDay) {
            vm.prank(hotKey);
            vm.expectRevert(
                abi.encodeWithSelector(
                    CellierVault.DailyCapExceeded.selector, address(0), amount, perDay
                )
            );
            vault.execute(payout, amount, "");
        } else {
            asHotKey(payout, amount, "");
            assertEq(payout.balance, amount);
        }
    }
}
