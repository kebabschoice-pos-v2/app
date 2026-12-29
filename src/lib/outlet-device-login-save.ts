export const OUTLET_DEVICE_LOGIN_SAVE_TIMEOUT_MS = 15_000;
export const OUTLET_DEVICE_LOGIN_NOTIFY_TIMEOUT_MS = 8_000;

export type OutletLoginValidationResult =
  | { ok: true }
  | { ok: false; message: string };

export function validateOutletDeviceLoginInput(input: {
  email: string;
  password: string;
  confirmPassword: string;
  isOwnerConfirmed: boolean;
  ownerEmail?: string | null;
}): OutletLoginValidationResult {
  const email = String(input.email || "").trim();
  if (!email || !email.includes("@")) {
    return { ok: false, message: "Alamat Gmail akun outlet tidak valid" };
  }
  const password = String(input.password || "");
  if (password.length < 6) {
    return { ok: false, message: "Password login outlet minimal 6 karakter" };
  }
  if (password !== String(input.confirmPassword || "")) {
    return { ok: false, message: "Password dan Konfirmasi Password tidak cocok" };
  }
  if (!input.isOwnerConfirmed) {
    const ownerLabel = String(input.ownerEmail || "").trim() || "Owner";
    return {
      ok: false,
      message: `Wajib mencentang konfirmasi persetujuan keamanan ke Gmail Owner (${ownerLabel})`,
    };
  }
  return { ok: true };
}

export function buildOutletDeviceCreateStaffBody(input: {
  outletId: string;
  outletName: string;
  email: string;
  password: string;
}): Record<string, unknown> {
  const outletName = String(input.outletName || "Outlet").trim();
  return {
    name: `POS Outlet - ${outletName}`,
    email: String(input.email || "").trim().toLowerCase(),
    password: String(input.password || ""),
    role: "cashier",
    outlet_id: input.outletId,
    is_outlet_account: true,
    owner_gmail_confirmed: true,
  };
}

export function normalizeCreateStaffApiError(
  httpStatus: number,
  apiError?: string | null,
): string {
  const raw = String(apiError || "").trim();
  const lower = raw.toLowerCase();
  if (httpStatus === 401) {
    return "Sesi login Owner tidak valid atau sudah kedaluwarsa. Silakan login ulang lalu coba lagi.";
  }
  if (httpStatus === 403) {
    return raw || "Anda tidak memiliki izin untuk membuat akun outlet ini.";
  }
  if (httpStatus >= 500) {
    if (lower.includes("supabase") && lower.includes("missing")) {
      return "Server belum dikonfigurasi untuk membuat akun (SUPABASE_SERVICE_ROLE_KEY). Hubungi admin sistem.";
    }
    return raw || "Server sementara tidak dapat membuat akun. Coba lagi beberapa saat.";
  }
  if (
    lower.includes("already registered") ||
    lower.includes("already been registered") ||
    lower.includes("sudah digunakan")
  ) {
    return "Email sudah terdaftar. Gunakan email Gmail outlet yang berbeda.";
  }
  if (lower.includes("password") && lower.includes("6")) {
    return "Password minimal 6 karakter.";
  }
  return raw || "Gagal membuat akun login perangkat outlet.";
}

export function mapOutletLoginSaveThrowable(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message || "";
    if (msg.toLowerCase().includes("abort") || msg.includes("timeout")) {
      return msg.includes("timeout")
        ? msg
        : "Permintaan membuat akun outlet timeout setelah 15 detik. Periksa koneksi internet atau coba lagi.";
    }
    if (msg.includes("JSON") || msg.includes("respons server")) {
      return msg;
    }
    return msg;
  }
  return "Gagal menyimpan akun login outlet";
}

export function mergeOutletLoginSettingsAfterProvision(input: {
  currentSettings: Record<string, unknown> | null | undefined;
  email: string;
  userId?: string | null;
  activationToken: string;
  activationLink: string;
  nowIso?: string;
}): Record<string, unknown> {
  const curr =
    input.currentSettings && typeof input.currentSettings === "object" && !Array.isArray(input.currentSettings)
      ? { ...input.currentSettings }
      : {};
  const prior =
    curr.outlet_login_account && typeof curr.outlet_login_account === "object"
      ? (curr.outlet_login_account as Record<string, unknown>)
      : {};
  const email = String(input.email || "").trim().toLowerCase();
  const now = input.nowIso || new Date().toISOString();

  return {
    ...curr,
    outlet_login_email: email,
    outlet_login_created_at: now,
    outlet_login_account: {
      ...prior,
      email,
      ...(input.userId ? { user_id: input.userId } : {}),
      status: "active",
      owner_confirmed_at: now,
      token: input.activationToken,
      activation_link: input.activationLink,
      created_at: prior.created_at || now,
      updated_at: now,
    },
  };
}

export function createAbortableTimeout(ms: number): {
  signal: AbortSignal;
  cancel: () => void;
} {
  const controller = new AbortController();
  const timeoutMs = Math.max(1000, ms);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cancel: () => clearTimeout(timer),
  };
}