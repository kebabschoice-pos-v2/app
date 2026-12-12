export const POS_SOUND_EVENTS = [
  "tap_item",
  "payment_success",
  "qris_auto_paid",
  "attendance_success",
  "kds_new_order",
  "wa_new_order",
  "hq_update",
  "error_alert",
] as const;

export type PosSoundEvent = (typeof POS_SOUND_EVENTS)[number];

export const POS_SOUND_EVENT_LABELS: Record<PosSoundEvent, string> = {
  tap_item: "Tap menu",
  payment_success: "Pembayaran berhasil",
  qris_auto_paid: "QRIS Auto-Lunas",
  attendance_success: "Absensi berhasil",
  kds_new_order: "Tiket dapur baru",
  wa_new_order: "Pesanan WA baru",
  hq_update: "Update penting HQ",
  error_alert: "Peringatan error",
};

/**
 * Event notifikasi memakai profil WAV baru (2.0.56); event aksi kasir tetap
 * memakai oscillator pendek karena harus terdengar instan saat ditekan.
 */
export const POS_SOUND_EVENT_PROFILE: Partial<Record<PosSoundEvent, NotificationSoundProfile>> = {
  wa_new_order: "order",
  kds_new_order: "order",
  hq_update: "general",
  payment_success: "general",
  qris_auto_paid: "general",
};

export interface PosSoundSettings {
  enabled: boolean;
  volume: number;
  events: Record<PosSoundEvent, boolean>;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoredCustomSound {
  event: PosSoundEvent;
  blob: Blob;
  mimeType: string;
  filename: string;
}

interface CustomSoundRecord {
  blob: Blob;
  mimeType: string;
  filename: string;
}

export const POS_SOUND_SETTINGS_KEY = "kebabschoicepos_sound_engine_settings";
export const POS_SOUND_MAX_UPLOAD_BYTES = 500 * 1024;

export const DEFAULT_POS_SOUND_SETTINGS: PosSoundSettings = {
  enabled: true,
  volume: 0.9,
  events: {
    tap_item: true,
    payment_success: true,
    qris_auto_paid: true,
    attendance_success: true,
    kds_new_order: true,
    wa_new_order: true,
    hq_update: true,
    error_alert: true,
  },
};

const SOUND_DB_NAME = "kebabschoice-pos-audio";
const SOUND_DB_VERSION = 1;
const SOUND_STORE_NAME = "custom-sounds";
const AUDIO_MIME_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/ogg",
  "application/ogg",
]);

let audioContext: AudioContext | null = null;
let soundDatabasePromise: Promise<IDBDatabase | null> | null = null;
let audioUnlocked = false;
let pendingUnlockWaiters: Array<() => void> = [];
const customAudioCache = new Map<PosSoundEvent, { audio: HTMLAudioElement; objectUrl: string }>();

function encodeBase64(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let encoded = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    encoded += alphabet[first >> 2];
    encoded += alphabet[((first & 3) << 4) | ((second ?? 0) >> 4)];
    encoded += second === undefined ? "=" : alphabet[((second & 15) << 2) | ((third ?? 0) >> 6)];
    encoded += third === undefined ? "=" : alphabet[third & 63];
  }
  return encoded;
}

/* -------------------------------------------------------------------------
 * Sintesis notifikasi (rilis 2.0.56)
 *
 * Suara lama adalah beep dua nada dengan gelombang sinus/triangle bersudut
 * tajam — terdengar kaku seperti timer oven. Sekarang seluruh preset
 * notifikasi disintesis menjadi PCM WAV 16-bit mono secara offline:
 *
 *  - soft attack ~12 ms (smoothstep) supaya tidak ada "pop"/klik di awal,
 *  - natural exponential decay per parsial (parsial tinggi meredup lebih
 *    cepat, seperti glass bell / marimba sungguhan),
 *  - campuran fundamental + overtone harmonik lembut (1x, 2x, 3x, 4.16x),
 *  - volume puncak terukur (~0.6) agar tidak memekakkan telinga di tablet,
 *  - ekor nada dipotong dengan fade 8 ms agar berakhir tepat di nol.
 *
 * Zero file eksternal: semuanya string data-URI yang dibuat di memori,
 * kompatibel dengan WebView Android maupun browser desktop.
 * ---------------------------------------------------------------------- */

export const NOTIFICATION_SOUND_PROFILES = ["order", "general"] as const;

export type NotificationSoundProfile = (typeof NOTIFICATION_SOUND_PROFILES)[number];

/** Resolusi sampel: cukup untuk parsial bell tanpa membengkakkan bundle. */
export const NOTIFICATION_SOUND_SAMPLE_RATE = 32_000;

/** Puncak amplitudo ternormalisasi — terukur, tidak memekakkan telinga. */
const NOTIFICATION_SOUND_PEAK = 0.62;

/** Panjang attack (detik) — di bawah 10 ms masih terdengar seperti klik. */
const NOTIFICATION_SOUND_ATTACK_SECONDS = 0.012;

/** Fade penutup agar nada terakhir tidak terpotong kasar. */
const NOTIFICATION_SOUND_RELEASE_SECONDS = 0.008;

interface BellPartial {
  /** Rasio terhadap frekuensi dasar. */
  ratio: number;
  /** Amplitudo relatif. */
  amplitude: number;
  /** Pengali kecepatan decay — parsial tinggi meredup lebih cepat. */
  decayScale: number;
}

/** Overtone lembut khas glass bell: harmonik + satu parsial inharmonik tipis. */
const BELL_PARTIALS: readonly BellPartial[] = [
  { ratio: 1, amplitude: 1, decayScale: 1 },
  { ratio: 2.001, amplitude: 0.3, decayScale: 1.6 },
  { ratio: 3.004, amplitude: 0.13, decayScale: 2.3 },
  { ratio: 4.16, amplitude: 0.055, decayScale: 3.1 },
];

export interface NotificationSoundRecipe {
  /** Frekuensi nada berurutan (Hz). */
  frequencies: readonly number[];
  /** Jeda antar-awal nada (detik). */
  spacing: number;
  /** Lama tiap nada berdering sebelum potong (detik). */
  ring: number;
  /** Konstanta decay eksponensial (detik) — makin besar makin lembut. */
  decay: number;
}

/**
 * Dua profil nada:
 *  - "order"  : arpeggio C5 → E5 → G5 (cerah, mudah dihafal kasir), ekor ~0.65 s.
 *  - "general": G5 → C6 glass chime yang kalem, total ~0.45 s.
 */
export const NOTIFICATION_SOUND_RECIPES: Record<NotificationSoundProfile, NotificationSoundRecipe> = {
  order: {
    frequencies: [523.25, 659.25, 783.99],
    spacing: 0.135,
    ring: 0.38,
    decay: 0.15,
  },
  general: {
    frequencies: [783.99, 1046.5],
    spacing: 0.12,
    ring: 0.33,
    decay: 0.13,
  },
};

function smoothstep(progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress));
  return clamped * clamped * (3 - 2 * clamped);
}

export function notificationSoundDurationSeconds(profile: NotificationSoundProfile): number {
  const recipe = NOTIFICATION_SOUND_RECIPES[profile];
  return (recipe.frequencies.length - 1) * recipe.spacing + recipe.ring;
}

/** Satu nada bell: fundamental + overtone, attack halus, decay eksponensial. */
function renderBellNote(
  buffer: Float64Array,
  startSample: number,
  frequency: number,
  ringSeconds: number,
  decaySeconds: number,
  sampleRate: number,
): void {
  const noteSamples = Math.min(
    Math.floor(ringSeconds * sampleRate),
    buffer.length - startSample,
  );
  const attackSamples = Math.max(1, Math.floor(NOTIFICATION_SOUND_ATTACK_SECONDS * sampleRate));
  const releaseSamples = Math.max(1, Math.floor(NOTIFICATION_SOUND_RELEASE_SECONDS * sampleRate));

  for (let index = 0; index < noteSamples; index += 1) {
    const time = index / sampleRate;
    // Attack smoothstep: turunan nol di kedua ujung -> bebas klik.
    const attack = index < attackSamples ? smoothstep(index / attackSamples) : 1;
    // Fade keluar pendek di ekor nada.
    const remaining = noteSamples - index;
    const release = remaining < releaseSamples ? remaining / releaseSamples : 1;

    let sample = 0;
    for (const partial of BELL_PARTIALS) {
      const partialFrequency = frequency * partial.ratio;
      if (partialFrequency >= sampleRate / 2) continue; // hindari aliasing
      const decay = Math.exp(-time / (decaySeconds / partial.decayScale));
      sample +=
        Math.sin(2 * Math.PI * partialFrequency * time) * partial.amplitude * decay;
    }
    buffer[startSample + index] = (buffer[startSample + index] ?? 0) + sample * attack * release;
  }
}

/**
 * Render PCM WAV 16-bit mono untuk satu profil. Murni (tanpa DOM) supaya bisa
 * diuji langsung di Node.
 */
export function renderNotificationSoundWav(
  profile: NotificationSoundProfile,
): Uint8Array {
  const recipe = NOTIFICATION_SOUND_RECIPES[profile];
  const sampleRate = NOTIFICATION_SOUND_SAMPLE_RATE;
  const durationSeconds = notificationSoundDurationSeconds(profile);
  const sampleCount = Math.max(1, Math.ceil(durationSeconds * sampleRate));
  const buffer = new Float64Array(sampleCount);

  recipe.frequencies.forEach((frequency, index) => {
    renderBellNote(
      buffer,
      Math.floor(index * recipe.spacing * sampleRate),
      frequency,
      recipe.ring,
      recipe.decay,
      sampleRate,
    );
  });

  // Normalisasi ke puncak terukur: kerasnya konsisten walau jumlah nada beda.
  let peak = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    peak = Math.max(peak, Math.abs(buffer[index] ?? 0));
  }
  const scale = peak > 0 ? NOTIFICATION_SOUND_PEAK / peak : 0;

  const wav = new Uint8Array(44 + sampleCount * 2);
  const view = new DataView(wav.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) wav[offset + index] = value.charCodeAt(index);
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + sampleCount * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, sampleCount * 2, true);

  for (let index = 0; index < sampleCount; index += 1) {
    const value = Math.max(-1, Math.min(1, (buffer[index] ?? 0) * scale));
    view.setInt16(44 + index * 2, Math.round(value * 32767), true);
  }
  return wav;
}

const notificationDataUriCache = new Map<NotificationSoundProfile, string>();

/** Data-URI WAV per profil; dibuat sekali lalu dipakai ulang (lazy). */
export function createNotificationSoundDataUri(profile: NotificationSoundProfile): string {
  const cached = notificationDataUriCache.get(profile);
  if (cached) return cached;
  const uri = `data:audio/wav;base64,${encodeBase64(renderNotificationSoundWav(profile))}`;
  notificationDataUriCache.set(profile, uri);
  return uri;
}

/**
 * Kompatibilitas: nama lama dipakai test & beberapa pemanggil.
 * Profil "general" adalah pengganti langsung chime dua nada lama.
 */
export function createNotificationChimeDataUri(): string {
  return createNotificationSoundDataUri("general");
}

const notificationAudioCache = new Map<NotificationSoundProfile, HTMLAudioElement>();

function getNotificationProfileAudio(profile: NotificationSoundProfile): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  let audio = notificationAudioCache.get(profile);
  if (!audio) {
    audio = new Audio(createNotificationSoundDataUri(profile));
    audio.preload = "auto";
    audio.setAttribute("playsinline", "true");
    notificationAudioCache.set(profile, audio);
  }
  return audio;
}

/** Tandai elemen audio profil ini sudah pernah diputar (diperlukan WebView). */
const primedProfiles = new Set<NotificationSoundProfile>();

function primeNotificationChime(): void {
  for (const profile of NOTIFICATION_SOUND_PROFILES) {
    if (primedProfiles.has(profile)) continue;
    const audio = getNotificationProfileAudio(profile);
    if (!audio) continue;
    const volume = audio.volume;
    audio.volume = 0;
    audio.currentTime = 0;
    try {
      void audio.play().then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.volume = volume;
        primedProfiles.add(profile);
      }).catch(() => {
        audio.volume = volume;
      });
    } catch {
      audio.volume = volume;
    }
  }
}

function getStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function clampSoundVolume(value: unknown): number {
  const volume = Number(value);
  if (!Number.isFinite(volume)) return 0;
  return Math.min(1, Math.max(0, volume));
}

export function normalizePosSoundSettings(value: unknown): PosSoundSettings {
  const parsed = value && typeof value === "object" ? (value as Partial<PosSoundSettings>) : {};
  const events: Partial<Record<PosSoundEvent, boolean>> =
    parsed.events && typeof parsed.events === "object"
      ? parsed.events as Partial<Record<PosSoundEvent, boolean>>
      : {};
  return {
    enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_POS_SOUND_SETTINGS.enabled,
    volume: parsed.volume === undefined ? DEFAULT_POS_SOUND_SETTINGS.volume : clampSoundVolume(parsed.volume),
    events: Object.fromEntries(
      POS_SOUND_EVENTS.map((event) => [
        event,
        typeof events[event] === "boolean" ? events[event] : DEFAULT_POS_SOUND_SETTINGS.events[event],
      ]),
    ) as Record<PosSoundEvent, boolean>,
  };
}

export function getPosSoundSettings(storage?: StorageLike): PosSoundSettings {
  const target = getStorage(storage);
  if (!target) return normalizePosSoundSettings(null);
  try {
    const raw = target.getItem(POS_SOUND_SETTINGS_KEY);
    if (raw) return normalizePosSoundSettings(JSON.parse(raw));
    const defaults = normalizePosSoundSettings(null);
    if (target.getItem("kebabschoicepos_sound_mode") === "off") defaults.enabled = false;
    return defaults;
  } catch {
    return normalizePosSoundSettings(null);
  }
}

export function savePosSoundSettings(settings: PosSoundSettings, storage?: StorageLike): PosSoundSettings {
  const normalized = normalizePosSoundSettings(settings);
  try {
    getStorage(storage)?.setItem(POS_SOUND_SETTINGS_KEY, JSON.stringify(normalized));
  } catch {
    // Audio preferences are optional and should never interrupt checkout.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("pos:sound-engine-changed", { detail: normalized }));
  }
  return normalized;
}

export function shouldPlayPosSound(settings: PosSoundSettings, event: PosSoundEvent): boolean {
  return settings.enabled && settings.events[event] !== false && clampSoundVolume(settings.volume) > 0;
}

export function resolvePosSoundSource(hasCustomAudio: boolean): "custom" | "preset" {
  return hasCustomAudio ? "custom" : "preset";
}

export function validateCustomAudioUpload(file: { type?: string; size: number }): {
  valid: boolean;
  reason?: "mime" | "size" | "empty";
} {
  if (!Number.isFinite(file.size) || file.size <= 0) return { valid: false, reason: "empty" };
  if (!AUDIO_MIME_TYPES.has(String(file.type || "").toLowerCase().trim())) {
    return { valid: false, reason: "mime" };
  }
  if (file.size > POS_SOUND_MAX_UPLOAD_BYTES) return { valid: false, reason: "size" };
  return { valid: true };
}

function openSoundDatabase(): Promise<IDBDatabase | null> {
  if (soundDatabasePromise) return soundDatabasePromise;
  if (typeof indexedDB === "undefined") return Promise.resolve(null);

  soundDatabasePromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(SOUND_DB_NAME, SOUND_DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(SOUND_STORE_NAME)) {
          request.result.createObjectStore(SOUND_STORE_NAME, { keyPath: "event" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return soundDatabasePromise;
}

function requestFromStore<T>(mode: IDBTransactionMode, createRequest: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openSoundDatabase().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        if (!database) {
          reject(new Error("Penyimpanan audio lokal tidak tersedia."));
          return;
        }
        try {
          const transaction = database.transaction(SOUND_STORE_NAME, mode);
          const request = createRequest(transaction.objectStore(SOUND_STORE_NAME));
          let result: T | undefined;
          request.onsuccess = () => {
            result = request.result;
          };
          request.onerror = () => reject(request.error || new Error("Gagal membaca audio lokal."));
          transaction.oncomplete = () => resolve(result as T);
          transaction.onerror = () => reject(transaction.error || new Error("Gagal menyimpan audio lokal."));
          transaction.onabort = () => reject(transaction.error || new Error("Penyimpanan audio dibatalkan."));
        } catch (error) {
          reject(error);
        }
      }),
  );
}

function disposeCustomAudio(event: PosSoundEvent): void {
  const cached = customAudioCache.get(event);
  if (cached) URL.revokeObjectURL(cached.objectUrl);
  customAudioCache.delete(event);
}

function cacheCustomAudio(event: PosSoundEvent, record: CustomSoundRecord): void {
  disposeCustomAudio(event);
  const objectUrl = URL.createObjectURL(record.blob);
  const audio = new Audio(objectUrl);
  audio.preload = "auto";
  customAudioCache.set(event, { audio, objectUrl });
}

export async function saveCustomPosSound(event: PosSoundEvent, file: File): Promise<void> {
  const validation = validateCustomAudioUpload(file);
  if (!validation.valid) {
    const message = validation.reason === "size"
      ? "Ukuran audio maksimal 500 KB per event."
      : validation.reason === "mime"
        ? "Gunakan file audio MP3, WAV, atau OGG."
        : "File audio kosong atau tidak valid.";
    throw new Error(message);
  }
  const record: CustomSoundRecord = {
    blob: file,
    mimeType: file.type,
    filename: file.name,
  };
  const stored: StoredCustomSound = { event, ...record };
  await requestFromStore("readwrite", (store) => store.put(stored));
  cacheCustomAudio(event, record);
}

export async function getCustomPosSound(event: PosSoundEvent): Promise<CustomSoundRecord | null> {
  try {
    const stored = await requestFromStore<StoredCustomSound | undefined>("readonly", (store) => store.get(event));
    return stored ? { blob: stored.blob, mimeType: stored.mimeType, filename: stored.filename } : null;
  } catch {
    return null;
  }
}

export async function hasCustomPosSound(event: PosSoundEvent): Promise<boolean> {
  return Boolean(await getCustomPosSound(event));
}

export async function preloadCustomPosSounds(): Promise<void> {
  try {
    const stored = await requestFromStore<StoredCustomSound[]>("readonly", (store) => store.getAll());
    for (const sound of stored || []) {
      if (POS_SOUND_EVENTS.includes(sound.event)) {
        cacheCustomAudio(sound.event, {
          blob: sound.blob,
          mimeType: sound.mimeType,
          filename: sound.filename,
        });
      }
    }
  } catch {
    // Built-in sounds remain available if IndexedDB is unavailable.
  }
}

export async function resetCustomPosSound(event: PosSoundEvent): Promise<void> {
  disposeCustomAudio(event);
  await requestFromStore("readwrite", (store) => store.delete(event));
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    const Context = window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return null;
    if (!audioContext || audioContext.state === "closed") audioContext = new Context();
    if (audioContext.state === "suspended") void audioContext.resume().catch(() => {});
    return audioContext;
  } catch {
    return null;
  }
}

/**
 * Membuka kunci audio. Chrome/WebView Android hanya mengizinkan suara setelah
 * interaksi pengguna, dan suara yang dipicu lewat timer/jaringan (notifikasi
 * WA/HQ, auto-lunas QRIS) TIDAK ikut di-unlock oleh gestur itu sendiri.
 * Jadi gestur apa pun (pointerdown/touchstart/click/keydown) memanggil fungsi
 * ini, lalu semua suara yang sempat tertahan diputar setelah context running.
 */
function unlockAudioFromGesture(): void {
  primeNotificationChime();
  const context = getAudioContext();
  if (!context) return;
  const markUnlocked = () => {
    if (audioUnlocked) return;
    audioUnlocked = true;
    const waiters = pendingUnlockWaiters;
    pendingUnlockWaiters = [];
    waiters.forEach((fn) => {
      try {
        fn();
      } catch {
        // Satu suara yang gagal tidak boleh menghentikan suara lainnya.
      }
    });
  };
  if (context.state === "running") {
    markUnlocked();
    return;
  }
  // Resume() wajib dipanggil di dalam handler gestur agar diizinkan browser.
  void context
    .resume()
    .then(() => {
      if (context.state === "running") markUnlocked();
    })
    .catch(() => {});
}

/** Bunyi dicoba sekali saat belum ada gestur: simpan antrean, putar setelah unlock. */
function queueUntilUnlocked(replay: () => void): void {
  pendingUnlockWaiters.push(replay);
  unlockAudioFromGesture();
}

export function isPosSoundUnlocked(): boolean {
  return audioUnlocked;
}

if (typeof window !== "undefined") {
  // JANGAN `{ once: true }`: kalau gestur pertama terjadi saat context masih
  // suspended (mis. tap pertama setelah reload di tablet), listener sekali-pakai
  // itu hangus dan suara tetap bisu selamanya untuk sesi tersebut.
  const unlock = () => unlockAudioFromGesture();
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("touchstart", unlock, { passive: true });
  window.addEventListener("mousedown", unlock, { passive: true });
  window.addEventListener("click", unlock);
  window.addEventListener("keydown", unlock);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") unlockAudioFromGesture();
  });
}

function synthesizePreset(event: PosSoundEvent, volume: number): void {
  const context = getAudioContext();
  if (!context) return;
  if (context.state === "suspended") {
    // Context belum dibuka gestur: putar sekarang bila akhirnya bisa, dan
    // ulangi lewat antrean unlock agar notifikasi yang terlewat tidak hilang.
    void context
      .resume()
      .then(() => {
        if (context.state === "running") schedulePreset(context, event, volume);
      })
      .catch(() => {});
    queueUntilUnlocked(() => synthesizePreset(event, volume));
    return;
  }
  audioUnlocked = true;
  schedulePreset(context, event, volume);
}

function schedulePreset(context: AudioContext, event: PosSoundEvent, volume: number): void {
  const notes: Record<PosSoundEvent, { frequencies: number[]; spacing: number; duration: number; gain: number }> = {
    tap_item: { frequencies: [620], spacing: 0, duration: 0.045, gain: 0.035 },
    payment_success: { frequencies: [659.25, 880, 1174.66], spacing: 0.075, duration: 0.22, gain: 0.075 },
    qris_auto_paid: { frequencies: [523.25, 783.99, 1046.5], spacing: 0.09, duration: 0.27, gain: 0.095 },
    attendance_success: { frequencies: [587.33, 783.99], spacing: 0.09, duration: 0.19, gain: 0.06 },
    kds_new_order: { frequencies: [880, 659.25], spacing: 0.14, duration: 0.26, gain: 0.085 },
    wa_new_order: { frequencies: [784, 988, 1174.66], spacing: 0.11, duration: 0.24, gain: 0.085 },
    hq_update: { frequencies: [659.25, 783.99], spacing: 0.12, duration: 0.2, gain: 0.07 },
    error_alert: { frequencies: [392, 329.63], spacing: 0.075, duration: 0.15, gain: 0.045 },
  };
  const preset = notes[event];
  const start = context.currentTime;

  try {
    preset.frequencies.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const noteStart = start + index * preset.spacing;
      const noteEnd = noteStart + preset.duration;
      oscillator.type = event === "tap_item" ? "sine" : "triangle";
      oscillator.frequency.setValueAtTime(frequency, noteStart);
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, preset.gain * volume), noteStart + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(noteStart);
      oscillator.stop(noteEnd + 0.01);
    });
  } catch {
    // Audio playback must never block POS actions.
  }
}

/**
 * Putar preset WAV profil bell. Tidak pernah melempar dan tidak pernah
 * memblokir aksi kasir.
 */
function playProfileSound(profile: NotificationSoundProfile, volume: number): void {
  const audio = getNotificationProfileAudio(profile);
  if (!audio) {
    synthesizePreset(
      profile === "order" ? "wa_new_order" : "hq_update",
      volume,
    );
    return;
  }
  audio.volume = clampSoundVolume(volume);
  try {
    audio.currentTime = 0;
    void audio.play().catch(() => {
      const fallback: PosSoundEvent = profile === "order" ? "wa_new_order" : "hq_update";
      synthesizePreset(fallback, volume);
      if (!audioUnlocked) queueUntilUnlocked(() => synthesizePreset(fallback, volume));
    });
  } catch {
    synthesizePreset(profile === "order" ? "wa_new_order" : "hq_update", volume);
  }
}

/**
 * Profil suara untuk satu event notifikasi. Dipakai UI notifikasi supaya toast,
 * label, dan nada yang berbunyi selalu berasal dari kategori yang sama.
 */
export function playNotificationProfile(profile: NotificationSoundProfile): boolean {
  const settings = getPosSoundSettings();
  if (!settings.enabled) return false;
  if (clampSoundVolume(settings.volume) <= 0) return false;
  const event: PosSoundEvent = profile === "order" ? "wa_new_order" : "hq_update";
  if (settings.events[event] === false) return false;
  playProfileSound(profile, settings.volume);
  return true;
}

/** Tombol "Tes Suara" pada popover/pengaturan notifikasi. */
export function testNotificationSound(profile: NotificationSoundProfile): boolean {
  return playNotificationProfile(profile);
}

export function playSound(event: PosSoundEvent): void {
  const settings = getPosSoundSettings();
  if (!shouldPlayPosSound(settings, event)) return;

  const cached = customAudioCache.get(event);
  if (cached) {
    const audio = cached.audio;
    audio.volume = clampSoundVolume(settings.volume);
    try {
      audio.currentTime = 0;
      void audio.play().catch(() => {
        // Audio custom diblokir autoplay: pakai preset yang aman, dan ulangi
        // begitu ada gestur pengguna.
        synthesizePreset(event, settings.volume);
        if (!audioUnlocked) queueUntilUnlocked(() => synthesizePreset(event, settings.volume));
      });
    } catch {
      synthesizePreset(event, settings.volume);
    }
    return;
  }

  const profile = POS_SOUND_EVENT_PROFILE[event];
  if (profile) {
    playProfileSound(profile, settings.volume);
    return;
  }
  synthesizePreset(event, settings.volume);
}