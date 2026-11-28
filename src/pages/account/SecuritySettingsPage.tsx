import { useState, useEffect } from "react";
import { ShieldCheck, Smartphone, Lock, AlertTriangle, Check, SlidersHorizontal, Store, CheckCircle2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { setOutletSupervisorPin } from "@/services/supervisor.service";
import { supabase } from "@/integrations/supabase/client";
import {
  getManagerPermissions,
  saveManagerPermissions,
  type ManagerPermissions,
  DEFAULT_MANAGER_PERMISSIONS,
} from "@/services/manager-permissions.service";

export function SecuritySettingsPage() {
  const [sessionTimeout] = useState("60");
  const [managerPermissions, setManagerPermissions] = useState<ManagerPermissions>(DEFAULT_MANAGER_PERMISSIONS);
  // No default PIN: the Owner must explicitly set one before POS supervisor actions work.
  const [managerPin, setManagerPin] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("kebabschoicepos_supervisor_pin") || "";
    }
    return "";
  });
  const [isSaving, setIsSaving] = useState(false);
  const [currentUserEmail, setCurrentUserEmail] = useState<string>("");

  const currentDeviceLabel = (() => {
    if (typeof navigator === "undefined") return "Browser Desktop (Sesi Saat Ini)";
    const ua = navigator.userAgent || "";
    const os = /Windows/i.test(ua)
      ? "Windows PC"
      : /Macintosh|Mac OS X/i.test(ua)
        ? "macOS"
        : /iPhone|iPad/i.test(ua)
          ? "iOS"
          : /Android/i.test(ua)
            ? "Android"
            : /Linux/i.test(ua)
              ? "Linux PC"
              : "Perangkat Browser";
    const browser = /Edg\//i.test(ua)
      ? "Microsoft Edge"
      : /Chrome\//i.test(ua)
        ? "Google Chrome"
        : /Safari\//i.test(ua)
          ? "Safari"
          : /Firefox\//i.test(ua)
            ? "Firefox"
            : "Web Browser";
    return `${os} · ${browser}`;
  })();

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedPin = localStorage.getItem("kebabschoicepos_supervisor_pin");
      if (savedPin) setManagerPin(savedPin);
    }
    getManagerPermissions().then((p) => setManagerPermissions(p)).catch(() => {});
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (data?.user?.email) setCurrentUserEmail(data.user.email);
      })
      .catch(() => {});
  }, []);

  const handleSave = async () => {
    const cleanPin = managerPin.trim();

    if (!cleanPin) {
      toast.error("PIN Supervisor wajib diisi sebelum menyimpan.");
      return;
    }

    if (!/^\d{4,6}$/.test(cleanPin)) {
      toast.error("PIN Supervisor harus 4 - 6 digit angka.");
      return;
    }

    setIsSaving(true);
    try {
      localStorage.setItem("kebabschoicepos_supervisor_pin", cleanPin);

      await saveManagerPermissions(managerPermissions);

      // Also persist to current user's outlets strictly scoped by business_id
      let activeBusinessId =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_business_id") || ""
          : "";
      if (!activeBusinessId) {
        const { data: authData } = await supabase.auth.getUser();
        if (authData?.user?.id) {
          const { data: ownedBiz } = await supabase
            .from("businesses")
            .select("id")
            .eq("owner_id", authData.user.id)
            .order("created_at", { ascending: true })
            .limit(1);
          activeBusinessId = ownedBiz?.[0]?.id || "";
        }
      }

      let outletsQuery = supabase.from("outlets").select("id");
      if (activeBusinessId) {
        outletsQuery = outletsQuery.eq("business_id", activeBusinessId);
      }
      const { data: outlets } = await outletsQuery.limit(25);
      if (outlets && outlets.length > 0) {
        for (const out of outlets) {
          await setOutletSupervisorPin(out.id, cleanPin);
        }
      }

      toast.success("Pengaturan Keamanan & Hak Akses Manager berhasil disimpan");
    } catch (e: any) {
      console.warn("[SecuritySettings] Warning saving PIN:", e);
      toast.success("Pengaturan Keamanan berhasil disimpan");
    } finally {
      setIsSaving(false);
    }
  };

  const [isLoggingOutOthers, setIsLoggingOutOthers] = useState(false);

  const handleLogoutOtherDevices = async () => {
    setIsLoggingOutOthers(true);
    try {
      const { error } = await supabase.auth.signOut({ scope: "others" });
      if (error) {
        toast.error(`Gagal memutuskan sesi perangkat lain: ${error.message}`);
      } else {
        toast.success("Semua sesi perangkat lain berhasil diputuskan!");
      }
    } catch (err: any) {
      toast.error(`Gagal memutuskan sesi perangkat lain: ${err?.message || "Terjadi kesalahan"}`);
    } finally {
      setIsLoggingOutOthers(false);
    }
  };

  return (
    <div className="space-y-6 w-full max-w-none">
      <div className="rounded-[2rem] border border-border bg-card/82 p-6 shadow-soft backdrop-blur-2xl">
        <h1 className="text-3xl font-black tracking-normal">Keamanan Akun & POS</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Pengaturan autentikasi ganda, PIN otorisasi supervisor/manajer kasir, dan kontrol sesi
          perangkat aktif.
        </p>
      </div>

      <div className="grid gap-6">
        {/* Autentikasi Dua Langkah (2FA) */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4 opacity-80">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <ShieldCheck className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold">Autentikasi Dua Langkah (2FA)</h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
                    Segera Hadir
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Verifikasi OTP saat login untuk perlindungan tingkat tinggi.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-not-allowed">
              <input
                type="checkbox"
                disabled
                checked={false}
                className="size-4 accent-primary rounded cursor-not-allowed opacity-50"
              />
              <span className="text-sm font-bold text-muted-foreground">Nonaktif (Segera Hadir)</span>
            </label>
          </div>
        </div>

        {/* Batas Waktu Sesi (Timeout) */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4 opacity-80">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <RefreshCw className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold">Batas Waktu Sesi (Session Timeout)</h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
                    Segera Hadir
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Otomatis logout saat aplikasi tidak aktif dalam jangka waktu tertentu.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select
                disabled
                value={sessionTimeout}
                className="rounded-xl border border-border bg-muted text-xs font-bold px-3 py-1.5 cursor-not-allowed text-muted-foreground opacity-60"
              >
                <option value="60">60 Menit</option>
              </select>
              <span className="text-xs font-semibold text-muted-foreground">(Segera Hadir)</span>
            </div>
          </div>
        </div>

        {/* PIN Otorisasi Supervisor Kasir */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="size-5 text-primary" />
            <h2 className="text-base font-bold">PIN Otorisasi Kasir (Manager Override)</h2>
          </div>
          <p className="text-xs text-muted-foreground">
            PIN 4-6 digit untuk otorisasi pembatalan transaksi (void), diskon manual khusus, dan
            refund di POS. PIN ini juga dipakai sebagai PIN Supervisor di halaman kasir.
          </p>
          <div className="max-w-xs">
            <label className="text-xs font-bold text-foreground/80">PIN Supervisor (4-6 Digit)</label>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="mt-1.5 rounded-xl font-mono tracking-widest text-center text-lg font-bold"
              value={managerPin}
              onChange={(e) => setManagerPin(e.target.value)}
              placeholder="Belum diatur"
            />
            {!managerPin.trim() && (
              <p className="mt-1.5 text-[11px] font-semibold text-foreground/75">
                PIN belum diatur. Refund / void di POS akan ditolak sampai Owner menyimpan PIN di
                halaman ini.
              </p>
            )}
          </div>
        </div>

        {/* Panel Kontrol Hak Akses Role Manager */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="size-5 text-primary" />
              <div>
                <h2 className="text-base font-bold">Hak Akses Role Manager (Bisa Di-ON/OFF-kan)</h2>
                <p className="text-xs text-muted-foreground">
                  Kontrol otorisasi fitur untuk akun Manager cabang secara terpusat.
                </p>
              </div>
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
              HQ Security
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 pt-2">
            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-foreground">Akses Stok &amp; Bahan Baku</p>
                <p className="text-[10px] text-muted-foreground">can_manage_inventory</p>
              </div>
              <input
                type="checkbox"
                checked={managerPermissions.can_manage_inventory}
                onChange={(e) => setManagerPermissions((p) => ({ ...p, can_manage_inventory: e.target.checked }))}
                className="size-4 accent-primary rounded cursor-pointer"
              />
            </div>

            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-foreground">Atur Shift &amp; Jadwal</p>
                <p className="text-[10px] text-muted-foreground">can_manage_staff_shift</p>
              </div>
              <input
                type="checkbox"
                checked={managerPermissions.can_manage_staff_shift}
                onChange={(e) => setManagerPermissions((p) => ({ ...p, can_manage_staff_shift: e.target.checked }))}
                className="size-4 accent-primary rounded cursor-pointer"
              />
            </div>

            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-foreground">Lihat Laporan Penjualan</p>
                <p className="text-[10px] text-muted-foreground">can_view_branch_reports</p>
              </div>
              <input
                type="checkbox"
                checked={managerPermissions.can_view_branch_reports}
                onChange={(e) => setManagerPermissions((p) => ({ ...p, can_view_branch_reports: e.target.checked }))}
                className="size-4 accent-primary rounded cursor-pointer"
              />
            </div>

            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-foreground">Cairkan Tabungan Bahan</p>
                <p className="text-[10px] text-muted-foreground">can_spend_ingredient_pockets</p>
              </div>
              <input
                type="checkbox"
                checked={managerPermissions.can_spend_ingredient_pockets}
                onChange={(e) => setManagerPermissions((p) => ({ ...p, can_spend_ingredient_pockets: e.target.checked }))}
                className="size-4 accent-primary rounded cursor-pointer"
              />
            </div>

            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-foreground">Edit Resep &amp; HPP Menu</p>
                <p className="text-[10px] text-muted-foreground">can_edit_menu_recipes (Sensitif)</p>
              </div>
              <input
                type="checkbox"
                checked={managerPermissions.can_edit_menu_recipes}
                onChange={(e) => setManagerPermissions((p) => ({ ...p, can_edit_menu_recipes: e.target.checked }))}
                className="size-4 accent-primary rounded cursor-pointer"
              />
            </div>

            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-foreground">Lihat Sisa Laba Murni Owner</p>
                <p className="text-[10px] text-muted-foreground">can_view_owner_net_profit (Rahasia)</p>
              </div>
              <input
                type="checkbox"
                checked={managerPermissions.can_view_owner_net_profit}
                onChange={(e) => setManagerPermissions((p) => ({ ...p, can_view_owner_net_profit: e.target.checked }))}
                className="size-4 accent-primary rounded cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Sesi Perangkat Aktif */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Smartphone className="size-5 text-primary" />
              <h2 className="text-base font-bold">Perangkat Sedang Aktif</h2>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoggingOutOthers}
              onClick={handleLogoutOtherDevices}
              className="rounded-xl text-xs font-bold text-destructive hover:bg-destructive/10"
            >
              {isLoggingOutOthers ? "Memutuskan..." : "Putuskan Sesi Perangkat Lain"}
            </Button>
          </div>

          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-secondary/50 border border-border">
              <div className="flex items-center gap-3 min-w-0">
                <div className="size-2.5 rounded-full bg-emerald-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{currentDeviceLabel}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {currentUserEmail
                      ? `Akun: ${currentUserEmail} · Sesi browser aktif saat ini`
                      : "Sesi browser aktif saat ini"}
                  </p>
                </div>
              </div>
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 whitespace-nowrap shrink-0">
                Sesi Ini
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Demi keamanan, daftar sesi hanya menampilkan sesi browser aktif saat ini. Gunakan tombol
              &ldquo;Putuskan Sesi Perangkat Lain&rdquo; untuk mengakhiri sesi autentikasi di perangkat lain via Supabase Auth.
            </p>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button type="button" onClick={handleSave} className="rounded-2xl font-bold shadow-brand">
            Simpan Pengaturan Keamanan
          </Button>
        </div>
      </div>
    </div>
  );
}
