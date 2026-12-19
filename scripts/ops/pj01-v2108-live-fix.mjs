/**
 * Perbaikan data live PJ01 (Supabase production) — v2.0.108
 * Jalankan: node scripts/ops/pj01-v2108-live-fix.mjs
 */
import { createClient } from "@supabase/supabase-js";
import fs from "fs";
import path from "path";

function loadEnv() {
  const envPath = path.join(process.cwd(), ".env.local");
  const envText = fs.readFileSync(envPath, "utf8");
  return Object.fromEntries(
    envText
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith("#") && l.includes("="))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
      }),
  );
}

const env = loadEnv();
const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

const client = createClient(url, key, { auth: { persistSession: false } });

const BIZ = "d34e4d9c-b59a-47b8-8719-84c058b234f6";
const OUTLET = "fab4a0c3-c79c-4871-bf8c-450b15639339";
const ADDR =
  "Jl. Abdul Fatah, RT.07/RW.04, Cibitung Tengah, Kec. Tenjolaya, Kab. Bogor, Jawa Barat 16371";

const PRODUCT_BLACK_SIG = "9381fc7d-667e-473c-b018-9bb644f83484";
const PRODUCT_ORIGINAL = "8e667718-7978-48f5-a261-21a0d9e34e9f";
const MENU_BLACK_SIG = "c080a618-03cb-4ca9-8d35-3b8e62ce49a6";
const MENU_ORIGINAL = "e0015442-48f9-417e-ac69-34728e5c6120";
const PRODUCT_GYYT = "88084113-fad2-4f07-be82-747e0e68ca05";
const MENU_GYYT = "88084113-fad2-4f07-be82-747e0e68ca05";

const TORTILLA_BLACK_S = "9c594b2e-1007-4ecc-bdf4-06515a11fd52";
const TORTILLA_BLACK_L = "393c1c7e-9e49-4f51-9675-c354693eb617";

const TEMPLATE = {
  S: "7b7d8c7d-de1e-4a59-9231-92f0d6f5466e",
  L: "80eeab54-2fd7-46b7-ab7a-98033dab38bc",
  XL: "5835c73c-ccff-4d49-b544-c7d2177ed103",
};

async function cloneRecipeItems(sourceRecipeId, targetRecipeId, swaps = {}) {
  const { data: items, error } = await client
    .from("recipe_items")
    .select("*")
    .eq("recipe_id", sourceRecipeId);
  if (error) throw error;
  if (!items?.length) return;
  const rows = items.map((ri) => {
    let invId = ri.inventory_item_id;
    let name = ri.ingredient_name;
    if (swaps.byInventory?.[invId]) {
      const s = swaps.byInventory[invId];
      invId = s.id;
      name = s.name;
    } else if (swaps.byName?.[name]) {
      const s = swaps.byName[name];
      invId = s.id;
      name = s.name;
    }
    if (swaps.dropNames?.includes(ri.ingredient_name)) return null;
    return {
      recipe_id: targetRecipeId,
      inventory_item_id: invId,
      ingredient_name: name,
      quantity: ri.quantity,
      unit: ri.unit,
      cost_estimate: ri.cost_estimate,
      cost_per_unit: ri.cost_per_unit,
    };
  });
  const clean = rows.filter(Boolean);
  if (clean.length) {
    const { error: insErr } = await client.from("recipe_items").insert(clean);
    if (insErr) throw insErr;
  }
}

async function upsertMenuRecipe({ productId, menuItemId, label, templateRecipeId, swaps }) {
  const name = label;
  const { data: existing } = await client
    .from("menu_recipes")
    .select("id")
    .eq("business_id", BIZ)
    .eq("product_id", productId)
    .eq("name", name)
    .maybeSingle();

  let recipeId = existing?.id;
  if (!recipeId) {
    const { data: inserted, error } = await client
      .from("menu_recipes")
      .insert({
        business_id: BIZ,
        product_id: productId,
        menu_item_id: menuItemId,
        name,
        yield_portions: 1,
        notes: `Standard BOM (${name.split(" - ").pop()}).`,
        total_cost: 0,
        cost_per_portion: 0,
      })
      .select("id")
      .single();
    if (error) throw error;
    recipeId = inserted.id;
  } else {
    await client.from("recipe_items").delete().eq("recipe_id", recipeId);
  }

  await cloneRecipeItems(templateRecipeId, recipeId, swaps);

  const { data: sumRows } = await client
    .from("recipe_items")
    .select("cost_estimate")
    .eq("recipe_id", recipeId);
  const total = (sumRows || []).reduce((a, r) => a + Number(r.cost_estimate || 0), 0);
  await client
    .from("menu_recipes")
    .update({ total_cost: total, cost_per_portion: total, updated_at: new Date().toISOString() })
    .eq("id", recipeId);

  return recipeId;
}

async function main() {
  console.log("=== PJ01 live fix v2.0.108 ===");

  // 1a. Harga beli Tortilla Black per pcs
  for (const id of [TORTILLA_BLACK_S, TORTILLA_BLACK_L]) {
    const { error } = await client
      .from("inventory_items")
      .update({
        cost_price: 1250,
        yield_per_unit: 1,
        yield_unit: "pcs",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw error;
  }
  console.log("OK: Tortilla Black S/L → Rp 1.250/pcs");

  const blackSwaps = {
    byName: {
      "Tortilla S": { id: TORTILLA_BLACK_S, name: "Tortilla Black S" },
      "Tortilla L": { id: TORTILLA_BLACK_L, name: "Tortilla Black L" },
      "Tortilla XL": { id: TORTILLA_BLACK_L, name: "Tortilla Black L" },
    },
    dropNames: ["Saus Barbecue"],
  };

  await upsertMenuRecipe({
    productId: PRODUCT_BLACK_SIG,
    menuItemId: MENU_BLACK_SIG,
    label: "Black Signature - S",
    templateRecipeId: TEMPLATE.S,
    swaps: blackSwaps,
  });
  await upsertMenuRecipe({
    productId: PRODUCT_BLACK_SIG,
    menuItemId: MENU_BLACK_SIG,
    label: "Black Signature - L",
    templateRecipeId: TEMPLATE.L,
    swaps: blackSwaps,
  });
  console.log("OK: menu_recipes Black Signature S/L");

  await upsertMenuRecipe({
    productId: PRODUCT_ORIGINAL,
    menuItemId: MENU_ORIGINAL,
    label: "Original - S",
    templateRecipeId: TEMPLATE.S,
    swaps: {},
  });
  await upsertMenuRecipe({
    productId: PRODUCT_ORIGINAL,
    menuItemId: MENU_ORIGINAL,
    label: "Original - L",
    templateRecipeId: TEMPLATE.L,
    swaps: {},
  });
  await upsertMenuRecipe({
    productId: PRODUCT_ORIGINAL,
    menuItemId: MENU_ORIGINAL,
    label: "Original - XL",
    templateRecipeId: TEMPLATE.XL,
    swaps: {},
  });
  console.log("OK: menu_recipes Original S/L/XL");

  // Gyyt: nonaktifkan produk & menu
  await client.from("products").update({ active: false, updated_at: new Date().toISOString() }).eq("id", PRODUCT_GYYT);
  await client.from("menu_items").update({ active: false, updated_at: new Date().toISOString() }).eq("id", MENU_GYYT);

  const { data: outRow } = await client.from("outlets").select("settings").eq("id", OUTLET).single();
  const settings = { ...(outRow?.settings || {}) };
  if (settings.menu_recipes && typeof settings.menu_recipes === "object") {
    delete settings.menu_recipes[PRODUCT_GYYT];
    delete settings.menu_recipes[MENU_GYYT];
  }
  if (settings.outlet_menu_assignments?.[PRODUCT_GYYT]) {
    settings.outlet_menu_assignments[PRODUCT_GYYT] = {
      ...settings.outlet_menu_assignments[PRODUCT_GYYT],
      available: false,
    };
  }
  console.log("OK: Gyyt dinonaktifkan");

  // Alamat outlet
  await client
    .from("outlets")
    .update({
      address: ADDR,
      settings: {
        ...settings,
        receipt: {
          ...(settings.receipt || {}),
          address: ADDR,
        },
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", OUTLET);
  console.log("OK: alamat Pasar Jumat diperbarui");

  // Tutup shift duplikat (sisakan 1 terbaru)
  const { data: openShifts, error: shErr } = await client
    .from("pos_shifts")
    .select("id,start_time,created_at,status")
    .eq("outlet_id", OUTLET)
    .eq("status", "open")
    .order("start_time", { ascending: false });
  if (shErr) throw shErr;
  if (openShifts && openShifts.length > 1) {
    const keep = openShifts[0];
    const toClose = openShifts.slice(1);
    for (const s of toClose) {
      await client
        .from("pos_shifts")
        .update({
          status: "closed",
          end_time: new Date().toISOString(),
          closed_at: new Date().toISOString(),
          notes: "Ditutup otomatis saat perbaikan v2.0.108 — shift duplikat.",
          updated_at: new Date().toISOString(),
        })
        .eq("id", s.id);
    }
    console.log(`OK: ${toClose.length} shift duplikat ditutup, aktif: ${keep.id}`);
  } else {
    console.log("OK: shift open ≤ 1");
  }

  // Set has_recipe flags
  await client
    .from("products")
    .update({ has_recipe: true })
    .in("id", [PRODUCT_BLACK_SIG, PRODUCT_ORIGINAL]);

  console.log("=== Selesai ===");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});