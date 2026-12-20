/**
 * Fixture regresi: snapshot analytics fallback (PJ01 / Pasar Jumat).
 * Dijalankan via tsx dari test-integration.mjs (path alias @/*).
 */
import assert from "node:assert/strict";
import {
  buildSnapshotAnalyticsFallback,
  preferSnapshotWhenAnalyticsEmpty,
} from "../src/lib/snapshot-analytics-fallback.ts";

const businessId = "biz-pj01";
const outletPj = {
  id: "out-pj01",
  name: "Kebab's Choice - Pasar Jumat",
  business_id: businessId,
};
const products = [
  { id: "m1", name: "Original", price: 9000, active: true },
  { id: "m2", name: "Black Signature", price: 12000, active: true },
  { id: "m3", name: "Black Original", price: 10000, active: true },
  { id: "m4", name: "Kebab Mini", price: 7000, active: true },
  { id: "m5", name: "Kebab Jumbo", price: 15000, active: true },
  { id: "m6", name: "Kebab Box", price: 20000, active: true },
  { id: "m7", name: "Paket Hemat", price: 18000, active: true },
];
const menuRecipes = {
  m1: {
    items: [
      { inventory_item_id: "inv-tortilla", ingredient_name: "Tortilla", quantity: 1, unit: "pcs" },
      { inventory_item_id: "inv-beef", ingredient_name: "Daging", quantity: 20, unit: "gram" },
    ],
  },
};
const snapshot = {
  businessId,
  outlets: [outletPj],
  products,
  orders: [
    {
      id: "ord-1",
      business_id: businessId,
      outlet_id: outletPj.id,
      status: "paid",
      created_at: "2026-12-19T10:00:00+07:00",
      total: 18000,
      total_amount: 18000,
      items: [{ product_id: "m1", name: "Original", quantity: 2, unit_price: 9000 }],
    },
  ],
  orderItems: [{ order_id: "ord-1", product_id: "m1", name: "Original", quantity: 2 }],
  inventory: [
    {
      id: "inv-tortilla",
      name: "Tortilla",
      cost_price: 25000,
      unit: "pack",
      yield_per_unit: 20,
      yield_unit: "pcs",
    },
    {
      id: "inv-beef",
      name: "Daging Sapi",
      cost_price: 120000,
      unit: "pcs",
      yield_per_unit: 2000,
      yield_unit: "gram",
    },
  ],
  menuRecipes,
};

const filter = { dateRange: "last_30_days" as const, outletId: "all" as const };
const summary = buildSnapshotAnalyticsFallback(snapshot as any, businessId, filter);

assert.equal(products.filter((p) => p.active).length, 7);
assert.ok(summary.menuItems.length >= 1);
assert.ok(summary.outlets.some((o) => String(o.name || "").includes("Pasar Jumat")));

const merged = preferSnapshotWhenAnalyticsEmpty(
  snapshot as any,
  businessId,
  filter,
  { ...summary, menuItems: [], outlets: [], totalRevenue: 0, totalOrders: 0 },
);
assert.ok(merged.menuItems.some((m) => (m.soldCount || 0) > 0));
assert.ok(merged.outlets.some((o) => (o.revenue || 0) > 0));

console.log("SNAPSHOT_FALLBACK_FIXTURE_OK");