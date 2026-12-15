-- Apply received transfers atomically so retries cannot duplicate inventory movements.
CREATE OR REPLACE FUNCTION public.receive_stock_transfer(
  p_transfer_id uuid,
  p_business_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_transfer public.stock_transfers%ROWTYPE;
  v_line public.stock_transfer_items%ROWTYPE;
  v_source public.inventory_items%ROWTYPE;
  v_destination public.inventory_items%ROWTYPE;
  v_quantity numeric(12, 3);
  v_remaining numeric(12, 2);
  v_mappings jsonb := '[]'::jsonb;
  v_pack_config jsonb;
  v_settings jsonb;
  v_ledger jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
    AND NOT public.user_has_tenant_access(p_business_id) THEN
    RAISE EXCEPTION 'Akses tenant tidak diizinkan untuk transfer ini.';
  END IF;

  SELECT *
  INTO v_transfer
  FROM public.stock_transfers
  WHERE id = p_transfer_id
    AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dokumen transfer tidak ditemukan.';
  END IF;

  IF v_transfer.status IN ('received', 'completed') THEN
    RETURN jsonb_build_object('already_processed', true, 'items', v_mappings);
  END IF;

  IF v_transfer.status = 'cancelled' THEN
    RAISE EXCEPTION 'Transfer yang dibatalkan tidak dapat diterima.';
  END IF;

  IF v_transfer.destination_outlet_id IS NULL THEN
    RAISE EXCEPTION 'Outlet tujuan transfer belum ditentukan.';
  END IF;

  FOR v_line IN
    SELECT *
    FROM public.stock_transfer_items
    WHERE transfer_id = p_transfer_id
    ORDER BY created_at, id
  LOOP
    v_quantity := COALESCE(v_line.quantity, 0);
    IF v_quantity <= 0 THEN
      RAISE EXCEPTION 'Jumlah transfer untuk % harus lebih dari 0.', v_line.item_name;
    END IF;
    IF v_quantity <> round(v_quantity, 2) THEN
      RAISE EXCEPTION 'Jumlah transfer untuk % hanya mendukung maksimal 2 angka desimal.', v_line.item_name;
    END IF;

    SELECT *
    INTO v_source
    FROM public.inventory_items
    WHERE id = v_line.inventory_item_id
      AND business_id = p_business_id
      AND outlet_id IS NOT DISTINCT FROM v_transfer.origin_outlet_id
    FOR UPDATE;

    IF NOT FOUND THEN
      SELECT *
      INTO v_source
      FROM public.inventory_items
      WHERE business_id = p_business_id
        AND outlet_id IS NOT DISTINCT FROM v_transfer.origin_outlet_id
        AND lower(trim(name)) = lower(trim(v_line.item_name))
      ORDER BY updated_at DESC
      LIMIT 1
      FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bahan baku % tidak ditemukan di sumber transfer.', v_line.item_name;
    END IF;

    IF COALESCE(v_source.stock, 0) < v_quantity THEN
      RAISE EXCEPTION 'Stok % tidak mencukupi. Tersedia %, diminta %.',
        v_source.name, COALESCE(v_source.stock, 0), v_quantity;
    END IF;

    UPDATE public.inventory_items
    SET stock = stock - v_quantity, updated_at = now()
    WHERE id = v_source.id
    RETURNING stock INTO v_remaining;

    INSERT INTO public.stock_movements (
      business_id, inventory_item_id, outlet_id, movement_type,
      quantity, unit, remaining_stock, notes, created_at
    ) VALUES (
      p_business_id, v_source.id, v_transfer.origin_outlet_id, 'transfer_out',
      v_quantity, COALESCE(NULLIF(v_line.unit, ''), v_source.unit), v_remaining,
      format('Transfer Keluar ke outlet %s (%s)',
        v_transfer.destination_outlet_id, v_transfer.transfer_number),
      now()
    );

    PERFORM pg_advisory_xact_lock(
      hashtext(p_business_id::text || ':' || v_transfer.destination_outlet_id::text || ':' || lower(trim(v_source.name)))
    );

    SELECT *
    INTO v_destination
    FROM public.inventory_items
    WHERE business_id = p_business_id
      AND outlet_id = v_transfer.destination_outlet_id
      AND lower(trim(name)) = lower(trim(v_source.name))
    ORDER BY updated_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      UPDATE public.inventory_items
      SET stock = stock + v_quantity, updated_at = now()
      WHERE id = v_destination.id
      RETURNING stock INTO v_remaining;
    ELSE
      INSERT INTO public.inventory_items (
        business_id, outlet_id, name, category, unit, stock, minimum_stock,
        health_score, cost_price, supplier_id, yield_per_unit, yield_unit
      ) VALUES (
        p_business_id, v_transfer.destination_outlet_id, v_source.name,
        v_source.category, v_source.unit, v_quantity, v_source.minimum_stock,
        v_source.health_score, v_source.cost_price, v_source.supplier_id,
        v_source.yield_per_unit, v_source.yield_unit
      )
      RETURNING * INTO v_destination;
      v_remaining := v_destination.stock;
    END IF;

    INSERT INTO public.stock_movements (
      business_id, inventory_item_id, outlet_id, movement_type,
      quantity, unit, remaining_stock, notes, created_at
    ) VALUES (
      p_business_id, v_destination.id, v_transfer.destination_outlet_id, 'transfer_in',
      v_quantity, COALESCE(NULLIF(v_line.unit, ''), v_destination.unit), v_remaining,
      format('Transfer Masuk dari Gudang Pusat / outlet %s (%s)',
        COALESCE(v_transfer.origin_outlet_id::text, 'HQ'), v_transfer.transfer_number),
      now()
    );

    v_mappings := v_mappings || jsonb_build_array(jsonb_build_object(
      'source_item_id', v_source.id,
      'destination_item_id', v_destination.id
    ));

    SELECT COALESCE(
      (settings #> '{money_allocation_ledger,pack_configs}') -> v_source.id::text,
      (settings #> '{money_allocation,pack_configs}') -> v_source.id::text
    )
    INTO v_pack_config
    FROM public.outlets
    WHERE business_id = p_business_id
      AND (
        (settings #> '{money_allocation_ledger,pack_configs}') ? v_source.id::text
        OR (settings #> '{money_allocation,pack_configs}') ? v_source.id::text
      )
    ORDER BY created_at
    LIMIT 1;

    IF v_pack_config IS NOT NULL THEN
      SELECT COALESCE(settings, '{}'::jsonb)
      INTO v_settings
      FROM public.outlets
      WHERE id = v_transfer.destination_outlet_id
        AND business_id = p_business_id
      FOR UPDATE;

      v_ledger := COALESCE(
        v_settings->'money_allocation_ledger',
        v_settings->'money_allocation',
        '{}'::jsonb
      );
      v_ledger := v_ledger || jsonb_build_object(
        'pack_configs',
        COALESCE(v_ledger->'pack_configs', '{}'::jsonb) ||
          jsonb_build_object(v_destination.id::text, v_pack_config)
      );

      UPDATE public.outlets
      SET settings = v_settings || jsonb_build_object(
        'money_allocation_ledger', v_ledger,
        'money_allocation', v_ledger
      ),
      updated_at = now()
      WHERE id = v_transfer.destination_outlet_id
        AND business_id = p_business_id;
    END IF;
  END LOOP;

  UPDATE public.stock_transfers
  SET status = 'received', received_at = now(), updated_at = now()
  WHERE id = p_transfer_id
    AND business_id = p_business_id;

  RETURN jsonb_build_object('already_processed', false, 'items', v_mappings);
END;
$$;

REVOKE ALL ON FUNCTION public.receive_stock_transfer(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receive_stock_transfer(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.receive_stock_transfer(uuid, uuid) TO service_role;
