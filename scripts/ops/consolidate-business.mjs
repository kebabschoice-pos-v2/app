/**
 * Consolidates business 5fecce3d ("kebab", yang punya outlet operasional)
 * INTO business eec6999f (yang punya produk, menu, inventori, akun tablet).
 *
 * Idempotent. Safe to re-run. Backup already taken by
 * scripts/ops/backup-before-consolidation.mjs.
 *
 * Usage:
 *   node scripts/ops/consolidate-business.mjs --dry-run
 *   node scripts/ops/consolidate-business.mjs --apply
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

const KEEP = "eec6999f-d71e-427a-8c0b-c104e198c063";
const DROP = "5fecce3d-92ee-430b-af5c-fbc9e9951bcb";
const APPLY = process.argv.includes("--apply");
const log = (...a) => console.log(...a);
const step = (msg) => console.log(`\n--- ${msg}`);

const client = createClient(env.SUPABASE_URL || env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const report = { moved: {}, deleted: {}, skipped: {}, errors: [] };

function tally(kind, table, n) {
  if (!n) return;
  report[kind][table] = (report[kind][table] || 0) + n;
}

async function run(label, fn) {
  try {
    await fn();
  } catch (err) {
    report.errors.push(`${label}: ${err.message}`);
    console.error(`  ✗ ${label}: ${err.message}`);
  }
}

/** Move every row of a simple business_id-scoped table. */
async function moveTable(table, { onlyIds, where } = {}) {
  let q = client.from(table).select("id").eq("business_id", DROP);
  if (onlyIds) q = q.in("id", onlyIds);
  const { data: rows, error } = await q;
  if (error) throw new Error(error.message);
  if (!rows || rows.length === 0) {
    console.log(`  · ${table}: nothing to move`);
    return;
  }
  const ids = rows.map((r) => r.id);
  if (!APPLY) {
    console.log(`  → ${table}: would move ${ids.length}`);
    tally("moved", table, ids.length);
    return;
  }
  const { error: updErr } = await client.from(table).update({ business_id: KEEP }).in("id", ids);
  if (updErr) throw new Error(updErr.message);
  console.log(`  ✓ ${table}: moved ${ids.length}`);
  tally("moved", table, ids.length);
}

async function deleteRows(table, ids, reason) {
  if (!ids || ids.length === 0) return;
  if (!APPLY) {
    console.log(`  − ${table}: would delete ${ids.length} (${reason})`);
    tally("deleted", table, ids.length);
    return;
  }
  const { error } = await client.from(table).delete().in("id", ids);
  if (error) throw new Error(error.message);
  console.log(`  ✓ ${table}: deleted ${ids.length} (${reason})`);
  tally("deleted", table, ids.length);
}

async function main() {
  log(`MODE: ${APPLY ? "APPLY (menulis ke database)" : "DRY-RUN (tidak menulis)"}`);
  log(`KEEP = ${KEEP}  (mempertahankan produk/menu/inventori/akun tablet)`);
  log(`DROP = ${DROP}  (business lama yang isinya dipindahkan)`);

  // ---------------------------------------------------------------- 1. outlet
  step("1. Pindahkan outlet operasional ke bisnis KEEP");
  const { data: movingOutlets } = await client
    .from("outlets")
    .select("id,name,business_id")
    .eq("business_id", DROP);
  log(`  outlet di DROP: ${(movingOutlets || []).length}`);
  for (const o of movingOutlets || []) {
    log(`    - ${o.name} (${o.id.slice(0, 8)})`);
    if (APPLY) {
      const { error } = await client.from("outlets").update({ business_id: KEEP }).eq("id", o.id);
      if (error) throw new Error(`outlet ${o.id}: ${error.message}`);
    }
  }
  tally("moved", "outlets", (movingOutlets || []).length);

  // ----------------------------------------------- 2. staff_profiles (dedupe)
  step("2. staff_profiles: hapus duplikat, pindahkan yang unik");
  const { data: allStaff } = await client
    .from("staff_profiles")
    .select("id,user_id,full_name,business_id,outlet_id,role,face_descriptor");
  const keepStaff = (allStaff || []).filter((r) => r.business_id === KEEP);
  const dropStaff = (allStaff || []).filter((r) => r.business_id === DROP);
  const keepByUser = new Map(keepStaff.map((r) => [r.user_id, r]));
  const dupeStaffIds = [];
  const uniqueStaffIds = [];
  for (const r of dropStaff) {
    const twin = keepByUser.get(r.user_id);
    if (twin) {
      dupeStaffIds.push(r.id);
      log(`    duplikat: ${r.full_name} (user ${r.user_id.slice(0, 8)}) -> sudah ada ${twin.id.slice(0, 8)}`);
    } else {
      uniqueStaffIds.push(r.id);
      log(`    unik     : ${r.full_name} (user ${r.user_id.slice(0, 8)}) -> dipindahkan`);
    }
  }
  await deleteRows("staff_profiles", dupeStaffIds, "duplikat user_id yang sudah ada di KEEP");
  if (uniqueStaffIds.length) {
    if (APPLY) {
      const { error } = await client
        .from("staff_profiles")
        .update({ business_id: KEEP })
        .in("id", uniqueStaffIds);
      if (error) throw new Error(error.message);
    }
    console.log(`  ✓ staff_profiles: ${uniqueStaffIds.length} dipindahkan`);
    tally("moved", "staff_profiles", uniqueStaffIds.length);
  }

  // ------------------------------------------------- 3. customers (dedupe)
  step("3. customers: cegah duplikat nama/telepon");
  const { data: allCust } = await client
    .from("customers")
    .select("id,name,phone,business_id,total_spend,visits");
  const keepCust = (allCust || []).filter((r) => r.business_id === KEEP);
  const dropCust = (allCust || []).filter((r) => r.business_id === DROP);
  const phoneKey = (p) => (p ? String(p).replace(/\D/g, "") : "");
  const dupeCustIds = [];
  const uniqueCustIds = [];
  for (const c of dropCust) {
    const twin = keepCust.find(
      (k) =>
        (phoneKey(c.phone) && phoneKey(k.phone) === phoneKey(c.phone)) ||
        k.name.trim().toLowerCase() === c.name.trim().toLowerCase(),
    );
    if (twin) {
      dupeCustIds.push(c.id);
      log(`    duplikat: ${c.name} -> sudah ada ${twin.id.slice(0, 8)}, belanja digabung`);
      if (APPLY) {
        const { error } = await client
          .from("customers")
          .update({
            total_spend: (Number(twin.total_spend) || 0) + (Number(c.total_spend) || 0),
            visits: (Number(twin.visits) || 0) + (Number(c.visits) || 0),
          })
          .eq("id", twin.id);
        if (error) throw new Error(error.message);
      }
    } else {
      uniqueCustIds.push(c.id);
      log(`    unik     : ${c.name} -> dipindahkan`);
    }
  }
  await deleteRows("customers", dupeCustIds, "duplikat nama/telp, total belanja sudah digabung");
  if (uniqueCustIds.length) {
    if (APPLY) {
      const { error } = await client.from("customers").update({ business_id: KEEP }).in("id", uniqueCustIds);
      if (error) throw new Error(error.message);
    }
    console.log(`  ✓ customers: ${uniqueCustIds.length} dipindahkan`);
    tally("moved", "customers", uniqueCustIds.length);
  }

  // ----------------------------------- 4. simple business-scoped tables (move)
  step("4. Pindahkan tabel operasional bisnis");
  // NB: sales_order_items tidak punya business_id — ikut lewat order_id.
  for (const table of [
    "sales_orders",
    "pos_shifts",
    "cash_movements",
    "stock_movements",
    "stock_transfers",
    "stock_opnames",
    "waste_records",
    "purchase_orders",
    "suppliers",
    "vouchers",
    "open_bills",
    "kds_tickets",
    "staff_attendances",
    "staff_payrolls",
    "staff_shifts",
    "outlet_tables",
    "qris_transactions",
    "menu_recipes",
    "recipes",
    "ingredients",
    "ai_insights",
  ]) {
    await run(table, () => moveTable(table));
  }

  // ------------------------------------------------ 5. receipt_settings
  step("5. receipt_settings");
  const { data: dropReceipt } = await client
    .from("receipt_settings")
    .select("id")
    .eq("business_id", DROP);
  const { data: keepReceipt } = await client
    .from("receipt_settings")
    .select("id")
    .eq("business_id", KEEP);
  if ((dropReceipt || []).length > 0) {
    if ((keepReceipt || []).length === 0) {
      if (APPLY) {
        const { error } = await client
          .from("receipt_settings")
          .update({ business_id: KEEP })
          .eq("business_id", DROP);
        if (error) throw new Error(error.message);
      }
      console.log(`  ✓ receipt_settings: dipindahkan ke KEEP (KEEP belum punya)`);
      tally("moved", "receipt_settings", dropReceipt.length);
    } else {
      await deleteRows(
        "receipt_settings",
        dropReceipt.map((r) => r.id),
        "KEEP sudah punya receipt_settings (setting printer ada di outlets.settings)",
      );
    }
  }

  // ----------------------------------------- 6. shifts yang menggantung
  step("6. Tutup shift yang terbuka & basi (jangan ada 2 shift open per outlet)");
  const { data: openShifts } = await client
    .from("pos_shifts")
    .select("id,business_id,outlet_id,status,start_time")
    .eq("outlet_id", "2d459a1e-00ea-406b-99e4-55bee87c0368")
    .eq("status", "open");
  log(`  shift open: ${(openShifts || []).length}`);
  for (const s of openShifts || []) {
    log(`    - ${s.id.slice(0, 8)} mulai ${s.start_time}`);
  }
  if ((openShifts || []).length > 0) {
    const ids = openShifts.map((s) => s.id);
    if (APPLY) {
      const { error } = await client
        .from("pos_shifts")
        .update({
          status: "closed",
          end_time: new Date().toISOString(),
          notes: "Ditutup otomatis saat konsolidasi business_id — belum direkonsiliasi dengan uang fisik.",
          updated_at: new Date().toISOString(),
        })
        .in("id", ids);
      if (error) throw new Error(error.message);
    }
    console.log(`  ✓ pos_shifts: ${ids.length} shift open ditutup (aktual kas dibiarkan NULL)`);
    tally("moved", "pos_shifts:closed", ids.length);
  }

  // ------------------------------------------------- 7. business_members
  step("7. business_members (hindari keanggotaan ganda)");
  const { data: dropMembers } = await client
    .from("business_members")
    .select("id,user_id,role")
    .eq("business_id", DROP);
  for (const m of dropMembers || []) {
    log(`    ${m.role} user ${m.user_id.slice(0, 8)} -> hapus dari DROP`);
  }
  await deleteRows(
    "business_members",
    (dropMembers || []).map((m) => m.id),
    "keanggotaan dipindahkan ke KEEP / duplikat",
  );

  // ------------------------------------------------------- 8. nama bisnis
  step("8. Samakan profil bisnis");
  if (APPLY) {
    const { error } = await client
      .from("businesses")
      .update({
        name: "Kebab's Choice",
        legal_name: "Kebab's Choice",
        city: "Bogor",
        updated_at: new Date().toISOString(),
      })
      .eq("id", KEEP);
    if (error) throw new Error(error.message);
    console.log("  ✓ businesses: nama diseragamkan -> Kebab's Choice (Bogor)");
  } else {
    console.log("  → businesses: would rename KEEP -> Kebab's Choice (Bogor)");
  }

  // Tandai bisnis lama agar tidak pernah terpilih lagi di aplikasi.
  if (APPLY) {
    const { error } = await client
      .from("businesses")
      .update({
        name: "(ARSIP) kebab — jangan dipakai",
        is_active: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", DROP);
    if (error) throw new Error(error.message);
    console.log("  ✓ businesses: DROP ditandai ARSIP + is_active=false");
  } else {
    console.log("  → businesses: would mark DROP as ARSIP + is_active=false");
  }

  // ------------------------------------------- 9. verifikasi sisa di DROP
  step("9. Verifikasi: sisa baris di business DROP");
  const leftover = {};
  const openapiRes = await fetch(`${env.SUPABASE_URL || env.VITE_SUPABASE_URL}/rest/v1/`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  const openapi = await openapiRes.json();
  const definitions = openapi.definitions || openapi.components?.schemas || {};
  for (const table of Object.keys(definitions)) {
    if (table.startsWith("_")) continue;
    const props = definitions[table]?.properties || {};
    if (!Object.prototype.hasOwnProperty.call(props, "business_id")) continue;
    const { count } = await client
      .from(table)
      .select("business_id", { count: "exact", head: true })
      .eq("business_id", DROP);
    if (count && count > 0) leftover[table] = count;
  }
  if (Object.keys(leftover).length === 0) {
    log("  ✓ bersih — tidak ada baris tersisa di DROP");
  } else {
    log("  ! sisa:", JSON.stringify(leftover));
  }

  log("\n========== RINGKASAN ==========");
  log("moved  :", JSON.stringify(report.moved, null, 0));
  log("deleted:", JSON.stringify(report.deleted, null, 0));
  if (report.errors.length) {
    log("errors :", report.errors.join(" | "));
    process.exitCode = 1;
  }
  if (!APPLY) log("\nIni DRY-RUN. Jalankan dengan --apply untuk menulis.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
