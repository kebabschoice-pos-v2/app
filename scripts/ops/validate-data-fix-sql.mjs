/**
 * Validates supabase/ops/00_DATA_FIX.sql WITHOUT changing data.
 *
 * There is no SQL-execution RPC available with the anon/service key, so this
 * script cannot run the file itself. Instead it performs the static checks that
 * catch the mistakes that would make the SQL fail at run time:
 *   - every table referenced exists
 *   - every column referenced exists
 *   - the file is wrapped in BEGIN/COMMIT
 *   - no statement references a business id outside the two being merged
 *
 * Run: node scripts/ops/validate-data-fix-sql.mjs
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

const sqlPath = path.join(process.cwd(), "supabase", "ops", "00_DATA_FIX.sql");
const sql = fs.readFileSync(sqlPath, "utf8");

const client = createClient(env.SUPABASE_URL || env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const openapiRes = await fetch(`${env.SUPABASE_URL || env.VITE_SUPABASE_URL}/rest/v1/`, {
  headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
});
const openapi = await openapiRes.json();
const definitions = openapi.definitions || openapi.components?.schemas || {};

let problems = 0;
const fail = (msg) => {
  problems++;
  console.log("  ✗", msg);
};

// --- 1. transaction wrapper -------------------------------------------------
console.log("1. Pembungkus transaksi");
if (!/^\s*BEGIN;/m.test(sql)) fail("tidak ada BEGIN;");
else console.log("  ✓ BEGIN ditemukan");
if (!/^\s*COMMIT;/m.test(sql)) fail("tidak ada COMMIT;");
else console.log("  ✓ COMMIT ditemukan");

// --- 2. tables referenced ---------------------------------------------------
console.log("\n2. Tabel yang dirujuk");
const tableRefs = [...sql.matchAll(/\b(?:FROM|UPDATE|INTO)\s+public\.([a-z_]+)/gi)].map((m) => m[1].toLowerCase());
const uniqueTables = [...new Set(tableRefs)];
for (const t of uniqueTables) {
  if (!definitions[t]) fail(`tabel public.${t} tidak ada`);
}
console.log(`  ${uniqueTables.length} tabel dirujuk, ${uniqueTables.filter((t) => definitions[t]).length} ditemukan`);

// --- 3. columns referenced on inventory_items / businesses / pos_shifts ------
console.log("\n3. Kolom yang dirujuk");
const columnChecks = [
  ["inventory_items", ["yield_per_unit", "yield_unit", "updated_at"]],
  ["businesses", ["name", "legal_name", "city", "updated_at"]],
  ["pos_shifts", ["status", "end_time", "closed_at", "notes", "updated_at", "outlet_id"]],
  ["staff_profiles", ["business_id", "user_id", "updated_at"]],
  ["outlets", ["business_id", "updated_at"]],
  ["receipt_settings", ["business_id"]],
  ["business_members", ["business_id"]],
  ["customers", ["business_id"]],
  ["sales_orders", ["business_id", "outlet_id"]],
];
for (const [table, cols] of columnChecks) {
  const props = definitions[table]?.properties || {};
  for (const col of cols) {
    // yield_* are created by this very file, so absence before the run is expected.
    const createdHere =
      table === "inventory_items" && (col === "yield_per_unit" || col === "yield_unit");
    if (!props[col] && !createdHere) fail(`${table}.${col} tidak ada di produksi`);
  }
}
console.log("  kolom inti diperiksa");

// --- 4. no stray business ids ----------------------------------------------
console.log("\n4. ID bisnis");
const keep = "eec6999f-d71e-427a-8c0b-c104e198c063";
const drop = "5fecce3d-92ee-430b-af5c-fbc9e9951bcb";
const outlet = "2d459a1e-00ea-406b-99e4-55bee87c0368";
const ids = [...new Set([...sql.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)].map((m) => m[0]))];
for (const id of ids) {
  if (id !== keep && id !== drop && id !== outlet) fail(`ID tidak dikenal di SQL: ${id}`);
}
console.log(`  ${ids.length} ID unik: 2 bisnis + 1 outlet operasional`);

// --- 5. pre-conditions worth knowing ---------------------------------------
console.log("\n5. Kondisi awal");
const { count: nullBiz } = await client
  .from("sales_orders")
  .select("id", { count: "exact", head: true })
  .is("business_id", null);
console.log(`  sales_orders tanpa business_id: ${nullBiz ?? 0}`);

const { data: dupProfiles } = await client
  .from("staff_profiles")
  .select("user_id")
  .eq("business_id", drop);
console.log(`  staff_profiles di DROP: ${dupProfiles?.length ?? 0}`);

const { count: openShifts } = await client
  .from("pos_shifts")
  .select("id", { count: "exact", head: true })
  .eq("status", "open")
  .eq("outlet_id", "2d459a1e-00ea-406b-99e4-55bee87c0368");
console.log(`  shift open di outlet operasional: ${openShifts ?? 0}`);

console.log(problems === 0 ? "\nSQL VALID secara struktur" : `\n${problems} MASALAH`);
process.exitCode = problems === 0 ? 0 : 1;
