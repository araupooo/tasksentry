// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TaskLedger} from "../contracts/TaskLedger.sol";

/// Stand-ins for the QoreChain precompiles on Foundry's local EVM, which has
/// none. The real ones run on the diana testnet (see README, "Try it on
/// chain"). A signature counts as valid here when it equals
/// keccak256("ok", key, message) — the same stub shape as Workshop 2's
/// QDayVault test, so the ledger logic (not the lattice) is what is tested:
/// a wrong signature, a replayed signature, a signature for another task or
/// another result must all be refused. Real ML-DSA-87 sign/verify is proven
/// off chain in scripts/demo-offline.mjs and on chain by the pqcVerify
/// precompile at deploy time.
contract MockPqc {
    bool public registered = true;
    bool public proven = true;
    bytes public key = hex"c0ffee";

    function set(bool registered_, bool proven_) external {
        registered = registered_;
        proven = proven_;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external pure returns (bool)
    {
        return keccak256(signature) == keccak256(abi.encodePacked(keccak256(abi.encodePacked("ok", pubkey, message))));
    }

    function pqcKeyStatus(address) external view returns (bool, uint8, bytes memory, bool) {
        return (registered, 1, registered ? key : bytes(""), proven);
    }
}

contract TaskLedgerTest is Test {
    address constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant PQC_KEYS = 0x0000000000000000000000000000000000000a02;

    TaskLedger ledger;
    MockPqc keys;
    address principal = makeAddr("principal");
    address agent = makeAddr("agent");
    address payable agentPayable = payable(agent);
    bytes32 intentHash = keccak256("task: verify the Q-Day counter deployment");
    bytes32 resultHash = keccak256("result: counter reads 42, tx verified");

    function setUp() public {
        MockPqc impl = new MockPqc();
        vm.etch(PQC_VERIFY, address(impl).code);
        vm.etch(PQC_KEYS, address(impl).code);
        keys = MockPqc(PQC_KEYS);
        vm.store(PQC_KEYS, bytes32(uint256(0)), bytes32(uint256(0x0101))); // registered = proven = true
        vm.store(PQC_KEYS, bytes32(uint256(1)), bytes32(hex"c0ffee0000000000000000000000000000000000000000000000000000000006"));
        ledger = new TaskLedger();
        vm.deal(principal, 10 ether);
    }

    function postAndAccept(uint256 reward) internal returns (uint256 taskId) {
        vm.prank(principal);
        taskId = ledger.postTask{value: reward}(intentHash, agent, block.timestamp + 1 days);
        vm.prank(agent);
        ledger.acceptTask(taskId);
    }

    function sign(uint256 taskId, bytes32 result, uint256 n) internal view returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encodePacked("ok", hex"c0ffee", ledger.completionMessage(taskId, result, n))));
    }

    function test_postTaskEscrowsReward() public {
        vm.prank(principal);
        uint256 id = ledger.postTask{value: 1 ether}(intentHash, agent, block.timestamp + 1 days);
        assertEq(id, 0);
        assertEq(address(ledger).balance, 1 ether);
        (address p, address a,,,, TaskLedger.Status s,) = ledger.tasks(0);
        assertEq(p, principal);
        assertEq(a, agent);
        assertEq(uint(s), uint(TaskLedger.Status.Posted));
    }

    function test_postTaskRevertsOnZeroReward() public {
        vm.prank(principal);
        vm.expectRevert(TaskLedger.ZeroReward.selector);
        ledger.postTask(intentHash, agent, block.timestamp + 1 days);
    }

    function test_postTaskRevertsOnPastDeadline() public {
        vm.prank(principal);
        vm.expectRevert(TaskLedger.PastDeadline.selector);
        ledger.postTask{value: 1 ether}(intentHash, agent, block.timestamp - 1);
    }

    function test_acceptTaskOnlyByAgent() public {
        vm.prank(principal);
        uint256 id = ledger.postTask{value: 1 ether}(intentHash, agent, block.timestamp + 1 days);
        vm.prank(principal);
        vm.expectRevert(TaskLedger.NotAgent.selector);
        ledger.acceptTask(id);
        vm.prank(agent);
        ledger.acceptTask(id);
        (,,,,, TaskLedger.Status s,) = ledger.tasks(id);
        assertEq(uint(s), uint(TaskLedger.Status.Accepted));
    }

    function test_completeTaskPaysRewardOnValidSignature() public {
        uint256 id = postAndAccept(1 ether);
        ledger.completeTask(id, resultHash, sign(id, resultHash, 0));
        assertEq(agentPayable.balance, 1 ether);
        assertEq(ledger.agentNonce(agent), 1);
        (,,,,, TaskLedger.Status s, bytes32 r) = ledger.tasks(id);
        assertEq(uint(s), uint(TaskLedger.Status.Completed));
        assertEq(r, resultHash);
    }

    function test_anyoneMaySubmitTheSignedCompletion() public {
        uint256 id = postAndAccept(1 ether);
        vm.prank(makeAddr("relayer"));
        ledger.completeTask(id, resultHash, sign(id, resultHash, 0));
        assertEq(agentPayable.balance, 1 ether);
    }

    function test_revertsOnForgedSignature() public {
        uint256 id = postAndAccept(1 ether);
        vm.expectRevert(TaskLedger.BadPqcSignature.selector);
        ledger.completeTask(id, resultHash, hex"deadbeef");
        assertEq(agentPayable.balance, 0);
    }

    function test_signatureIsBoundToTaskAndResult() public {
        uint256 id = postAndAccept(1 ether);
        bytes memory sig = sign(id, resultHash, 0);
        vm.expectRevert(TaskLedger.BadPqcSignature.selector);
        ledger.completeTask(id, keccak256("different result"), sig);
        uint256 id2 = postAndAccept(1 ether);
        vm.expectRevert(TaskLedger.BadPqcSignature.selector);
        ledger.completeTask(id2, resultHash, sig);
    }

    function test_completionSignatureWorksOnce() public {
        uint256 id = postAndAccept(1 ether);
        bytes memory sig = sign(id, resultHash, 0);
        ledger.completeTask(id, resultHash, sig);
        uint256 id2 = postAndAccept(1 ether);
        // Same bytes, new task, nonce now 1: the message changed, so the old
        // signature must fail even though the task is fresh.
        vm.expectRevert(TaskLedger.BadPqcSignature.selector);
        ledger.completeTask(id2, resultHash, sig);
    }

    function test_rejectsCompletionAfterDeadline() public {
        uint256 id = postAndAccept(1 ether);
        vm.warp(block.timestamp + 2 days);
        bytes memory sig = sign(id, resultHash, 0); // sign first: expectRevert applies to the next call
        vm.expectRevert(TaskLedger.DeadlinePassed.selector);
        ledger.completeTask(id, resultHash, sig);
    }

    function test_rejectTaskRefundsPrincipal() public {
        vm.prank(principal);
        uint256 id = ledger.postTask{value: 1 ether}(intentHash, agent, block.timestamp + 1 days);
        uint256 before = principal.balance;
        vm.prank(agent);
        ledger.rejectTask(id);
        assertEq(principal.balance, before + 1 ether);
        (,,,,, TaskLedger.Status s,) = ledger.tasks(id);
        assertEq(uint(s), uint(TaskLedger.Status.Rejected));
    }

    function test_cancelTaskRefundsPrincipal() public {
        vm.prank(principal);
        uint256 id = ledger.postTask{value: 1 ether}(intentHash, agent, block.timestamp + 1 days);
        uint256 before = principal.balance;
        vm.prank(principal);
        ledger.cancelTask(id);
        assertEq(principal.balance, before + 1 ether);
    }

    function test_revertsWhenAgentHasNoKey() public {
        uint256 id = postAndAccept(1 ether);
        vm.store(PQC_KEYS, bytes32(uint256(0)), bytes32(uint256(0x0100))); // registered = false
        bytes memory sig = sign(id, resultHash, 0); // sign first: expectRevert applies to the next call
        vm.expectRevert(TaskLedger.AgentKeyNotRegistered.selector);
        ledger.completeTask(id, resultHash, sig);
    }

    function test_revertsWhenKeyWasNotProven() public {
        uint256 id = postAndAccept(1 ether);
        vm.store(PQC_KEYS, bytes32(uint256(0)), bytes32(uint256(0x0001))); // proven = false
        bytes memory sig = sign(id, resultHash, 0); // sign first: expectRevert applies to the next call
        vm.expectRevert(TaskLedger.AgentKeyNotProven.selector);
        ledger.completeTask(id, resultHash, sig);
    }
}
