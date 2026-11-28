# TaskSentry — testnet log

Every live-chain fact in this file was read from a public QoreChain
endpoint on 27–28 Nov 2026. Nothing here is a local simulation: local
results are labelled as such. No mainnet, no real value.

## Chain identity

- [FAKTA] Testnet `qorechain-diana`, EVM chain ID 9800.
  RPC `https://rpc-testnet.qore.host`, REST `https://api-testnet.qore.host`,
  EVM `https://evm-testnet.qore.host`, explorer `https://explore.qore.network`.
  (Docs: `docs.qorechain.io/build-before-qday/workshop-1`, read 27 Nov 2026.)
- [FAKTA] RPC reachable 27 Nov 2026 ~23:10 WIB: latest block height
  10,858,126, network `qorechain-diana`, app `qorechain`, Tendermint
  0.38.26. (`curl https://rpc-testnet.qore.host/status`.)
- [FAKTA] Latest height 10,858,590 at ~00:40 WIB 28 Nov 2026.

## A real hybrid verification on chain

- [FAKTA] Block 10,858,593, tx
  `BA9865E6B4644443641F7E866B11FC612523340CABB9986FE751191E4D697923`,
  code 0, carries a `pqc_hybrid_verify` event:
  `address=qor1zqaquhf6muvmzql8lzrd300fem4p034m25phhp`,
  `algorithm_id=dilithium5`, `status=verified`.
  Read from `https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=tx.height=10858593`,
  28 Nov 2026 ~00:40 WIB. Explorer:
  `https://explore.qore.network/tx/BA9865E6B4644443641F7E866B11FC612523340CABB9986FE751191E4D697923`
  (switch to Testnet).

## Agent accounts (throwaway testnet keys, generated 28 Nov ~00:20 WIB)

- [FAKTA] Agent account `qor16yd6q90qfhx92jueg3juhxe9lt6960pj6kazpc`,
  EVM twin `0xd11ba015e04Dcc554B994465Cb9b25FAF45d3C32`
  (derived locally by the SDK, 28 Nov ~00:50 WIB).
  Gas wallet `qor1llwk49mzzaxvfxs6jmw409u0rz46ta63vv7nk5`.
  Keys live in `~/.config/tasksentry/agent.env` (mode 600), never in the
  repo, never printed. No funds, no key registration yet.
- [FAKTA] REST query for the agent account returns `code 5: account
  qor16yd6q90qfhx92jueg3juhxe9lt6960pj6kazpc not found`, balance `[]`
  (28 Nov ~00:40 WIB). Expected: the account has never been funded or
  registered — it exists only locally until the faucet funds it.
- Note: agent EVM twin recorded 28 Nov ~00:50 WIB:
  `0xd11ba015e04Dcc554B994465Cb9b25FAF45d3C32` (re-derivable any time
  with `node agent/tasksentry.mjs whoami` + SDK derivation).

## Local verification (not chain evidence — labelled as such)

- [FAKTA, local] `forge test`: 14/14 pass, 28 Nov ~00:00 WIB
  (Foundry 1.10.1, solc 0.8.24). Mock precompiles only — the ledger logic
  is proven; the real `pqcVerify` is not.
- [FAKTA, local] `node scripts/demo-offline.mjs`: 11/11 pass
  (ML-DSA-87 sizes pk 2592 / sk 4896 / sig 4627 per FIPS 204; SDK sign →
  SDK verify; `@noble/post-quantum` cross-verification; tampered message
  and wrong-key signatures refused in both libraries).
- [FAKTA, local] `negotiate agent/tasks.json`: 3 accept / 3 reject with
  reasons (task-04 over the 1 QOR cap; task-05 scope `trade` not
  allowlisted; task-06 reward below cost).
- [FAKTA, local] `run agent/tasks.json --dry-run`: 3 tasks executed,
  each with a 4,627-byte ML-DSA-87 signature verified locally. Nothing
  submitted, nothing spent.

## Live run — deploy + demo (28 Nov 2026 ~18:40–18:50 WIB)

All hashes below were read back from the chain (REST for Cosmos txs,
EVM RPC receipts for EVM txs) and are listed in `runs/txs.json`;
verbatim stdout is in `runs/live-demo-20261128-1845.txt`.

### Accounts (throwaway testnet keys)

- [FAKTA] Owner account created at deploy time (owner.env was missing —
  `owner-init` had never run during the build): `qor1nu5w6984q0spyxeqf4zkvmthdjm8m2xt64gujn`,
  EVM twin `0x9f28ED14F503E0121B204d45666D776CB67Da8Cb`. Funded 2 QOR
  from the gas wallet (send tx `1D2B0ECD…`, height 10907495, code 0).
  Deviation from the original plan: the faucet was claimed for the gas
  wallet only, so the owner was funded from the gas wallet instead.
  The on-chain principal of posted tasks is the gas wallet's EVM address
  (`0xfFDd6A97…`) — the CLI's `post` sends from the EVM sender and only
  logs the owner address. Keys in `~/.config/tasksentry/*.env` (mode 600).
- [FAKTA] Faucet claim (parent, verified via REST): 100 QOR to the gas
  wallet, tx `C993B6DCAC1A93CE68EE91A88C997DB7D0CC497889C9EA7261555B0A266975EB`,
  height 10907312, code 0. Gas wallet also holds 1000 fUSD + 0.5 fETH +
  0.02 fBTC from the faucet.
- [FAKTA] ML-DSA-87 keys registered on chain (all code 0): gas
  `DEE1D737…` (height 10907486), owner `E513FA8F…` (10907501), agent
  `7BDB0C96…` (10907506). Funding sends: gas → agent 5 QOR `2757724C…`
  (10907491), gas → owner 2 QOR `1D2B0ECD…` (10907495).
- [FAKTA] Authenticator link: owner linked the agent, 1 QOR/payment,
  3 QOR/day, 24 h, tx `7F7AEB35…` (height 10907512, code 0,
  `pqc_hybrid_verify` event: verified). Read-back (`rules`): rule
  "tasksentry" on, agent key linked, expires 2026-11-29T11:39Z.
  Balances at link time: owner 1.76 QOR, gas wallet 92.68 QOR.
- [FAKTA] EVM windows (hybrid-signed `openEvmWindowMsg`, 600 blocks):
  round 1 gas `998707E7…` (10907529) + agent `4313BA02…` (10907533);
  round 2 gas `1C3E7E5E…` (10907598) + agent `5DE958CC…` (hash from the
  broadcast result — the REST tx query returned nothing for it at check
  time; the window's existence is proven by the successful accept-1 tx
  that required it and by `window-status` showing it LIVE with 1 tx left).

### Deploy

- [FAKTA] TaskLedger deployed at `0xd5B500A9fE253CcFef74a9b39074a33431348Ae8`,
  deploy tx `0x686ae7390e9375544bebfe01fe2451546eedf4faec8de0fb49b61222cd6fcac3`,
  block 10907561, status 0x1, gas used 1,470,069. Deployer: gas wallet
  EVM `0xfFDd6A97…`. `forge test` re-run before deploy: 14/14 pass.

### Demo — task 0 (task-01, 0.8 QOR) and task 1 (task-02, 0.5 QOR)

- [FAKTA] post task-01: tx `0x78245bd6…989a0b5`, block 10907569,
  status 0x1. accept task 0: tx `0xb4b0924f…514ec`, block 10907573,
  status 0x1. complete task 0 (ML-DSA-87 sig 4,627 bytes, nonce 0):
  tx `0xc3506815…e7d2cc`, block 10907575, status 0x1.
- [FAKTA] post task-02: tx `0x9b9ec12c…622a5b7`, block 10907606,
  status 0x1. accept task 1: tx `0x74adc94c…f8fc71`, block 10907608,
  status 0x1. complete task 1 (ML-DSA-87 sig 4,627 bytes, nonce 1):
  tx `0x465fef44…ca9b65`, block 10907618, status 0x1.
- [FAKTA] Forged completion, submitted on chain (not a simulation):
  tx `0x8d2710c3e0aa55657ac129cbdf1784268a0115c44cb0ee25bb5c65ef44684c53`,
  block 10907611, status 0x0 (REVERTED). The task was Accepted, the
  deadline (30 Nov) unexpired, the agent key registered and proven, and
  the signature came from a fresh wrong key — so the revert is
  `BadPqcSignature` by elimination, corroborated by forge test
  `test_revertsOnForgedSignature` (14/14 pass). The explorer tx page is
  JS-rendered and did not expose the revert-reason string, so the reason
  is stated as elimination + test, not as an explorer quote. (The CLI's
  `attack` simulation on the already-completed task 0 reverted with
  `WrongStatus` instead — expected, and the reason the real attack tx was
  run against the Accepted task 1.)
- [FAKTA] On-chain state after (`cast call`, 28 Nov ~18:50 WIB):
  `taskCount` 2, `agentNonce(agent)` 2. Balances: agent EVM 5.8875 QOR
  (5 funded + 1.3 QOR rewards − fees), gas EVM 90.7517 QOR.
- [FAKTA] Result hashes (replicated from `executeSteps`, cross-checked
  against `run --dry-run` truncated output): task-01
  `0xf059146e79b8d3f711dd01c272d402831796a718555dc565507002a7ed3d84ed`,
  task-02 `0x01818159daa8d3a926839f8bccc8a8ad19f72e71e7c9cd200fd732a618be089b`.
- Helper script for the run: `scripts/ops.mjs` (register/send/window/
  EVM-key/result-hash/attack-tx; reads keys from `~/.config/tasksentry/`,
  never prints them). EVM keys were exported to mode-600 files under
  `/tmp` for the run and shredded afterwards; they are re-derivable any
  time with `node scripts/ops.mjs evmkey <who> <outfile>`.

## Still to do (user steps — browser + video)

- [ ] Register at `https://build.qorechain.io` (GitHub araupooo →
      Advanced → Post-Quantum AI Agents → connect X + QoreX), paste the
      SUBMISSION.md description, link repo `https://github.com/araupooo/tasksentry`,
      add testnet address `qor16yd6q90qfhx92jueg3juhxe9lt6960pj6kazpc` and
      ledger `0xd5B500A9fE253CcFef74a9b39074a33431348Ae8`, upload the
      ≤3-minute video. Submit before 2 Dec 2026, 23:59 UTC.
- [ ] Record the video (see `VIDEO-SCRIPT.md`): segments 1–2 from the
      local runs, segment 3 (1:15–2:15) from the on-chain txs above —
      the tx hashes now exist, so the segment can be recorded honestly.
- [ ] Push the updated `TESTNET_LOG.md`, `SUBMISSION.md`,
      `scripts/ops.mjs` and `runs/` to the repo (browser session).
