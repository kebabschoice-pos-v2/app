/**
 * Verifies the unit conversion that decides whether POS stock is depleted.
 *
 * Extracts the real source of convertRecipeToInventoryQuantity() from
 * menu.service.ts (lines 94-183) instead of re-implementing it, so this test
 * cannot drift from production behaviour.
 *
 * Run: node scripts/ops/verify-bom-conversion.mjs
 */
import fs from "fs";
import path from "path";
import ts from "typescript";

const file = path.resolve("src/services/menu.service.ts");
const lines = fs.readFileSync(file, "utf8").split("\n");

// Slice the pure-logic region: UNIT_ALIASES .. end of convertRecipeToInventoryQuantity
const start = lines.findIndex((l) => l.includes("const UNIT_ALIASES"));
const endMarker = lines.findIndex((l, i) => i > start && l.startsWith("export interface MenuModifier"));
if (start < 0 || endMarker < 0) {
  console.error("Could not locate the conversion region in menu.service.ts");
  process.exit(1);
}
const region = lines.slice(start, endMarker).join("\n");

const { outputText } = ts.transpileModule(region, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
});
// Strip the leading `const` so we can export it.
const withExport = outputText.replace(/^const UNIT_ALIASES/m, "export const UNIT_ALIASES");
const mod = await import(
  `data:text/javascript;base64,${Buffer.from(withExport).toString("base64")}`
);
const convert = mod.convertRecipeToInventoryQuantity;

const cases = [
  ["Daging 20g, stok pcs, TANPA yield (kondisi produksi sekarang)", 20, "gram", "pcs", null, null, 0],
  ["Daging 20g, stok pcs, yield 2000 gram (setelah migrasi)", 20, "gram", "pcs", 2000, "gram", 0.01],
  ["Tortilla 1 pcs, stok pack, TANPA yield", 1, "pcs", "pack", null, null, 0],
  ["Tortilla 1 pcs, stok pack, yield 20 pcs", 1, "pcs", "pack", 20, "pcs", 0.05],
  ["Daging 20g, stok kg (satuan metrik)", 20, "gram", "kg", null, null, 0.02],
  ["Saus 30ml, stok liter", 30, "ml", "liter", null, null, 0.03],
  ["Resep gram, stok gram (satuan sama)", 50, "gram", "gram", null, null, 50],
  ["yield 1 tetap membagi (perilaku lama dipertahankan)", 20, "gram", "pcs", 1, "gram", 20],
];

let failures = 0;
console.log("label".padEnd(62), "hasil".padEnd(10), "harapan");
console.log("-".repeat(92));
for (const [label, q, ru, iu, y, yu, expected] of cases) {
  const got = convert(q, ru, iu, y, yu);
  const ok = Math.abs(got - expected) < 1e-9;
  if (!ok) failures++;
  console.log(label.padEnd(62), String(got).padEnd(10), String(expected).padEnd(8), ok ? "OK" : "MISMATCH");
}

const gramsPerPcs = 2000;
const kebabs = 300;
const gramsNeeded = 20 * kebabs;
const pcsNeeded = convert(gramsNeeded, "gram", "pcs", gramsPerPcs, "gram");
console.log(
  `\n${kebabs} kebab/hari x 20 g = ${gramsNeeded} g = ${pcsNeeded.toFixed(2)} pcs ` +
    `(1 pcs = 2 kg) = ${(pcsNeeded * 2).toFixed(1)} kg daging/hari`,
);

console.log(failures === 0 ? "\nSEMUA SESUAI" : `\n${failures} MISMATCH`);
process.exitCode = failures === 0 ? 0 : 1;
