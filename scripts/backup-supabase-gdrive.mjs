#!/usr/bin/env node
/**
 * Supabase Postgres -> encrypted backup -> Google Drive (via rclone).
 *
 * Modes:
 *   incremental — rows with updated_at/created_at in last 25h (tables with time column)
 *   full        — entire business dataset (explicit columns; excludes heavy blobs)
 *
 * Env:
 *   SUPABASE_DB_URL or DATABASE_URL
 *   BACKUP_ENCRYPTION_KEY
 *   RCLONE_GDRIVE_CONF_B64 (optional locally if ~/.config/rclone/rclone.conf exists)
 *   BACKUP_REMOTE=gdrive  (rclone remote name)
 */
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { encryptJsonPayload } from "./backup-lib/crypto.mjs";
import { uploadFile, pruneRemoteBackups, writeRcloneConfigFromEnv } from "./backup-lib/rclone.mjs";
import { BACKUP_TABLES, INCREMENTAL_LOOKBACK_HOURS } from "./backup-lib/table-config.mjs";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_REF = "xivhtjwylpitulecylrh";

function parseArgs(argv) {
  const args = { mode: "incremental", dryRun: false, skipUpload: false, skipRetention: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--full") args.mode = "full";
    else if (a === "--incremental") args.mode = "incremental";
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--no-upload") args.skipUpload = true;
    else if (a === "--no-retention") args.skipRetention = true;
    else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

function usage() {
  console.log(`Usage: node scripts/backup-supabase-gdrive.mjs [--incremental|--full] [--dry-run] [--no-upload] [--no-retention]`);
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/**
 * @param {import('pg').Client} client
 * @param {{ name: string, columns: string[], timeColumn: string | null }} spec
 * @param {'incremental' | 'full'} mode
 */
async function exportTable(client, spec, mode) {
  const cols = spec.columns.map(quoteIdent).join(", ");
  const params = [];
  let where = "";
  if (mode === "incremental") {
    if (!spec.timeColumn) {
      return { name: spec.name, rows: [], skipped: "no_time_column" };
    }
    params.push(INCREMENTAL_LOOKBACK_HOURS);
    where = ` WHERE ${quoteIdent(spec.timeColumn)} >= (now() AT TIME ZONE 'utc') - ($1::int * interval '1 hour')`;
  }
  const sql = `SELECT ${cols} FROM public.${quoteIdent(spec.name)}${where}`;
  try {
    const res = await client.query(sql, params);
    return { name: spec.name, rows: res.rows, skipped: null };
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? err.code : "";
    if (code === "42P01") {
      return { name: spec.name, rows: [], skipped: "missing_table" };
    }
    throw new Error(`${spec.name}: ${err.message || err}`);
  }
}

function backupFileStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    usage();
    process.exit(0);
  }

  const dbUrl = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
  const encKey = process.env.BACKUP_ENCRYPTION_KEY;
  const remoteName = process.env.BACKUP_REMOTE || "gdrive";

  if (!encKey && !args.dryRun) {
    throw new Error("Set BACKUP_ENCRYPTION_KEY");
  }

  const payload = {
    format: 1,
    mode: args.mode,
    projectRef: PROJECT_REF,
    capturedAt: new Date().toISOString(),
    lookbackHours: args.mode === "incremental" ? INCREMENTAL_LOOKBACK_HOURS : null,
    tables: {},
    meta: { rowCounts: {}, skipped: {} },
  };

  let client;
  if (dbUrl) {
    client = new Client({
      connectionString: dbUrl,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 60_000,
    });
    await client.connect();
  } else if (args.dryRun) {
    console.log("[dry-run] No DATABASE_URL — skipping Postgres export");
  } else {
    throw new Error("Set SUPABASE_DB_URL or DATABASE_URL");
  }

  try {
    if (client) {
      for (const spec of BACKUP_TABLES) {
        const out = await exportTable(client, spec, args.mode);
        payload.tables[spec.name] = out.rows;
        payload.meta.rowCounts[spec.name] = out.rows.length;
        if (out.skipped) payload.meta.skipped[spec.name] = out.skipped;
        if (!args.dryRun || out.rows.length > 0) {
          console.log(`  ${spec.name.padEnd(32)} ${String(out.rows.length).padStart(6)}${out.skipped ? ` (${out.skipped})` : ""}`);
        }
      }
    }
  } finally {
    if (client) await client.end();
  }

  const stamp = backupFileStamp();
  const prefix = args.mode === "full" ? "backup-full" : "backup-incremental";
  const fileName = `${prefix}-${stamp}.enc`;
  const subdir = args.mode === "full" ? "weekly" : "daily";
  const remoteDir = `${remoteName}:KebabsChoicePOS-Backups/${subdir}`;
  const remotePath = `${remoteDir}/${fileName}`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kbcp-backup-"));
  const localPath = path.join(tmpDir, fileName);

  if (args.dryRun && !dbUrl) {
    const fake = encryptJsonPayload({ ...payload, tables: { _dry_run: [] } }, encKey || "dry-run-test-key-32chars-minimum!!");
    console.log(`[dry-run] Would write ~${fake.length} byte encrypted blob as ${remotePath}`);
    return;
  }

  const encrypted = encryptJsonPayload(payload, encKey);
  fs.writeFileSync(localPath, encrypted);
  console.log(`\nEncrypted backup: ${localPath} (${(encrypted.length / 1024).toFixed(1)} KB)`);

  if (args.skipUpload || args.dryRun) {
    console.log(args.dryRun ? `[dry-run] Skipping upload to ${remotePath}` : "Skipping upload (--no-upload)");
    return;
  }

  const configPath = writeRcloneConfigFromEnv();
  uploadFile(localPath, remotePath, { configPath });
  console.log(`Uploaded -> ${remotePath}`);

  if (!args.skipRetention) {
    if (args.mode === "incremental") {
      pruneRemoteBackups(remoteDir, {
        prefix: "backup-incremental-",
        maxAgeMs: 30 * 24 * 60 * 60 * 1000,
      }, { configPath });
    } else {
      pruneRemoteBackups(remoteDir, {
        prefix: "backup-full-",
        maxAgeMs: 12 * 7 * 24 * 60 * 60 * 1000,
      }, { configPath });
    }
    console.log("Retention prune complete");
  }
}

main().catch((err) => {
  console.error("Backup failed:", err.message || err);
  process.exit(1);
});