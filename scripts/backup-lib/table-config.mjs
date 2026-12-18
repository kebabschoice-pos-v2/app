/** Auto-generated table manifest for Supabase backup. Do not hand-edit columns without syncing types/migrations. */
export const BACKUP_TABLES = [
  {
    "name": "ai_insights",
    "columns": [
      "action_label",
      "body",
      "business_id",
      "confidence",
      "created_at",
      "id",
      "title",
      "type",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "business_members",
    "columns": [
      "business_id",
      "created_at",
      "id",
      "role",
      "user_id"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "businesses",
    "columns": [
      "ai_tone",
      "business_category",
      "category",
      "city",
      "created_at",
      "currency",
      "email",
      "id",
      "legal_name",
      "logo",
      "address",
      "name",
      "owner_id",
      "phone",
      "updated_at",
      "website"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "customers",
    "columns": [
      "ai_insight",
      "business_id",
      "created_at",
      "email",
      "favorite_product",
      "id",
      "name",
      "phone",
      "total_spend",
      "updated_at",
      "visits"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "device_push_tokens",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "user_id",
      "portal",
      "token",
      "platform",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "ingredients",
    "columns": [
      "active",
      "business_id",
      "category",
      "cost_price",
      "created_at",
      "id",
      "minimum_stock",
      "name",
      "selling_price",
      "stock",
      "supplier_id",
      "unit",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "inventory_items",
    "columns": [
      "active",
      "ai_alert",
      "business_id",
      "outlet_id",
      "yield_per_unit",
      "yield_unit",
      "category",
      "cost_price",
      "created_at",
      "health_score",
      "id",
      "minimum_stock",
      "name",
      "predicted_empty_at",
      "selling_price",
      "stock",
      "supplier_id",
      "unit",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "kds_tickets",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "order_id",
      "open_bill_id",
      "order_number",
      "order_channel",
      "table_number",
      "station",
      "status",
      "items",
      "cashier_name",
      "created_at",
      "updated_at",
      "completed_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_categories",
    "columns": [
      "active",
      "business_id",
      "created_at",
      "description",
      "id",
      "image_url",
      "is_system",
      "name",
      "sort_order",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_items",
    "columns": [
      "active",
      "barcode",
      "business_id",
      "category",
      "category_id",
      "cost_price",
      "created_at",
      "crop_x",
      "crop_y",
      "description",
      "has_recipe",
      "has_variants",
      "id",
      "image_aspect_ratio",
      "image_crop_position",
      "image_position_x",
      "image_position_y",
      "image_rotation",
      "image_url",
      "image_zoom",
      "name",
      "price",
      "promo_price",
      "rotation",
      "selling_price",
      "sku",
      "stock",
      "tax_rate",
      "updated_at",
      "zoom"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_recipes",
    "columns": [
      "business_id",
      "cost_per_portion",
      "created_at",
      "id",
      "menu_item_id",
      "name",
      "notes",
      "product_id",
      "total_cost",
      "updated_at",
      "yield_portions"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_variant_groups",
    "columns": [
      "active",
      "business_id",
      "created_at",
      "id",
      "is_required",
      "max_selection",
      "menu_item_id",
      "min_selection",
      "name",
      "product_id",
      "selection_type",
      "sort_order",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_variant_options",
    "columns": [
      "active",
      "additional_price",
      "cost_price",
      "created_at",
      "group_id",
      "id",
      "image_url",
      "is_default",
      "name",
      "price_adjustment",
      "selling_price",
      "sku",
      "sort_order",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "open_bills",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "table_id",
      "table_number",
      "bill_label",
      "order_channel",
      "status",
      "items",
      "subtotal",
      "discount_amount",
      "paid_amount",
      "cashier_id",
      "cashier_name",
      "notes",
      "metadata",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "outlet_maintenance_messages",
    "columns": [
      "id",
      "ticket_id",
      "business_id",
      "sender_role",
      "sender_name",
      "message",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "outlet_maintenance_tickets",
    "columns": [
      "business_id",
      "category",
      "created_at",
      "description",
      "estimated_price",
      "hq_notes",
      "id",
      "outlet_id",
      "photo_data_url",
      "quantity",
      "repair_cost",
      "reported_by_name",
      "request_type",
      "resolved_at",
      "status",
      "title",
      "updated_at",
      "urgency"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "outlet_menu_items",
    "columns": [
      "available",
      "cost_price",
      "created_at",
      "id",
      "menu_item_id",
      "outlet_id",
      "product_id",
      "selling_price",
      "stock",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "outlet_stock_requests",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "inventory_item_id",
      "item_name",
      "qty",
      "unit",
      "notes",
      "urgency",
      "status",
      "requested_by_name",
      "requested_at",
      "reviewed_at",
      "reviewed_by_name",
      "review_notes",
      "transfer_id",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "outlet_tables",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "table_number",
      "table_name",
      "zone",
      "capacity",
      "status",
      "is_active",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "outlets",
    "columns": [
      "active",
      "address",
      "business_id",
      "code",
      "created_at",
      "id",
      "name",
      "phone",
      "settings",
      "timezone",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "owner_tasks",
    "columns": [
      "business_id",
      "category",
      "completed_at",
      "created_at",
      "created_by",
      "description",
      "due_at",
      "id",
      "outlet_id",
      "priority",
      "recurrence",
      "status",
      "title",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "permissions",
    "columns": [
      "id",
      "code",
      "description",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "pos_cash_movements",
    "columns": [
      "amount",
      "business_id",
      "created_at",
      "created_by",
      "id",
      "outlet_id",
      "reason",
      "shift_id",
      "type"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "pos_login_activity",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "user_id",
      "email",
      "role_label",
      "device_label",
      "location_label",
      "event_type",
      "client_event_id",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "pos_shifts",
    "columns": [
      "business_id",
      "cash_sales",
      "cashier_name",
      "created_at",
      "end_time",
      "ending_cash",
      "expected_ending_cash",
      "id",
      "notes",
      "outlet_id",
      "outlet_name",
      "start_time",
      "starting_cash",
      "status",
      "total_cash_in",
      "total_cash_out",
      "updated_at",
      "user_id"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "products",
    "columns": [
      "active",
      "ai_badge",
      "barcode",
      "business_id",
      "category",
      "category_id",
      "cost_price",
      "created_at",
      "crop_x",
      "crop_y",
      "description",
      "has_recipe",
      "has_variants",
      "id",
      "image_aspect_ratio",
      "image_crop_position",
      "image_position_x",
      "image_position_y",
      "image_rotation",
      "image_url",
      "image_zoom",
      "name",
      "price",
      "promo_price",
      "rotation",
      "selling_price",
      "sku",
      "stock",
      "tax_rate",
      "updated_at",
      "zoom"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "profiles",
    "columns": [
      "avatar_url",
      "created_at",
      "display_name",
      "email",
      "id",
      "language",
      "phone",
      "timezone",
      "updated_at",
      "user_id"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "purchase_order_items",
    "columns": [
      "created_at",
      "id",
      "inventory_item_id",
      "item_name",
      "purchase_order_id",
      "quantity",
      "received_quantity",
      "subtotal",
      "unit",
      "unit_cost"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "purchase_orders",
    "columns": [
      "approved_at",
      "approved_by",
      "business_id",
      "created_at",
      "created_by",
      "expected_delivery_date",
      "id",
      "notes",
      "order_date",
      "outlet_id",
      "outlet_name",
      "po_number",
      "received_at",
      "status",
      "supplier_id",
      "supplier_name",
      "total_amount",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "qris_transactions",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "order_id",
      "order_number",
      "external_reference_id",
      "amount",
      "qris_payload",
      "provider",
      "status",
      "payment_time",
      "paid_at",
      "settlement_reference",
      "customer_name",
      "expires_at",
      "metadata",
      "webhook_payload",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "receipt_settings",
    "columns": [
      "address",
      "business_id",
      "business_name",
      "created_at",
      "id",
      "logo_url",
      "outlet_id",
      "paper_size",
      "phone",
      "receipt_footer",
      "receipt_header",
      "show_address",
      "show_business_name",
      "show_phone",
      "show_tax",
      "store_name",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "recipe_items",
    "columns": [
      "cost_estimate",
      "cost_per_unit",
      "created_at",
      "id",
      "ingredient_id",
      "ingredient_name",
      "inventory_item_id",
      "quantity",
      "recipe_id",
      "unit",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "recipes",
    "columns": [
      "business_id",
      "cost_per_portion",
      "created_at",
      "id",
      "menu_item_id",
      "name",
      "notes",
      "product_id",
      "total_cost",
      "updated_at",
      "yield_portions"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "role_permissions",
    "columns": [
      "action",
      "created_at",
      "id",
      "resource",
      "role"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "sales_order_items",
    "columns": [
      "created_at",
      "final_price",
      "id",
      "name",
      "notes",
      "order_id",
      "product_id",
      "quantity",
      "selected_options",
      "subtotal",
      "unit_price",
      "variant_name"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "sales_orders",
    "columns": [
      "business_id",
      "channel",
      "created_at",
      "customer_id",
      "id",
      "order_number",
      "outlet_id",
      "paid_at",
      "payment_method",
      "status",
      "total",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "staff_attendances",
    "columns": [
      "business_id",
      "check_in_time",
      "check_out_time",
      "created_at",
      "date",
      "device",
      "face_snapshot_url",
      "id",
      "notes",
      "outlet_id",
      "staff_name",
      "status",
      "type",
      "user_id"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "staff_payrolls",
    "columns": [
      "absence_count",
      "absence_deduction_total",
      "base_salary",
      "business_id",
      "created_at",
      "daily_allowance_total",
      "id",
      "late_count",
      "late_deduction_total",
      "net_salary",
      "notes",
      "outlet_id",
      "payment_date",
      "payment_method",
      "payment_status",
      "period_month",
      "period_year",
      "staff_name",
      "total_bonus",
      "total_days_present",
      "total_deductions",
      "updated_at",
      "user_id"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "staff_profiles",
    "columns": [
      "absence_deduction",
      "address",
      "avatar_url",
      "base_salary",
      "business_id",
      "created_at",
      "daily_allowance",
      "employment_status",
      "full_name",
      "id",
      "job_title",
      "join_date",
      "late_deduction",
      "outlet_id",
      "phone",
      "role",
      "updated_at",
      "user_id"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "staff_shifts",
    "columns": [
      "assigned_staff_ids",
      "business_id",
      "created_at",
      "end_time",
      "grace_period_minutes",
      "id",
      "outlet_id",
      "shift_name",
      "start_time",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "stock_movements",
    "columns": [
      "business_id",
      "created_at",
      "id",
      "inventory_item_id",
      "notes",
      "outlet_id",
      "quantity",
      "reference_id",
      "reference_type",
      "type"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "stock_opname_items",
    "columns": [
      "created_at",
      "difference",
      "id",
      "inventory_item_id",
      "item_name",
      "notes",
      "physical_stock",
      "stock_opname_id",
      "system_stock",
      "total_difference_cost",
      "unit",
      "unit_cost"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "stock_opnames",
    "columns": [
      "approved_at",
      "approved_by",
      "business_id",
      "conducted_by",
      "created_at",
      "date",
      "id",
      "notes",
      "opname_number",
      "outlet_id",
      "outlet_name",
      "status",
      "total_discrepancy",
      "total_items",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "stock_transfer_items",
    "columns": [
      "created_at",
      "id",
      "inventory_item_id",
      "item_name",
      "quantity",
      "received_quantity",
      "stock_transfer_id",
      "unit"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "stock_transfers",
    "columns": [
      "approved_by",
      "business_id",
      "created_at",
      "destination_outlet_id",
      "destination_outlet_name",
      "id",
      "notes",
      "origin_outlet_id",
      "origin_outlet_name",
      "received_at",
      "requested_by",
      "sent_at",
      "status",
      "transfer_number",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "suppliers",
    "columns": [
      "active",
      "address",
      "business_id",
      "contact_person",
      "created_at",
      "email",
      "id",
      "name",
      "notes",
      "phone",
      "product_category",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "user_roles",
    "columns": [
      "created_at",
      "id",
      "role",
      "user_id"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "vouchers",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "code",
      "name",
      "discount_type",
      "discount_value",
      "min_order_amount",
      "max_discount_amount",
      "valid_from",
      "valid_until",
      "usage_limit",
      "used_count",
      "is_active",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "wa_pending_orders",
    "columns": [
      "business_id",
      "cancelled_at",
      "created_at",
      "customer_name",
      "customer_phone",
      "expires_at",
      "grand_total",
      "id",
      "items_json",
      "order_context",
      "order_number",
      "outlet_id",
      "paid_at",
      "qris_external_reference_id",
      "qris_payload",
      "status",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "waste_record_items",
    "columns": [
      "id",
      "waste_record_id",
      "inventory_item_id",
      "item_name",
      "quantity",
      "unit",
      "unit_cost",
      "cost_loss",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "waste_records",
    "columns": [
      "business_id",
      "created_at",
      "date",
      "id",
      "inventory_item_id",
      "item_name",
      "notes",
      "outlet_id",
      "outlet_name",
      "quantity",
      "reason",
      "recorded_by",
      "total_loss",
      "unit",
      "unit_cost",
      "updated_at",
      "waste_number"
    ],
    "timeColumn": "updated_at"
  }
];

export const INCREMENTAL_LOOKBACK_HOURS = 25;
