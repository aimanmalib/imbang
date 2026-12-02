// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Base} from "./mocks/Base.sol";
import {MockFusd} from "./mocks/MockFusd.sol";
import {MockMentari} from "./mocks/MockMentari.sol";
import {MockPqc} from "./mocks/MockPqc.sol";
import {ImbangVault} from "../src/ImbangVault.sol";

/// Drives the vault with random pays, reports, closes and time jumps from the manager, the agent and an outsider.
contract VaultHandler is Test {
    ImbangVault internal vault;
    MockFusd internal fusd;
    MockMentari internal mentari;
    MockPqc internal keys = MockPqc(0x0000000000000000000000000000000000000a02);
    address internal manager;
    address internal agent;
    address internal attacker;
    bytes32[] public keysList;
    uint256 internal agentSeed;
    mapping(bytes32 => uint256) public paidAfterClose;
    uint256 public paysOk;
    uint256 public reportsOk;

    constructor(
        ImbangVault v,
        MockFusd f,
        MockMentari m,
        address man,
        address ag,
        address att,
        bytes32[] memory ks,
        uint256 seed
    ) {
        vault = v;
        fusd = f;
        mentari = m;
        manager = man;
        agent = ag;
        attacker = att;
        keysList = ks;
        agentSeed = seed;
    }

    function keysCount() external view returns (uint256) {
        return keysList.length;
    }

    function pay(uint256 k, uint64 wh, uint64 amount, bool asAttacker) external {
        bytes32 key = keysList[k % keysList.length];
        wh = uint64(bound(wh, 0, 2500));
        amount = uint64(bound(amount, 0, 1_500_000));
        bool closed = vault.mandate(key).closed;
        vm.prank(asAttacker ? attacker : manager);
        try vault.pay(key, wh, amount) {
            if (closed) paidAfterClose[key] += amount;
            paysOk++;
        } catch {}
    }

    function report(uint256 k) external {
        bytes32 key = keysList[k % keysList.length];
        ImbangVault.Mandate memory m = vault.mandate(key);
        if (m.usedWh == 0 || m.closed) return;
        uint256 n = mentari.retireAs(agent, m.usedWh);
        bytes memory sig = keys.sign(_pubkey(agentSeed), vault.reportMessage(key, n));
        vm.prank(agent);
        try vault.report(key, n, sig) {
            reportsOk++;
        } catch {}
    }

    function close(uint256 k) external {
        bytes32 key = keysList[k % keysList.length];
        vm.prank(manager);
        try vault.close(key) {} catch {}
    }

    function expire(uint256 k) external {
        bytes32 key = keysList[k % keysList.length];
        try vault.expire(key) {} catch {}
    }

    function warp(uint32 secs) external {
        vm.warp(block.timestamp + bound(secs, 0, 10 days));
    }

    function _pubkey(uint256 seed) internal pure returns (bytes memory k) {
        k = new bytes(2592);
        for (uint256 i; i < 2592; i += 32) {
            bytes32 w = keccak256(abi.encode(seed, i));
            for (uint256 j; j < 32 && i + j < 2592; ++j) {
                k[i + j] = w[j];
            }
        }
    }
}

contract ImbangInvariantTest is Base {
    VaultHandler internal handler;
    uint256 internal startBalance;

    function setUp() public override {
        super.setUp();
        bytes32[] memory ks = new bytes32[](3);
        for (uint64 i; i < 3; i++) {
            ks[i] = _register(_terms(i + 1));
        }
        startBalance = fusd.balanceOf(manager) + fusd.balanceOf(address(vault));
        handler = new VaultHandler(vault, fusd, mentari, manager, agent, attacker, ks, AGENT_SEED);
        targetContract(address(handler));
    }

    /// Every fUSD that left the manager is either paid to the producer or held in escrow for an open mandate, the
    /// vault holds exactly the open escrow, nothing ever exceeds the mandates' caps, and the attacker gets nothing.
    function invariant_fusdOnlyToProducerWithinCaps() public view {
        uint256 paid;
        uint256 escrow;
        for (uint256 i; i < handler.keysCount(); i++) {
            bytes32 key = handler.keysList(i);
            ImbangVault.Mandate memory m = vault.mandate(key);
            assertLe(m.paidFusd, m.terms.maxFusd);
            assertLe(m.usedWh, m.terms.maxWh);
            paid += m.paidFusd;
            escrow += vault.escrowOf(key);
        }
        assertEq(fusd.balanceOf(producer), paid);
        assertEq(fusd.balanceOf(address(vault)), escrow);
        assertEq(startBalance - fusd.balanceOf(manager), paid + escrow);
        assertEq(fusd.balanceOf(attacker), 0);
    }

    /// The handler's pay and report paths can succeed, so the invariants above are not checked on reverts only.
    function test_handlerReachesPayAndReport() public {
        handler.pay(0, 500, 250_000, false);
        handler.report(0);
        assertEq(handler.paysOk(), 1);
        assertEq(handler.reportsOk(), 1);
        invariant_fusdOnlyToProducerWithinCaps();
        invariant_closedMeansClosed();
    }

    /// Nothing is paid under a closed mandate, and a closed mandate with a retirement points to the agent's one.
    function invariant_closedMeansClosed() public view {
        for (uint256 i; i < handler.keysCount(); i++) {
            bytes32 key = handler.keysList(i);
            assertEq(handler.paidAfterClose(key), 0);
            ImbangVault.Mandate memory m = vault.mandate(key);
            if (m.retirement != 0) {
                assertTrue(m.closed);
                assertEq(vault.retirementUsedBy(m.retirement), key);
                assertEq(mentari.retirement(m.retirement).holder, agent);
                assertEq(mentari.retirement(m.retirement).wh, m.usedWh);
            }
        }
    }
}
