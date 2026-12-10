/**
 * Parser catatan rilis (`releaseNotes`) untuk banner & modal update APK.
 *
 * Sumber `releaseNotes` bisa berupa:
 * - array JSON yang ditulis langsung di `apk-version.json` oleh workflow APK
 *   (`"releaseNotes": ["Fix A", "Fix B"]`),
 * - string berbutir (`"- Fix A\n- Fix B"`, `"• Fix A"`, `"1. Fix A"`),
 * - body rilis GitHub (markdown berisi bullet `-`, `*`, heading, dan baris kosong).
 *
 * Semua varian dirapikan menjadi array poin ringkas tanpa simbol bullet, sehingga
 * UI tinggal me-render sebagai daftar "Yang baru di versi ini:".
 */

const MAX_RELEASE_NOTE_POINTS = 8;
const MAX_RELEASE_NOTE_LENGTH = 180;

/** Buang bullet/penomoran di awal baris (`-`, `*`, `•`, `1.`, `1)`). */
function stripBulletPrefix(line: string): string {
  return line
    .replace(/^\s*(?:[-*•·–—+]|\d+[.)])\s+/, "")
    .replace(/\s+$/, "")
    .trim();
}

/** Markdown tebal/miring/kode dibuat polos agar enak dibaca di banner sempit. */
function stripInlineMarkdown(text: string): string {
  return text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|\s)_([^_]+)_/g, "$1$2")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateNote(text: string): string {
  if (text.length <= MAX_RELEASE_NOTE_LENGTH) return text;
  return `${text.slice(0, MAX_RELEASE_NOTE_LENGTH - 1).trimEnd()}…`;
}

function isHeadingLine(line: string): boolean {
  return /^\s*#{1,6}\s+/.test(line);
}

function isTerminalHeading(line: string): boolean {
  return /^\s*#{1,6}\s+(?:full changelog|changelog|what'?s changed|contributors?)\b/i.test(line);
}

function normalizePoints(raw: unknown): string[] {
  const values = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? String(raw).split(/\r?\n/)
      : [];

  const points: string[] = [];
  for (const value of values) {
    const text = stripInlineMarkdown(stripBulletPrefix(String(value ?? "")));
    if (!text) continue;
    // Baris heading (# / ##) atau separator (---) bukan poin perubahan.
    if (isHeadingLine(text) || /^-{3,}$/.test(text)) continue;
    if (points.includes(text)) continue;
    points.push(truncateNote(text));
    if (points.length >= MAX_RELEASE_NOTE_POINTS) break;
  }
  return points;
}

/**
 * Ubah `releaseNotes` (array JSON, string berbutir, atau body markdown GitHub)
 * menjadi daftar poin siap tampil. Mengembalikan array kosong bila tidak ada isi.
 */
export function parseReleaseNotes(raw: unknown): string[] {
  if (raw == null) return [];

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    // Body rilis GitHub: hentikan sebelum bagian "Full Changelog" agar tidak berisik.
    const kept: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (isTerminalHeading(line)) break;
      kept.push(line);
    }
    // Baris biasa tanpa bullet tetap dipakai bila sumbernya bukan markdown berbutir.
    return normalizePoints(kept);
  }

  if (Array.isArray(raw)) return normalizePoints(raw);

  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const nested = obj.releaseNotes ?? obj.release_notes ?? obj.changelog ?? obj.notes;
    if (nested != null) return parseReleaseNotes(nested);
    if (Array.isArray(obj.items)) return normalizePoints(obj.items);
    return [];
  }

  return [];
}

/**
 * Ambil catatan rilis dari payload mentah (`apk-version.json`, respons `/api/apk-version`,
 * atau body rilis GitHub) dengan kunci yang diterima di seluruh pipeline.
 */
export function extractReleaseNotesFromPayload(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return parseReleaseNotes(raw);
  const payload = raw as Record<string, unknown>;
  return parseReleaseNotes(
    payload.releaseNotes ??
      payload.release_notes ??
      payload.changelog ??
      payload.notes ??
      payload.body,
  );
}
