# TaskSentry — threat model

## What the ledger protects

1. **Stolen classical key cannot claim a reward.** [FAKTA] A completion is
   authorised by an ML-DSA-87 signature over a message bound to the task,
   the result, the ledger, the chain and the agent's nonce — verified on
   chain against the agent's registered key. A secp256k1 key alone cannot
   produce it. Tested: `test_revertsOnForgedSignature`, and the live
   `attack` simulation (forged signature → `BadPqcSignature`).
2. **A completion cannot be replayed.** The nonce increments on every
   verified completion, so a signature works once. Tested:
   `test_completionSignatureWorksOnce`.
3. **A signature cannot be moved to another task or result.** The signed
   message binds task id and result hash. Tested:
   `test_signatureIsBoundToTaskAndResult`.
4. **A completion cannot be backdated past the deadline.** Tested:
   `test_rejectsCompletionAfterDeadline`.
5. **A compromised agent server is capped.** The authenticator link caps
   the agent at 1 QOR per payment / 3 QOR per day, expires in 24 h, and
   the owner revokes it in one transaction. The ledger itself can only
   ever pay the reward escrowed for one task.
6. **A key that was never proven cannot authorise.** The contract refuses
   unregistered and unproven keys. Tested: `test_revertsWhenAgentHasNoKey`,
   `test_revertsWhenKeyWasNotProven`.

## What it does NOT protect (stated, not hidden)

- **The ML-DSA-87 key itself.** If the agent's ML-DSA-87 secret key is
  stolen, the thief can complete tasks as the agent until the owner
  revokes the link and rotates the key. [ANALISIS] This is the same
  residual risk every ML-DSA deployment carries; the 2026 literature
  (HIT single-trace NTT attack, Horizontal Fusion ≤90 traces against
  first-order masking, Fisher-Yates unshuffling) says the defence is a
  stack — masking + leakage-free shuffling + trace-count discipline
  (rate limits, re-keying) — not any single countermeasure. TaskSentry
  contributes the trace-count discipline: one signature per task, a
  per-agent nonce, and a revocable 24-hour link. It does not audit the
  signer's physical implementation; that is out of scope for a fest
  entry and is stated here rather than claimed.
- **The work itself.** The ledger verifies *who* signed the completion,
  not whether the work was good. A lazy or lying agent with a valid key
  gets paid. [ANALISIS] Result quality needs an independent verifier or
  a dispute path — a stated future extension, not a present claim.
- **The principal.** A principal can post a task whose description does
  not match its intent hash; the agent's negotiation reads the
  description, the chain only sees the hash. Mitigation: the agent
  verifies the description it was shown against the hash before
  accepting (the `executeSteps` intent hash is computed from the same
  canonical string).
- **The EVM window.** EVM transactions are admitted inside a scoped
  window opened by a hybrid-signed message; a leaked classical key
  inside an open window can spend up to the window's budget (here: the
  deploy + a few ledger calls). The window is 600 blocks / 3 txs /
  2 QOR in the Workshop 2 pattern — small by design.
- **Implementation bugs in the precompiles or the SDK.** The contract
  trusts `pqcVerify`/`pqcKeyStatus` at `0x0a01`/`0x0a02` and the SDK's
  `pqcSign`/`pqcVerify`. The offline demo cross-checks the SDK against
  `@noble/post-quantum` (an independent implementation); it does not
  audit either library.
- **Forge tests use stub precompiles.** The 14 tests prove the ledger
  logic, not the lattice. Real `pqcVerify` behaviour is proven only by
  the on-chain run (see `TESTNET_LOG.md` — pending faucet access).

## Out of scope

Mainnet, real funds, real keys, production key management, HSMs, and any
claim that ML-DSA-87 is unbreakable. No 2026 cryptanalytic break of
ML-DSA is on record (per the 24 Nov 2026 PQ research notes); the failures
on record are implementation defects, and this repo treats them that way.
