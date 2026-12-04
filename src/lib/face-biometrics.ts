/**
 * Biometrik Wajah 128D — verifikasi ketat tanpa PIN.
 *
 * Catatan kalibrasi (diukur dari produksi, 5 karyawan cabang):
 *   - Jarak antar-karyawan BERBEDA terdekat = 0.4210 (Nur <-> Mika)
 *   - Jarak antar-karyawan BERBEDA terjauh   = 0.6802 (Arfy <-> Nilam)
 * Threshold ketat 0.42 karena itu memisahkan semua pasangan karyawan yang
 * terdaftar saat ini, dengan margin sangat tipis (~0.001) terhadap pasangan
 * paling mirip. Karena margin itu tipis, verifikasi SELALU diikuti cross-check
 * antar karyawan (lihat `crossCheckFaceIdentity`) dan absensi ditolak bila
 * wajah di kamera ternyata lebih dekat ke karyawan lain.
 *
 * Vektor descriptor face-api TIDAK unit-normalized (norm L2 ~1.38-1.44 pada
 * data produksi). Karena threshold 0.42 dinyatakan dalam ruang vektor mentah
 * tersebut, centroid enrollment dihitung sebagai rata-rata element-wise TANPA
 * re-normalisasi L2 — re-normalisasi akan memperkecil semua jarak (jarak
 * antar-karyawan ternormalisasi turun sampai 0.2945) dan membuat 0.42 terlalu
 * longgar sehingga wajah orang lain justru lolos.
 */

/** Batas jarak Euclidean maksimum agar wajah dinyatakan cocok. Ketat: 0.42. */
export const FACE_MATCH_THRESHOLD = 0.42;
export const FACE_DESCRIPTOR_LENGTH = 128;
/** Jumlah sample frame yang wajib diambil saat pendaftaran (multi-sample enrollment). */
export const FACE_ENROLL_SAMPLE_COUNT = 3;
/** Skor deteksi minimum per frame saat pendaftaran. */
export const FACE_ENROLL_MIN_DETECTION_SCORE = 0.75;
/** Skor deteksi minimum saat verifikasi absensi (sedikit lebih longgar dari enrollment). */
export const FACE_VERIFY_MIN_DETECTION_SCORE = 0.5;
/**
 * Batas rata-rata luminance (0–255) untuk MENGAKTIFKAN Smart Ring-Light.
 * Dinaikkan ke 115 (dari 85) karena kamera depan tablet otomatis menaikkan ISO
 * di ruangan redup — frame yang tampak "cukup terang" di statistik ternyata
 * masih gelap untuk deteksi wajah.
 */
export const FACE_LUMA_DARK_THRESHOLD = 115;
/**
 * Batas luminance untuk MEMATIKAN Smart Ring-Light (hysteresis, > 115).
 * Dipisah agar lampu tidak berkedip-kedip saat nilai luma berayun di sekitar
 * satu ambang.
 */
export const FACE_LUMA_BRIGHT_THRESHOLD = 135;
/** Ukuran input TinyFaceDetector untuk verifikasi cepat (< 1 detik). */
export const FACE_FAST_DETECT_INPUT_SIZE = 224;
/** Lebar maksimum canvas deteksi (rasio aspek dipertahankan). */
export const FACE_DETECT_MAX_WIDTH = 320;
/** Resolusi sampling luminance ringan. */
export const FACE_LUMA_SAMPLE_WIDTH = 64;
export const FACE_LUMA_SAMPLE_HEIGHT = 48;
/** Jarak acuan untuk mengubah jarak Euclidean menjadi persentase kecocokan yang terbaca manusia. */
export const FACE_DISTANCE_SCALE = 1.0;
export const STORAGE_FACE_DESCRIPTORS_KEY = "kebabschoicepos_face_descriptors_v1";

type FaceApiModule = typeof import("@vladmandic/face-api");

let faceApiPromise: Promise<FaceApiModule> | null = null;
let modelsLoadedPromise: Promise<boolean> | null = null;
let faceWarmUpPromise: Promise<void> | null = null;

async function getFaceApi(): Promise<FaceApiModule> {
  if (typeof window === "undefined") {
    throw new Error("Face biometrics hanya berjalan di browser.");
  }
  if (!faceApiPromise) {
    faceApiPromise = import("@vladmandic/face-api");
  }
  return faceApiPromise;
}

/** Rata-rata luminance frame video (0–255) dari canvas offscreen kecil. */
export function computeAverageLuminance(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  sampleWidth = FACE_LUMA_SAMPLE_WIDTH,
  sampleHeight = FACE_LUMA_SAMPLE_HEIGHT,
): number {
  if (typeof document === "undefined") return 255;
  const canvas = document.createElement("canvas");
  canvas.width = sampleWidth;
  canvas.height = sampleHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return 255;
  try {
    ctx.drawImage(source, 0, 0, sampleWidth, sampleHeight);
  } catch {
    return 255;
  }
  const { data } = ctx.getImageData(0, 0, sampleWidth, sampleHeight);
  let sum = 0;
  const pixels = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return pixels > 0 ? sum / pixels : 255;
}

export function isDarkLuminance(luma: number, threshold = FACE_LUMA_DARK_THRESHOLD): boolean {
  return Number.isFinite(luma) && luma < threshold;
}

/**
 * Hysteresis Smart Ring-Light: nyala saat `luma < 115`, dan tetap nyala sampai
 * `luma > 135`. Tanpa histeresis, lampu akan berkedip saat luma berayun tipis
 * di sekitar ambang karena kamera menyesuaikan eksposur otomatis.
 *
 * @param luma        rata-rata luminance frame terbaru (0–255)
 * @param wasActive   status lampu pada pengukuran sebelumnya
 */
export function resolveRingLightActive(luma: number | null, wasActive: boolean): boolean {
  if (luma === null || !Number.isFinite(luma)) return wasActive;
  if (wasActive) return luma <= FACE_LUMA_BRIGHT_THRESHOLD;
  return luma < FACE_LUMA_DARK_THRESHOLD;
}

export interface DetectionCanvasCaptureOptions {
  maxWidth?: number;
  brightenWhenDark?: boolean;
  luma?: number;
}

/** Gambar frame video ke canvas deteksi (maks lebar 320px) dengan normalisasi cahaya opsional. */
export function captureVideoFrameToDetectionCanvas(
  video: HTMLVideoElement,
  targetCanvas: HTMLCanvasElement,
  options: DetectionCanvasCaptureOptions = {},
): { canvas: HTMLCanvasElement; luma: number } | null {
  const rawW = video.videoWidth || 640;
  const rawH = video.videoHeight || 480;
  if (!rawW || !rawH) return null;

  const maxW = options.maxWidth ?? FACE_DETECT_MAX_WIDTH;
  const scale = Math.min(1, maxW / rawW);
  targetCanvas.width = Math.round(rawW * scale);
  targetCanvas.height = Math.round(rawH * scale);

  const ctx = targetCanvas.getContext("2d");
  if (!ctx) return null;

  const measuredLuma =
    typeof options.luma === "number" ? options.luma : computeAverageLuminance(video);
  // Saat Ring-Light dipaksa manual/otomatis, frame tetap dinormalisasi walau
  // luma sudah sedikit di atas ambang (mis. tepat setelah layar dinaikkan).
  const shouldBrighten = Boolean(options.brightenWhenDark);

  ctx.filter = shouldBrighten ? "brightness(1.25) contrast(1.08)" : "none";
  ctx.drawImage(video, 0, 0, targetCanvas.width, targetCanvas.height);
  ctx.filter = "none";

  return { canvas: targetCanvas, luma: measuredLuma };
}

async function warmUpFaceModels(faceapi: FaceApiModule): Promise<void> {
  if (faceWarmUpPromise) return faceWarmUpPromise;
  faceWarmUpPromise = (async () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 48;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#888";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const detectorOptions = new faceapi.TinyFaceDetectorOptions({
        inputSize: FACE_FAST_DETECT_INPUT_SIZE,
        scoreThreshold: 0.5,
      });
      await faceapi
        .detectSingleFace(canvas, detectorOptions)
        .withFaceLandmarks(true)
        .withFaceDescriptor();
    } catch {
      // Warm-up hanya untuk inisialisasi tensor; kegagalan deteksi diabaikan.
    }
  })();
  return faceWarmUpPromise;
}

export async function ensureFaceModelsLoaded(modelBaseUrl = "/models"): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!modelsLoadedPromise) {
    modelsLoadedPromise = (async () => {
      try {
        const faceapi = await getFaceApi();
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(modelBaseUrl),
          faceapi.nets.faceLandmark68TinyNet.loadFromUri(modelBaseUrl),
          faceapi.nets.faceRecognitionNet.loadFromUri(modelBaseUrl),
        ]);
        await warmUpFaceModels(faceapi);
        return true;
      } catch (err) {
        modelsLoadedPromise = null;
        console.error("[face-biometrics] Gagal memuat model pengenalan wajah:", err);
        return false;
      }
    })();
  }
  return modelsLoadedPromise;
}

/**
 * Validasi ketat: harus array, panjang persis 128, dan SEMUA elemen number finite.
 * Vektor kosong, null, string, atau berisi NaN/Infinity ditolak.
 */
export function isValidFaceDescriptor(desc: unknown): desc is number[] {
  return (
    Array.isArray(desc) &&
    desc.length === FACE_DESCRIPTOR_LENGTH &&
    desc.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

/**
 * Normalisasi nilai dari berbagai bentuk penyimpanan Supabase (jsonb array,
 * string JSON, float8[] berbentuk string "{0.1,-0.2,...}") menjadi number[] 128
 * yang valid, atau null bila rusak/kosong.
 */
export function parseFaceDescriptor(raw: unknown): number[] | null {
  if (raw === null || raw === undefined) return null;
  if (isValidFaceDescriptor(raw)) return raw;

  let candidate: unknown = raw;

  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return null;
    try {
      candidate = JSON.parse(text);
    } catch {
      // Postgres float8[] text form: {0.1,-0.2,-0.3}
      if (text.startsWith("{") && text.endsWith("}")) {
        candidate = text
          .slice(1, -1)
          .split(",")
          .map((tok) => tok.trim().replace(/^"(.*)"$/, "$1"))
          .map((tok) => (tok === "" || tok === "NULL" ? Number.NaN : Number(tok)));
      } else {
        return null;
      }
    }
  }

  if (Array.isArray(candidate)) {
    if (candidate.length !== FACE_DESCRIPTOR_LENGTH) return null;
    const nums = candidate.map((n) => (typeof n === "number" ? n : Number(n)));
    if (!nums.every((n) => Number.isFinite(n))) return null;
    return nums;
  }

  return null;
}

export function computeFaceEuclideanDistance(descA: number[], descB: number[]): number {
  if (!isValidFaceDescriptor(descA) || !isValidFaceDescriptor(descB)) {
    return Number.POSITIVE_INFINITY;
  }
  let sumSq = 0;
  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
    const diff = descA[i]! - descB[i]!;
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq);
}

/** Pembulatan descriptor ke 6 desimal (ukuran penyimpanan stabil). */
function roundDescriptor(vec: number[]): number[] {
  return vec.map((n) => Number(n.toFixed(6)));
}

/**
 * Centroid enrollment: rata-rata element-wise dari >= 3 sample frame.
 * Tidak di-L2-renormalisasi agar ruang jarak cocok dengan threshold produksi.
 * Mengembalikan null bila sample kurang dari batas atau ada sample rusak.
 */
export function computeFaceCentroid(
  samples: number[][],
  minSamples = FACE_ENROLL_SAMPLE_COUNT,
): number[] | null {
  const valid = samples.filter(isValidFaceDescriptor);
  if (valid.length < Math.max(1, minSamples)) return null;

  const centroid = new Array<number>(FACE_DESCRIPTOR_LENGTH).fill(0);
  for (const sample of valid) {
    for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
      centroid[i] = centroid[i]! + sample[i]!;
    }
  }
  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
    centroid[i] = centroid[i]! / valid.length;
  }

  const rounded = roundDescriptor(centroid);
  return isValidFaceDescriptor(rounded) ? rounded : null;
}

export interface FaceMatchResult {
  matched: boolean;
  distance: number;
  similarityPct: number;
  threshold: number;
}

export function verifyFaceMatch(
  liveDescriptor: number[],
  registeredDescriptor: number[],
  threshold = FACE_MATCH_THRESHOLD,
): FaceMatchResult {
  const distance = computeFaceEuclideanDistance(liveDescriptor, registeredDescriptor);
  const matched = Number.isFinite(distance) && distance <= threshold;
  const similarityPct = Number.isFinite(distance)
    ? Math.max(0, Math.min(99, Math.round((1 - distance / FACE_DISTANCE_SCALE) * 100)))
    : 0;
  return { matched, distance, similarityPct, threshold };
}

export interface FaceCandidate {
  userId: string;
  fullName: string;
  descriptor: number[] | null | undefined;
}

export interface FaceCandidateDistance {
  userId: string;
  fullName: string;
  distance: number;
}

/**
 * Hitung jarak live descriptor ke semua karyawan terdaftar di cabang,
 * diurutkan dari yang paling mirip. Karyawan tanpa descriptor valid dilewati.
 */
export function rankFaceCandidates(
  liveDescriptor: number[],
  candidates: FaceCandidate[],
  excludeUserId?: string | null,
): FaceCandidateDistance[] {
  if (!isValidFaceDescriptor(liveDescriptor)) return [];
  const out: FaceCandidateDistance[] = [];
  for (const c of candidates) {
    if (!c || (excludeUserId && c.userId === excludeUserId)) continue;
    const desc = parseFaceDescriptor(c.descriptor);
    if (!desc) continue;
    const distance = computeFaceEuclideanDistance(liveDescriptor, desc);
    if (!Number.isFinite(distance)) continue;
    out.push({ userId: c.userId, fullName: c.fullName, distance });
  }
  out.sort((a, b) => a.distance - b.distance);
  return out;
}

export interface FaceCrossCheckResult {
  /** True bila wajah di kamera ternyata lebih mirip karyawan lain. */
  rejected: boolean;
  /** Karyawan lain yang paling mirip (null bila tidak ada pembanding). */
  closestOther: FaceCandidateDistance | null;
  selectedDistance: number;
  message?: string;
}

/**
 * Cross-check anti false-positive.
 * Wajib dipanggil setelah `verifyFaceMatch` lolos: bila jarak ke karyawan lain
 * lebih kecil daripada jarak ke karyawan yang dipilih, absensi DITOLAK.
 */
export function crossCheckFaceIdentity(
  liveDescriptor: number[],
  selected: FaceCandidate,
  others: FaceCandidate[],
  threshold = FACE_MATCH_THRESHOLD,
): FaceCrossCheckResult {
  const selectedDesc = parseFaceDescriptor(selected.descriptor);
  const selectedDistance = selectedDesc
    ? computeFaceEuclideanDistance(liveDescriptor, selectedDesc)
    : Number.POSITIVE_INFINITY;

  const ranked = rankFaceCandidates(liveDescriptor, others, selected.userId);
  const closestOther = ranked.length > 0 ? ranked[0] : null;

  if (!closestOther) {
    return { rejected: false, closestOther: null, selectedDistance };
  }

  // Wajah di kamera lebih mirip karyawan lain -> tolak, walau keduanya di bawah threshold.
  if (closestOther.distance < selectedDistance) {
    return {
      rejected: true,
      closestOther,
      selectedDistance,
      message: `Wajah tidak cocok dengan ${selected.fullName}. Pastikan yang absen adalah pemilik akun.`,
    };
  }

  // Kasus batas: pemilik terpilih cocok, tapi wajah orang lain juga lolos threshold
  // dengan jarak yang sangat berdekatan (< 25% margin) -> tetap tolak demi keamanan.
  if (
    closestOther.distance <= threshold &&
    Number.isFinite(selectedDistance) &&
    selectedDistance > 0 &&
    closestOther.distance < selectedDistance * 1.25
  ) {
    return {
      rejected: true,
      closestOther,
      selectedDistance,
      message: `Wajah tidak cocok dengan ${selected.fullName}. Pastikan yang absen adalah pemilik akun.`,
    };
  }

  return { rejected: false, closestOther, selectedDistance };
}

export interface ExtractedFaceDescriptor {
  descriptor: number[];
  score: number;
}

export interface ExtractFaceOptions {
  /** Skor deteksi minimum; deteksi di bawah nilai ini dianggap gagal. */
  minScore?: number;
  inputSize?: number;
}

export async function extractFaceDescriptorFromElement(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  options: ExtractFaceOptions = {},
): Promise<ExtractedFaceDescriptor | null> {
  const ready = await ensureFaceModelsLoaded();
  if (!ready) {
    throw new Error("Model biometrik wajah belum siap dimuat.");
  }
  const faceapi = await getFaceApi();
  const minScore = options.minScore ?? FACE_VERIFY_MIN_DETECTION_SCORE;
  const detectorOptions = new faceapi.TinyFaceDetectorOptions({
    inputSize: options.inputSize ?? FACE_FAST_DETECT_INPUT_SIZE,
    scoreThreshold: Math.min(0.9, Math.max(0.3, minScore - 0.1)),
  });
  const detection = await faceapi
    .detectSingleFace(source, detectorOptions)
    .withFaceLandmarks(true)
    .withFaceDescriptor();

  if (!detection || !detection.descriptor) {
    return null;
  }

  if (Number(detection.detection.score) < minScore) {
    return null;
  }

  const descriptor = roundDescriptor(Array.from(detection.descriptor));
  if (!isValidFaceDescriptor(descriptor)) {
    return null;
  }
  return {
    descriptor,
    score: detection.detection.score,
  };
}

export async function extractFaceDescriptorFromDataUrl(
  dataUrl: string,
  options: ExtractFaceOptions = {},
): Promise<ExtractedFaceDescriptor | null> {
  if (typeof window === "undefined" || !dataUrl) return null;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = (e) => reject(e);
    el.src = dataUrl;
  });
  return extractFaceDescriptorFromElement(img, options);
}

/**
 * Ambil `count` sample frame berurutan dari elemen video (dengan jeda supaya
 * frame benar-benar berbeda), saring yang skor deteksinya memenuhi batas, lalu
 * kembalikan daftar descriptor valid.
 */
export async function collectFaceSamples(
  captureFrame: () => HTMLCanvasElement | null,
  count = FACE_ENROLL_SAMPLE_COUNT,
  options: { delayMs?: number; minScore?: number } = {},
): Promise<{ samples: number[][]; scores: number[]; attempts: number }> {
  const delayMs = options.delayMs ?? 350;
  const minScore = options.minScore ?? FACE_ENROLL_MIN_DETECTION_SCORE;
  const samples: number[][] = [];
  const scores: number[] = [];
  let attempts = 0;

  for (let i = 0; i < count; i++) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const canvas = captureFrame();
    if (!canvas) continue;
    attempts++;
    const detection = await extractFaceDescriptorFromElement(canvas, { minScore });
    if (detection && isValidFaceDescriptor(detection.descriptor)) {
      samples.push(detection.descriptor);
      scores.push(detection.score);
    }
  }

  return { samples, scores, attempts };
}

function normalizeStaffKey(key?: string | null): string {
  return String(key || "").trim().toLowerCase();
}

export function getCachedFaceDescriptor(
  userId?: string | null,
  fullName?: string | null,
): number[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_FACE_DESCRIPTORS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, number[]>;
    const byId = userId ? parseFaceDescriptor(map[`id:${normalizeStaffKey(userId)}`]) : null;
    if (byId) return byId;
    const byName = fullName ? parseFaceDescriptor(map[`name:${normalizeStaffKey(fullName)}`]) : null;
    if (byName) return byName;
  } catch {}
  return null;
}

export function saveCachedFaceDescriptor(
  userId: string,
  fullName: string,
  descriptor: number[],
): void {
  if (typeof window === "undefined" || !isValidFaceDescriptor(descriptor)) return;
  try {
    const raw = localStorage.getItem(STORAGE_FACE_DESCRIPTORS_KEY);
    const map: Record<string, number[]> = raw ? JSON.parse(raw) : {};
    if (userId) map[`id:${normalizeStaffKey(userId)}`] = descriptor;
    if (fullName) map[`name:${normalizeStaffKey(fullName)}`] = descriptor;
    localStorage.setItem(STORAGE_FACE_DESCRIPTORS_KEY, JSON.stringify(map));
  } catch {}
}

export function clearCachedFaceDescriptor(
  userId?: string | null,
  fullName?: string | null,
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(STORAGE_FACE_DESCRIPTORS_KEY);
    if (!raw) return;
    const map: Record<string, number[]> = JSON.parse(raw);
    if (userId) delete map[`id:${normalizeStaffKey(userId)}`];
    if (fullName) delete map[`name:${normalizeStaffKey(fullName)}`];
    localStorage.setItem(STORAGE_FACE_DESCRIPTORS_KEY, JSON.stringify(map));
  } catch {}
}
