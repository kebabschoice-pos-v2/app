#!/usr/bin/env node
/**
 * Decrypt & decompress a local .enc backup produced by backup-supabase-gdrive.mjs.
 * Writes pretty JSON to stdout or --out file.
 */
import fs from "fs";
import path from "path";
import { decryptJsonPayload } from "./backup-lib/crypto.mjs";

function parseArgs(argv) {
  const args = { out: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--out" && argv[i + 1]) {
      args.out = argv[++i];
    } else if (!args.file) args.file = argv[i];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const key = process.env.BACKUP_ENCRYPTION_KEY;
  if (!key) throw new Error("Set BACKUP_ENCRYPTION_KEY");
  if (!args.file) {
    console.error("Usage: node scripts/restore-backup-local.mjs <backup.enc> [--out restored.json]");
    process.exit(1);
  }
  const blob = fs.readFileSync(path.resolve(args.file));
  const payload = decryptJsonPayload(blob, key);
  const text = JSON.stringify(payload, null, 2);
  if (args.out) {
    fs.writeFileSync(args.out, text, "utf8");
    console.log(`Restored JSON written: ${args.out}`);
  } else {
    process.stdout.write(text);
  }
}

main().catch((err) => {
  console.error("Restore failed:", err.message || err);
  process.exit(1);
});