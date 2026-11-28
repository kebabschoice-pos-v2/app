import { useState } from "react";
import { Puzzle, RefreshCw, Key, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

function maskApiSecretKey(rawKey: string): string {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 12) return "••••••••";
  const prefix = trimmed.startsWith("kc_live_") ? "kc_live_" : trimmed.slice(0, 6);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••••${suffix}`;
}

export function IntegrationSettingsPage() {
  const [apiKey] = useState("kc_live_948f938201fa84c98e21");
  const [showApiKey, setShowApiKey] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");

  const handleSave = () => {
    toast.success("Pengaturan Integrasi berhasil disimpan");
  };

  return (
    <div className="space-y-6 w-full max-w-none">
      <div className="rounded-[2rem] border border-border bg-card/82 p-6 shadow-soft backdrop-blur-2xl">
        <h1 className="text-3xl font-black tracking-normal">Integrasi Ekosistem</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Hubungkan KebabsChoicePOS dengan layanan pesan antar makanan (Food Delivery), aplikasi
          akuntansi, dan Webhook API.
        </p>
      </div>

      <div className="grid gap-6">
        {/* Layanan Pesan Antar Online */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4">
          <div className="flex items-center gap-2">
            <Puzzle className="size-5 text-primary" />
            <h2 className="text-lg font-bold">Online Food Delivery Integration</h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Terima pesanan online langsung masuk ke layar POS dan kurangi stok otomatis.
          </p>

          <div className="grid sm:grid-cols-3 gap-4 pt-2">
            {/* GoFood */}
            <div className="rounded-2xl border p-4 flex flex-col justify-between space-y-4 bg-background opacity-85">
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">GoFood / GoBiz</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
                    Segera Hadir
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Sinkronisasi menu dan order langsung via GoBiz API (Dalam Pengembangan).
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled
                className="w-full rounded-xl text-xs font-bold opacity-60 cursor-not-allowed text-muted-foreground"
              >
                Segera Hadir
              </Button>
            </div>

            {/* GrabFood */}
            <div className="rounded-2xl border p-4 flex flex-col justify-between space-y-4 bg-background opacity-85">
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">GrabFood Merchant</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
                    Segera Hadir
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Sinkronisasi pesanan dari GrabFood Partner API (Dalam Pengembangan).
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled
                className="w-full rounded-xl text-xs font-bold opacity-60 cursor-not-allowed text-muted-foreground"
              >
                Segera Hadir
              </Button>
            </div>

            {/* ShopeeFood */}
            <div className="rounded-2xl border p-4 flex flex-col justify-between space-y-4 bg-background opacity-85">
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">ShopeeFood Partner</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
                    Segera Hadir
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Integrasi order langsung Shopee Partner API (Dalam Pengembangan).
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled
                className="w-full rounded-xl text-xs font-bold opacity-60 cursor-not-allowed text-muted-foreground"
              >
                Segera Hadir
              </Button>
            </div>
          </div>
        </div>

        {/* Akuntansi & Webhook API */}
        <div className="rounded-2xl border bg-card p-6 shadow-soft space-y-4 opacity-85">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Key className="size-5 text-primary" />
              <h2 className="text-lg font-bold">API & Webhook Developer</h2>
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
              Segera Hadir
            </span>
          </div>

          <div className="space-y-4 pt-2">
            <div>
              <label className="text-xs font-bold text-foreground/80">API Secret Key</label>
              <div className="flex flex-wrap sm:flex-nowrap gap-2 mt-1.5">
                <Input
                  className="rounded-xl font-mono text-xs opacity-60 cursor-not-allowed"
                  value={showApiKey ? apiKey : maskApiSecretKey(apiKey)}
                  readOnly
                  disabled
                  aria-label="API Secret Key"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowApiKey((prev) => !prev)}
                  className="rounded-xl text-xs font-bold shrink-0 gap-1.5"
                >
                  {showApiKey ? (
                    <>
                      <EyeOff className="size-3.5" />
                      Sembunyikan
                    </>
                  ) : (
                    <>
                      <Eye className="size-3.5" />
                      Lihat
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled
                  className="rounded-xl text-xs font-bold shrink-0 opacity-60 cursor-not-allowed"
                >
                  <RefreshCw className="size-3.5 mr-1" />
                  Segera Hadir
                </Button>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-foreground/80">
                Webhook URL Transaksi Masuk
              </label>
              <Input
                className="mt-1.5 rounded-xl font-mono text-xs opacity-60 cursor-not-allowed"
                value={webhookUrl}
                disabled
                placeholder="https://api.yourdomain.com/pos/webhook (Segera Hadir)"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button type="button" onClick={handleSave} className="rounded-2xl font-bold shadow-brand">
            Simpan Konfigurasi Integrasi
          </Button>
        </div>
      </div>
    </div>
  );
}
