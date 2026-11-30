import fs from "node:fs";
import path from "node:path";

/**
 * build-dist-bundle.mjs
 *
 * Menggabungkan build web TanStack Start (.output/public + SSR render fallback)
 * menjadi satu kesatuan lokal di folder `dist/` untuk dimasukkan langsung ke APK Android (Capacitor).
 * Menjamin APK 100% offline-first:
 * - dist/index.html siap dimuat instan tanpa butuh koneksi server/internet.
 * - dist/models/ berisi model @vladmandic/face-api lengkap untuk biometrik wajah kasir offline.
 * - dist/assets/ berisi seluruh chunk JS, CSS, gambar, icon, dan manifest lokal.
 * - dist/pos/index.html & dist/login/pos/index.html sebagai route fallback lokal.
 */

function oklchToRgb(L, C, h) {
  if (C === 0 || isNaN(C)) {
    const l = L ** 3;
    const toSrgb = (c) => {
      const clamped = Math.max(0, Math.min(1, c));
      return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    };
    const val = Math.round(toSrgb(l) * 255);
    return { r: val, g: val, b: val };
  }
  const hRad = (h * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;

  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  const toSrgb = (c) => {
    const clamped = Math.max(0, Math.min(1, c));
    return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  };

  const r = Math.round(toSrgb(rLin) * 255);
  const g = Math.round(toSrgb(gLin) * 255);
  const bVal = Math.round(toSrgb(bLin) * 255);
  return { r, g, b: bVal };
}

function replaceOklch(str) {
  return str.replace(
    /oklch\(\s*([+-]?[\d.]+%?)\s+([+-]?[\d.]+)\s+([+-]?[\d.]+|none)(?:\s*\/\s*([+-]?[\d.]+%?))?\s*\)/gi,
    (_match, lStr, cStr, hStr, aStr) => {
      let L = parseFloat(lStr);
      if (lStr.endsWith("%")) L = L / 100;
      const C = parseFloat(cStr);
      const h = hStr.toLowerCase() === "none" ? 0 : parseFloat(hStr);
      const { r, g, b } = oklchToRgb(L, C, h);

      if (aStr) {
        const alpha = aStr.endsWith("%")
          ? (parseFloat(aStr) / 100).toFixed(3).replace(/\.?0+$/, "")
          : aStr;
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
      return "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");
    }
  );
}

function stripRemainingLayers(css) {
  let res = css.replace(/@layer\s+[^;{]+;/g, "");
  let idx = 0;
  while ((idx = res.indexOf("@layer")) !== -1) {
    const openBrace = res.indexOf("{", idx);
    if (openBrace === -1) break;
    let depth = 1;
    let closeBrace = -1;
    for (let i = openBrace + 1; i < res.length; i++) {
      if (res[i] === "{") depth++;
      else if (res[i] === "}") {
        depth--;
        if (depth === 0) {
          closeBrace = i;
          break;
        }
      }
    }
    if (closeBrace === -1) break;
    const inner = res.slice(openBrace + 1, closeBrace);
    res = res.slice(0, idx) + inner + res.slice(closeBrace + 1);
  }
  return res;
}

async function main() {
  const root = process.cwd();
  const outputPublic = path.join(root, ".output", "public");
  const outputServer = path.join(root, ".output", "server", "index.mjs");
  const distDir = path.join(root, "dist");
  const publicModels = path.join(root, "public", "models");
  const distModels = path.join(distDir, "models");

  console.log("[build-dist-bundle] Menyiapkan bundle offline statis di dist/...");

  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }

  // 1. Salin seluruh aset statis dari .output/public ke dist/
  if (fs.existsSync(outputPublic)) {
    fs.cpSync(outputPublic, distDir, { recursive: true });
    console.log("[build-dist-bundle] Berhasil menyalin .output/public -> dist/");
  }

  // 2. Pastikan model biometrik wajah lengkap di dist/models
  if (fs.existsSync(publicModels)) {
    fs.mkdirSync(distModels, { recursive: true });
    fs.cpSync(publicModels, distModels, { recursive: true });
    const modelFiles = fs.readdirSync(distModels);
    console.log(`[build-dist-bundle] Memverifikasi model wajah (${modelFiles.length} file di dist/models/):`, modelFiles);
  }

  // 3. Render HTML entry point dari SSR Nitro server
  let rootHtml = "";
  if (fs.existsSync(outputServer)) {
    try {
      const serverModule = await import(`file://${outputServer}`);
      const fetchHandler = serverModule.default?.fetch || serverModule.fetch;
      if (typeof fetchHandler === "function") {
        const response = await fetchHandler(new Request("http://localhost/"), {});
        if (response.ok) {
          rootHtml = await response.text();
          console.log(`[build-dist-bundle] Berhasil meng-generate root HTML (${rootHtml.length} bytes)`);
        }
      }
    } catch (err) {
      console.warn("[build-dist-bundle] Peringatan saat SSR render:", err);
    }
  }

  // Fallback minimal jika SSR render gagal
  if (!rootHtml) {
    console.warn("[build-dist-bundle] Menggunakan template fallback index.html...");
    // Cari styles & index js di dist/assets
    const assetsDir = path.join(distDir, "assets");
    let cssFile = "";
    let jsFile = "";
    if (fs.existsSync(assetsDir)) {
      const files = fs.readdirSync(assetsDir);
      cssFile = files.find((f) => f.startsWith("styles-") && f.endsWith(".css")) || "";
      jsFile = files.find((f) => f.startsWith("index-") && f.endsWith(".js")) || "";
    }
    rootHtml = `<!DOCTYPE html>
<html lang="id" dir="ltr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
  <title>KebabsChoice POS 2026</title>
  ${cssFile ? `<link rel="stylesheet" href="/assets/${cssFile}" />` : ""}
</head>
<body>
  <div id="root"></div>
  ${jsFile ? `<script type="module" src="/assets/${jsFile}"></script>` : ""}
</body>
</html>`;
  }

  // Tulis ke dist/index.html
  fs.writeFileSync(path.join(distDir, "index.html"), rootHtml, "utf8");

  // Buat route fallback subfolder agar direct link /pos dan /login/pos langsung terbaca
  const subroutes = ["pos", "login/pos", "auth", "login/hq"];
  for (const sub of subroutes) {
    const targetDir = path.join(distDir, sub);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, "index.html"), rootHtml, "utf8");
  }

  // 4. Kompatibilitas CSS untuk Android WebView versi lama
  const distAssets = path.join(distDir, "assets");
  if (fs.existsSync(distAssets)) {
    const files = fs.readdirSync(distAssets).filter((f) => f.endsWith(".css"));
    for (const file of files) {
      const fullPath = path.join(distAssets, file);
      const raw = fs.readFileSync(fullPath, "utf8");
      if (raw.includes("@layer") || raw.includes("oklch(")) {
        const cleaned = replaceOklch(stripRemainingLayers(raw));
        fs.writeFileSync(fullPath, cleaned, "utf8");
      }
    }
  }

  console.log("[build-dist-bundle] Bundle offline dist/ berhasil dibuat dengan sempurna!");
}

main().catch((err) => {
  console.error("[build-dist-bundle] Error:", err);
  process.exit(1);
});
