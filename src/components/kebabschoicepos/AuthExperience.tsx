import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Loader2, ArrowLeft, Eye, EyeOff, Shield, ShoppingBag, WifiOff } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  resolveEffectiveSession,
  clearAuthSessionCache,
  setLoginVerificationInProgress,
  markExplicitSignOutInProgress,
  persistVerifiedCashierSession,
  hasRecoverableCashierSession,
  restoreVerifiedCashierOfflineSession,
  isAuthSessionRetentionActive,
  isRetryableNetworkAuthError,
} from "@/integrations/supabase/auth-guard";
import {
  checkActiveLoginRedirect,
  getDefaultManagerHQRoute,
  getUserRole,
  isOwnerOrAdminRole,
  isStrictPOSOnlyRole,
  resolveAccessLevel,
  type LoginType,
} from "@/integrations/supabase/role-resolver";
import { getManagerPermissions } from "@/services/manager-permissions.service";
import { consumePosRevokedNotice } from "@/lib/pos-tenant-access";
import { unregisterPushNotifications } from "@/services/push-notifications.service";
import { purgeOutletQrisCachesExcept } from "@/lib/outlet-qris";

type Props = { loginType?: LoginType };

function formatLoginErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "Login gagal");
  if (isRetryableNetworkAuthError(error) || /failed to fetch/i.test(raw)) {
    return "Perangkat sedang offline atau koneksi ke server tidak tersedia. Gunakan tombol Masuk Kembali (Mode Offline) jika pernah login di perangkat ini.";
  }
  return raw;
}

async function performCleanPortalSignOut() {
  markExplicitSignOutInProgress(true);
  try {
    clearAuthSessionCache();
    // Hapus token push perangkat ini sebelum sesi Supabase dicabut.
    await unregisterPushNotifications().catch(() => {});
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem("kebabschoicepos_swr_snapshot_v1");
        localStorage.removeItem("kebabschoicepos_swr_profile_v1");
        localStorage.removeItem("kebabschoicepos_swr_user_role_v1");
        localStorage.removeItem("kebabschoicepos_user_role");
        localStorage.removeItem("kebabschoicepos_active_shift");
        localStorage.removeItem("kebabschoicepos_active_business_id");
        localStorage.removeItem("kebabschoicepos_business_identity");
        localStorage.removeItem("kebabschoicepos_selected_outlet_id");
        localStorage.removeItem("kebabschoicepos_active_outlet_id");
        localStorage.removeItem("kebabschoicepos_active_outlet");
        localStorage.removeItem("kebabschoicepos_sb_auth_backup_v1");
        localStorage.removeItem("kebabschoicepos_verified_cashier_session_v1");
        purgeOutletQrisCachesExcept(null);
      } catch {}
    }
    await supabase.auth.signOut().catch(() => {});
  } finally {
    markExplicitSignOutInProgress(false);
  }
}

export function AuthExperience({ loginType }: Props) {
  const navigate = useNavigate();
  // ID field harus unik per portal (/login/pos vs /login/hq memakai komponen ini),
  // dan htmlFor pada Label mengikuti ID yang sama agar klik label fokus ke input.
  const portalFieldPrefix = loginType === "pos" ? "pos" : "hq";
  const emailFieldId = `${portalFieldPrefix}-login-email`;
  const passwordFieldId = `${portalFieldPrefix}-login-password`;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [message, setMessage] = useState("");
  const [showGoToHqButton, setShowGoToHqButton] = useState(false);
  const [showOfflineReentry, setShowOfflineReentry] = useState(false);
  const [offlineBanner, setOfflineBanner] = useState("");

  useEffect(() => {
    if (loginType !== "pos" || typeof window === "undefined") return;
    const syncOfflineUi = () => {
      const canReenter = hasRecoverableCashierSession();
      const offlineLike = isAuthSessionRetentionActive() || navigator.onLine === false;
      setShowOfflineReentry(canReenter && offlineLike);
      if (canReenter && offlineLike) {
        setOfflineBanner(
          "Perangkat sedang offline. Sesi kasir terverifikasi masih tersimpan di perangkat ini.",
        );
      }
    };
    syncOfflineUi();
    window.addEventListener("online", syncOfflineUi);
    window.addEventListener("offline", syncOfflineUi);
    return () => {
      window.removeEventListener("online", syncOfflineUi);
      window.removeEventListener("offline", syncOfflineUi);
    };
  }, [loginType]);

  useEffect(() => {
    if (loginType === "pos") {
      const revokedMsg = consumePosRevokedNotice();
      if (revokedMsg) setMessage(revokedMsg);
    }
  }, [loginType]);

  useEffect(() => {
    let isMounted = true;
    const checkPromise =
      loginType === "pos"
        ? resolveEffectiveSession().then(async (eff) => {
            if (!eff?.user?.id) return null;
            return (await checkActiveLoginRedirect("pos")) || "/pos";
          })
        : checkActiveLoginRedirect(loginType);

    checkPromise
      .then((targetRoute) => {
        if (!isMounted) return;
        if (targetRoute) {
          navigate({ to: targetRoute as any, replace: true });
        } else {
          setIsCheckingSession(false);
        }
      })
      .catch((err) => {
        console.warn("[AuthExperience] checkActiveLoginRedirect error:", err);
        if (isMounted) setIsCheckingSession(false);
      });

    return () => {
      isMounted = false;
    };
  }, [loginType, navigate]);

  async function handleOfflineReentry() {
    if (loginType !== "pos") return;
    const user = restoreVerifiedCashierOfflineSession();
    if (!user?.id) {
      toast.error("Sesi kasir terverifikasi tidak ditemukan di perangkat ini.");
      return;
    }
    setLoginVerificationInProgress(false);
    toast.success("Sesi kasir dipulihkan — mode offline");
    await navigate({ to: "/pos", replace: true });
  }

  async function handleEmailSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setShowGoToHqButton(false);
    setLoading(true);
    setLoginVerificationInProgress(true);
    try {
      const trimmedEmail = email.trim();
      if (!trimmedEmail || !password) throw new Error("Email dan password wajib diisi");

      const { error } = await supabase.auth.signInWithPassword({ email: trimmedEmail, password });
      if (error) throw error;

      const { data: verifiedUserData } = await supabase.auth.getUser();
      const currentUser = verifiedUserData.user;

      if (!currentUser?.email_confirmed_at) {
        await performCleanPortalSignOut();
        throw new Error("Email belum diverifikasi. Silakan cek email Anda.");
      }

      const userId = currentUser.id;
      if (!userId) {
        await performCleanPortalSignOut();
        throw new Error("Gagal mendapatkan user session");
      }

      const role = await getUserRole(userId);
      const effectiveLoginType = loginType ?? "hq";

      // 1. PEMISAHAN PORTAL KETAT: Tolak akun OWNER / ADMIN di halaman /login/pos
      if (effectiveLoginType === "pos" && isOwnerOrAdminRole(role)) {
        await performCleanPortalSignOut();
        const ownerPortalMsg =
          "Akun ini terdaftar sebagai Owner HQ. Silakan masuk melalui halaman Login HQ.";
        setMessage(ownerPortalMsg);
        setShowGoToHqButton(true);
        toast.error(ownerPortalMsg);
        return;
      }

      // 2. PEMISAHAN PORTAL KETAT: Tolak akun terminal POS / kasir cabang di halaman /login/hq atau /auth
      if (effectiveLoginType === "hq" && isStrictPOSOnlyRole(role)) {
        await performCleanPortalSignOut();
        const posPortalMsg =
          "Akun ini hanya memiliki akses POS. Silakan masuk melalui halaman Login POS.";
        toast.error(posPortalMsg);
        setLoginVerificationInProgress(false);
        await navigate({ to: "/login/pos", replace: true });
        return;
      }

      const resolved = resolveAccessLevel(role, effectiveLoginType);
      if (!resolved.allowed) {
        await performCleanPortalSignOut();
        throw new Error(resolved.errorMessage ?? "Akses tidak sesuai");
      }

      if (typeof window !== "undefined" && role) {
        try {
          localStorage.setItem("kebabschoicepos_user_role", role);
        } catch {}
      }
      persistVerifiedCashierSession(currentUser);

      let targetRoute = resolved.targetRoute;
      if (effectiveLoginType === "hq" && role === "manager") {
        const perms = await getManagerPermissions().catch(() => undefined);
        targetRoute = getDefaultManagerHQRoute(perms);
      }

      setLoginVerificationInProgress(false);

      try {
        const { recordLoginActivity } = await import("@/services/login-activity.service");
        const { resolveCurrentBusinessIds } = await import("@/services/outlet.service");
        const bizScope = await resolveCurrentBusinessIds().catch(() => ({
          primaryId: "",
          allIds: [] as string[],
        }));
        const businessId =
          bizScope.primaryId ||
          localStorage.getItem("kebabschoicepos_active_business_id") ||
          "";
        if (businessId) {
          await recordLoginActivity({
            businessId,
            userId,
            email: trimmedEmail,
            roleLabel: role,
            locationLabel:
              effectiveLoginType === "pos"
                ? localStorage.getItem("kebabschoicepos_active_outlet_name") || "POS Cabang"
                : "HQ Pusat",
            eventType: "login",
          });
        }
      } catch {
        /* non-blocking */
      }

      await navigate({ to: targetRoute as any, replace: true });
    } catch (error) {
      const msg = formatLoginErrorMessage(error);
      setMessage(msg);
      if (loginType === "pos" && hasRecoverableCashierSession()) {
        setShowOfflineReentry(true);
        setOfflineBanner(
          "Koneksi ke server gagal. Anda masih bisa masuk kembali dengan sesi kasir yang tersimpan di perangkat ini.",
        );
      }
      toast.error(msg);
    } finally {
      setLoginVerificationInProgress(false);
      setLoading(false);
    }
  }

  async function resendVerificationEmail() {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      toast.error("Masukkan email terlebih dahulu");
      return;
    }

    const { error } = await supabase.auth.resend({
      type: "signup",
      email: trimmedEmail,
    });

    if (error) toast.error(error.message);
    else toast.success("Email verifikasi dikirim ulang");
  }

  if (isCheckingSession) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-4 text-center">
          <img
            src="/logo-brand.png?v=2"
            alt="Kebab's Choice"
            className="h-16 w-16 rounded-2xl object-contain border border-border/60 bg-white p-1.5 shadow-md animate-pulse"
          />
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>Memeriksa sesi login...</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <form
        onSubmit={handleEmailSubmit}
        className="w-full max-w-md space-y-4 rounded-xl border bg-background p-6"
      >
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => navigate({ to: "/" })}
            className="mb-3 gap-2"
          >
            <ArrowLeft className="h-4 w-4" /> Kembali
          </Button>
          <div className="flex items-center gap-3.5">
            <img
              src="/logo-brand.png?v=2"
              alt="Kebab's Choice"
              className="h-14 w-14 shrink-0 rounded-2xl object-contain border border-border/60 bg-white p-1 shadow-xs"
            />
            <div>
              <h1 className="text-2xl font-bold">
                {loginType === "pos" ? "Masuk POS" : "Masuk HQ"}
              </h1>
              <p className="text-sm text-muted-foreground">
                {loginType === "pos"
                  ? "Khusus akun terminal kasir / cabang operasional."
                  : "Khusus akun Owner & Manager kantor pusat."}
              </p>
            </div>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor={emailFieldId}>Email</Label>
          <Input
            id={emailFieldId}
            name="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            autoComplete="email"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={passwordFieldId}>Password</Label>
          <div className="relative">
            <Input
              id={passwordFieldId}
              name="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              className="pr-10"
            />
            <button
              type="button"
              aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
              onClick={() => setShowPassword((value) => !value)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {offlineBanner && loginType === "pos" ? (
          <p className="text-sm font-medium text-muted-foreground rounded-md border border-border bg-muted/50 px-3 py-2">
            {offlineBanner}
          </p>
        ) : null}
        {message ? <p className="text-sm font-medium text-destructive">{message}</p> : null}
        {showOfflineReentry && loginType === "pos" ? (
          <Button
            type="button"
            variant="secondary"
            className="w-full gap-2 font-semibold"
            onClick={() => void handleOfflineReentry()}
          >
            <WifiOff className="h-4 w-4" />
            Masuk Kembali (Mode Offline)
          </Button>
        ) : null}
        {showGoToHqButton ? (
          <Button
            type="button"
            variant="outline"
            className="w-full gap-2 font-bold border-primary/50 text-primary hover:bg-primary/10"
            onClick={() => navigate({ to: "/login/hq" })}
          >
            <Shield className="h-4 w-4" />
            Ke Login HQ
          </Button>
        ) : null}
        {message.includes("Email belum diverifikasi") ? (
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={resendVerificationEmail}
          >
            Resend Verification Email
          </Button>
        ) : null}
        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Masuk
        </Button>

        <div className="pt-3 border-t border-border/60 text-center">
          {loginType === "pos" ? (
            <Link
              to="/login/hq"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Masuk sebagai Owner HQ</span>
            </Link>
          ) : (
            <Link
              to="/login/pos"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Masuk sebagai Kasir POS</span>
            </Link>
          )}
        </div>
      </form>
    </div>
  );
}
