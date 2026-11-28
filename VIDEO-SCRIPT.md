# TaskSentry — demo video script (≤ 3:00)

Target: one unattended screen recording, narration in English, no music,
no facecam. Record after the faucet claim + deploy succeed (see
SUBMISSION.md §"Deploy + live demo"). If the faucet is still pending,
record sections 1, 2 and 4 first; section 3 is recorded once the ledger
is live on chain — do NOT fake the on-chain part.

## 0:00–0:30 — The problem (screen: README threat model, one slide)

Narration:
"After Q-Day, a stolen classical key is enough to move money. Most agents
today sign payments with secp256k1 alone — so one leaked key drains the
account. TaskSentry fixes that: every payment needs a post-quantum
signature as well, verified on chain by the contract itself."

On screen: THREAT_MODEL.md open, highlight "stolen secp256k1 key cannot
claim a reward".

## 0:30–1:15 — Negotiate + dry-run (terminal, `agent/tasksentry.mjs`)

Commands (run live, no edits):
```
node agent/tasksentry.mjs negotiate
node agent/tasksentry.mjs run --dry-run
```
Narration:
"The principal posts a task with its reward locked in escrow. The agent
negotiates against an explicit policy — scope, reward cap, deadline —
and here it accepts three tasks and rejects three, each with a reason.
Execution is proven with an ML-DSA-87 signature, 4,627 bytes, verified
locally before anything touches the chain."

On screen: 3 accept / 3 reject lines with reasons; the local
signature-verification output.

## 1:15–2:15 — On chain (terminal + explorer)

Commands (run live, ledger address from TESTNET_LOG.md):
```
forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast
node agent/tasksentry.mjs post task-01
node agent/tasksentry.mjs accept 0
node agent/tasksentry.mjs complete 0 <result-hash>
node agent/tasksentry.mjs attack 0
```
Narration:
"Same flow, live on the QoreChain Diana testnet. Post, accept, complete —
the explorer shows each transaction. Then the attack: a forged completion
signature, signed with the stolen classical key only. The ledger refuses
it on chain — BadPqcSignature — and the escrow stays locked."

On screen: the explorer transaction pages for post / accept / complete,
then the `attack` output showing the refusal. Show the tx hashes on
screen long enough to read (≥3 s each).

## 2:15–3:00 — The code + the honest limits (editor + terminal)

Commands:
```
forge test        # expect 14/14
node agent/demo-offline.mjs   # expect 11/11 ML-DSA-87 checks
```
Narration:
"The ledger is one contract, about a hundred lines of policy: the reward
is escrowed per task, the agent can only ever be paid from that escrow,
and its spending link caps it at one QOR per payment, three per day,
revocable in one transaction. Fourteen forge tests pass, eleven offline
ML-DSA checks pass. Honest limits: this is testnet only, the demo runs
against a mock task executor, and the agent negotiates from a fixed
policy file — it does not yet learn new policies. TaskSentry on
QoreChain — post-quantum payments, verified on chain."

On screen: TaskLedger.sol (one screen), `forge test` 14/14,
`demo-offline` 11/11, then the repo URL
https://github.com/araupooo/tasksentry.

## Recording checklist

- [ ] Faucet claimed (100 QOR, owner + gas wallet) — parent's browser step.
- [ ] `register owner` + `register gas` + `link 1 3` done; ledger deployed;
      all tx hashes recorded in TESTNET_LOG.md.
- [ ] Terminal font ≥ 16 pt, window 1280×800, no notifications on screen.
- [ ] One continuous take per section; cut between sections only.
- [ ] Final file ≤ 3:00, upload where the submission form asks, link it
      in SUBMISSION.md + the build.qorechain.io project page.
