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

## Still to do on chain (needs faucet sign-in — browser)

- [ ] Faucet claim (100 QOR) for the owner address and the gas wallet at
      `https://dashboard.qorechain.io/faucet` (sign-in required).
- [ ] `register owner` + `register gas` (ML-DSA-87 key registration).
- [ ] `link 1 3` (on-chain spending limits) + `rules` (read-back).
- [ ] Open a scoped EVM window, deploy TaskLedger
      (`forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast`),
      record the ledger address + deploy tx hash here.
- [ ] `post task-01` → `accept 0` → `complete 0 <result-hash>` → record
      all tx hashes here; `attack 0` (forged signature → `BadPqcSignature`).
- [ ] Verify each tx with `npx -y @qorechain/qore-cli pq status <hash>`.
