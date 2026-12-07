/**
 * READ-ONLY BACKUP. Dumps every row of every business_id-bearing table for the
 * two businesses being consolidated, plus the outlets and business rows.
 *
 * Usage: node scripts/ops/backup-before-consolidation.mjs
 * Output: .omc/artifacts/backup-<timestamp>.json
 */
import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";

const env = {};
fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8")
  .split("\n")
  .forEach((line) => {
    const [k, ...v] = line.trim().split("=");
    if (k && v.length) env[k.trim()] = v.join("=").trim();
  });

const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

const TARGET_BUSINESSES = [
  "eec6999f-d71e-427a-8c0b-c104e198c063",
  "5fecce3d-92ee-430b-af5c-fbc9e9951bcb",
];

async function main() {
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });

  const openapiRes = await fetch(`${url}/rest/v1/`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  const openapi = await openapiRes.json();
  const definitions = openapi.definitions || openapi.components?.schemas || {};
  const tables = Object.keys(definitions).filter((t) => !t.startsWith("_"));

  const dump = { capturedAt: new Date().toISOString(), businesses: TARGET_BUSINESSES, tables: {} };
  let totalRows = 0;

  for (const table of tables) {
    const props = definitions[table]?.properties || {};
    if (!Object.prototype.hasOwnProperty.call(props, "business_id")) continue;

    const rows = [];
    let from = 0;
    const PAGE = 1000;
    for (;;) {
      const { data, error } = await client
        .from(table)
        .select("*")
        .in("business_id", TARGET_BUSINESSES)
        .range(from, from + PAGE - 1);
      if (error) {
        console.log(`  ! ${table}: ${error.message}`);
        break;
      }
      rows.push(...(data || []));
      if (!data || data.length < PAGE) break;
      from += PAGE;
    }
    dump.tables[table] = rows;
    totalRows += rows.length;
    console.log(`  ${table.padEnd(26)} ${rows.length} rows`);
  }

  // Businesses + their outlets, verbatim
  const { data: businesses } = await client.from("businesses").select("*").in("id", TARGET_BUSINESSES);
  const { data: outlets } = await client.from("outlets").select("*").in("business_id", TARGET_BUSINESSES);
  dump.businessRows = businesses || [];
  dump.outletRows = outlets || [];

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join(process.cwd(), ".omc", "artifacts");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `backup-${stamp}.json`);
  fs.writeFileSync(outFile, JSON.stringify(dump, null, 2));

  console.log(`\nTotal rows captured: ${totalRows}`);
  console.log(`Backup written: ${outFile}`);
  console.log(`Size: ${(fs.statSync(outFile).size / 1024).toFixed(1)} KB`);
}

main().catch((err) => {
  console.error("Backup failed:", err);
  process.exit(1);
});
