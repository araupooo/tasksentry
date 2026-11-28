# TaskSentry — a post-quantum task-execution agent for QoreChain

**Build Before Q-Day · Category: Post-Quantum AI Agents · Level: Advanced (Track A, agents)**

A principal posts a task with its reward locked in escrow. An agent
negotiates (an explicit, auditable policy — not a black-box model call),
accepts, does the work, and proves completion with an **ML-DSA-87
signature** that the on-chain `TaskLedger` contract verifies itself through
QoreChain's `pqcVerify` precompile. A stolen secp256k1 key cannot claim a
reward, and a forged completion is refused on chain.

Built for the QoreChain **diana testnet only**. Test QOR has no value.
No mainnet anywhere in this repo.

## Why this, why now

- [FAKTA] NIST IR 8547 final (27 Oct 2026) deprecates quantum-vulnerable
  public-key algorithms after 2030 and disallows them after 2035.
  Agents that will still be moving money then need post-quantum
  authorisation today, not at migration time.
- [FAKTA] QoreChain is the chain that already enforces it: every native
  transaction carries a secp256k1 signature **plus** an ML-DSA-87
  signature (FIPS 204), and the EVM lane admits a transaction only from an
  account with a registered ML-DSA-87 key and an open authorisation window.
- [ANALISIS] The missing piece is the *agent* shape: a bill-payer (Workshop
  2) proves an agent can spend inside on-chain limits; an incident bot
  (BREAKGLASS) proves an agent can react. Neither proves *work done*.
  TaskSentry closes that gap: the completion itself — not just the payment —
  is post-quantum signed and verified on chain, so a task ledger can be
  audited after Q-Day the same way it is audited today.

## How it works

```
principal ──postTask(reward escrowed)──▶ TaskLedger (diana testnet, EVM 9800)
agent     ──negotiate (policy, off chain)──▶ ACCEPT / REJECT + reasons
agent     ──acceptTask()──▶ executes steps ──▶ signs completion (ML-DSA-87)
anyone    ──completeTask(taskId, resultHash, sig)──▶ pqcVerify on chain ──▶ reward released
```

1. **Post.** `postTask(intentHash, agent, deadline)` locks the reward in
   escrow. `intentHash` is `keccak256` of the canonical task description.
2. **Negotiate.** The agent runs an explicit policy (`POLICY` in
   `agent/tasksentry.mjs`): scope allowlist (`research`, `verify`,
   `summarise`, `monitor`), reward within the on-chain per-payment cap
   (1 QOR), reward ≥ estimated cost, deadline inside 1–72 h and longer
   than the estimated work. Every decision prints its reasons.
3. **Execute.** Each step hashes to a step hash; the result hash binds the
   intent hash and every step, so the on-chain record commits to exactly
   what was done.
4. **Prove.** The agent signs `completionMessage(taskId, resultHash,
   nonce)` — binding tag, chain id, ledger address, task, result and the
   agent's current nonce — with its chain-registered ML-DSA-87 key
   (4,627-byte signature). `completeTask` reads the agent's key from the
   chain registry, verifies with `pqcVerify` (precompile `0x0a01`), pays
   the escrowed reward, and increments the nonce so the signature works
   once. Anyone may submit the completion: what authorises it is the
   signature, not the sender.
5. **Refuse.** A forged signature reverts `BadPqcSignature`. A completion
   after the deadline reverts `DeadlinePassed`. The agent can decline
   (`rejectTask`, escrow refunded) and the principal can cancel an
   unaccepted task (`cancelTask`, escrow refunded).

The agent's spending is capped twice: here, a completion can only ever pay
the reward escrowed for that one task; and on the native lane, the agent's
authenticator link caps it at 1 QOR per payment and 3 QOR per day with a
24-hour expiry, revocable by the owner in one transaction (Workshop 2,
Part 2 pattern).

## What is verified, and how

| Check | Result | Where |
|---|---|---|
| Forge tests, `TaskLedger` (mock precompiles, same stub shape as Workshop 2's `QDayVault` test) | **14/14 pass** | `forge test` |
| Offline ML-DSA-87: key/sig sizes vs FIPS 204 (pk 2592, sk 4896, sig 4627), SDK sign → SDK verify, cross-check with `@noble/post-quantum`, tampered message refused, wrong-key signature refused, deterministic re-sign | **11/11 pass** | `node scripts/demo-offline.mjs` |
| Negotiation on demo tasks | 3 accept / 3 reject, each with reasons | `node agent/tasksentry.mjs negotiate agent/tasks.json` |
| Dry-run execution (no funds, no chain write) | 3 tasks completed, each with a 4,627-byte ML-DSA-87 signature verified locally | `node agent/tasksentry.mjs run agent/tasks.json --dry-run` |
| Live chain read, diana testnet | height 10,858,593; tx `BA9865E6…697923`, code 0, `pqc_hybrid_verify` event `algorithm_id=dilithium5, status=verified` | `TESTNET_LOG.md` |
| Live deploy + on-chain completion | **Not yet — needs faucet sign-in (browser). See "Try it on chain".** | `TESTNET_LOG.md` |

The forge tests verify the ledger logic against stub precompiles; the real
`pqcVerify` runs only on the testnet. That boundary is stated, not hidden:
see `TESTNET_LOG.md`.

## Quickstart (offline demo, no funds needed)

```bash
pnpm install
forge test                    # 14/14
node scripts/demo-offline.mjs # 11/11
node agent/tasksentry.mjs negotiate agent/tasks.json
node agent/tasksentry.mjs run agent/tasks.json --dry-run
```

Node 22+ required (repo tested on Node 24.22.1, Foundry 1.10.1).
`TMPDIR` must have room for Foundry downloads (the VM's `/tmp` is a
512 MB tmpfs — `export TMPDIR=$HOME/workspace/.tmp`).

## Try it on chain (needs faucet + EVM window — browser steps)

1. Create the throwaway accounts (testnet only, never a real wallet):
   ```bash
   node agent/tasksentry.mjs owner-init
   node agent/tasksentry.mjs init
   ```
   Keys land in `~/.config/tasksentry/*.env` (mode 600), never in the repo.
2. Fund them: sign in at <https://dashboard.qorechain.io/faucet> and claim
   100 QOR for the owner address and the gas wallet (once per 24 h per
   account and per address). Then:
   ```bash
   node agent/tasksentry.mjs register owner
   node agent/tasksentry.mjs register gas
   node agent/tasksentry.mjs link 1 3        # 1 QOR/payment, 3 QOR/day, 24 h
   node agent/tasksentry.mjs rules           # read back what the chain enforces
   ```
3. Open a scoped EVM window and deploy (same flow as Workshop 2, Part 1):
   ```bash
   # in the vault example's scripts/window.ts flow, or the SDK equivalent;
   # then:
   forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast
   export LEDGER_ADDRESS=0x...   # the deployed TaskLedger
   export PRIVATE_KEY=0x...      # the EVM sender (throwaway testnet key only)
   ```
4. Run the live demo:
   ```bash
   node agent/tasksentry.mjs post task-01
   node agent/tasksentry.mjs accept 0
   node agent/tasksentry.mjs complete 0 <result-hash>   # ML-DSA-87-signed, verified on chain
   node agent/tasksentry.mjs attack 0                   # forged signature: BLOCKED by the ledger
   node agent/tasksentry.mjs status 0
   node agent/tasksentry.mjs revoke                     # owner switches the agent off
   ```
5. Verify any transaction with the dashboard's Transaction inspector or:
   ```bash
   npx -y @qorechain/qore-cli pq status <tx hash>
   ```

## Files

| Path | What it is |
|---|---|
| `contracts/TaskLedger.sol` | The ledger: escrow, accept/reject/cancel, PQ-verified completion |
| `test/TaskLedger.t.sol` | 14 forge tests (mock precompiles) |
| `script/Deploy.s.sol` | Testnet deploy script |
| `agent/tasksentry.mjs` | The agent CLI (negotiate, run, post, accept, complete, attack, status + Workshop 2 account commands) |
| `agent/tasks.json` | 6 demo tasks (3 acceptable, 3 rejected — each for a different reason) |
| `scripts/demo-offline.mjs` | Offline ML-DSA-87 proof (11 checks) |
| `THREAT_MODEL.md` | What the ledger does and does not protect against |
| `AI_USAGE.md` | What AI wrote, what humans checked, what the kits provided |
| `TESTNET_LOG.md` | Every live-chain fact, with hashes and dates |
| `SUBMISSION.md` | Fest submission text + registration steps |

## Credits

Built on the official QoreChain kits and Workshop 2 examples
([`github.com/qorechain/build-before-qday`](https://github.com/qorechain/build-before-qday),
`workshop-2`): the `QDayVault` contract shape, the `agent.mjs` account/
authenticator flow, and the mock-precompile test pattern are adapted from
there, with the original Apache-2.0 licence kept. Crypto: `@qorechain/sdk`
0.14.0 (`pqcSign`/`pqcVerify`), `@noble/post-quantum` (independent
verification), `viem`, `@cosmjs/stargate`. See `AI_USAGE.md` for the full
attribution list — the fest rule is to credit every kit and library used.

## Limits (honest)

- The agent's "execution" in this demo is deterministic step-hashing, not
  live tool calls: the signing and ledger path is real, the work itself is
  a stand-in. A production deployment swaps `executeSteps` for real tools;
  the contract does not change.
- The negotiation policy is rules, not a model: that is a deliberate choice
  (an agent moving money must explain every decision), not a missing
  feature. An LLM can propose; the policy disposes, and the chain caps.
- Forge's `arbitrary-send-eth` lint warning on the escrow payout is
  intentional: the payout destination is always the task's recorded agent
  or principal, never caller-controlled.
- No mainnet, no real funds, no real keys: every key in the demo is a
  throwaway testnet key.

## Fest status

- Submitted to QoreChain Build Before Q-Day (Advanced, Post-Quantum AI Agents) — live on the diana testnet, demo video [`demo/tasksentry-demo.mp4`](demo/tasksentry-demo.mp4) (2:17). QoreChain Build GitHub App installed 28 Nov 2026.

