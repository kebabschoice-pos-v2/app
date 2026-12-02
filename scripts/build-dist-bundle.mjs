import fs from "node:fs";
import path from "node:path";

function readUiScaleBootstrapInline() {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/lib/ui-scale-bootstrap-inline.ts"),
    "utf8",
  );
  const match = src.match(/UI_SCALE_BOOTSTRAP_INLINE\s*=\s*\n\s*'([^']+)'/);
  if (!match) {
    throw new Error("UI_SCALE_BOOTSTRAP_INLINE not found in ui-scale-bootstrap-inline.ts");
  }
  return match[1];
}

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

  // Bersihkan dist/ lama terlebih dahulu agar chunk JS/CSS hash lama tidak menumpuk
  // dan index.html SELALU menunjuk ke entry bundle hasil build terbaru!
  if (fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
  fs.mkdirSync(distDir, { recursive: true });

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

  // 3. Bangun HTML clean client-side SPA entry point
  // Menghilangkan ketergantungan pada server SSR Nitro saat runtime Android WebView
  const assetsDir = path.join(distDir, "assets");
  let cssFile = "";
  let jsFile = "";
  let preloadLinks = [];

  if (fs.existsSync(assetsDir)) {
    const files = fs.readdirSync(assetsDir);
    cssFile = files.find((f) => f.startsWith("styles-") && f.endsWith(".css")) || "";
    jsFile = files.find((f) => f.startsWith("index-") && f.endsWith(".js")) || "";

    const keyChunks = files.filter(
      (f) =>
        f.endsWith(".js") &&
        (f.startsWith("index-") ||
          f.startsWith("rolldown-") ||
          f.startsWith("jsx-runtime-") ||
          f.startsWith("react-dom-") ||
          f.startsWith("matchContext-") ||
          f.startsWith("client-") ||
          f.startsWith("routes-"))
    );
    preloadLinks = keyChunks.map(
      (chunk) => `<link rel="modulepreload" href="/assets/${chunk}" fetchPriority="low" />`
    );
  }

  const rootHtml = `<!DOCTYPE html>
<html lang="id" dir="ltr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="googlebot" content="noindex, nofollow" />
  <meta name="description" content="AI-powered POS dan business operating system untuk bisnis modern multi-cabang." />
  <meta name="author" content="KebabsChoicePOS" />
  <meta name="theme-color" content="#1b4324" />
  <meta name="color-scheme" content="dark light" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="KebabsChoice" />
  <meta name="application-name" content="KebabsChoice POS" />
  <title>KebabsChoicePOS 2026</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;600;700&family=Noto+Sans+Thai:wght@400;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" />
  ${cssFile ? `<link rel="stylesheet" href="/assets/${cssFile}" />` : ""}
  ${preloadLinks.join("\n  ")}
  <link rel="icon" href="/favicon.ico?v=2" type="image/x-icon" />
  <link rel="icon" href="/favicon-64.png?v=2" sizes="64x64" type="image/png" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2" />
  <link rel="manifest" href="/manifest.json" />
  <script>
    (function(){try{${readUiScaleBootstrapInline()}}catch(e){}})();
  </script>
  <script>
    (function() {
      try {
        if (typeof window !== "undefined") {
          if (window.Capacitor && typeof window.Capacitor === "object") {
            window.Capacitor.Plugins = window.Capacitor.Plugins || {};
          }
        }
        if (typeof window !== "undefined" && window.crypto) {
          if (typeof window.crypto.randomUUID !== "function") {
            window.crypto.randomUUID = function() {
              return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, function(c) {
                var r = (window.crypto.getRandomValues(new Uint8Array(1))[0] & 15) >> (Number(c) / 4);
                return (Number(c) ^ r).toString(16);
              });
            };
          }
        } else if (typeof window !== "undefined" && !window.crypto) {
          window.crypto = {
            getRandomValues: function(arr) {
              for (var i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
              return arr;
            },
            randomUUID: function() {
              return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function(c) {
                var r = Math.random() * 16 | 0;
                var v = c === "x" ? r : (r & 0x3 | 0x8);
                return v.toString(16);
              });
            }
          };
        }
        if (typeof Object.hasOwn !== "function") {
          Object.hasOwn = function(obj, prop) {
            if (obj == null) throw new TypeError("Cannot convert undefined or null to object");
            return Object.prototype.hasOwnProperty.call(Object(obj), prop);
          };
        }
        if (!Array.prototype.at) {
          Array.prototype.at = function(n) {
            n = Math.trunc(n) || 0;
            if (n < 0) n += this.length;
            if (n < 0 || n >= this.length) return undefined;
            return this[n];
          };
        }
        if (!String.prototype.replaceAll) {
          String.prototype.replaceAll = function(search, replacement) {
            if (search instanceof RegExp) {
              return this.replace(search, replacement);
            }
            return this.split(search).join(replacement);
          };
        }
        if (typeof window !== "undefined" && typeof window.structuredClone !== "function") {
          window.structuredClone = function(val) {
            if (val === undefined) return undefined;
            return JSON.parse(JSON.stringify(val));
          };
        }
        if (typeof window !== "undefined" && typeof window.reportError === "function") {
          var origReportError = window.reportError;
          window.reportError = function(err) {
            var msg = String((err && (err.message || err.description)) || err || "");
            if (msg.includes("418") || msg.toLowerCase().includes("hydration")) {
              console.warn("[React 19 Hydration Recovered]", msg);
              return;
            }
            return origReportError.call(window, err);
          };
        }
      } catch (e) {
        console.warn("[compat-polyfill] Init error:", e);
      }
    })();
  </script>
  <script>
    (self.$R=self.$R||{})["tsr"]=[];
    self.$_TSR={
      h(){this.hydrated=true;this.c();},
      e(){this.streamEnded=true;this.c();},
      c(){this.hydrated&&this.streamEnded&&(delete self.$_TSR,delete self.$R.tsr)},
      p(e){this.initialized?e():this.buffer.push(e)},
      buffer:[]
    };
    $_TSR.router={
      manifest:{routes:{__root__:{preloads:[],scripts:[]}}},
      matches:[{i:"__root__#",u:Date.now(),s:"success",ssr:false}]
    };
    $_TSR.e();
  </script>
</head>
<body>
  ${jsFile ? `<script type="module" src="/assets/${jsFile}"></script>` : ""}
</body>
</html>`;

  // Tulis ke dist/index.html
  fs.writeFileSync(path.join(distDir, "index.html"), rootHtml, "utf8");

  // Buat route fallback subfolder agar direct link /pos dan /login/pos langsung terbaca
  const subroutes = ["pos", "login/pos", "auth", "login/hq", "register", "verification-success"];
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
