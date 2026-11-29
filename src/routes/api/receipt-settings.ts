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
          const outletId = url.searchParams.get("outletId");

          // Verifies the JWT and that the requested business belongs to the caller.
          const access = await requireBusinessAccess(request, requestedBusinessId);
          if (!access.ok) {
            return Response.json({ error: access.error }, { status: access.status });
          }

          const activeBusinessId = access.businessId;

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
            outlet_id: outletId || null,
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
            address: bus?.address || "Jl. Kebabs Raya No. 1, Jakarta",
            phone: bus?.phone || "0859-1066-60608",
            updated_at: new Date().toISOString(),
          };

          // 1. Try querying `receipt_settings` table (PRIORITY #1)
          let sourceTable = "outlets.settings";
          try {
            let rsData: any = null;
            if (outletId) {
              const { data: branchData } = await supabaseAdmin
                .from("receipt_settings" as any)
                .select("*")
                .eq("business_id", activeBusinessId)
                .eq("outlet_id", outletId)
                .maybeSingle();
              if (branchData) rsData = branchData;
            }

            if (!rsData) {
              const { data: hqData } = await supabaseAdmin
                .from("receipt_settings" as any)
                .select("*")
                .eq("business_id", activeBusinessId)
                .is("outlet_id", null)
                .order("updated_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              if (hqData) rsData = hqData;
            }

            if (!rsData) {
              const { data: latestData } = await supabaseAdmin
                .from("receipt_settings" as any)
                .select("*")
                .eq("business_id", activeBusinessId)
                .order("updated_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              if (latestData) rsData = latestData;
            }

            if (rsData) {
              sourceTable = "receipt_settings";
              console.log("RECEIPT FETCH TABLE:", sourceTable);
              console.log("DATABASE RESPONSE:", "SUCCESS", rsData);
              return Response.json({
                success: true,
                sourceTable,
                data: {
                  ...defaultSettings,
                  ...((rsData as any) || {}),
                  business_name: bus?.name || defaultSettings.business_name,
                  show_business_name: (rsData as any).show_business_name !== false,
                  show_logo: (rsData as any).show_logo !== false,
                  show_address: (rsData as any).show_address !== false,
                  show_phone: (rsData as any).show_phone !== false,
                  show_cashier: (rsData as any).show_cashier !== false,
                  show_queue: (rsData as any).show_queue !== false,
                  show_tax: (rsData as any).show_tax !== false,
                  show_discount: (rsData as any).show_discount !== false,
                  show_footer: (rsData as any).show_footer !== false,
                  font_size: (rsData as any).font_size || "md",
                  logo_size: (rsData as any).logo_size || "md",
                  header_font_size: (rsData as any).header_font_size || "sm",
                  body_font_size: (rsData as any).body_font_size || "md",
                  footer_font_size: (rsData as any).footer_font_size || "sm",
                  store_name_size: (rsData as any).store_name_size || "lg",
                  show_qr: Boolean((rsData as any).show_qr),
                  qr_url: (rsData as any).qr_url || "",
                  qr_label: (rsData as any).qr_label || "",
                },
              });
            }
          } catch {
            // receipt_settings table not in schema cache yet, fall back to outlets
          }

          // 2. Fallback to `outlets` table
          if (outletId) {
            const { data: outletData } = await supabaseAdmin
              .from("outlets")
              .select("id, name, address, phone, settings")
              .eq("id", outletId)
              .maybeSingle();

            if (outletData) {
              sourceTable = "outlets.settings";
              const outletSettings = (outletData.settings as any)?.receipt || {};
              const merged = {
                ...defaultSettings,
                ...outletSettings,
                business_id: activeBusinessId,
                outlet_id: outletId,
                address: outletData.address || outletSettings.address || defaultSettings.address,
                phone: outletData.phone || outletSettings.phone || defaultSettings.phone,
                store_name:
                  outletSettings.store_name || outletData.name || defaultSettings.store_name,
                show_business_name: outletSettings.show_business_name !== false,
                show_logo: outletSettings.show_logo !== false,
                show_address: outletSettings.show_address !== false,
                show_phone: outletSettings.show_phone !== false,
                show_cashier: outletSettings.show_cashier !== false,
                show_queue: outletSettings.show_queue !== false,
                show_tax: outletSettings.show_tax !== false,
                show_discount: outletSettings.show_discount !== false,
                show_footer: outletSettings.show_footer !== false,
                font_size: outletSettings.font_size || "md",
                logo_size: outletSettings.logo_size || "md",
                header_font_size: outletSettings.header_font_size || "sm",
                body_font_size: outletSettings.body_font_size || "md",
                footer_font_size: outletSettings.footer_font_size || "sm",
                store_name_size: outletSettings.store_name_size || "lg",
                show_qr: Boolean(outletSettings.show_qr),
                qr_url: outletSettings.qr_url || "",
                qr_label: outletSettings.qr_label || "",
              };
              console.log("RECEIPT FETCH TABLE:", sourceTable);
              console.log("DATABASE RESPONSE:", "SUCCESS", merged);
              return Response.json({ success: true, sourceTable, data: merged });
            }
          } else {
            const { data: outlets } = await supabaseAdmin
              .from("outlets")
              .select("id, name, address, phone, settings")
              .eq("business_id", activeBusinessId)
              .order("created_at", { ascending: true })
              .limit(1);

            if (outlets && outlets.length > 0 && outlets[0]) {
              sourceTable = "outlets.settings";
              const o = outlets[0];
              const outletSettings = (o.settings as any)?.receipt || {};
              const merged = {
                ...defaultSettings,
                ...outletSettings,
                business_id: activeBusinessId,
                outlet_id: null,
                address: o.address || outletSettings.address || defaultSettings.address,
                phone: o.phone || outletSettings.phone || defaultSettings.phone,
                store_name: outletSettings.store_name || o.name || defaultSettings.store_name,
                show_business_name: outletSettings.show_business_name !== false,
                show_logo: outletSettings.show_logo !== false,
                show_address: outletSettings.show_address !== false,
                show_phone: outletSettings.show_phone !== false,
                show_cashier: outletSettings.show_cashier !== false,
                show_queue: outletSettings.show_queue !== false,
                show_tax: outletSettings.show_tax !== false,
                show_discount: outletSettings.show_discount !== false,
                show_footer: outletSettings.show_footer !== false,
                font_size: outletSettings.font_size || "md",
                logo_size: outletSettings.logo_size || "md",
                header_font_size: outletSettings.header_font_size || "sm",
                body_font_size: outletSettings.body_font_size || "md",
                footer_font_size: outletSettings.footer_font_size || "sm",
                store_name_size: outletSettings.store_name_size || "lg",
                show_qr: Boolean(outletSettings.show_qr),
                qr_url: outletSettings.qr_url || "",
                qr_label: outletSettings.qr_label || "",
              };
              console.log("RECEIPT FETCH TABLE:", sourceTable);
              console.log("DATABASE RESPONSE:", "SUCCESS", merged);
              return Response.json({ success: true, sourceTable, data: merged });
            }
          }

          console.log("RECEIPT FETCH TABLE:", sourceTable);
          console.log("DATABASE RESPONSE:", "SUCCESS (default)", defaultSettings);
          return Response.json({ success: true, sourceTable, data: defaultSettings });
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
          const targetOutletId = body.outlet_id || null;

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
            store_name: body.store_name?.trim() || "Kebab's Choice",
            receipt_header: body.receipt_header?.trim() || "",
            receipt_footer: body.receipt_footer?.trim() || "",
            logo_url: body.logo_url ?? null,
            phone: body.phone?.trim() || null,
            address: body.address?.trim() || null,
            show_business_name: body.show_business_name !== false,
            show_logo: body.show_logo !== false,
            show_address: body.show_address !== false,
            show_phone: body.show_phone !== false,
            show_cashier: body.show_cashier !== false,
            show_queue: body.show_queue !== false,
            show_tax: body.show_tax !== false,
            show_discount: body.show_discount !== false,
            show_footer: body.show_footer !== false,
            paper_size: body.paper_size || "58mm",
            font_size: body.font_size || "md",
            logo_size: body.logo_size || "md",
            header_font_size: body.header_font_size || "sm",
            body_font_size: body.body_font_size || "md",
            footer_font_size: body.footer_font_size || "sm",
            store_name_size: body.store_name_size || "lg",
            show_qr: Boolean(body.show_qr),
            qr_url: typeof body.qr_url === "string" ? body.qr_url.trim() : "",
            qr_label: typeof body.qr_label === "string" ? body.qr_label.trim() : "",
            updated_at: new Date().toISOString(),
          };

          console.log("RECEIPT SAVE PAYLOAD:", cleanPayload);

          let savedToTable = false;

          // 1. Persist to `receipt_settings` table (PRIORITY #1)
          try {
            const { error: rsErr } = await supabaseAdmin.from("receipt_settings" as any).upsert(
              {
                business_id: targetBusinessId,
                outlet_id: targetOutletId,
                ...cleanPayload,
              },
              { onConflict: "business_id,outlet_id" },
            );

            if (!rsErr) {
              savedToTable = true;
              console.log("RECEIPT FETCH TABLE: receipt_settings (saved)");
            } else {
              // Graceful fallback: retry without newly added columns if table has not been migrated yet
              const baseCols = {
                business_id: targetBusinessId,
                outlet_id: targetOutletId,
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
              const retryRes = await supabaseAdmin.from("receipt_settings" as any).upsert(
                baseCols,
                { onConflict: "business_id,outlet_id" },
              );
              if (!retryRes.error) savedToTable = true;
            }

            // If saving HQ / default (no specific outlet), sync all rows in receipt_settings for this business
            if (!targetOutletId) {
              await supabaseAdmin
                .from("receipt_settings" as any)
                .update(cleanPayload)
                .eq("business_id", targetBusinessId);
            }
          } catch {
            // Table doesn't exist yet, proceed to outlet settings
          }

          // 2. Persist to `outlets.settings.receipt` & `outlets.settings.printer_settings`
          if (targetOutletId) {
            const { data: curOutlet } = await supabaseAdmin
              .from("outlets")
              .select("settings")
              .eq("id", targetOutletId)
              .single();

            const existingSettings = (curOutlet?.settings as any) || {};
            await supabaseAdmin
              .from("outlets")
              .update({
                settings: {
                  ...existingSettings,
                  receipt: cleanPayload,
                  printer_settings: {
                    ...(existingSettings.printer_settings || {}),
                    storeName: cleanPayload.store_name,
                    branchAddress: cleanPayload.address || "",
                    footerMessage: cleanPayload.receipt_footer,
                    paperSize: cleanPayload.paper_size || "58mm",
                  },
                },
                address: cleanPayload.address || existingSettings.address,
                phone: cleanPayload.phone || existingSettings.phone,
              })
              .eq("id", targetOutletId);
          } else {
            const { data: outlets } = await supabaseAdmin
              .from("outlets")
              .select("id, settings")
              .eq("business_id", targetBusinessId);

            if (!outlets || outlets.length === 0) {
              await supabaseAdmin.from("outlets").insert({
                business_id: targetBusinessId,
                name: cleanPayload.store_name || "Main Outlet",
                code: "MAIN",
                settings: {
                  receipt: cleanPayload,
                  printer_settings: {
                    storeName: cleanPayload.store_name,
                    branchAddress: cleanPayload.address || "",
                    footerMessage: cleanPayload.receipt_footer,
                    paperSize: cleanPayload.paper_size || "58mm",
                  },
                },
                address: cleanPayload.address,
                phone: cleanPayload.phone,
              });
            } else {
              for (const o of outlets) {
                const existingSettings = (o.settings as any) || {};
                await supabaseAdmin
                  .from("outlets")
                  .update({
                    settings: {
                      ...existingSettings,
                      receipt: cleanPayload,
                      printer_settings: {
                        ...(existingSettings.printer_settings || {}),
                        storeName: cleanPayload.store_name,
                        branchAddress: cleanPayload.address || "",
                        footerMessage: cleanPayload.receipt_footer,
                        paperSize: cleanPayload.paper_size || "58mm",
                      },
                    },
                    address: cleanPayload.address || existingSettings?.address,
                    phone: cleanPayload.phone || existingSettings?.phone,
                  })
                  .eq("id", o.id);
              }
            }
          }

          console.log("DATABASE RESPONSE: SUCCESS", cleanPayload);

          return Response.json({
            success: true,
            savedToTable,
            data: {
              ...cleanPayload,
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
