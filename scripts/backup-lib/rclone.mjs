/**
 * Thin wrapper around rclone for CI and local runs.
 */
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/** @returns {string | undefined} */
export function writeRcloneConfigFromEnv() {
  const b64 = process.env.RCLONE_GDRIVE_CONF_B64?.trim();
  if (!b64) return process.env.RCLONE_CONFIG?.trim();
  const dir = path.join(os.tmpdir(), `rclone-backup-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const confPath = path.join(dir, "rclone.conf");
  fs.writeFileSync(confPath, Buffer.from(b64, "base64"));
  return confPath;
}

/**
 * @param {string[]} args rclone args (without "rclone")
 * @param {{ configPath?: string }} opts
 */
export function runRclone(args, opts = {}) {
  const configPath = opts.configPath ?? writeRcloneConfigFromEnv();
  const fullArgs = configPath ? ["--config", configPath, ...args] : args;
  const res = spawnSync("rclone", fullArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });
  if (res.error) {
    throw new Error(`rclone not found: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`rclone ${args[0]} failed (${res.status}): ${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

/**
 * @param {string} localPath
 * @param {string} remotePath e.g. gdrive:KebabsChoicePOS-Backups/daily/file.enc
 */
export function uploadFile(localPath, remotePath, opts = {}) {
  runRclone(["copyto", localPath, remotePath], opts);
}

/**
 * Delete remote objects older than retention matching filename timestamp.
 * Expects names like backup-incremental-2026-12-18T190000Z.enc
 *
 * @param {string} remoteDir gdrive:KebabsChoicePOS-Backups/daily
 * @param {{ maxAgeMs: number, prefix: string }} policy
 */
export function pruneRemoteBackups(remoteDir, policy, opts = {}) {
  const listing = runRclone(["lsf", remoteDir], opts)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const cutoff = Date.now() - policy.maxAgeMs;
  const re = new RegExp(
    `^${policy.prefix.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}(\\d{4}-\\d{2}-\\d{2}T\\d{6}Z)\\.enc$`,
  );
  for (const name of listing) {
    const m = name.match(re);
    if (!m) continue;
    const iso = m[1].replace(
      /^(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
      "$1T$2:$3:$4Z",
    );
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts) || ts >= cutoff) continue;
    const remote = `${remoteDir.replace(/\/$/, "")}/${name}`;
    runRclone(["deletefile", remote], opts);
  }
}