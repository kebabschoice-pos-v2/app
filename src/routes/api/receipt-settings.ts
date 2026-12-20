import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { outletBelongsToBusinesses, requireBusinessAccess } from "@/lib/server-auth";

export const Route = createFileRoute("/api/receipt-settings")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          const requestedBusinessId = url.searchParams.get("businessId");
          const rawOutletId = url.searchParams.get("outletId");
          const isHqMode =
            !rawOutletId ||
            rawOutletId === "all" ||
            rawOutletId === "hq" ||
            rawOutletId.trim() === "" ||
            rawOutletId.trim().toLowerCase() === "null";
          const outletId = isHqMode ? null : rawOutletId.trim();

          // Verifies the JWT and that the requested business belongs to the caller.
          const access = await requireBusinessAccess(request, requestedBusinessId);
          if (!access.ok) {
            return Response.json({ error: access.error }, { status: access.status });
          }

          const activeBusinessId = access.businessId;
          const allBusinessIds = access.businessIds.length > 0 ? access.businessIds : [activeBusinessId];

          if (outletId && !(await outletBelongsToBusinesses(outletId, [activeBusinessId]))) {
            return Response.json(
              { error: "Anda tidak memiliki akses ke outlet ini" },
              { status: 403 },
            );
          }

          // Fetch business info
          const { data: bus } = await supabaseAdmin
            .from("businesses")
            .select("id, name, logo, address, phone")
            .eq("id", activeBusinessId)
            .maybeSingle();

          const defaultSettings = {
            business_id: activeBusinessId,
            outlet_id: outletId,
            store_name: bus?.name || "Kebab's Choice",
            business_name: bus?.name || "Kebab's Choice",
            receipt_header: "Selamat datang di Kebab's Choice! Nikmati sajian kebab autentik kami.",
            receipt_footer: "Terima kasih atas kunjungan Anda. Kritik & Saran: wa.me/0859106660608",
            logo_url: bus?.logo || null,
            show_business_name: true,
            show_logo: true,
            show_address: true,
            show_phone: true,
            show_cashier: true,
            show_queue: true,
            show_tax: true,
            show_discount: true,
            show_footer: true,
            paper_size: "58mm",
            font_size: "md",
            logo_size: "md",
            header_font_size: "sm",
            body_font_size: "md",
            footer_font_size: "sm",
            store_name_size: "lg",
            show_qr: false,
            qr_url: "",
            qr_label: "",
            print_mode: "wysiwyg_image",
            logo_width_px: 150,
            store_name_px: 20,
            header_info_px: 12,
            meta_text_px: 11,
            item_text_px: 13,
            total_text_px: 16,
            footer_text_px: 11,
            qr_size_px: 150,
            feed_lines: 2,
            auto_print_receipt: false,
            auto_print: false,
            address: bus?.address || "Jl. Kebabs Raya No. 1, Jakarta",
            phone: bus?.phone || "0859-1066-60608",
            updated_at: new Date(0).toISOString(),
          };

          // 1. Fetch from `receipt_settings` table
          // Always use .in("business_id", allBusinessIds) so multiple business rows never miss settings!
          let rsData: any = null;
          try {
            if (outletId) {
              const { data: branchData } = await supabaseAdmin
                .from("receipt_settings" as any)
                .select("*")
                .in("business_id", allBusinessIds)
                .eq("outlet_id", outletId)
                .order("updated_at", { ascending: false })
                .limit(1)
                .maybeSingle();

              const { data: hqData } = await supabaseAdmin
                .from("receipt_settings" as any)
                .select("*")
                .in("business_id", allBusinessIds)
                .is("outlet_id", null)
                .order("updated_at", { ascending: false })
                .limit(1)
                .maybeSingle();

              if (branchData && hqData) {
                const branchTime = (branchData as any).updated_at ? new Date((branchData as any).updated_at).getTime() : 0;
                const hqTime = (hqData as any).updated_at ? new Date((hqData as any).updated_at).getTime() : 0;
                // If HQ default was updated more recently than branch row, HQ default takes precedence!
                rsData = hqTime > branchTime ? hqData : branchData;
              } else {
                rsData = branchData || hqData;
              }
            } else {
              const { data: hqData } = await supabaseAdmin
                .from("receipt_settings" as any)
                .select("*")
                .in("business_id", allBusinessIds)
                .is("outlet_id", null)
                .order("updated_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              rsData = hqData;
            }

            if (!rsData) {
              const { data: latestData } = await supabaseAdmin
                .from("receipt_settings" as any)
                .select("*")
                .in("business_id", allBusinessIds)
                .order("updated_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              if (latestData) rsData = latestData;
            }
          } catch {
            // receipt_settings table missing or column mismatch
          }

          // 2. Fetch from `outlets` table
          let outletSettings: any = null;
          let outletAddress = bus?.address || null;
          let outletPhone = bus?.phone || null;
          try {
            if (outletId) {
              const { data: outletData } = await supabaseAdmin
                .from("outlets")
                .select("id, name, address, phone, settings")
                .eq("id", outletId)
                .in("business_id", allBusinessIds)
                .maybeSingle();
              if (outletData) {
                outletSettings = (outletData.settings as any)?.receipt || null;
                if (outletData.address) outletAddress = outletData.address;
                if (outletData.phone) outletPhone = outletData.phone;
              }
            } else {
              const { data: outlets } = await supabaseAdmin
                .from("outlets")
                .select("id, name, address, phone, settings")
                .in("business_id", allBusinessIds)
                .order("created_at", { ascending: true })
                .limit(1);
              const firstOutlet = outlets?.[0];
              if (firstOutlet) {
                outletSettings = (firstOutlet.settings as any)?.receipt || null;
                if (firstOutlet.address) outletAddress = firstOutlet.address;
                if (firstOutlet.phone) outletPhone = firstOutlet.phone;
              }
            }
          } catch {
            // outlets table missing
          }

          // 3. Compare updated_at timestamps between receipt_settings and outlets.settings.receipt
          const rsTime = rsData?.updated_at ? new Date(rsData.updated_at).getTime() : 0;
          const outTime = outletSettings?.updated_at ? new Date(outletSettings.updated_at).getTime() : 0;

          const primary = rsTime >= outTime ? (rsData || outletSettings) : (outletSettings || rsData);
          const secondary = rsTime >= outTime ? outletSettings : rsData;
          const sourceTable = rsTime >= outTime && rsData ? "receipt_settings" : "outlets.settings";

          const merged = {
            ...defaultSettings,
            ...(secondary || {}),
            ...(primary || {}),
          };

          // Extended fields fallback: copy from secondary if primary doesn't have them
          const extendedFields = [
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
            "auto_print_receipt",
            "auto_print",
            "show_business_name",
            "show_logo",
            "show_address",
            "show_phone",
            "show_cashier",
            "show_queue",
            "show_tax",
            "show_discount",
            "show_footer",
          ] as const;

          for (const f of extendedFields) {
            if (
              (primary?.[f] === undefined || primary?.[f] === null) &&
              secondary?.[f] !== undefined &&
              secondary?.[f] !== null
            ) {
              (merged as any)[f] = secondary[f];
            }
          }

          merged.business_id = activeBusinessId;
          merged.outlet_id = outletId;
          merged.business_name = bus?.name || defaultSettings.business_name;
          merged.store_name =
            primary?.store_name != null || secondary?.store_name != null
              ? (merged.store_name ?? "").trim()
              : bus?.name || defaultSettings.store_name;
          merged.address =
            merged.address ?? outletAddress ?? defaultSettings.address;
          merged.phone =
            merged.phone ?? outletPhone ?? defaultSettings.phone;
          merged.show_business_name = merged.show_business_name !== false;
          merged.show_logo = merged.show_logo !== false;
          merged.show_address = merged.show_address !== false;
          merged.show_phone = merged.show_phone !== false;
          merged.show_cashier = merged.show_cashier !== false;
          merged.show_queue = merged.show_queue !== false;
          merged.show_tax = merged.show_tax !== false;
          merged.show_discount = merged.show_discount !== false;
          merged.show_footer = merged.show_footer !== false;
          merged.paper_size = merged.paper_size === "80mm" ? "80mm" : "58mm";
          merged.font_size = ["sm", "md", "lg"].includes(merged.font_size) ? merged.font_size : "md";
          merged.logo_size = ["sm", "md", "lg"].includes(merged.logo_size) ? merged.logo_size : "md";
          merged.header_font_size = ["sm", "md"].includes(merged.header_font_size) ? merged.header_font_size : "sm";
          merged.body_font_size = ["sm", "md", "lg"].includes(merged.body_font_size)
            ? merged.body_font_size
            : (merged.font_size || "md");
          merged.footer_font_size = ["sm", "md"].includes(merged.footer_font_size) ? merged.footer_font_size : "sm";
          merged.store_name_size = ["md", "lg"].includes(merged.store_name_size) ? merged.store_name_size : "lg";
          merged.show_qr = Boolean(merged.show_qr);
          merged.qr_url = typeof merged.qr_url === "string" ? merged.qr_url : "";
          merged.qr_label = typeof merged.qr_label === "string" ? merged.qr_label : "";
          merged.print_mode = merged.print_mode === "fast_text" ? "fast_text" : "wysiwyg_image";
          merged.logo_width_px = Number.isFinite(Number(merged.logo_width_px))
            ? Number(merged.logo_width_px)
            : (merged.paper_size === "80mm" ? 200 : 150);
          merged.store_name_px = Number.isFinite(Number(merged.store_name_px)) ? Number(merged.store_name_px) : 20;
          merged.header_info_px = Number.isFinite(Number(merged.header_info_px)) ? Number(merged.header_info_px) : 12;
          merged.meta_text_px = Number.isFinite(Number(merged.meta_text_px)) ? Number(merged.meta_text_px) : 11;
          merged.item_text_px = Number.isFinite(Number(merged.item_text_px)) ? Number(merged.item_text_px) : 13;
          merged.total_text_px = Number.isFinite(Number(merged.total_text_px)) ? Number(merged.total_text_px) : 16;
          merged.footer_text_px = Number.isFinite(Number(merged.footer_text_px)) ? Number(merged.footer_text_px) : 11;
          merged.qr_size_px = Number.isFinite(Number(merged.qr_size_px)) ? Number(merged.qr_size_px) : 150;
          merged.feed_lines = Number.isFinite(Number(merged.feed_lines))
            ? Math.max(0, Math.min(6, Math.floor(Number(merged.feed_lines))))
            : 2;
          const resolvedMergedAutoPrint = Boolean(
            merged.auto_print_receipt ?? merged.auto_print ?? false,
          );
          merged.auto_print_receipt = resolvedMergedAutoPrint;
          merged.auto_print = resolvedMergedAutoPrint;
          merged.updated_at = primary?.updated_at || secondary?.updated_at || new Date().toISOString();

          console.log("RECEIPT FETCH TABLE:", sourceTable);
          console.log("DATABASE RESPONSE:", "SUCCESS", merged);

          return Response.json({ success: true, sourceTable, data: merged });
        } catch (err) {
          console.error("[api/receipt-settings] GET error:", err);
          return Response.json(
            { error: err instanceof Error ? err.message : "Internal error" },
            { status: 500 },
          );
        }
      },

      POST: async ({ request }) => {
        try {
          const body = await request.json();
          const targetBusinessId = body.business_id;
          const rawOutletId = body.outlet_id;
          const isHqMode =
            !rawOutletId ||
            rawOutletId === "all" ||
            rawOutletId === "hq" ||
            String(rawOutletId).trim() === "" ||
            String(rawOutletId).trim().toLowerCase() === "null";
          const targetOutletId = isHqMode ? null : String(rawOutletId).trim();

          if (!targetBusinessId) {
            return Response.json({ error: "business_id wajib disertakan" }, { status: 400 });
          }

          // Verifies the JWT and that the target business belongs to the caller.
          const access = await requireBusinessAccess(request, targetBusinessId);
          if (!access.ok) {
            return Response.json({ error: access.error }, { status: access.status });
          }

          if (
            targetOutletId &&
            !(await outletBelongsToBusinesses(targetOutletId, [access.businessId]))
          ) {
            return Response.json(
              { error: "Anda tidak memiliki akses ke outlet ini" },
              { status: 403 },
            );
          }

          const cleanPayload = {
            store_name: typeof body.store_name === "string" ? body.store_name.trim() : "",
            receipt_header: typeof body.receipt_header === "string" ? body.receipt_header.trim() : "",
            receipt_footer: typeof body.receipt_footer === "string" ? body.receipt_footer.trim() : "",
            logo_url: body.logo_url ?? null,
            phone: typeof body.phone === "string" ? body.phone.trim() : null,
            address: typeof body.address === "string" ? body.address.trim() : null,
            show_business_name: body.show_business_name !== false,
            show_logo: body.show_logo !== false,
            show_address: body.show_address !== false,
            show_phone: body.show_phone !== false,
            show_cashier: body.show_cashier !== false,
            show_queue: body.show_queue !== false,
            show_tax: body.show_tax !== false,
            show_discount: body.show_discount !== false,
            show_footer: body.show_footer !== false,
            paper_size: body.paper_size === "80mm" ? "80mm" : "58mm",
            font_size: body.font_size || "md",
            logo_size: body.logo_size || "md",
            header_font_size: body.header_font_size || "sm",
            body_font_size: body.body_font_size || "md",
            footer_font_size: body.footer_font_size || "sm",
            store_name_size: body.store_name_size || "lg",
            show_qr: Boolean(body.show_qr),
            qr_url: typeof body.qr_url === "string" ? body.qr_url.trim() : "",
            qr_label: typeof body.qr_label === "string" ? body.qr_label.trim() : "",
            print_mode: body.print_mode === "fast_text" ? "fast_text" : "wysiwyg_image",
            logo_width_px: Number.isFinite(Number(body.logo_width_px))
              ? Number(body.logo_width_px)
              : (body.paper_size === "80mm" ? 200 : 150),
            store_name_px: Number.isFinite(Number(body.store_name_px)) ? Number(body.store_name_px) : 20,
            header_info_px: Number.isFinite(Number(body.header_info_px)) ? Number(body.header_info_px) : 12,
            meta_text_px: Number.isFinite(Number(body.meta_text_px)) ? Number(body.meta_text_px) : 11,
            item_text_px: Number.isFinite(Number(body.item_text_px)) ? Number(body.item_text_px) : 13,
            total_text_px: Number.isFinite(Number(body.total_text_px)) ? Number(body.total_text_px) : 16,
            footer_text_px: Number.isFinite(Number(body.footer_text_px)) ? Number(body.footer_text_px) : 11,
            qr_size_px: Number.isFinite(Number(body.qr_size_px)) ? Number(body.qr_size_px) : 150,
            feed_lines: Number.isFinite(Number(body.feed_lines))
              ? Math.max(0, Math.min(6, Math.floor(Number(body.feed_lines))))
              : 2,
            updated_at: new Date().toISOString(),
          };
          const resolvedAutoPrint = Boolean(body.auto_print_receipt ?? body.auto_print ?? false);
          const cleanJsonPayload = {
            ...cleanPayload,
            auto_print_receipt: resolvedAutoPrint,
            auto_print: resolvedAutoPrint,
          };

          console.log("RECEIPT SAVE PAYLOAD:", cleanJsonPayload);

          let savedToTable = false;

          // Helper to persist a specific row to receipt_settings
          const persistToReceiptSettings = async (targetRowOutletId: string | null) => {
            let query = supabaseAdmin
              .from("receipt_settings" as any)
              .select("id")
              .eq("business_id", targetBusinessId);

            if (targetRowOutletId === null) {
              query = query.is("outlet_id", null);
            } else {
              query = query.eq("outlet_id", targetRowOutletId);
            }

            const { data: existingRow } = (await query.maybeSingle()) as { data: any; error: any };

            if (existingRow?.id) {
              const { error: updateErr } = await supabaseAdmin
                .from("receipt_settings" as any)
                .update({ ...cleanPayload, outlet_id: targetRowOutletId })
                .eq("id", existingRow.id);

              if (updateErr) {
                console.warn("[api/receipt-settings] Update error, retrying without feed_lines / base fallback:", updateErr);
                const { feed_lines, ...withoutFeed } = cleanPayload;
                const { error: retryErr } = await supabaseAdmin
                  .from("receipt_settings" as any)
                  .update({ ...withoutFeed, outlet_id: targetRowOutletId })
                  .eq("id", existingRow.id);

                if (retryErr) {
                  const baseCols = {
                    store_name: cleanPayload.store_name,
                    receipt_header: cleanPayload.receipt_header,
                    receipt_footer: cleanPayload.receipt_footer,
                    logo_url: cleanPayload.logo_url,
                    phone: cleanPayload.phone,
                    address: cleanPayload.address,
                    show_business_name: cleanPayload.show_business_name,
                    show_logo: cleanPayload.show_logo,
                    show_address: cleanPayload.show_address,
                    show_phone: cleanPayload.show_phone,
                    show_cashier: cleanPayload.show_cashier,
                    show_queue: cleanPayload.show_queue,
                    show_tax: cleanPayload.show_tax,
                    show_discount: cleanPayload.show_discount,
                    show_footer: cleanPayload.show_footer,
                    paper_size: cleanPayload.paper_size,
                    font_size: cleanPayload.font_size,
                    updated_at: cleanPayload.updated_at,
                  };
                  const { error: baseErr } = await supabaseAdmin
                    .from("receipt_settings" as any)
                    .update(baseCols)
                    .eq("id", existingRow.id);
                  if (baseErr) {
                    await supabaseAdmin
                      .from("receipt_settings" as any)
                      .update({
                        store_name: cleanPayload.store_name,
                        receipt_header: cleanPayload.receipt_header,
                        receipt_footer: cleanPayload.receipt_footer,
                        logo_url: cleanPayload.logo_url,
                        paper_size: cleanPayload.paper_size,
                        updated_at: cleanPayload.updated_at,
                      })
                      .eq("id", existingRow.id);
                  }
                }
              }
            } else {
              const { error: insertErr } = await supabaseAdmin
                .from("receipt_settings" as any)
                .insert({
                  business_id: targetBusinessId,
                  outlet_id: targetRowOutletId,
                  ...cleanPayload,
                });

              if (insertErr) {
                console.warn("[api/receipt-settings] Insert error, retrying without feed_lines / base fallback:", insertErr);
                const { feed_lines, ...withoutFeed } = cleanPayload;
                const { error: retryInsertErr } = await supabaseAdmin
                  .from("receipt_settings" as any)
                  .insert({
                    business_id: targetBusinessId,
                    outlet_id: targetRowOutletId,
                    ...withoutFeed,
                  });

                if (retryInsertErr) {
                  const baseCols = {
                    business_id: targetBusinessId,
                    outlet_id: targetRowOutletId,
                    store_name: cleanPayload.store_name,
                    receipt_header: cleanPayload.receipt_header,
                    receipt_footer: cleanPayload.receipt_footer,
                    logo_url: cleanPayload.logo_url,
                    phone: cleanPayload.phone,
                    address: cleanPayload.address,
                    show_business_name: cleanPayload.show_business_name,
                    show_logo: cleanPayload.show_logo,
                    show_address: cleanPayload.show_address,
                    show_phone: cleanPayload.show_phone,
                    show_cashier: cleanPayload.show_cashier,
                    show_queue: cleanPayload.show_queue,
                    show_tax: cleanPayload.show_tax,
                    show_discount: cleanPayload.show_discount,
                    show_footer: cleanPayload.show_footer,
                    paper_size: cleanPayload.paper_size,
                    font_size: cleanPayload.font_size,
                    updated_at: cleanPayload.updated_at,
                  };
                  const { error: baseInsErr } = await supabaseAdmin
                    .from("receipt_settings" as any)
                    .insert(baseCols);
                  if (baseInsErr) {
                    await supabaseAdmin.from("receipt_settings" as any).insert({
                      business_id: targetBusinessId,
                      outlet_id: targetRowOutletId,
                      store_name: cleanPayload.store_name,
                      receipt_header: cleanPayload.receipt_header,
                      receipt_footer: cleanPayload.receipt_footer,
                      logo_url: cleanPayload.logo_url,
                      paper_size: cleanPayload.paper_size,
                      updated_at: cleanPayload.updated_at,
                    });
                  }
                }
              }
            }
          };

          if (isHqMode) {
            // Mode "Semua Cabang (HQ Default)":
            // 1. Upsert HQ row (outlet_id IS NULL)
            try {
              await persistToReceiptSettings(null);
              savedToTable = true;
            } catch (err) {
              console.warn("[api/receipt-settings] Failed to upsert HQ row:", err);
            }

            // 2. UPDATE SEMUA baris cabang yang sudah ada di tabel receipt_settings milik business_id tersebut
            try {
              const { error: allBranchErr } = await supabaseAdmin
                .from("receipt_settings" as any)
                .update(cleanPayload)
                .in("business_id", access.businessIds);

              if (allBranchErr) {
                console.warn("[api/receipt-settings] Update branches error, retrying without feed_lines / base fallback:", allBranchErr);
                const { feed_lines, ...withoutFeed } = cleanPayload;
                const { error: retryBranchErr } = await supabaseAdmin
                  .from("receipt_settings" as any)
                  .update(withoutFeed)
                  .in("business_id", access.businessIds);

                if (retryBranchErr) {
                  const baseCols = {
                    store_name: cleanPayload.store_name,
                    receipt_header: cleanPayload.receipt_header,
                    receipt_footer: cleanPayload.receipt_footer,
                    logo_url: cleanPayload.logo_url,
                    phone: cleanPayload.phone,
                    address: cleanPayload.address,
                    show_business_name: cleanPayload.show_business_name,
                    show_logo: cleanPayload.show_logo,
                    show_address: cleanPayload.show_address,
                    show_phone: cleanPayload.show_phone,
                    show_cashier: cleanPayload.show_cashier,
                    show_queue: cleanPayload.show_queue,
                    show_tax: cleanPayload.show_tax,
                    show_discount: cleanPayload.show_discount,
                    show_footer: cleanPayload.show_footer,
                    paper_size: cleanPayload.paper_size,
                    font_size: cleanPayload.font_size,
                    updated_at: cleanPayload.updated_at,
                  };
                  await supabaseAdmin
                    .from("receipt_settings" as any)
                    .update(baseCols)
                    .in("business_id", access.businessIds);
                }
              }
            } catch (err) {
              console.warn("[api/receipt-settings] Failed to update branch rows in receipt_settings:", err);
            }

            // 3. TIMPA outlets.settings.receipt pada SEMUA outlet aktif milik business_id tersebut
            try {
              const { data: outlets } = await supabaseAdmin
                .from("outlets")
                .select("id, settings")
                .in("business_id", access.businessIds);

              if (outlets && outlets.length > 0) {
                for (const o of outlets) {
                  const existingSettings = (o.settings as any) || {};
                  await supabaseAdmin
                    .from("outlets")
                    .update({
                      settings: {
                        ...existingSettings,
                        receipt: cleanJsonPayload,
                        printer_settings: {
                          ...(existingSettings.printer_settings || {}),
                          storeName: cleanPayload.store_name,
                          branchAddress: cleanPayload.address || "",
                          footerMessage: cleanPayload.receipt_footer,
                          paperSize: cleanPayload.paper_size || "58mm",
                          auto_print_receipt: resolvedAutoPrint,
                          autoPrint: resolvedAutoPrint,
                        },
                      },
                      address: cleanPayload.address || existingSettings.address,
                      phone: cleanPayload.phone || existingSettings.phone,
                    })
                    .eq("id", o.id);
                }
              }
            } catch (outletErr) {
              console.warn("[api/receipt-settings] Failed to update outlets.settings.receipt:", outletErr);
            }
          } else {
            // Specific Branch Mode
            try {
              await persistToReceiptSettings(targetOutletId);
              savedToTable = true;
            } catch (err) {
              console.warn("[api/receipt-settings] Failed to upsert branch in receipt_settings:", err);
            }

            try {
              const { data: curOutlet } = await supabaseAdmin
                .from("outlets")
                .select("settings")
                .eq("id", targetOutletId as string)
                .single();

              const existingSettings = (curOutlet?.settings as any) || {};
              await supabaseAdmin
                .from("outlets")
                .update({
                  settings: {
                    ...existingSettings,
                    receipt: cleanJsonPayload,
                    printer_settings: {
                      ...(existingSettings.printer_settings || {}),
                      storeName: cleanPayload.store_name,
                      branchAddress: cleanPayload.address || "",
                      footerMessage: cleanPayload.receipt_footer,
                      paperSize: cleanPayload.paper_size || "58mm",
                      auto_print_receipt: resolvedAutoPrint,
                      autoPrint: resolvedAutoPrint,
                    },
                  },
                  address: cleanPayload.address || existingSettings.address,
                  phone: cleanPayload.phone || existingSettings.phone,
                })
                .eq("id", targetOutletId as string);
            } catch (outletErr) {
              console.warn("[api/receipt-settings] Failed to update outlet:", outletErr);
            }
          }

          console.log("DATABASE RESPONSE: SUCCESS", cleanJsonPayload);

          return Response.json({
            success: true,
            savedToTable,
            data: {
              ...cleanJsonPayload,
              business_id: targetBusinessId,
              outlet_id: targetOutletId,
            },
          });
        } catch (err) {
          console.error("[api/receipt-settings] POST error:", err);
          return Response.json(
            { error: err instanceof Error ? err.message : "Internal error" },
            { status: 500 },
          );
        }
      },
    },
  },
});
