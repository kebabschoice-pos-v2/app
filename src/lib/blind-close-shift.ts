/**
 * Blind close shift: kasir tidak melihat target kas sistem / selisih sebelum konfirmasi tutup shift.
 * Perhitungan expected_cash & cash_difference tetap disimpan ke database setelah submit.
 */

export function shouldShowExpectedCashInCloseModal(enableBlindClose: boolean): boolean {
  return !enableBlindClose;
}

export function shouldShowCashDifferenceInCloseModal(enableBlindClose: boolean): boolean {
  return !enableBlindClose;
}

/** Legacy "reveal count" hanya relevan bila blind close nonaktif. */
export function shouldAllowCashCountReveal(enableBlindClose: boolean): boolean {
  return !enableBlindClose;
}
