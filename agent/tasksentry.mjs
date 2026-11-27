// tasksentry.mjs - a post-quantum task-execution agent for QoreChain.
// Build Before Q-Day, category Post-Quantum AI Agents, level Advanced.
// QoreChain diana testnet only. Never prints key material.
//
// What it does, in one line: a principal posts a task with its reward locked
// in escrow in the TaskLedger contract; this agent negotiates (an explicit,
// auditable policy — not a black-box model call), accepts, does the work,
// and proves completion with an ML-DSA-87 signature that the contract
// verifies itself through the pqcVerify precompile. A stolen secp256k1 key
// cannot claim a reward, and a forged completion is refused on chain.
//
// Two accounts, three keys (same shape as Workshop 2's bill-paying agent):
//   owner   your account (hybrid secp256k1 + ML-DSA-87). Posts tasks, holds
//           the escrowed rewards, links the agent and writes the rules.
//   agent   the agent's own key (hybrid, derived from its own mnemonic).
//           Its registered ML-DSA-87 key is what signs task completions.
//   gas     the agent's small fee wallet (hybrid). Submits the agent's
//           requests and pays the fees. It never holds the owner's money.
//
//   node agent/tasksentry.mjs init                create the agent key + gas wallet
//   node agent/tasksentry.mjs owner-init          create a throwaway owner account
//   node agent/tasksentry.mjs whoami              addresses of owner, agent, gas
//   node agent/tasksentry.mjs register owner|gas  register the ML-DSA-87 key (once)
//   node agent/tasksentry.mjs link <perTx> <daily> [hours]  owner links agent, on-chain limits
//   node agent/tasksentry.mjs rules               what the chain enforces for this agent
//   node agent/tasksentry.mjs revoke              owner revokes the agent
//   node agent/tasksentry.mjs balance             balances of owner and gas wallet
//   node agent/tasksentry.mjs negotiate <tasks.json>           offline policy decisions
//   node agent/tasksentry.mjs run <tasks.json> [--dry-run]     negotiate + execute + sign
//   node agent/tasksentry.mjs post <task-id>      owner posts a task to the ledger (EVM)
//   node agent/tasksentry.mjs accept <task-id>    agent accepts a posted task (EVM)
//   node agent/tasksentry.mjs complete <task-id> <result-hash>  sign + submit completion (EVM)
//   node agent/tasksentry.mjs attack <task-id>    forged-signature simulation (nothing spent)
//   node agent/tasksentry.mjs status <task-id>    read a task from the ledger
//
// Key files live in ~/.config/tasksentry/ (mode 600), never in the repo.
// The EVM commands need LEDGER_ADDRESS and an open EVM window
// (see README "Try it on chain"). `run --dry-run` needs no funds, no
// window, and no chain write: it proves the whole negotiation + ML-DSA
// signing path offline.
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import { ed25519 } from "@noble/curves/ed25519";
import {
  EthNativeSigner, deriveUnifiedAccount, generateMnemonic, fetchPqcStatus,
  buildRegisterPqcKeyMsg, signProofOfPossession, pqcSign, pqcVerify,
  signAuthenticatorLinkEd25519, linkAuthenticatorMsgs, revokeAuthenticatorMsg,
  buildPhantomExecuteCosmos, fetchAuthNonce, fetchSpendingRules, fetchAuthenticators,
} from "@qorechain/sdk";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, parseEther, formatEther, keccak256, toHex, encodePacked, BaseError, ContractFunctionRevertedError } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const CHAIN_ID = "qorechain-diana";
const REST = process.env.QORE_REST ?? "https://api-testnet.qore.host";
const RPC = process.env.QORE_RPC ?? "https://rpc-testnet.qore.host";
const EVM_RPC = "https://evm-testnet.qore.host";
const EXPLORER = "https://explore.qore.network/tx/";
const DIR = process.env.TASKSENTRY_DIR ?? join(homedir(), ".config", "tasksentry");
const OWNER_ENV = process.env.OWNER_ENV ?? join(DIR, "owner.env");
const AGENT_ENV = process.env.AGENT_ENV ?? join(DIR, "agent.env");
const LEDGER = (process.env.LEDGER_ADDRESS ?? "").trim();

const diana = defineChain({
  id: 9800, name: "QoreChain Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
});
const ledgerAbi = parseAbi([
  "function postTask(bytes32 intentHash, address agent, uint256 deadline) payable returns (uint256)",
  "function acceptTask(uint256 taskId)",
  "function completeTask(uint256 taskId, bytes32 resultHash, bytes mldsaSignature)",
  "function completionMessage(uint256 taskId, bytes32 resultHash, uint256 nonce) view returns (bytes)",
  "function agentNonce(address agent) view returns (uint256)",
  "function taskCount() view returns (uint256)",
  "function tasks(uint256) view returns (address principal, address agent, bytes32 intentHash, uint256 reward, uint256 deadline, uint8 status, bytes32 resultHash)",
  "error AgentKeyNotRegistered()",
  "error AgentKeyNotProven()",
  "error BadPqcSignature()",
  "error NotAgent()",
  "error NotPrincipal()",
  "error WrongStatus()",
  "error PastDeadline()",
  "error DeadlinePassed()",
  "error TransferFailed()",
  "error ZeroReward()",
]);
const STATUS = ["Posted", "Accepted", "Completed", "Rejected", "Cancelled"];

// ---------------------------------------------------------------------------
// Negotiation policy. Deliberately explicit and auditable: every accept or
// reject carries its reasons, and the reasons are printed. Nothing here is
// a model judgement call — a task agent that moves money must be able to
// explain every decision, and the chain must be able to cap every outcome.
// ---------------------------------------------------------------------------
export const POLICY = {
  allowedScopes: ["research", "verify", "summarise", "monitor"],
  maxRewardQor: 1, // the on-chain authenticator cap: 1 QOR per payment
  minRewardQor: 0.05,
  maxEstimatedHours: 8,
  minDeadlineHours: 1,
  maxDeadlineHours: 72,
};

export function negotiateTask(task, policy = POLICY) {
  const reasons = [];
  if (!policy.allowedScopes.includes(task.scope)) reasons.push(`scope "${task.scope}" not in allowlist (${policy.allowedScopes.join(", ")})`);
  if (task.rewardQor > policy.maxRewardQor) reasons.push(`reward ${task.rewardQor} QOR exceeds on-chain per-payment cap ${policy.maxRewardQor} QOR`);
  if (task.rewardQor < policy.minRewardQor) reasons.push(`reward ${task.rewardQor} QOR below minimum ${policy.minRewardQor} QOR`);
  if (task.rewardQor < task.estimatedCostQor) reasons.push(`reward ${task.rewardQor} QOR below estimated cost ${task.estimatedCostQor} QOR`);
  if (task.estimatedHours > policy.maxEstimatedHours) reasons.push(`estimated ${task.estimatedHours}h exceeds max ${policy.maxEstimatedHours}h`);
  if (task.deadlineHours < policy.minDeadlineHours || task.deadlineHours > policy.maxDeadlineHours) reasons.push(`deadline ${task.deadlineHours}h outside ${policy.minDeadlineHours}–${policy.maxDeadlineHours}h window`);
  if (task.deadlineHours < task.estimatedHours) reasons.push(`deadline ${task.deadlineHours}h shorter than estimated work ${task.estimatedHours}h`);
  return { id: task.id, decision: reasons.length === 0 ? "ACCEPT" : "REJECT", reasons };
}

// Deterministic "execution": each step produces a hash, the result hash
// binds the task intent and every step, so the on-chain record commits to
// exactly what was done. A real deployment swaps executeSteps for the
// actual tool calls; the signing and ledger path does not change.
export function executeSteps(task) {
  const intentHash = keccak256(toHex(new TextEncoder().encode(
    `TaskSentry:task:v1|${task.id}|${task.title}|${task.scope}|${task.description}`)));
  const stepHashes = (task.steps ?? []).map((s) => keccak256(toHex(new TextEncoder().encode(`step:${task.id}:${s}`))));
  const resultHash = keccak256(encodePacked(["bytes32", "bytes32[]"], [intentHash, stepHashes]));
  return { intentHash, stepHashes, resultHash };
}

function completionMessageLocal(ledger, taskId, resultHash, nonce) {
  return encodePacked(
    ["string", "uint256", "address", "uint256", "bytes32", "uint256"],
    ["TaskSentry:complete:v1", 9800n, ledger, taskId, resultHash, nonce]);
}

// ---------------------------------------------------------------------------
// Key files and chain helpers (adapted from Workshop 2's agent.mjs, which
// uses the same SDK calls and the same file layout).
// ---------------------------------------------------------------------------
const readEnv = (file) => {
  if (!existsSync(file)) throw new Error(`missing ${file}: run "node agent/tasksentry.mjs ${file === AGENT_ENV ? "init" : "owner-init"}" first`);
  return Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"(.*)"$/, "$1")]));
};
const writeSecret = (file, lines) => {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  if (existsSync(file)) throw new Error(`${file} already exists; not overwriting`);
  writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
  chmodSync(file, 0o600);
};
const hex = (b) => Buffer.from(b).toString("hex");
const fmt = (uqor) => `${(Number(uqor) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} QOR`;
const toUqor = (qor) => {
  if (!/^\d+(\.\d{1,6})?$/.test(String(qor))) throw new Error(`amount in QOR, e.g. 1 or 0.5 (got "${qor}")`);
  const [i, f = ""] = String(qor).split(".");
  return (BigInt(i) * 1000000n + BigInt((f + "000000").slice(0, 6))).toString();
};
const owner = async () => deriveUnifiedAccount(readEnv(OWNER_ENV).QORE_MNEMONIC, 0);
const gas = async () => deriveUnifiedAccount(readEnv(AGENT_ENV).GAS_MNEMONIC, 0);
const agentKey = () => {
  const sk = Uint8Array.from(Buffer.from(readEnv(AGENT_ENV).AGENT_ED25519_KEY, "hex"));
  const pk = ed25519.getPublicKey(sk);
  return { sk, pk, wallet: { publicKey: pk, async signMessage(m) { return { signature: ed25519.sign(m, sk) }; } } };
};
const agentAccount = async () => deriveUnifiedAccount(readEnv(AGENT_ENV).AGENT_MNEMONIC, 0);

async function getJson(path) {
  const r = await fetch(`${REST}${path}`);
  return r.status === 200 ? r.json() : null;
}
async function balance(addr) {
  const b = await getJson(`/cosmos/bank/v1beta1/balances/${addr}`);
  return b?.balances?.find((x) => x.denom === "uqor")?.amount ?? "0";
}
async function broadcast(acc, messages, memo, mode = "hybrid") {
  const a = await getJson(`/cosmos/auth/v1beta1/accounts/${acc.cosmos}`);
  const base = a?.account?.base_account ?? a?.account ?? {};
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const transport = await StargateClient.connect(RPC);
  const req = { chainId: CHAIN_ID, accountNumber: BigInt(base.account_number ?? 0), sequence: BigInt(base.sequence ?? 0), memo, messages };
  try {
    let gasLimit = 800000;
    try { const sim = await signer.simulate?.(transport, req); if (sim) gasLimit = Math.ceil(Number(sim) * 1.4); } catch { /* keep the generous default */ }
    const fee = { amount: [{ denom: "uqor", amount: String(Math.ceil(gasLimit * 0.15)) }], gas: String(gasLimit) };
    return await signer.signAndBroadcast(transport, { ...req, fee });
  } finally { transport.disconnect(); }
}
async function onChain(hash) {
  for (let i = 0; i < 20; i++) {
    const t = await getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
    if (t) {
      const ev = t.tx_response.events.filter((e) => e.type === "pqc_hybrid_verify")
        .map((e) => Object.fromEntries(e.attributes.map((x) => [x.key, x.value])));
      return { code: t.tx_response.code, hybrid: ev.some((e) => e.status === "verified") };
    }
    await new Promise((s) => setTimeout(s, 3000));
  }
  return null;
}
const pub = () => createPublicClient({ chain: diana, transport: http() });
function evmSender() {
  const k = process.env.PRIVATE_KEY?.trim();
  if (!k) throw new Error("Set PRIVATE_KEY for the EVM sender (the account that submits the ledger transaction; needs an open EVM window)");
  return privateKeyToAccount(k);
}
function why(e) {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.reason ?? r.shortMessage;
    return e.shortMessage;
  }
  return String(e);
}
const requireLedger = () => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(LEDGER)) throw new Error("Set LEDGER_ADDRESS to the deployed TaskLedger (see README 'Try it on chain')");
  return LEDGER;
};

const cmds = {
  async init() {
    const sk = randomBytes(32);
    const gasMnemonic = generateMnemonic(256);
    const agentMnemonic = generateMnemonic(256);
    writeSecret(AGENT_ENV, [
      "# TaskSentry agent keys. QoreChain diana TESTNET only. Never fund on mainnet.",
      `AGENT_ED25519_KEY=${sk.toString("hex")}`,
      `GAS_MNEMONIC="${gasMnemonic}"`,
      `AGENT_MNEMONIC="${agentMnemonic}"`,
    ]);
    const g = await deriveUnifiedAccount(gasMnemonic, 0);
    const a = await deriveUnifiedAccount(agentMnemonic, 0);
    console.log(`agent key   ed25519 ${hex(ed25519.getPublicKey(sk)).slice(0, 16)}...  (saved in ${AGENT_ENV})`);
    console.log(`agent acct  ${a.cosmos}  (its ML-DSA-87 key signs task completions)`);
    console.log(`gas wallet  ${g.cosmos}`);
    console.log(`\nNext: fund the gas wallet with ~3 testnet QOR (faucet), then: node agent/tasksentry.mjs register gas`);
  },
  async "owner-init"() {
    const m = generateMnemonic(256);
    writeSecret(OWNER_ENV, ["# TaskSentry owner account. QoreChain diana TESTNET only.", `QORE_MNEMONIC="${m}"`]);
    console.log(`owner       ${(await deriveUnifiedAccount(m, 0)).cosmos}  (saved in ${OWNER_ENV})`);
  },
  async whoami() {
    const o = existsSync(OWNER_ENV) ? (await owner()).cosmos : "(no owner yet)";
    console.log(`owner       ${o}`);
    if (existsSync(AGENT_ENV)) {
      console.log(`agent key   ed25519 ${hex(agentKey().pk).slice(0, 16)}...`);
      console.log(`agent acct  ${(await agentAccount()).cosmos}`);
      console.log(`gas wallet  ${(await gas()).cosmos}`);
    }
  },
  async register(who) {
    const acc = who === "gas" ? await gas() : await owner();
    const st = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
    if (st.registered) { console.log(`${acc.cosmos}: ML-DSA-87 key already registered`); return; }
    const pop = signProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, keypair: acc.pqc });
    const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: pop });
    const res = await broadcast(acc, [msg], "register ML-DSA-87 key", "classical");
    console.log(res.code === 0 ? `${acc.cosmos}: ML-DSA-87 key registered  ${res.transactionHash}` : `REFUSED code ${res.code}: ${res.rawLog}`);
    if (res.code) process.exitCode = 1;
  },
  async link(perTx, daily, hours = "24") {
    const o = await owner(), k = agentKey();
    const proof = signAuthenticatorLinkEd25519({ chainId: CHAIN_ID, account: o.cosmos, privateKey: k.sk });
    const msgs = linkAuthenticatorMsgs({
      owner: o.cosmos, chainId: CHAIN_ID, ...proof,
      permissions: ["send"],
      expiryUnix: Math.floor(Date.now() / 1000) + Number(hours) * 3600,
      label: "tasksentry agent",
      spendingRule: { id: "tasksentry", enabled: true, perTxLimit: toUqor(perTx), dailyLimit: toUqor(daily), allowedDenoms: ["uqor"] },
    });
    const res = await broadcast(o, msgs, "link tasksentry agent");
    if (res.code) { console.log(`REFUSED code ${res.code}: ${res.rawLog}`); process.exitCode = 1; return; }
    const c = await onChain(res.transactionHash);
    console.log(`agent linked to ${o.cosmos}`);
    console.log(`  may do      send QOR only`);
    console.log(`  per payment ${perTx} QOR   per day ${daily} QOR   expires in ${hours} h`);
    console.log(`  owner tx    ${res.transactionHash}  ${c?.hybrid ? "hybrid ML-DSA-87: verified" : ""}`);
  },
  async rules() {
    const o = await owner(), k = agentKey();
    const [r, auths, n] = await Promise.all([
      fetchSpendingRules({ rest: REST, address: o.cosmos }),
      fetchAuthenticators({ rest: REST, address: o.cosmos }),
      fetchAuthNonce({ rest: REST, address: o.cosmos, pubkey: k.pk }),
    ]);
    const me = auths.find((a) => a.pubkeyHex.toLowerCase() === hex(k.pk));
    console.log(`account ${o.cosmos}  balance ${fmt(await balance(o.cosmos))}`);
    for (const x of r.rules) console.log(`  rule "${x.id}" ${x.enabled ? "on" : "off"}: per payment ${fmt(x.perTxLimit)}, per day ${fmt(x.dailyLimit)}, denoms ${x.allowedDenoms.join(",") || "any"}`);
    if (!me) { console.log("  agent key: not linked"); return; }
    console.log(`  agent key: ${me.revoked ? "REVOKED" : "linked"}, may: ${me.permissions.join(",")}, expires ${new Date(Number(me.expiryUnix) * 1000).toISOString().slice(0, 16)}Z, payments made: ${n.nonce}`);
  },
  async revoke() {
    const o = await owner(), k = agentKey();
    const res = await broadcast(o, [revokeAuthenticatorMsg({ owner: o.cosmos, scheme: "ed25519", pubkey: k.pk })], "revoke tasksentry agent");
    console.log(res.code === 0 ? `agent revoked  ${res.transactionHash}` : `REFUSED code ${res.code}: ${res.rawLog}`);
    if (res.code) process.exitCode = 1;
  },
  async balance() {
    const o = await owner(), g = await gas();
    console.log(`owner       ${o.cosmos}  ${fmt(await balance(o.cosmos))}`);
    console.log(`gas wallet  ${g.cosmos}  ${fmt(await balance(g.cosmos))}`);
  },
  async negotiate(file) {
    const tasks = JSON.parse(readFileSync(file, "utf8"));
    console.log(`tasksentry: negotiating ${tasks.length} tasks against policy (cap ${POLICY.maxRewardQor} QOR/task, scopes ${POLICY.allowedScopes.join(", ")})\n`);
    const decisions = tasks.map((t) => {
      const d = negotiateTask(t);
      console.log(`- ${t.id} "${t.title}": ${d.decision}${d.reasons.length ? ` — ${d.reasons.join("; ")}` : ""}`);
      return { ...d, title: t.title, rewardQor: t.rewardQor };
    });
    writeFileSync(join(dirname(file), "decisions.json"), JSON.stringify(decisions, null, 2) + "\n");
    const accepted = decisions.filter((d) => d.decision === "ACCEPT").length;
    console.log(`\nnegotiation: ${accepted} accepted, ${decisions.length - accepted} rejected (decisions written to decisions.json)`);
  },
  async run(file, flag) {
    const dryRun = flag === "--dry-run";
    const tasks = JSON.parse(readFileSync(file, "utf8"));
    const agent = await agentAccount();
    const st = dryRun ? null : await fetchPqcStatus({ rest: REST, address: agent.cosmos });
    if (!dryRun && !st?.registered) throw new Error(`agent ${agent.cosmos} has no ML-DSA-87 key on chain: register it first`);
    console.log(`tasksentry: agent ${agent.cosmos}${dryRun ? " (DRY RUN — nothing is submitted, nothing is spent)" : ""}\n`);
    let done = 0;
    for (const task of tasks) {
      const d = negotiateTask(task);
      if (d.decision !== "ACCEPT") { console.log(`- ${task.id}: REJECTED — ${d.reasons.join("; ")}`); continue; }
      const { intentHash, resultHash } = executeSteps(task);
      const taskId = 0; // demo ledger id; live runs use the id from `post`
      const nonce = dryRun ? 0 : Number(await pub().readContract({ address: requireLedger(), abi: ledgerAbi, functionName: "agentNonce", args: [agent.evm] }));
      const message = dryRun
        ? completionMessageLocal(LEDGER || "0x0000000000000000000000000000000000000000", taskId, resultHash, nonce)
        : await pub().readContract({ address: requireLedger(), abi: ledgerAbi, functionName: "completionMessage", args: [BigInt(taskId), resultHash, BigInt(nonce)] });
      const messageBytes = Uint8Array.from(Buffer.from(message.slice(2), "hex"));
      const signature = pqcSign(agent.pqc.secretKey, messageBytes);
      const valid = pqcVerify(agent.pqc.publicKey, messageBytes, signature);
      console.log(`- ${task.id}: ACCEPTED — executed ${task.steps.length} steps, result ${resultHash.slice(0, 18)}...`);
      console.log(`    ML-DSA-87 signature ${signature.length} bytes, verifies locally: ${valid}`);
      if (!valid) { console.log("    ERROR: local verification failed, not submitting"); process.exitCode = 1; continue; }
      if (dryRun) { console.log("    dry run: completion NOT submitted to the ledger"); done++; continue; }
      try {
        const wallet = createWalletClient({ account: evmSender(), chain: diana, transport: http() });
        const hash = await wallet.writeContract({ address: requireLedger(), abi: ledgerAbi, functionName: "completeTask", args: [BigInt(taskId), resultHash, toHex(signature)], gas: 1_000_000n });
        const r = await pub().waitForTransactionReceipt({ hash });
        console.log(`    ${r.status === "success" ? "COMPLETED ON CHAIN" : "REVERTED"}  tx ${hash}\n      ${EXPLORER}${hash}`);
        if (r.status === "success") done++;
      } catch (e) {
        console.log(`    REFUSED: ${why(e)}`);
        process.exitCode = 1;
      }
    }
    console.log(`\nagent: ${done} task(s) completed with a verified ML-DSA-87 signature`);
  },
  async post(taskId, file = "agent/tasks.json") {
    const ledger = requireLedger();
    const tasks = JSON.parse(readFileSync(file, "utf8"));
    const task = tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`no task ${taskId} in ${file}`);
    const o = await owner();
    const { intentHash } = executeSteps(task);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + task.deadlineHours * 3600);
    const wallet = createWalletClient({ account: evmSender(), chain: diana, transport: http() });
    try {
      const hash = await wallet.writeContract({ address: ledger, abi: ledgerAbi, functionName: "postTask", args: [intentHash, (await agentAccount()).evm, deadline], value: parseEther(String(task.rewardQor)), gas: 1_000_000n });
      const r = await pub().waitForTransactionReceipt({ hash });
      console.log(`task ${task.id} posted: ${task.rewardQor} QOR escrowed, deadline ${new Date(Number(deadline) * 1000).toISOString()}`);
      console.log(`  ${r.status === "success" ? "POSTED" : "REVERTED"}  tx ${hash}  (owner ${o.cosmos})\n  ${EXPLORER}${hash}`);
    } catch (e) { console.log(`  REFUSED: ${why(e)}`); process.exitCode = 1; }
  },
  async accept(taskId) {
    const ledger = requireLedger();
    const wallet = createWalletClient({ account: evmSender(), chain: diana, transport: http() });
    try {
      const hash = await wallet.writeContract({ address: ledger, abi: ledgerAbi, functionName: "acceptTask", args: [BigInt(taskId)], gas: 1_000_000n });
      const r = await pub().waitForTransactionReceipt({ hash });
      console.log(`task ${taskId}: ${r.status === "success" ? "ACCEPTED" : "REVERTED"}  tx ${hash}\n  ${EXPLORER}${hash}`);
    } catch (e) { console.log(`  REFUSED: ${why(e)}`); process.exitCode = 1; }
  },
  async complete(taskId, resultHash) {
    const ledger = requireLedger();
    const agent = await agentAccount();
    const nonce = await pub().readContract({ address: ledger, abi: ledgerAbi, functionName: "agentNonce", args: [agent.evm] });
    const message = await pub().readContract({ address: ledger, abi: ledgerAbi, functionName: "completionMessage", args: [BigInt(taskId), resultHash, nonce] });
    const messageBytes = Uint8Array.from(Buffer.from(message.slice(2), "hex"));
    const signature = pqcSign(agent.pqc.secretKey, messageBytes);
    console.log(`agent signs completion #${nonce} for task ${taskId}: ML-DSA-87 signature ${signature.length} bytes, verifies locally: ${pqcVerify(agent.pqc.publicKey, messageBytes, signature)}`);
    const wallet = createWalletClient({ account: evmSender(), chain: diana, transport: http() });
    try {
      const hash = await wallet.writeContract({ address: ledger, abi: ledgerAbi, functionName: "completeTask", args: [BigInt(taskId), resultHash, toHex(signature)], gas: 1_000_000n });
      const r = await pub().waitForTransactionReceipt({ hash });
      console.log(`  ${r.status === "success" ? "COMPLETED ON CHAIN" : "REVERTED"}  tx ${hash}\n  ${EXPLORER}${hash}`);
    } catch (e) { console.log(`  REFUSED: ${why(e)}`); process.exitCode = 1; }
  },
  async attack(taskId) {
    // The attacker stole the agent's secp256k1 key (so they can send
    // transactions) but not its ML-DSA-87 key: they sign with a key of
    // their own. Simulation only: nothing is spent.
    const ledger = requireLedger();
    const { generatePqcKeypair } = await import("@qorechain/sdk");
    const agent = await agentAccount();
    const nonce = await pub().readContract({ address: ledger, abi: ledgerAbi, functionName: "agentNonce", args: [agent.evm] });
    const resultHash = keccak256(toHex(new TextEncoder().encode("attacker result")));
    const message = await pub().readContract({ address: ledger, abi: ledgerAbi, functionName: "completionMessage", args: [BigInt(taskId), resultHash, nonce] });
    const forged = pqcSign(generatePqcKeypair().secretKey, Uint8Array.from(Buffer.from(message.slice(2), "hex")));
    console.log(`attacker tries completion #${nonce} for task ${taskId} with a forged ML-DSA-87 signature (${forged.length} bytes)`);
    try {
      await pub().simulateContract({ account: evmSender(), address: ledger, abi: ledgerAbi, functionName: "completeTask", args: [BigInt(taskId), resultHash, toHex(forged)], gas: 1_000_000n });
      console.log("  unexpected: the simulation passed");
      process.exitCode = 1;
    } catch (e) {
      console.log(`  BLOCKED by the ledger: ${why(e)}`);
    }
  },
  async status(taskId) {
    const ledger = requireLedger();
    const [count, t] = await Promise.all([
      pub().readContract({ address: ledger, abi: ledgerAbi, functionName: "taskCount" }),
      pub().readContract({ address: ledger, abi: ledgerAbi, functionName: "tasks", args: [BigInt(taskId)] }),
    ]);
    console.log(`ledger ${ledger} — ${count} task(s)`);
    console.log(`task ${taskId}: ${STATUS[t[5]]}  principal ${t[0]}  agent ${t[1]}`);
    console.log(`  intent ${t[2]}  reward ${formatEther(t[3])} QOR  deadline ${new Date(Number(t[4]) * 1000).toISOString()}  result ${t[6]}`);
  },
};

const [cmd, ...args] = process.argv.slice(2);
if (!cmds[cmd]) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
  process.exit(cmd ? 1 : 0);
}
cmds[cmd](...args).catch((e) => { console.error(`error: ${e?.message ?? e}`); process.exitCode = 1; });
