# AI usage

TaskSentry was built with AI assistance (Muse). This file says what the AI
did, what came from the QoreChain kits, and what was verified — so a judge
can tell the difference.

## What the AI did

- Designed the TaskLedger contract (escrow + PQ-verified completion) and
  the negotiation policy, and wrote the agent CLI, the offline demo, the
  tests and all documentation in this repo.
- Researched the fest rules, the docs, and the Workshop 1–2 guides, and
  read the user's own post-quantum research notes (ML-DSA side-channel
  defences, 24 Nov 2026; PQ release signing, 20 Nov 2026; lattice engine
  benchmarking, 22 Nov 2026) for the threat model and the FIPS 204 / NIST
  IR 8547 citations.

## What came from the QoreChain kits (credited, Apache-2.0)

- `github.com/qorechain/build-before-qday`, `workshop-2`:
  `QDayVault.sol` (contract shape, precompile interface, mock-precompile
  test pattern), `agent.mjs` (account/authenticator flow, key-file layout,
  broadcast + `pqc_hybrid_verify` reading), `vault.ts` (`pqcSign` +
  viem EVM submission + forged-signature simulation).
- `@qorechain/sdk` 0.14.0, `@qorechain/evm` 0.14.0, `@qorechain/qoresign`
  patterns (QoreSign quickstart).
- Docs: `docs.qorechain.io/build-before-qday` (overview, Workshop 1,
  Workshop 2, faucet, QoreSign quickstart).

## What was verified, not just generated

- `forge test`: 14/14 pass (including 3 failures found and fixed during
  the build — `expectRevert` applying to the `sign()` helper call instead
  of the ledger call; fixed by signing first, as the Workshop 2 test
  does).
- `node scripts/demo-offline.mjs`: 11/11 pass. One real bug was found by
  the demo itself: the first version called `pqcVerify` and
  `ml_dsa87.verify` with the signature and message swapped. Both
  libraries take `(publicKey, message, signature)`; the fix was verified
  against the SDK's type declarations and noble's source, and the demo
  now passes in both libraries.
- Negotiation and dry-run: run live, outputs recorded in `TESTNET_LOG.md`.
- Live chain reads: block height and a real `pqc_hybrid_verify` event
  fetched from the public REST endpoint (see `TESTNET_LOG.md`).

## What the AI got wrong, and how it was caught

- The `pqcVerify` argument order (above) — caught by the offline demo's
  failing checks, fixed, re-run to green.
- The `expectRevert` placement in 3 forge tests (above) — caught by
  `forge test`, fixed, re-run to green.
- `tasks.json` shipped with `//` comments — caught by `JSON.parse`,
  comments stripped, re-validated.

## Libraries used (fest credit rule)

TypeScript/Node: `@qorechain/sdk`, `@qorechain/evm`, `@noble/post-quantum`,
`@noble/curves`, `@cosmjs/stargate`, `viem`, `tsx`, `typescript`.
Solidity: `forge-std` (tests only). No other dependencies.
