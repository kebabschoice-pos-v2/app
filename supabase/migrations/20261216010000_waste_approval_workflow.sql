-- Release 2.0.87: server-authoritative outlet waste approval and stock deduction.
ALTER TABLE public.waste_records
  ALTER COLUMN inventory_item_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS waste_mode text NOT NULL DEFAULT 'ingredient',
  ADD COLUMN IF NOT EXISTS menu_item_id uuid,
  ADD COLUMN IF NOT EXISTS photo_path text,
  ADD COLUMN IF NOT EXISTS approval_reason text,
  ADD COLUMN IF NOT EXISTS approved_by text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by text,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS stock_deducted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS outlet_name text,
  ADD COLUMN IF NOT EXISTS created_by text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS cost_loss numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS date date NOT NULL DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS waste_number text,
  ADD COLUMN IF NOT EXISTS total_loss numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unit_cost numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recorded_by text;

CREATE UNIQUE INDEX IF NOT EXISTS waste_records_business_idempotency_idx
  ON public.waste_records (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS waste_records_business_status_created_idx
  ON public.waste_records (business_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.waste_record_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  waste_record_id uuid NOT NULL REFERENCES public.waste_records(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
  item_name text NOT NULL,
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL DEFAULT 'pcs',
  unit_cost numeric(14,2) NOT NULL DEFAULT 0,
  cost_loss numeric(14,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS waste_record_items_record_idx
  ON public.waste_record_items (waste_record_id);
ALTER TABLE public.waste_record_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "waste_record_items_business_read" ON public.waste_record_items;
CREATE POLICY "waste_record_items_business_read" ON public.waste_record_items
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.waste_records wr
      WHERE wr.id = waste_record_items.waste_record_id
        AND public.user_has_business_access(wr.business_id)
    )
  );

CREATE OR REPLACE FUNCTION public.apply_waste_record_stock(p_waste_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_record public.waste_records%ROWTYPE;
  v_line record;
  v_stock numeric(12,3);
BEGIN
  SELECT * INTO v_record
  FROM public.waste_records
  WHERE id = p_waste_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Laporan waste tidak ditemukan'; END IF;
  IF v_record.stock_deducted THEN RETURN false; END IF;

  FOR v_line IN
    SELECT * FROM public.waste_record_items
    WHERE waste_record_id = p_waste_id
    ORDER BY inventory_item_id
    FOR UPDATE
  LOOP
    UPDATE public.inventory_items
       SET stock = GREATEST(0, COALESCE(stock, 0) - v_line.quantity),
           updated_at = now()
     WHERE id = v_line.inventory_item_id
       AND business_id = v_record.business_id
       AND (outlet_id IS NULL OR outlet_id = v_record.outlet_id)
    RETURNING stock INTO v_stock;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bahan % tidak tersedia pada outlet laporan', v_line.item_name;
    END IF;

    INSERT INTO public.stock_movements (
      business_id, inventory_item_id, outlet_id, movement_type, quantity,
      unit, remaining_stock, notes, created_at
    ) VALUES (
      v_record.business_id, v_line.inventory_item_id, v_record.outlet_id, 'waste',
      v_line.quantity, v_line.unit, v_stock,
      format('Waste %s (%s)%s', v_record.item_name, v_record.reason,
        CASE WHEN NULLIF(v_record.notes, '') IS NULL THEN '' ELSE ': ' || v_record.notes END),
      now()
    );
  END LOOP;

  UPDATE public.waste_records SET stock_deducted = true WHERE id = p_waste_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_waste_record(p_business_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_record public.waste_records%ROWTYPE;
  v_line jsonb;
  v_id uuid;
  v_outlet_id uuid := NULLIF(p_payload->>'outlet_id', '')::uuid;
  v_cost numeric(14,2) := 0;
  v_status text := COALESCE(p_payload->>'status', 'pending');
BEGIN
  IF v_status NOT IN ('pending', 'approved') THEN RAISE EXCEPTION 'Status waste tidak valid'; END IF;
  IF NULLIF(p_payload->>'idempotency_key', '') IS NOT NULL THEN
    SELECT * INTO v_record FROM public.waste_records
     WHERE business_id = p_business_id AND idempotency_key = p_payload->>'idempotency_key';
    IF FOUND THEN RETURN to_jsonb(v_record) || jsonb_build_object('already_processed', true); END IF;
  END IF;

  v_id := gen_random_uuid();
  FOR v_line IN SELECT value FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::jsonb))
  LOOP
    v_cost := v_cost + COALESCE((v_line->>'quantity')::numeric, 0) *
      COALESCE((v_line->>'unit_cost')::numeric, 0);
  END LOOP;
  IF jsonb_array_length(COALESCE(p_payload->'items', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Rincian bahan waste wajib diisi';
  END IF;

  INSERT INTO public.waste_records (
    id, business_id, outlet_id, inventory_item_id, menu_item_id, item_name,
    quantity, unit, cost_loss, reason, notes, created_by, created_at,
    outlet_name, status, waste_mode, photo_path, idempotency_key,
    waste_number, date, total_loss, unit_cost, recorded_by
  ) VALUES (
    v_id, p_business_id, v_outlet_id,
    NULLIF(p_payload->>'inventory_item_id', '')::uuid,
    NULLIF(p_payload->>'menu_item_id', '')::uuid,
    p_payload->>'item_name', (p_payload->>'quantity')::numeric,
    COALESCE(NULLIF(p_payload->>'unit', ''), 'pcs'), v_cost,
    COALESCE(NULLIF(p_payload->>'reason', ''), 'Lainnya'),
    NULLIF(p_payload->>'notes', ''), NULLIF(p_payload->>'created_by', ''),
    now(), NULLIF(p_payload->>'outlet_name', ''), v_status,
    COALESCE(NULLIF(p_payload->>'waste_mode', ''), 'ingredient'),
    NULLIF(p_payload->>'photo_path', ''),
    NULLIF(p_payload->>'idempotency_key', ''),
    'WST-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(v_id::text, 1, 8)),
    CURRENT_DATE, v_cost,
    CASE WHEN (p_payload->>'quantity')::numeric > 0
      THEN v_cost / (p_payload->>'quantity')::numeric ELSE 0 END,
    NULLIF(p_payload->>'created_by', '')
  );

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_payload->'items')
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.inventory_items i
      WHERE i.id = (v_line->>'inventory_item_id')::uuid
        AND i.business_id = p_business_id
        AND (i.outlet_id IS NULL OR i.outlet_id = v_outlet_id)
    ) THEN
      RAISE EXCEPTION 'Bahan % tidak tersedia pada outlet laporan', v_line->>'item_name';
    END IF;
    INSERT INTO public.waste_record_items (
      waste_record_id, inventory_item_id, item_name, quantity, unit, unit_cost, cost_loss
    ) VALUES (
      v_id, (v_line->>'inventory_item_id')::uuid, v_line->>'item_name',
      (v_line->>'quantity')::numeric, COALESCE(NULLIF(v_line->>'unit', ''), 'pcs'),
      COALESCE((v_line->>'unit_cost')::numeric, 0),
      COALESCE((v_line->>'quantity')::numeric, 0) * COALESCE((v_line->>'unit_cost')::numeric, 0)
    );
  END LOOP;

  IF v_status = 'approved' THEN
    UPDATE public.waste_records SET approved_at = now(),
      approved_by = NULLIF(p_payload->>'created_by', '') WHERE id = v_id;
    PERFORM public.apply_waste_record_stock(v_id);
  END IF;

  SELECT * INTO v_record FROM public.waste_records WHERE id = v_id;
  RETURN to_jsonb(v_record) || jsonb_build_object('already_processed', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.review_waste_record(
  p_waste_id uuid, p_business_id uuid, p_decision text, p_actor text, p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_record public.waste_records%ROWTYPE;
  v_applied boolean := false;
BEGIN
  SELECT * INTO v_record FROM public.waste_records
   WHERE id = p_waste_id AND business_id = p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Laporan waste tidak ditemukan'; END IF;
  IF v_record.status IN ('approved', 'rejected') THEN
    RETURN to_jsonb(v_record) || jsonb_build_object('already_processed', true);
  END IF;
  IF v_record.status <> 'pending' THEN RAISE EXCEPTION 'Status laporan tidak dapat diproses'; END IF;

  IF p_decision = 'approve' THEN
    UPDATE public.waste_records SET status = 'approved', approved_by = p_actor,
      approved_at = now(), approval_reason = NULLIF(p_reason, ''), updated_at = now()
      WHERE id = p_waste_id;
    v_applied := public.apply_waste_record_stock(p_waste_id);
  ELSIF p_decision = 'reject' THEN
    IF NULLIF(trim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Alasan penolakan wajib diisi'; END IF;
    UPDATE public.waste_records SET status = 'rejected', rejected_by = p_actor,
      rejected_at = now(), approval_reason = trim(p_reason), updated_at = now()
      WHERE id = p_waste_id;
  ELSE
    RAISE EXCEPTION 'Keputusan waste tidak valid';
  END IF;
  SELECT * INTO v_record FROM public.waste_records WHERE id = p_waste_id;
  RETURN to_jsonb(v_record) || jsonb_build_object('already_processed', NOT v_applied AND p_decision = 'approve');
END;
$$;

REVOKE ALL ON FUNCTION public.submit_waste_record(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_waste_record(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_waste_record_stock(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_waste_record(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_waste_record(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_waste_record_stock(uuid) TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('waste-evidence', 'waste-evidence', false, 2097152, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp'];
