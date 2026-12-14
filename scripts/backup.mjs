// Firestore → JSON backup (Phase R2 / R4b). Dumps every users/{uid} document
// and all of its subcollections (muhasaba, focusLog, …) into one JSON file.
//
// Run by .github/workflows/backup.yml, which ENCRYPTS the output before it ever
// touches the repo. This script writes PLAINTEXT to a temp path — that path is
// git-ignored and the workflow deletes it after encrypting. Never commit it.
//
// Env:  FIREBASE_SERVICE_ACCOUNT  base64-encoded service-account JSON (same
//                                 value used by the Vercel functions).
// Usage: node scripts/backup.mjs [outPath]     (default: ./_backup.json)
//
// Also writes `${outPath}.sha` — a SHA-256 of the DATA ONLY (canonical,
// key-sorted, `exportedAt` excluded). The workflow compares it to
// backups/CHECKSUM to skip no-change runs. Hashing the whole file never
// matched (exportedAt changes every run), so every run committed.

import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

// Key-sorted JSON so the hash doesn't depend on the field order Firestore
// happens to return.
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    if (typeof v.toJSON === "function") return canonical(v.toJSON());
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) {
  console.error("FIREBASE_SERVICE_ACCOUNT not set — cannot back up.");
  process.exit(1);
}

initializeApp({
  credential: cert(
    JSON.parse(Buffer.from(raw, "base64").toString("utf-8"))
  ),
});
const db = getFirestore();

// Dump a document plus every subcollection under it (one level — the app only
// nests one deep: users/{uid}/{muhasaba|focusLog}/{id}).
async function dumpDocWithSubcollections(docRef) {
  const [snap, subcols] = await Promise.all([docRef.get(), docRef.listCollections()]);
  const out = { data: snap.exists ? snap.data() : null, subcollections: {} };
  for (const col of subcols) {
    const colSnap = await col.get();
    const map = {};
    colSnap.forEach((d) => { map[d.id] = d.data(); });
    out.subcollections[col.id] = map;
  }
  return out;
}

async function main() {
  const outPath = process.argv[2] || "_backup.json";
  const usersSnap = await db.collection("users").get();
  const users = {};
  for (const userDoc of usersSnap.docs) {
    users[userDoc.id] = await dumpDocWithSubcollections(userDoc.ref);
  }
  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    userCount: usersSnap.size,
    users,
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2));
  const dataSha = createHash("sha256")
    .update(canonical({ schemaVersion: payload.schemaVersion, users }))
    .digest("hex");
  writeFileSync(`${outPath}.sha`, dataSha + "\n");
  console.log(`Backed up ${usersSnap.size} user(s) -> ${outPath} (data sha ${dataSha.slice(0, 12)})`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error("Backup failed:", e); process.exit(1); });
