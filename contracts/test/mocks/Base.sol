// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockPqc} from "./MockPqc.sol";
import {MockFusd} from "./MockFusd.sol";
import {MockMentari} from "./MockMentari.sol";
import {ImbangVault} from "../../src/ImbangVault.sol";

/// Installs the PQC mocks at the precompile addresses (pattern from Mentari's QoreTest) and a vault.
abstract contract Base is Test {
    address internal constant VERIFY_ADDR = 0x0000000000000000000000000000000000000a01;
    address internal constant KEYS_ADDR = 0x0000000000000000000000000000000000000a02;
    MockPqc internal keys = MockPqc(KEYS_ADDR);

    MockFusd internal fusd;
    MockMentari internal mentari;
    ImbangVault internal vault;

    address internal manager = makeAddr("manager");
    address internal agent = makeAddr("agent");
    address internal producer = makeAddr("producer");
    address internal attacker = makeAddr("attacker");
    uint256 internal constant MANAGER_SEED = 1;
    uint256 internal constant AGENT_SEED = 2;
    uint64 internal constant MAX_WH = 2000;
    uint64 internal constant MAX_FUSD = 1_000_000; // 1 fUSD

    function setUp() public virtual {
        vm.warp(1_796_169_600); // 2 Dec 2026 00:00 UTC
        address pqc = address(new MockPqc());
        vm.etch(VERIFY_ADDR, pqc.code);
        vm.etch(KEYS_ADDR, pqc.code);
        fusd = new MockFusd();
        mentari = new MockMentari();
        vault = new ImbangVault(address(fusd), address(mentari), "qorechain-diana");
        keys.setKey(manager, true, 1, _pubkey(MANAGER_SEED), true);
        keys.setKey(agent, true, 1, _pubkey(AGENT_SEED), true);
        fusd.mint(manager, 100_000_000);
        vm.prank(manager);
        fusd.approve(address(vault), type(uint256).max);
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

    function _sign(uint256 seed, bytes memory message) internal view returns (bytes memory) {
        return keys.sign(_pubkey(seed), message);
    }

    function _terms(uint64 id) internal view returns (ImbangVault.Terms memory) {
        return ImbangVault.Terms({
            manager: manager,
            agent: agent,
            payee: producer,
            maxWh: MAX_WH,
            maxFusd: MAX_FUSD,
            until: uint64(block.timestamp + 30 days),
            id: id,
            building: "Menara Sasa, Kuala Lumpur"
        });
    }

    function _register(ImbangVault.Terms memory t) internal returns (bytes32) {
        return vault.registerMandate(t, _sign(MANAGER_SEED, vault.mandateMessage(t)));
    }
}
