# TaskSentry — fest submission pack

## Project

- **Name:** TaskSentry — a post-quantum task-execution agent for QoreChain
- **Category:** Post-Quantum AI Agents
- **Level:** Advanced (Track A, agents)
- **Builder:** beelzebub (myoseoja) — solo
- **Email:** manukyuan@gmail.com
- **Repo:** (to be created) `https://github.com/araupooo/tasksentry`
- **Testnet address used:** agent `qor16yd6q90qfhx92jueg3juhxe9lt6960pj6kazpc`
  (gas wallet `qor1llwk49mzzaxvfxs6jmw409u0rz46ta63vv7nk5`; owner
  `qor1nu5w6984q0spyxeqf4zkvmthdjm8m2xt64gujn`)
- **Live on testnet (28 Nov 2026):** TaskLedger
  `0xd5B500A9fE253CcFef74a9b39074a33431348Ae8`, deploy tx
  `0x686ae7390e9375544bebfe01fe2451546eedf4faec8de0fb49b61222cd6fcac3`
  (block 10907561). Two tasks completed with ML-DSA-87 signatures:
  task 0 (0.8 QOR, complete tx `0xc350681521a48e0a8fc710aa4870a2f063b258034d296763251e773e89e7d2cc`)
  and task 1 (0.5 QOR, complete tx `0x465fef44dba880aa56053c4b3ebf66ba82921425dd0d5f39df2630d8bdca9b65`).
  A forged completion submitted on chain reverted:
  `0x8d2710c3e0aa55657ac129cbdf1784268a0115c44cb0ee25bb5c65ef44684c53`
  (block 10907611, status 0x0). Full tx table: `TESTNET_LOG.md` + `runs/txs.json`.
- **Deadline:** 2 Dec 2026, 23:59 UTC (3 Dec 06:59 WIB)

## Description (paste into the submission form)

> TaskSentry is a post-quantum task-execution agent on the QoreChain
> diana testnet. A principal posts a task with its reward locked in escrow
> in the TaskLedger contract; the agent negotiates against an explicit,
> auditable policy (scope allowlist, reward within the on-chain 1 QOR
> per-payment cap, reward above cost, deadline feasible), accepts, executes
> the steps, and proves completion with an ML-DSA-87 signature that the
> contract verifies itself through the pqcVerify precompile. A stolen
> secp256k1 key cannot claim a reward, a forged completion is refused on
> chain (`BadPqcSignature`), and every completion signature works once
> (per-agent nonce). Spending is capped twice: the ledger can only ever
> pay the reward escrowed for one task, and the agent's authenticator link
> caps it at 1 QOR per payment / 3 QOR per day, revocable in one
> transaction. Verified: 14/14 forge tests, 11/11 offline ML-DSA-87 checks
> (FIPS 204 sizes, SDK + @noble/post-quantum cross-verification), live
> negotiation (3 accept / 3 reject with reasons) and dry-run execution
> with 4,627-byte signatures verified locally. Testnet only; no mainnet,
> no real funds.

## Video (≤ 3 min — to record)

1. (0:00–0:30) The problem: agents will still move money after Q-Day;
   a classical key alone must never authorise a payment.
2. (0:30–1:15) `negotiate` + `run --dry-run`: 3 accept / 3 reject with
   reasons; ML-DSA-87 signatures verified locally.
3. (1:15–2:15) On chain: post → accept → complete (explorer shows the
   tx), then `attack` — forged signature BLOCKED by the ledger.
4. (2:15–3:00) The ledger code (one screen) + `forge test` 14/14 +
   `demo-offline` 11/11 + the threat model limits, stated honestly.

## Registration steps (browser — the only steps this build cannot do)

Registration at `https://build.qorechain.io` needs a live browser
(GitHub sign-in + X + QoreX connect). Exact steps:

1. Open `https://build.qorechain.io` → **Sign in with GitHub**
   (account `araupooo`).
2. Choose level **Advanced** (changeable later) and category
   **Post-Quantum AI Agents**.
3. Connect **X** (`@beelzebub`) and **QoreX** when prompted.
4. Create project **TaskSentry**, paste the description above, link the
   public repo `https://github.com/araupooo/tasksentry`, add the testnet
   address `qor16yd6q90qfhx92jueg3juhxe9lt6960pj6kazpc`, upload the
   ≤3-minute video.
5. Submit before **2 Dec 2026, 23:59 UTC**.

## Pre-registration steps (also browser)

1. **Faucet:** sign in at `https://dashboard.qorechain.io/faucet`,
   claim 100 QOR for the owner address (from `owner-init`) and the gas
   wallet `qor1llwk49mzzaxvfxs6jmw409u0rz46ta63vv7nk5` (once per 24 h per
   account and per address).
2. **GitHub repo:** create public repo `araupooo/tasksentry` (browser
   session — the App token cannot create repos) and push
   `~/workspace/qorechain/tasksentry/` (keys are gitignored; verify with
   `git status` before pushing — no `.env`, no `agent.env`).
3. **Deploy + live demo — DONE 28 Nov 2026** (terminal; see
   `TESTNET_LOG.md` for every tx hash): owner-init + register owner/gas/agent,
   link 1 3, EVM windows opened, TaskLedger deployed at
   `0xd5B500A9fE253CcFef74a9b39074a33431348Ae8`, post → accept →
   complete for task-01 and task-02, forged completion submitted on chain
   and reverted. Commands used:
   ```bash
   cd ~/workspace/qorechain/tasksentry
   node agent/tasksentry.mjs register owner
   node agent/tasksentry.mjs register gas
   node agent/tasksentry.mjs link 1 3
   # open a scoped EVM window (scripts/ops.mjs window-open), then:
   forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast
   export LEDGER_ADDRESS=0xd5B500A9fE253CcFef74a9b39074a33431348Ae8
   export PRIVATE_KEY=0x...      # throwaway testnet key only
   node agent/tasksentry.mjs post task-01
   node agent/tasksentry.mjs accept 0
   node agent/tasksentry.mjs complete 0 <result-hash from the run output>
   node agent/tasksentry.mjs attack 0
   node agent/tasksentry.mjs status 0
   ```
   Record every tx hash in `TESTNET_LOG.md` before submitting.
