// demo-offline.mjs - offline proof of the crypto path TaskSentry relies on.
// No network, no chain, no keys on disk: a fresh ML-DSA-87 keypair is
// generated in memory, a TaskLedger completion message is signed, and the
// signature is verified — including the two negative cases (tampered message,
// wrong key). The sizes are checked against FIPS 204.
//
// Run: node scripts/demo-offline.mjs
// Exit code 0 only if every check passes.
import { generatePqcKeypair, pqcSign, pqcVerify } from "@qorechain/sdk";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";

const msg = new TextEncoder().encode("TaskSentry:complete:v1|9800|task-01|result: counter reads 42");
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failures++;
};

// 1. Key sizes against FIPS 204 (ML-DSA-87: pk 2592, sk 4896, sig 4627).
const kp = generatePqcKeypair();
check("ML-DSA-87 public key is 2592 bytes (FIPS 204)", kp.publicKey.length === 2592, `${kp.publicKey.length} bytes`);
check("ML-DSA-87 secret key is 4896 bytes (FIPS 204)", kp.secretKey.length === 4896, `${kp.secretKey.length} bytes`);

// 2. Sign with the QoreChain SDK and verify with the SDK.
const sig = pqcSign(kp.secretKey, msg);
check("ML-DSA-87 signature is 4627 bytes (FIPS 204)", sig.length === 4627, `${sig.length} bytes`);
check("SDK verifies its own signature", pqcVerify(kp.publicKey, msg, sig) === true);

// 3. Cross-library check: the same signature verifies with @noble/post-quantum.
//    This is the independent implementation the ledger's pqcVerify precompile
//    must agree with on chain.
check("@noble/post-quantum verifies the SDK signature", ml_dsa87.verify(kp.publicKey, msg, sig) === true);

// 4. Negative: a tampered message must NOT verify.
const tampered = new TextEncoder().encode("TaskSentry:complete:v1|9800|task-01|result: counter reads 43");
check("tampered message does NOT verify (SDK)", pqcVerify(kp.publicKey, tampered, sig) === false);
check("tampered message does NOT verify (noble)", ml_dsa87.verify(kp.publicKey, tampered, sig) === false);

// 5. Negative: a signature from a different key must NOT verify — this is
//    the exact forgery the TaskLedger attack demo simulates on chain.
const attacker = generatePqcKeypair();
const forged = pqcSign(attacker.secretKey, msg);
check("forged signature (wrong key) does NOT verify (SDK)", pqcVerify(kp.publicKey, msg, forged) === false);
check("forged signature (wrong key) does NOT verify (noble)", ml_dsa87.verify(kp.publicKey, msg, forged) === false);
check("forged signature DOES verify under the attacker's own key (sanity)", pqcVerify(attacker.publicKey, msg, forged) === true);

// 6. Deterministic re-sign: ML-DSA is deterministic, so signing the same
//    message twice with the same key must give the same signature.
const sig2 = pqcSign(kp.secretKey, msg);
check("signing is deterministic (same key + message = same signature)", Buffer.from(sig).equals(Buffer.from(sig2)));

console.log(failures === 0 ? "\noffline demo: all checks passed" : `\noffline demo: ${failures} check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
