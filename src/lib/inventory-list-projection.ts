/**
 * Proyeksi kolom untuk query daftar inventory / mutasi / waste.
 * Satu sumber agar API serverless dan fallback klien tidak menarik kolom berat.
 */

export const INVENTORY_ITEM_LIST_COLUMNS = [
  "id",
  "business_id",
  "outlet_id",
  "name",
  "category",
  "unit",
  "stock",
  "minimum_stock",
  "cost_price",
  "yield_per_unit",
  "yield_unit",
  "supplier_id",
  "health_score",
  "ai_alert",
  "updated_at",
].join(",");

export const STOCK_MOVEMENT_LIST_COLUMNS = [
  "id",
  "business_id",
  "inventory_item_id",
  "item_name",
  "outlet_id",
  "movement_type",
  "quantity",
  "unit",
  "remaining_stock",
  "notes",
  "created_at",
].join(",");

export const WASTE_RECORD_LIST_COLUMNS = [
  "id",
  "business_id",
  "outlet_id",
  "outlet_name",
  "inventory_item_id",
  "item_name",
  "quantity",
  "unit",
  "cost_loss",
  "reason",
  "notes",
  "status",
  "waste_mode",
  "menu_item_id",
  "photo_path",
  "approval_reason",
  "approved_by",
  "approved_at",
  "created_at",
  "updated_at",
].join(",");

/** Baris anak waste — tanpa blob/base64. */
export const WASTE_RECORD_ITEM_LIST_SELECT =
  "id,waste_record_id,inventory_item_id,item_name,quantity,unit,cost_loss";

export const WASTE_RECORD_HISTORY_LIMIT = 120;