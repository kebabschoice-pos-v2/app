export type ShiftCashierSourceRow = {
  cashier_name?: string | null;
  cashier_id?: string | null;
  user_id?: string | null;
  staff_id?: string | null;
  staff_name?: string | null;
  opened_by_name?: string | null;
  notes?: string | null;
};

export type StaffNameLookup = {
  id?: string | null;
  user_id?: string | null;
  name?: string | null;
};

function cleanName(value: unknown): string {
  const s = String(value ?? "").trim();
  if (!s || s.toLowerCase() === "kasir" || s.toLowerCase() === "iky") return "";
  return s;
}

function nameFromNotesKru(notes?: string | null): string {
  if (!notes || !notes.startsWith("Kru:")) return "";
  const rest = notes.replace(/^Kru:\s*/i, "").trim();
  const first = rest.split(/[,;]/)[0]?.trim();
  return cleanName(first);
}

/**
 * Nama kasir riwayat shift — selaras badge "Shift Aktif: …" di halaman yang sama.
 */
export function resolveShiftCashierDisplayName(
  row: ShiftCashierSourceRow,
  staffList: StaffNameLookup[],
  fallbackProfileName?: string | null,
): string {
  const direct =
    cleanName(row.cashier_name) ||
    cleanName(row.staff_name) ||
    cleanName(row.opened_by_name) ||
    nameFromNotesKru(row.notes);

  if (direct) return direct;

  const ids = [row.cashier_id, row.user_id, row.staff_id].filter(Boolean) as string[];
  for (const id of ids) {
    const match = staffList.find(
      (s) => s.id === id || s.user_id === id,
    );
    const nm = cleanName(match?.name);
    if (nm) return nm;
  }

  const profile = cleanName(fallbackProfileName);
  if (profile) return profile;

  return "Kasir";
}