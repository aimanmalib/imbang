// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./mocks/Base.sol";
import {ImbangVault} from "../src/ImbangVault.sol";
import {Pqc} from "../src/lib/Pqc.sol";

contract ImbangVaultTest is Base {
    // ---------------------------------------------------------------- messages

    function test_mandateTextIsPlainAndComplete() public view {
        ImbangVault.Terms memory t = _terms(7);
        string memory s = vault.mandateText(t);
        string memory want = string.concat(
            "Imbang mandate v1\n",
            "building: Menara Sasa, Kuala Lumpur\n",
            "offset up to: 2000 Wh\n",
            "pay at most: 1.000000 fUSD\n",
            "to producer: ",
            _lower(producer),
            "\n",
            "agent: ",
            _lower(agent),
            "\n",
            "until: 1798761600 (unix time)\n",
            "mandate id: 7\n",
            "vault: ",
            _lower(address(vault)),
            " on EVM chain ",
            vm.toString(block.chainid)
        );
        assertEq(s, want);
        assertEq(vault.mandateMessage(t), bytes(string.concat("qorechain-msg-v1|qorechain-diana|", want)));
    }

    function test_amountFormatting() public {
        ImbangVault.Terms memory t = _terms(1);
        t.maxFusd = 2_500_050;
        assertTrue(_contains(vault.mandateText(t), "pay at most: 2.500050 fUSD\n"));
        t.maxFusd = 7;
        assertTrue(_contains(vault.mandateText(t), "pay at most: 0.000007 fUSD\n"));
    }

    // ---------------------------------------------------------------- register

    function test_register() public {
        ImbangVault.Terms memory t = _terms(1);
        bytes32 key = _register(t);
        assertEq(key, vault.keyOf(manager, 1));
        ImbangVault.Mandate memory m = vault.mandate(key);
        assertEq(m.terms.payee, producer);
        assertEq(m.registeredAt, block.timestamp);
        assertEq(vault.mandatesCount(), 1);
        assertEq(vault.mandateKey(0), key);
    }

    function test_registerRefusesAnotherSigner() public {
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(AGENT_SEED, vault.mandateMessage(t));
        vm.expectRevert(abi.encodeWithSelector(Pqc.BadSignature.selector, manager));
        vault.registerMandate(t, sig);
    }

    function test_registerRefusesChangedTerms() public {
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(MANAGER_SEED, vault.mandateMessage(t));
        t.maxFusd = 10_000_000_000; // the poisoned bill's 10,000 fUSD
        vm.expectRevert(abi.encodeWithSelector(Pqc.BadSignature.selector, manager));
        vault.registerMandate(t, sig);
        t = _terms(1);
        t.payee = attacker;
        vm.expectRevert(abi.encodeWithSelector(Pqc.BadSignature.selector, manager));
        vault.registerMandate(t, sig);
    }

    function test_registerRefusesManagerWithoutKey() public {
        keys.setKey(manager, false, 0, "", false);
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(MANAGER_SEED, vault.mandateMessage(t));
        vm.expectRevert(abi.encodeWithSelector(Pqc.KeyNotRegistered.selector, manager));
        vault.registerMandate(t, sig);
    }

    function test_registerRefusesUnprovenKey() public {
        keys.setKey(manager, true, 1, _pubkey(MANAGER_SEED), false);
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(MANAGER_SEED, vault.mandateMessage(t));
        vm.expectRevert(abi.encodeWithSelector(Pqc.KeyNotProven.selector, manager));
        vault.registerMandate(t, sig);
    }

    function test_registerRefusesReplay() public {
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(MANAGER_SEED, vault.mandateMessage(t));
        bytes32 key = vault.registerMandate(t, sig);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.MandateExists.selector, key));
        vault.registerMandate(t, sig);
    }

    function test_signatureForAnotherVaultIsRefused() public {
        ImbangVault other = new ImbangVault(address(fusd), address(mentari), "qorechain-diana");
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(MANAGER_SEED, other.mandateMessage(t));
        vm.expectRevert(abi.encodeWithSelector(Pqc.BadSignature.selector, manager));
        vault.registerMandate(t, sig);
    }

    function test_signatureForAnotherChainNameIsRefused() public {
        ImbangVault other = new ImbangVault(address(fusd), address(mentari), "qorechain-mainnet");
        ImbangVault.Terms memory t = _terms(1);
        // Same vault address is impossible, so compare the text: only the prefix differs in chain name.
        assertTrue(keccak256(other.mandateMessage(t)) != keccak256(vault.mandateMessage(t)));
    }

    function test_registerRefusesBadTerms() public {
        ImbangVault.Terms memory t = _terms(1);
        t.maxWh = 0;
        vm.expectRevert(ImbangVault.BadTerms.selector);
        vault.registerMandate(t, "");
        t = _terms(1);
        t.payee = manager;
        vm.expectRevert(ImbangVault.BadTerms.selector);
        vault.registerMandate(t, "");
        t = _terms(1);
        t.agent = address(0);
        vm.expectRevert(ImbangVault.ZeroAddress.selector);
        vault.registerMandate(t, "");
        t = _terms(1);
        t.building = "line one\nline two";
        vm.expectRevert(ImbangVault.BadBuildingName.selector);
        vault.registerMandate(t, "");
        t = _terms(1);
        t.until = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.AlreadyExpired.selector, t.until, block.timestamp));
        vault.registerMandate(t, "");
    }

    // ---------------------------------------------------------------- pay

    function test_pay() public {
        bytes32 key = _register(_terms(1));
        vm.prank(manager);
        vault.pay(key, 500, 250_000);
        assertEq(fusd.balanceOf(producer), 250_000);
        ImbangVault.Mandate memory m = vault.mandate(key);
        assertEq(m.usedWh, 500);
        assertEq(m.paidFusd, 250_000);
    }

    function test_payOnlyFromManager() public {
        bytes32 key = _register(_terms(1));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.NotManager.selector, agent));
        vault.pay(key, 500, 250_000);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.NotManager.selector, attacker));
        vault.pay(key, 500, 250_000);
    }

    function test_payRefusesOverBudget() public {
        bytes32 key = _register(_terms(1));
        vm.startPrank(manager);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.OverBudget.selector, 10_000_000_000, MAX_FUSD));
        vault.pay(key, 1, 10_000_000_000);
        vault.pay(key, 1000, 600_000);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.OverBudget.selector, 400_001, 400_000));
        vault.pay(key, 1, 400_001);
        vm.stopPrank();
    }

    function test_payRefusesOverWattHours() public {
        bytes32 key = _register(_terms(1));
        vm.prank(manager);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.OverWattHours.selector, 2001, 2000));
        vault.pay(key, 2001, 1);
    }

    function test_payRefusesZero() public {
        bytes32 key = _register(_terms(1));
        vm.startPrank(manager);
        vm.expectRevert(ImbangVault.ZeroAmount.selector);
        vault.pay(key, 0, 1);
        vm.expectRevert(ImbangVault.ZeroAmount.selector);
        vault.pay(key, 1, 0);
        vm.stopPrank();
    }

    function test_payRefusesAfterDeadline() public {
        ImbangVault.Terms memory t = _terms(1);
        bytes32 key = _register(t);
        vm.warp(t.until + 1);
        vm.prank(manager);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.MandateExpired.selector, key, t.until));
        vault.pay(key, 1, 1);
    }

    function test_payOnDeadlineSecondIsAllowed() public {
        ImbangVault.Terms memory t = _terms(1);
        bytes32 key = _register(t);
        vm.warp(t.until);
        vm.prank(manager);
        vault.pay(key, 1, 1);
    }

    function test_payRefusesUnknownAndClosed() public {
        bytes32 nope = keccak256("nope");
        vm.prank(manager);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.UnknownMandate.selector, nope));
        vault.pay(nope, 1, 1);
        bytes32 key = _register(_terms(1));
        vm.startPrank(manager);
        vault.close(key);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.MandateClosed.selector, key));
        vault.pay(key, 1, 1);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.MandateClosed.selector, key));
        vault.close(key);
        vm.stopPrank();
    }

    function test_payRevertsWhenTokenRefuses() public {
        bytes32 key = _register(_terms(1));
        fusd.setFail(true);
        vm.prank(manager);
        vm.expectRevert(ImbangVault.TransferFailed.selector);
        vault.pay(key, 1, 1);
        assertEq(vault.mandate(key).paidFusd, 0);
    }

    function test_closeOnlyByManager() public {
        bytes32 key = _register(_terms(1));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.NotManager.selector, agent));
        vault.close(key);
    }

    // ---------------------------------------------------------------- report

    function _paid(uint64 id, uint64 wh) internal returns (bytes32 key) {
        key = _register(_terms(id));
        vm.prank(manager);
        vault.pay(key, wh, 250_000);
    }

    function test_report() public {
        bytes32 key = _paid(1, 500);
        uint256 n = mentari.retireAs(agent, 500);
        bytes memory sig = _sign(AGENT_SEED, vault.reportMessage(key, n));
        vm.prank(agent);
        vault.report(key, n, sig);
        ImbangVault.Mandate memory m = vault.mandate(key);
        assertTrue(m.closed);
        assertEq(m.retirement, n);
        assertEq(vault.retirementUsedBy(n), key);
        vm.prank(manager);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.MandateClosed.selector, key));
        vault.pay(key, 1, 1);
    }

    function test_reportText() public {
        bytes32 key = _paid(1, 500);
        string memory s = vault.reportText(key, 3);
        assertEq(
            s,
            string.concat(
                "Imbang report v1\n",
                "mandate: ",
                vm.toLowercase(vm.toString(key)),
                "\n",
                "offset: 500 Wh, Mentari retirement 3\n",
                "paid: 0.250000 fUSD to ",
                _lower(producer),
                "\n",
                "vault: ",
                _lower(address(vault)),
                " on EVM chain ",
                vm.toString(block.chainid)
            )
        );
    }

    function test_reportOnlyByAgent() public {
        bytes32 key = _paid(1, 500);
        uint256 n = mentari.retireAs(agent, 500);
        bytes memory sig = _sign(AGENT_SEED, vault.reportMessage(key, n));
        vm.prank(manager);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.NotAgent.selector, manager));
        vault.report(key, n, sig);
    }

    function test_reportRefusesForgedSignature() public {
        bytes32 key = _paid(1, 500);
        uint256 n = mentari.retireAs(agent, 500);
        bytes memory sig = _sign(MANAGER_SEED, vault.reportMessage(key, n));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Pqc.BadSignature.selector, agent));
        vault.report(key, n, sig);
    }

    function test_reportRefusesSomeoneElsesRetirement() public {
        bytes32 key = _paid(1, 500);
        uint256 n = mentari.retireAs(attacker, 500);
        bytes memory sig = _sign(AGENT_SEED, vault.reportMessage(key, n));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.RetirementNotAgents.selector, n, attacker));
        vault.report(key, n, sig);
    }

    function test_reportRefusesWrongAmount() public {
        bytes32 key = _paid(1, 500);
        uint256 n = mentari.retireAs(agent, 499);
        bytes memory sig = _sign(AGENT_SEED, vault.reportMessage(key, n));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.RetirementWrongAmount.selector, n, 499, 500));
        vault.report(key, n, sig);
    }

    function test_reportRefusesOldRetirement() public {
        uint256 n = mentari.retireAs(agent, 500);
        vm.warp(block.timestamp + 1);
        bytes32 key = _paid(1, 500);
        bytes memory sig = _sign(AGENT_SEED, vault.reportMessage(key, n));
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(
                ImbangVault.RetirementTooOld.selector, n, uint64(block.timestamp - 1), uint64(block.timestamp)
            )
        );
        vault.report(key, n, sig);
    }

    function test_retirementClosesOneMandateOnly() public {
        bytes32 a = _paid(1, 500);
        bytes32 b = _paid(2, 500);
        uint256 n = mentari.retireAs(agent, 500);
        vm.startPrank(agent);
        vault.report(a, n, _sign(AGENT_SEED, vault.reportMessage(a, n)));
        bytes memory sig = _sign(AGENT_SEED, vault.reportMessage(b, n));
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.RetirementTaken.selector, n, a));
        vault.report(b, n, sig);
        vm.stopPrank();
    }

    function test_reportRefusesBeforePayment() public {
        bytes32 key = _register(_terms(1));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.NothingPaid.selector, key));
        vault.report(key, 1, "");
    }

    function test_reportRefusesSecondReport() public {
        bytes32 key = _paid(1, 500);
        uint256 n = mentari.retireAs(agent, 500);
        vm.startPrank(agent);
        vault.report(key, n, _sign(AGENT_SEED, vault.reportMessage(key, n)));
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.MandateClosed.selector, key));
        vault.report(key, n, "");
        vm.stopPrank();
    }

    function test_constructorChecks() public {
        vm.expectRevert(ImbangVault.ZeroAddress.selector);
        new ImbangVault(address(0), address(mentari), "x");
        vm.expectRevert(ImbangVault.BadTerms.selector);
        new ImbangVault(address(fusd), address(mentari), "");
    }

    // ---------------------------------------------------------------- escrow (v2)

    function test_registerEscrowsTheBudget() public {
        uint256 before = fusd.balanceOf(manager);
        bytes32 key = _register(_terms(1));
        assertEq(fusd.balanceOf(address(vault)), MAX_FUSD);
        assertEq(fusd.balanceOf(manager), before - MAX_FUSD);
        assertEq(vault.escrowOf(key), MAX_FUSD);
    }

    function test_registerFailsWithoutAllowance() public {
        vm.prank(manager);
        fusd.approve(address(vault), 0);
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(MANAGER_SEED, vault.mandateMessage(t));
        vm.expectRevert(bytes("allowance"));
        vault.registerMandate(t, sig);
    }

    function test_payComesFromEscrow() public {
        bytes32 key = _register(_terms(1));
        uint256 managerBefore = fusd.balanceOf(manager);
        vm.prank(manager);
        vault.pay(key, 500, 200_000);
        assertEq(fusd.balanceOf(manager), managerBefore);
        assertEq(fusd.balanceOf(producer), 200_000);
        assertEq(vault.escrowOf(key), MAX_FUSD - 200_000);
    }

    function test_reportRefundsTheRest() public {
        bytes32 key = _paid(1, 500);
        uint256 managerBefore = fusd.balanceOf(manager);
        uint256 n = mentari.retireAs(agent, 500);
        bytes memory sig = _sign(AGENT_SEED, vault.reportMessage(key, n));
        vm.prank(agent);
        vault.report(key, n, sig);
        assertEq(fusd.balanceOf(manager), managerBefore + MAX_FUSD - 250_000);
        assertEq(fusd.balanceOf(address(vault)), 0);
        assertEq(vault.escrowOf(key), 0);
    }

    function test_closeRefundsEverything() public {
        uint256 before = fusd.balanceOf(manager);
        bytes32 key = _register(_terms(1));
        vm.prank(manager);
        vault.close(key);
        assertEq(fusd.balanceOf(manager), before);
    }

    function test_expireOnlyAfterDeadlineByAnyone() public {
        ImbangVault.Terms memory t = _terms(1);
        uint256 before = fusd.balanceOf(manager);
        bytes32 key = _register(t);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.NotExpired.selector, key, t.until));
        vault.expire(key);
        vm.warp(t.until + 1);
        vm.prank(attacker);
        vault.expire(key);
        assertEq(fusd.balanceOf(manager), before);
        assertEq(fusd.balanceOf(attacker), 0);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.MandateClosed.selector, key));
        vault.expire(key);
    }

    function test_twoMandatesKeepSeparateEscrows() public {
        bytes32 a = _register(_terms(1));
        bytes32 b = _register(_terms(2));
        vm.startPrank(manager);
        vault.pay(a, 1, MAX_FUSD);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.OverBudget.selector, 1, 0));
        vault.pay(a, 1, 1);
        vault.pay(b, 1, 1);
        vm.stopPrank();
        assertEq(vault.escrowOf(a), 0);
        assertEq(vault.escrowOf(b), MAX_FUSD - 1);
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_payNeverExceedsCaps(uint64 wh, uint64 amount) public {
        bytes32 key = _register(_terms(1));
        vm.prank(manager);
        if (wh == 0 || amount == 0) {
            vm.expectRevert(ImbangVault.ZeroAmount.selector);
        } else if (wh > MAX_WH) {
            vm.expectRevert(abi.encodeWithSelector(ImbangVault.OverWattHours.selector, wh, MAX_WH));
        } else if (amount > MAX_FUSD) {
            vm.expectRevert(abi.encodeWithSelector(ImbangVault.OverBudget.selector, amount, MAX_FUSD));
        }
        vault.pay(key, wh, amount);
        ImbangVault.Mandate memory m = vault.mandate(key);
        assertLe(m.paidFusd, MAX_FUSD);
        assertLe(m.usedWh, MAX_WH);
        assertEq(fusd.balanceOf(producer), m.paidFusd);
    }

    function testFuzz_anyChangedTermIsRefused(uint64 maxFusd, address payee) public {
        ImbangVault.Terms memory t = _terms(1);
        bytes memory sig = _sign(MANAGER_SEED, vault.mandateMessage(t));
        vm.assume(maxFusd != 0 && maxFusd != t.maxFusd);
        vm.assume(payee != address(0) && payee != manager);
        t.maxFusd = maxFusd;
        t.payee = payee;
        vm.expectRevert(abi.encodeWithSelector(Pqc.BadSignature.selector, manager));
        vault.registerMandate(t, sig);
    }

    function testFuzz_nonManagerCannotPay(address caller) public {
        vm.assume(caller != manager);
        bytes32 key = _register(_terms(1));
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(ImbangVault.NotManager.selector, caller));
        vault.pay(key, 1, 1);
    }

    // ---------------------------------------------------------------- helpers

    function _lower(address a) internal pure returns (string memory) {
        return vm.toLowercase(vm.toString(a));
    }

    function _contains(string memory hay, string memory needle) internal pure returns (bool) {
        bytes memory h = bytes(hay);
        bytes memory n = bytes(needle);
        if (n.length > h.length) return false;
        for (uint256 i; i + n.length <= h.length; i++) {
            bool ok = true;
            for (uint256 j; j < n.length; j++) {
                if (h[i + j] != n[j]) {
                    ok = false;
                    break;
                }
            }
            if (ok) return true;
        }
        return false;
    }
}
