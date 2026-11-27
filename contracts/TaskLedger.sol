// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// QoreChain precompiles (active on the qorechain-diana testnet).
interface IQorePQC {
    /// ML-DSA-87 (FIPS 204) verification: 2592-byte key, 4627-byte signature.
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external view returns (bool valid);

    /// The ML-DSA-87 key an account registered on chain.
    function pqcKeyStatus(address account)
        external view returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}

/// @title TaskLedger
/// @notice The on-chain ledger for TaskSentry, a post-quantum task-execution
/// agent. A principal posts a task with its reward locked in escrow. The
/// agent negotiates off chain (see agent/tasksentry.mjs: an explicit,
/// auditable policy, not a black-box model call), accepts, does the work,
/// then proves completion with an ML-DSA-87 signature from its own
/// chain-registered post-quantum key.
///
/// The signature — not the sender — authorises payment. Anyone may submit
/// the completion (a relayer, the principal, the agent itself). A stolen
/// secp256k1 key alone cannot claim a reward: it cannot produce the second
/// signature, and the contract checks it itself through the pqcVerify
/// precompile. The same property that makes QDayVault survive a leaked key
/// (Workshop 2, Part 1) is what makes a task payment survive a leaked agent
/// server: the completion is only worth something when the ML-DSA-87 key
/// signed it.
///
/// The agent's spending power is capped twice: here, a completion can only
/// ever pay the reward the principal escrowed for that one task; and on the
/// native lane, the agent's authenticator link caps it at 1 QOR per payment
/// and 3 QOR per day (Workshop 2, Part 2), revocable by the owner in one
/// transaction.
contract TaskLedger {
    IQorePQC internal constant PQC_VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);
    IQorePQC internal constant PQC_KEYS = IQorePQC(0x0000000000000000000000000000000000000a02);

    enum Status { Posted, Accepted, Completed, Rejected, Cancelled }

    struct Task {
        address principal;
        address agent;
        bytes32 intentHash; // keccak256 of the canonical task description
        uint256 reward; // test QOR (wei units on the EVM lane), held in escrow
        uint256 deadline; // unix timestamp; completion after this is refused
        Status status;
        bytes32 resultHash; // keccak256 of the canonical result, set on completion
    }

    Task[] public tasks;

    /// Replay protection: one nonce per agent, incremented on every
    /// verified completion, so a completion signature works once.
    mapping(address => uint256) public agentNonce;

    event TaskPosted(uint256 indexed taskId, address indexed principal, address indexed agent, bytes32 intentHash, uint256 reward, uint256 deadline);
    event TaskAccepted(uint256 indexed taskId, address indexed agent);
    event TaskCompleted(uint256 indexed taskId, address indexed agent, bytes32 resultHash, uint256 nonce);
    event TaskRejected(uint256 indexed taskId, address indexed agent);
    event TaskCancelled(uint256 indexed taskId, address indexed principal);

    error AgentKeyNotRegistered();
    error AgentKeyNotProven();
    error BadPqcSignature();
    error NotAgent();
    error NotPrincipal();
    error WrongStatus();
    error PastDeadline();
    error DeadlinePassed();
    error TransferFailed();
    error ZeroReward();

    /// @notice Post a task. The reward is escrowed in this call.
    function postTask(bytes32 intentHash, address agent, uint256 deadline) external payable returns (uint256 taskId) {
        if (msg.value == 0) revert ZeroReward();
        if (deadline <= block.timestamp) revert PastDeadline();
        taskId = tasks.length;
        tasks.push(Task({
            principal: msg.sender,
            agent: agent,
            intentHash: intentHash,
            reward: msg.value,
            deadline: deadline,
            status: Status.Posted,
            resultHash: bytes32(0)
        }));
        emit TaskPosted(taskId, msg.sender, agent, intentHash, msg.value, deadline);
    }

    /// @notice The assigned agent accepts the task (the on-chain half of the
    /// negotiation; the off-chain half is the policy in agent/tasksentry.mjs).
    function acceptTask(uint256 taskId) external {
        Task storage t = tasks[taskId];
        if (msg.sender != t.agent) revert NotAgent();
        if (t.status != Status.Posted) revert WrongStatus();
        if (block.timestamp > t.deadline) revert DeadlinePassed();
        t.status = Status.Accepted;
        emit TaskAccepted(taskId, msg.sender);
    }

    /// @notice The assigned agent declines; the escrow returns to the principal.
    function rejectTask(uint256 taskId) external {
        Task storage t = tasks[taskId];
        if (msg.sender != t.agent) revert NotAgent();
        if (t.status != Status.Posted) revert WrongStatus();
        t.status = Status.Rejected;
        emit TaskRejected(taskId, msg.sender);
        _pay(t.principal, t.reward);
    }

    /// @notice The principal cancels an unaccepted task; the escrow returns.
    function cancelTask(uint256 taskId) external {
        Task storage t = tasks[taskId];
        if (msg.sender != t.principal) revert NotPrincipal();
        if (t.status != Status.Posted) revert WrongStatus();
        t.status = Status.Cancelled;
        emit TaskCancelled(taskId, msg.sender);
        _pay(t.principal, t.reward);
    }

    /// The exact bytes the agent signs for a completion. Binds a fixed tag,
    /// the chain id, this ledger, the task, the result hash and the agent's
    /// current nonce, so a signature works for one completion, on one task,
    /// on one ledger, on one chain, once.
    function completionMessage(uint256 taskId, bytes32 resultHash, uint256 nonce_) public view returns (bytes memory) {
        return abi.encodePacked("TaskSentry:complete:v1", block.chainid, address(this), taskId, resultHash, nonce_);
    }

    /// @notice Record a verified completion and release the escrowed reward
    /// to the agent. Anyone may submit: what authorises it is the agent's
    /// ML-DSA-87 signature, verified here against the key the agent
    /// registered on chain.
    function completeTask(uint256 taskId, bytes32 resultHash, bytes calldata mldsaSignature) external {
        Task storage t = tasks[taskId];
        if (t.status != Status.Accepted) revert WrongStatus();
        if (block.timestamp > t.deadline) revert DeadlinePassed();

        (bool registered,, bytes memory pubkey, bool proven) = PQC_KEYS.pqcKeyStatus(t.agent);
        if (!registered || pubkey.length == 0) revert AgentKeyNotRegistered();
        if (!proven) revert AgentKeyNotProven();

        uint256 n = agentNonce[t.agent];
        if (!PQC_VERIFY.pqcVerify(pubkey, mldsaSignature, completionMessage(taskId, resultHash, n))) revert BadPqcSignature();

        agentNonce[t.agent] = n + 1;
        t.status = Status.Completed;
        t.resultHash = resultHash;
        emit TaskCompleted(taskId, t.agent, resultHash, n);
        _pay(t.agent, t.reward);
    }

    function taskCount() external view returns (uint256) {
        return tasks.length;
    }

    function _pay(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
