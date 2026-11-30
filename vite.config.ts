// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";

function oklchToRgb(L: number, C: number, h: number) {
  if (C === 0 || isNaN(C)) {
    const l = L ** 3;
    const toSrgb = (c: number) => {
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

  const toSrgb = (c: number) => {
    const clamped = Math.max(0, Math.min(1, c));
    return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  };

  const r = Math.round(toSrgb(rLin) * 255);
  const g = Math.round(toSrgb(gLin) * 255);
  const bVal = Math.round(toSrgb(bLin) * 255);
  return { r, g, b: bVal };
}

function replaceOklch(str: string): string {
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

function stripRemainingLayers(css: string): string {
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

async function transformCssForLegacyWebview(css: string): Promise<string> {
  let transformed = css;
  try {
    const postcss = (await import("postcss")).default;
    const unwrapPlugin = {
      postcssPlugin: "postcss-unwrap-layers",
      Once(root: any) {
        root.walkAtRules("layer", (atRule: any) => {
          if (atRule.nodes && atRule.nodes.length > 0) {
            atRule.replaceWith(atRule.nodes);
          } else {
            atRule.remove();
          }
        });
      },
    };
    (unwrapPlugin as any).postcss = true;
    const res = await postcss([unwrapPlugin]).process(transformed, { from: undefined });
    transformed = res.css;
  } catch (_err) {
    transformed = stripRemainingLayers(transformed);
  }

  if (transformed.includes("@layer")) {
    transformed = stripRemainingLayers(transformed);
  }

  transformed = replaceOklch(transformed);
  return transformed;
}

function legacyWebViewCompatPlugin(): Plugin {
  return {
    name: "vite-plugin-legacy-webview-compat",
    enforce: "post",
    apply: "build",
    async generateBundle(_, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (fileName.endsWith(".css") && chunk.type === "asset") {
          const rawCss =
            typeof chunk.source === "string"
              ? chunk.source
              : Buffer.from(chunk.source).toString("utf8");
          chunk.source = await transformCssForLegacyWebview(rawCss);
        }
      }
    },
    async closeBundle() {
      // Ensure on-disk output CSS files are transformed and synced
      const targets = [
        path.resolve(process.cwd(), ".output/public/assets"),
        path.resolve(process.cwd(), "dist/client/assets"),
      ];
      for (const dir of targets) {
        if (fs.existsSync(dir)) {
          const files = fs.readdirSync(dir).filter((f) => f.endsWith(".css"));
          for (const file of files) {
            const fullPath = path.join(dir, file);
            const content = fs.readFileSync(fullPath, "utf8");
            if (content.includes("@layer") || content.includes("oklch(")) {
              const cleaned = await transformCssForLegacyWebview(content);
              fs.writeFileSync(fullPath, cleaned, "utf8");
            }
          }
        }
      }

      // Ensure dist/client/assets exists and mirrors .output/public/assets
      const outputPublicAssets = path.resolve(process.cwd(), ".output/public/assets");
      const distClientAssets = path.resolve(process.cwd(), "dist/client/assets");
      if (fs.existsSync(outputPublicAssets)) {
        if (!fs.existsSync(distClientAssets)) {
          fs.mkdirSync(distClientAssets, { recursive: true });
        }
        const files = fs.readdirSync(outputPublicAssets).filter((f) => f.endsWith(".css"));
        for (const file of files) {
          fs.copyFileSync(path.join(outputPublicAssets, file), path.join(distClientAssets, file));
        }
      }
    },
  };
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    base: "/",
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
        process.env.VITE_SUPABASE_URL || "https://adnsqnzbtvqycpqizlso.supabase.co"
      ),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        "sb_publishable_ex4aOpM9iTHg68y9wRReyQ_lNMYHWhq"
      ),
      "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(
        process.env.VITE_SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        "sb_publishable_ex4aOpM9iTHg68y9wRReyQ_lNMYHWhq"
      ),
    },
    build: {
      target: "es2020",
      cssTarget: "chrome87",
    },
    plugins: [legacyWebViewCompatPlugin()],
  },
});
