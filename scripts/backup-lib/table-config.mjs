/** Auto-generated table manifest for Supabase backup. Regenerated from live information_schema (2026-12-18). */
export const BACKUP_TABLES = [
  {
    "name": "ai_insights",
    "columns": [
      "id",
      "business_id",
      "type",
      "title",
      "body",
      "confidence",
      "action_label",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "business_members",
    "columns": [
      "id",
      "business_id",
      "user_id",
      "role",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "businesses",
    "columns": [
      "id",
      "owner_id",
      "name",
      "category",
      "currency",
      "city",
      "ai_tone",
      "created_at",
      "updated_at",
      "legal_name",
      "logo",
      "address",
      "phone",
      "email",
      "website",
      "business_category"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "customers",
    "columns": [
      "id",
      "business_id",
      "name",
      "phone",
      "email",
      "total_spend",
      "visits",
      "favorite_product",
      "ai_insight",
      "created_at",
      "updated_at",
      "loyalty_points"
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
      "id",
      "business_id",
      "name",
      "category",
      "unit",
      "stock",
      "minimum_stock",
      "cost_price",
      "selling_price",
      "supplier_id",
      "active",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "inventory_items",
    "columns": [
      "id",
      "business_id",
      "name",
      "category",
      "unit",
      "stock",
      "minimum_stock",
      "health_score",
      "predicted_empty_at",
      "ai_alert",
      "created_at",
      "updated_at",
      "cost_price",
      "supplier_id",
      "selling_price",
      "active",
      "outlet_id",
      "yield_per_unit",
      "yield_unit"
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
      "id",
      "business_id",
      "name",
      "description",
      "image_url",
      "sort_order",
      "active",
      "created_at",
      "updated_at",
      "is_system",
      "kds_station"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_items",
    "columns": [
      "id",
      "business_id",
      "category_id",
      "name",
      "description",
      "image_url",
      "price",
      "cost_price",
      "sku",
      "barcode",
      "active",
      "created_at",
      "updated_at",
      "image_crop_position",
      "image_zoom",
      "image_rotation",
      "image_aspect_ratio",
      "promo_price",
      "tax_rate",
      "category",
      "selling_price",
      "stock",
      "crop_x",
      "crop_y",
      "image_position_x",
      "image_position_y",
      "zoom",
      "rotation",
      "has_variants",
      "has_recipe"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_recipes",
    "columns": [
      "id",
      "business_id",
      "menu_item_id",
      "name",
      "yield_portions",
      "notes",
      "created_at",
      "updated_at",
      "product_id",
      "total_cost",
      "cost_per_portion"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_variant_groups",
    "columns": [
      "id",
      "business_id",
      "menu_item_id",
      "name",
      "selection_type",
      "is_required",
      "min_selection",
      "max_selection",
      "sort_order",
      "active",
      "created_at",
      "updated_at",
      "product_id"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "menu_variant_options",
    "columns": [
      "id",
      "group_id",
      "name",
      "additional_price",
      "is_default",
      "sort_order",
      "active",
      "created_at",
      "updated_at",
      "price_adjustment",
      "selling_price",
      "cost_price",
      "image_url",
      "sku"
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
      "id",
      "business_id",
      "outlet_id",
      "reported_by_name",
      "category",
      "urgency",
      "title",
      "description",
      "photo_data_url",
      "status",
      "repair_cost",
      "hq_notes",
      "resolved_at",
      "created_at",
      "updated_at",
      "request_type",
      "quantity",
      "estimated_price"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "outlet_menu_items",
    "columns": [
      "id",
      "outlet_id",
      "menu_item_id",
      "available",
      "selling_price",
      "created_at",
      "updated_at",
      "product_id",
      "cost_price",
      "stock"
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
      "updated_at",
      "client_request_id"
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
      "id",
      "business_id",
      "name",
      "code",
      "phone",
      "email",
      "address",
      "city",
      "state",
      "postal_code",
      "is_warehouse",
      "is_central",
      "is_active",
      "settings",
      "created_at",
      "updated_at",
      "outlet_mode",
      "enable_blind_close",
      "enable_kitchen_ticket",
      "enable_table_management",
      "enable_split_bill",
      "ojol_commission_config",
      "enable_kds",
      "enable_loyalty_vouchers",
      "loyalty_config"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "owner_tasks",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "title",
      "description",
      "priority",
      "status",
      "due_at",
      "recurrence",
      "category",
      "created_by",
      "completed_at",
      "created_at",
      "updated_at",
      "entry_type",
      "location"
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
    "name": "cash_movements",
    "columns": [
      "id",
      "business_id",
      "shift_id",
      "outlet_id",
      "type",
      "amount",
      "description",
      "created_at",
      "authorized_by",
      "created_by",
      "notes",
      "reason",
      "idempotency_key",
      "client_shift_id"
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
      "id",
      "business_id",
      "outlet_id",
      "cashier_id",
      "cashier_name",
      "outlet_name",
      "opening_cash",
      "start_time",
      "end_time",
      "status",
      "cash_sales",
      "total_cash_in",
      "total_cash_out",
      "expected_ending_cash",
      "actual_ending_cash",
      "cash_difference",
      "notes",
      "created_at",
      "updated_at",
      "client_shift_id"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "products",
    "columns": [
      "id",
      "business_id",
      "name",
      "category",
      "price",
      "stock",
      "image_url",
      "ai_badge",
      "active",
      "created_at",
      "updated_at",
      "image_crop_position",
      "image_zoom",
      "image_rotation",
      "image_aspect_ratio",
      "promo_price",
      "tax_rate",
      "cost_price",
      "category_id",
      "description",
      "sku",
      "barcode",
      "selling_price",
      "crop_x",
      "crop_y",
      "image_position_x",
      "image_position_y",
      "zoom",
      "rotation",
      "has_variants",
      "has_recipe",
      "channel_prices"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "profiles",
    "columns": [
      "id",
      "user_id",
      "display_name",
      "avatar_url",
      "language",
      "timezone",
      "created_at",
      "updated_at",
      "email"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "purchase_order_items",
    "columns": [
      "id",
      "purchase_order_id",
      "inventory_item_id",
      "item_name",
      "quantity",
      "unit",
      "unit_cost",
      "subtotal",
      "received_quantity",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "purchase_orders",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "supplier_id",
      "po_number",
      "order_date",
      "expected_delivery_date",
      "status",
      "total_amount",
      "notes",
      "approved_by",
      "received_at",
      "created_at",
      "updated_at",
      "pocket_deducted_at",
      "pocket_deducted_amount",
      "pocket_shortfall"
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
      "status",
      "customer_name",
      "payment_time",
      "settlement_reference",
      "metadata",
      "created_at",
      "updated_at",
      "paid_at",
      "expires_at",
      "provider",
      "webhook_payload"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "receipt_settings",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "store_name",
      "receipt_header",
      "receipt_footer",
      "logo_url",
      "show_business_name",
      "show_address",
      "show_phone",
      "show_tax",
      "paper_size",
      "footer_notes",
      "created_at",
      "updated_at",
      "logo_size",
      "header_font_size",
      "body_font_size",
      "footer_font_size",
      "store_name_size",
      "show_qr",
      "qr_url",
      "qr_label",
      "print_mode",
      "logo_width_px",
      "store_name_px",
      "header_info_px",
      "meta_text_px",
      "item_text_px",
      "total_text_px",
      "footer_text_px",
      "qr_size_px",
      "feed_lines",
      "show_logo",
      "show_cashier",
      "show_queue",
      "show_discount",
      "show_footer",
      "font_size"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "recipe_items",
    "columns": [
      "id",
      "recipe_id",
      "inventory_item_id",
      "ingredient_name",
      "quantity",
      "unit",
      "cost_estimate",
      "created_at",
      "ingredient_id",
      "cost_per_unit",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "recipes",
    "columns": [
      "id",
      "business_id",
      "product_id",
      "menu_item_id",
      "name",
      "yield_portions",
      "total_cost",
      "cost_per_portion",
      "notes",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "role_permissions",
    "columns": [
      "id",
      "role",
      "permission_id"
    ]
  },
  {
    "name": "sales_order_items",
    "columns": [
      "id",
      "order_id",
      "product_id",
      "name",
      "quantity",
      "unit_price",
      "subtotal",
      "created_at",
      "variant_name",
      "notes",
      "selected_options",
      "final_price"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "sales_orders",
    "columns": [
      "id",
      "business_id",
      "customer_id",
      "order_number",
      "total",
      "payment_method",
      "status",
      "channel",
      "paid_at",
      "created_at",
      "updated_at",
      "outlet_id",
      "platform_commission_rate",
      "platform_commission_amount",
      "open_bill_id",
      "split_group_id",
      "split_index",
      "split_total_parts",
      "bom_deducted",
      "voucher_code",
      "voucher_discount",
      "loyalty_points_redeemed",
      "loyalty_discount"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "staff_attendances",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "user_id",
      "staff_name",
      "date",
      "check_in_time",
      "check_out_time",
      "type",
      "status",
      "device",
      "face_snapshot_url",
      "notes",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "staff_payrolls",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "user_id",
      "staff_name",
      "period_month",
      "period_year",
      "base_salary",
      "total_days_present",
      "total_times_late",
      "total_days_absent",
      "allowance_amount",
      "deduction_amount",
      "bonus_amount",
      "net_salary",
      "status",
      "payment_date",
      "notes",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "staff_profiles",
    "columns": [
      "id",
      "user_id",
      "business_id",
      "outlet_id",
      "full_name",
      "phone",
      "address",
      "avatar_url",
      "job_title",
      "role",
      "employment_status",
      "join_date",
      "base_salary",
      "daily_allowance",
      "late_deduction",
      "absence_deduction",
      "created_at",
      "updated_at",
      "face_descriptor"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "staff_shifts",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "shift_name",
      "start_time",
      "end_time",
      "grace_period_minutes",
      "assigned_staff_ids",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "stock_movements",
    "columns": [
      "id",
      "business_id",
      "inventory_item_id",
      "outlet_id",
      "order_id",
      "movement_type",
      "quantity",
      "unit",
      "remaining_stock",
      "notes",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "stock_opname_items",
    "columns": [
      "id",
      "opname_id",
      "inventory_item_id",
      "item_name",
      "system_stock",
      "physical_stock",
      "difference",
      "unit",
      "notes",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "stock_opnames",
    "columns": [
      "id",
      "business_id",
      "outlet_id",
      "opname_number",
      "date",
      "status",
      "notes",
      "conducted_by",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "stock_transfer_items",
    "columns": [
      "id",
      "transfer_id",
      "inventory_item_id",
      "item_name",
      "quantity",
      "unit",
      "created_at"
    ],
    "timeColumn": "created_at"
  },
  {
    "name": "stock_transfers",
    "columns": [
      "id",
      "business_id",
      "transfer_number",
      "origin_outlet_id",
      "destination_outlet_id",
      "status",
      "notes",
      "sent_at",
      "received_at",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "suppliers",
    "columns": [
      "id",
      "business_id",
      "name",
      "phone",
      "email",
      "address",
      "product_category",
      "notes",
      "created_at",
      "updated_at"
    ],
    "timeColumn": "updated_at"
  },
  {
    "name": "user_roles",
    "columns": [
      "id",
      "user_id",
      "role",
      "created_at"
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
      "id",
      "business_id",
      "outlet_id",
      "order_number",
      "customer_name",
      "customer_phone",
      "items_json",
      "order_context",
      "grand_total",
      "qris_payload",
      "qris_external_reference_id",
      "status",
      "created_at",
      "expires_at",
      "paid_at",
      "cancelled_at",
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
      "id",
      "business_id",
      "outlet_id",
      "inventory_item_id",
      "item_name",
      "quantity",
      "unit",
      "cost_loss",
      "reason",
      "notes",
      "created_by",
      "created_at",
      "status",
      "waste_mode",
      "menu_item_id",
      "photo_path",
      "approval_reason",
      "approved_by",
      "approved_at",
      "rejected_by",
      "rejected_at",
      "idempotency_key",
      "stock_deducted",
      "outlet_name",
      "updated_at",
      "date",
      "waste_number",
      "total_loss",
      "unit_cost",
      "recorded_by"
    ],
    "timeColumn": "updated_at"
  }
];

export const INCREMENTAL_LOOKBACK_HOURS = 25;
