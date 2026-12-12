import { useEffect, useState } from "react";
import { fetchMaintenanceTicketPhoto } from "@/services/outlet-maintenance.service";

/**
 * Muat foto bukti tiket HANYA saat tiket dibuka.
 *
 * Rilis 2.0.48: `photo_data_url` adalah data URL base64 (± 80-200 KB) dan tidak
 * lagi ikut pada query daftar. Foto dimuat sekali di sini, lalu disimpan di
 * cache in-memory 10 menit sehingga membuka-menutup tiket tidak menarik ulang.
 */
export function useMaintenanceTicketPhoto(
  ticketId: string | null | undefined,
): { photo: string | null; loading: boolean } {
  const [photo, setPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!ticketId) {
      setPhoto(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetchMaintenanceTicketPhoto(ticketId)
      .then((next) => {
        if (!cancelled) setPhoto(next);
      })
      .catch(() => {
        if (!cancelled) setPhoto(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ticketId]);

  return { photo, loading };
}
