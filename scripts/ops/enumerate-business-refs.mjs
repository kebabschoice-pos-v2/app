/**
 * READ-ONLY. Enumerates every public table that stores business_id and counts
 * rows per business, so a consolidation plan can be written without guessing.
 *
 * Usage: node scripts/ops/enumerate-business-refs.mjs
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
if (!url || !serviceKey) {
  console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

const OWNER = "52eff838-44db-4604-a568-0f086450d952";
const KEEP = "eec6999f-d71e-427a-8c0b-c104e198c063";
const DROP = "5fecce3d-92ee-430b-af5c-fbc9e9951bcb";

async function main() {
  // 1. Discover tables from PostgREST OpenAPI
  const openapiRes = await fetch(`${url}/rest/v1/`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!openapiRes.ok) {
    console.error("Cannot read PostgREST OpenAPI:", openapiRes.status, await openapiRes.text());
    process.exit(1);
  }
  const openapi = await openapiRes.json();
  const definitions = openapi.definitions || openapi.components?.schemas || {};
  const tables = Object.keys(definitions).filter((t) => !t.startsWith("_"));

  const client = createClient(url, serviceKey, { auth: { persistSession: false } });

  // 2. Keep only tables that expose a business_id column
  const withBusinessId = [];
  for (const table of tables) {
    const props = definitions[table]?.properties || {};
    if (Object.prototype.hasOwnProperty.call(props, "business_id")) {
      withBusinessId.push(table);
    }
  }

  console.log(`=== ${withBusinessId.length} tables carry business_id ===\n`);
  console.log("table".padEnd(28), "KEEP(eec6999f)".padEnd(16), "DROP(5fecce3d)".padEnd(16), "other", "NULL");
  console.log("-".repeat(84));

  const plan = {};
  for (const table of withBusinessId) {
    const [keep, drop, nulls] = await Promise.all([
      client.from(table).select("business_id", { count: "exact", head: true }).eq("business_id", KEEP),
      client.from(table).select("business_id", { count: "exact", head: true }).eq("business_id", DROP),
      client.from(table).select("business_id", { count: "exact", head: true }).is("business_id", null),
    ]);
    const keepCount = keep.error ? -1 : keep.count ?? 0;
    const dropCount = drop.error ? -1 : drop.count ?? 0;
    const nullCount = nulls.error ? -1 : nulls.count ?? 0;
    const total = await client.from(table).select("business_id", { count: "exact", head: true });
    const other = total.error ? -1 : (total.count ?? 0) - Math.max(0, keepCount) - Math.max(0, dropCount) - Math.max(0, nullCount);

    plan[table] = { keep: keepCount, drop: dropCount, null: nullCount, other };
    console.log(
      table.padEnd(28),
      String(keepCount).padEnd(16),
      String(dropCount).padEnd(16),
      String(other).padEnd(5),
      nullCount,
    );
  }

  // 3. Tables with outlet_id but no business_id (need outlet remap awareness)
  const withOutletId = tables.filter((t) => {
    const props = definitions[t]?.properties || {};
    return Object.prototype.hasOwnProperty.call(props, "outlet_id") && !withBusinessId.includes(t);
  });
  console.log(`\n=== ${withOutletId.length} tables carry outlet_id but no business_id ===`);
  console.log(withOutletId.join(", "));

  // 4. Businesses owned by the target owner
  const { data: bizRows } = await client
    .from("businesses")
    .select("id, name, owner_id, created_at")
    .eq("owner_id", OWNER);
  console.log(`\n=== businesses owned by ${OWNER.slice(0, 8)} ===`);
  for (const b of bizRows || []) console.log(b.id, "|", b.name, "|", b.created_at);

  fs.mkdirSync(path.join(process.cwd(), ".omc", "artifacts"), { recursive: true });
  const out = path.join(process.cwd(), ".omc", "artifacts", "business-refs-plan.json");
  fs.writeFileSync(
    out,
    JSON.stringify({ generatedFor: { KEEP, DROP, OWNER }, plan, withOutletId, businesses: bizRows }, null, 2),
  );
  console.log(`\nWritten: ${out}`);
}

main().catch((err) => {
  console.error("Enumeration failed:", err);
  process.exit(1);
});
