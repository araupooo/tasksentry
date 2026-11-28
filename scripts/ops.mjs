// tasksentry-ops.mjs — one-off testnet helper for the TaskSentry live demo.
// Mirrors the CLI's account handling and the upstream window.ts flow.
// NEVER prints key material: only addresses, tx hashes and status.
// Usage (run from ~/workspace/qorechain/tasksentry so node resolves deps):
//   node /tmp/tasksentry-ops.mjs evmaddr <gas|agent|owner>
//   node /tmp/tasksentry-ops.mjs evmkey <gas|agent|owner> <outfile>   (outfile mode 600)
//   node /tmp/tasksentry-ops.mjs register <gas|agent|owner>          (classical)
//   node /tmp/tasksentry-ops.mjs send <from> <to> <uqor>             (hybrid)
//   node /tmp/tasksentry-ops.mjs window-status <gas|agent|owner>
//   node /tmp/tasksentry-ops.mjs window-open <gas|agent|owner> [blocks] [txs] [maxUqor]
//   node /tmp/tasksentry-ops.mjs result-hash <task-id>               (from agent/tasks.json)
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner, deriveUnifiedAccount, buildRegisterPqcKeyMsg,
  signProofOfPossession, fetchPqcStatus, openEvmWindowMsg, generatePqcKeypair, pqcSign,
} from "@qorechain/sdk";
import { evmWindowStatus } from "@qorechain/evm";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { keccak256, toHex, encodePacked, createPublicClient, createWalletClient, defineChain, http, parseAbi } from "viem";

const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const CHAIN_ID = "qorechain-diana";
const DIR = join(homedir(), ".config", "tasksentry");
const OWNER_ENV = join(DIR, "owner.env");
const AGENT_ENV = join(DIR, "agent.env");
const FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };

const readEnv = (file) => {
  if (!existsSync(file)) throw new Error(`missing ${file}`);
  return Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"(.*)"$/, "$1")]));
};
const mnemonicFor = (who) => {
  if (who === "owner") return readEnv(OWNER_ENV).QORE_MNEMONIC;
  if (who === "gas") return readEnv(AGENT_ENV).GAS_MNEMONIC;
  if (who === "agent") return readEnv(AGENT_ENV).AGENT_MNEMONIC;
  throw new Error(`unknown account "${who}"`);
};
const accountFor = async (who) => deriveUnifiedAccount(mnemonicFor(who), 0);

async function accountSequence(address) {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${address}`);
  if (!res.ok) throw new Error(`account ${address} not on chain yet (HTTP ${res.status})`);
  const body = await res.json();
  const acc = body.account?.base_account ?? body.account ?? {};
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}
async function broadcast(acc, mode, messages) {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber, sequence, fee: FEE, messages });
    return res;
  } finally { transport.disconnect(); }
}

const cmds = {
  async evmaddr(who) {
    const acc = await accountFor(who);
    const v = mnemonicToAccount(mnemonicFor(who));
    console.log(`${who} cosmos ${acc.cosmos}`);
    console.log(`${who} evm(sdk) ${acc.evm}`);
    console.log(`${who} evm(viem) ${v.address}`);
    console.log(`${who} evm match: ${acc.evm.toLowerCase() === v.address.toLowerCase()}`);
  },
  async evmkey(who, outfile) {
    if (!outfile) throw new Error("evmkey needs an outfile");
    const acc = await accountFor(who);
    const v = mnemonicToAccount(mnemonicFor(who));
    if (acc.evm.toLowerCase() !== v.address.toLowerCase()) throw new Error(`EVM derivation mismatch for ${who}; refusing to write key`);
    const pk = v.getHdKey().privateKey; // viem v2 HDAccount has no .privateKey; the HD key does
    if (!pk || pk.length !== 32) throw new Error(`no 32-byte HD private key for ${who}`);
    writeFileSync(outfile, "0x" + Buffer.from(pk).toString("hex") + "\n", { mode: 0o600 });
    chmodSync(outfile, 0o600);
    console.log(`${who} EVM key written to ${outfile} (mode 600) for ${v.address}`);
  },
  async register(who) {
    const acc = await accountFor(who);
    const st = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
    if (st.registered) { console.log(`${who} ${acc.cosmos}: ML-DSA-87 key already registered`); return; }
    const pop = signProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, keypair: acc.pqc });
    const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: pop });
    const res = await broadcast(acc, "classical", [msg]);
    console.log(res.code === 0 ? `${who} ${acc.cosmos}: ML-DSA-87 key registered  ${res.transactionHash}` : `REFUSED code ${res.code}: ${res.rawLog}`);
    if (res.code) process.exitCode = 1;
  },
  async send(from, to, uqor) {
    const acc = await accountFor(from);
    const toAcc = await accountFor(to);
    const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: acc.cosmos, toAddress: toAcc.cosmos, amount: [{ denom: "uqor", amount: String(uqor) }] } };
    const res = await broadcast(acc, "hybrid", [msg]);
    console.log(res.code === 0 ? `sent ${Number(uqor) / 1e6} QOR ${acc.cosmos} -> ${toAcc.cosmos}  ${res.transactionHash}` : `REFUSED code ${res.code}: ${res.rawLog}`);
    if (res.code) process.exitCode = 1;
  },
  async "window-status"(who) {
    const acc = await accountFor(who);
    const pqc = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
    console.log(`${who} ${acc.cosmos}  PQC: ${pqc.registered ? "registered" : "NOT registered"}`);
    const w = await evmWindowStatus({ rest: REST, address: acc.cosmos });
    console.log(w.found ? `  window: ${w.live ? "LIVE" : "not usable"}; ${w.remainingBlocks} blocks, ${w.remainingTxs} txs, ${w.remainingValue} uqor left` : "  window: none");
  },
  async "window-open"(who, blocks = "600", txs = "5", maxUqor = "5000000") {
    const acc = await accountFor(who);
    const msg = openEvmWindowMsg({ sender: acc.cosmos, blocks: BigInt(blocks), maxTxs: BigInt(txs), maxValue: BigInt(maxUqor) });
    const res = await broadcast(acc, "hybrid", [msg]);
    console.log(res.code === 0 ? `${who} window opened: ${blocks} blocks, ${txs} txs, ${Number(maxUqor) / 1e6} QOR budget  ${res.transactionHash}` : `REFUSED code ${res.code}: ${res.rawLog}`);
    if (res.code) process.exitCode = 1;
  },
  async "result-hash"(taskId) {
    const tasks = JSON.parse(readFileSync("agent/tasks.json", "utf8"));
    const task = tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`no task ${taskId}`);
    const intentHash = keccak256(toHex(new TextEncoder().encode(`TaskSentry:task:v1|${task.id}|${task.title}|${task.scope}|${task.description}`)));
    const stepHashes = (task.steps ?? []).map((s) => keccak256(toHex(new TextEncoder().encode(`step:${task.id}:${s}`))));
    const resultHash = keccak256(encodePacked(["bytes32", "bytes32[]"], [intentHash, stepHashes]));
    console.log(`task ${task.id} intent ${intentHash}`);
    console.log(`task ${task.id} result ${resultHash}`);
  },
  // Submits a REAL forged completion tx (not a simulation) so the revert is
  // visible on chain. Expects the tx to revert (BadPqcSignature). Needs
  // LEDGER_ADDRESS and PRIVATE_KEY in env. The task must be Accepted.
  async "attack-tx"(taskId) {
    const ledger = (process.env.LEDGER_ADDRESS ?? "").trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(ledger)) throw new Error("Set LEDGER_ADDRESS");
    const k = process.env.PRIVATE_KEY?.trim();
    if (!k) throw new Error("Set PRIVATE_KEY");
    const diana = defineChain({ id: 9800, name: "QoreChain Testnet", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } } });
    const abi = parseAbi([
      "function completeTask(uint256 taskId, bytes32 resultHash, bytes mldsaSignature)",
      "function completionMessage(uint256 taskId, bytes32 resultHash, uint256 nonce) view returns (bytes)",
      "function agentNonce(address agent) view returns (uint256)",
      "function tasks(uint256) view returns (address principal, address agent, bytes32 intentHash, uint256 reward, uint256 deadline, uint8 status, bytes32 resultHash)",
    ]);
    const pub = createPublicClient({ chain: diana, transport: http() });
    const agent = await accountFor("agent");
    const nonce = await pub.readContract({ address: ledger, abi, functionName: "agentNonce", args: [agent.evm] });
    const resultHash = keccak256(toHex(new TextEncoder().encode("attacker result")));
    const message = await pub.readContract({ address: ledger, abi, functionName: "completionMessage", args: [BigInt(taskId), resultHash, nonce] });
    const forged = pqcSign(generatePqcKeypair().secretKey, Uint8Array.from(Buffer.from(message.slice(2), "hex")));
    console.log(`attacker submits forged completion #${nonce} for task ${taskId} (${forged.length}-byte ML-DSA-87 sig, wrong key)`);
    const wallet = createWalletClient({ account: privateKeyToAccount(k), chain: diana, transport: http() });
    const hash = await wallet.writeContract({ address: ledger, abi, functionName: "completeTask", args: [BigInt(taskId), resultHash, toHex(forged)], gas: 1_000_000n });
    const r = await pub.waitForTransactionReceipt({ hash });
    console.log(`  attack tx ${hash}  status: ${r.status} (reverted = ledger refused it on chain)`);
    console.log(`  https://explore.qore.network/tx/${hash}`);
  },
};

const [cmd, ...args] = process.argv.slice(2);
if (!cmds[cmd]) { console.error(`unknown command "${cmd}"`); process.exit(1); }
cmds[cmd](...args).catch((e) => { console.error(`error: ${e?.message ?? e}`); process.exitCode = 1; });
