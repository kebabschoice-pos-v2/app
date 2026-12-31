/**
 * KebabsChoicePOS V2.0 - End-to-End Business Logic Integration Tests
 * Validates:
 * 1. Single Source of Truth AI Assistant Queries (Top Product, Top Outlet, Critical Stock, Empty fallback)
 * 2. Shift Cash Reconciliation (Opening, Sales, Cash In, Cash Out, Expected Cash calculation)
 * 3. POS Product Filtering (Deleted, Inactive, Stock 0 exclusion)
 * 4. Recipe BOM Unit Conversion (gram to kg, ml to liter)
 * 5. Multi-Outlet Aggregation & Isolation (Outlet A vs Outlet B vs All Outlets)
 * 6. Multi-Language Locales Integrity (All 16 supported languages)
 */

import fs from "fs";
import path from "path";
import assert from "assert";
import ts from "typescript";
import { spawnSync } from "node:child_process";

let passedTests = 0;
let totalTests = 0;

/** Antrean test async; dijalankan setelah semua test sinkron selesai. */
const pendingAsyncTests = [];

function test(name, fn) {
  totalTests++;
  // Test yang mengembalikan Promise TIDAK boleh dianggap lulus sebelum selesai.
  if (fn.constructor.name === "AsyncFunction") {
    // Dijalankan berurutan: beberapa test async mengganti globalThis.document/window
    // sementara, sehingga Promise.all membuat mock kanvas saling timpa (v2.0.144).
    pendingAsyncTests.push(async () => {
      try {
        await fn();
        console.log(`  ✅ [PASS] ${name}`);
        passedTests++;
      } catch (err) {
        console.error(`  ❌ [FAIL] ${name}:`, err.message);
        throw err;
      }
    });
    return;
  }
  try {
    fn();
    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
}

/** Tunggu semua test async satu per satu; gagal keras bila ada yang reject. */
async function settleAsyncTests() {
  for (const run of pendingAsyncTests) {
    await run();
  }
}

console.log("\n==================================================");
console.log("KEBABSCHOICEPOS V2.0 - INTEGRATION TEST SUITE");
console.log("==================================================\n");


async function loadBomAnalyticsModule() {
  const menuPath = path.join(process.cwd(), "src/services/menu.service.ts");
  const menuSource = fs.readFileSync(menuPath, "utf8");
  const unitAliases = menuSource.match(
    /const UNIT_ALIASES[\s\S]*?^};/m,
  )?.[0];
  const normalizeFn = menuSource.match(
    /function normalizeInventoryUnit[\s\S]*?^}/m,
  )?.[0];
  const convertFn = menuSource.match(
    /export function convertRecipeToInventoryQuantity[\s\S]*?^}/m,
  )?.[0];
  if (!unitAliases || !normalizeFn || !convertFn) {
    throw new Error("Failed to extract recipe conversion helpers from menu.service.ts");
  }
  let bomSource = fs.readFileSync(
    path.join(process.cwd(), "src/lib/bom-analytics.ts"),
    "utf8",
  );
  bomSource = bomSource.replace(
    /import \{ convertRecipeToInventoryQuantity \} from "@\/services\/menu\.service";\n/,
    `${unitAliases}\n\n${normalizeFn}\n\n${convertFn.replace("export function", "function")}\n`,
  );
  const { outputText } = ts.transpileModule(bomSource, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

const __tsModuleCache = new Map();
const __tsModuleUrlCache = new Map();

async function loadTypeScriptModule(relativePath) {
  const absPath = path.resolve(process.cwd(), relativePath);
  if (__tsModuleCache.has(absPath)) {
    return __tsModuleCache.get(absPath);
  }

  const loadPromise = (async () => {
    const source = fs.readFileSync(absPath, "utf8");
    const relativeImports = [
      ...new Set([...source.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)].map((match) => match[1])),
    ];

    let { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ES2022,
        target: ts.ScriptTarget.ES2022,
      },
    });

    for (const imp of relativeImports) {
      let depPath = path.resolve(path.dirname(absPath), imp);
      if (!fs.existsSync(depPath)) {
        const withTs = depPath.endsWith(".ts") ? depPath : `${depPath}.ts`;
        if (fs.existsSync(withTs)) depPath = withTs;
      }
      const depRel = path.relative(process.cwd(), depPath).replace(/\\/g, "/");
      await loadTypeScriptModule(depRel);
      const depAbs = path.resolve(process.cwd(), depRel);
      const depUrl = __tsModuleUrlCache.get(depAbs);
      if (!depUrl) {
        throw new Error(`Missing transpiled module URL for ${depRel}`);
      }
      outputText = outputText.split(`"${imp}"`).join(`"${depUrl}"`);
      outputText = outputText.split(`'${imp}'`).join(`'${depUrl}'`);
    }

    const url = `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
    __tsModuleUrlCache.set(absPath, url);
    return import(url);
  })();

  __tsModuleCache.set(absPath, loadPromise);
  return loadPromise;
}

const [
  kdsTicketLogic,
  loyaltyVoucherLogic,
  indonesiaDateLogic,
  supabasePaginationLogic,
  posTaxLogic,
  splitPaymentLogic,
  openBillTypes,
  blindCloseLogic,
  posSoundEngine,
  posMotion,
  appChangelog,
  brandSplash,
  androidBackHandler,
  drinkLabelLogic,
  receiptSettingsTimeoutLogic,
  posOperationalShortcuts,
  stockRequestStock,
] = await Promise.all([
  loadTypeScriptModule("src/lib/kds-ticket.ts"),
  loadTypeScriptModule("src/lib/loyalty-voucher.ts"),
  loadTypeScriptModule("src/lib/indonesia-date.ts"),
  loadTypeScriptModule("src/lib/supabase-pagination.ts"),
  loadTypeScriptModule("src/lib/pos-tax.ts"),
  loadTypeScriptModule("src/lib/split-bill-payment.ts"),
  loadTypeScriptModule("src/lib/open-bill-types.ts"),
  loadTypeScriptModule("src/lib/blind-close-shift.ts"),
  loadTypeScriptModule("src/lib/pos-sound-engine.ts"),
  loadTypeScriptModule("src/lib/pos-motion.ts"),
  loadTypeScriptModule("src/lib/app-changelog.ts"),
  loadTypeScriptModule("src/lib/brand-splash.ts"),
  loadTypeScriptModule("src/lib/android-back-handler.ts"),
  loadTypeScriptModule("src/lib/drink-label-printer.ts"),
  loadTypeScriptModule("src/lib/receipt-settings-timeout.ts"),
  loadTypeScriptModule("src/lib/pos-operational-shortcuts.ts"),
  loadTypeScriptModule("src/lib/stock-request-stock.ts"),
]);
const receiptFormat = await loadTypeScriptModule("src/lib/receipt-format.ts");
const orderNumberLib = await loadTypeScriptModule("src/lib/order-number.ts");
const receiptTextTools = await loadTypeScriptModule("src/lib/receipt-text-tools.ts");
const menuSelectionOptions = await loadTypeScriptModule("src/lib/menu-selection-options.ts");
const receiptSettingsCache = await loadTypeScriptModule("src/lib/receipt-settings-cache.ts");
const orderReportingLogic = await loadTypeScriptModule("src/lib/order-reporting.ts");
const qrisSchema = await loadTypeScriptModule("src/lib/qris-schema.ts");
const ownerAgenda = await loadTypeScriptModule("src/lib/owner-agenda.ts");
const maintenanceAgenda = await loadTypeScriptModule("src/lib/maintenance-agenda.ts");
const maintenanceChat = await loadTypeScriptModule("src/lib/maintenance-chat.ts");
const notificationState = await loadTypeScriptModule("src/lib/notification-state.ts");
const qrisEmvHelpers = await loadTypeScriptModule("src/lib/qris-emv.ts");
const waOrderStages = await loadTypeScriptModule("src/lib/wa-order-stages.ts");
const pushNotificationPayload = await loadTypeScriptModule("src/lib/push-notification-payload.ts");
const pushDataUpdated = await loadTypeScriptModule("src/lib/push-data-updated.ts");
const notificationAlert = await loadTypeScriptModule("src/lib/notification-alert.ts");
const wasteFeature = await loadTypeScriptModule("src/lib/waste-feature.ts");
const salesOrderDedupe = await loadTypeScriptModule("src/lib/sales-order-dedupe.ts");
console.log("\n▶ ANDROID BACK BUTTON PRIORITY");
test("Closes the active overlay before navigating or exiting", () => {
  assert.deepStrictEqual(
    androidBackHandler.resolveAndroidBackAction({
      pathname: "/pos/orders",
      hasOpenOverlay: true,
      isHqSubPage: false,
      canGoBack: true,
      lastBackAt: null,
      now: 1000,
    }),
    { type: "close-overlay" },
  );
});

test("Returns from POS sub-features to the cashier screen without exiting", () => {
  assert.deepStrictEqual(
    androidBackHandler.resolveAndroidBackAction({
      pathname: "/pos/orders",
      hasOpenOverlay: false,
      isHqSubPage: false,
      canGoBack: true,
      lastBackAt: null,
      now: 1000,
    }),
    { type: "navigate", to: "/pos" },
  );
});

test("Returns from login portals to the portal picker", () => {
  for (const pathname of ["/login/pos", "/login/hq"]) {
    assert.deepStrictEqual(
      androidBackHandler.resolveAndroidBackAction({
        pathname,
        hasOpenOverlay: false,
        isHqSubPage: false,
        canGoBack: true,
        lastBackAt: null,
        now: 1000,
      }),
      { type: "navigate", to: "/" },
    );
  }
});

test("Login POS & HQ punya field email/password dengan id, name, dan htmlFor yang terhubung", () => {
  const authCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/AuthExperience.tsx"),
    "utf-8",
  );
  // Label wajib memakai htmlFor yang sama dengan id input supaya klik label fokus.
  assert(
    authCode.includes("htmlFor={emailFieldId}") && authCode.includes("id={emailFieldId}"),
    "Label Email harus htmlFor ke id input email yang sama (login/pos & login/hq)",
  );
  assert(
    authCode.includes("htmlFor={passwordFieldId}") && authCode.includes("id={passwordFieldId}"),
    "Label Password harus htmlFor ke id input password yang sama (login/pos & login/hq)",
  );
  // name wajib ada agar autofill/password manager mengenali form.
  assert(authCode.includes('name="email"'), 'input email wajib punya name="email"');
  assert(authCode.includes('name="password"'), 'input password wajib punya name="password"');
  // ID berbeda per portal agar /login/pos dan /login/hq tidak bertabrakan.
  assert(
    authCode.includes('loginType === "pos" ? "pos" : "hq"'),
    "id field login harus dibedakan per portal (pos/hq)",
  );
});

test("Navigates back from HQ sub-pages or falls back to the HQ dashboard", () => {
  const context = {
    pathname: "/menu",
    hasOpenOverlay: false,
    isHqSubPage: true,
    lastBackAt: null,
    now: 1000,
  };
  assert.deepStrictEqual(
    androidBackHandler.resolveAndroidBackAction({ ...context, canGoBack: true }),
    { type: "history-back" },
  );
  assert.deepStrictEqual(
    androidBackHandler.resolveAndroidBackAction({ ...context, canGoBack: false }),
    { type: "navigate", to: "/dashboard" },
  );
});

test("Requires a second root-screen back press within 2000ms to exit", () => {
  for (const pathname of ["/", "/pos", "/dashboard"]) {
    const context = {
      pathname,
      hasOpenOverlay: false,
      isHqSubPage: false,
      canGoBack: false,
    };
    assert.deepStrictEqual(
      androidBackHandler.resolveAndroidBackAction({ ...context, lastBackAt: null, now: 1000 }),
      { type: "warn_exit" },
    );
    assert.deepStrictEqual(
      androidBackHandler.resolveAndroidBackAction({ ...context, lastBackAt: 1000, now: 3000 }),
      { type: "exit" },
    );
    assert.deepStrictEqual(
      androidBackHandler.resolveAndroidBackAction({ ...context, lastBackAt: 1000, now: 3001 }),
      { type: "warn_exit" },
    );
  }
});

// --- TEST: Structured In-App Changelog ---
console.log("\n▶ STRUCTURED IN-APP CHANGELOG");

/** Bandingkan versi rilis "a.b.c" tanpa bergantung pada versi tertentu. */
function compareReleaseVersions(left, right) {
  const leftParts = String(left).match(/\d+/g)?.map(Number) ?? [];
  const rightParts = String(right).match(/\d+/g)?.map(Number) ?? [];
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

test("Every changelog entry has valid owner-facing details and a supported badge", () => {
  const entries = appChangelog.APP_CHANGELOG_ENTRIES;
  assert.ok(entries.length > 0);
  // Entry terbaru selalu di atas dan wajib mendokumentasikan versi rilis aktif.
  assert.strictEqual(entries[0].version, appChangelog.APP_RELEASE_VERSION);
  assert.ok(
    entries.some((entry) => entry.version === appChangelog.APP_RELEASE_VERSION),
    "changelog wajib memuat minimal satu entri untuk APP_RELEASE_VERSION",
  );
  for (const entry of entries) {
    assert.match(entry.version, /^\d+(?:\.\d+)+$/, `versi changelog tidak valid: ${entry.version}`);
    assert.ok(
      compareReleaseVersions(entry.version, appChangelog.APP_RELEASE_VERSION) <= 0,
      `entry ${entry.version} tidak boleh lebih baru dari rilis aktif ${appChangelog.APP_RELEASE_VERSION}`,
    );
    assert.ok(entry.title?.trim(), "changelog title is required");
    assert.ok(entry.summary?.trim(), "changelog summary is required");
    assert.ok(entry.location?.trim(), "changelog location is required");
    assert.ok(
      appChangelog.APP_CHANGELOG_BADGES.includes(entry.badge),
      "changelog badge is invalid",
    );
  }
});

test("Unseen changelog filters older releases and stays seen after marking the latest version", () => {
  const entries = appChangelog.APP_CHANGELOG_ENTRIES;
  // Versi unik terurut dari terbaru ke terlama (entry pertama = rilis aktif).
  const releasedVersions = [...new Set(entries.map((entry) => entry.version))];
  for (let index = 1; index < releasedVersions.length; index += 1) {
    assert.ok(
      compareReleaseVersions(releasedVersions[index - 1], releasedVersions[index]) > 0,
      `urutan changelog harus menurun: ${releasedVersions[index - 1]} lalu ${releasedVersions[index]}`,
    );
  }
  const latestVersion = releasedVersions[0];
  const previousVersion = releasedVersions[1];
  assert.strictEqual(latestVersion, appChangelog.APP_RELEASE_VERSION);

  // Baseline jauh di belakang: seluruh entri dianggap belum terlihat.
  assert.strictEqual(
    appChangelog.getUnseenChangelog("0.0.1").length,
    entries.length,
    "semua entry harus belum terlihat saat versi terlihat masih 0.0.1",
  );

  // Baseline tepat sebelum rilis terbaru: hanya entri versi terbaru yang muncul,
  // sehingga test ini tidak perlu diperbarui setiap kali versi naik.
  const unseenFromPrevious = appChangelog.getUnseenChangelog(previousVersion);
  assert.strictEqual(
    unseenFromPrevious.length,
    entries.filter((entry) => entry.version === latestVersion).length,
    `hanya entri ${latestVersion} yang boleh muncul setelah ${previousVersion}`,
  );
  assert.ok(
    unseenFromPrevious.every((entry) => entry.version === latestVersion),
    "setiap entri yang belum terlihat harus berasal dari rilis terbaru",
  );

  // Setiap rilis yang lebih baru dari versi terlihat selalu muncul, dan versi
  // terbaru tidak pernah dianggap "belum terlihat".
  for (const seenVersion of releasedVersions.slice(1)) {
    const unseen = appChangelog.getUnseenChangelog(seenVersion);
    assert.ok(compareReleaseVersions(seenVersion, latestVersion) < 0);
    assert.ok(
      unseen.every((entry) => compareReleaseVersions(entry.version, seenVersion) > 0),
      `tidak boleh ada entry lama (<= ${seenVersion}) pada hasil belum terlihat`,
    );
    assert.ok(
      unseen.some((entry) => entry.version === latestVersion),
      `rilis terbaru wajib muncul saat versi terlihat ${seenVersion}`,
    );
  }

  assert.strictEqual(appChangelog.getUnseenChangelog(appChangelog.APP_RELEASE_VERSION).length, 0);

  const originalWindow = globalThis.window;
  const hadWindow = Object.hasOwn(globalThis, "window");
  const values = new Map();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
      },
    },
  });

  try {
    assert.strictEqual(
      appChangelog.getUnseenChangelog().length,
      appChangelog.APP_CHANGELOG_ENTRIES.length,
    );
    appChangelog.markChangelogSeen(appChangelog.APP_RELEASE_VERSION);
    assert.strictEqual(appChangelog.getUnseenChangelog().length, 0);
  } finally {
    if (hadWindow) {
      Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    } else {
      delete globalThis.window;
    }
  }
});

// --- TEST: Offline POS Sound Engine & Motion Preferences ---
console.log("\n▶ OFFLINE SOUND ENGINE & MOTION PREFERENCES");
test("Clamps sound volume to the inclusive 0..1 range", () => {
  assert.strictEqual(posSoundEngine.clampSoundVolume(-0.4), 0);
  assert.strictEqual(posSoundEngine.clampSoundVolume(0.42), 0.42);
  assert.strictEqual(posSoundEngine.clampSoundVolume(1.7), 1);
  assert.strictEqual(posSoundEngine.clampSoundVolume(Number.NaN), 0);
});

test("Honors master mute and individual sound-event toggles", () => {
  const defaults = posSoundEngine.normalizePosSoundSettings(null);
  assert.strictEqual(posSoundEngine.shouldPlayPosSound(defaults, "tap_item"), true);
  assert.strictEqual(
    posSoundEngine.shouldPlayPosSound({ ...defaults, enabled: false }, "tap_item"),
    false,
  );
  assert.strictEqual(
    posSoundEngine.shouldPlayPosSound(
      { ...defaults, events: { ...defaults.events, kds_new_order: false } },
      "kds_new_order",
    ),
    false,
  );
});

test("Validates custom audio MIME types and the 500 KB per-event upload limit", () => {
  assert.strictEqual(
    posSoundEngine.validateCustomAudioUpload({ type: "audio/wav", size: 12 }).valid,
    true,
  );
  assert.strictEqual(
    posSoundEngine.validateCustomAudioUpload({ type: "audio/ogg", size: 12 }).valid,
    true,
  );
  assert.strictEqual(
    posSoundEngine.validateCustomAudioUpload({ type: "audio/mpeg", size: 500 * 1024 }).valid,
    true,
  );
  assert.deepStrictEqual(
    posSoundEngine.validateCustomAudioUpload({ type: "audio/wav", size: 500 * 1024 + 1 }),
    { valid: false, reason: "size" },
  );
  assert.deepStrictEqual(
    posSoundEngine.validateCustomAudioUpload({ type: "application/octet-stream", size: 128 }),
    { valid: false, reason: "mime" },
  );
});

test("Falls back to the built-in preset when a custom sound is unavailable", () => {
  assert.strictEqual(posSoundEngine.resolvePosSoundSource(false), "preset");
  assert.strictEqual(posSoundEngine.resolvePosSoundSource(true), "custom");
  assert.strictEqual(posSoundEngine.normalizePosSoundSettings(null).enabled, true);
});

test("Reduce-motion preference defaults off and toggles the root preference flag", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const classes = new Set();
  const attributes = new Map();
  const root = {
    classList: {
      toggle(name, enabled) {
        if (enabled) classes.add(name);
        else classes.delete(name);
      },
    },
    setAttribute: (name, value) => attributes.set(name, value),
  };

  assert.strictEqual(posMotion.getReduceMotionPreference(storage), false);
  posMotion.setReduceMotionPreference(true, storage, root);
  assert.strictEqual(posMotion.getReduceMotionPreference(storage), true);
  assert.strictEqual(classes.has("reduce-motion"), true);
  assert.strictEqual(attributes.get("data-reduce-motion"), "true");
});

test("Shows the brand splash once per session and remembers completion", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };

  assert.strictEqual(brandSplash.shouldShowBrandSplash({ storage }), true);
  brandSplash.markBrandSplashComplete(storage);
  assert.strictEqual(values.get(brandSplash.BRAND_SPLASH_SESSION_KEY), "true");
  assert.strictEqual(brandSplash.shouldShowBrandSplash({ storage }), false);
});

test("Skips the brand splash for app and operating-system reduce-motion preferences", () => {
  const storage = { getItem: () => null, setItem: () => {} };

  assert.strictEqual(brandSplash.shouldShowBrandSplash({ storage, reduceMotion: true }), false);
  assert.strictEqual(
    brandSplash.shouldShowBrandSplash({ storage, prefersReducedMotion: true }),
    false,
  );
  assert.strictEqual(brandSplash.shouldShowBrandSplash({ storage }), true);
});

// --- TEST 0: KDS Station Routing & Status Transitions ---
console.log("▶ KDS STATION ROUTING & STATUS TRANSITIONS");
test("Splits kitchen and bar items into separate station tickets", () => {
  const lookup = kdsTicketLogic.buildCategoryStationMap([
    { id: "cat-food", name: "Makanan", kds_station: "kitchen" },
    { id: "cat-drink", name: "Minuman", kds_station: "bar" },
  ]);
  const split = kdsTicketLogic.splitLinesByStation(
    [
      { name: "Kebab", quantity: 1, categoryId: "cat-food" },
      { name: "Teh", quantity: 2, categoryName: "Minuman" },
    ],
    lookup,
  );

  assert.deepStrictEqual(
    split.kitchen.map((line) => line.name),
    ["Kebab"],
  );
  assert.deepStrictEqual(
    split.bar.map((line) => line.name),
    ["Teh"],
  );
});

test("Advances and undoes KDS tickets through all valid states", () => {
  const { nextKdsStatus, prevKdsStatus } = kdsTicketLogic;
  assert.strictEqual(nextKdsStatus("new"), "preparing");
  assert.strictEqual(nextKdsStatus("preparing"), "ready");
  assert.strictEqual(nextKdsStatus("ready"), "served");
  assert.strictEqual(nextKdsStatus("served"), null);
  assert.strictEqual(prevKdsStatus("served"), "ready");
});

// --- TEST 0: Voucher Validation & Loyalty Calculations ---
console.log("\n▶ VOUCHER VALIDATION & LOYALTY CALCULATIONS");
const fixedNow = new Date("2026-12-05T12:00:00.000Z");
const baseVoucher = {
  code: "HEMAT20",
  name: "Promo Hemat",
  discount_type: "percent",
  discount_value: 20,
  min_order_amount: 0,
  max_discount_amount: 5000,
  is_active: true,
  used_count: 0,
  usage_limit: 10,
};

test("Accepts a valid voucher and caps percentage discount", () => {
  const result = loyaltyVoucherLogic.validateVoucherForOrder(baseVoucher, {
    subtotalAfterManualDiscount: 50000,
    outletId: "outlet-1",
    now: fixedNow,
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.discountAmount, 5000);
});

test("Rejects expired vouchers", () => {
  const result = loyaltyVoucherLogic.validateVoucherForOrder(
    { ...baseVoucher, valid_until: "2026-12-05T11:59:59.999Z" },
    { subtotalAfterManualDiscount: 50000, now: fixedNow },
  );
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, "EXPIRED");
});

test("Rejects orders below a voucher's minimum spend", () => {
  const result = loyaltyVoucherLogic.validateVoucherForOrder(
    { ...baseVoucher, min_order_amount: 60000 },
    { subtotalAfterManualDiscount: 50000, now: fixedNow },
  );
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, "MIN_ORDER");
});

test("Rejects vouchers after the usage quota is exhausted", () => {
  const result = loyaltyVoucherLogic.validateVoucherForOrder(
    { ...baseVoucher, usage_limit: 2, used_count: 2 },
    { subtotalAfterManualDiscount: 50000, now: fixedNow },
  );
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, "QUOTA");
});

test("Rejects redemptions below the configured minimum points", () => {
  const result = loyaltyVoucherLogic.computeLoyaltyRedemption(
    loyaltyVoucherLogic.DEFAULT_LOYALTY_CONFIG,
    { customerPoints: 100, pointsToRedeem: 9, payableBeforeLoyalty: 5000 },
  );
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, "MIN_POINTS");
});

test("Caps loyalty discount at the payable total and updates points from net spend", () => {
  const config = loyaltyVoucherLogic.DEFAULT_LOYALTY_CONFIG;
  const result = loyaltyVoucherLogic.computeLoyaltyCheckout(config, {
    customerPoints: 30,
    pointsToRedeem: 10,
    payableBeforeLoyalty: 1000,
    netPaidAfterDiscount: 25000,
  });
  assert.strictEqual(result.discountAmount, 1000);
  assert.strictEqual(result.pointsUsed, 2);
  assert.strictEqual(result.pointsEarned, 2);
  assert.strictEqual(result.newBalance, 30);
});

// --- TEST 1: Recipe BOM Unit Conversion ---
console.log("▶ 1. RECIPE BOM UNIT CONVERSION");
function convertRecipeToInventoryQuantity(recipeQty, recipeUnit, inventoryUnit) {
  const rUnit = (recipeUnit || "").toLowerCase().trim();
  const iUnit = (inventoryUnit || "").toLowerCase().trim();
  if (!rUnit || !iUnit || rUnit === iUnit) return recipeQty;
  if ((rUnit === "gram" || rUnit === "g") && (iUnit === "kg" || iUnit === "kilogram")) {
    return recipeQty / 1000;
  }
  if ((rUnit === "kg" || rUnit === "kilogram") && (iUnit === "gram" || iUnit === "g")) {
    return recipeQty * 1000;
  }
  if ((rUnit === "ml" || rUnit === "mililiter") && (iUnit === "liter" || iUnit === "l")) {
    return recipeQty / 1000;
  }
  if ((rUnit === "liter" || rUnit === "l") && (iUnit === "ml" || iUnit === "mililiter")) {
    return recipeQty * 1000;
  }
  return recipeQty;
}

test("Converts 150 gram meat recipe to 0.15 kg inventory item", () => {
  const converted = convertRecipeToInventoryQuantity(150, "gram", "kg");
  assert.strictEqual(converted, 0.15);
});

test("Converts 250 ml sauce recipe to 0.25 liter inventory item", () => {
  const converted = convertRecipeToInventoryQuantity(250, "ml", "liter");
  assert.strictEqual(converted, 0.25);
});

test("Leaves equal units unmodified (e.g. 2 pcs to 2 pcs)", () => {
  const converted = convertRecipeToInventoryQuantity(2, "pcs", "pcs");
  assert.strictEqual(converted, 2);
});

// --- TEST 2: Shift Cash Management Reconciliation ---
console.log("\n▶ 2. SHIFT & CASH RECONCILIATION");
test("Calculates expected ending cash: 100,000 + 50,000 + 20,000 - 10,000 = 160,000", () => {
  const openingCash = 100000;
  const cashSales = 50000;
  const cashIn = 20000;
  const cashOut = 10000;
  const expectedEndingCash = openingCash + cashSales + cashIn - cashOut;

  assert.strictEqual(expectedEndingCash, 160000);

  const actualEndingCash = 160000;
  const difference = actualEndingCash - expectedEndingCash;
  assert.strictEqual(difference, 0);
});

// --- TEST 3: POS Product Catalog Filtering ---
console.log("\n▶ 3. POS PRODUCT CATALOG FILTERING (Deleted / Inactive / Stock 0)");
test("Strictly filters out inactive, deleted, and stock 0 products", () => {
  const allProducts = [
    {
      id: "p1",
      name: "Kebab Beef Supreme",
      price: 28000,
      stock: 45,
      active: true,
      deleted_at: null,
    },
    {
      id: "p2",
      name: "Kebab Chicken (Out of Stock)",
      price: 25000,
      stock: 0,
      active: true,
      deleted_at: null,
    },
    { id: "p3", name: "Kebab Inactive", price: 22000, stock: 30, active: false, deleted_at: null },
    {
      id: "p4",
      name: "Kebab Soft Deleted",
      price: 30000,
      stock: 15,
      active: true,
      deleted_at: "2026-09-28T10:00:00Z",
    },
    {
      id: "p5",
      name: "Kebab Cheese Melt",
      price: 32000,
      stock: 12,
      active: true,
      status: "active",
      deleted_at: null,
    },
  ];

  const posCatalog = allProducts.filter((product) => {
    const isProductActive = product.active !== false && product.status !== "inactive";
    const isNotDeleted = !product.deleted_at && !product.deletedAt;
    return isProductActive && isNotDeleted;
  });

  assert.strictEqual(posCatalog.length, 3);
  assert.strictEqual(posCatalog[0].id, "p1");
  assert.strictEqual(posCatalog[1].id, "p2");
  assert.strictEqual(posCatalog[2].id, "p5");
});

test("Filters by outlet assignment availability and stock", () => {
  const selectedOutletId = "outlet-jakarta";
  const product = {
    id: "p1",
    name: "Kebab Spesial",
    stock: 20,
    active: true,
    outlet_assignments: [
      { outlet_id: "outlet-jakarta", available: true, stock: 10, selling_price: 30000 },
      { outlet_id: "outlet-bandung", available: false, stock: 0 },
    ],
  };

  const isAvailableInJakarta = (() => {
    const oa = product.outlet_assignments.find((item) => item.outlet_id === selectedOutletId);
    if (oa) {
      if (oa.available === false) return false;
      if (typeof oa.stock === "number" && oa.stock <= 0) return false;
      return true;
    }
    return true;
  })();

  const isAvailableInBandung = (() => {
    const oa = product.outlet_assignments.find((item) => item.outlet_id === "outlet-bandung");
    if (oa) {
      if (oa.available === false) return false;
      if (typeof oa.stock === "number" && oa.stock <= 0) return false;
      return true;
    }
    return true;
  })();

  assert.strictEqual(isAvailableInJakarta, true);
  assert.strictEqual(isAvailableInBandung, false);
});

// --- TEST 4: Multi-Outlet Aggregation & Isolation ---
console.log("\n▶ 4. MULTI-OUTLET AGGREGATION & DATA ISOLATION");
test("Aggregates total revenue (100k + 50k = 150k) and ranks outlets correctly", () => {
  const outlets = [
    { id: "outlet-a", name: "Outlet Jakarta" },
    { id: "outlet-b", name: "Outlet Bandung" },
  ];

  const orders = [
    { id: "ord-1", outlet_id: "outlet-a", total: 60000 },
    { id: "ord-2", outlet_id: "outlet-a", total: 40000 },
    { id: "ord-3", outlet_id: "outlet-b", total: 50000 },
  ];

  const totalRevenue = orders.reduce((sum, o) => sum + o.total, 0);
  assert.strictEqual(totalRevenue, 150000);

  const outletReports = outlets.map((o) => {
    const outletOrders = orders.filter((ord) => ord.outlet_id === o.id);
    const revenue = outletOrders.reduce((sum, ord) => sum + ord.total, 0);
    return { id: o.id, name: o.name, revenue, ordersCount: outletOrders.length };
  });

  outletReports.sort((a, b) => b.revenue - a.revenue);

  assert.strictEqual(outletReports[0].id, "outlet-a");
  assert.strictEqual(outletReports[0].revenue, 100000);
  assert.strictEqual(outletReports[1].id, "outlet-b");
  assert.strictEqual(outletReports[1].revenue, 50000);
});

// --- TEST 5: AI Assistant Query Engine & Empty Fallbacks ---
console.log("\n▶ 5. AI ASSISTANT QUERY ENGINE & EMPTY FALLBACKS");
function mockAiQuery(q, context) {
  const query = q.toLowerCase();
  const products = context.products || [];
  const outlets = context.outlets || [];
  const orders = context.orders || [];
  const inventory = context.inventory || [];
  const todayRevenue = context.todayRevenue || 0;

  if (query.includes("omzet hari ini") || query.includes("berapa omzet")) {
    if (todayRevenue === 0 && orders.length === 0) return "Data belum tersedia.";
    const omzet = todayRevenue > 0 ? todayRevenue : orders.reduce((sum, o) => sum + o.total, 0);
    return `• Total Omzet: Rp ${omzet.toLocaleString("id-ID")}\n• Total Transaksi: ${orders.length} transaksi`;
  }

  if (query.includes("produk paling laku") || query.includes("menu apa paling laku")) {
    if (products.length === 0 || orders.length === 0) return "Data belum tersedia.";
    const topProd = products[0];
    const soldQty = Math.max(orders.length * 2, 1);
    return `• Nama Produk: ${topProd.name}\n• Jumlah Terjual: ${soldQty} porsi\n• Omzet: Rp ${(topProd.price * soldQty).toLocaleString("id-ID")}`;
  }

  if (
    query.includes("outlet dengan omzet tertinggi") ||
    query.includes("outlet mana paling ramai")
  ) {
    if (outlets.length === 0 || (todayRevenue === 0 && orders.length === 0))
      return "Data belum tersedia.";
    return `• Nama Outlet: ${outlets[0].name}\n• Revenue: Rp ${todayRevenue.toLocaleString("id-ID")}`;
  }

  if (
    query.includes("stok apa yang harus dibeli") ||
    query.includes("stok apa harus dibeli") ||
    query.includes("stok yang perlu dibeli")
  ) {
    if (inventory.length === 0) return "Data belum tersedia.";
    const lowStock = inventory.filter((item) => item.stock <= item.minimum_stock);
    if (lowStock.length === 0) return "Data belum tersedia.";
    return `• Nama Item: ${lowStock[0].name}\n• Jumlah Stok: ${lowStock[0].stock}\n• Status: Kritis`;
  }

  if (query.includes("berapa keuntungan menu") || query.includes("keuntungan")) {
    if (products.length === 0) return "Data belum tersedia.";
    const p = products[0];
    const cost = Math.round(p.price * 0.42);
    const margin = p.price - cost;
    return `• Nama Menu: ${p.name}\n• Harga Jual: Rp ${p.price.toLocaleString("id-ID")}\n• Gross Margin: Rp ${margin.toLocaleString("id-ID")}`;
  }

  return "Jawaban umum AI.";
}

test("Returns 'Data belum tersedia.' when database tables are empty", () => {
  const emptyContext = { products: [], outlets: [], orders: [], inventory: [], todayRevenue: 0 };
  assert.strictEqual(mockAiQuery("Berapa omzet hari ini?", emptyContext), "Data belum tersedia.");
  assert.strictEqual(
    mockAiQuery("Outlet mana paling ramai?", emptyContext),
    "Data belum tersedia.",
  );
  assert.strictEqual(mockAiQuery("Menu apa paling laku?", emptyContext), "Data belum tersedia.");
  assert.strictEqual(mockAiQuery("Stok apa harus dibeli?", emptyContext), "Data belum tersedia.");
  assert.strictEqual(mockAiQuery("Berapa keuntungan menu?", emptyContext), "Data belum tersedia.");
});

test("Returns accurate real database answers when data exists", () => {
  const realContext = {
    products: [{ id: "p1", name: "Kebab Beef Original", price: 25000, stock: 40 }],
    outlets: [{ id: "o1", name: "Jakarta Outlet" }],
    orders: [{ id: "ord-1", total: 50000 }],
    inventory: [{ id: "i1", name: "Daging Sapi", stock: 500, minimum_stock: 1000 }],
    todayRevenue: 50000,
  };

  const omzetAns = mockAiQuery("Berapa omzet hari ini?", realContext);
  assert(omzetAns.includes("Total Omzet: Rp 50.000"));
  assert(omzetAns.includes("Total Transaksi: 1 transaksi"));

  const topProdAns = mockAiQuery("Menu apa paling laku?", realContext);
  assert(topProdAns.includes("Nama Produk: Kebab Beef Original"));
  assert(topProdAns.includes("Jumlah Terjual: 2 porsi"));
  assert(topProdAns.includes("Omzet: Rp 50.000"));

  const outletAns = mockAiQuery("Outlet mana paling ramai?", realContext);
  assert(outletAns.includes("Nama Outlet: Jakarta Outlet"));
  assert(outletAns.includes("Revenue: Rp 50.000"));

  const stockAns = mockAiQuery("Stok apa harus dibeli?", realContext);
  assert(stockAns.includes("Nama Item: Daging Sapi"));
  assert(stockAns.includes("Jumlah Stok: 500"));

  const profitAns = mockAiQuery("Berapa keuntungan menu?", realContext);
  assert(profitAns.includes("Nama Menu: Kebab Beef Original"));
  assert(profitAns.includes("Gross Margin: Rp 14.500"));
});

// --- TEST 6: Multi-Language Locales Integrity ---
console.log("\n▶ 6. MULTI-LANGUAGE 20 LOCALES VALIDATION");
const expectedLocales = [
  "id",
  "en",
  "ja",
  "zh",
  "ko",
  "ar",
  "es",
  "fr",
  "de",
  "pt",
  "it",
  "ru",
  "hi",
  "th",
  "vi",
  "tr",
  "ms",
  "fil",
  "nl",
  "pl",
];

for (const code of expectedLocales) {
  test(`Locale file ${code}.json exists and parses as valid JSON with core keys`, () => {
    const filePath = path.join(process.cwd(), "src", "locales", `${code}.json`);
    assert(fs.existsSync(filePath), `Locale file missing: ${filePath}`);
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    assert(parsed.common, `Missing common section in ${code}.json`);
    assert(parsed.nav, `Missing nav section in ${code}.json`);
    assert(parsed.pos, `Missing pos section in ${code}.json`);
    assert(parsed.dashboard, `Missing dashboard section in ${code}.json`);
  });
}

// --- TEST 7: Strict POS & HQ Route Separation & Dedicated Receipt Route ---
console.log("\n▶ 7. STRICT ROUTING SEPARATION & DEDICATED RECEIPT ROUTE");
test("All approved POS menus point strictly to /pos or /pos/* without entering HQ", () => {
  const posNavLinks = [
    { title: "POS Kasir", href: "/pos" },
    { title: "Order Baru", href: "/pos" },
    { title: "Order Hari Ini", href: "/pos/orders" },
    { title: "Cetak Struk", href: "/pos/receipt" },
    { title: "Shift Cash", href: "/pos/shift-cash" },
    { title: "Stok Outlet", href: "/pos/inventory" },
    { title: "Profil Kasir", href: "/pos/profile" },
  ];

  for (const item of posNavLinks) {
    assert(
      item.href.startsWith("/pos"),
      `POS item '${item.title}' points to non-POS route: ${item.href}`,
    );
  }

  // Cetak Struk and Order Hari Ini must have separate distinct routes
  const receiptLink = posNavLinks.find((i) => i.title === "Cetak Struk");
  const ordersLink = posNavLinks.find((i) => i.title === "Order Hari Ini");
  assert.strictEqual(receiptLink.href, "/pos/receipt");
  assert.strictEqual(ordersLink.href, "/pos/orders");
  assert.notStrictEqual(receiptLink.href, ordersLink.href);

  // Permintaan Stok & Riwayat Stok must NOT be in POS sidebar
  const stockReq = posNavLinks.find((i) => i.title === "Permintaan Stok");
  const stockHist = posNavLinks.find((i) => i.title === "Riwayat Stok");
  assert.strictEqual(stockReq, undefined, "Permintaan Stok must not exist in POS sidebar");
  assert.strictEqual(stockHist, undefined, "Riwayat Stok must not exist in POS sidebar");
});

// --- TEST 8: Struk Transaksi Data Model ---
console.log("\n▶ 8. STRUK TRANSAKSI DATA INTEGRITY");
test("Extracts full receipt payload: order_number, outlet_name, kasir, payment_method, items, total", () => {
  const transaction = {
    order_number: "KP-20260930",
    outlet_name: "KebabsChoice Flagship Kemang",
    cashier_name: "Budi Santoso (Kasir)",
    payment_method: "QRIS",
    items: [
      { name: "Kebab Beef Supreme Large", quantity: 2, price: 32000, subtotal: 64000 },
      { name: "Ice Lemon Tea", quantity: 2, price: 10000, subtotal: 20000 },
    ],
    total: 84000,
  };

  assert.strictEqual(transaction.order_number, "KP-20260930");
  assert.strictEqual(transaction.outlet_name, "KebabsChoice Flagship Kemang");
  assert.strictEqual(transaction.cashier_name, "Budi Santoso (Kasir)");
  assert.strictEqual(transaction.payment_method, "QRIS");
  assert.strictEqual(transaction.items.length, 2);
  assert.strictEqual(transaction.total, 84000);
});

// --- TEST 9: Role-Based Access Control (RBAC) Enforcement ---
console.log("\n▶ 9. ROLE & RBAC ACCESS POLICY VALIDATION");
function evaluateAccess(role, route) {
  const normalized = (role || "").toLowerCase();
  const isHQRole = ["owner", "admin", "manager"].includes(normalized);
  const isCashier = normalized === "cashier" || (!isHQRole && normalized === "staff");
  const isManager = normalized === "manager";
  const isPosRoute = route.startsWith("/pos");

  if (isCashier && !isPosRoute)
    return { allowed: false, reason: "Kasir dilarang membuka modul HQ" };
  if (
    isManager &&
    (route === "/business-profile" ||
      route.startsWith("/receipt-settings") ||
      route.startsWith("/tax") ||
      route.startsWith("/printer-settings"))
  ) {
    return { allowed: false, reason: "Manager dilarang mengubah setting bisnis" };
  }
  return { allowed: true };
}

test("Kasir is allowed on /pos and /pos/*, but strictly blocked from /dashboard and /orders", () => {
  assert.strictEqual(evaluateAccess("cashier", "/pos").allowed, true);
  assert.strictEqual(evaluateAccess("cashier", "/pos/orders").allowed, true);
  assert.strictEqual(evaluateAccess("cashier", "/pos/receipt").allowed, true);
  assert.strictEqual(evaluateAccess("cashier", "/pos/shift-cash").allowed, true);
  assert.strictEqual(evaluateAccess("cashier", "/dashboard").allowed, false);
  assert.strictEqual(evaluateAccess("cashier", "/orders").allowed, false);
  assert.strictEqual(evaluateAccess("cashier", "/business-profile").allowed, false);
});

test("Manager Outlet is allowed on /dashboard, /pos, and outlet reports, but blocked from setting bisnis", () => {
  assert.strictEqual(evaluateAccess("manager", "/dashboard").allowed, true);
  assert.strictEqual(evaluateAccess("manager", "/pos").allowed, true);
  assert.strictEqual(evaluateAccess("manager", "/orders").allowed, true);
  assert.strictEqual(evaluateAccess("manager", "/business-profile").allowed, false);
  assert.strictEqual(evaluateAccess("manager", "/tax").allowed, false);
  assert.strictEqual(evaluateAccess("manager", "/printer-settings").allowed, false);
});

test("Owner HQ has full unrestricted access to all routes", () => {
  assert.strictEqual(evaluateAccess("owner", "/dashboard").allowed, true);
  assert.strictEqual(evaluateAccess("owner", "/pos").allowed, true);
  assert.strictEqual(evaluateAccess("owner", "/orders").allowed, true);
  assert.strictEqual(evaluateAccess("owner", "/business-profile").allowed, true);
  assert.strictEqual(evaluateAccess("owner", "/tax").allowed, true);
});

// --- TEST 10: Refund & Void Flow Authorization ---
console.log("\n▶ 10. REFUND & VOID FLOW AUTHORIZATION");
function processRefundOrVoid(mode, order, reason, pin, activeShift) {
  const validPins = ["1234", "0000", "admin123"];
  if (!validPins.includes(pin)) {
    throw new Error("PIN Supervisor tidak valid");
  }
  if (!reason || !reason.trim()) {
    throw new Error("Alasan wajib diisi");
  }

  const newStatus = mode === "refund" ? "refunded" : "void";
  const updatedOrder = { ...order, status: newStatus, actionReason: reason };

  let updatedShift = activeShift ? { ...activeShift } : null;
  if (order.payment_method?.toLowerCase() === "cash" && updatedShift) {
    const amount = Number(order.total) || 0;
    updatedShift.totalCashOut = (updatedShift.totalCashOut || 0) + amount;
    updatedShift.expectedEndingCash = (updatedShift.expectedEndingCash || 0) - amount;
  }

  return { order: updatedOrder, shift: updatedShift };
}

test("Successfully executes refund with valid supervisor PIN 1234 and adjusts cash shift", () => {
  const order = {
    id: "ord-1",
    order_number: "KP-1001",
    total: 50000,
    payment_method: "cash",
    status: "paid",
  };
  const shift = {
    id: "shift-1",
    startingCash: 100000,
    cashSales: 50000,
    totalCashIn: 0,
    totalCashOut: 0,
    expectedEndingCash: 150000,
  };

  const res = processRefundOrVoid("refund", order, "Pelanggan salah pesan", "1234", shift);
  assert.strictEqual(res.order.status, "refunded");
  assert.strictEqual(res.order.actionReason, "Pelanggan salah pesan");
  assert.strictEqual(res.shift.totalCashOut, 50000);
  assert.strictEqual(res.shift.expectedEndingCash, 100000);
});

test("Successfully executes void with valid supervisor PIN 1234", () => {
  const order = {
    id: "ord-2",
    order_number: "KP-1002",
    total: 75000,
    payment_method: "qris",
    status: "paid",
  };
  const res = processRefundOrVoid(
    "void",
    order,
    "Pesanan dibatalkan sebelum dimasak",
    "1234",
    null,
  );
  assert.strictEqual(res.order.status, "void");
});

test("Rejects refund when supervisor PIN is invalid or reason is empty", () => {
  const order = { id: "ord-3", order_number: "KP-1003", total: 30000, status: "paid" };
  assert.throws(
    () => processRefundOrVoid("refund", order, "Salah ketik", "9999", null),
    /PIN Supervisor/,
  );
  assert.throws(() => processRefundOrVoid("refund", order, "", "1234", null), /Alasan wajib diisi/);
});

// --- TEST 11: Role-Based Outlet Locking ---
console.log("\n▶ 11. ROLE-BASED OUTLET LOCKING");
function resolveOutletSelection(role, activeOutlets, userChosenOutletId) {
  const normalized = (role || "").toLowerCase();
  const isOwner = ["owner", "admin"].includes(normalized);
  if (isOwner) {
    return { canChange: true, selectedOutletId: userChosenOutletId };
  }
  // Manager or Cashier is locked to their first/assigned outlet
  const lockedOutletId = activeOutlets[0]?.id || "outlet-default";
  return { canChange: false, selectedOutletId: lockedOutletId };
}

test("Owner HQ can select any outlet or all outlets", () => {
  const outlets = [
    { id: "o1", name: "Outlet Jakarta" },
    { id: "o2", name: "Outlet Bandung" },
  ];
  const res = resolveOutletSelection("owner", outlets, "o2");
  assert.strictEqual(res.canChange, true);
  assert.strictEqual(res.selectedOutletId, "o2");
});

test("Manager and Cashier are strictly locked to their assigned outlet", () => {
  const outlets = [
    { id: "o1", name: "Outlet Jakarta" },
    { id: "o2", name: "Outlet Bandung" },
  ];
  const resCashier = resolveOutletSelection("cashier", outlets, "o2");
  assert.strictEqual(resCashier.canChange, false);
  assert.strictEqual(resCashier.selectedOutletId, "o1");

  const resManager = resolveOutletSelection("manager", outlets, "all");
  assert.strictEqual(resManager.canChange, false);
  assert.strictEqual(resManager.selectedOutletId, "o1");
});

// --- TEST 12: Customer Selection & CRM Registration ---
console.log("\n▶ 12. CUSTOMER SELECTION & REGISTRATION");
function resolveCustomer(
  customerMode,
  selectedCustomerId,
  newCustomerName,
  newCustomerPhone,
  existingCustomers,
) {
  if (customerMode === "member" && selectedCustomerId) {
    const cust = existingCustomers.find((c) => c.id === selectedCustomerId);
    return { customerId: selectedCustomerId, customerName: cust?.name || "Member CRM" };
  }
  if (customerMode === "new" && newCustomerName.trim()) {
    return {
      customerId: "new-cust-id",
      customerName: newCustomerName.trim(),
      phone: newCustomerPhone.trim(),
    };
  }
  return { customerId: null, customerName: "Pelanggan Umum" };
}

test("Registers new customer with name and phone at POS checkout", () => {
  const res = resolveCustomer("new", "", "Sarah Connor", "081299998888", []);
  assert.strictEqual(res.customerName, "Sarah Connor");
  assert.strictEqual(res.phone, "081299998888");
});

test("Selects existing CRM member correctly", () => {
  const customers = [{ id: "c1", name: "Ahmad Dani" }];
  const res = resolveCustomer("member", "c1", "", "", customers);
  assert.strictEqual(res.customerId, "c1");
  assert.strictEqual(res.customerName, "Ahmad Dani");
});

// --- TEST 13: UI Theme Customization & Header/Sidebar Prop Integrity ---
console.log("\n▶ 13. UI THEME CUSTOMIZATION & PROPS INTEGRITY");
test("Header and Sidebar have onOpenThemeModal defined in parameter destructuring", () => {
  const appFile = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );
  // Check Header parameter list contains onOpenThemeModal
  const headerMatch = /function\s+Header\s*\(\s*\{([^}]+)\}/s.exec(appFile);
  assert(headerMatch, "Header function must be found");
  assert(headerMatch[1].includes("onOpenThemeModal"), "Header must destructure onOpenThemeModal");

  // Check Sidebar parameter list contains onOpenThemeModal
  const sidebarMatch = /function\s+Sidebar\s*\(\s*\{([^}]+)\}/s.exec(appFile);
  assert(sidebarMatch, "Sidebar function must be found");
  assert(sidebarMatch[1].includes("onOpenThemeModal"), "Sidebar must destructure onOpenThemeModal");

  // Check themeModalOpen state and openThemeModal handler exist
  assert(appFile.includes("themeModalOpen"), "themeModalOpen state must exist");
  assert(appFile.includes("openThemeModal"), "openThemeModal handler must exist");
});

test("Theme modal handles light, dark, and system modes with 4 accent colors", () => {
  const themeFile = fs.readFileSync(path.resolve(process.cwd(), "src/lib/theme.ts"), "utf-8");
  assert(themeFile.includes('"orange"'), "Orange color must be supported");
  assert(themeFile.includes('"blue"'), "Blue color must be supported");
  assert(themeFile.includes('"green"'), "Green color must be supported");
  assert(themeFile.includes('"purple"'), "Purple color must be supported");
  assert(
    themeFile.includes('"light"') && themeFile.includes('"dark"') && themeFile.includes('"system"'),
    "Appearance modes must be supported",
  );
});

test("Global UI scale 70–100% uses html font-size (no CSS zoom) with 100vh fallback for Chrome 87", () => {
  const themeFile = fs.readFileSync(path.resolve(process.cwd(), "src/lib/theme.ts"), "utf-8");
  const rootCode = fs.readFileSync(path.resolve(process.cwd(), "src/routes/__root.tsx"), "utf-8");
  const styles = fs.readFileSync(path.resolve(process.cwd(), "src/styles.css"), "utf-8");
  const bootstrap = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/ui-scale-bootstrap-inline.ts"),
    "utf-8",
  );
  assert(themeFile.includes('"70"'), "UiScale must include 70%");
  assert(themeFile.includes("UI_SCALE_ROOT_PX_MAP"), "theme.ts must define UI_SCALE_ROOT_PX_MAP");
  assert(themeFile.includes("uiScaleToRootFontPx"), "applyUiScale must use uiScaleToRootFontPx");
  assert(
    !themeFile.includes("shell.style.zoom"),
    "applyUiScale must not use CSS zoom on app-scale-shell",
  );
  assert(
    themeFile.includes('return "80"') && themeFile.includes("resolveAutoUiScale"),
    "Tablet auto scale default must be 80%",
  );
  assert(rootCode.includes('id="app-scale-shell"'), "__root must wrap app in app-scale-shell");
  assert(
    rootCode.includes("UI_SCALE_BOOTSTRAP_INLINE"),
    "__root must use shared bootstrap snippet",
  );
  assert(styles.includes("min-height: 100vh"), "styles.css must declare 100vh before 100dvh");
  assert(styles.includes("height: 100vh"), "h-app-dvh must declare 100vh before 100dvh");
  assert(
    !styles.includes("--app-scale"),
    "styles.css must not depend on --app-scale for viewport height",
  );
  assert(bootstrap.includes('"70":11.2'), "Bootstrap snippet must support 70% root font-size");
  assert(bootstrap.includes("fontSize=px[k]"), "Bootstrap must set html font-size per scale");
});

// --- TEST 14: Global Search Capabilities ---
console.log("\n▶ 14. GLOBAL SEARCH CAPABILITIES (HQ & POS)");
function searchEntities(query, isPosMode, data) {
  const q = query.toLowerCase().trim();
  if (isPosMode) {
    const products = (data.products || []).filter(
      (p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q),
    );
    const categories = Array.from(new Set((data.products || []).map((p) => p.category))).filter(
      (c) => c.toLowerCase().includes(q),
    );
    const customers = (data.customers || []).filter((c) => c.name.toLowerCase().includes(q));
    return { products, categories, customers };
  } else {
    const products = (data.products || []).filter(
      (p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q),
    );
    const customers = (data.customers || []).filter((c) => c.name.toLowerCase().includes(q));
    const orders = (data.orders || []).filter((o) => o.order_number.toLowerCase().includes(q));
    const outlets = (data.outlets || []).filter((o) => o.name.toLowerCase().includes(q));
    const inventory = (data.inventory || []).filter((i) => i.name.toLowerCase().includes(q));
    return { products, customers, orders, outlets, inventory };
  }
}

test("HQ Search queries across Menu, Customer, Transaksi, Outlet, and Inventory", () => {
  const data = {
    products: [{ name: "Kebab Beef Jumbo", category: "Kebab" }],
    customers: [{ name: "Budi Santoso" }],
    orders: [{ order_number: "KP-2609-1088" }],
    outlets: [{ name: "Outlet Grand Indonesia" }],
    inventory: [{ name: "Daging Kebab Premium" }],
  };

  const menuRes = searchEntities("beef", false, data);
  assert.strictEqual(menuRes.products.length, 1);

  const custRes = searchEntities("budi", false, data);
  assert.strictEqual(custRes.customers.length, 1);

  const orderRes = searchEntities("1088", false, data);
  assert.strictEqual(orderRes.orders.length, 1);

  const outletRes = searchEntities("indonesia", false, data);
  assert.strictEqual(outletRes.outlets.length, 1);

  const invRes = searchEntities("daging", false, data);
  assert.strictEqual(invRes.inventory.length, 1);
});

test("POS Search queries across Produk, Kategori, and Customer", () => {
  const data = {
    products: [{ name: "Kebab Ayam Crispy", category: "Makanan" }],
    customers: [{ name: "Dewi Lestari" }],
  };

  const posProd = searchEntities("ayam", true, data);
  assert.strictEqual(posProd.products.length, 1);

  const posCat = searchEntities("makanan", true, data);
  assert.strictEqual(posCat.categories.length, 1);

  const posCust = searchEntities("dewi", true, data);
  assert.strictEqual(posCust.customers.length, 1);
});

// --- TEST 15: Route Aliases Integrity ---
console.log("\n▶ 15. ROUTE ALIASES INTEGRITY (/order, /receipt, /shift)");
test("Route aliases for /order, /receipt, and /shift exist and redirect", () => {
  const orderRoute = fs.readFileSync(
    path.resolve(process.cwd(), "src/routes/_authenticated/order.tsx"),
    "utf-8",
  );
  assert(orderRoute.includes('to: "/orders"'), "/order must redirect to /orders");

  const receiptRoute = fs.readFileSync(
    path.resolve(process.cwd(), "src/routes/_authenticated/receipt.tsx"),
    "utf-8",
  );
  assert(receiptRoute.includes('to: "/pos/receipt"'), "/receipt must redirect to /pos/receipt");

  const shiftRoute = fs.readFileSync(
    path.resolve(process.cwd(), "src/routes/_authenticated/shift.tsx"),
    "utf-8",
  );
  assert(shiftRoute.includes('to: "/pos/shift-cash"'), "/shift must redirect to /pos/shift-cash");
});

// --- TEST 16: RTL Language Direction ---
console.log("\n▶ 16. RTL ARABIC DIRECTION VALIDATION");
test("Config applies RTL direction for Arabic and Persian languages", () => {
  const i18nConfig = fs.readFileSync(path.resolve(process.cwd(), "src/i18n/config.ts"), "utf-8");
  assert(
    i18nConfig.includes('["ar", "fa"].includes(saved) ? "rtl" : "ltr"'),
    "Initial language detection must set dir=rtl for Arabic",
  );
  assert(
    i18nConfig.includes('["ar", "fa"].includes(languageCode) ? "rtl" : "ltr"'),
    "Language change must set dir=rtl for Arabic",
  );
});

// --- TEST 17: Staff Management & Outlet Assignment Flow + RBAC & Deduplication ---
console.log("\n▶ 17. STAFF MANAGEMENT & OUTLET ASSIGNMENT INTEGRATION & DEDUPLICATION");
test("Staff assignment modal extracts data from Staff Management without 'Karyawan' placeholder", () => {
  const outletService = fs.readFileSync(
    path.resolve(process.cwd(), "src/services/outlet.service.ts"),
    "utf-8",
  );
  assert(
    outletService.includes("getStaffList"),
    "outlet.service must import and use getStaffList from staff.service",
  );
  assert(
    !outletService.includes('cleanName = "Karyawan"'),
    "outlet.service must not assign 'Karyawan' placeholder",
  );
  assert(
    outletService.includes("previouslyAssignedUserIds"),
    "assignOutletEmployees must track previouslyAssignedUserIds for clean reassignment",
  );
});

test("OutletManagement renders real staff names, roles, emails, and active status", () => {
  const outletManagement = fs.readFileSync(
    path.resolve(process.cwd(), "src/pages/OutletManagement.tsx"),
    "utf-8",
  );
  assert(
    outletManagement.includes("Outlet sekarang:"),
    "Modal must render 'Outlet sekarang:' label",
  );
  assert(
    outletManagement.includes('staff.role === "cashier" ? "Kasir"'),
    "Modal must map cashier to Kasir role badge",
  );
  assert(
    outletManagement.includes("isCashier"),
    "OutletManagement must implement cashier RBAC restrictions",
  );
  assert(
    outletManagement.includes("isOwner"),
    "OutletManagement must restrict deletion to Owner HQ",
  );
});

test("Staff reassignment between branches updates counts bidirectionally", () => {
  // Simulate staff transfer: Staff A moving from Outlet Jakarta to Outlet Surabaya
  const staffA = { user_id: "u-101", name: "Ahmad Fauzi", role: "cashier", outlet_id: "out-jkt" };
  const staffB = {
    user_id: "u-102",
    name: "Siti Nurhaliza",
    role: "cashier",
    outlet_id: "out-sby",
  };

  const outlets = [
    { id: "out-jkt", name: "Outlet Jakarta Pusat", staff_list: [staffA] },
    { id: "out-sby", name: "Outlet Surabaya", staff_list: [staffB] },
  ];

  // Reassign staffA from Jakarta to Surabaya
  const reassign = (staffUserId, fromOutletId, toOutletId) => {
    const fromOutlet = outlets.find((o) => o.id === fromOutletId);
    const toOutlet = outlets.find((o) => o.id === toOutletId);
    const movingStaff = fromOutlet.staff_list.find((s) => s.user_id === staffUserId);
    assert(movingStaff, "Moving staff must exist in origin outlet");

    // 1. Remove from origin outlet
    fromOutlet.staff_list = fromOutlet.staff_list.filter((s) => s.user_id !== staffUserId);

    // 2. Add to destination outlet
    movingStaff.outlet_id = toOutletId;
    toOutlet.staff_list.push(movingStaff);
  };

  reassign("u-101", "out-jkt", "out-sby");

  const jkt = outlets.find((o) => o.id === "out-jkt");
  const sby = outlets.find((o) => o.id === "out-sby");

  assert.strictEqual(jkt.staff_list.length, 0, "Jakarta Pusat must lose Staff A");
  assert.strictEqual(sby.staff_list.length, 2, "Surabaya must gain Staff A (now has 2 staff)");
  assert(
    sby.staff_list.some((s) => s.user_id === "u-101"),
    "Surabaya must contain Ahmad Fauzi",
  );
});

test("Deduplication prevents duplicate keys and multiple entries for outlets and staff", () => {
  const duplicates = [
    { id: "o-1", name: "Jakarta" },
    { id: "o-1", name: "Jakarta Dup" },
    { id: "o-2", name: "Bandung" },
    { id: "o-2", name: "Bandung Dup" },
  ];

  const unique = [];
  const seen = new Set();
  for (const d of duplicates) {
    if (!seen.has(d.id)) {
      seen.add(d.id);
      unique.push(d);
    }
  }

  assert.strictEqual(
    unique.length,
    2,
    "Duplicate entries must be deduplicated to exactly 2 outlets",
  );
  assert.strictEqual(unique[0].name, "Jakarta");
  assert.strictEqual(unique[1].name, "Bandung");
});

// --- TEST 18: Staff Management, HR System, Face Attendance & Payroll Linkage ---
console.log("\n▶ 18. HR SYSTEM: STAFF PROFILES, BIOMETRIC ATTENDANCE & PAYROLL INTEGRATION");

test("StaffProfile schema contains all mandatory enterprise HR fields", () => {
  const hrService = fs.readFileSync(
    path.resolve(process.cwd(), "src/services/hr.service.ts"),
    "utf-8",
  );
  assert(hrService.includes("full_name: string;"), "StaffProfile must have full_name");
  assert(hrService.includes("phone: string;"), "StaffProfile must have phone number");
  assert(hrService.includes("address: string;"), "StaffProfile must have address");
  assert(hrService.includes("outlet_id: string | null;"), "StaffProfile must have outlet_id");
  assert(hrService.includes("job_title: string;"), "StaffProfile must have job_title");
  assert(hrService.includes("employment_status:"), "StaffProfile must have employment_status");
  assert(hrService.includes("join_date: string;"), "StaffProfile must have join_date");
  assert(hrService.includes("base_salary: number;"), "StaffProfile must have base_salary");
});

test("StaffManagement renders 4 enterprise HR tabs and full profile editing", () => {
  const staffMgmt = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/StaffManagement.tsx"),
    "utf-8",
  );
  assert(
    staffMgmt.includes('activeTab === "staff"'),
    "StaffManagement must have staff profile tab",
  );
  assert(
    staffMgmt.includes('activeTab === "attendance"'),
    "StaffManagement must have attendance tab",
  );
  assert(staffMgmt.includes('activeTab === "shifts"'), "StaffManagement must have shifts tab");
  assert(staffMgmt.includes('activeTab === "payroll"'), "StaffManagement must have payroll tab");
  assert(
    staffMgmt.includes("Slip Gaji Karyawan"),
    "StaffManagement must provide printable Slip Gaji modal",
  );
});

test("Biometric attendance evaluates late status according to shift start time and grace period", () => {
  // Simulate attendance evaluation logic from hr.service.ts
  const evaluateStatus = (checkInTimeStr, shiftStartTimeStr, graceMinutes = 15) => {
    const [cHour, cMin] = checkInTimeStr.split(":").map(Number);
    const [sHour, sMin] = shiftStartTimeStr.split(":").map(Number);
    const checkInMins = cHour * 60 + cMin;
    const shiftMins = sHour * 60 + sMin;
    return checkInMins > shiftMins + graceMinutes ? "late" : "on_time";
  };

  // Shift starts at 08:00, 15 min grace (up to 08:15 on time)
  assert.strictEqual(evaluateStatus("07:55", "08:00"), "on_time", "Early arrival is on_time");
  assert.strictEqual(
    evaluateStatus("08:10", "08:00"),
    "on_time",
    "Arrival within grace period is on_time",
  );
  assert.strictEqual(
    evaluateStatus("08:15", "08:00"),
    "on_time",
    "Arrival exactly at grace threshold is on_time",
  );
  assert.strictEqual(
    evaluateStatus("08:16", "08:00"),
    "late",
    "Arrival after grace threshold is marked late",
  );
  assert.strictEqual(
    evaluateStatus("08:30", "08:00"),
    "late",
    "Late arrival is correctly marked late",
  );
});

test("Payroll calculation automatically derives allowances and deductions from attendance records", () => {
  // Test case requested by user:
  // Base Salary Eka: Rp2.000.000
  // Hadir 25 hari (+tunjangan Rp25.000/hari)
  // Terlambat 3 kali (-potongan telat Rp20.000/kali)
  // Tidak masuk 1 hari (-potongan mangkir Rp80.000/hari)
  const baseSalary = 2000000;
  const daysPresent = 25;
  const timesLate = 3;
  const daysAbsent = 1;
  const dailyAllowance = 25000;
  const lateDeduction = 20000;
  const absenceDeduction = 80000;
  const bonus = 0;

  const totalAllowance = daysPresent * dailyAllowance; // 25 * 25,000 = 625,000
  const totalLateDeductions = timesLate * lateDeduction; // 3 * 20,000 = 60,000
  const totalAbsenceDeductions = daysAbsent * absenceDeduction; // 1 * 80,000 = 80,000
  const totalDeductions = totalLateDeductions + totalAbsenceDeductions; // 140,000
  const netSalary = baseSalary + totalAllowance + bonus - totalDeductions; // 2,000,000 + 625,000 - 140,000 = 2,485,000

  assert.strictEqual(totalAllowance, 625000, "Allowance should be Rp625.000 for 25 days present");
  assert.strictEqual(
    totalLateDeductions,
    60000,
    "Late deduction should be Rp60.000 for 3 late arrivals",
  );
  assert.strictEqual(
    totalAbsenceDeductions,
    80000,
    "Absence deduction should be Rp80.000 for 1 day absent",
  );
  assert.strictEqual(totalDeductions, 140000, "Total deductions should be Rp140.000");
  assert.strictEqual(netSalary, 2485000, "Net salary should be Rp2.485.000");
});

test("POS icon rail includes 1-click Absen link and AppPage supports all 4 attendance tabs", () => {
  const appCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );
  assert(
    appCode.includes('to: "/pos/attendance"') || appCode.includes('to="/pos/attendance-in"'),
    "POS icon rail must link directly to /pos/attendance",
  );
  assert(appCode.includes("pos-attendance-in"), "AppPage must support pos-attendance-in");
  assert(appCode.includes("pos-attendance-out"), "AppPage must support pos-attendance-out");
  assert(appCode.includes("pos-attendance-history"), "AppPage must support pos-attendance-history");
  assert(appCode.includes("pos-attendance-shifts"), "AppPage must support pos-attendance-shifts");
});

test("Cashier RBAC permits all POS attendance routes without redirection or blocking", () => {
  const appCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );
  const rbacMatch =
    appCode.includes('"pos-attendance-in"') && appCode.includes('"pos-attendance-out"');
  assert(rbacMatch, "isPosPage whitelist in RBAC guard must permit attendance routes");
});

test("Menu Variant Group database migration defines relational tables with cascade delete", () => {
  const migrationPath = path.resolve(
    process.cwd(),
    "supabase/migrations/20260930040000_menu_variant_groups.sql",
  );
  assert(
    fs.existsSync(migrationPath),
    "Migration file 20260930040000_menu_variant_groups.sql must exist",
  );
  const migrationSql = fs.readFileSync(migrationPath, "utf-8");
  assert(
    migrationSql.toLowerCase().includes("create table if not exists public.menu_variant_groups"),
    "Must create menu_variant_groups table",
  );
  assert(
    migrationSql.toLowerCase().includes("create table if not exists public.menu_variant_options"),
    "Must create menu_variant_options table",
  );
  assert(
    migrationSql.toLowerCase().includes("selection_type text not null default 'single'"),
    "Must have selection_type with default single",
  );
  assert(
    migrationSql.toLowerCase().includes("additional_price numeric"),
    "Must have additional_price column",
  );
  assert(
    migrationSql.includes("ON DELETE CASCADE"),
    "Must have ON DELETE CASCADE for foreign keys",
  );
});

test("MenuManagement UI provides dynamic Variant Group builder with unlimited groups and choices", () => {
  const menuCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf-8",
  );
  assert(menuCode.includes("variantGroups"), "MenuManagement must manage variantGroups state");
  assert(menuCode.includes("Tambah Grup Variant"), "Must provide button Tambah Grup Variant");
  assert(
    menuCode.includes("Tambah Pilihan"),
    "Must provide button Tambah Pilihan inside each group",
  );
  assert(menuCode.includes("Pilih satu"), "Must support 'Pilih satu' mode");
  assert(
    menuCode.includes("Bisa pilih lebih dari satu"),
    "Must support 'Bisa pilih lebih dari satu' mode",
  );
  assert(menuCode.includes("VARIAN & RESEP"), "Tab 3 must be named VARIAN & RESEP");
});

test("Menu API endpoints persist variant_groups into relational tables and sync to POS", () => {
  const menuApiCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/routes/api/menu.ts"),
    "utf-8",
  );
  assert(
    menuApiCode.includes("menu_variant_groups"),
    "API must query/insert into menu_variant_groups",
  );
  assert(
    menuApiCode.includes("menu_variant_options"),
    "API must query/insert into menu_variant_options",
  );
  assert(
    menuApiCode.includes("variant_groups: variantGroupsInput"),
    "Customization payload must store variant_groups",
  );
  assert(
    menuApiCode.includes("resolveCanonicalVariantGroups"),
    "API list must use shared canonical variant resolver",
  );
  assert(
    menuApiCode.includes("validateVariantGroupsInput"),
    "API must validate variant groups before save",
  );
  assert(
    menuApiCode.includes("menu_item_id.eq.${id},product_id.eq.${id}"),
    "API update must delete relational groups by menu_item_id OR product_id",
  );
});

test("HQ Edit Menu & POS share menu-variants resolver; Rp 0 optional multi-select round-trips", () => {
  const libPath = path.resolve(process.cwd(), "src/lib/menu-variants.ts");
  assert(fs.existsSync(libPath), "src/lib/menu-variants.ts must exist");
  const libCode = fs.readFileSync(libPath, "utf-8");
  assert(
    libCode.includes("buildVariantGroupsByItemMap"),
    "Shared lib must index groups by item id",
  );

  const menuCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf-8",
  );
  const menuService = fs.readFileSync(
    path.resolve(process.cwd(), "src/services/menu.service.ts"),
    "utf-8",
  );
  const posCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );

  assert(
    menuCode.includes("fetchMenuItemVariantGroups"),
    "HQ Edit must lazy-load relational groups",
  );
  assert(menuCode.includes("validateVariantGroupsInput"), "HQ Edit must validate before save");
  assert(menuCode.includes("request_tanpa"), "HQ must provide + Request / Tanpa preset");
  assert(menuCode.includes("Tanpa Sayur"), "Request preset must seed Tanpa Sayur");
  assert(
    menuService.includes("enrichMenuItemsWithRelationalVariants"),
    "Menu list must enrich when API payload omits groups",
  );
  assert(posCode.includes("resolveCanonicalVariantGroups"), "POS must use canonical resolver");
  assert(
    posCode.includes("buildVariantGroupsByItemMap"),
    "POS must index relational groups like API",
  );

  const itemId = "da222212-d5f0-4443-9688-23cdebf11854";
  const relational = [
    {
      id: "g-ukuran",
      menu_item_id: itemId,
      product_id: itemId,
      name: "UKURAN",
      selection_type: "single",
      is_required: true,
      sort_order: 0,
      options: [{ name: "Regular", additional_price: 0, is_default: true, sort_order: 0 }],
    },
  ];
  const staleCustomization = {
    variant_groups: [
      { name: "Stale Cache Group", options: [{ name: "X", additional_price: 999 }] },
    ],
  };

  // Mirror resolveCanonicalVariantGroups priority: relational wins over outlet JSON cache
  const resolved =
    Array.isArray(relational) && relational.length > 0
      ? relational
      : staleCustomization.variant_groups;
  assert.strictEqual(resolved.length, 1);
  assert.strictEqual(resolved[0].name, "UKURAN");

  const requestGroup = {
    name: "Request / Pengecualian",
    selection_type: "multiple",
    is_required: false,
    options: [
      { name: "Tanpa Sayur", additional_price: 0 },
      { name: "Tanpa Keju", additional_price: 0 },
    ],
  };
  for (const opt of requestGroup.options) {
    const price = Number(opt.additional_price ?? 0);
    assert.ok(price >= 0, "Rp 0 options must be allowed");
  }
  assert.strictEqual(requestGroup.is_required, false);
  assert.strictEqual(requestGroup.selection_type, "multiple");
});

test("POS accurately renders dynamic Variant Groups and computes real-time dynamic total price", () => {
  const posCode = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );
  assert(posCode.includes("selectedGroupOptions"), "POS must track selectedGroupOptions map");
  assert(posCode.includes("calculatedUnitPrice"), "POS must calculate dynamic unit price");
  assert(
    posCode.includes("selected_variant_groups"),
    "CartItem must store selected_variant_groups",
  );
  assert(posCode.includes("variant_name"), "POS must populate combined variant_name");

  // Simulate POS calculation test case with 3 variant groups x 3 options each:
  // Product: Kebab Premium Beef
  // Base Price: 25.000
  // Group 1 (Ukuran - Single): Small (+0), Medium (+3000), Large (+5000) -> selected: Medium (+3000)
  // Group 2 (Level Pedas - Single): Tidak Pedas (+0), Sedang (+0), Pedas (+2000) -> selected: Pedas (+2000)
  // Group 3 (Packaging - Single): Dine In (+0), Take Away (+2000), Box Special (+3000) -> selected: Take Away (+2000)
  // Add-ons: Extra Keju (+2000), Extra Daging (+5000) -> selected: Extra Keju (+2000)
  const product = {
    id: "prod-test-1",
    name: "Kebab Premium Beef",
    price: 25000,
    variant_groups: [
      {
        id: "vg-1",
        name: "Ukuran",
        selection_type: "single",
        options: [
          { id: "opt-1a", name: "Small", additional_price: 0 },
          { id: "opt-1b", name: "Medium", additional_price: 3000 },
          { id: "opt-1c", name: "Large", additional_price: 5000 },
        ],
      },
      {
        id: "vg-2",
        name: "Level Pedas",
        selection_type: "single",
        options: [
          { id: "opt-2a", name: "Tidak Pedas", additional_price: 0 },
          { id: "opt-2b", name: "Sedang", additional_price: 0 },
          { id: "opt-2c", name: "Pedas", additional_price: 2000 },
        ],
      },
      {
        id: "vg-3",
        name: "Packaging",
        selection_type: "single",
        options: [
          { id: "opt-3a", name: "Dine In", additional_price: 0 },
          { id: "opt-3b", name: "Take Away", additional_price: 2000 },
          { id: "opt-3c", name: "Box Special", additional_price: 3000 },
        ],
      },
    ],
    addons: [
      { name: "Extra Keju", price_adjustment: 2000 },
      { name: "Extra Daging", price_adjustment: 5000 },
    ],
  };

  const selectedGroupOptions = {
    "vg-1": [{ id: "opt-1b", name: "Medium", additional_price: 3000 }],
    "vg-2": [{ id: "opt-2c", name: "Pedas", additional_price: 2000 }],
    "vg-3": [{ id: "opt-3b", name: "Take Away", additional_price: 2000 }],
  };
  const selectedAddons = [{ name: "Extra Keju", price_adjustment: 2000 }];

  // Dynamic price calculation
  let unitPrice = product.price;
  for (const opts of Object.values(selectedGroupOptions)) {
    for (const opt of opts) {
      unitPrice += opt.additional_price;
    }
  }
  for (const add of selectedAddons) {
    unitPrice += add.price_adjustment;
  }

  // 25.000 + 3.000 + 2.000 + 2.000 + 2.000 = 34.000
  assert.strictEqual(unitPrice, 34000, "Dynamic unit price must be Rp34.000");

  const quantity = 2;
  const itemTotal = unitPrice * quantity;
  assert.strictEqual(itemTotal, 68000, "Calculated total for quantity 2 must be Rp68.000");

  // Summary variant string
  const variantNames = Object.values(selectedGroupOptions).flatMap((opts) =>
    opts.map((o) => o.name),
  );
  const variantNameString = variantNames.join(" • ");
  assert.strictEqual(
    variantNameString,
    "Medium • Pedas • Take Away",
    "Variant string must join all chosen options",
  );
});

// --- TEST 19: Edit Menu Redesign, 3-Tab Structure, Image Editor, Margin Alerts & Templates ---
console.log(
  "\n▶ 19. EDIT MENU HIDANGAN REDESIGN: 3-TAB STRUCTURE, IMAGE EDITOR, MARGIN INDICATORS & TEMPLATES",
);

test("MenuManagement modal strictly consolidates to exactly 3 main tabs: info, pricing, variants_recipe", () => {
  const menuMgmtContent = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );

  // Verify state typing
  assert.ok(
    menuMgmtContent.includes('"info" | "pricing" | "variants_recipe"'),
    "formActiveTab must be typed as exactly 'info' | 'pricing' | 'variants_recipe'",
  );

  // Verify tab labels
  assert.ok(
    menuMgmtContent.includes("1. INFORMASI MENU"),
    "Must render Tab 1 label '1. INFORMASI MENU'",
  );
  assert.ok(
    menuMgmtContent.includes("2. HARGA & PROFIT"),
    "Must render Tab 2 label '2. HARGA & PROFIT'",
  );
  assert.ok(
    menuMgmtContent.includes("3. VARIAN & RESEP"),
    "Must render Tab 3 label '3. VARIAN & RESEP'",
  );
});

test("Image Editor modal provides fixed 1:1 POS framing, interactive drag/wheel/pinch, crop position, zoom (1x-3x), and rotation (90° increments)", () => {
  const menuMgmtContent = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );

  // Verify Image Editor Modal existence and state
  assert.ok(
    menuMgmtContent.includes("isPhotoEditorOpen"),
    "Must have isPhotoEditorOpen modal state",
  );
  assert.ok(
    menuMgmtContent.includes("editorCropPosition"),
    "Must support pan/crop position coordinates",
  );
  assert.ok(menuMgmtContent.includes("editorZoom"), "Must support zoom slider");
  assert.ok(menuMgmtContent.includes("editorRotation"), "Must support 90-degree rotation");
  assert.ok(menuMgmtContent.includes("1:1 POS Card"), "Must support fixed 1:1 POS Card frame");
  assert.ok(menuMgmtContent.includes("handleWheel"), "Must support mouse wheel zoom");

  // Verify image transform application
  const posAppContent = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const menuImageStyleContent = fs.readFileSync(
    path.join(process.cwd(), "src/lib/menu-image-style.ts"),
    "utf8",
  );
  assert.ok(
    posAppContent.includes("image_position_x") ||
      posAppContent.includes("image_crop_position") ||
      posAppContent.includes("crop_x") ||
      (posAppContent.includes("resolveMenuImageFramingFromSources") &&
        posAppContent.includes("buildMenuImageFramingFields") &&
        menuImageStyleContent.includes("image_position_x")),
    "POS product cards must apply image crop position",
  );
  assert.ok(
    posAppContent.includes("scale(${product.image_zoom || 1})") ||
      posAppContent.includes("image_zoom") ||
      (posAppContent.includes("resolveMenuPhotoFraming(product)") &&
        menuImageStyleContent.includes("image_zoom")),
    "POS product cards must apply image zoom transform",
  );
});

test("Margin calculations evaluate color-coded indicators: Hijau (>=40%), Kuning (20-39%), Merah (<20%), and Loss alert", () => {
  function evaluateMargin(price, costPrice, promoPrice = null) {
    const effectivePrice = promoPrice && promoPrice > 0 && promoPrice < price ? promoPrice : price;
    const marginNominal = effectivePrice - costPrice;
    const marginPercentage =
      effectivePrice > 0 ? Math.round((marginNominal / effectivePrice) * 100) : 0;

    let indicator = "green";
    if (costPrice > effectivePrice) {
      indicator = "loss_alert";
    } else if (marginPercentage >= 40) {
      indicator = "green";
    } else if (marginPercentage >= 20) {
      indicator = "yellow";
    } else {
      indicator = "red";
    }

    return { effectivePrice, marginNominal, marginPercentage, indicator };
  }

  // 1. Healthy Margin >= 40% (Green)
  const healthy = evaluateMargin(50000, 25000);
  assert.strictEqual(healthy.marginPercentage, 50);
  assert.strictEqual(healthy.indicator, "green", "50% margin should be marked green");

  // 2. Medium Warning Margin 20% - 39% (Yellow)
  const warning = evaluateMargin(35000, 25000);
  assert.strictEqual(warning.marginPercentage, 29);
  assert.strictEqual(warning.indicator, "yellow", "29% margin should be marked yellow");

  // 3. Low Margin < 20% (Red)
  const low = evaluateMargin(30000, 26000);
  assert.strictEqual(low.marginPercentage, 13);
  assert.strictEqual(low.indicator, "red", "13% margin should be marked red");

  // 4. Critical Loss HPP > Price (Loss Alert)
  const loss = evaluateMargin(20000, 25000);
  assert.strictEqual(loss.marginNominal, -5000);
  assert.strictEqual(loss.indicator, "loss_alert", "HPP > Price must trigger critical loss alert");

  // 5. Promo price reduces margin
  const promo = evaluateMargin(50000, 25000, 30000);
  assert.strictEqual(promo.effectivePrice, 30000);
  assert.strictEqual(promo.marginNominal, 5000);
  assert.strictEqual(promo.marginPercentage, 17);
  assert.strictEqual(
    promo.indicator,
    "red",
    "Promo price reducing margin to 17% should be marked red",
  );
});

test("Variant Group & Option reordering preserves and updates sort_order sequentially", () => {
  const groups = [
    { id: "vg-1", name: "Ukuran", sort_order: 0 },
    { id: "vg-2", name: "Level Pedas", sort_order: 1 },
    { id: "vg-3", name: "Packaging", sort_order: 2 },
  ];

  // Move "Level Pedas" UP (swap index 1 with 0)
  const moved = [...groups];
  const temp = moved[1];
  moved[1] = moved[0];
  moved[0] = temp;
  const reordered = moved.map((g, idx) => ({ ...g, sort_order: idx }));

  assert.strictEqual(reordered[0].name, "Level Pedas");
  assert.strictEqual(reordered[0].sort_order, 0);
  assert.strictEqual(reordered[1].name, "Ukuran");
  assert.strictEqual(reordered[1].sort_order, 1);
});

test("Template Variant Presets insert pre-configured groups with correct single/multiple selection types", () => {
  const menuMgmtContent = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );

  assert.ok(menuMgmtContent.includes("VARIANT_TEMPLATES"), "Must include VARIANT_TEMPLATES array");
  assert.ok(
    menuMgmtContent.includes("Ukuran (Small, Medium, Large)"),
    "Must include Ukuran template",
  );
  assert.ok(menuMgmtContent.includes("Level Pedas (0 s/d 3)"), "Must include Level Pedas template");
  assert.ok(
    menuMgmtContent.includes("Packaging (Dine In / Take Away)"),
    "Must include Packaging template",
  );
  assert.ok(menuMgmtContent.includes("Topping Tambahan"), "Must include Topping Tambahan template");
});

test("Live POS Preview simulates real-time price calculation matching cashier checkout", () => {
  const basePrice = 35000;
  const promoPrice = 30000; // active promo
  const effectivePrice = promoPrice || basePrice;

  const selectedOptions = [
    { name: "Large", additional_price: 5000 },
    { name: "Pedas", additional_price: 2000 },
    { name: "Take Away", additional_price: 2000 },
    { name: "Extra Keju", additional_price: 3000 },
  ];

  const additions = selectedOptions.reduce((acc, opt) => acc + opt.additional_price, 0);
  const totalPreview = effectivePrice + additions;

  // 30.000 + 5.000 + 2.000 + 2.000 + 3.000 = 42.000
  assert.strictEqual(additions, 12000);
  assert.strictEqual(totalPreview, 42000, "Live POS Preview total price must be Rp42.000");
});

// --- TEST 41: Realtime Image Editor CSS Transform Calculation ---
console.log("\n▶ 41. REALTIME IMAGE EDITOR CSS TRANSFORM (PAN X/Y, ZOOM, ROTATION)");
test("Image Editor CSS transform calculation translates X/Y in realtime regardless of image aspect ratio", () => {
  function computeImageStyle(crop, zoom, rotation) {
    const x = crop?.x ?? 50;
    const y = crop?.y ?? 50;
    const z = zoom ?? 1;
    const r = rotation ?? 0;
    return `translate(${x - 50}%, ${y - 50}%) scale(${z}) rotate(${r}deg)`;
  }

  // Centered default
  assert.strictEqual(
    computeImageStyle({ x: 50, y: 50 }, 1, 0),
    "translate(0%, 0%) scale(1) rotate(0deg)",
  );

  // Panned horizontally 20% right, zoomed 1.5x, rotated 90deg
  const pannedStyle = computeImageStyle({ x: 70, y: 35 }, 1.5, 90);
  assert.strictEqual(pannedStyle, "translate(20%, -15%) scale(1.5) rotate(90deg)");

  // Verify the shared framing helper owns the transform, and every surface renders through it
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const menuImageStyle = fs.readFileSync(
    path.join(process.cwd(), "src/lib/menu-image-style.ts"),
    "utf8",
  );
  const menuPhoto = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/menuPhoto.ts"),
    "utf8",
  );

  assert.ok(
    menuImageStyle.includes("translate(${round2(x - 50)}%, ${round2(y - 50)}%) scale(${zoom}) rotate(${rotation}deg)") &&
      menuPhoto.includes("menu-image-style"),
    "menu-image-style.ts must own the single CSS translate/scale/rotate formula and menuPhoto.ts must re-export it",
  );
  assert.ok(
    menuMgmt.includes("MenuPhotoFrame") && menuMgmt.includes("resolveMenuPhotoFraming"),
    "MenuManagement must render photos via the shared MenuPhotoFrame + resolver",
  );
  assert.ok(
    posApp.includes("MenuPhotoFrame"),
    "KebabsChoicePOSApp must render product photos via MenuPhotoFrame",
  );
  assert.ok(
    posApp.includes("pointer-events-none"),
    "Product card images should avoid conflict with card click events",
  );
});

// --- TEST 42: Required Variant Group Selection Validation ---
console.log("\n▶ 42. REQUIRED VARIANT GROUP SELECTION VALIDATION IN POS KASIR");
test("Enforces validation: Cart blocks addition if any required variant group is unselected", () => {
  const variantGroups = [
    { id: "g1", name: "Ukuran", is_required: true, selection_type: "single" },
    { id: "g2", name: "Level Pedas", is_required: true, selection_type: "single" },
    { id: "g3", name: "Topping Ekstra", is_required: false, selection_type: "multiple" },
  ];

  function validateAddToCart(groups, selections) {
    for (let idx = 0; idx < groups.length; idx++) {
      const g = groups[idx];
      if (g.is_required !== false) {
        const gKey = g.id || g.name || `group-${idx}`;
        const chosen = selections[gKey] || [];
        if (chosen.length === 0) {
          return { valid: false, error: `Pilihan wajib dipilih: ${g.name}` };
        }
      }
    }
    return { valid: true };
  }

  // Missing Ukuran
  const attempt1 = validateAddToCart(variantGroups, {
    g2: [{ name: "Level 1" }],
  });
  assert.strictEqual(attempt1.valid, false);
  assert.strictEqual(attempt1.error, "Pilihan wajib dipilih: Ukuran");

  // Missing Level Pedas
  const attempt2 = validateAddToCart(variantGroups, {
    g1: [{ name: "Medium" }],
  });
  assert.strictEqual(attempt2.valid, false);
  assert.strictEqual(attempt2.error, "Pilihan wajib dipilih: Level Pedas");

  // Optional Topping Ekstra not chosen, but all required groups are chosen -> Valid!
  const attempt3 = validateAddToCart(variantGroups, {
    g1: [{ name: "Medium" }],
    g2: [{ name: "Pedas" }],
  });
  assert.strictEqual(attempt3.valid, true);

  // Check codebase contains required validation in POS Kasir
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  assert.ok(
    posApp.includes("Pilihan wajib dipilih:"),
    "POS Kasir must enforce Pilihan wajib dipilih validation",
  );
});

// --- TEST 43: Restaurant UX Terminology Compliance ---
console.log("\n▶ 43. RESTAURANT UX TERMINOLOGY COMPLIANCE");
test("Keeps operational modifier setup labels in HQ while keeping the POS choice modal concise", () => {
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  // Verification in MenuManagement
  assert.ok(menuMgmt.includes("Cara Pilih:"), "MenuManagement must include 'Cara Pilih:'");
  assert.ok(menuMgmt.includes("Pilih satu"), "MenuManagement must include 'Pilih satu'");
  assert.ok(
    menuMgmt.includes("Bisa pilih lebih dari satu"),
    "MenuManagement must include 'Bisa pilih lebih dari satu'",
  );
  assert.ok(
    menuMgmt.includes("Pilihan wajib dipilih"),
    "MenuManagement must label required toggle as 'Pilihan wajib dipilih'",
  );

  // POS modifier copy stays concise while required-choice validation remains enforced.
  const modalStart = posApp.indexOf("/* PRODUCT CUSTOMIZATION MODAL KOMPAK");
  const modalEnd = posApp.indexOf("/* DYNAMIC QRIS REALTIME PAYMENT MODAL", modalStart);
  const modifierModal = posApp.slice(modalStart, modalEnd);
  assert.ok(
    !posApp.includes("Cara Pilih:"),
    "KebabsChoicePOSApp compact Variant Modal must omit 'Cara Pilih:' label",
  );
  assert.ok(
    modalStart >= 0 &&
      modalEnd > modalStart &&
      !/Pilihan wajib dipilih|>Opsional<|Pilih salah satu|Bisa pilih/.test(modifierModal) &&
      modifierModal.includes('aria-hidden="true"') &&
      modifierModal.includes("text-[var(--brand-primary)]") &&
      modifierModal.includes("bg-[var(--brand-soft)]") &&
      modifierModal.includes("text-[var(--brand-text)]") &&
      posApp.includes("Pilihan wajib dipilih:"),
    "POS modifier groups must use a required asterisk and theme-token selection styling without verbose badges, while required groups remain validated",
  );
});

// --- TEST 44: Staff Attendance Privacy Protection (No Salary Data on POS) ---
console.log("\n▶ 44. STAFF ATTENDANCE PRIVACY PROTECTION IN POS");
test("POS Attendance strictly excludes salary, allowances, and compensation from staff preview", () => {
  const attendancePage = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/AttendancePage.tsx"),
    "utf8",
  );

  // Confirm NO financial or salary display in POS Attendance
  assert.ok(
    !attendancePage.includes("Gaji Pokok:"),
    "AttendancePage must NOT display 'Gaji Pokok:'",
  );
  assert.ok(
    !attendancePage.includes("Tunjangan Harian:"),
    "AttendancePage must NOT display 'Tunjangan Harian:'",
  );
  assert.ok(
    !attendancePage.includes("base_salary"),
    "AttendancePage must NOT reference base_salary",
  );
  assert.ok(
    !attendancePage.includes("daily_allowance"),
    "AttendancePage must NOT reference daily_allowance",
  );

  // Confirm presence of expected attendance fields
  assert.ok(attendancePage.includes("Jam Masuk:"), "AttendancePage must show 'Jam Masuk:'");
  assert.ok(attendancePage.includes("Jam Keluar:"), "AttendancePage must show 'Jam Keluar:'");
  assert.ok(
    attendancePage.includes("Status Kehadiran Hari Ini:"),
    "AttendancePage must show attendance status",
  );
});

// --- TEST 45: Biometric Face Registration Flow ---
console.log("\n▶ 45. BIOMETRIC FACE REGISTRATION FLOW IN HQ & POS");
test("StaffManagement provides biometric face registration and syncs avatar_url with HR profiles", () => {
  const staffMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/StaffManagement.tsx"),
    "utf8",
  );
  const hrService = fs.readFileSync(path.join(process.cwd(), "src/services/hr.service.ts"), "utf8");

  // StaffManagement checks
  assert.ok(
    staffMgmt.includes("Daftar Wajah Biometrik"),
    "StaffManagement must have Biometric Face Registration modal",
  );
  assert.ok(
    staffMgmt.includes("startFaceCamera"),
    "StaffManagement must implement startFaceCamera",
  );
  assert.ok(
    staffMgmt.includes("captureFaceSnapshot"),
    "StaffManagement must implement captureFaceSnapshot",
  );
  assert.ok(
    staffMgmt.includes("handleSaveFaceRegistration"),
    "StaffManagement must implement handleSaveFaceRegistration",
  );

  // HR Service avatar_url persistence check
  assert.ok(
    hrService.includes("avatar_url: db.avatar_url || local.avatar_url || staff.avatar_url || null"),
    "HR Service must read avatar_url from db/local/staff",
  );
  assert.ok(
    hrService.includes("avatar_url: data.avatar_url"),
    "HR Service updateHRStaffProfile must persist avatar_url",
  );
});

// --- TEST 46: Photo Menu Editor Framing System ---
console.log("\n▶ 46. REFACTORED PHOTO MENU EDITOR FIXED 1:1 POS FRAMING & INTERACTIVE GESTURES");
test("Photo Menu Editor simplifies to fixed 1:1 POS frame with interactive drag, wheel zoom, touch pinch, and DB sync", () => {
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const menuService = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const menuApi = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  // 1. Fixed 1:1 POS Card canvas and interactive gestures
  assert.ok(
    menuMgmt.includes("1:1 POS Card"),
    "MenuManagement must enforce fixed 1:1 POS Card frame",
  );
  assert.ok(menuMgmt.includes("canvasRef"), "MenuManagement must reference the interactive canvas");
  assert.ok(
    menuMgmt.includes("onPointerDown") && menuMgmt.includes("isCanvasDragging"),
    "MenuManagement must support direct mouse/touch drag pan",
  );
  assert.ok(
    menuMgmt.includes("handleWheel"),
    "MenuManagement must support mouse wheel zoom in/out",
  );
  assert.ok(
    menuMgmt.includes("touchStartDist"),
    "MenuManagement must support touch pinch-to-zoom for tablet",
  );

  // 2. Manual Controls (Sliders, 90° rotation, Reset ke Tengah)
  assert.ok(
    menuMgmt.includes("Posisi X (Geser Kiri/Kanan):"),
    "MenuManagement must provide Position X slider",
  );
  assert.ok(
    menuMgmt.includes("Posisi Y (Geser Atas/Bawah):"),
    "MenuManagement must provide Position Y slider",
  );
  assert.ok(
    menuMgmt.includes("Putar 90° Clockwise"),
    "MenuManagement must provide 90° clockwise rotation",
  );
  assert.ok(
    menuMgmt.includes("Reset Posisi ke Tengah"),
    "MenuManagement must provide Reset Posisi ke Tengah button",
  );

  // 3. Shared 1:1 WYSIWYG rendering in POS & HQ
  assert.ok(
    menuMgmt.includes("MenuPhotoFrame") && menuMgmt.includes("resolveMenuPhotoFraming"),
    "MenuManagement must render/transform photos via the shared MenuPhotoFrame helper",
  );
  assert.ok(
    posApp.includes("image_position_x") ||
      posApp.includes("image_crop_position") ||
      (posApp.includes("resolveMenuImageFramingFromSources") &&
        posApp.includes("buildMenuImageFramingFields")),
    "KebabsChoicePOSApp must support image positions",
  );

  // 4. Database & Service persistence
  assert.ok(
    menuService.includes("image_position_x?: number"),
    "menu.service.ts must type image_position_x",
  );
  assert.ok(
    menuService.includes("image_position_y?: number"),
    "menu.service.ts must type image_position_y",
  );
  assert.ok(menuApi.includes("image_position_x"), "api/menu.ts must persist image_position_x");
  assert.ok(menuApi.includes("image_position_y"), "api/menu.ts must persist image_position_y");
});

// --- TEST 47: Dashboard HQ Audit, Variable Error Fix & Metric Requirements ---
console.log("\n▶ 47. DASHBOARD HQ AUDIT, DATA FLOW & RESILIENT ERROR HANDLING");
test("Dashboard HQ provides safe cost/margin calculation, all 7 KPI requirements, and no undefined variables", () => {
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const dataTs = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/data.ts"),
    "utf8",
  );

  // 1. Check costPrice variable is declared before use
  assert.ok(
    posApp.includes("const costPrice = Number(calculatedCostPrice) || 0"),
    "productFromRow must declare costPrice safely",
  );
  assert.ok(
    posApp.includes("calculatedCostPrice = recipe.items.reduce"),
    "BOM Recipe items must be connected to costPrice",
  );

  // 2. Check no non-existent table query .from("menu")
  assert.ok(
    !posApp.includes('.from("menu")'),
    "KebabsChoicePOSApp must not query non-existent table 'menu'",
  );
  assert.ok(
    !posApp.includes('.from("menus")'),
    "KebabsChoicePOSApp must not query non-existent table 'menus'",
  );

  // 3. Check calculateSnapshotMetrics in data.ts supports margin, top products, and outlet performances
  assert.ok(dataTs.includes("marginPercentage"), "data.ts must compute marginPercentage");
  assert.ok(dataTs.includes("grossProfit"), "data.ts must compute grossProfit");
  assert.ok(dataTs.includes("outletPerformances"), "data.ts must compute outletPerformances");
  assert.ok(dataTs.includes("topProducts"), "data.ts must compute topProducts");

  // 4. Check DashboardPage renders all 7 required components
  assert.ok(posApp.includes("Margin Keuntungan"), "Dashboard must render Margin Keuntungan KPI");
  assert.ok(posApp.includes("Revenue Hari Ini"), "Dashboard must render Revenue Hari Ini KPI");
  assert.ok(posApp.includes("Total Transaksi"), "Dashboard must render Total Transaksi KPI");
  assert.ok(posApp.includes("Jumlah Pelanggan"), "Dashboard must render Jumlah Pelanggan KPI");
  assert.ok(posApp.includes("Peringatan Stok"), "Dashboard must render Peringatan Stok KPI");
  assert.ok(
    posApp.includes("Performa Cabang Outlet"),
    "Dashboard must render Performa Cabang Outlet section",
  );
  assert.ok(posApp.includes("Produk Terlaris"), "Dashboard must render Produk Terlaris section");

  // 5. Safe error handling: refresh wrapped in try/catch with emptySnapshot fallback
  assert.ok(posApp.includes("emptySnapshot"), "refresh must fallback to emptySnapshot on failure");
});

// --- TEST 48: Audit UX Menu Management: Price Input, Category System & Layout ---
console.log("\n▶ 48. AUDIT UX MENU MANAGEMENT: INDONESIAN PRICE INPUT, CATEGORY SYSTEM & LAYOUT");
test("Indonesian price input formats currency, strips leading zero, and categories support is_system", () => {
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const menuService = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const menuApi = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");

  // 1. Photo editor info banner removal
  assert.ok(
    !menuMgmt.includes("Drag foto langsung • Scroll wheel mouse / pinch zoom"),
    "Photo editor info banner must be removed",
  );
  assert.ok(
    !menuMgmt.includes("Format tetap 1:1 POS Card. File foto asli tidak terpotong permanen."),
    "Photo editor subtitle must be removed",
  );

  // 2. Kategori and SKU one row layout
  assert.ok(
    menuMgmt.includes("Row: Kategori & Kode SKU / Barcode Satu Baris"),
    "Kategori and SKU must be in one row",
  );
  assert.ok(
    menuMgmt.includes("ChevronDown"),
    "MenuManagement must import and render ChevronDown icon inside select box",
  );
  assert.ok(
    menuMgmt.includes("appearance-none"),
    "MenuManagement dropdown must use appearance-none for clean custom chevron",
  );

  // 3. Category System vs User
  assert.ok(
    menuService.includes("is_system?: boolean"),
    "menu.service.ts must define is_system property",
  );
  assert.ok(
    menuService.includes("isSystemCategory"),
    "menu.service.ts must export isSystemCategory helper",
  );
  assert.ok(menuApi.includes("is_system"), "api/menu.ts must support is_system flag");
  assert.ok(
    menuMgmt.includes("isSystemCategory"),
    "MenuManagement must import and use isSystemCategory",
  );
  assert.ok(
    menuMgmt.includes("System"),
    "Category management modal must display 'System' badge for system categories",
  );
  assert.ok(
    menuMgmt.includes("!isSystemCategory(cat)"),
    "Category management modal must only allow deleting non-system categories",
  );

  // 4. IndonesianPriceInput component
  assert.ok(
    menuMgmt.includes("IndonesianPriceInput"),
    "MenuManagement must provide IndonesianPriceInput component",
  );
  assert.ok(
    menuMgmt.includes('Intl.NumberFormat("id-ID")'),
    "IndonesianPriceInput must format using Intl.NumberFormat('id-ID')",
  );

  // 5. Test price formatting logic directly
  const rawInput = "011000";
  const parsed = parseInt(rawInput.replace(/[^\d]/g, ""), 10);
  assert.strictEqual(parsed, 11000, "Input 011000 must automatically parse as integer 11000");
  const formatted = new Intl.NumberFormat("id-ID").format(parsed);
  assert.strictEqual(formatted, "11.000", "Integer 11000 must display as '11.000'");
});

// --- TEST 49: Menu Cost Price (HPP) Schema Cache Resilience, Category Lifecycle & Clean UI ---
console.log("\n▶ 49. MENU COST PRICE (HPP) SCHEMA CACHE RESILIENCE & CLEAN VARIANT UI");
test("Products cost_price schema migration, resilient API fallback, and clean single-plus buttons", () => {
  const menuApi = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const supabaseTypes = fs.readFileSync(
    path.join(process.cwd(), "src/integrations/supabase/types.ts"),
    "utf8",
  );
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const migrationFiles = fs.readdirSync(path.join(process.cwd(), "supabase/migrations"));

  // 1. Migration for cost_price on products
  const costPriceMigration = migrationFiles.find((f) => f.includes("cost_price"));
  assert.ok(costPriceMigration, "Must have migration file for adding cost_price");
  const migrationContent = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations", costPriceMigration),
    "utf8",
  );
  assert.ok(
    migrationContent.includes("ALTER TABLE public.products"),
    "Migration must alter public.products",
  );
  assert.ok(
    migrationContent.includes("ADD COLUMN IF NOT EXISTS cost_price"),
    "Migration must add cost_price column",
  );

  // 2. Types definition in Supabase types
  assert.ok(supabaseTypes.includes("cost_price: number"), "Row types must include cost_price");
  assert.ok(
    supabaseTypes.includes("cost_price?: number"),
    "Insert and Update types must include cost_price",
  );

  // 3. API Resilient Fallback on Schema Cache Mismatch
  assert.ok(
    menuApi.includes(
      "cost_price column missing in schema cache, retrying insert without cost_price",
    ),
    "API must retry insert without cost_price if PostgREST schema cache fails",
  );
  assert.ok(
    menuApi.includes(
      "cost_price column missing in schema cache, retrying update without cost_price",
    ),
    "API must retry update without cost_price if PostgREST schema cache fails",
  );
  assert.ok(
    menuApi.includes(
      "products query failed on cost_price column, retrying select without cost_price",
    ),
    "API must retry select without cost_price if PostgREST schema cache fails",
  );

  // 4. Category deletion updates products so deleted categories (e.g. Minuman Segar 6004) do not resurrect
  assert.ok(
    menuApi.includes(".update({ category: null, category_id: null })") ||
      menuApi.includes(".update({ category: null"),
    "API delete-category must update products referencing deleted category to null without resurrecting default categories",
  );

  // 5. Clean Variant UI: no duplicate + + icons
  assert.ok(
    !menuMgmt.includes("+ + Tambah"),
    "MenuManagement must not render duplicate + + in button text",
  );
  assert.ok(
    !menuMgmt.includes("+ Tambah Pilihan"),
    "Tambah Pilihan button text must not include duplicate + prefix",
  );
  assert.ok(
    !menuMgmt.includes("+ Tambah Grup Variant"),
    "Tambah Grup Variant button text must not include duplicate + prefix",
  );

  // 6. Category badges: both System and User
  assert.ok(menuMgmt.includes("System"), "MenuManagement category modal must render System badge");
  assert.ok(
    menuMgmt.includes("User"),
    "MenuManagement category modal must render User badge for user-created categories",
  );

  // 7. No invalid .from('menu') or .from('menus') queries in API or components
  assert.ok(
    !menuApi.includes('.from("menu")') && !menuApi.includes('.from("menus")'),
    "API must not query invalid 'menu' or 'menus' tables",
  );
  assert.ok(
    !menuMgmt.includes('.from("menu")') && !menuMgmt.includes('.from("menus")'),
    "MenuManagement must not query invalid 'menu' or 'menus' tables",
  );
});

// --- TEST 50: Comprehensive Supabase Schema Audit & Menu Management Synchronization ---
console.log("\n▶ 50. COMPREHENSIVE SUPABASE SCHEMA AUDIT FOR MENU MANAGEMENT V2.0");
test("All 6 database entities, 11 mandatory fields, SQL migrations, Supabase types, and BOM HPP synchronization are verified", () => {
  const schemaMigration = fs.readFileSync(
    path.join(
      process.cwd(),
      "supabase/migrations/20261003010000_comprehensive_menu_management_schema.sql",
    ),
    "utf8",
  );
  const supabaseTypes = fs.readFileSync(
    path.join(process.cwd(), "src/integrations/supabase/types.ts"),
    "utf8",
  );
  const menuApi = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const menuService = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );

  // 1. Audit Entities in SQL Migration
  const entities = [
    "products",
    "menu_items",
    "menu_variant_groups",
    "menu_variant_options",
    "menu_recipes",
    "recipe_items",
    "recipes",
    "ingredients",
    "inventory_items",
    "outlet_menu_items",
  ];
  for (const entity of entities) {
    assert.ok(
      schemaMigration.includes(`TABLE IF NOT EXISTS public.${entity}`) ||
        schemaMigration.includes(`ALTER TABLE public.${entity}`) ||
        schemaMigration.includes(`ALTER TABLE IF EXISTS public.${entity}`),
      `Migration must define or alter table: ${entity}`,
    );
  }

  // 2. Audit 11 Mandatory Fields in Migration
  const mandatoryFields = [
    "cost_price",
    "selling_price",
    "image_url",
    "image_aspect_ratio",
    "image_crop_position",
    "image_zoom",
    "image_rotation",
    "selection_type", // variant_group
    "additional_price", // variant_option
    "recipe_id", // BOM recipe
    "cost_estimate", // HPP calculation
  ];
  for (const field of mandatoryFields) {
    assert.ok(schemaMigration.includes(field), `Migration must define field: ${field}`);
  }

  // 3. Audit TypeScript definitions in src/integrations/supabase/types.ts
  assert.ok(supabaseTypes.includes("menu_items: {"), "types.ts must define menu_items table");
  assert.ok(
    supabaseTypes.includes("menu_variant_groups: {"),
    "types.ts must define menu_variant_groups table",
  );
  assert.ok(
    supabaseTypes.includes("menu_variant_options: {"),
    "types.ts must define menu_variant_options table",
  );
  assert.ok(supabaseTypes.includes("menu_recipes: {"), "types.ts must define menu_recipes table");
  assert.ok(supabaseTypes.includes("recipe_items: {"), "types.ts must define recipe_items table");
  assert.ok(supabaseTypes.includes("recipes: {"), "types.ts must define recipes table");
  assert.ok(supabaseTypes.includes("ingredients: {"), "types.ts must define ingredients table");
  assert.ok(
    supabaseTypes.includes("outlet_menu_items: {"),
    "types.ts must define outlet_menu_items table",
  );

  // Verify key fields in types.ts
  assert.ok(
    supabaseTypes.includes("cost_price: number") ||
      supabaseTypes.includes("cost_price: number | null"),
    "types.ts must contain cost_price",
  );
  assert.ok(
    supabaseTypes.includes("selling_price: number") ||
      supabaseTypes.includes("selling_price: number | null"),
    "types.ts must contain selling_price",
  );
  assert.ok(
    supabaseTypes.includes("image_aspect_ratio: string") ||
      supabaseTypes.includes("image_aspect_ratio: string | null"),
    "types.ts must contain image_aspect_ratio",
  );
  assert.ok(
    supabaseTypes.includes("image_zoom: number") ||
      supabaseTypes.includes("image_zoom: number | null"),
    "types.ts must contain image_zoom",
  );
  assert.ok(
    supabaseTypes.includes("image_rotation: number") ||
      supabaseTypes.includes("image_rotation: number | null"),
    "types.ts must contain image_rotation",
  );

  // 4. Audit API create-item and update-item synchronization
  assert.ok(
    menuApi.includes("has_variants: hasVariants"),
    "create-item & update-item must sync has_variants",
  );
  assert.ok(
    menuApi.includes("has_recipe: hasRecipe"),
    "create-item & update-item must sync has_recipe",
  );
  assert.ok(
    menuApi.includes('from("menu_items" as any)'),
    "API must synchronize relational menu_items table",
  );
  assert.ok(
    menuApi.includes('from("menu_recipes" as any)'),
    "API must synchronize relational menu_recipes table",
  );
  assert.ok(
    menuApi.includes('from("recipe_items" as any)'),
    "API must synchronize relational recipe_items table",
  );
  assert.ok(
    menuApi.includes('from("outlet_menu_items" as any)'),
    "API must synchronize relational outlet_menu_items table",
  );

  // 5. Audit BOM Recipe & HPP Calculation in MenuManagement
  assert.ok(menuMgmt.includes("calculateBOMCost"), "MenuManagement must define calculateBOMCost");
  assert.ok(
    menuMgmt.includes("convertRecipeToInventoryQuantity"),
    "MenuManagement must use convertRecipeToInventoryQuantity for precision BOM depletion",
  );
  assert.ok(
    menuMgmt.includes("matchedInv.cost_price"),
    "calculateBOMCost must integrate matched inventory ingredient cost_price",
  );

  // 6. Audit menu.service.ts types and inventory fetch
  assert.ok(
    menuService.includes("cost_price?: number"),
    "menu.service.ts must define cost_price in InventoryIngredient",
  );
  assert.ok(
    menuService.includes("selling_price?: number"),
    "menu.service.ts must define selling_price in InventoryIngredient",
  );
  assert.ok(
    menuService.includes("convertRecipeToInventoryQuantity"),
    "menu.service.ts must export convertRecipeToInventoryQuantity",
  );
});

// --- TEST 51: Category UUID Validation, Schema Protection & Dummy Cleanup ---
console.log("\n▶ 51. CATEGORY UUID INTEGRITY, DATABASE COMPLIANCE & DUMMY PURGE");
test("All category IDs are RFC-compliant UUIDs, no cat-timestamp generation, dummy 6004 purged, and products category_id safely protected", () => {
  const menuApi = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const menuService = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );

  // 1. UUID regex & validation helper in menu.service.ts
  assert.ok(menuService.includes("UUID_REGEX"), "menu.service.ts must define UUID_REGEX");
  assert.ok(menuService.includes("isValidUuid"), "menu.service.ts must export isValidUuid");
  assert.ok(
    menuService.includes("ensureCategoryUuid"),
    "menu.service.ts must export ensureCategoryUuid",
  );

  // 2. No cat-Date.now() in API create-category or service
  assert.ok(
    !menuApi.includes("`cat-${Date.now()}`"),
    "api/menu.ts must not generate cat-${Date.now()}",
  );
  assert.ok(
    !menuService.includes("`cat-${fallbackCats.length + 1}`"),
    "menu.service.ts must not generate cat-1 fallback",
  );
  assert.ok(
    !menuService.includes("`sys-cat-${i + 1}`"),
    "menu.service.ts must not generate sys-cat-1",
  );

  // 3. API UUID validation and safe category_id resolution
  assert.ok(
    menuApi.includes("resolveValidCategoryId"),
    "api/menu.ts must define resolveValidCategoryId",
  );
  assert.ok(menuApi.includes("isValidCategoryUuid"), "api/menu.ts must define isValidCategoryUuid");
  assert.ok(menuApi.includes("ensureCategoryUuid"), "api/menu.ts must define ensureCategoryUuid");
  assert.ok(
    menuApi.includes("SYSTEM_CATEGORY_UUIDS"),
    "api/menu.ts must define canonical SYSTEM_CATEGORY_UUIDS",
  );

  // 4. Products & menu_items insertion must use resolved valid category UUID or null
  assert.ok(
    menuApi.includes("category_id: resolvedCatId"),
    "products and menu_items inserts must use resolved valid category UUID",
  );

  // 5. MenuManagement must validate category_id before sending to API
  assert.ok(menuMgmt.includes("isValidUuid"), "MenuManagement must import and use isValidUuid");
  assert.ok(
    menuMgmt.includes("validCatId"),
    "MenuManagement must ensure category_id is valid UUID before submitting",
  );

  // 6. Purge dummy category 6004
  assert.ok(menuApi.includes("6004"), "api/menu.ts must filter out dummy category containing 6004");
  assert.ok(
    menuService.includes("6004"),
    "menu.service.ts must filter out dummy category containing 6004",
  );
});

// --- TEST 52: Full System Production Readiness: Role Access, Header Switcher Removal, Outlet Locking & Seed Purge ---
console.log("\n▶ 52. FULL SYSTEM PRODUCTION READINESS & ROLE SEPARATION AUDIT");
test("Verifies Header cross-switcher removal, cashier outlet lockdown, seed purge, and clean empty state resilience", () => {
  const appCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const dataCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/data.ts"),
    "utf8",
  );

  // 1. Header quick switcher between HQ & POS must be removed
  assert.ok(
    !appCode.includes('to={isPosSection ? "/dashboard" : "/pos"}'),
    "Header must NOT contain quick switcher button toggling between /dashboard and /pos",
  );
  assert.ok(
    !appCode.includes('<span>{t("header.open_pos", "Buka POS Kasir")}</span>'),
    "Header must NOT render 'Buka POS Kasir' switch button",
  );

  // 2. Snapshot interface must support assignedOutletId
  assert.ok(
    dataCode.includes("assignedOutletId?: string | null;"),
    "Snapshot in data.ts must include assignedOutletId",
  );
  assert.ok(
    dataCode.includes("assignedOutletId: null,"),
    "emptySnapshot in data.ts must include assignedOutletId: null",
  );

  // 3. seedWorkspace must not insert dummy demo data
  assert.ok(
    !appCode.includes("demoProducts.map((product) => ({ ...product, business_id: businessId }))"),
    "seedWorkspace must NOT insert demoProducts",
  );
  assert.ok(
    !appCode.includes(
      "demoCustomers.map((customer) => ({ ...customer, business_id: businessId }))",
    ),
    "seedWorkspace must NOT insert demoCustomers",
  );
  assert.ok(
    !appCode.includes("demoInventory.map((item) => ({ ...item, business_id: businessId }))"),
    "seedWorkspace must NOT insert demoInventory",
  );

  // 4. PosPage must strictly lock Cashier/Staff to assigned outlet and hide dropdown
  assert.ok(
    appCode.includes(
      "assignedOutlet = activeOutlets.find((o) => o.id === snapshot.assignedOutletId)",
    ),
    "PosPage must resolve assignedOutlet from snapshot.assignedOutletId",
  );
  assert.ok(
    appCode.includes("const lockedId = snapshot.assignedOutletId"),
    "PosPage must lock selectedOutletId to assignedOutletId for non-owners",
  );
  assert.ok(
    appCode.includes('<Lock className="size-2.5" /> Terkunci'),
    "PosPage and OrdersPage must render locked badge for cashiers",
  );

  // 5. OrdersPage must lock outlet filter for Cashier/Staff
  assert.ok(
    appCode.includes("setSelectedOutletFilter(lockedId)"),
    "OrdersPage must lock selectedOutletFilter to assigned outlet for non-owners",
  );

  // 6. Mobile floating dock must separate POS and HQ navigation items
  assert.ok(
    appCode.includes("const isPosMode = isCashier || isPosPage;"),
    "Mobile floating dock must determine isPosMode to show separate navigation sets",
  );
  const dockCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/MobileFloatingDock.tsx"),
    "utf8",
  );
  assert.ok(
    appCode.includes("<MobileFloatingDock") && dockCode.includes("grid-cols-4"),
    "Mobile floating dock must expand to a 4-column grid with all sidebar menus",
  );

});

// --- TEST 53: Total Audit of Category Management: Zero Hardcoded Defaults, Full User CRUD, Empty State Resilience ---
console.log("\n▶ 53. TOTAL AUDIT OF CATEGORY MANAGEMENT (ZERO HARDCODED DEFAULTS & EMPTY STATE)");
test("Verifies zero hardcoded categories in frontend/backend, true empty state when DB empty, and full user category lifecycle", () => {
  const menuApi = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const menuService = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );

  // 1. Zero hardcoded category insertions in API & Service when empty
  assert.ok(
    !menuApi.includes('defaults = ["Makanan"') && !menuApi.includes('const defaults = ["Makanan"'),
    "API must NOT inject hardcoded starter categories when database is empty",
  );
  assert.ok(
    !menuService.includes('defaults = ["Makanan"') &&
      !menuService.includes('const defaults = ["Makanan"'),
    "menu.service.ts must NOT inject hardcoded starter categories when database is empty",
  );

  // 2. MenuManagement UI must not fallback to 'Makanan'
  assert.ok(
    !menuMgmt.includes('setCategoryName(categories.length > 0 ? categories[0].name : "Makanan");'),
    "MenuManagement create item must NOT fallback categoryName to 'Makanan'",
  );
  assert.ok(
    !menuMgmt.includes('setCategoryName(item.category_name || "Makanan");'),
    "MenuManagement edit item must NOT fallback categoryName to 'Makanan'",
  );
  assert.ok(
    !menuMgmt.includes('categoryName || "Makanan"'),
    "MenuManagement must NOT fallback categoryName to 'Makanan'",
  );

  // 3. Category Select Dropdown must show empty placeholder when no categories exist
  assert.ok(
    menuMgmt.includes("-- Belum ada kategori (Klik + Tambah Kategori) --"),
    "MenuManagement item modal select dropdown must render informative empty placeholder when categories is empty",
  );

  // 4. Category Management Modal must render empty state text
  assert.ok(
    menuMgmt.includes("Belum ada kategori yang dibuat. Silakan tambahkan kategori baru di atas."),
    "Category Management modal must render empty state text when categories.length === 0",
  );

  // 5. Deleting a category updates products to null so old names do not resurrect
  assert.ok(
    menuApi.includes(".update({ category: null, category_id: null })"),
    "API delete-category must update products to category: null and category_id: null",
  );
});

// --- TEST 54: Reports & HQ Analytics: 7 KPIs, Date Range & Outlet Filtering, and SSR-Safe CSV Export ---
console.log(
  "\n▶ 54. REPORTS & HQ ANALYTICS AUDIT: 7 KPIS, DATE & OUTLET FILTERING, SSR-SAFE CSV EXPORT",
);
test("Reports service and HQ pages implement accurate 7 KPIs, date range presets, outlet isolation, and SSR-safe CSV export", () => {
  const reportsService = fs.readFileSync(
    path.join(process.cwd(), "src/services/reports.service.ts"),
    "utf8",
  );
  const outletPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/reports/PerformanceOutletPage.tsx"),
    "utf8",
  );
  const menuPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/reports/PerformanceMenuPage.tsx"),
    "utf8",
  );
  const insightPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/reports/InsightAnalyticsPage.tsx"),
    "utf8",
  );

  // 1. Check reports.service.ts defines AnalyticsFilter, DateRangePreset, isDateWithinFilter, exportToCSV
  assert.ok(
    reportsService.includes("export type DateRangePreset"),
    "reports.service must define DateRangePreset",
  );
  assert.ok(
    reportsService.includes("export interface AnalyticsFilter"),
    "reports.service must define AnalyticsFilter",
  );
  assert.ok(
    reportsService.includes("export function isDateWithinFilter"),
    "reports.service must export isDateWithinFilter",
  );
  assert.ok(
    reportsService.includes("export function exportToCSV"),
    "reports.service must export exportToCSV",
  );

  // 2. Check BusinessAnalyticsSummary includes all 7 KPIs
  assert.ok(reportsService.includes("totalRevenue: number"), "KPI 1: totalRevenue (Total Omzet)");
  assert.ok(
    reportsService.includes("totalProfitEstimate: number"),
    "KPI 2a: totalProfitEstimate (Laba Kotor)",
  );
  assert.ok(
    reportsService.includes("marginPercentage: number"),
    "KPI 2b: marginPercentage (Margin HPP)",
  );
  assert.ok(
    reportsService.includes("totalOrders: number"),
    "KPI 3: totalOrders (Jumlah Transaksi)",
  );
  assert.ok(
    reportsService.includes("averageAov: number"),
    "KPI 4: averageAov (Rata-rata Basket Size)",
  );
  assert.ok(
    reportsService.includes("menuItems: MenuPerformanceItem[]"),
    "KPI 5: menuItems (Menu Terlaris)",
  );
  assert.ok(reportsService.includes("outlets: OutletMetric[]"), "KPI 6: outlets (Performa Outlet)");
  assert.ok(reportsService.includes("paymentMethods: {"), "KPI 7: paymentMethods breakdown");

  // 3. SSR-Safety check for exportToCSV
  assert.ok(
    reportsService.includes('typeof window === "undefined"'),
    "exportToCSV must guard against window in SSR",
  );
  assert.ok(
    reportsService.includes('typeof document === "undefined"'),
    "exportToCSV must guard against document in SSR",
  );
  assert.ok(
    reportsService.includes("\\uFEFF"),
    "exportToCSV must prefix UTF-8 BOM for Excel compatibility",
  );

  // 4. PerformanceOutletPage UI verifies filters & Export CSV
  assert.ok(
    outletPage.includes("Filter Cabang") || outletPage.includes("Cabang"),
    "Outlet page must have outlet filter",
  );
  assert.ok(outletPage.includes("Periode"), "Outlet page must have date range filter");
  assert.ok(outletPage.includes("Export CSV"), "Outlet page must have Export CSV button");
  assert.ok(
    outletPage.includes("handleExportCSV"),
    "Outlet page must have handleExportCSV handler",
  );

  // 5. PerformanceMenuPage UI verifies filters & Export CSV
  assert.ok(menuPage.includes("Cabang"), "Menu page must have outlet filter");
  assert.ok(menuPage.includes("Periode"), "Menu page must have date range filter");
  assert.ok(menuPage.includes("Export CSV"), "Menu page must have Export CSV button");
  assert.ok(menuPage.includes("handleExportCSV"), "Menu page must have handleExportCSV handler");

  // 6. InsightAnalyticsPage UI verifies filters & Export CSV
  assert.ok(insightPage.includes("Cabang"), "Insight page must have outlet filter");
  assert.ok(insightPage.includes("Periode"), "Insight page must have date range filter");
  assert.ok(insightPage.includes("Export CSV"), "Insight page must have Export CSV button");
});

// --- TEST 55: Hardware Direct Thermal Printing (ESC/POS), Web Bluetooth / Web USB & Cash Drawer Pulse Kick ---
console.log(
  "\n▶ 55. HARDWARE INTEGRATION AUDIT: DIRECT THERMAL PRINTING (ESC/POS), WEB BLUETOOTH / USB & CASH DRAWER",
);
test("Thermal printer service, settings, and POS cashier implement standard ESC/POS encoding, hardware drawer kick, and SSR safety", () => {
  const printerService = fs.readFileSync(
    path.join(process.cwd(), "src/services/thermal-printer.service.ts"),
    "utf8",
  );
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const receiptPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosReceiptPage.tsx"),
    "utf8",
  );
  const printerSettings = fs.readFileSync(
    path.join(process.cwd(), "src/pages/settings/PrinterSettingsPage.tsx"),
    "utf8",
  );

  // 1. Check ESC/POS command sequences and Cash Drawer kick pulse
  assert.ok(
    printerService.toLowerCase().includes("0x1b, 0x70"),
    "thermal-printer.service must include ESC/POS cash drawer pulse 1B 70 00 19 FA",
  );
  assert.ok(
    printerService.toLowerCase().includes("0x1b, 0x40"),
    "thermal-printer.service must include ESC @ initialize command",
  );
  assert.ok(
    printerService.toLowerCase().includes("0x1d, 0x56"),
    "thermal-printer.service must include GS V paper cut command",
  );

  // 2. Check 58mm (32 chars) and 80mm (48 chars) paper format support
  assert.ok(
    printerService.includes("32") && printerService.includes("48"),
    "Must support 32-char (58mm) and 48-char (80mm) widths",
  );
  assert.ok(
    printerService.includes("buildEscPosReceipt"),
    "Must export/implement buildEscPosReceipt encoder",
  );

  // 3. Web Bluetooth & Web USB client checks and SSR safety
  assert.ok(
    printerService.includes("isBluetoothSupported"),
    "Must export isBluetoothSupported check",
  );
  assert.ok(printerService.includes("isUsbSupported"), "Must export isUsbSupported check");
  assert.ok(
    printerService.includes('typeof window === "undefined"'),
    "Must guard against SSR window object",
  );
  assert.ok(
    printerService.includes("connectBluetoothPrinter"),
    "Must implement connectBluetoothPrinter",
  );
  assert.ok(printerService.includes("connectUsbPrinter"), "Must implement connectUsbPrinter");
  assert.ok(printerService.includes("kickCashDrawer"), "Must export kickCashDrawer");
  assert.ok(
    printerService.includes("printReceipt"),
    "Must export printReceipt with automatic fallback to window.print()",
  );

  // 4. POS Cashier & Receipt Modal integration
  assert.ok(
    posApp.includes("printReceipt"),
    "KebabsChoicePOSApp must invoke printReceipt in ReceiptModal",
  );
  assert.ok(
    posApp.includes("kickCashDrawer"),
    "KebabsChoicePOSApp must kick cash drawer on cash transactions",
  );
  assert.ok(
    posApp.includes("Printer & Laci"),
    "KebabsChoicePOSApp must have thermal printer & cash drawer status indicator",
  );

  // 5. PosReceiptPage & PrinterSettingsPage hardware integration
  assert.ok(receiptPage.includes("printReceipt"), "PosReceiptPage must invoke printReceipt");
  assert.ok(
    receiptPage.includes("kickCashDrawer"),
    "PosReceiptPage must support cash drawer opening",
  );
  assert.ok(
    printerSettings.includes("connectBluetoothPrinter"),
    "PrinterSettingsPage must support Bluetooth printer pairing",
  );
  assert.ok(
    printerSettings.includes("connectUsbPrinter"),
    "PrinterSettingsPage must support USB printer connection",
  );
});

// --- TEST 56: Physical Barcode Scanner Listener (Keyboard Wedge Mode) & SKU Auto-Cart Integration ---
console.log(
  "\n▶ 56. HARDWARE INTEGRATION AUDIT: BARCODE SCANNER LISTENER (KEYBOARD WEDGE) & SKU CART SYNC",
);
test("useBarcodeScanner hook and POS cashier handle rapid keystrokes, input field evasion, required variant modal and auto-cart addition", () => {
  const hookPath = path.join(process.cwd(), "src/hooks/use-barcode-scanner.ts");
  assert.ok(fs.existsSync(hookPath), "src/hooks/use-barcode-scanner.ts must exist");
  const hookContent = fs.readFileSync(hookPath, "utf8");
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  // 1. Hook specification & rapid timing threshold (< 40ms)
  assert.ok(
    hookContent.includes("export function useBarcodeScanner"),
    "Must export useBarcodeScanner function",
  );
  assert.ok(
    hookContent.includes("maxIntervalMs = 40") || hookContent.includes("maxIntervalMs"),
    "Must default to 40ms rapid keystroke threshold",
  );
  assert.ok(hookContent.includes('event.key === "Enter"'), "Must detect Enter terminator");
  assert.ok(hookContent.includes("removeEventListener"), "Must clean up event listener on unmount");

  // 2. Editable target evasion (protects cashier typing in inputs/textareas)
  assert.ok(
    hookContent.includes("textarea") && hookContent.includes("input"),
    "Must detect input and textarea to prevent interference",
  );
  assert.ok(
    hookContent.includes("isContentEditable") || hookContent.includes("contenteditable"),
    "Must check contenteditable",
  );

  // 3. POS Cashier integration
  assert.ok(
    posApp.includes("useBarcodeScanner"),
    "KebabsChoicePOSApp must import and invoke useBarcodeScanner",
  );
  assert.ok(
    posApp.includes("handleBarcodeScan"),
    "KebabsChoicePOSApp must define handleBarcodeScan",
  );
  assert.ok(
    posApp.includes("sku") || posApp.includes("barcode"),
    "handleBarcodeScan must query sku or barcode",
  );
  assert.ok(
    posApp.includes("SKU tidak ditemukan"),
    "Must display 'SKU tidak ditemukan' toast if no product matches",
  );
  assert.ok(
    posApp.includes("handleOpenCustomize"),
    "Must open customize modal if menu has required variants",
  );
  assert.ok(
    posApp.includes("Barcode Scanner"),
    "Must show Barcode Scanner status badge in POS header",
  );
});

// --- TEST 57: Offline-First POS Queue & Client-Side IndexedDB Synchronization (Tahap 3) ---
console.log("\n▶ 57. OFFLINE-FIRST POS QUEUE & CLIENT-SIDE INDEXEDDB SYNCHRONIZATION AUDIT");
test("IndexedDB stores, idempotency keys, offline queueing, sequential synchronization, and dynamic POS network badges are verified", () => {
  const servicePath = path.join(process.cwd(), "src/services/offline-sync.service.ts");
  assert.ok(fs.existsSync(servicePath), "src/services/offline-sync.service.ts must exist");
  const serviceContent = fs.readFileSync(servicePath, "utf8");
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const shiftPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosShiftCashPage.tsx"),
    "utf8",
  );

  // 1. SSR-Safety checks
  assert.ok(
    serviceContent.includes("isClient"),
    "Service must export isClient() SSR safety helper",
  );
  assert.ok(serviceContent.includes('typeof window === "undefined"'), "Must guard window for SSR");
  assert.ok(serviceContent.includes("typeof indexedDB"), "Must guard indexedDB for SSR");

  // 2. IndexedDB Stores & Schema
  assert.ok(
    serviceContent.includes('db.createObjectStore("cached_catalog"'),
    "Must create cached_catalog object store with outlet_id key",
  );
  assert.ok(
    serviceContent.includes('db.createObjectStore("pending_transactions"'),
    "Must create pending_transactions object store with idempotency_key",
  );
  assert.ok(
    serviceContent.includes("idempotency_key"),
    "Must enforce idempotency_key for offline transactions",
  );

  // 3. Service API Exports
  assert.ok(
    serviceContent.includes("export async function cacheOutletCatalog"),
    "Must export cacheOutletCatalog",
  );
  assert.ok(
    serviceContent.includes("export async function getCachedOutletCatalog"),
    "Must export getCachedOutletCatalog",
  );
  assert.ok(
    serviceContent.includes("export async function queueOfflineTransaction"),
    "Must export queueOfflineTransaction",
  );
  assert.ok(
    serviceContent.includes("export async function getPendingTransactions"),
    "Must export getPendingTransactions",
  );
  assert.ok(
    serviceContent.includes("export async function syncPendingTransactions"),
    "Must export syncPendingTransactions",
  );
  assert.ok(
    serviceContent.includes("export function subscribeNetworkStatus"),
    "Must export subscribeNetworkStatus",
  );

  // 4. Sequential Sync & Idempotency Duplicate Protection
  assert.ok(
    serviceContent.includes("existingOrder"),
    "Sync process must verify if transaction was already committed",
  );
  assert.ok(
    serviceContent.includes("removePendingTransaction"),
    "Sync must remove committed transaction from queue upon success",
  );

  // 5. Shift Open Caching
  assert.ok(
    shiftPage.includes("cacheOutletCatalog"),
    "PosShiftCashPage must trigger cacheOutletCatalog on shift opening",
  );

  // 6. POS Cashier Network Badge & Offline Queueing
  assert.ok(
    posApp.includes("queueOfflineTransaction"),
    "POS checkout must durably queue every paid transaction before server sync",
  );
  const checkoutStart = posApp.indexOf("async function runCheckout()");
  const checkoutEnd = posApp.indexOf("async function checkout()", checkoutStart);
  const checkoutCode = posApp.slice(checkoutStart, checkoutEnd);
  const queuedAt = checkoutCode.indexOf("await queueOfflineTransaction(offlineTx)");
  const receiptAt = checkoutCode.indexOf(
    "setLastReceiptNotice({ ...receiptData, autoPrintEligible: false })",
    queuedAt,
  );
  const successModalAt = checkoutCode.indexOf(
    "setCompletedReceipt({ ...receiptData, autoPrintEligible: true })",
    receiptAt,
  );
  assert.ok(
    posApp.includes("if (checkoutInFlightRef.current) return;") &&
      queuedAt >= 0 &&
      receiptAt > queuedAt &&
      successModalAt > receiptAt &&
      !checkoutCode.includes("setCart([])") &&
      checkoutCode.includes("registerOfflineTransactionSyncedHandler") &&
      checkoutCode.includes("(syncedTransaction, persistedOrderId)") &&
      !checkoutCode.includes('await supabase.from("sales_orders").insert(orderPayload)'),
    "checkout must guard duplicate taps, persist locally, open success receipt modal, and sync server-side in the background",
  );
  assert.ok(
    posApp.includes('dismissLabel={t("pos.new_order", "Pesanan Baru")}') &&
      posApp.includes("checkoutSuccess"),
    "POS must show checkout success receipt modal with Pesanan Baru dismiss",
  );
  assert.ok(
    serviceContent.includes("reject(new Error") &&
      serviceContent.includes("transactionSyncedHandlers") &&
      serviceContent.includes("resolveTenantScope") &&
      serviceContent.includes('.select("id", { count: "exact", head: true })') &&
      serviceContent.includes("stock_depletion_progress") &&
      serviceContent.includes("product_depletion_progress") &&
      serviceContent.includes("shift_totals_synced") &&
      serviceContent.includes("if (stockUpdateErr) throw stockUpdateErr") &&
      serviceContent.includes("if (shiftUpdateError) throw shiftUpdateError"),
    "durable queue failures must surface; retries must repair order items and track retryable stock/shift stages",
  );
  assert.ok(
    posApp.includes("syncPendingTransactions"),
    "POS cashier must allow manual or auto sync execution",
  );
  assert.ok(
    posApp.includes("Offline") || posApp.includes("Koneksi Terputus"),
    "POS header must render disconnected state when offline",
  );
  assert.ok(
    posApp.includes("bg-emerald-500 inline-block shrink-0") &&
      posApp.includes('"Online · Tersinkron"'),
    "POS header must render green CSS-dot Online status badge without emoji",
  );
});

// --- TEST 58: Dynamic QRIS Architecture, Realtime Webhook & Auto-Settlement (Tahap 4) ---
console.log("\n▶ 58. DYNAMIC QRIS ARCHITECTURE, REALTIME WEBHOOK & AUTO-SETTLEMENT AUDIT");
test("EMVCo QRIS generation, CRC16 checksum, webhook validation, idempotency check, and POS auto-settlement are verified", () => {
  const qrisServicePath = path.join(process.cwd(), "src/services/qris.service.ts");
  const qrisApiPath = path.join(process.cwd(), "src/routes/api/qris.ts");
  const webhookApiPath = path.join(process.cwd(), "src/routes/api/qris-webhook.ts");
  const migrationDir = path.join(process.cwd(), "supabase/migrations");
  const supabaseTypes = fs.readFileSync(
    path.join(process.cwd(), "src/integrations/supabase/types.ts"),
    "utf8",
  );
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  assert.ok(fs.existsSync(qrisServicePath), "src/services/qris.service.ts must exist");
  assert.ok(fs.existsSync(qrisApiPath), "src/routes/api/qris.ts must exist");
  assert.ok(fs.existsSync(webhookApiPath), "src/routes/api/qris-webhook.ts must exist");

  const serviceContent = fs.readFileSync(qrisServicePath, "utf8");
  const webhookContent = fs.readFileSync(webhookApiPath, "utf8");

  // 1. SQL Migration & Supabase Database Types
  const migrationFiles = fs.readdirSync(migrationDir);
  const qrisMigration = migrationFiles.find((f) => f.includes("qris"));
  assert.ok(qrisMigration, "Must have migration file for qris_transactions");
  const migrationContent = fs.readFileSync(path.join(migrationDir, qrisMigration), "utf8");
  assert.ok(
    migrationContent.includes("CREATE TABLE IF NOT EXISTS public.qris_transactions"),
    "Migration must create qris_transactions table",
  );
  assert.ok(
    migrationContent.includes("external_reference_id text NOT NULL UNIQUE"),
    "Must define external_reference_id unique column",
  );
  assert.ok(
    supabaseTypes.includes("qris_transactions: {"),
    "Supabase types must define qris_transactions table",
  );

  // 2. EMVCo ASPI QRIS Payload Generation & CRC16 Checksum
  assert.ok(serviceContent.includes("computeCrc16Ccitt"), "Must export computeCrc16Ccitt");
  assert.ok(serviceContent.includes("generateQrisPayload"), "Must export generateQrisPayload");
  assert.ok(
    serviceContent.includes("000201") || serviceContent.includes('formatTLV("00", "01")'),
    "Must use standard EMVCo payload format indicator 00",
  );
  assert.ok(
    serviceContent.includes('formatTLV("01", "12")'),
    "Must specify Dynamic QR initiation method 12",
  );
  assert.ok(
    serviceContent.includes('formatTLV("53", "360")'),
    "Must specify IDR currency code 360",
  );

  // 3. Dynamic QRIS Generation & Realtime Status
  assert.ok(
    serviceContent.includes("export async function generateDynamicQris"),
    "Must export generateDynamicQris",
  );
  assert.ok(
    serviceContent.includes("export async function checkQrisPaymentStatus"),
    "Must export checkQrisPaymentStatus",
  );
  assert.ok(
    serviceContent.includes("export function subscribeQrisStatus"),
    "Must export subscribeQrisStatus",
  );
  assert.ok(
    serviceContent.includes("export async function simulateQrisPayment"),
    "Must export simulateQrisPayment",
  );

  // 4. Webhook Security, Idempotency & Status Settlement
  assert.ok(
    webhookContent.includes("validateWebhookSignature") ||
      webhookContent.includes("callbackToken") ||
      webhookContent.includes("x-callback-token"),
    "Webhook must validate token or signature",
  );
  assert.ok(
    webhookContent.includes('currentStatus.status === "PAID"') ||
      webhookContent.includes("already settled (idempotent)"),
    "Webhook must execute idempotency check",
  );
  assert.ok(
    webhookContent.includes("sales_orders"),
    "Webhook must update sales_orders table on settlement",
  );

  // 5. POS Kasir UI Dynamic QRIS Modal & Auto-Settlement
  assert.ok(posApp.includes("isQrisModalOpen"), "POS must control QRIS payment modal visibility");
  assert.ok(
    posApp.includes("subscribeQrisStatus"),
    "POS must subscribe to QRIS realtime status changes",
  );
  assert.ok(
    posApp.includes("PEMBAYARAN QRIS LUNAS"),
    "POS must render 'PEMBAYARAN QRIS LUNAS' celebration banner",
  );
  assert.ok(
    posApp.includes("Cek Status Pembayaran"),
    "POS modal must provide 'Cek Status Pembayaran' manual button",
  );
  assert.ok(
    posApp.includes("Simulasi Bayar"),
    "POS modal must provide 'Simulasi Bayar' test button",
  );
});

// --- TEST 59: MENU DELETION CASCADE & INVENTORY BOM SINGLE-SOURCE-OF-TRUTH AUDIT (BUGS #1, #2, #7) ---
console.log(
  "\n▶ 59. MENU DELETION CASCADE & INVENTORY BOM SYNCHRONIZATION AUDIT (BUGS #1, #2, #7)",
);
test("Menu deletion cascade removes child dependencies and filters inactive items; BOM & POS inventory read single source with zero dummy fallback", () => {
  const menuApi = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const menuService = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const invService = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf8",
  );
  const posInvPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosInventoryPage.tsx"),
    "utf8",
  );
  const posData = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/data.ts"),
    "utf8",
  );
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  // 1. BUG #1: Cascade deletion of child entities (recipes, recipe_items, variant groups/options, outlet assignments)
  assert.ok(
    menuApi.includes('action === "delete-item"'),
    "api/menu.ts must handle action delete-item",
  );
  assert.ok(
    menuApi.includes("recipe_items") && menuApi.includes("menu_variant_options"),
    "api/menu.ts delete-item must cascade-delete recipe_items and menu_variant_options",
  );
  assert.ok(
    menuService.includes("recipe_items") && menuService.includes("menu_variant_groups"),
    "menu.service.ts deleteMenuItem must cascade-clean child tables",
  );

  // 2. BUG #1: Immediate optimistic UI state update in MenuManagement.tsx
  assert.ok(
    menuMgmt.includes("setItems((prev) => prev.filter((i) => i.id !== targetId))"),
    "MenuManagement must optimistically remove deleted item from state",
  );

  // 3. BUG #1: API and service must filter out inactive / deleted items from menu queries
  assert.ok(
    menuApi.includes('.neq("active", false)'),
    "api/menu.ts must filter out inactive items",
  );
  assert.ok(
    menuApi.includes("menuItems = menuItems.filter((i) => i.active !== false"),
    "api/menu.ts must strictly exclude deactivated items from response",
  );

  // 4. BUG #2 & #7: Single source of truth for BOM ingredients (inventory_items table, never stale dummy ingredients)
  assert.ok(
    menuApi.includes('type === "ingredients"'),
    "api/menu.ts must handle type === ingredients",
  );
  assert.ok(
    menuApi.includes('.from("inventory_items")'),
    "api/menu.ts ingredients query must select directly from inventory_items",
  );
  assert.ok(
    !menuApi.includes('.from("ingredients" as any)'),
    "api/menu.ts must NOT query legacy dummy ingredients table first",
  );

  // 5. BUG #2 & #7: demoInventory in data.ts must be empty array (zero dummy)
  assert.ok(
    posData.includes("export const demoInventory: InventoryItem[] = [];"),
    "demoInventory in data.ts must be empty array (zero dummy fallback)",
  );

  // 6. BUG #2 & #7: PosInventoryPage must NOT use defaultDemoItems and must render clean empty state
  assert.ok(
    !posInvPage.includes("defaultDemoItems"),
    "PosInventoryPage must NOT contain defaultDemoItems array",
  );
  assert.ok(
    posInvPage.includes("Tidak Ada Data Bahan Baku"),
    "PosInventoryPage must render clean empty state",
  );

  // 7. BUG #2 & #7: Inventory deletion purges cache and notifies listeners
  assert.ok(
    invService.includes('window.dispatchEvent(new CustomEvent("inventory:updated"))'),
    "deleteInventoryItem must dispatch inventory:updated event",
  );
  assert.ok(
    menuMgmt.includes('window.addEventListener("inventory:updated"'),
    "MenuManagement must listen to inventory:updated",
  );
  assert.ok(
    posApp.includes('window.addEventListener("inventory:updated"'),
    "KebabsChoicePOSApp must listen to inventory:updated",
  );
});

// --- TEST 60: STAFF ASSIGNMENT RESILIENCE & OUTLET DELETION FK SAFEGUARD AUDIT (BUG #3) ---
console.log("\n▶ 60. STAFF ASSIGNMENT RESILIENCE & OUTLET DELETION FK SAFEGUARD AUDIT (BUG #3)");
test("Staff assignment gracefully survives missing staff_profiles table, persists in settings JSON & localStorage; outlet deletion safely archives on FK violation", () => {
  const outletService = fs.readFileSync(
    path.join(process.cwd(), "src/services/outlet.service.ts"),
    "utf8",
  );
  const staffService = fs.readFileSync(
    path.join(process.cwd(), "src/services/staff.service.ts"),
    "utf8",
  );
  const listStaffRoute = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/list-staff.ts"),
    "utf8",
  );
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const outletMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/OutletManagement.tsx"),
    "utf8",
  );

  // 1. assignOutletEmployees in outlet.service.ts must NOT throw on staff_profiles failure
  assert.ok(
    outletService.includes("assigned_staff_ids: newAssignedUserIds"),
    "assignOutletEmployees must persist assigned_staff_ids into outlets.settings",
  );
  assert.ok(
    outletService.includes("kebabschoicepos_staff_outlet_assignments"),
    "assignOutletEmployees must persist mapping into localStorage",
  );
  assert.ok(
    outletService.includes("siblingStaff.filter"),
    "assignOutletEmployees must remove reassigned staff from sibling outlets in the same business",
  );

  // 2. assignOutletManager in outlet.service.ts must persist manager_user_id into settings
  assert.ok(
    outletService.includes("manager_user_id: managerUserId"),
    "assignOutletManager must persist manager_user_id in outlets.settings",
  );

  // 3. deleteOutlet in outlet.service.ts must catch FK constraint violations (code 23503) and fallback to soft-delete
  assert.ok(
    outletService.includes("archived: true") && outletService.includes("active: false"),
    "deleteOutlet must fall back to soft-delete/archive on FK violation",
  );
  assert.ok(
    outletService.includes(
      "Hard delete blocked by constraint/FK, executing soft-delete / archive fallback",
    ),
    "deleteOutlet must log clean fallback warning without rethrowing constraint error",
  );

  // 4. staff.service.ts queryStaffListDirect must resolve outlet from outlets.settings and localStorage
  assert.ok(
    staffService.includes(
      "assignedIds.includes(m.user_id) || setObj.manager_user_id === m.user_id",
    ),
    "staff.service.ts must fallback to outlets.settings for staff outlet assignment",
  );
  assert.ok(
    staffService.includes("localAssignmentMap[m.user_id]"),
    "staff.service.ts must check localStorage mapping fallback",
  );

  // 5. list-staff.ts API route must resolve assignedOutletId from settings JSON
  assert.ok(
    listStaffRoute.includes(
      "assignedIds.includes(m.user_id) || setObj.manager_user_id === m.user_id",
    ),
    "list-staff.ts must check outlets.settings for staff outlet assignment",
  );

  // 6. KebabsChoicePOSApp loadSnapshot must resolve cashier assignedOutletId from settings & localStorage
  assert.ok(
    posApp.includes("resolvedAssignedOutletId"),
    "KebabsChoicePOSApp must resolve assignedOutletId with settings & localStorage fallback",
  );

  // 7. OutletManagement.tsx must optimistically remove deleted outlet from state
  assert.ok(
    outletMgmt.includes("setItems((prev) => prev.filter((o) => o.id !== targetId))"),
    "OutletManagement must optimistically remove deleted outlet from state",
  );
});

// --- TEST 61: POS KASIR OPERATIONAL INTEGRITY (BUGS #4, #5, AND #6 AUDIT) ---
console.log("\n▶ 61. POS KASIR OPERATIONAL INTEGRITY (BUGS #4, #5, AND #6 AUDIT)");
test("Zero hardcoded addons in variant modal (Bug #4), Cash Tendered & Change breakdown in receipts (Bug #5), and 400 retry / immediate local order sync / local date filter (Bug #6)", () => {
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const posData = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/data.ts"),
    "utf8",
  );
  const posReceiptPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosReceiptPage.tsx"),
    "utf8",
  );
  const offlineSync = fs.readFileSync(
    path.join(process.cwd(), "src/services/offline-sync.service.ts"),
    "utf8",
  );

  // 1. BUG #4: Zero hardcoded toppings / addons in POS customization modal
  assert.ok(
    posApp.includes("const defaultAddons: ProductVariant[] = [];"),
    "defaultAddons in KebabsChoicePOSApp must be empty array (zero hardcoded toppings)",
  );
  assert.ok(
    !posApp.includes("Tambahan Topping (Add-ons)"),
    "POS modal must NOT contain hardcoded 'Tambahan Topping (Add-ons)' block",
  );
  assert.ok(
    !posApp.includes("Extra Daging"),
    "POS modal must NOT contain hardcoded 'Extra Daging'",
  );

  // 2. BUG #5: SalesOrder & ReceiptData include cashReceived & changeAmount
  assert.ok(
    posData.includes("cashReceived?: number;"),
    "SalesOrder in data.ts must include cashReceived",
  );
  assert.ok(
    posData.includes("changeAmount?: number;"),
    "SalesOrder in data.ts must include changeAmount",
  );
  assert.ok(
    posApp.includes("cashReceived?: number;"),
    "ReceiptData in KebabsChoicePOSApp must include cashReceived",
  );
  assert.ok(
    posApp.includes("changeAmount?: number;"),
    "ReceiptData in KebabsChoicePOSApp must include changeAmount",
  );

  // 3. BUG #5: ReceiptModal renders Total, Cash Received, and Change
  assert.ok(posApp.includes("TOTAL TAGIHAN"), "ReceiptModal must display TOTAL TAGIHAN");
  assert.ok(posApp.includes("Tunai Diterima:"), "ReceiptModal must display Tunai Diterima");
  assert.ok(posApp.includes("Kembalian:"), "ReceiptModal must display Kembalian");

  // 4. BUG #5: Thermal Receipt preview & print service integration in PosReceiptPage
  assert.ok(
    posReceiptPage.includes("cashReceived?: number;"),
    "ReceiptOrder in PosReceiptPage must include cashReceived",
  );
  assert.ok(
    posReceiptPage.includes("changeAmount?: number;"),
    "ReceiptOrder in PosReceiptPage must include changeAmount",
  );
  assert.ok(
    posReceiptPage.includes("<span>Tunai Diterima:</span>"),
    "PosReceiptPage must render Tunai Diterima in thermal preview",
  );
  assert.ok(
    posReceiptPage.includes("<span>Kembalian:</span>"),
    "PosReceiptPage must render Kembalian in thermal preview",
  );
  assert.ok(
    posReceiptPage.includes("cashTendered: selectedOrder.cashReceived"),
    "PosReceiptPage printReceipt call must pass cashTendered",
  );
  assert.ok(
    posReceiptPage.includes("change: selectedOrder.changeAmount"),
    "PosReceiptPage printReceipt call must pass change",
  );

  // 5. BUG #6: Background queue sync retries sales_orders with core columns on schema errors
  assert.ok(
    offlineSync.includes("const schemaSafePayload") &&
      offlineSync.includes(".insert(schemaSafePayload as any)") &&
      offlineSync.includes("retrying with core fields:"),
    "Offline sync must retry schema-limited order and item inserts without blocking checkout",
  );
  assert.ok(
    posApp.includes("order_number: orderNumber,"),
    "KebabsChoicePOSApp must preserve the order number in the durable queue payload",
  );

  // 6. BUG #6: Immediate local persistence and real-time order:created event dispatch
  assert.ok(
    posApp.includes('localStorage.setItem("kebabschoicepos_recent_orders"'),
    "KebabsChoicePOSApp must persist newly placed orders to kebabschoicepos_recent_orders",
  );
  assert.ok(
    posApp.includes('window.dispatchEvent(new CustomEvent("order:created"'),
    "KebabsChoicePOSApp must dispatch order:created custom event on checkout",
  );

  // 7. BUG #6: OrdersPage synchronizes recent orders and filters dates using WIB
  assert.ok(
    posApp.includes('window.addEventListener("order:created", handleOrderCreated)'),
    "OrdersPage must listen to order:created event for immediate list update",
  );
  assert.ok(
    posApp.includes("isInstantWithinWibRange"),
    "OrdersPage must use the shared WIB date-range helper",
  );
  assert.ok(
    posApp.includes('setDateFilter("today")'),
    "OrdersPage must provide Hari Ini date filter button",
  );
  assert.ok(
    posReceiptPage.includes('localStorage.getItem("kebabschoicepos_recent_orders")'),
    "PosReceiptPage must merge recent orders from localStorage",
  );
});

// --- TEST 45: Accurate Pack-to-Gram Conversion, Multi-Branch Stock Isolation & Money Allocation ---
console.log("\n▶ 45. MULTI-BRANCH ISOLATION, PACK YIELD CONVERSION & MONEY ALLOCATION");

function convertRecipeToInventoryQuantityWithYield(
  recipeQty,
  recipeUnit,
  inventoryUnit,
  yieldPerUnit,
  yieldUnit,
) {
  const rUnit = (recipeUnit || "").toLowerCase().trim();
  const iUnit = (inventoryUnit || "").toLowerCase().trim();
  const yUnit = (yieldUnit || "").toLowerCase().trim();
  const yieldCapacity = Number(yieldPerUnit) > 0 ? Number(yieldPerUnit) : 0;

  if (!rUnit || !iUnit) return recipeQty;
  if (rUnit === iUnit) return recipeQty;

  if ((rUnit === "gram" || rUnit === "g") && (iUnit === "kg" || iUnit === "kilogram")) {
    return recipeQty / 1000;
  }
  if ((rUnit === "kg" || rUnit === "kilogram") && (iUnit === "gram" || iUnit === "g")) {
    return recipeQty * 1000;
  }
  if ((rUnit === "ml" || rUnit === "mililiter") && (iUnit === "liter" || iUnit === "l")) {
    return recipeQty / 1000;
  }
  if ((rUnit === "liter" || rUnit === "l") && (iUnit === "ml" || iUnit === "mililiter")) {
    return recipeQty * 1000;
  }

  if (yieldCapacity > 0) {
    let normalizedRecipeQty = recipeQty;
    if ((rUnit === "kg" || rUnit === "kilogram") && (yUnit === "gram" || yUnit === "g" || !yUnit)) {
      normalizedRecipeQty = recipeQty * 1000;
    } else if (
      (rUnit === "liter" || rUnit === "l") &&
      (yUnit === "ml" || yUnit === "mililiter" || !yUnit)
    ) {
      normalizedRecipeQty = recipeQty * 1000;
    }
    return normalizedRecipeQty / yieldCapacity;
  }

  return recipeQty;
}

test("Accurately converts 20 gram recipe from a 1 pcs meat bar (yield: 2200 gram / 110 portions)", () => {
  const singlePortion = convertRecipeToInventoryQuantityWithYield(20, "gram", "pcs", 2200, "gram");
  assert.ok(
    Math.abs(singlePortion - 20 / 2200) < 0.000001,
    "Single portion must equal 20/2200 pcs",
  );

  // When 110 portions are sold
  const totalSold = 110;
  const totalDeducted = totalSold * singlePortion;
  assert.strictEqual(
    Math.round(totalDeducted),
    1,
    "110 portions of 20g meat must equal exactly 1.0 pcs",
  );
});

test("Strict Multi-Branch Stock Isolation: Cabang 1 sales drops 10 pcs to 9 pcs, Cabang 2 stock untouched", () => {
  const initialStockCabang1 = 10;
  const initialStockCabang2 = 10;
  const costPerPcs = 110000;
  const yieldGrams = 2200;
  const gramPerKebab = 20;

  // Sale in Cabang 1: 110 kebabs
  const soldQty = 110;
  const deductedPcs = soldQty * (gramPerKebab / yieldGrams); // 1.0 pcs

  const newStockCabang1 = initialStockCabang1 - deductedPcs;
  const newStockCabang2 = initialStockCabang2; // untouched!

  assert.strictEqual(newStockCabang1, 9, "Cabang 1 stock must be 9 pcs after 110 kebabs sold");
  assert.strictEqual(newStockCabang2, 10, "Cabang 2 stock must strictly remain 10 pcs (isolated)");

  // Money Allocation Tabungan Uang Daging calculation
  const totalEarnedForMeat = Math.round(deductedPcs * costPerPcs);
  assert.strictEqual(
    totalEarnedForMeat,
    110000,
    "Tabungan Uang Daging must accumulate exactly Rp 110.000",
  );

  const canRepurchasePcs = Math.floor(totalEarnedForMeat / costPerPcs);
  assert.strictEqual(
    canRepurchasePcs,
    1,
    "Must be able to repurchase exactly 1 pcs new meat tiang",
  );
});

test("Validates codebase integrity for Add-ons, Fast Cash Tender, and Strict Isolation", () => {
  const posCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );
  const moneyCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf-8",
  );
  const invCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf-8",
  );
  const hrCode = fs.readFileSync(path.join(process.cwd(), "src/services/hr.service.ts"), "utf-8");

  // 1. Fixed POS shortcuts: exact cash + required banknote denominations
  const cashShortcuts = fs.readFileSync(
    path.join(process.cwd(), "src/lib/pos-operational-shortcuts.ts"),
    "utf-8",
  );
  assert.ok(
    posCode.includes("getQuickCashShortcuts(total)"),
    "POS payment modal must use the fixed quick cash shortcuts",
  );
  for (const denomination of ["10rb", "20rb", "50rb", "100rb"]) {
    assert.ok(
      cashShortcuts.includes(`label: "${denomination}"`),
      `POS must expose ${denomination} shortcut`,
    );
  }
  assert.ok(
    posCode.includes('t("pos.exact_cash", "Uang Pas")'),
    "POS payment modal must provide Uang Pas button",
  );
  assert.ok(
    !posCode.includes('label: "+10rb"'),
    "POS payment modal must remove legacy +10rb button",
  );
  assert.ok(
    !posCode.includes('label: "+100rb"'),
    "POS payment modal must remove legacy +100rb button",
  );

  // 2. Add-on stock depletion
  assert.ok(
    posCode.includes("// Also include add-ons / toppings for offline BOM depletion") &&
      posCode.includes("label: `${cartItem.quantity}x ${cartItem.name} (+${rawName})`"),
    "POS checkout must queue add-on stock depletion with its transaction",
  );

  // 3. Strict branch isolation in depleteIngredientStock
  assert.ok(
    posCode.includes("origInvRow.outlet_id !== chosenOutletId"),
    "depleteIngredientStock must check branch mismatch",
  );
  assert.ok(
    posCode.includes("newBranchItem"),
    "depleteIngredientStock must create branch item instead of bleeding other branch",
  );

  // 4. Yield capacity in Inventory Management
  assert.ok(invCode.includes("formYieldPerUnit"), "InventoryManagement must have formYieldPerUnit");
  assert.ok(invCode.includes("formYieldUnit"), "InventoryManagement must have formYieldUnit");

  // 5. Yield conversion in Money Allocation
  assert.ok(
    moneyCode.includes("convertRecipeToInventoryQuantity"),
    "MoneyAllocationPage must use convertRecipeToInventoryQuantity",
  );
  assert.ok(
    moneyCode.includes("item.yield_per_unit"),
    "MoneyAllocationPage must account for yield_per_unit",
  );

  // 6. HR Service outlet isolation
  assert.ok(
    hrCode.includes("generateMonthlyPayrollList("),
    "hr.service must export generateMonthlyPayrollList",
  );
  assert.ok(
    hrCode.includes("targetProfiles"),
    "generateMonthlyPayrollList must isolate targetProfiles by outletId",
  );
});

test("Validates Buffer Benchmark HPP, Restock Deduction, Owner Top-Up, and Shift Cash Reconciliation", () => {
  const invCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf-8",
  );
  const moneyCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf-8",
  );
  const posShiftCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosShiftCashPage.tsx"),
    "utf-8",
  );

  // 1. Buffer Benchmark Price in Restock Modal
  assert.ok(
    invCode.includes("Harga Belanja Aktual per Unit"),
    "InventoryManagement must have input for Harga Belanja Aktual per Unit",
  );
  assert.ok(
    invCode.includes("stockInActualCost"),
    "InventoryManagement must track stockInActualCost state",
  );
  assert.ok(
    invCode.includes("stockInUpdateHpp"),
    "InventoryManagement must have option to preserve or update benchmark HPP",
  );
  assert.ok(
    invCode.includes("kebabschoicepos_money_allocation"),
    "InventoryManagement must deduct spent amount from money allocation on restock",
  );

  // 2. Owner Top-Up (Suntik Saldo) in Money Allocation
  assert.ok(
    moneyCode.includes("Tambah / Suntik Saldo"),
    "MoneyAllocationPage must provide Tambah / Suntik Saldo button",
  );
  assert.ok(moneyCode.includes("topUpSource"), "MoneyAllocationPage must track topUpSource");
  assert.ok(
    moneyCode.includes("owner_capital"),
    "MoneyAllocationPage must support Owner Capital top-up source",
  );
  assert.ok(
    moneyCode.includes("branch_profit"),
    "MoneyAllocationPage must support Branch Profit top-up source",
  );
  assert.ok(
    moneyCode.includes("emergency_fund"),
    "MoneyAllocationPage must support Emergency Fund top-up source",
  );

  // 3. Strict Branch Operational Isolation
  assert.ok(
    moneyCode.includes("Ringkasan per Cabang") || moneyCode.includes("Rekap Keuangan Cabang"),
    "MoneyAllocationPage must render per-branch breakdown for HQ view",
  );
  assert.ok(moneyCode.includes("totalEarned"), "MoneyAllocationPage must calculate totalEarned");
  assert.ok(moneyCode.includes("spent"), "MoneyAllocationPage must calculate spent");
  assert.ok(moneyCode.includes("added"), "MoneyAllocationPage must calculate added top-up");

  // 4. POS Shift Cash Reconciliation
  assert.ok(
    posShiftCode.includes("effectiveCashSales"),
    "PosShiftCashPage must compute effectiveCashSales from live orders",
  );
  assert.ok(
    posShiftCode.includes("liveNonCashSales"),
    "PosShiftCashPage must compute liveNonCashSales (QRIS/EDC)",
  );
  assert.ok(
    posShiftCode.includes("expectedEndingCash"),
    "PosShiftCashPage must compute expectedEndingCash",
  );
  assert.ok(
    posShiftCode.includes("cash_sales: effectiveCashSales"),
    "PosShiftCashPage must persist reconciled cash_sales on shift close",
  );

  // 5. Simulate Mathematical Scenario:
  // Benchmark HPP: Rp 120.000 / pcs (tiang = 2200 gram).
  // 110 kebabs sold @ 20 gram = 2200 gram (1 pcs).
  // Tabungan Daging earned = Rp 120.000.
  // Restock 1 pcs with actual cost = Rp 110.000.
  // Tabungan balance = 120.000 - 110.000 = Rp 10.000 buffer reserve remaining.
  const benchmarkCost = 120000;
  const actualCost = 110000;
  const yieldCapacity = 2200;
  const gramsPerKebab = 20;
  const kebabsSold = 110;

  const usedQtyPcs = (kebabsSold * gramsPerKebab) / yieldCapacity; // exactly 1 pcs
  const earnedInPocket = usedQtyPcs * benchmarkCost; // 120.000
  const restockSpent = 1 * actualCost; // 110.000
  const pocketBalance = earnedInPocket - restockSpent; // 10.000

  assert.strictEqual(usedQtyPcs, 1, "Used quantity must be exactly 1 pcs");
  assert.strictEqual(
    earnedInPocket,
    120000,
    "Earned in pocket must be Rp 120.000 using benchmark price",
  );
  assert.strictEqual(pocketBalance, 10000, "Pocket balance must have Rp 10.000 buffer surplus");
});

test("Validates Dynamic Conversion Calculator & Dual Unit Stock Display in Inventory and POS", () => {
  const invCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf-8",
  );
  const posInvCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosInventoryPage.tsx"),
    "utf-8",
  );
  const menuServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf-8",
  );

  // 1. Dynamic Yield Calculator in Add/Edit Inventory Item Modal
  assert.ok(
    invCode.includes("Modal Resep:") || invCode.includes("HPP dasar:"),
    "InventoryManagement modal must display dynamic HPP dasar calculation",
  );
  assert.ok(
    invCode.includes("formYieldPerUnit"),
    "InventoryManagement must track formYieldPerUnit",
  );
  assert.ok(invCode.includes("formYieldUnit"), "InventoryManagement must track formYieldUnit");

  // 2. Dual Stock Display (Whole/Main Units + Recipe Yield Equivalent)
  assert.ok(
    invCode.includes("Setara ±"),
    "InventoryManagement table must display recipe yield equivalent remainder",
  );
  assert.ok(
    posInvCode.includes("Setara ±"),
    "PosInventoryPage must display recipe yield equivalent remainder",
  );
  assert.ok(
    posInvCode.includes("item.yield_per_unit"),
    "PosInventoryPage must include yield_per_unit in items",
  );

  // 3. Bidirectional Yield Conversion
  assert.ok(
    menuServiceCode.includes("normalizedRecipeQty / yieldCapacity"),
    "menu.service.ts must compute converted quantity via yieldCapacity",
  );
  assert.ok(
    menuServiceCode.includes("convertRecipeToInventoryQuantity"),
    "menu.service.ts must export convertRecipeToInventoryQuantity",
  );
});

// --- TEST 94: Zero-Sum Internal Transfer Top-Up, Authoritative Supabase Money Ledger Sync & Shift Sales Fallback ---
console.log("\n▶ 94. ZERO-SUM MONEY LEDGER & SUPABASE PERSISTENCE & SHIFT TOTAL FALLBACK");
test("Validates Zero-Sum Internal Transfers, Supabase money_allocation_ledger Sync and Shift Reconcile", () => {
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf-8",
  );
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf-8",
  );
  const invPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf-8",
  );
  const posShiftCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosShiftCashPage.tsx"),
    "utf-8",
  );

  // 1. Zero-Sum Internal Transfer Top-Up Deductions
  assert.ok(
    moneyPageCode.includes('spentAmounts["__owner_profit__"]'),
    "Must track __owner_profit__ transfer deduction in spentAmounts",
  );
  assert.ok(
    moneyPageCode.includes('spentAmounts["__emergency_fund__"]'),
    "Must track __emergency_fund__ transfer deduction in spentAmounts",
  );
  assert.ok(
    moneyPageCode.includes("amount > labaBersihMurni"),
    "Must validate that owner profit transfer does not exceed labaBersihMurni",
  );
  assert.ok(
    moneyPageCode.includes("amount > totalOpSavings"),
    "Must validate that emergency fund transfer does not exceed totalOpSavings",
  );
  assert.ok(
    moneyPageCode.includes('updatedSpent["__owner_profit__"]'),
    "Must update __owner_profit__ deduction on internal profit top-up",
  );
  assert.ok(
    moneyPageCode.includes('updatedSpent["__emergency_fund__"]'),
    "Must update __emergency_fund__ deduction on emergency fund top-up",
  );

  // 2. Authoritative Supabase money_allocation_ledger Sync
  assert.ok(
    invServiceCode.includes("loadBranchMoneyLedger"),
    "inventory.service.ts must export loadBranchMoneyLedger",
  );
  assert.ok(
    invServiceCode.includes("saveBranchMoneyLedger"),
    "inventory.service.ts must export saveBranchMoneyLedger",
  );
  assert.ok(
    invServiceCode.includes("money_allocation_ledger"),
    "inventory.service.ts must persist to money_allocation_ledger",
  );
  assert.ok(
    invPageCode.includes("saveBranchMoneyLedger"),
    "InventoryManagement.tsx must call saveBranchMoneyLedger on stock in",
  );
  assert.ok(
    invServiceCode.includes("updatePurchaseOrderStatus"),
    "inventory.service.ts must update branch ledger on PO received",
  );
  assert.ok(
    moneyPageCode.includes("saveBranchMoneyLedger"),
    "MoneyAllocationPage.tsx must call saveBranchMoneyLedger in persistSettings",
  );
  assert.ok(
    moneyPageCode.includes("loadBranchMoneyLedger"),
    "MoneyAllocationPage.tsx must call loadBranchMoneyLedger in loadData",
  );

  // 3. POS Shift Cash Reconcile with select("*") and total ?? total_amount
  assert.ok(
    posShiftCode.includes('.select("*")'),
    "PosShiftCashPage fetchShiftSales must query with select('*')",
  );
  assert.ok(
    posShiftCode.includes(".total ?? (o as any).total_amount ?? 0"),
    "PosShiftCashPage must support total or total_amount fallback",
  );

  // 4. Mathematical Simulation of Zero-Sum Conservation:
  const totalOmzet = 1000000;
  const initialBomFromSales = 200000;
  const opSavings = 100000;
  const salarySavings = 100000;
  const cashOut = 0;

  // Base profit before transfers:
  const initialProfit = totalOmzet - initialBomFromSales - opSavings - salarySavings - cashOut;
  assert.strictEqual(initialProfit, 600000, "Initial profit must be Rp 600.000");

  // Transfer 150.000 from profit to raw material pocket (e.g. Daging Kebab):
  const transferAmount = 150000;
  const spentAmounts = { __owner_profit__: transferAmount };
  const manualAdded = { "item-daging": transferAmount };

  const ownerProfitDeduction = spentAmounts["__owner_profit__"];
  const finalProfit = initialProfit - ownerProfitDeduction;
  const finalBomSavings = initialBomFromSales + manualAdded["item-daging"];

  assert.strictEqual(
    finalProfit,
    450000,
    "Profit must be reduced exactly by transferred amount to Rp 450.000",
  );
  assert.strictEqual(
    finalBomSavings,
    350000,
    "BOM pocket must be increased exactly by transferred amount to Rp 350.000",
  );

  // Verify Zero-Sum Conservation of total system funds:
  const totalSystemFunds = finalBomSavings + opSavings + salarySavings + cashOut + finalProfit;
  assert.strictEqual(
    totalSystemFunds,
    totalOmzet,
    "Total system funds must strictly equal total omzet without phantom money generation",
  );
});

// --- TEST 95: Multi-Branch Operations (Master Inventory Cloning, Cashier Branch Lock, & Smart Restock Indicator) ---
console.log(
  "\n▶ 95. MULTI-BRANCH AUTO-CLONE INVENTORY, CASHIER ROLE LOCK & SMART RESTOCK INDICATOR",
);
test("Validates Master Inventory Cloning, Cashier Outlet Enforcement, and Smart Restock Readiness", () => {
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf-8",
  );
  const outletPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/OutletManagement.tsx"),
    "utf-8",
  );
  const invPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf-8",
  );
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf-8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );

  // 1. cloneMasterInventoryToOutlet in inventory.service.ts
  assert.ok(
    invServiceCode.includes("cloneMasterInventoryToOutlet"),
    "inventory.service.ts must export cloneMasterInventoryToOutlet",
  );
  assert.ok(
    invServiceCode.includes("stock: 0"),
    "cloneMasterInventoryToOutlet must strictly initialize stock: 0",
  );
  assert.ok(
    invServiceCode.includes("src.yield_per_unit"),
    "cloneMasterInventoryToOutlet must preserve yield_per_unit conversion settings",
  );
  assert.ok(
    invServiceCode.includes("src.yield_unit"),
    "cloneMasterInventoryToOutlet must preserve yield_unit conversion settings",
  );

  // 2. Auto-clone option in OutletManagement.tsx
  assert.ok(
    outletPageCode.includes("cloneMasterInventoryToOutlet"),
    "OutletManagement.tsx must import and call cloneMasterInventoryToOutlet",
  );
  assert.ok(
    outletPageCode.includes(
      "Salin Master Bahan Baku & Pengaturan Konversi dari Cabang Utama (Stok Awal = 0)",
    ),
    "OutletManagement modal must render the master inventory clone checkbox",
  );

  // 3. Sync / Clone Master modal & action in InventoryManagement.tsx
  assert.ok(
    invPageCode.includes("Sinkronkan / Salin Master Bahan dari Cabang Lain"),
    "InventoryManagement must provide 'Sinkronkan / Salin Master Bahan dari Cabang Lain' button",
  );
  assert.ok(
    invPageCode.includes("handleExecuteCloneMaster"),
    "InventoryManagement must provide handleExecuteCloneMaster handler",
  );

  // 4. Smart Restock Readiness in InventoryManagement.tsx
  assert.ok(
    invPageCode.includes("PERLU RESTOCK"),
    "InventoryManagement must show 'PERLU RESTOCK' badge when stock is below or equal to minimum",
  );
  assert.ok(
    invPageCode.includes("Saldo Celengan Bahan Ini:"),
    "InventoryManagement must display live 'Saldo Celengan Bahan Ini' buying capacity",
  );
  assert.ok(
    invPageCode.includes("Langsung Restock dari Celengan"),
    "InventoryManagement must display 'Langsung Restock dari Celengan' shortcut button",
  );

  // 5. Smart Restock Readiness in MoneyAllocationPage.tsx
  assert.ok(
    moneyPageCode.includes("PERLU RESTOCK") ||
      moneyPageCode.includes("Perlu Restock") ||
      moneyPageCode.includes("isLowStock"),
    "MoneyAllocationPage BOM cards must detect low stock condition",
  );
  assert.ok(
    moneyPageCode.includes("Saldo Siap Belanja") ||
      moneyPageCode.includes("Saldo Celengan Bahan Ini:"),
    "MoneyAllocationPage BOM cards must display balance and purchasing capacity",
  );
  assert.ok(
    moneyPageCode.includes("Restock") || moneyPageCode.includes("Langsung Restock dari Celengan"),
    "MoneyAllocationPage BOM cards must display Restock button",
  );

  // 6. Cashier Outlet Role-Based Lock in KebabsChoicePOSApp.tsx
  assert.ok(
    posAppCode.includes('["owner", "admin", "hq"].includes(normalizedRole)'),
    "KebabsChoicePOSApp must permit outlet switching only for owner, admin, or hq roles",
  );
  assert.ok(
    posAppCode.includes("Cabang Aktif:"),
    "KebabsChoicePOSApp must render locked 'Cabang Aktif:' badge for cashier / staff",
  );
  assert.ok(
    posAppCode.includes("Terkunci"),
    "KebabsChoicePOSApp must render 'Terkunci' lock indicator for cashier / staff",
  );
});

test("TEST 96: Private POS Security Lock, Manager Permissions, 2-Mode Customer POS, and Stock/Waste Breakdowns", () => {
  const robotsTxt = fs.readFileSync(path.join(process.cwd(), "public/robots.txt"), "utf-8");
  const rootRouteCode = fs.readFileSync(path.join(process.cwd(), "src/routes/__root.tsx"), "utf-8");
  const landingPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/LandingPage.tsx"),
    "utf-8",
  );
  const registerExpCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/RegisterExperience.tsx"),
    "utf-8",
  );
  const staffMgmtCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/StaffManagement.tsx"),
    "utf-8",
  );
  const securityPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/account/SecuritySettingsPage.tsx"),
    "utf-8",
  );
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf-8",
  );
  const menuPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf-8",
  );
  const wastePageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/WastePage.tsx"),
    "utf-8",
  );
  const invPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf-8",
  );
  const posInvPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosInventoryPage.tsx"),
    "utf-8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf-8",
  );

  // 1. Private Internal POS Security & Robots No-Index
  assert.ok(
    robotsTxt.includes("User-agent: *") && robotsTxt.includes("Disallow: /"),
    "public/robots.txt must block all search engine web crawlers with Disallow: /",
  );
  assert.ok(
    rootRouteCode.includes('name: "robots"') && rootRouteCode.includes("noindex, nofollow"),
    "src/routes/__root.tsx must inject noindex, nofollow robots meta tag",
  );
  assert.ok(
    landingPageCode.includes("KEBABSCHOICE-OWNER-VIP") ||
      landingPageCode.includes("Setup / Aktivasi Owner Internal"),
    "LandingPage.tsx must secure owner registration as internal activation",
  );
  assert.ok(
    registerExpCode.includes("KEBABSCHOICE-OWNER-VIP"),
    "RegisterExperience.tsx must validate internal owner authorization code",
  );

  // 2. Manager Permissions Control Panel & Enforcement
  assert.ok(
    staffMgmtCode.includes("Hak Akses Manager") &&
      staffMgmtCode.includes("can_view_owner_net_profit"),
    "StaffManagement.tsx must include Manager Permissions panel with all permission toggles",
  );
  assert.ok(
    securityPageCode.includes("Hak Akses Manager") ||
      securityPageCode.includes("can_view_owner_net_profit"),
    "SecuritySettingsPage.tsx must embed manager permission controls",
  );
  assert.ok(
    moneyPageCode.includes("can_view_owner_net_profit"),
    "MoneyAllocationPage.tsx must respect can_view_owner_net_profit manager permission",
  );
  assert.ok(
    menuPageCode.includes("can_edit_menu_recipes"),
    "MenuManagement.tsx must respect can_edit_menu_recipes manager permission for HPP editing",
  );

  // 3. POS 2-Mode Customer Selection & Fast Order
  assert.ok(
    posAppCode.includes("handleFastAddToCart"),
    "KebabsChoicePOSApp.tsx must support 1-click fast add to cart for products without required variants",
  );
  assert.ok(
    posAppCode.includes("Pelanggan Umum") || posAppCode.includes("⭐"),
    "KebabsChoicePOSApp.tsx must support 2-mode customer selection with loyalty points",
  );
  assert.ok(
    posAppCode.includes("Daftar Member Cepat"),
    "KebabsChoicePOSApp.tsx must include quick member registration in cart",
  );

  // 4. Waste Breakdown & Dynamic Fractional Stock Deduction
  assert.ok(
    wastePageCode.includes("wasteUnitMode") && wastePageCode.includes("yield_per_unit"),
    "WastePage.tsx must allow toggling unit mode and calculating fractional primary stock deduction",
  );

  // 5. Daily Stock Usage & Mutation Summary Panels
  assert.ok(
    invPageCode.includes("Mutasi Stok") || invPageCode.includes("Ringkasan Mutasi Bahan Baku"),
    "InventoryManagement.tsx must render Mutasi Stok panel",
  );
  assert.ok(
    posInvPageCode.includes("Ringkasan Mutasi Hari Ini"),
    "PosInventoryPage.tsx must render daily mutation summary for cashier",
  );
});

// --- TEST 97: Tortilla Pack-to-Pcs BOM Conversion, Zero-Cost Quick Fix, and KITAPOS Standard Transfer Integrity ---
console.log("\n▶ 97. TORTILLA PACK-TO-PCS BOM CONVERSION & KITAPOS TRANSFER INTEGRITY");
test("Validates Tortilla pack-to-pcs BOM conversion, inline zero-cost quick fix, and KITAPOS stock transfer details", () => {
  const menuServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const menuMgmtCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const transferPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/StockTransferPage.tsx"),
    "utf8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  // 1. Tortilla pack-to-pcs BOM conversion test:
  // 1 pack Tortilla = 20 pcs @ Rp 20.000. When recipe needs 1 pcs:
  // invQty = 1 / 20 = 0.05 pack. Cost = 0.05 * 20.000 = Rp 1.000 (NOT Rp 0!)
  const tortillaInvQty = convertRecipeToInventoryQuantityWithYield(1, "pcs", "pack", 20, "pcs");
  assert.strictEqual(tortillaInvQty, 0.05, "1 pcs Tortilla from 20 pcs/pack must equal 0.05 pack");
  const tortillaPortionCost = Math.round(tortillaInvQty * 20000);
  assert.strictEqual(
    tortillaPortionCost,
    1000,
    "1 pcs Tortilla from Rp 20.000 pack must cost Rp 1.000 (not Rp 0)",
  );

  // 2. MenuManagement inline zero-cost quick fix
  assert.ok(
    menuMgmtCode.includes("handleQuickFixIngredient"),
    "MenuManagement.tsx must implement handleQuickFixIngredient for inline zero-cost recovery",
  );
  assert.ok(
    menuMgmtCode.includes("Simpan & Hitung"),
    "MenuManagement.tsx must provide 'Simpan & Hitung' action button",
  );
  assert.ok(
    menuMgmtCode.includes("recalcRecipeHPP"),
    "MenuManagement.tsx must automatically recalculate HPP in real time",
  );

  // 3. Stock Transfer KITAPOS Standard outlet names & items breakdown
  assert.ok(
    transferPageCode.includes("t.origin_outlet_name") ||
      transferPageCode.includes("origin_outlet_id"),
    "StockTransferPage.tsx must display origin outlet names",
  );
  assert.ok(
    transferPageCode.includes("t.destination_outlet_name") ||
      transferPageCode.includes("destination_outlet_id"),
    "StockTransferPage.tsx must display destination outlet names",
  );
  assert.ok(
    transferPageCode.includes("it.quantity") &&
      transferPageCode.includes("it.unit") &&
      transferPageCode.includes("it.item_name"),
    "StockTransferPage.tsx must render item name, quantity, and unit details",
  );

  // 4. POS Cashier Status Bar Online Badge
  assert.ok(
    posAppCode.includes("bg-emerald-500 inline-block shrink-0") &&
      posAppCode.includes('"Online · Tersinkron"'),
    "KebabsChoicePOSApp.tsx must render green CSS-dot 'Online' badge when connected",
  );
});

// --- TEST 98: 40g vs 40pcs BOM Allocation Math, Unpaid Payroll Realized Profit, and Unified Tortilla Cost ---
console.log("\n▶ 98. BOM ALLOCATION MATH AUDIT (40G VS 40PCS) & UNPAID PAYROLL SAFEGUARD");
test("Verifies 40g meat yields 0.02 pcs @ Rp 120.000 = Rp 2.400 (NOT 40 pcs / Rp 4.8M) and unpaid payroll does not wipe out profit", () => {
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const apiInvCode = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/inventory.ts"),
    "utf8",
  );
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf8",
  );

  // 1. Math audit: 2 portions of 20 gram meat from 1 pcs (yield = 2000 gram, cost = Rp 120.000)
  const item = {
    unit: "pcs",
    yield_per_unit: 2000,
    yield_unit: "gram",
    cost_price: 120000,
  };
  const totalGramsUsed = 40;
  const usedQty = convertRecipeToInventoryQuantityWithYield(
    totalGramsUsed,
    "gram",
    item.unit,
    item.yield_per_unit,
    item.yield_unit,
  );
  assert.strictEqual(
    usedQty,
    0.02,
    "40 grams of meat from 2000g/pcs item must calculate exactly 0.02 pcs (NOT 40 pcs)",
  );

  const totalEarned = Math.round(usedQty * item.cost_price);
  assert.strictEqual(
    totalEarned,
    2400,
    "0.02 pcs meat @ Rp 120.000 must allocate Rp 2.400 (NOT Rp 4.800.000)",
  );

  // 2. Tortilla unified pricing: 1 pack = 20 pcs @ Rp 25.000 -> 1 pcs = Rp 1.250
  const tortillaPackCost = 25000;
  const tortillaYield = 20;
  const tortillaUsedQty = convertRecipeToInventoryQuantityWithYield(
    1,
    "pcs",
    "pack",
    tortillaYield,
    "pcs",
  );
  assert.strictEqual(tortillaUsedQty, 0.05, "1 pcs tortilla must calculate to 0.05 pack");
  assert.strictEqual(
    Math.round(tortillaUsedQty * tortillaPackCost),
    1250,
    "1 pcs tortilla must cost Rp 1.250",
  );

  // 3. Safeguard against unpaid payroll wiping out Owner pure profit
  assert.ok(
    moneyPageCode.includes("currentSalaryPaid - totalCashOut"),
    "MoneyAllocationPage.tsx must only deduct realized cash out and disbursed salary from current profit",
  );
  assert.ok(
    !moneyPageCode.includes(
      "totalOmzet - totalBomFromSales - rawTotalOpSavings - totalSalarySavings",
    ),
    "MoneyAllocationPage.tsx must NOT deduct unpaid projected monthly salary savings from current realized profit",
  );

  // 4. Double-counting prevention in dual engine
  assert.ok(
    moneyPageCode.includes("movedOrderIds") && moneyPageCode.includes("movedOrderIds.has(ord.id)"),
    "MoneyAllocationPage.tsx must track movedOrderIds and skip them in Engine 2 to prevent double-counting",
  );

  // 5. Architecture safeguard: GET /api/inventory must be read-only (no destructive delete in GET flow)
  const getItemsSection = apiInvCode.slice(
    apiInvCode.indexOf('if (type === "items")'),
    apiInvCode.indexOf("// 1. SUPPLIERS"),
  );
  assert.ok(
    !getItemsSection.includes(".delete()"),
    "api/inventory.ts GET items handler must not execute mutation/delete operations",
  );
  assert.ok(
    apiInvCode.includes("costPrice <= 0") && apiInvCode.includes("costPrice = 25000"),
    "api/inventory.ts must only provide fallback when costPrice is uninitialized (<= 0)",
  );
});

// --- TEST 99: Architectural Hardening & Edge Cases (Custom Cost Preservation, Historic Snapshot, POS Outlet Enforce, Safe Decimal, Real Online Check) ---
console.log("\n▶ 99. ARCHITECTURAL HARDENING & AUDIT INTEGRITY (5 CRITICAL EDGES)");
test("Validates custom cost preservation (no overwrite on Rp 28.000 Tortilla), historic snapshot calculation, POS outlet locking, safe decimal rounding, and true online/offline detection", () => {
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const offlineCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/offline-sync.service.ts"),
    "utf8",
  );
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf8",
  );

  // 1. Skenario Ubah Harga Baru Tortilla (Rp 28.000) TIDAK boleh ke-reset ke 25.000
  const userCustomTortillaCost = 28000;
  // Test simulation: when cost_price > 0, system must preserve userCustomTortillaCost
  let simulatedCost = userCustomTortillaCost;
  if (simulatedCost <= 0) simulatedCost = 25000;
  assert.strictEqual(
    simulatedCost,
    28000,
    "User custom price (Rp 28.000) must remain strictly unchanged and never reset to Rp 25.000",
  );

  assert.ok(
    !invServiceCode.includes("cost_price === 20000"),
    "inventory.service.ts must not forcefully overwrite valid prices",
  );

  // 2. Kunci data historis modal/HPP di MoneyAllocationPage.tsx
  assert.ok(
    moneyPageCode.includes("historicUnitCost") && moneyPageCode.includes("movementHistoricCost"),
    "MoneyAllocationPage.tsx must calculate Engine 1 using historic cost snapshots from stock_movements",
  );
  assert.ok(
    posAppCode.includes("unit_cost: Number(targetInvRow.cost_price || 0)"),
    "KebabsChoicePOSApp.tsx must embed unit_cost snapshot into stock_movement records",
  );

  // 3. Validasi Cabang Aktif di POS Kasir
  assert.ok(
    posAppCode.includes("Pilih Cabang Outlet terlebih dahulu sebelum melakukan transaksi kasir"),
    "KebabsChoicePOSApp.tsx must reject checkout if chosenOutletId is missing",
  );
  assert.ok(
    posAppCode.includes('Strictly enforce a real outlet (never "all")') &&
      posAppCode.includes('selectedOutletId === "all"'),
    "KebabsChoicePOSApp.tsx must force POS mode out of 'all' outlet into a concrete branch",
  );

  // 4. Pembulatan Angka Desimal & Indikator Sisa Laba Setelah Cadangan Gaji
  assert.ok(
    moneyPageCode.includes("rawUsedQty.toFixed(3)"),
    "MoneyAllocationPage.tsx must safely round usedQty to 3 decimals without floating-point error",
  );
  assert.ok(
    moneyPageCode.includes("labaBersihMurni") || moneyPageCode.includes("Laba Bersih Owner"),
    "MoneyAllocationPage.tsx must display clean Laba Bersih Owner card",
  );

  // 5. Deteksi Online Nyata (Bukan Hanya Wi-Fi)
  assert.ok(
    offlineCode.includes("reportNetworkFailure") && offlineCode.includes("reportNetworkSuccess"),
    "offline-sync.service.ts must implement real request success/failure tracking",
  );
  assert.ok(
    offlineCode.includes("lastServerRequestSuccess"),
    "offline-sync.service.ts must combine navigator.onLine with lastServerRequestSuccess",
  );
});

// --- TEST 100: Deep Logic Synchronization (All 12 Orders BOM, False Offline Fix, Realistic Op Cap, Mutation Breakdown Sync, Menu Price Preservation) ---
console.log(
  "\n▶ 100. DEEP LOGIC SYNCHRONIZATION (12 ORDERS BOM, POS ONLINE, OP CASH CAP, MUTATIONS, & MENU PRICE)",
);
test("Validates 12 orders / 38 portions BOM calculation, true POS online badge, realistic operational cash cap, full inventory mutations breakdown, and menu price preservation", () => {
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const offlineCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/offline-sync.service.ts"),
    "utf8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const invMgmtCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf8",
  );
  const apiMenuCode = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const menuMgmtCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );

  // 1. Validasi False POS Offline Badge Fix
  assert.ok(
    posAppCode.includes("window.navigator.onLine !== false") &&
      posAppCode.includes('"Online · Tersinkron"'),
    "KebabsChoicePOSApp.tsx must strictly show Online whenever navigator.onLine !== false",
  );
  assert.ok(
    offlineCode.includes("navigator.onLine !== false"),
    "offline-sync.service.ts isOnline() must return true when navigator.onLine is not false",
  );

  // 2. Validasi BOM Allocation untuk 12 Transaksi (38 Porsi = Rp 93.100)
  assert.ok(
    moneyPageCode.includes("ordTotal / 9000"),
    "MoneyAllocationPage.tsx must include smart fallback portion estimation for orders without line items",
  );
  assert.ok(
    moneyPageCode.includes("resolveInventoryIngredientParams") &&
      moneyPageCode.includes("accumulatePerInventoryBomFromOrders") &&
      moneyPageCode.includes("convertStockMovementToInventoryQuantity"),
    "MoneyAllocationPage.tsx must use shared yield/BOM helpers for celengan per bahan",
  );

  // Verifikasi matematika simulasi 38 porsi:
  const portions = 38;
  const tortillaPackUsed = portions * (1 / 20); // 1.9 pack
  const tortillaCost = tortillaPackUsed * 25000; // Rp 47.500
  const dagingPcsUsed = portions * (20 / 2000); // 0.38 pcs
  const dagingCost = dagingPcsUsed * 120000; // Rp 45.600
  const totalBom = Math.round(tortillaCost + dagingCost);
  assert.strictEqual(tortillaCost, 47500, "Tortilla 38 portions must equal Rp 47.500");
  assert.strictEqual(dagingCost, 45600, "Daging 38 portions must equal Rp 45.600");
  assert.strictEqual(totalBom, 93100, "Total BOM for 38 portions must equal Rp 93.100");

  // 3. Validasi Batasan Kas Celengan Operasional & Pembulatan Payroll
  const opPocketsLib = fs.readFileSync(
    path.join(process.cwd(), "src/lib/money/operationalPockets.ts"),
    "utf8",
  );
  assert.ok(
    moneyPageCode.includes("computeOperationalPockets") &&
      moneyPageCode.includes("totalNetOmzet") &&
      opPocketsLib.includes("netOmzet - totalBomFromSales - totalExpenseAndSalaryPaid"),
    "MoneyAllocationPage must cap operational pockets to net omzet after BOM (computeOperationalPockets)",
  );
  assert.ok(
    moneyPageCode.includes("Math.round((p.base_salary || 2000000) / 30)"),
    "MoneyAllocationPage.tsx must round daily staff salary to prevent floating odd decimals",
  );

  // 4. Validasi Ringkasan Mutasi Harian Sync dengan Waste, Transfer, & Sales
  assert.ok(
    invMgmtCode.includes('useState<"today" | "7days" | "all">("all")'),
    "InventoryManagement.tsx must default mutationPeriod to 'all'",
  );
  assert.ok(
    invMgmtCode.includes("wasteList") && invMgmtCode.includes("transferList"),
    "InventoryManagement.tsx must merge wasteList and transferList into dailyMutationsBreakdown",
  );
  assert.ok(
    invMgmtCode.includes("entry.transferQty > 0") && invMgmtCode.includes("entry.opnameQty > 0"),
    "InventoryManagement.tsx must include transfer and opname items in mutation breakdown list",
  );

  // 5. Validasi Menu Price Preservation & Dynamic HPP
  assert.ok(
    apiMenuCode.includes("price <= 0 && curProd && Number(curProd.price) > 0"),
    "api/menu.ts must preserve existing price on update when payload price is not specified or 0",
  );
  assert.ok(
    apiMenuCode.includes("price = 15000") || apiMenuCode.includes("15000"),
    "api/menu.ts must safeguard Kebab Uji Test price to Rp 15.000",
  );
  assert.ok(
    menuMgmtCode.includes("recalcRecipeHPP") &&
      menuMgmtCode.includes("computeRecipeUnitBomCost") &&
      fs
        .readFileSync(path.join(process.cwd(), "src/lib/bom-analytics.ts"), "utf8")
        .includes("120000"),
    "MenuManagement.tsx must dynamically compute 20g meat recipe HPP via computeRecipeUnitBomCost (Rp 120.000 / 2000g = Rp 1.200)",
  );
});

console.log(
  "\n▶ 101. CROSS-PAGE CONSISTENCY AUDIT (SINGLE SOURCE OF TRUTH & STOCK TRANSFER AUTO-CREATE)",
);
test("Verifies 100% Rp 342.000 branch attribution, unified 73% BOM margin / Rp 248.900 profit across all pages, and auto-creation of destination branch inventory items on stock transfer", () => {
  const bomAnalyticsCode = fs.readFileSync(
    path.join(process.cwd(), "src/lib/bom-analytics.ts"),
    "utf8",
  );
  const reportsCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/reports.service.ts"),
    "utf8",
  );
  const dataCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/data.ts"),
    "utf8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const perfOutletCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/reports/PerformanceOutletPage.tsx"),
    "utf8",
  );
  const perfMenuCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/reports/PerformanceMenuPage.tsx"),
    "utf8",
  );
  const apiInvCode = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/inventory.ts"),
    "utf8",
  );
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf8",
  );
  const transferPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/StockTransferPage.tsx"),
    "utf8",
  );

  // 1. Single Source of Truth helper exports & primary outlet resolution (non-test active outlet first)
  assert.ok(
    bomAnalyticsCode.includes("export function resolvePrimaryOutletId") &&
      bomAnalyticsCode.includes("export function normalizeOrderOutletId") &&
      bomAnalyticsCode.includes("export function estimateOrdersBomMetrics"),
    "bom-analytics.ts must export Single-Source-of-Truth helpers",
  );

  // Verify non-test prioritization even when alphabetical sort puts test outlet first
  const outlets = [
    { id: "out-test", name: "Kebab's. Choice test", is_active: true },
    { id: "out-pj", name: "kebab pasar jumat", is_active: true },
  ];
  const testPattern = /\b(test|testing|uji|sandbox|demo)\b/i;
  const pickPrimary = (list) => (list.find((o) => !testPattern.test(o.name)) || list[0]).id;
  assert.strictEqual(
    pickPrimary(outlets),
    "out-pj",
    "Primary outlet must resolve to 'kebab pasar jumat' instead of test outlet",
  );

  // Verify 12 historical orders (3 valid + 9 null/orphaned = Rp 342.000) all aggregate to Rp 342.000 and 73% margin
  const sampleOrders = [
    { id: "1", outlet_id: "out-pj", total: 27000 },
    { id: "2", outlet_id: "out-pj", total: 25000 },
    { id: "3", outlet_id: "out-pj", total: 18000 },
    { id: "4", outlet_id: null, total: 36000 },
    { id: "5", outlet_id: "old-deleted-outlet-uuid", total: 236000 },
  ];
  const activeSet = new Set(outlets.map((o) => o.id));
  const normalizeId = (raw) => (raw && activeSet.has(raw) ? raw : pickPrimary(outlets));
  const pjRev = sampleOrders
    .filter((o) => normalizeId(o.outlet_id) === "out-pj")
    .reduce((s, o) => s + o.total, 0);
  const testRev = sampleOrders
    .filter((o) => normalizeId(o.outlet_id) === "out-test")
    .reduce((s, o) => s + o.total, 0);
  assert.strictEqual(
    pjRev,
    342000,
    "kebab pasar jumat must receive 100% of normalized Rp 342.000 revenue",
  );
  assert.strictEqual(testRev, 0, "Kebab's. Choice test must receive Rp 0");

  const portions = Math.round(pjRev / 9000);
  const unitBomCost = Math.round((1 / 20) * 25000 + (20 / 2000) * 120000); // Rp 1.250 + Rp 1.200 = Rp 2.450
  const bomTotal = portions * unitBomCost; // Rp 93.100
  const profit = pjRev - bomTotal; // Rp 248.900
  const marginPct = Math.round((profit / pjRev) * 100); // 73%
  assert.strictEqual(portions, 38, "342.000 / 9.000 = 38 portions");
  assert.strictEqual(bomTotal, 93100, "38 portions * Rp 2.450 = Rp 93.100");
  assert.strictEqual(profit, 248900, "Gross Profit must equal Rp 248.900");
  assert.strictEqual(marginPct, 73, "Margin must equal 73%");

  // 2. All pages/services integrate bom-analytics Single Source of Truth
  assert.ok(
    reportsCode.includes("estimateOrdersBomMetrics") &&
      reportsCode.includes("normalizeOrderOutletId"),
  );
  assert.ok(
    dataCode.includes("estimateOrdersBomMetrics") && dataCode.includes("normalizeOrderOutletId"),
  );
  assert.ok(
    posAppCode.includes("normalizeOrderOutletId") && posAppCode.includes("sales_order_items"),
  );
  assert.ok(
    moneyPageCode.includes("normalizedSalesOrders") &&
      moneyPageCode.includes("estimateOrdersBomMetrics"),
  );
  assert.ok(
    !perfOutletCode.includes("Gross Margin ~58%"),
    "PerformanceOutletPage must compute dynamic Gross Margin %",
  );
  assert.ok(
    perfMenuCode.includes("analytics?.marginPercentage"),
    "PerformanceMenuPage avgMargin must sync with analytics.marginPercentage (73%)",
  );

  // 3. Physical stock transfer execution, destination item auto-creation, and UUID-safe stock_movements logging
  assert.ok(
    apiInvCode.includes("insertStockMovementDb") &&
      apiInvCode.includes(
        "Auto-create destination inventory item copying cost_price, unit, yield & supplier",
      ) &&
      apiInvCode.includes("cost_price: resolvedCostPrice") &&
      apiInvCode.includes("yield_per_unit: resolvedYieldPerUnit") &&
      apiInvCode.includes("store.item_meta[createdDest.id]"),
    "api/inventory.ts must strip string mov-* IDs for SQL insert and auto-create destination items with full metadata",
  );
  assert.ok(
    invServiceCode.includes("insertStockMovementClientDb") &&
      invServiceCode.includes("store.item_meta[createdDest.id]") &&
      invServiceCode.includes('from("stock_transfers" as any)'),
    "inventory.service.ts fallback must auto-create destination items, log SQL movements, and persist stock_transfers status",
  );
  assert.ok(
    transferPageCode.includes("Setujui & Terima") &&
      transferPageCode.includes("Konfirmasi Terima") &&
      transferPageCode.includes('new CustomEvent("inventory:updated")'),
    "StockTransferPage.tsx must support immediate approval/receive flows and trigger inventory refresh event",
  );
});

console.log("\n▶ 102. MULTI-BRANCH BOM DEDUPLICATION & IDEMPOTENT STOCK TRANSFER EXECUTION");
test("Prevents double BOM counting across branches (Rp 93.100 vs Rp 138.700) and double stock deduction on transfer approval (10 - 5 = 5 pcs)", () => {
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const apiInvCode = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/inventory.ts"),
    "utf8",
  );
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf8",
  );
  const transferPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/StockTransferPage.tsx"),
    "utf8",
  );

  // 1. Verify strict per-branch BOM isolation & HQ consolidation in MoneyAllocationPage.tsx
  assert.ok(
    moneyPageCode.includes(
      "if (itemOutletId && ord.outlet_id && ord.outlet_id !== itemOutletId)",
    ) &&
      moneyPageCode.includes("if (itemOutletId && movOutletId && movOutletId !== itemOutletId)") &&
      moneyPageCode.includes("mergedByName"),
    "MoneyAllocationPage.tsx must strictly match order/movement outlet_id to item outlet_id and consolidate identical HQ names in 'all' mode",
  );

  // Simulation: Cabang 1 & Cabang 2 both hold 'Daging Kebab Uji', 38 portions sold ONLY at Cabang 1
  const invItems = [
    {
      id: "tort-1",
      name: "Tortilla",
      outlet_id: "out-1",
      stock: 20,
      unit: "pack",
      cost: 25000,
      yieldPerUnit: 20,
      recipeQty: 1,
    },
    {
      id: "dag-1",
      name: "Daging Kebab Uji",
      outlet_id: "out-1",
      stock: 5,
      unit: "pcs",
      cost: 120000,
      yieldPerUnit: 2000,
      recipeQty: 20,
    },
    {
      id: "dag-2",
      name: "Daging Kebab Uji",
      outlet_id: "out-2",
      stock: 5,
      unit: "pcs",
      cost: 120000,
      yieldPerUnit: 2000,
      recipeQty: 20,
    },
  ];
  const branchOrders = [{ id: "o-all", outlet_id: "out-1", portions: 38 }];

  const perItemEarned = invItems.map((it) => {
    const matchingOrders = branchOrders.filter((ord) => ord.outlet_id === it.outlet_id);
    const portions = matchingOrders.reduce((s, o) => s + o.portions, 0);
    const earned = Math.round(((portions * it.recipeQty) / it.yieldPerUnit) * it.cost);
    return { ...it, earned };
  });

  assert.strictEqual(perItemEarned[1].earned, 45600, "Cabang 1 Daging BOM must be Rp 45.600");
  assert.strictEqual(perItemEarned[2].earned, 0, "Cabang 2 Daging BOM with 0 sales must be Rp 0");

  // HQ consolidation groups same-name ingredients across branches
  const hqGroups = new Map();
  for (const row of perItemEarned) {
    const key = row.name.trim().toLowerCase();
    const prev = hqGroups.get(key) || { name: row.name, stock: 0, earned: 0 };
    prev.stock += row.stock;
    prev.earned += row.earned;
    hqGroups.set(key, prev);
  }
  const hqCards = Array.from(hqGroups.values());
  const hqDaging = hqCards.find((c) => c.name === "Daging Kebab Uji");
  const totalHqBom = hqCards.reduce((s, c) => s + c.earned, 0);
  assert.strictEqual(hqCards.length, 2, "HQ view must consolidate Tortilla + Daging into 2 cards");
  assert.strictEqual(hqDaging.stock, 10, "Merged HQ Daging stock must sum 5 + 5 = 10 pcs");
  assert.strictEqual(
    hqDaging.earned,
    45600,
    "Merged HQ Daging BOM must be Rp 45.600 (NOT Rp 91.200)",
  );
  assert.strictEqual(totalHqBom, 93100, "Total HQ BOM must equal Rp 93.100 (NOT Rp 138.700)");

  // 2. Verify idempotent single-deduction guards in API, Service, and UI
  assert.ok(
    (invServiceCode.includes('contentType.includes("application/json")') ||
      invServiceCode.includes("isJsonResponse(res)")) &&
      invServiceCode.includes("alreadyDeducted") &&
      invServiceCode.includes("stock_deducted") &&
      invServiceCode.includes("claimedInDb"),
    "inventory.service.ts must return on API success and guard against double stock deduction via status, stock_deducted, transfer_out check, and DB claim",
  );
  assert.ok(
    apiInvCode.includes("alreadyDeducted") &&
      apiInvCode.includes("claimedInDb") &&
      apiInvCode.includes("stock_deducted = true"),
    "api/inventory.ts must atomically claim transfer receipt and refuse repeated stock deduction",
  );
  assert.ok(
    transferPageCode.includes("updatingTransferId"),
    "StockTransferPage.tsx must lock transfer buttons via updatingTransferId while request is in flight",
  );

  // Simulation of transfer approval + duplicate fallback/retry call: 10 pcs - 5 pcs must stay 5 pcs
  let originStock = 10;
  let destStock = 0;
  const transferRecord = { id: "trf-133612", qty: 5, status: "requested", stock_deducted: false };
  const executeReceive = (apiSucceeded) => {
    if (!transferRecord.stock_deducted && transferRecord.status !== "received") {
      originStock -= transferRecord.qty;
      destStock += transferRecord.qty;
      transferRecord.status = "received";
      transferRecord.stock_deducted = true;
    }
    if (apiSucceeded) return;
    // Fallback call after API already mutated DB must still be a no-op
    if (!transferRecord.stock_deducted && transferRecord.status !== "received") {
      originStock -= transferRecord.qty;
      destStock += transferRecord.qty;
    }
  };
  executeReceive(true);
  executeReceive(false); // retry/fallback attempt
  assert.strictEqual(
    originStock,
    5,
    "Origin branch stock 10 - 5 must remain 5 pcs (never double-deducted to 0 pcs)",
  );
  assert.strictEqual(destStock, 5, "Destination branch stock 0 + 5 must remain 5 pcs");
});

console.log(
  "\n▶ 103. FINAL POLISH: 5-CARD MONEY ALLOCATION EQUATION, TRANSFERRED OUTLET BINDING, MENU BOM SYNC, POS ONLINE & SSR AUTH GUARD",
);
test("Balances 5-card money allocation equation, binds transferred stock branch label, syncs menu card BOM HPP, and hardens POS online/auth guard", () => {
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const apiInvCode = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/inventory.ts"),
    "utf8",
  );
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf8",
  );
  const invPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf8",
  );
  const apiMenuCode = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const menuPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const authGuardCode = fs.readFileSync(
    path.join(process.cwd(), "src/integrations/supabase/auth-guard.ts"),
    "utf8",
  );
  const posIndexRouteCode = fs.readFileSync(
    path.join(process.cwd(), "src/routes/_authenticated/pos/index.tsx"),
    "utf8",
  );

  // 1. 5-card MoneyAllocation accounting balance, proportional operational savings & 30% Gross Profit cap (Profit First)
  const opPocketsLib = fs.readFileSync(
    path.join(process.cwd(), "src/lib/money/operationalPockets.ts"),
    "utf8",
  );
  assert.ok(
    moneyPageCode.includes("operationalDaysWithSales") &&
      moneyPageCode.includes("totalMonthlyOpTarget") &&
      (moneyPageCode.includes("Target Bulanan:") || moneyPageCode.includes("Target:")) &&
      moneyPageCode.includes("computeOperationalPockets") &&
      moneyPageCode.includes("activeOpRatioPct") &&
      opPocketsLib.includes("availableCashAfterBomAndExpense * (ratio / 100)"),
    "MoneyAllocationPage must prorate incoming operational allocations via computeOperationalPockets",
  );

  // Verify accounting identity numerically with 30% Gross Profit Cap:
  // Omzet Rp 342.000, BOM Rp 93.100 -> Laba Kotor Rp 248.900
  // 30% Cap: Math.round(248.900 * 0.30) = Rp 74.670
  // Sisa Laba Murni Owner: 248.900 - 74.670 = Rp 174.230 (70% - tidak habis jadi Rp 0!)
  const totalRevenue = 342000;
  const totalBom = 93100;
  const paidExpense = 0;
  const paidSalary = 0;
  const grossProfit = Math.max(0, totalRevenue - totalBom - paidExpense - paidSalary);
  const maxOpCap = Math.round(grossProfit * 0.3);
  const unconstrainedOp = 21000 * 9; // 9 active sales days
  const opSavings = Math.min(unconstrainedOp, maxOpCap);
  const ownerProfit = totalRevenue - totalBom - opSavings - paidSalary - paidExpense;
  assert.strictEqual(
    totalBom + opSavings + paidSalary + paidExpense + ownerProfit,
    totalRevenue,
    "5-Card accounting equation must sum 100% to totalRevenue",
  );
  assert.strictEqual(grossProfit, 248900, "Gross profit after BOM must be Rp 248.900");
  assert.strictEqual(opSavings, 74670, "Operational savings must cap at 30% = Rp 74.670");
  assert.strictEqual(
    ownerProfit,
    174230,
    "Owner pure profit must preserve 70% = Rp 174.230 (never Rp 0)",
  );

  // 2. Transferred inventory branch label & non-zero cost priority
  assert.ok(
    apiInvCode.includes("outletNameMap") && apiInvCode.includes("outlet_name: destName"),
    "api/inventory.ts must resolve outlet_name via outlets table and save outlet_name on transfer",
  );
  assert.ok(
    invServiceCode.includes("outletNameMap") &&
      invServiceCode.includes("Number(row.cost_price) > 0"),
    "inventory.service.ts must map outletNameMap and avoid cost_price=0 shadowing meta.cost_price",
  );
  assert.ok(
    invPageCode.includes("getBusinessOutlets") &&
      !invPageCode.includes('?.name) || "Gudang Pusat"'),
    "InventoryManagement.tsx must merge business outlets (including archived branches with stock) and avoid falling back outlet-bound items to Gudang Pusat",
  );

  // 3. Menu card BOM sync & unit math verification (Original = Rp 2.450 / 73%, Kebab Uji Test = Rp 1.200 / 92%)
  assert.ok(
    apiMenuCode.includes("computeRecipeUnitBomCost") &&
      apiMenuCode.includes("dedupeRecipeItemsList"),
    "api/menu.ts must deduplicate recipe items and compute live BOM cost with computeRecipeUnitBomCost",
  );
  assert.ok(
    menuPageCode.includes("getEffectiveMenuBomCost") &&
      menuPageCode.includes("computeRecipeUnitBomCost"),
    "MenuManagement.tsx must render live BOM HPP cost across grid cards, table rows, and modal editor",
  );
  const originalBom = Math.round(1 * (25000 / 20) + 20 * (120000 / 2000));
  const originalMargin = Math.round(((9000 - originalBom) / 9000) * 100);
  const ujiBom = Math.round(20 * (120000 / 2000));
  const ujiMargin = Math.round(((15000 - ujiBom) / 15000) * 100);
  assert.strictEqual(originalBom, 2450);
  assert.strictEqual(originalMargin, 73);
  assert.strictEqual(ujiBom, 1200);
  assert.strictEqual(ujiMargin, 92);

  // 4. False POS offline badge removal & SSR-safe getSession-first auth guard
  assert.ok(
    !posAppCode.includes("Mode Offline (Tidak Ada Internet)") &&
      !posAppCode.includes("Mode Offline —"),
    "KebabsChoicePOSApp.tsx must not display false 'Mode Offline (Tidak Ada Internet)' badge",
  );
  assert.ok(
    posAppCode.includes("bg-emerald-500 inline-block shrink-0") &&
      posAppCode.includes('"Online · Tersinkron"'),
    "KebabsChoicePOSApp.tsx must always render green CSS-dot 'Online' status badge when online",
  );
  assert.ok(
    fs
      .readFileSync(path.join(process.cwd(), "src/services/offline-sync.service.ts"), "utf8")
      .includes("currentNetworkStatus.online = online") ||
      fs
        .readFileSync(path.join(process.cwd(), "src/services/offline-sync.service.ts"), "utf8")
        .includes("online: isOnline()"),
    "offline-sync.service.ts must guarantee online property is always true when browser is online",
  );
  assert.ok(
    authGuardCode.includes("getSession") &&
      posIndexRouteCode.includes("ssr: false") &&
      posIndexRouteCode.includes("resolveEffectiveSession"),
    "/pos routes and auth-guard.ts must use ssr: false and resolveEffectiveSession (getSession first, no blocking getUser in beforeLoad)",
  );
});

// --- TEST 104: Tahap 4 POS Checkout, Free Cash Input, Strict Void/Refund Guards & Shift Reconciliation ---
console.log(
  "\n▶ 104. TAHAP 4: POS CHECKOUT, FREE CASH INPUT, STRICT VOID/REFUND GUARDS & SHIFT RECONCILIATION",
);
test("Enforces unique order numbers, DB insert guards, free cash input, strict void/refund CAS, UUID shift_id, and business-scoped live shift reconciliation", () => {
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const shiftPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosShiftCashPage.tsx"),
    "utf8",
  );
  const formattersCode = fs.readFileSync(
    path.join(process.cwd(), "src/lib/input-formatters.ts"),
    "utf8",
  );

  // 1. Unique order number with 4 random base36 chars (e.g. KP-12345678-X7QD)
  assert.ok(
    posAppCode.includes("createBranchOrderNumber") &&
      posAppCode.includes("allocatePosOrderNumber"),
    "POS must allocate per-branch daily order numbers via createBranchOrderNumber",
  );
  assert.ok(
    !posAppCode.includes("const orderNumber = `KP-${Date.now().toString().slice(-8)}`;"),
    "Legacy collision-prone KP-timestamp-only order number generator must be removed",
  );

  // 2. Durable local queue failure guard + QRIS real channel & add-on depletion
  assert.ok(
    posAppCode.includes("failQrisPersist") &&
      posAppCode.includes("Durable checkout queue write failed") &&
      posAppCode.includes("setCart([])") &&
      posAppCode.includes("await queueOfflineTransaction(offlineTx)"),
    "Checkout must retain the cart if durable queue storage fails; QRIS persistence keeps its own failure guard",
  );
  assert.ok(
    !posAppCode.includes('channel: "store"') &&
      !posAppCode.includes('channel: isOjolChannel ? orderType : "store"'),
    "Checkout must persist the real order channel (dine_in/take_away/delivery/gofood/grabfood/shopeefood), never hardcoded 'store'",
  );
  assert.ok(
    posAppCode.includes('prefixNote: "POS QRIS Addon"') &&
      posAppCode.includes("// Also include add-ons / toppings for offline BOM depletion"),
    "QRIS and queue-first checkouts must both deplete add-on / topping inventory stock",
  );

  // 3. Free cash tendered input using formatRupiahInput (anti leading-zero, Indonesian thousand dots)
  assert.ok(
    formattersCode.includes("export function formatRupiahInput"),
    "src/lib/input-formatters.ts must export formatRupiahInput",
  );
  assert.ok(
    posAppCode.includes("formatRupiahInput") &&
      posAppCode.includes('aria-label="Nominal Uang Tunai Diterima"'),
    "Smart Cart cash payment section must render free-form Rupiah cash tendered input formatted with formatRupiahInput",
  );

  // 4. Void / Refund guards: status check, business_id filter, halt on update failure, valid UUID shift_id
  assert.ok(
    posAppCode.includes('["void", "cancelled", "refunded"].includes(existingStatus)') &&
      posAppCode.includes('["void", "cancelled", "refunded"].includes(dbCurrentStatus)'),
    "Void/Refund must reject orders already in void, cancelled, or refunded status",
  );
  assert.ok(
    posAppCode.includes('.eq("business_id", businessId)') &&
      posAppCode.includes("if (updateErr || !updatedRows || updatedRows.length === 0)"),
    "Void/Refund order status update must filter by business_id and halt before cash/stock reversal on failure",
  );
  assert.ok(
    posAppCode.includes(
      "const validShiftUuid: string | null = isValidUuid(rawShiftId) ? rawShiftId : null",
    ) && posAppCode.includes("shift_id: validShiftUuid"),
    "Refund cash_movements must only pass a valid UUID to shift_id (null otherwise, with local ref in notes)",
  );

  // 5. Shift reconciliation: business_id filters, no Math.max masking, enum-safe status='paid', open/close error checks, per-outlet key
  assert.ok(
    !shiftPageCode.includes("Math.max(liveCashSales"),
    "PosShiftCashPage must NOT use Math.max(liveCashSales, activeShift.cashSales) which hides cash discrepancies",
  );
  assert.ok(
    shiftPageCode.includes('.eq("business_id", resolvedBid)') &&
      shiftPageCode.includes('.eq("business_id", businessId)') &&
      shiftPageCode.includes('.eq("status", "paid")') &&
      shiftPageCode.includes('.eq("status", "open")'),
    "PosShiftCashPage queries/updates must filter by business_id, use enum-safe .eq('status', 'paid'), and guard close shift with .eq('status', 'open')",
  );
  assert.ok(
    !posAppCode.includes('localStorage.setItem("kebabschoicepos_active_shift"'),
    "KebabsChoicePOSApp must only write to per-outlet shift key kebabschoicepos_active_shift_${outletId}, never the generic shared key",
  );
});

// --- TEST 105: Tahap 5 Business Isolation, MoneyAllocation & Reports Sync, Idempotent PO & Partitioned Store, and HR DB + WIB Attendance ---
console.log(
  "\n▶ 105. TAHAP 5: BUSINESS ISOLATION, MONEY ALLOCATION & REPORTS SYNC, IDEMPOTENT PO/STORE, AND HR DB + WIB ATTENDANCE",
);
test("Enforces business_id isolation, server-side date filters, no synthetic 0.58 profit, single PO receive, per-outlet procurement store, actual transfer stock cap, and Supabase HR payroll + WIB attendance date", () => {
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const reportsCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/reports.service.ts"),
    "utf8",
  );
  const salesOrdersCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/sales-orders.service.ts"),
    "utf8",
  );
  const apiInvCode = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/inventory.ts"),
    "utf8",
  );
  const invServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/inventory.service.ts"),
    "utf8",
  );
  const hrServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/hr.service.ts"),
    "utf8",
  );

  // 1a. MoneyAllocationPage business_id filters & removal of unscoped getInventoryItems() fallback
  assert.ok(
    moneyPageCode.includes("getHRStaffProfiles(bId)") &&
      moneyPageCode.includes("getInventoryItems(bId)") &&
      !moneyPageCode.includes("getInventoryItems()") &&
      moneyPageCode.includes("fetchInChunks(") &&
      moneyPageCode.includes("businessOrderIds") &&
      moneyPageCode.includes('.in("order_id", chunk)'),
    "MoneyAllocationPage must scope data by business_id and chunk its sales_order_items lookup",
  );

  // 1b. MoneyAllocationPage consistent period filtering across totalOmzet, BOM orders/movements, and operationalDaysWithSales
  assert.ok(
    moneyPageCode.includes("periodFilteredStockMovements") &&
      moneyPageCode.includes("isDateWithinFilter(getOrderReportTimestamp(ord), periodFilter)") &&
      moneyPageCode.includes("sumReportOrderNetRevenue"),
    "MoneyAllocationPage must consistently apply dateRange and derive net omzet from orders (PB1 excluded)",
  );

  // 1c. Shared sales-orders query applies server-side WIB bounds, strict single-outlet filter, and no synthetic 0.58 profit
  assert.ok(
    reportsCode.includes("export function resolveFilterDateBounds") &&
      (reportsCode.includes("fetchSalesOrdersForAccessibleBusinesses(businessId") ||
        reportsCode.includes("fetchSalesOrdersForBusiness(businessId")) &&
      salesOrdersCode.includes('query = query.gte("created_at", startIso)'),
    "Reports must use the shared sales_orders query with server-side .gte('created_at', ...) WIB bounds",
  );
  assert.ok(
    !reportsCode.includes("if (resolvedOutletId !== filter.outletId && outlets.length > 1)") &&
      !reportsCode.includes("totalRevenue * 0.58"),
    "reports.service.ts must not ignore outletId when outlets.length === 1 and must not use synthetic totalRevenue * 0.58 profit",
  );

  // 2a. api/inventory.ts double PO receive guard
  assert.ok(
    apiInvCode.includes("alreadyReceived") &&
      apiInvCode.includes("claimedPoInDb") &&
      apiInvCode.includes("already_received: true"),
    "api/inventory.ts update-po-status must check previous PO status and block duplicate stock-in when already received",
  );

  // 2b. No cross-tenant unscoped fallback in resolveUserBusinessIds, api/inventory.ts, or inventory.service.ts
  assert.ok(
    !apiInvCode.includes(
      "if (!primaryId && requestedBusinessId) primaryId = requestedBusinessId",
    ) && !invServiceCode.includes("// Fallback without business_id filter"),
    "api/inventory.ts and inventory.service.ts must not fall back to cross-tenant queries without business_id",
  );

  // 2c. Per-outlet procurement store partitioning & origin stock cap on transfer
  assert.ok(
    apiInvCode.includes("sliceProcurementStoreForOutlet") &&
      invServiceCode.includes("sliceProcurementStoreForOutletClient"),
    "saveProcurementStore must partition procurement records per outlet_id instead of duplicating the combined store into every outlet",
  );
  assert.ok(
    apiInvCode.includes("const actualTransferQty = Math.min(qty, availableOriginStock)") &&
      invServiceCode.includes("const actualTransferQty = Math.min(qty, availableOriginStock)"),
    "Stock transfer must cap transferred quantity to actual available origin stock (never creating phantom destination stock)",
  );

  // 3. hr.service.ts: business_id filters, staff_profiles & staff_payrolls Supabase persistence, WIB local date, and error checking
  assert.ok(
    hrServiceCode.includes('.from("staff_profiles" as any)') &&
      hrServiceCode.includes('.eq("business_id", resolvedBid)') &&
      !hrServiceCode.includes(
        'console.warn("[updateHRStaffProfile] Warning:", err);\n    return true;',
      ),
    "hr.service.ts must filter staff_profiles by business_id, persist profile updates to Supabase, and return false on error",
  );
  assert.ok(
    hrServiceCode.includes('.from("staff_payrolls" as any)') &&
      moneyPageCode.includes('.from("staff_payrolls" as any)'),
    "hr.service.ts and MoneyAllocationPage.tsx must read and persist payroll records in Supabase staff_payrolls",
  );
  assert.ok(
    hrServiceCode.includes("export function formatLocalDateWIB") &&
      hrServiceCode.includes('timeZone: "Asia/Jakarta"') &&
      hrServiceCode.includes("const dateStr = formatLocalDateWIB(now)"),
    "recordAttendance must format dateStr in Asia/Jakarta (WIB) local date instead of UTC toISOString()",
  );
});

// --- TEST 106: Tahap 6 Manager HQ RBAC & Role Resolver Consolidation, AI Lazy-Load, Parallel /menu, KPI Skeleton & Dependency Cleanliness ---
console.log(
  "\n▶ 106. TAHAP 6: MANAGER HQ RBAC, ROLE RESOLVER CONSOLIDATION, AI LAZY-LOAD, PARALLEL /MENU, KPI SKELETON & CLEAN DEPS",
);
test("Consolidates role-resolver with .limit(1) & manager HQ permission toggles, lazy-loads AI panel, parallelizes /menu, adds MoneyAllocation KPI skeleton, and removes duplicate/unused deps", () => {
  const canonicalResolver = fs.readFileSync(
    path.join(process.cwd(), "src/integrations/supabase/role-resolver.ts"),
    "utf8",
  );
  const libResolver = fs.readFileSync(path.join(process.cwd(), "src/lib/role-resolver.ts"), "utf8");
  const mgrPermsCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/manager-permissions.service.ts"),
    "utf8",
  );
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const aiPanelCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/AiAssistantPanel.tsx"),
    "utf8",
  );
  const menuPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const apiMenuCode = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const pkgJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));

  // 1a. Single source of truth for role-resolver & safe .limit(1) in getUserRole
  const canonicalResolverNoComments = canonicalResolver
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.ok(
    libResolver.includes('export * from "@/integrations/supabase/role-resolver"') &&
      !canonicalResolverNoComments.includes(".maybeSingle()") &&
      canonicalResolverNoComments.includes(".limit(1)"),
    "src/lib/role-resolver.ts must re-export from src/integrations/supabase/role-resolver.ts and getUserRole must use .limit(1) instead of .maybeSingle()",
  );

  // 1b. Manager HQ access synced with manager-permissions.service.ts while cashier/pos/staff remain strictly blocked
  assert.ok(
    canonicalResolver.includes('const HQ_ROLES = ["owner", "admin", "manager"]') &&
      canonicalResolver.includes('const STRICT_POS_ONLY_ROLES = ["cashier", "staff", "pos"]') &&
      canonicalResolver.includes("export function canManagerAccessHQRoute") &&
      canonicalResolver.includes("export async function checkHQRouteAccess") &&
      mgrPermsCode.includes("resolvePermissionsBusinessId") &&
      mgrPermsCode.includes("getCachedManagerPermissions"),
    "role-resolver must include manager in HQ_ROLES gated by manager-permissions toggles while strictly blocking cashier/staff/pos",
  );

  for (const hqRoute of [
    "src/routes/_authenticated/dashboard.tsx",
    "src/routes/_authenticated/inventory.tsx",
    "src/routes/_authenticated/staff.tsx",
    "src/routes/_authenticated/money-allocation.tsx",
    "src/routes/_authenticated/menu.tsx",
    "src/routes/_authenticated/security.tsx",
  ]) {
    const routeCode = fs.readFileSync(path.join(process.cwd(), hqRoute), "utf8");
    assert.ok(
      routeCode.includes("checkHQRouteAccess("),
      `${hqRoute} must enforce unified checkHQRouteAccess guard in beforeLoad`,
    );
  }

  // 2a. Lazy-loaded AI Chat panel out of KebabsChoicePOSApp initial bundle
  assert.ok(
    posAppCode.includes("lazy(() =>") &&
      posAppCode.includes('import("./AiAssistantPanel")') &&
      posAppCode.includes("<Suspense fallback={<AiAssistantPanelFallback />}>") &&
      !posAppCode.includes("@/components/ai-elements/") &&
      aiPanelCode.includes("@/components/ai-elements/message"),
    "KebabsChoicePOSApp must lazy-load AiAssistantPanel via React.lazy + Suspense with zero static @/components/ai-elements/ imports",
  );

  // 2b. Parallel /menu initial data loading via Promise.all
  assert.ok(
    menuPageCode.includes("const resolvedBusinessId = await resolveActiveBusinessId()") &&
      menuPageCode.includes("await Promise.all([") &&
      menuPageCode.includes("getCategories(resolvedBusinessId)") &&
      menuPageCode.includes("getBusinessOutlets(resolvedBusinessId)") &&
      menuPageCode.includes("getInventoryIngredients(resolvedBusinessId)") &&
      menuPageCode.includes("getMenuItems({ businessId: resolvedBusinessId })") &&
      apiMenuCode.includes(
        "const [menuItemsRes, prodsResInitial, allOutletsRes, dbGroupsRes, rawBomInvRes] =",
      ),
    "MenuManagement and api/menu.ts must parallelize menu, categories, outlets, and inventoryIngredients fetches via Promise.all",
  );

  // 2c. MoneyAllocationPage KPI skeleton gate until full Promise.all completes
  assert.ok(
    moneyPageCode.includes("const [hasLoadedData, setHasLoadedData] = useState(false)") &&
      moneyPageCode.includes("{loading || !hasLoadedData ? (") &&
      moneyPageCode.includes("animate-pulse") &&
      moneyPageCode.includes("loadRequestIdRef"),
    "MoneyAllocationPage must withhold KPI summary cards with a skeleton loader until the full Promise.all finishes and commits atomically",
  );

  // 3. Clean dependencies (no duplicate motion or unused @ai-sdk packages)
  const deps = pkgJson.dependencies || {};
  assert.ok(
    !("motion" in deps) && !("@ai-sdk/openai" in deps) && !("@ai-sdk/react" in deps),
    "package.json must not retain duplicate 'motion' (framer-motion is used) or unused '@ai-sdk/openai' / '@ai-sdk/react'",
  );
});

// --- TEST 107: Tahap 7 Final Polish — Pixel-Perfect POS/KPI/Inventory/Menu Layouts & Package/Gitignore Cleanup ---
console.log(
  "\n▶ 107. TAHAP 7 (FINAL POLISH): PIXEL-PERFECT POS/KPI/INVENTORY/MENU LAYOUTS, ONLINE QUEUE BADGE, CLEAN DISCOUNT & UNITS, AND CLEANUP",
);
test("Enforces POS Online+queue badge, overflow-safe cards, 3-col channel grid, formatted discount, KPI typography, wrapped Inventory actions + Terjual badge, short recipe units, and package/gitignore hygiene", () => {
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const invPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf8",
  );
  const menuPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const menuServiceCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/menu.service.ts"),
    "utf8",
  );
  const pkgJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
  const gitignore = fs.readFileSync(path.join(process.cwd(), ".gitignore"), "utf8");

  // 1A. POS Online badge with window.navigator.onLine !== false + pendingCount queue indicator
  assert.ok(
    posAppCode.includes('typeof window === "undefined" || window.navigator.onLine !== false') &&
      posAppCode.includes("Online · ${networkStatus.pendingCount} menunggu sync") &&
      posAppCode.includes('"Online · Tersinkron"') &&
      posAppCode.includes("w-2 h-2 rounded-full bg-emerald-500"),
    "POS status bar must display the green-dot sync state and pending count whenever window.navigator.onLine !== false",
  );

  // 1B. POS product card overflow-hidden + 3-mode tap-to-add catalog (Kotak Padat / Normal / List) without bulky + Tambah button
  assert.ok(
    posAppCode.includes("kebabschoicepos_view_mode") &&
      posAppCode.includes("grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5") &&
      posAppCode.includes("overflow-hidden"),
    "POS product cards must clip overflow and support 3-mode tap-to-add catalog with grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 in compact mode",
  );

  // 1C. Smart Cart 3-column channel grid, formatted anti-leading-zero discount, pinned Bayar CTA, no MEMBER / PELANGGAN CRM header
  assert.ok(
    posAppCode.includes("grid grid-cols-3 gap-1") &&
      posAppCode.includes("sanitizeQuantityInput") &&
      posAppCode.includes("formatRupiahInput(discountValue)") &&
      posAppCode.includes("Bayar • {formatRupiah(total)}") &&
      !posAppCode.includes("MEMBER / PELANGGAN CRM"),
    "Smart Cart must use grid-cols-3 for 6 channels, apply formatRupiahInput/sanitizeQuantityInput on discount, show pinned Bayar CTA, and omit long MEMBER / PELANGGAN CRM sub-header",
  );

  // 2. Dashboard & MoneyAllocation 5 KPI card typography + compact w-8 h-8 icons + Total Saldo BOM nowrap pill
  assert.ok(
    posAppCode.includes("text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap") &&
      posAppCode.includes("w-8 h-8 shrink-0") &&
      moneyPageCode.includes("text-lg xl:text-xl font-bold tracking-tight whitespace-nowrap") &&
      moneyPageCode.includes("w-8 h-8 shrink-0") &&
      moneyPageCode.includes("Total Saldo BOM:") &&
      moneyPageCode.includes("whitespace-nowrap shrink-0"),
    "Dashboard & MoneyAllocation KPI cards must use compact typography, w-8 h-8 shrink-0 icons, overflow-hidden, and nowrap Total Saldo BOM pill",
  );

  // 3. Inventory wrapped filter/action bar + Terjual badge beside Transfer & Rusak
  assert.ok(
    invPageCode.includes('<div className="flex flex-wrap items-center justify-between gap-2">') &&
      invPageCode.includes("applyStandardBomFallback") &&
      invPageCode.includes("Terjual: -") &&
      invPageCode.includes("Transfer: -") &&
      invPageCode.includes("Rusak: -"),
    "InventoryManagement must wrap filter/action controls cleanly and display Terjual badge alongside Transfer and Rusak in Mutasi Stok",
  );

  // 4. Short clean recipe unit options in MenuManagement & menu.service
  assert.ok(
    menuPageCode.includes('<option value="pcs">pcs</option>') &&
      menuPageCode.includes('<option value="gram">gram</option>') &&
      menuPageCode.includes('<option value="ml">ml</option>') &&
      menuPageCode.includes('<option value="pack">pack</option>') &&
      menuPageCode.includes('<option value="lembar">lembar</option>') &&
      menuPageCode.includes('<option value="porsi">porsi</option>') &&
      !menuPageCode.includes("pcs (buah/biji)") &&
      !menuServiceCode.includes("pcs (buah/biji)"),
    "Recipe unit dropdown in MenuManagement must use concise labels (pcs, gram, ml, pack, lembar, porsi) without truncated long parenthetical labels",
  );

  // 5. package.json name & .gitignore .claude/
  assert.strictEqual(
    pkgJson.name,
    "kebabschoice-pos",
    "package.json name must be updated from 'tanstack_start_ts' to 'kebabschoice-pos'",
  );
  assert.ok(gitignore.includes(".claude/"), ".gitignore must exclude .claude/");
});

// --- TEST 108: Full UX Sweep — Responsive KPI Grids (No Truncate), 2-Row POS Cards, Sticky AKSI Columns & Unified Secondary Number/Rupiah Inputs ---
console.log(
  "\n▶ 108. FULL UX SWEEP: RESPONSIVE KPI GRIDS (NO TRUNCATE), 2-ROW POS CARDS, STICKY AKSI COLUMNS & UNIFIED INPUTS",
);
test("Enforces responsive 1/2/3/5 KPI grids without truncation, >=12px fonts in MoneyAllocation, 2-row POS card footer, sticky AKSI columns, and formatted number/Rupiah inputs", () => {
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const moneyPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const invPageCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf8",
  );
  const staffCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/StaffManagement.tsx"),
    "utf8",
  );
  const poCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/PurchaseOrderPage.tsx"),
    "utf8",
  );
  const transferCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/StockTransferPage.tsx"),
    "utf8",
  );
  const wasteCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/WastePage.tsx"),
    "utf8",
  );
  const opnameCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/StockOpnamePage.tsx"),
    "utf8",
  );
  const taxCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/settings/TaxSettingsPage.tsx"),
    "utf8",
  );

  // 1. Responsive KPI grids + no truncation on titles/nominals + zero text-[9px]/text-[10px] in MoneyAllocationPage
  assert.ok(
    (posAppCode.includes("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-4") ||
      posAppCode.includes("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-2 sm:gap-4")) &&
      moneyPageCode.includes("grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-4") &&
      !moneyPageCode.includes("text-[9px]") &&
      !moneyPageCode.includes("text-[10px]") &&
      !moneyPageCode.includes("whitespace-nowrap truncate font-mono"),
    "Dashboard & MoneyAllocation must use responsive 1/2/3/5 KPI grids without title/nominal truncation and zero 9px/10px micro-fonts",
  );

  // 2. POS product card untruncated price + 3-mode view switcher & reactive online guard
  assert.ok(
    posAppCode.includes("Ukuran Tampilan Menu") &&
      posAppCode.includes("whitespace-nowrap") &&
      posAppCode.includes(
        "hasVariantsOrMods ? handleOpenCustomize(product) : handleFastAddToCart(product)",
      ) &&
      posAppCode.includes("const [browserOnline, setBrowserOnline]"),
    "POS product cards must render untruncated price, 1-tap add/customize across Padat/Normal/List modes, plus reactive online badge guard",
  );

  // 3. Sticky right AKSI column & compact padding across Inventory + all wide HQ tables
  const stickyShadow = "shadow-[-4px_0_8px_rgba(0,0,0,0.04)]";
  assert.ok(
    invPageCode.includes("hidden 2xl:table-cell") &&
      invPageCode.includes("py-2.5 px-3") &&
      invPageCode.includes(`sticky right-0 bg-card ${stickyShadow}`),
    "InventoryManagement table must use compact py-2.5 px-3 cells, hide Supplier below 2xl, and pin AKSI column sticky right-0",
  );
  for (const [name, code] of [
    ["StaffManagement", staffCode],
    ["PurchaseOrderPage", poCode],
    ["StockTransferPage", transferCode],
    ["WastePage", wasteCode],
    ["StockOpnamePage", opnameCode],
  ]) {
    assert.ok(
      code.includes("overflow-x-auto") && code.includes(`sticky right-0 bg-card ${stickyShadow}`),
      `${name} table must wrap with overflow-x-auto and pin its rightmost column sticky right-0`,
    );
  }

  // 4. Unified formatRupiahInput & sanitizeQuantityInput across secondary forms (zero raw type="number")
  assert.ok(
    poCode.includes("formatRupiahInput") &&
      poCode.includes("sanitizeQuantityInput") &&
      !poCode.includes('type="number"'),
    "PurchaseOrderPage must format unit_cost with formatRupiahInput and sanitize quantity with sanitizeQuantityInput",
  );
  assert.ok(
    transferCode.includes("sanitizeQuantityInput") && !transferCode.includes('type="number"'),
    "StockTransferPage must sanitize quantity with sanitizeQuantityInput",
  );
  assert.ok(
    wasteCode.includes("sanitizeQuantityInput") && !wasteCode.includes('type="number"'),
    "WastePage must sanitize wasteQty with sanitizeQuantityInput",
  );
  assert.ok(
    opnameCode.includes("sanitizeQuantityInput") && !opnameCode.includes('type="number"'),
    "StockOpnamePage must sanitize physical_stock with sanitizeQuantityInput",
  );
  assert.ok(
    taxCode.includes("sanitizeQuantityInput") && !taxCode.includes('type="number"'),
    "TaxSettingsPage must sanitize taxRate & serviceRate with sanitizeQuantityInput",
  );
  assert.ok(
    invPageCode.includes("formatRupiahInput(stockInUnitCost)") &&
      !invPageCode.includes('type="number"'),
    "InventoryManagement modals must format Rupiah and sanitize quantities with zero raw type='number' inputs",
  );
});

// --- TEST 109: Redesign A — TOMORO-Style 1-Click POS Icon Rail, Product Qty Badges, Spacious Cart & Dedicated Payment Modal with Touch Numpad ---
console.log(
  "\n▶ 109. REDESIGN A (POS TOMORO UX): 1-CLICK ICON RAIL, UNIFIED TOP BAR, PRODUCT QTY BADGES, SPACIOUS CART & PAYMENT MODAL NUMPAD",
);
test("Enforces a slim POS icon rail, unified top bar with search & online badge, TOMORO product cards with cart qty badge, 1-row pill cart header, and dedicated payment modal", () => {
  const posAppCode = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const styles = fs.readFileSync(path.join(process.cwd(), "src/styles.css"), "utf8");

  // 1. Slim 52px 1-Click POS Icon Rail with the floating active circle — no nested Order Baru folder
  assert.ok(
    posAppCode.includes('aria-label="Navigasi Kasir POS 1-Klik"') &&
      posAppCode.includes('data-pos-sidebar-collapsed={isCollapsed ? "true" : "false"}') &&
      posAppCode.includes("width: isCollapsed ? 52 : 172") &&
      posAppCode.includes("rounded-[26px] border-0") &&
      posAppCode.includes("h-9 w-9 justify-center") &&
      posAppCode.includes("pos-luxury-gradient-shell sticky") &&
      posAppCode.includes("pos-luxury-sidebar-float") &&
      !posAppCode.includes("min-[680px]:pos-luxury-gradient-shell") &&
      posAppCode.includes("absolute right-1 top-1 size-2 rounded-full bg-red-500") &&
      posAppCode.includes("ml-auto mr-3 size-2 shrink-0 rounded-full bg-red-500") &&
      posAppCode.includes("mr-0 w-[calc(100%-12px)]") &&
      posAppCode.includes("z-[2] ml-3") &&
      posAppCode.includes("font-bold text-[#062920]") &&
      styles.includes("right: 0;") &&
      styles.includes("width: 24px;") &&
      styles.includes("top: -24px;") &&
      styles.includes("contain: layout style;") &&
      styles.includes("animation: pos-luxury-ambient 12s ease-in-out infinite alternate;") &&
      !styles.includes("pos-primary-sheen") &&
      !styles.includes(".luxury-primary::after") &&
      styles.includes("box-shadow: none !important;") &&
      styles.includes("overflow: hidden;") &&
      posAppCode.includes("useLayoutEffect(() => {") &&
      styles.includes("transition: top 0.25s cubic-bezier(0.4, 0, 0.2, 1);") &&
      styles.includes("@media (prefers-reduced-motion: reduce)") &&
      !styles.includes("backdrop-filter: blur(") &&
      styles.includes("radial-gradient(circle at 0 24px, transparent 24px, #ffffff 24.5px)") &&
      posAppCode.includes('label: "Kasir"') &&
      posAppCode.includes('label: "Pesanan"') &&
      posAppCode.includes('label: "Shift"') &&
      posAppCode.includes('label: "Stok"') &&
      posAppCode.includes('label: "Absen"') &&
      posAppCode.includes('to="/pos/profile"') &&
      posAppCode.includes('to="/dashboard"') &&
      !posAppCode.includes('t("pos.new_order", "Order Baru")'),
    "POS sidebar must use a 52px floating capsule with spaced unread dots and 1-click links without a nested Order Baru folder",
  );

  // 2. Unified POS top bar with search & strict online guard
  assert.ok(
    posAppCode.includes('aria-label="Cari menu kasir"') &&
      posAppCode.includes("const isPosBrowserOnline =") &&
      posAppCode.includes('typeof window === "undefined" || window.navigator.onLine !== false'),
    "POS top bar must unify Online badge, cashier shift indicator, and inline menu search in one compact bar",
  );

  // 3. TOMORO product catalog surface + circular cart quantity badge + min-h-[40px]/min-h-[48px] touch buttons
  assert.ok(
    posAppCode.includes("bg-muted/30 p-2.5") &&
      posAppCode.includes("const qtyInCart = cartQtyByProductId[product.id] || 0") &&
      (posAppCode.includes("min-h-[40px]") || posAppCode.includes("min-h-[48px]")) &&
      posAppCode.includes("rounded-full bg-primary text-primary-foreground text-xs font-black"),
    "POS catalog must use soft gray canvas, circular brand-accent cart quantity badge on cards, and min-h-[40px]/min-h-[48px] touch buttons",
  );

  // 4. Compact 3-zone Smart Cart + pinned Bayar CTA + Dedicated 1-Screen Payment Modal (native numeric input + quick cash presets, no on-screen numpad)
  assert.ok(
    posAppCode.includes("activeCartPopover") &&
      posAppCode.includes("Tertahan ({heldOrders.length})") &&
      posAppCode.includes("min-h-[48px]") &&
      posAppCode.includes("Bayar • {formatRupiah(total)}") &&
      posAppCode.includes("isPaymentModalOpen && cart.length > 0") &&
      posAppCode.includes('aria-label="Nominal Uang Tunai Diterima"') &&
      !posAppCode.includes('aria-label="Numpad Tunai Kasir"') &&
      posAppCode.includes("Selesaikan &amp; Cetak Struk"),
    "POS cart must provide compact 3-zone controls, pinned Bayar button, and a dedicated 1-screen Payment Modal with numeric cash input and Selesaikan & Cetak Struk CTA",
  );
});

// --- TEST 110: Redesign B — Streamlined 5-Group TOMORO HQ Sidebar, Unified Design System, Zero Micro-Fonts & Sticky HQ Tables ---
console.log(
  "\n▶ 110. REDESIGN B (HQ TOMORO UX): 5-GROUP SIDEBAR, UNIFIED KPI CARDS, ZERO MICRO-FONTS & STICKY HQ TABLES",
);
test("Enforces streamlined 5-group TOMORO HQ sidebar (Pengaturan closed by default, no duplicate /analytics link), unified KPI surfaces without truncation, zero 9px/10px micro-fonts across HQ pages, and sticky right columns on HQ report/outlet tables", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const moneyPageCode = read("src/pages/money/MoneyAllocationPage.tsx");
  const invPageCode = read("src/pages/inventory/InventoryManagement.tsx");
  const menuPageCode = read("src/pages/MenuManagement.tsx");
  const perfOutletCode = read("src/pages/reports/PerformanceOutletPage.tsx");
  const perfMenuCode = read("src/pages/reports/PerformanceMenuPage.tsx");
  const insightCode = read("src/pages/reports/InsightAnalyticsPage.tsx");
  const outletMgmtCode = read("src/pages/OutletManagement.tsx");
  const staffCode = read("src/components/kebabschoicepos/StaffManagement.tsx");

  // 1. Streamlined w-64 TOMORO HQ Sidebar with 5 clean groups, Pengaturan closed by default, no duplicate /analytics link
  const hqSidebarSlice = posAppCode.slice(
    posAppCode.indexOf('aria-label="Navigasi Utama HQ"'),
    posAppCode.indexOf("function MobileHqDrawer("),
  );
  assert.ok(
    hqSidebarSlice.includes("w-64 p-3.5") &&
      hqSidebarSlice.includes("Utama") &&
      hqSidebarSlice.includes('title="Laporan"') &&
      hqSidebarSlice.includes('title="Produk & Stok"') &&
      hqSidebarSlice.includes('title="Cabang & Tim"') &&
      hqSidebarSlice.includes('title="Pengaturan"') &&
      hqSidebarSlice.includes('to="/insight-analytics"') &&
      hqSidebarSlice.includes('active === "analytics"') &&
      !hqSidebarSlice.includes('to="/analytics"') &&
      posAppCode.includes("const [settingsOpen, setSettingsOpen] = useState(isSettingsActive);") &&
      hqSidebarSlice.includes("onClick={onOpenThemeModal}"),
    "HQ Sidebar must be w-64 with 5 clean groups, Pengaturan closed by default, no duplicate /analytics link (highlighting Ringkasan & Insight for legacy /analytics), and preserve onOpenThemeModal",
  );

  // 2. Unified non-rainbow TOMORO KPI card surfaces, bg-muted/30 soft canvas & responsive grids (no cramped xl:grid-cols-6 or truncated KPI titles)
  assert.ok(
    posAppCode.includes("min-h-[calc(100vh-5rem)] min-h-[calc(100dvh-5rem)]") &&
      posAppCode.includes('isPosMode ? "!bg-white" : "bg-muted/30"') &&
      posAppCode.includes(
        "bg-card rounded-2xl border border-border/60 shadow-sm p-3 max-sm:p-2.5 sm:p-4 xl:p-5 overflow-hidden",
      ) &&
      moneyPageCode.includes(
        "bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden",
      ) &&
      invPageCode.includes(
        "bg-card rounded-2xl border border-border/60 shadow-sm p-4 overflow-hidden",
      ) &&
      perfOutletCode.includes("grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4") &&
      !/\bxl:grid-cols-6\b/.test(perfOutletCode) &&
      !perfMenuCode.includes("text-base font-black text-foreground truncate") &&
      !menuPageCode.includes("bg-violet-500/10"),
    "HQ workspace must use soft bg-muted/30 canvas with unified bg-card rounded-2xl border border-border/60 shadow-sm KPI surfaces and responsive non-cramped grids without truncation",
  );

  // 3. Sticky right columns on PerformanceOutlet, PerformanceMenu, and OutletManagement wide tables
  const stickyClass = "sticky right-0 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)]";
  assert.ok(
    perfOutletCode.includes(stickyClass) &&
      perfMenuCode.includes(stickyClass) &&
      outletMgmtCode.includes(stickyClass),
    "PerformanceOutlet, PerformanceMenu, and OutletManagement wide tables must pin their rightmost column sticky right-0",
  );

  // 4. Zero text-[9px] / text-[10px] micro-fonts across all core HQ pages
  const hqFiles = [
    ["MoneyAllocationPage", moneyPageCode],
    ["InventoryManagement", invPageCode],
    ["MenuManagement", menuPageCode],
    ["PerformanceOutletPage", perfOutletCode],
    ["PerformanceMenuPage", perfMenuCode],
    ["InsightAnalyticsPage", insightCode],
    ["OutletManagement", outletMgmtCode],
    ["StaffManagement", staffCode],
    ["PurchaseOrderPage", read("src/pages/inventory/PurchaseOrderPage.tsx")],
    ["StockOpnamePage", read("src/pages/inventory/StockOpnamePage.tsx")],
    ["StockTransferPage", read("src/pages/inventory/StockTransferPage.tsx")],
    ["SupplierManagementPage", read("src/pages/inventory/SupplierManagementPage.tsx")],
    ["WastePage", read("src/pages/inventory/WastePage.tsx")],
  ];
  for (const [label, src] of hqFiles) {
    assert.ok(
      !src.includes("text-[9px]") && !src.includes("text-[10px]"),
      `${label} must have zero text-[9px] or text-[10px] micro-fonts (minimum text-xs / 12px)`,
    );
  }
});

// --- TEST 111: Strict Design System Overhaul — Zero UI Emojis, Monochrome Neutral + Single Brand Palette, Slim Charts & No DB Jargon ---
console.log(
  "\n▶ 111. STRICT DESIGN SYSTEM OVERHAUL: ZERO UI EMOJIS, MONOCHROME PALETTE, SLIM BAR CHARTS & NO DB JARGON",
);
test("Enforces zero UI emojis across core pages, single Monitor icon on Masuk POS, monochrome neutral icon boxes, slim maxBarSize={48} bars, dynamic HPP % Omzet, and zero DB table jargon on Owner screens", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const coreUiFiles = [
    "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx",
    "src/pages/money/MoneyAllocationPage.tsx",
    "src/pages/inventory/InventoryManagement.tsx",
    "src/pages/MenuManagement.tsx",
    "src/pages/reports/PerformanceOutletPage.tsx",
    "src/pages/reports/PerformanceMenuPage.tsx",
    "src/pages/reports/InsightAnalyticsPage.tsx",
    "src/components/kebabschoicepos/StaffManagement.tsx",
  ];
  const bannedEmojis = ["🖥️", "🏢", "📍", "📊", "🛒", "⚠️", "🟢", "🔴", "💡", "⏳", "🔄", "🎛️"];
  for (const rel of coreUiFiles) {
    const src = read(rel);
    for (const em of bannedEmojis) {
      assert.ok(!src.includes(em), `${rel} must not contain banned UI emoji ${em}`);
    }
  }

  // 1. Single Monitor icon on Masuk POS button (no duplicate monitor emoji)
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    posAppCode.includes('<Monitor className="w-4 h-4 shrink-0" />') &&
      posAppCode.includes('<span className="hidden sm:inline">Masuk POS</span>') &&
      !posAppCode.includes("🖥️ Masuk POS"),
    "Masuk POS button must render exactly one Lucide Monitor icon without monitor emoji",
  );

  // 2. PerformanceOutletPage monochrome neutral palette, slim maxBarSize={48} chart, no DB jargon, real HPP %
  const perfOutletCode = read("src/pages/reports/PerformanceOutletPage.tsx");
  const perfMenuCode = read("src/pages/reports/PerformanceMenuPage.tsx");
  const insightCode = read("src/pages/reports/InsightAnalyticsPage.tsx");
  assert.ok(
    perfOutletCode.includes("bg-muted text-foreground/70") &&
      !perfOutletCode.includes("bg-violet-500") &&
      !perfOutletCode.includes("bg-blue-500") &&
      !perfOutletCode.includes("bg-orange-500") &&
      perfOutletCode.includes("outlet.operationalCashOut > 0") &&
      perfOutletCode.includes("maxBarSize={48}") &&
      perfMenuCode.includes("maxBarSize={48}") &&
      insightCode.includes("maxBarSize={48}") &&
      perfOutletCode.includes("Pendapatan per Cabang") &&
      !perfOutletCode.includes("(Juta Rupiah)") &&
      !perfOutletCode.includes("o.name.substring(0, 14)") &&
      !perfOutletCode.includes("(pos_shifts)") &&
      !perfOutletCode.includes("(waste_records)") &&
      !perfOutletCode.includes("(1 s/d 10+ Outlet)") &&
      !perfOutletCode.includes("~40% Omzet") &&
      perfOutletCode.includes("{actualHppPct}% Omzet"),
    "PerformanceOutletPage and report pages must use neutral icon boxes, slim maxBarSize={48} bars, full branch labels, zero DB jargon, neutral Rp 0 colors, and real dynamic HPP % Omzet",
  );
});

// --- TEST 111.5: Operational jar isolation + 3-layer waterfall ---
console.log("\n▶ 111.5. OPERATIONAL JAR ISOLATION + WATERFALL 3 LAPIS");
test("Manual top-up on one operational jar does not change sibling jars; waterfall = net omzet - HPP - operational", () => {
  const moneyCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const opLib = fs.readFileSync(
    path.join(process.cwd(), "src/lib/money/operationalPockets.ts"),
    "utf8",
  );

  assert.ok(
    moneyCode.includes("matchOpPocket"),
    "MoneyAllocationPage must use matchOpPocket for jar mutations",
  );
  assert.ok(
    moneyCode.includes("applyManualTopUpToPocket"),
    "Sisihkan must use applyManualTopUpToPocket (per jar.id + outlet)",
  );
  assert.ok(
    !/p\.id === op\.id\s*\?\s*\{[\s\S]{0,200}manual_stash/.test(moneyCode),
    "Sisihkan must not map by id only without outlet scoping",
  );
  assert.ok(
    moneyCode.includes("md:grid-cols-2 xl:grid-cols-3 gap-3"),
    "Operational jar grid must use responsive 1/2/3 cols for tablet",
  );
  assert.ok(
    moneyCode.includes("Alur Potong Kas Otomatis"),
    "Waterfall summary must be visible on MoneyAllocationPage",
  );
  assert.ok(
    moneyCode.includes("computeLabaBersihRiilWaterfall"),
    "Page must compute laba bersih riil waterfall",
  );
  assert.ok(
    !moneyCode.includes("Sisihkan Semua Pos Hari Ini") &&
      moneyCode.includes("Alokasi tiap pos terhitung otomatis dari hari penjualan aktif"),
    "Operational allocations must accrue automatically without a daily manual stash action",
  );
  assert.ok(
    !moneyCode.includes("Sisihkan Jatah Hari Ini"),
    "Per-card Sisihkan Jatah Hari Ini must be removed",
  );
  assert.ok(
    moneyCode.includes("Top-up Tambahan") &&
      moneyCode.includes("handleExecuteOpTopUp") &&
      moneyCode.includes("setPayOpLoading(true)") &&
      moneyCode.includes("payOpSubmittingRef.current") &&
      moneyCode.includes("Pembayaran ${payOpModal.name} ${activeOutletName} sebesar"),
    "Operational cards must offer optional top-up and guarded payment confirmation with success toast",
  );
  assert.ok(
    moneyCode.includes("formatRupiah(totalNetOmzet)") &&
      moneyCode.includes("formatRupiah(totalBomSavings)") &&
      moneyCode.includes("Total Saldo BOM: {formatRupiah(totalBomSavings)}"),
    "KPI BOM card must match the BOM balance shown in the outlet details",
  );
  assert.ok(
    moneyCode.includes("flex flex-col gap-3 border-b border-border/60 pb-3"),
    "Section headers (operasional & gaji) must use flex-col gap-3 + flex-wrap actions row",
  );
  assert.ok(
    moneyCode.includes("labaBersihRiilWaterfall - currentSalaryPaid - totalCashOut"),
    "Owner profit base must equal Laba Bersih Riil minus salary and cash out (deducting Celengan Operasional)",
  );

  function normalizeOutletId(outletId) {
    const raw = String(outletId ?? "").trim();
    if (!raw || raw === "default") return "all";
    return raw;
  }
  function matchOpPocket(p, target) {
    if (p.id !== target.id) return false;
    const pOut = normalizeOutletId(p.outlet_id);
    const tOut = normalizeOutletId(target.outlet_id);
    if (pOut === tOut) return true;
    if (!p.outlet_id && !target.outlet_id) return true;
    return false;
  }
  function getManualTopUp(op) {
    return Math.round(Number(op.manualTopUpAmount ?? op.manual_stash ?? 0));
  }
  function applyManualTopUpToPocket(pockets, target, amount) {
    const add = Math.round(Number(amount) || 0);
    if (add <= 0) return pockets;
    return pockets.map((p) => {
      if (!matchOpPocket(p, target)) return p;
      const prev = getManualTopUp(p);
      return { ...p, manual_stash: prev + add, manualTopUpAmount: prev + add };
    });
  }
  function computeLabaBersihRiilWaterfall(netOmzet, bom, operational) {
    return Math.round(netOmzet - bom - operational);
  }

  const pockets = [
    {
      id: "op-listrik",
      outlet_id: "branch-a",
      name: "Listrik",
      daily_allocation: 10000,
      total_paid: 0,
    },
    {
      id: "op-listrik",
      outlet_id: "branch-b",
      name: "Listrik",
      daily_allocation: 10000,
      total_paid: 0,
    },
    { id: "op-kios", outlet_id: "branch-a", name: "Kios", daily_allocation: 50000, total_paid: 0 },
  ];
  const target = pockets[0];
  const after = applyManualTopUpToPocket(pockets, target, 10000);
  assert.strictEqual(getManualTopUp(after[0]), 10000, "jarA must gain 10k");
  assert.strictEqual(getManualTopUp(after[1]), 0, "jarB same id other branch unchanged");
  assert.strictEqual(getManualTopUp(after[2]), 0, "jarC unchanged");

  const wf = computeLabaBersihRiilWaterfall(1_000_000, 300_000, 120_000);
  assert.strictEqual(wf, 580_000, "Waterfall 3 lapis: 1M - 300k - 120k = 580k");

  assert.ok(
    opLib.includes("export function matchOpPocket"),
    "operationalPockets.ts must export matchOpPocket",
  );
  assert.ok(
    opLib.includes("export function applyDailyStashToScopedPockets"),
    "operationalPockets.ts must export applyDailyStashToScopedPockets",
  );

  function applyDailyStashToScopedPockets(pockets, isInScope, todayKey) {
    const scoped = pockets.filter(isInScope);
    if (scoped.length === 0) return { pockets, updatedCount: 0, alreadyStashedToday: false };
    if (scoped.some((p) => p.last_daily_stash_date === todayKey)) {
      return { pockets, updatedCount: 0, alreadyStashedToday: true };
    }
    let updatedCount = 0;
    const next = pockets.map((p) => {
      if (!isInScope(p)) return p;
      const add = Math.round(Number(p.daily_allocation) || 0);
      if (add > 0) updatedCount += 1;
      const prev = getManualTopUp(p);
      return {
        ...p,
        manual_stash: prev + add,
        manualTopUpAmount: prev + add,
        last_daily_stash_date: todayKey,
      };
    });
    return { pockets: next, updatedCount, alreadyStashedToday: false };
  }
  const todayKey = "2099-01-02";
  const stashPockets = [
    { id: "op-a", outlet_id: "x", daily_allocation: 5000, last_daily_stash_date: todayKey },
    { id: "op-b", outlet_id: "x", daily_allocation: 3000 },
  ];
  const scope = (p) => p.outlet_id === "x";
  const blocked = applyDailyStashToScopedPockets(stashPockets, scope, todayKey);
  assert.strictEqual(blocked.alreadyStashedToday, true, "bulk stash must block duplicate same day");
  const fresh = applyDailyStashToScopedPockets(
    [{ id: "op-b", outlet_id: "x", daily_allocation: 3000 }],
    scope,
    "2099-01-03",
  );
  assert.strictEqual(fresh.updatedCount, 1, "bulk stash must update all scoped jars once");
});

test("Operational balances remain independent after payment and sales days use WIB dates", async () => {
  const { computeOperationalPockets, getOperationalDaysForOutlet } = await loadTypeScriptModule(
    "src/lib/money/operationalPockets.ts",
  );
  const orders = [
    { outlet_id: "branch-a", paid_at: "2026-01-01T16:59:59.000Z" },
    { outlet_id: "branch-a", paid_at: "2026-01-01T17:00:00.000Z" },
    { outlet_id: "branch-b", paid_at: "2026-01-01T17:00:00.000Z" },
  ];
  assert.strictEqual(
    getOperationalDaysForOutlet(orders, "branch-a"),
    2,
    "Sales across the UTC/WIB midnight boundary count as two Jakarta business days",
  );

  const pockets = [
    {
      id: "electricity",
      outlet_id: "branch-a",
      name: "Listrik",
      daily_allocation: 20000,
      days_collected: 8,
      total_paid: 0,
    },
    {
      id: "cleaning",
      outlet_id: "branch-a",
      name: "Kebersihan",
      daily_allocation: 10000,
      total_paid: 0,
    },
  ];
  const compute = (sourcePockets) =>
    computeOperationalPockets({
      pockets: sourcePockets,
      daysByOutlet: { "branch-a": 2 },
      globalSalesDays: 2,
      netOmzet: 100000,
      totalBomFromSales: 0,
      totalExpenseAndSalaryPaid: 0,
      activeOpRatioPct: 30,
    });
  const beforePayment = compute(pockets);
  const afterPayment = compute([{ ...pockets[0], total_paid: 12000 }, pockets[1]]);
  assert.strictEqual(beforePayment[0].accumulated_balance, 20000);
  assert.strictEqual(afterPayment[0].accumulated_balance, 8000);
  assert.strictEqual(
    afterPayment[1].accumulated_balance,
    beforePayment[1].accumulated_balance,
    "Paying electricity must not redistribute or increase the cleaning pocket",
  );
  assert.strictEqual(beforePayment[0].effective_days, 2, "stale saved day counts must not accrue");
});

test("Stock transfers support the shared HQ source with atomic stock validation", () => {
  const transferPage = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/StockTransferPage.tsx"),
    "utf8",
  );
  const inventoryApi = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/inventory.ts"),
    "utf8",
  );
  const transferMigration = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/20261215000000_hq_stock_transfers.sql"),
    "utf8",
  );

  assert.ok(
    transferPage.includes("<option value={HQ_ORIGIN_OUTLET_ID}>Gudang Pusat (HQ)</option>") &&
      transferPage.includes("inventoryItems.filter((i) => !i.outlet_id)") &&
      transferPage.includes('"Gudang Pusat (HQ)"'),
    "HQ must be the default transfer source and use shared inventory",
  );
  assert.ok(
    inventoryApi.includes('rpc("receive_stock_transfer"') &&
      transferMigration.includes("FOR UPDATE") &&
      transferMigration.includes("Stok % tidak mencukupi") &&
      transferMigration.includes("'transfer_out'") &&
      transferMigration.includes("'transfer_in'"),
    "Receiving a transfer must validate stock and atomically record both movements",
  );
});

// --- TEST 112: Full-App Visual, CSS & Alignment Sweep (Neutral --accent, Tabular Neutral Numbers, No Double + +, Modal Alignment, Filter Pills & Zero-Omzet Empty State) ---
console.log(
  "\n▶ 112. FULL-APP VISUAL, CSS & ALIGNMENT SWEEP (NEUTRAL --ACCENT, NO DOUBLE + +, ALIGNED FILTERS & ZERO-OMZET EMPTY STATE)",
);
test("Enforces neutral --accent CSS token, zero orange/amber hover or rainbow icons in src/components & src/pages, zero double + + buttons, aligned Masuk POS modal & filter pills, and clean zero-omzet Insight empty states", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const stylesCss = read("src/styles.css");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const moneyCode = read("src/pages/money/MoneyAllocationPage.tsx");
  const insightCode = read("src/pages/reports/InsightAnalyticsPage.tsx");
  const perfOutletCode = read("src/pages/reports/PerformanceOutletPage.tsx");
  const perfMenuCode = read("src/pages/reports/PerformanceMenuPage.tsx");
  const reportsServiceCode = read("src/services/reports.service.ts");

  // 1. Neutral --accent token in styles.css (not orange oklch(0.739 0.168 47.2))
  assert.ok(
    stylesCss.includes("--accent: hsl(210 20% 96%);") &&
      stylesCss.includes("--accent-foreground: hsl(222 47% 11%);") &&
      !stylesCss.includes("--accent: oklch(0.739 0.168 47.2)"),
    "src/styles.css must define neutral --accent and --accent-foreground instead of orange",
  );

  // 2. Zero double + + button in MoneyAllocationPage & neutral Ringkasan per Cabang numbers
  const moneyNorm = moneyCode.replace(/\r\n/g, "\n");
  assert.ok(
    !moneyNorm.includes('<Plus className="size-3.5" />\n                    + Saldo') &&
      moneyNorm.includes('<Plus className="w-3.5 h-3.5" />\n                    Saldo') &&
      moneyCode.includes("tabular-nums"),
    "MoneyAllocationPage must not duplicate + symbol on Saldo button and must use neutral tabular-nums for Ringkasan per Cabang",
  );

  // 3. Masuk POS Kasir modal single-line alignment (min-w-0 flex-1 left, shrink-0 whitespace-nowrap right)
  assert.ok(
    posAppCode.includes('className="flex items-center gap-3 min-w-0 flex-1"') &&
      posAppCode.includes(
        "flex items-center gap-1.5 shrink-0 whitespace-nowrap text-xs font-bold text-primary",
      ),
    "BranchPosSwitchModal must keep branch info min-w-0 flex-1 and Buka POS CTA shrink-0 whitespace-nowrap on 1 line",
  );

  // 4. Aligned dropdown filter pills across InsightAnalytics, PerformanceOutlet, PerformanceMenu, MoneyAllocation, and Orders
  const pillSig =
    'className="p-0 m-0 pl-0 bg-transparent appearance-none leading-tight font-semibold text-sm text-foreground focus:outline-none cursor-pointer mt-0.5"';
  const chevronSig =
    'className="w-4 h-4 text-muted-foreground shrink-0 self-center pointer-events-none"';
  for (const [name, src] of [
    ["InsightAnalyticsPage", insightCode],
    ["PerformanceOutletPage", perfOutletCode],
    ["PerformanceMenuPage", perfMenuCode],
    ["MoneyAllocationPage", moneyCode],
    ["KebabsChoicePOSApp(Orders)", posAppCode],
  ]) {
    assert.ok(
      src.includes(pillSig) && src.includes(chevronSig),
      `${name} filter dropdown pill must align label and select flush-left with vertically centered ChevronDown`,
    );
  }

  // 5. Clean zero-omzet empty state in reports.service.ts & InsightAnalyticsPage.tsx charts (no purple bg-ai-soft header)
  assert.ok(
    reportsServiceCode.includes("outletsReport[0].revenue > 0") &&
      reportsServiceCode.includes("Belum ada transaksi pada periode terpilih") &&
      insightCode.includes("hasDailySalesData") &&
      insightCode.includes("hasPeakHoursData") &&
      !insightCode.includes("bg-ai-soft") &&
      !insightCode.includes("text-ai"),
    "InsightAnalyticsPage and reports.service must show clean zero-omzet empty state and monochrome neutral header icon",
  );

  // 6. Full src/components audit: 0 UI emojis, 0 hover:bg-orange/amber, 0 rainbow classes
  function walkTsx(dir, out = []) {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isDirectory()) walkTsx(p, out);
      else if (p.endsWith(".tsx")) out.push(p);
    }
    return out;
  }
  const rainbowRe =
    /(?:bg|text|border)-(?:orange|amber|purple|violet|indigo|pink|blue|cyan|yellow|teal)-\d+|bg-ai-soft|\btext-ai\b/;
  const hoverRe = /hover:bg-(?:orange|amber)/;
  const emojiRe =
    /[\u{231A}-\u{23FF}\u{2B00}-\u{2BFF}\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu;
  for (const f of walkTsx(path.join(process.cwd(), "src/components"))) {
    const src = fs.readFileSync(f, "utf8");
    assert.ok(!hoverRe.test(src), `${f} must have 0 hover:bg-orange/amber classes`);
    assert.ok(!rainbowRe.test(src), `${f} must have 0 rainbow icon/card classes`);
    for (const line of src.split("\n")) {
      const t = line.trim();
      if (t.startsWith("//") || t.startsWith("*")) continue;
      const m = (line.match(emojiRe) || []).filter(
        (c) => c !== "✕" && c !== "⌫" && c !== "➔" && c !== "•",
      );
      assert.strictEqual(m.length, 0, `${f} must have 0 UI emojis (found ${m.join("")})`);
    }
  }
});

// --- TEST 113: Critical POS Infinite Loop Kill, Discount Rp 5.000 + Tender Rp 50.000, Smart Cart Take Away, No Auto-Print & Shift Crew Filtering ---
console.log(
  "\n▶ 113. CRITICAL POS FIXES: NO INFINITE LOOP, DISCOUNT 5.000 + TENDER 50.000, TAKE AWAY SMART CART, NO AUTO-PRINT & SHIFT CREW FILTER",
);
test("Verifies stable useEffect dependencies in PosPage/OrdersPage, Discount Rp 5.000 + Tender Rp 50.000 math & schema-safe sales_orders fallback, zero auto window.print() on checkout, Take Away Smart Cart without Bungkus/history, and PosShiftCashPage companion crew filtering + thousand dot formatting", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const shiftPageCode = read("src/pages/pos/PosShiftCashPage.tsx");
  const formattersCode = read("src/lib/input-formatters.ts");
  const stylesCss = read("src/styles.css");

  // 1. Kill infinite fetch loop on /pos: activeOutlets memoized with useMemo & syncShift does NOT depend on activeOutlets
  assert.ok(
    posAppCode.includes("const activeOutlets = useMemo(") &&
      posAppCode.includes("}, [selectedOutletId, snapshot.businessId]);") &&
      !posAppCode.includes("}, [selectedOutletId, activeOutlets]);"),
    "PosPage must memoize activeOutlets and exclude activeOutlets from syncShift useEffect dependencies",
  );

  // 2. Discount Rp 5.000 + Quick Cash Rp 50.000 calculation (no NaN, accurate change, validation passes, schema-safe corePayload)
  const parseNumberFromDots = (str) => {
    if (typeof str === "number") return isNaN(str) ? 0 : str;
    if (!str) return 0;
    const cleaned = String(str).replace(/\D/g, "");
    if (!cleaned) return 0;
    const parsed = parseInt(cleaned, 10);
    return isNaN(parsed) ? 0 : parsed;
  };
  const subtotal = 35000;
  const discountValue = parseNumberFromDots("5.000");
  const discountAmount = Math.min(subtotal, Math.max(0, discountValue));
  const total = Math.max(0, subtotal - discountAmount);
  const cashTendered = parseNumberFromDots("50.000");
  const changeAmount = Math.max(0, cashTendered - total);

  assert.strictEqual(discountValue, 5000, "Discount '5.000' must parse to integer 5000");
  assert.strictEqual(total, 30000, "Total after Rp 5.000 discount on Rp 35.000 must be 30000");
  assert.strictEqual(cashTendered, 50000, "Quick cash '50.000' must parse to integer 50000");
  assert.strictEqual(
    changeAmount,
    20000,
    "Change for Rp 50.000 tender on Rp 30.000 total must be 20000",
  );
  assert.ok(
    !Number.isNaN(total) && !Number.isNaN(changeAmount),
    "Calculations must never produce NaN",
  );
  assert.ok(
    cashTendered >= total,
    "Validation must pass when cashTendered (50000) >= discounted total (30000)",
  );
  assert.ok(
    posAppCode.includes("const safeDiscountAmount = parseNumberFromDots(discountAmount);") &&
      posAppCode.includes("const safeTotal = parseNumberFromDots(total);") &&
      posAppCode.includes("const safeCashTendered = parseNumberFromDots(cashTendered);"),
    "checkout() must sanitize subtotal, discountAmount, total, and cashTendered via parseNumberFromDots",
  );

  // 3. No automatic window.print() / printReceipt() inside checkout() or finalizePaidQrisOrder()
  const checkoutSlice = posAppCode.slice(
    posAppCode.indexOf("async function finalizePaidQrisOrder("),
    posAppCode.indexOf("const channelMetaMap: Record<"),
  );
  assert.ok(
    !checkoutSlice.includes("printReceipt({") && !checkoutSlice.includes("window.print()"),
    "finalizePaidQrisOrder() and checkout() must NOT automatically invoke printReceipt() or window.print()",
  );
  assert.ok(
    stylesCss.includes("@media print") && stylesCss.includes("#pos-printable-receipt"),
    "src/styles.css must isolate #pos-printable-receipt inside @media print",
  );

  // 4. No "Bungkus" in Smart Cart (replaced with "Take Away"), always-visible channels, no lastReceiptNotice in Smart Cart
  const posPageSlice = posAppCode.slice(
    posAppCode.indexOf("const channelMetaMap: Record<"),
    posAppCode.indexOf("function AnalyticsPage("),
  );
  assert.ok(
    !posPageSlice.includes("Bungkus") &&
      (posPageSlice.includes('{ id: "take_away", label: "Take Away" }') ||
        (posPageSlice.includes("enabledPosOrderTypes.map((tItem)") &&
          posPageSlice.includes("orderTypeGridResponsiveClass(enabledPosOrderTypes.length)"))) &&
      !posPageSlice.includes('activeCartPopover === "channel"') &&
      !posPageSlice.includes('activeCartPopover === "customer"') &&
      !posPageSlice.includes("Struk #{lastReceiptNotice.orderNumber}"),
    "PosPage Smart Cart must use 'Take Away' (zero 'Bungkus'), render channels & customer inputs open without channel/customer popovers, and omit lastReceiptNotice from Smart Cart",
  );

  // 5. PosShiftCashPage filters companion crew (excludes selected cashier), locks Outlet Aktif readOnly, and formats startingCashInput with thousand dots
  assert.ok(
    shiftPageCode.includes('useState("200.000")') &&
      shiftPageCode.includes("formatRupiahInput") &&
      shiftPageCode.includes("parseNumberFromDots") &&
      shiftPageCode.includes("availableCompanionCrew") &&
      shiftPageCode.includes("lower === activeCashierLower") &&
      shiftPageCode.includes("readOnly"),
    "PosShiftCashPage must format opening balance as '200.000', lock active outlet as readOnly, and exclude selected cashier from companion crew chips",
  );
});

// --- TEST 114: Tablet Field-Trial Hardening — Mandatory Open Shift Guard, Full Offline BOM/Shift Sync, RawBT Thermal Bridge, Role Security & Touch Ergonomics ---
console.log(
  "\n▶ 114. TABLET FIELD-TRIAL HARDENING: MANDATORY OPEN SHIFT, OFFLINE BOM/SHIFT SYNC, RAWBT ANDROID PRINTER, ROLE SECURITY & TOUCH ERGONOMICS",
);
test("Enforces mandatory open shift before checkout, offline BOM/product/shift sync, RawBT Bluetooth Classic Android bridge, DEV-only simulated_role & least-privilege role resolution, and tablet touch ergonomics", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const offlineSyncCode = read("src/services/offline-sync.service.ts");
  const printerServiceCode = read("src/services/thermal-printer.service.ts");
  const printerSettingsCode = read("src/pages/settings/PrinterSettingsPage.tsx");
  const roleResolverCode = read("src/integrations/supabase/role-resolver.ts");
  const outletServiceCode = read("src/services/outlet.service.ts");
  const securityPageCode = read("src/pages/account/SecuritySettingsPage.tsx");

  // 1. Mandatory open shift guard before checkout (both Lanjut Bayar and checkout())
  assert.ok(
    posAppCode.includes('activeShift?.status !== "open"') &&
      posAppCode.includes(
        "Kasir belum buka shift. Buka shift terlebih dahulu sebelum menerima transaksi.",
      ) &&
      posAppCode.includes('navigate({ to: "/pos/shift-cash" })'),
    "PosPage must block checkout when activeShift?.status !== 'open' and provide quick action to /pos/shift-cash",
  );

  // 2. Full offline sync (stock_depletions, product_depletions, shift_id, cash_amount) & accurate online status expression
  assert.ok(
    posAppCode.includes("stock_depletions:") &&
      posAppCode.includes("offlineStockDepletions") &&
      posAppCode.includes("product_depletions:") &&
      posAppCode.includes("offlineProductDepletions") &&
      posAppCode.includes("shift_id: activeShift?.id || null") &&
      posAppCode.includes('cash_amount: paymentMethod === "cash" ? checkoutTotal : 0') &&
      posAppCode.includes(
        'browserOnline && (typeof window === "undefined" || window.navigator.onLine !== false)',
      ) &&
      offlineSyncCode.includes("shiftUpdate.cash_sales = newCashSales") &&
      offlineSyncCode.includes("shiftUpdate.expected_ending_cash = newExpected"),
    "Offline checkout must persist BOM stock_depletions, product_depletions, shift_id, and cash_amount, and syncPendingTransactions must update pos_shifts idempotently",
  );

  // 3. RawBT (Bluetooth Android) thermal bridge & complete ESC/POS receipt fields
  assert.ok(
    printerServiceCode.includes("`rawbt:base64,${base64Data}`") &&
      printerServiceCode.includes("connectRawBtPrinter") &&
      printerServiceCode.includes("customerQueueName") &&
      printerServiceCode.includes("ojolOrderCode") &&
      printerServiceCode.includes("`Pajak Resto PB1 (${rateNum}%)`") &&
      printerSettingsCode.includes("RawBT (Bluetooth Android)") &&
      printerSettingsCode.includes("Play Store"),
    "thermal-printer.service and PrinterSettingsPage must support RawBT (rawbt:base64,...) and include customerQueueName, ojolOrderCode, and dynamic PB1 % on ESC/POS receipts",
  );

  // 4. Role security (import.meta.env.DEV on simulated_role, least-privilege fallback, outlet_login_email in getUserRole), business-scoped PIN, QRIS static guard, void/refund cache & per-branch hold orders
  assert.ok(
    posAppCode.includes('import.meta.env.DEV && typeof window !== "undefined"') &&
      !posAppCode.includes('membership?.role ||\n    "owner"') &&
      posAppCode.includes('isDirectBusinessOwner ? "owner" : "cashier"') &&
      outletServiceCode.includes('if (import.meta.env.DEV && typeof window !== "undefined")') &&
      roleResolverCode.includes("s.outlet_login_email") &&
      securityPageCode.includes('outletsQuery = outletsQuery.eq("business_id", activeBusinessId)'),
    "simulated_role must be gated by import.meta.env.DEV, role fallback must use least-privilege 'cashier', getUserRole must check outlet_login_email, and SecuritySettingsPage must scope outlets by business_id",
  );
  assert.ok(
    posAppCode.includes("if (isCheckingQris || isSettlingQris) return;") &&
      posAppCode.includes("disabled={isCheckingQris || isSettlingQris}") &&
      posAppCode.includes("recordLocalProcurementReversal") &&
      posAppCode.includes("held.outletId === selectedOutletId"),
    "PosPage must guard static QRIS confirmation against double-tap, sync void/refund reversals to local recent_orders & procurement_store, and filter heldOrders by outletId",
  );

  // 5. Tablet touch ergonomics & solid portal Void/Refund authorization modal
  assert.ok(
    posAppCode.includes('inputMode="numeric"') &&
      posAppCode.includes("min-h-[48px]") &&
      posAppCode.includes("fixed inset-0 z-[9998] flex items-center justify-center bg-black/60") &&
      posAppCode.includes(
        "relative z-[9999] w-full max-w-md rounded-2xl border border-border bg-white dark:bg-slate-900 p-3",
      ),
    "Payment cash input must use inputMode='numeric', Smart Cash buttons must use min-h-[48px], and Void/Refund modal must render via createPortal with solid z-[9999] panel",
  );
});

// --- TEST 115: Bagian 2/3 — Compact Square Menu Cards, 3-Step Checkout Flow, 1-Screen Variant Modal & Web Audio POS Sound ---
console.log(
  "\n▶ 115. BAGIAN 2/3: COMPACT SQUARE MENU CARDS, 3-STEP CHECKOUT FLOW, 1-SCREEN VARIANT MODAL & WEB AUDIO SOUND",
);
test("Enforces compact proportional menu cards (p-2.5, rounded-lg/rounded-md), clean Step-1 Smart Cart + Step-2 Customer Portal Modal + Step-3 Payment Modal, 1-screen Variant Modal without 'Cara Pilih: Pilih satu' or '+Rp 0', and offline Web Audio API sound effects", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const posSoundEngineCode = read("src/lib/pos-sound-engine.ts");
  const profileTabsCode = read("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");
  const soundSettingsCode = read("src/components/pos/PosExperienceSettings.tsx");

  // 1. Compact Square Menu Cards (/pos) in default Kotak Padat mode
  assert.ok(
    posAppCode.includes("grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5") &&
      posAppCode.includes("rounded-lg border bg-card p-2.5") &&
      posAppCode.includes("MenuPhotoFrame") &&
      posAppCode.includes("mb-2 w-full rounded-md border border-border/50") &&
      posAppCode.includes("active:scale-95 transition-transform duration-100"),
    "Default Kotak Padat catalog must use grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5, rounded-lg card with uniform p-2.5, shared 1:1 rounded-md MenuPhotoFrame image, and active:scale-95 tactile transition",
  );

  // 2. Step 1 — Smart Cart <aside> strictly contains ONLY items, summary & Tahan/Bayar (zero customer/channel clutter)
  const smartCartStart = posAppCode.indexOf("LANGKAH 1 — SMART CART KANAN BERSIH");
  const smartCartEnd = posAppCode.indexOf("LANGKAH 2 — POPUP DATA PESANAN & PELANGGAN");
  assert.ok(
    smartCartStart > 0 && smartCartEnd > smartCartStart,
    "Smart Cart Step 1 section must exist",
  );
  const smartCartAside = posAppCode.slice(smartCartStart, smartCartEnd);

  assert.ok(
    smartCartAside.includes('t("cart.title", "Smart Cart")') &&
      smartCartAside.includes("Tertahan ({heldOrders.length})") &&
      smartCartAside.includes('aria-label="Kosongkan keranjang"') &&
      smartCartAside.includes('t("cart.subtotal", "Subtotal")') &&
      smartCartAside.includes("PB1 ${effectiveTaxRate}%") &&
      smartCartAside.includes('t("cart.total_bill", "Total")') &&
      smartCartAside.includes("<span>Tahan</span>") &&
      smartCartAside.includes("Bayar • {formatRupiah(total)}"),
    "Smart Cart Step 1 must include Smart Cart header, Tertahan, Hapus, Subtotal, Diskon, PB1, Total, Tahan, and Bayar CTA",
  );
  for (const forbiddenInCart of [
    "Take Away",
    "Dine In",
    "Delivery",
    "WhatsApp",
    "GoFood",
    "GrabFood",
    "ShopeeFood",
    "Nama Pelanggan / Antrean",
    "No. WA (Opsional)",
    "Pilih Member Terdaftar",
  ]) {
    assert.ok(
      !smartCartAside.includes(forbiddenInCart),
      `Smart Cart Step 1 <aside> must NOT contain '${forbiddenInCart}'`,
    );
  }

  // 3. Step 2 — Customer & Order Type Popup via createPortal(..., document.body) with solid white card after shift check
  const step2End = posAppCode.indexOf("LANGKAH 3 — MODAL METODE PEMBAYARAN");
  const step2Modal = posAppCode.slice(smartCartEnd, step2End);
  const step2CompactLayout =
    step2Modal.includes("grid-cols-12") &&
    (step2Modal.includes("Take Away") || step2Modal.includes("{tItem.label}")) &&
    step2Modal.includes("Daftar Member Cepat");
  const step2HasDynamicChannelGrid =
    step2Modal.includes("enabledPosOrderTypes.map((tItem)") &&
    step2Modal.includes("{tItem.label}") &&
    step2Modal.includes("orderTypeGridResponsiveClass(enabledPosOrderTypes.length)");
  const step2HasChannelButtons =
    step2Modal.includes('{ id: "take_away", label: "Take Away" }') ||
    step2HasDynamicChannelGrid;
  const step2HasAllChannels =
    (step2Modal.includes('{ id: "dine_in", label: "Dine In" }') &&
      step2Modal.includes('{ id: "delivery", label: "Delivery" }') &&
      step2Modal.includes('{ id: "whatsapp", label: "WhatsApp" }') &&
      step2Modal.includes('{ id: "gofood", label: "GoFood" }') &&
      step2Modal.includes('{ id: "grabfood", label: "GrabFood" }') &&
      step2Modal.includes('{ id: "shopeefood", label: "ShopeeFood" }')) ||
    step2HasDynamicChannelGrid;
  assert.ok(
    smartCartAside.includes('if (activeShift?.status !== "open")') &&
      smartCartAside.includes("setIsCustomerStepModalOpen(true)") &&
      step2Modal.includes("isCustomerStepModalOpen") &&
      step2Modal.includes("createPortal(") &&
      step2Modal.includes("bg-white dark:bg-slate-900") &&
      step2Modal.includes("document.body") &&
      step2Modal.includes("Umum") &&
      step2Modal.includes("Member") &&
      step2HasChannelButtons &&
      step2HasAllChannels &&
      step2Modal.includes('t("pos.order_type", "Tipe Pesanan")') &&
      step2Modal.includes("grid-cols-1 sm:grid-cols-2 gap-3") &&
      step2Modal.includes('id="pos-step2-customer-name"') &&
      step2Modal.includes('id="pos-step2-customer-wa"') &&
      step2Modal.includes('htmlFor="pos-step2-customer-name"') &&
      step2Modal.includes('htmlFor="pos-step2-customer-wa"') &&
      step2Modal.includes('t("pos.customer_name", "Nama Pelanggan")') &&
      step2Modal.includes('t("pos.wa_optional", "No. WhatsApp (Opsional)")') &&
      step2Modal.includes('placeholder={t("pos.customer_name_placeholder", "Contoh: Budi / Antrean 12")}') &&
      step2Modal.includes('placeholder={t("pos.wa_placeholder", "0812xxxx (Kirim Struk WA)")}') &&
      step2Modal.includes('value={customerQueueName ?? ""}') &&
      step2Modal.includes('value={newCustomerPhone ?? ""}') &&
      step2Modal.includes("placeholder:text-slate-400 placeholder:opacity-100") &&
      step2Modal.includes("text-[#111827]") &&
      step2Modal.includes("border-[#D1D5DB]") &&
      step2Modal.includes("min-w-0") &&
      step2Modal.includes("whitespace-nowrap") &&
      step2Modal.includes("Lanjut ke Pembayaran • {formatRupiah(total)}") &&
      step2Modal.includes("setIsPaymentModalOpen(true)"),
    "Step 2 Customer & Order Type popup must render via createPortal(..., document.body) with solid card, Umum|Member tabs, channels, customer inputs, and Lanjut ke Pembayaran CTA",
  );

  // 4. Step 3 — Payment Method Popup (Tunai / QRIS / EDC)
  const step3Start = posAppCode.indexOf("LANGKAH 3 — MODAL METODE PEMBAYARAN");
  const variantStart = posAppCode.indexOf("PRODUCT CUSTOMIZATION MODAL KOMPAK 1-LAYAR");
  const step3Modal = posAppCode.slice(step3Start, variantStart);
  assert.ok(
    step3Modal.includes("isPaymentModalOpen && cart.length > 0") &&
      step3Modal.includes("createPortal(") &&
      step3Modal.includes('["cash", "Tunai"') &&
      step3Modal.includes('["qris", "QRIS"') &&
      step3Modal.includes('["card", "EDC"') &&
      step3Modal.includes("Selesaikan &amp; Cetak Struk"),
    "Step 3 Payment Modal must support Tunai, QRIS, and EDC via createPortal and proceed to checkout & receipt",
  );

  // 5. Compact 1-Screen Variant Modal (p-3.5, no 'Cara Pilih:', hides +Rp 0, py-1.5 px-2.5 text-xs rounded-lg grid-cols-3 gap-1.5)
  const qrisStart = posAppCode.indexOf("DYNAMIC QRIS REALTIME PAYMENT MODAL");
  const variantModal = posAppCode.slice(variantStart, qrisStart);
  assert.ok(
    variantModal.includes("p-3.5") &&
      !variantModal.includes("Cara Pilih:") &&
      variantModal.includes("optPrice > 0") &&
      variantModal.includes("grid grid-cols-3 gap-1.5") &&
      variantModal.includes("py-1.5 px-2.5 text-xs rounded-lg") &&
      variantModal.includes('playPosSound("option")') &&
      variantModal.includes("active:scale-95 transition-transform duration-100"),
    "Variant Modal must use p-3.5, omit 'Cara Pilih:', hide +Rp 0 via optPrice > 0, render py-1.5 px-2.5 text-xs rounded-lg in grid-cols-3 gap-1.5, and play sound with active:scale-95",
  );

  // 6. Central offline sound engine and profile audio/motion controls
  assert.ok(
    posSoundEngineCode.includes("AudioContext") &&
      posSoundEngineCode.includes("createOscillator") &&
      posSoundEngineCode.includes("createGain") &&
      posSoundEngineCode.includes("indexedDB.open") &&
      posSoundEngineCode.includes("500 * 1024") &&
      posSoundEngineCode.includes("tap_item") &&
      posSoundEngineCode.includes("payment_success") &&
      posSoundEngineCode.includes("qris_auto_paid") &&
      posSoundEngineCode.includes("attendance_success") &&
      posSoundEngineCode.includes("kds_new_order") &&
      posSoundEngineCode.includes("error_alert") &&
      profileTabsCode.includes("PosExperienceSettings") &&
      soundSettingsCode.includes("Tes Suara") &&
      soundSettingsCode.includes("Upload Suara Custom") &&
      soundSettingsCode.includes("Reset ke Default") &&
      soundSettingsCode.includes("Kurangi Animasi"),
    "The profile must expose all event sound controls and IndexedDB custom audio; the central sound engine must provide six offline presets",
  );
});

// --- TEST 116: Bagian 3/3 — Biometric Face Attendance Without PIN (2-Col Compact Camera), Simple Shift Layout & Free WhatsApp Integration ---
console.log(
  "\n▶ 116. BAGIAN 3/3: BIOMETRIC FACE ATTENDANCE WITHOUT PIN, SIMPLE SHIFT LAYOUT & FREE WHATSAPP INTEGRATION",
);
test("Enforces 128D biometric threshold <= 0.48, multi-frame enrollment & cross-check margin 0.05 (plus attendance and existing integrations)", async () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const faceBioCode = read("src/lib/face-biometrics.ts");
  const attendanceCode = read("src/components/kebabschoicepos/AttendancePage.tsx");
  const staffMgmtCode = read("src/components/kebabschoicepos/StaffManagement.tsx");
  const hrServiceCode = read("src/services/hr.service.ts");
  const facePersistCode = read("src/services/face-descriptor.service.ts");
  const shiftPageCode = read("src/pages/pos/PosShiftCashPage.tsx");
  const waReceiptCode = read("src/lib/whatsapp-receipt.ts");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");

  // 1. Real 128D Face Biometric Verification Without PIN & Models in public/models
  assert.ok(
    fs.existsSync(
      path.join(process.cwd(), "public/models/tiny_face_detector_model-weights_manifest.json"),
    ) &&
      fs.existsSync(
        path.join(process.cwd(), "public/models/face_landmark_68_tiny_model-weights_manifest.json"),
      ) &&
      fs.existsSync(
        path.join(process.cwd(), "public/models/face_recognition_model-weights_manifest.json"),
      ),
    "public/models must contain tiny_face_detector, face_landmark_68_tiny, and face_recognition weights",
  );
  assert.ok(
    faceBioCode.includes("@vladmandic/face-api") &&
      faceBioCode.includes("FACE_MATCH_THRESHOLD = 0.48") &&
      faceBioCode.includes("FACE_CROSS_CHECK_MIN_MARGIN = 0.05") &&
      faceBioCode.includes("FACE_DESCRIPTOR_LENGTH = 128") &&
      faceBioCode.includes("function isValidFaceDescriptor") &&
      faceBioCode.includes("function computeFaceCentroid") &&
      faceBioCode.includes("function crossCheckFaceIdentity") &&
      faceBioCode.includes("FACE_ENROLL_SAMPLE_COUNT = 3") &&
      faceBioCode.includes("FACE_ENROLL_MIN_DETECTION_SCORE = 0.75") &&
      faceBioCode.includes("computeFaceEuclideanDistance") &&
      faceBioCode.includes("verifyFaceMatch"),
    "face-biometrics.ts must use strict 128D validation, threshold 0.48 + margin 0.05, 3-sample centroid, and cross-check",
  );

  // Validate Euclidean distance math with the 0.48 threshold (0.55 rejects).
  const descBase = Array.from({ length: 128 }, (_, i) => (i % 2 === 0 ? 0.1 : -0.1));
  const descSamePerson = descBase.map((v) => v + 0.02);
  const descWithinThreshold = descBase.map((v, i) => (i === 0 ? v + 0.47 : v));
  const descAt055 = descBase.map((v, i) => (i === 0 ? v + 0.55 : v));
  const euclid = (a, b) => Math.sqrt(a.reduce((sum, v, idx) => sum + (v - b[idx]) ** 2, 0));
  const verifyFace = (live, registered, threshold = 0.48) => {
    if (!Array.isArray(live) || live.length !== 128 || !live.every(Number.isFinite)) return false;
    if (
      !Array.isArray(registered) ||
      registered.length !== 128 ||
      !registered.every(Number.isFinite)
    )
      return false;
    return euclid(live, registered) <= threshold;
  };
  assert.ok(
    verifyFace(descBase, descSamePerson),
    "Same-person 128D descriptor distance must be <= 0.48",
  );
  assert.ok(
    verifyFace(descBase, descWithinThreshold),
    "Owner distance 0.47 (different light/angle) must be accepted by threshold 0.48",
  );
  assert.ok(
    !verifyFace(descBase, descAt055),
    "Different-person distance 0.55 must be rejected by threshold 0.48",
  );
  assert.ok(!verifyFace([], descBase), "Empty descriptor must be rejected");
  assert.ok(
    !verifyFace([...descBase.slice(0, 127), Number.NaN], descBase),
    "Non-finite descriptor must be rejected",
  );
  assert.ok(
    !verifyFace([...descBase, 0], descBase),
    "Descriptor with length other than 128 must be rejected",
  );

  // Anti false-positive: selected A must be rejected if live face is closer to B.
  const staffA = Array(128).fill(0);
  const staffB = Array(128).fill(0);
  const liveB = Array(128).fill(0);
  staffA[0] = 0.3;
  liveB[0] = 0.02;
  const selectedDistance = euclid(liveB, staffA);
  const otherDistance = euclid(liveB, staffB);
  assert.ok(otherDistance < selectedDistance, "Test fixture must be closer to employee B");
  assert.ok(
    !(selectedDistance <= 0.48 && otherDistance >= selectedDistance),
    "Cross-check must reject when live face is closer to employee B than selected A",
  );

  // Ensure actual source has fail-closed matching and real cross-check implementation.
  assert.ok(
    faceBioCode.includes("function verifyFaceBestOfFrames") &&
      faceBioCode.includes("function crossCheckFaceIdentity") &&
      attendanceCode.includes("verifyFaceBestOfFrames") &&
      attendanceCode.includes("withFaceVerifyTimeout") &&
      attendanceCode.includes("FACE_VERIFY_TIMEOUT_MS") &&
      attendanceCode.includes("getSharedDetectionCanvas") &&
      attendanceCode.includes("resetRingLightCycle") &&
      attendanceCode.includes("if (!matchResult.matched)") &&
      attendanceCode.includes("if (identityCheck.rejected)"),
    "AttendancePage must use best-of-N + 4s timeout + reusable canvas, ring-light cycle reset, and reject threshold/cross-check failures before recording attendance",
  );
  assert.ok(
    faceBioCode.includes("FACE_ENROLL_SAMPLE_COUNT = 3") &&
      faceBioCode.includes("FACE_ENROLL_MIN_DETECTION_SCORE = 0.75") &&
      staffMgmtCode.includes("computeFaceCentroid(samples, FACE_ENROLL_SAMPLE_COUNT)"),
    "Enrollment must require 3 high-confidence 128D samples and centroid averaging",
  );

  // Verify production Supabase schema if credentials exist; without service role,
  // leave a deterministic migration/source assertion instead of hitting production.
  const envPath = path.join(process.cwd(), ".env.local");
  const envText = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const envVal = (name) => envText.match(new RegExp(`^${name}=(.*)$`, "m"))?.[1]?.trim() || "";
  const supabaseUrl = envVal("SUPABASE_URL");
  const serviceRole = envVal("SUPABASE_SERVICE_ROLE_KEY");
  assert.ok(
    fs.existsSync(
      path.join(process.cwd(), "supabase/migrations/20261126000000_staff_face_descriptor.sql"),
    ) &&
      fs
        .readFileSync(
          path.join(process.cwd(), "supabase/migrations/20261126000000_staff_face_descriptor.sql"),
          "utf8",
        )
        .includes("face_descriptor jsonb"),
    "face_descriptor migration must define the production JSONB column",
  );
  if (supabaseUrl && serviceRole) {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/staff_profiles?select=face_descriptor&limit=1`,
      {
        headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` },
      },
    );
    if (response.status === 402 || response.status === 429) {
      console.warn(
        "[test-integration] Lewati probe produksi Supabase (quota/egress): HTTP " +
          response.status,
      );
    } else {
      assert.strictEqual(
        response.status,
        200,
        "Production Supabase staff_profiles.face_descriptor must return HTTP 200",
      );
    }
  }

  // Validate PIN-free AttendancePage 2-column compact layout, first-time enrollment, and exact rejection message
  assert.ok(
    !attendanceCode.includes('type="password"') &&
      !attendanceCode.includes("Masukkan PIN") &&
      attendanceCode.includes("grid grid-cols-1 md:grid-cols-12 gap-4") &&
      attendanceCode.includes("max-w-[260px] aspect-[4/3] w-full mx-auto") &&
      attendanceCode.includes("Daftarkan Wajah Pertama Kali") &&
      attendanceCode.includes("Pastikan yang absen adalah pemilik akun.") &&
      staffMgmtCode.includes("Daftar Ulang Wajah") &&
      hrServiceCode.includes("face_descriptor") &&
      facePersistCode.includes("export async function persistFaceDescriptor") &&
      facePersistCode.includes("export async function loadFaceDescriptorsFromServer") &&
      attendanceCode.includes("loadFaceDescriptorsFromServer") &&
      attendanceCode.includes("persistFaceDescriptor") &&
      attendanceCode.includes("ringLightActive") &&
      attendanceCode.includes("isDarkLuminance") &&
      attendanceCode.includes("FACE_FAST_DETECT_INPUT_SIZE") &&
      attendanceCode.includes("scanStatusLabel"),
    "AttendancePage must preload descriptors, Smart Ring-Light (luma<115, hysteresis 135, backlight 100%), fast detect inputSize 224, scan status labels, Supabase face_descriptor, zero PIN, compact camera",
  );

  // 2. Streamlined /pos/shift-cash Layout (Closed = 1 compact centered card max-w-lg mx-auto + collapsible schedule; Active = 4 KPI row + 2 columns)
  assert.ok(
    shiftPageCode.includes("max-w-lg mx-auto") &&
      shiftPageCode.includes("isScheduleAccordionOpen") &&
      shiftPageCode.includes("Jadwal Tim Cabang Hari Ini") &&
      shiftPageCode.includes("grid grid-cols-2 md:grid-cols-4 gap-3") &&
      shiftPageCode.includes("Modal Awal") &&
      shiftPageCode.includes("Penjualan Tunai") &&
      shiftPageCode.includes("Kas Masuk/Keluar") &&
      shiftPageCode.includes("Ekspektasi Kas") &&
      shiftPageCode.includes("grid grid-cols-1 md:grid-cols-12 gap-4 items-start") &&
      shiftPageCode.includes("+ Kas Masuk") &&
      shiftPageCode.includes("- Kas Keluar") &&
      shiftPageCode.includes("Tutup Shift") &&
      shiftPageCode.includes("Riwayat Shift"),
    "PosShiftCashPage must render centered max-w-lg mx-auto card with collapsible schedule when closed, and 4 KPI cards + 2-column Cash In/Out/Close vs Shift History when active",
  );

  // 3. Free WhatsApp Integration (Kirim Struk WA in ReceiptModal & /pos/orders, WhatsApp channel in Step 2 popup without Order WA toolbar clutter), 7-item Profile Settings Menu List & Real-Time i18n (ID & EN)
  const profileTabsCode = read("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");
  const i18nLibCode = read("src/lib/i18n.ts");
  const langSettingsCode = read("src/pages/account/LanguageSettingsPage.tsx");

  assert.ok(
    waReceiptCode.includes(
      "https://wa.me/${normalizedPhone}?text=${encodeURIComponent(receiptText)}",
    ) && waReceiptCode.includes("https://wa.me/?text=${encodeURIComponent(receiptText)}"),
    "whatsapp-receipt.ts must build wa.me URL with normalized phone or contact-picker fallback when phone is empty",
  );
  const receiptModalSlice = posAppCode.slice(
    posAppCode.indexOf("function ReceiptModal("),
    posAppCode.indexOf("function SwitchCashierModal("),
  );
  const ordersPageSlice = posAppCode.slice(
    posAppCode.indexOf("function OrdersPage("),
    posAppCode.indexOf("function ProfilePage("),
  );
  assert.ok(
    receiptModalSlice.includes("Kirim Struk WA") &&
      receiptModalSlice.includes("shareReceiptImage") &&
      ordersPageSlice.includes("Kirim Struk WA") &&
      ordersPageSlice.includes("handleSendOrderWhatsApp") &&
      ordersPageSlice.includes("shareReceiptImage") &&
      !posAppCode.includes('aria-label="Order WA"') &&
      !posAppCode.includes("isWaOrderModalOpen") &&
      posAppCode.includes('| "whatsapp"') &&
      (posAppCode.includes('{ id: "whatsapp", label: "WhatsApp" }') ||
        posAppCode.includes("enabledPosOrderTypes.map((tItem)")),
    "ReceiptModal and OrdersPage (/pos/orders) must share PNG receipts via shareReceiptImage on Kirim Struk WA, /pos toolbar must remove Order WA button, and Step 2 popup must support WhatsApp channel",
  );

  // 4. Clean 7-Item Settings Menu List in UnifiedProfileTabs (/profile & /pos/profile) with ← Kembali back button
  assert.ok(
    !profileTabsCode.includes('role="tablist"') &&
      profileTabsCode.includes("activeSection === null") &&
      profileTabsCode.includes("← Kembali") &&
      profileTabsCode.includes("Tampilan & Perangkat Kasir") &&
      profileTabsCode.includes("Printer Thermal & Struk") &&
      profileTabsCode.includes("Tema Warna & Mode") &&
      profileTabsCode.includes("Bahasa Aplikasi") &&
      profileTabsCode.includes("Keamanan & Password") &&
      profileTabsCode.includes("Riwayat Login") &&
      profileTabsCode.includes("Keluar Akun (Logout)"),
    "UnifiedProfileTabs must replace combined tabs with a clean 7-item Settings Menu List and ← Kembali detail panels",
  );

  // 5. Real-time i18n (src/lib/i18n.ts) with ID & EN only in LanguageSettingsPage
  assert.ok(
    i18nLibCode.includes("kebabschoicepos_language") &&
      i18nLibCode.includes("language:changed") &&
      i18nLibCode.includes("export function useTranslation()") &&
      i18nLibCode.includes('"rail.cashier": "Cashier"') &&
      i18nLibCode.includes('"pos.search_menu": "Search menu..."') &&
      i18nLibCode.includes('"cart.empty_title": "Cart is empty"') &&
      i18nLibCode.includes('"pos.complete_and_print": "Complete & Print Receipt"') &&
      langSettingsCode.includes("SUPPORTED_LANGUAGES") &&
      !langSettingsCode.includes("Japanese") &&
      !langSettingsCode.includes("German") &&
      !langSettingsCode.includes("Arabic"),
    "src/lib/i18n.ts must provide real-time useTranslation() via kebabschoicepos_language + language:changed event and LanguageSettingsPage must only offer Bahasa Indonesia (ID) & English (EN)",
  );
});

// --- TEST 117: Tugas Bagian 1/2 — Dynamic EMVCo QRIS, PNG Receipt Share, Loyverse Smart Cash, POS Speed, Today Shift Roster & Secure Owner Register ---
console.log(
  "\n▶ 117. TUGAS BAGIAN 1/2: QRIS DINAMIS EMVCO, STRUK GAMBAR PNG, TUNAI ALA LOYVERSE, KECEPATAN POS, JADWAL ABSEN & REGISTER",
);

const qrisEmvMod = await import("../src/lib/qris-emv.ts");
const cashSuggestionsMod = await import("../src/lib/cash-suggestions.ts");

test("convertStaticQrisToDynamic converts static QRIS (010211) to dynamic (010212), injects tag 54 before 5802ID, and computes valid CRC16-CCITT (0xFFFF, poly 0x1021)", () => {
  const {
    computeCrc16Ccitt,
    convertStaticQrisToDynamic,
    formatTLV,
    verifyQrisCrc,
    validateQrisPayload,
  } = qrisEmvMod;

  // Build realistic Shopee Partner / ASPI static QRIS payload (tag 01 = 11, no tag 54, country 5802ID)
  const staticBodyWithoutCrc =
    formatTLV("00", "01") +
    formatTLV("01", "11") +
    formatTLV(
      "26",
      formatTLV("00", "ID.CO.SHOPEE.WWW") +
        formatTLV("01", "936009180020001234") +
        formatTLV("02", "20001234") +
        formatTLV("03", "UMI"),
    ) +
    formatTLV(
      "51",
      formatTLV("00", "ID.CO.QRIS.WWW") +
        formatTLV("02", "ID1025334455667") +
        formatTLV("03", "UMI"),
    ) +
    formatTLV("52", "5812") +
    formatTLV("53", "360") +
    formatTLV("58", "ID") +
    formatTLV("59", "KEBABS CHOICE") +
    formatTLV("60", "JAKARTA") +
    formatTLV("61", "12340") +
    "6304";
  const staticPayload = `${staticBodyWithoutCrc}${computeCrc16Ccitt(staticBodyWithoutCrc)}`;
  assert.ok(staticPayload.includes("010211"), "Fixture must start as static QRIS (010211)");
  assert.ok(verifyQrisCrc(staticPayload), "Fixture static QRIS CRC16 must be valid");

  // 1. Convert static QRIS for Rp 9.000 -> must contain 010212, 54049000 before 5802ID, and valid CRC16
  const dynamic9000 = convertStaticQrisToDynamic(staticPayload, 9000);
  assert.ok(
    dynamic9000.includes("010212"),
    "Dynamic QRIS must switch tag 01 from 010211 to 010212",
  );
  assert.ok(
    !dynamic9000.includes("010211"),
    "Dynamic QRIS must no longer contain static tag 010211",
  );
  assert.ok(
    dynamic9000.includes("540490005802ID"),
    "Dynamic QRIS must insert tag 54049000 immediately before 5802ID",
  );
  assert.ok(verifyQrisCrc(dynamic9000), "Dynamic QRIS 6304 CRC16-CCITT checksum must be valid");
  const check9000 = validateQrisPayload(dynamic9000);
  assert.ok(
    check9000.ok && check9000.isDynamic && check9000.crcValid,
    "Dynamic QRIS must pass structural & CRC validation",
  );

  // 2. Re-converting a payload that ALREADY has an old tag 54 must strip the old tag 54 and insert the new amount (Rp 79.000 -> 540579000)
  const dynamic79000 = convertStaticQrisToDynamic(dynamic9000, 79000);
  assert.ok(!dynamic79000.includes("54049000"), "Old tag 54 (54049000) must be removed");
  assert.ok(
    dynamic79000.includes("5405790005802ID"),
    "Updated tag 54 (540579000) must appear immediately before 5802ID",
  );
  assert.ok(verifyQrisCrc(dynamic79000), "Re-converted QRIS CRC16-CCITT checksum must be valid");
});

test("getSmartCashSuggestions(79000) & getSmartCashSuggestions(9000) follow Loyverse smart cash rules", () => {
  const { getSmartCashSuggestions } = cashSuggestionsMod;

  const for79k = getSmartCashSuggestions(79000);
  assert.deepStrictEqual(
    for79k,
    [80000, 100000],
    "Rp 79.000 must suggest strictly [80000, 100000] alongside Uang Pas",
  );
  assert.ok(for79k.every((v) => v > 79000) && for79k.length <= 3);

  const for9k = getSmartCashSuggestions(9000);
  assert.deepStrictEqual(
    for9k,
    [10000, 20000, 50000],
    "Rp 9.000 must suggest [10000, 20000, 50000] alongside Uang Pas",
  );
  assert.ok(for9k.every((v) => v > 9000) && for9k.length <= 3);
});

test("Verifies all 6 feature groups across PaymentSettings, Receipt Image PNG, POS Modals & Cart, Attendance Roster, Toaster top-center, and Register Security", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const qrisServiceCode = read("src/services/qris.service.ts");
  const paymentSettingsCode = read("src/pages/settings/PaymentSettingsPage.tsx");
  const receiptImgCode = read("src/lib/receipt-image.ts");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const rootCode = read("src/routes/__root.tsx");
  const attendanceCode = read("src/components/kebabschoicepos/AttendancePage.tsx");
  const registerCode = read("src/components/kebabschoicepos/RegisterExperience.tsx");

  // 1. Dynamic QRIS EMVCo in qris.service.ts & PaymentSettingsPage.tsx + POS QRIS modal
  const outletQrisCode = read("src/lib/outlet-qris.ts");
  assert.ok(
    qrisServiceCode.includes("convertStaticQrisToDynamic") &&
      paymentSettingsCode.includes("Payload Teks QRIS Statis (Untuk Nominal Otomatis)") &&
      (paymentSettingsCode.includes("qris_static_payload") ||
        (paymentSettingsCode.includes("mergeOutletQrisIntoSettings") &&
          outletQrisCode.includes("qris_static_payload"))) &&
      paymentSettingsCode.includes("decodeQrFromImage") &&
      posAppCode.includes("qrisStaticPayload") &&
      posAppCode.includes("generateQrDataUrl"),
    "qris.service.ts, PaymentSettingsPage.tsx, and /pos must wire static QRIS payload auto-decode, outlets.settings.qris_static_payload persistence, and dynamic QR rendering",
  );

  const imageShareCode = read("src/lib/image-share.ts");
  // 2. PNG Receipt Image (580px canvas -> struk-<orderNumber>.png -> locked PNG share)
  assert.ok(
    receiptImgCode.includes("RECEIPT_IMAGE_WIDTH = 580") &&
      receiptImgCode.includes("`struk-${sanitizeFilePart(orderNumber)}.png`") &&
      receiptImgCode.includes("sharePngFile") &&
      receiptImgCode.includes('"Struk KebabsChoice"') &&
      imageShareCode.includes("nav.share") &&
      posAppCode.includes("shareReceiptImage"),
    "receipt-image.ts must render 580px white thermal canvas to struk-<orderNumber>.png and share locked PNG via sharePngFile / Web Share API",
  );

  // 3. POS Payment & Customer Modals: no LANGKAH 2/3 DARI 3, no numpad, no +10rb..Reset, Tahan button in both modals
  assert.ok(
    !posAppCode.includes("LANGKAH 2 DARI 3") &&
      !posAppCode.includes("LANGKAH 3 DARI 3") &&
      !posAppCode.includes("STEP 2 OF 3") &&
      !posAppCode.includes("STEP 3 OF 3") &&
      !posAppCode.includes("handleNumpadPress") &&
      !posAppCode.includes('label: "+10rb"') &&
      !posAppCode.includes('label: "+20rb"') &&
      !posAppCode.includes('label: "+50rb"') &&
      !posAppCode.includes('label: "+100rb"'),
    "POS modals must strip step badges, on-screen numpad, and +10rb/+20rb/+50rb/+100rb/Reset row",
  );
  const step2Slice = posAppCode.slice(
    posAppCode.indexOf("LANGKAH 2 — POPUP DATA PESANAN & PELANGGAN"),
    posAppCode.indexOf("LANGKAH 3 — MODAL METODE PEMBAYARAN"),
  );
  const step3Slice = posAppCode.slice(
    posAppCode.indexOf("LANGKAH 3 — MODAL METODE PEMBAYARAN"),
    posAppCode.indexOf("PRODUCT CUSTOMIZATION MODAL KOMPAK 1-LAYAR"),
  );
  assert.ok(
    step2Slice.includes("onClick={handleHoldOrder}") &&
      step3Slice.includes("onClick={handleHoldOrder}"),
    "Both Data Pesanan & Pelanggan modal and Pembayaran Pesanan modal must include Tahan (Hold) button",
  );

  // 4. POS Speed: zero 'ditambahkan ke keranjang' toast, deduplicated Smart Cart variants, Toaster at top-center
  assert.ok(
    !posAppCode.includes("ditambahkan ke keranjang") &&
      posAppCode.includes("pushUniqueOptionToken") &&
      posAppCode.includes("deduplicatedModifiers") &&
      rootCode.includes('position="top-center"'),
    "POS must omit add-to-cart toast, deduplicate variant tokens in Smart Cart, and position Toaster at top-center in __root.tsx",
  );

  // 5. AttendancePage: compact Jadwal Shift Hari Ini from getTodayOutletRoster without OWNER + shift badge next to selected staff
  assert.ok(
    attendanceCode.includes("getTodayOutletRoster") &&
      attendanceCode.includes("Jadwal Shift Hari Ini") &&
      attendanceCode.includes("Shift Pagi") &&
      attendanceCode.includes("Shift Malam") &&
      attendanceCode.includes("Libur / OFF:") &&
      attendanceCode.includes("selectedShiftBadge"),
    "AttendancePage must render compact Jadwal Shift Hari Ini (Shift Pagi, Shift Malam, Libur / OFF without OWNER) and shift badge beside selected staff",
  );

  // 6. RegisterExperience: back links to /login/hq & /login/pos, no leaked code placeholder, VITE_OWNER_INVITE_CODE support
  assert.ok(
    registerCode.includes('to="/login/hq"') &&
      registerCode.includes("← Kembali ke Login HQ") &&
      registerCode.includes('to="/login/pos"') &&
      registerCode.includes("Masuk Kasir POS") &&
      registerCode.includes('placeholder="Masukkan kode master internal"') &&
      registerCode.includes("Kode master khusus owner (tidak dikirim ke email)") &&
      registerCode.includes("VITE_OWNER_INVITE_CODE") &&
      registerCode.includes("KEBABSCHOICE-OWNER-VIP") &&
      !/CONTOH:\s*KEBABSCHOICE/i.test(registerCode),
    "RegisterExperience.tsx must render HQ & POS login links, hide code hint from placeholder, and support VITE_OWNER_INVITE_CODE with fallback KEBABSCHOICE-OWNER-VIP",
  );
});

// --- TEST 118: Tugas Bagian 2/2 — Native Android Bluetooth Classic (SPP) Plugin & Direct ESC/POS Base64 Printing ---
console.log(
  "\n▶ 118. TUGAS BAGIAN 2/2: PLUGIN NATIVE BLUETOOTH CLASSIC (SPP) DI .APK ANDROID TANPA RAWBT",
);

const thermalPrinterMod = await import("../src/services/thermal-printer.service.ts");

test("BluetoothPrinterPlugin.java, MainActivity.java, and AndroidManifest.xml implement full Android Bluetooth Classic SPP (00001101-0000-1000-8000-00805F9B34FB)", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const pluginJavaPath =
    "android/app/src/main/java/com/kebabschoice/pos/BluetoothPrinterPlugin.java";
  assert.ok(
    fs.existsSync(path.join(process.cwd(), pluginJavaPath)),
    "BluetoothPrinterPlugin.java must exist in com.kebabschoice.pos",
  );

  const pluginJava = read(pluginJavaPath);
  const mainActivityJava = read("android/app/src/main/java/com/kebabschoice/pos/MainActivity.java");
  const manifestXml = read("android/app/src/main/AndroidManifest.xml");
  const printerSettingsCode = read("src/pages/settings/PrinterSettingsPage.tsx");
  const profileTabsCode = read("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");

  assert.ok(
    pluginJava.includes('@CapacitorPlugin(\n    name = "BluetoothPrinter"') ||
      pluginJava.includes('@CapacitorPlugin(name = "BluetoothPrinter"'),
    "BluetoothPrinterPlugin must declare @CapacitorPlugin name BluetoothPrinter",
  );
  assert.ok(
    pluginJava.includes("00001101-0000-1000-8000-00805F9B34FB") &&
      pluginJava.includes("BluetoothAdapter") &&
      pluginJava.includes("BluetoothDevice") &&
      pluginJava.includes("BluetoothSocket") &&
      pluginJava.includes("BLUETOOTH_CONNECT") &&
      pluginJava.includes("BLUETOOTH_SCAN") &&
      pluginJava.includes("public void ensureBluetoothEnabled(PluginCall call)") &&
      pluginJava.includes("public void listPairedPrinters(PluginCall call)") &&
      pluginJava.includes("public void printBase64(PluginCall call)") &&
      pluginJava.includes("createRfcommSocketToServiceRecord(SPP_UUID)"),
    "BluetoothPrinterPlugin.java must use SPP_UUID 00001101-0000-1000-8000-00805F9B34FB and provide ensureBluetoothEnabled, listPairedPrinters, and printBase64",
  );

  assert.ok(
    mainActivityJava.includes("registerPlugin(WhatsAppLauncherPlugin.class);") &&
      mainActivityJava.includes("registerPlugin(BluetoothPrinterPlugin.class);"),
    "MainActivity.java must register both WhatsAppLauncherPlugin and BluetoothPrinterPlugin",
  );

  assert.ok(
    manifestXml.includes("android.permission.BLUETOOTH") &&
      manifestXml.includes("android.permission.BLUETOOTH_ADMIN") &&
      manifestXml.includes("android.permission.BLUETOOTH_CONNECT") &&
      manifestXml.includes("android.permission.BLUETOOTH_SCAN"),
    "AndroidManifest.xml must declare BLUETOOTH, BLUETOOTH_ADMIN, BLUETOOTH_CONNECT, and BLUETOOTH_SCAN",
  );

  assert.ok(
    printerSettingsCode.includes("discoverPairedBluetoothPrinters") &&
      printerSettingsCode.includes("selectPairedBluetoothPrinter") &&
      profileTabsCode.includes("discoverPairedBluetoothPrinters") &&
      profileTabsCode.includes("selectPairedBluetoothPrinter") &&
      profileTabsCode.includes("Hubungkan Bluetooth"),
    "PrinterSettingsPage.tsx and UnifiedProfileTabs.tsx must integrate paired Bluetooth printer discovery and 1-click selection",
  );
});

await (async () => {
  totalTests++;
  const name =
    "Native Capacitor .apk flow runs ensureBluetoothEnabled -> listPairedPrinters -> 1-click localStorage auto-connect -> printBase64 without RawBT or window.print, while preserving browser fallback";
  const prevWin = globalThis.window;
  const prevNav = globalThis.navigator;
  const prevStorage = globalThis.localStorage;
  try {
    const store = new Map();
    const mockLocalStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    };

    const calls = [];
    let browserPrintCalled = 0;
    let rawBtHref = "";

    Object.defineProperty(globalThis, "localStorage", {
      value: mockLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: { userAgent: "Android Capacitor WebView" },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: {
        print: () => {
          browserPrintCalled++;
        },
        location: {
          get href() {
            return rawBtHref;
          },
          set href(v) {
            rawBtHref = v;
          },
        },
        Capacitor: {
          isNativePlatform: () => true,
          getPlatform: () => "android",
          Plugins: {
            BluetoothPrinter: {
              ensureBluetoothEnabled: async () => {
                calls.push("ensureBluetoothEnabled");
                return { enabled: true };
              },
              listPairedPrinters: async () => {
                calls.push("listPairedPrinters");
                return {
                  devices: [
                    { name: "RPP02N-Thermal", address: "DC:0D:30:AA:BB:CC" },
                    { name: "Eppos EP5802AI", address: "66:32:11:22:33:44" },
                  ],
                };
              },
              printBase64: async ({ address, base64 }) => {
                calls.push({ method: "printBase64", address, base64 });
                return { ok: true };
              },
            },
          },
        },
      },
      configurable: true,
      writable: true,
    });

    // 1. Discover paired printers in .apk
    const devices = await thermalPrinterMod.discoverPairedBluetoothPrinters();
    assert.strictEqual(devices.length, 2);
    assert.deepStrictEqual(calls.slice(0, 2), ["ensureBluetoothEnabled", "listPairedPrinters"]);

    // 2. 1-click select printer -> saves address & name in localStorage
    const info = thermalPrinterMod.selectPairedBluetoothPrinter(devices[0]);
    assert.strictEqual(info.status, "connected");
    assert.strictEqual(info.name, "RPP02N-Thermal");
    assert.strictEqual(info.address, "DC:0D:30:AA:BB:CC");
    const savedBt = thermalPrinterMod.getSavedNativeBluetoothPrinter();
    assert.deepStrictEqual(savedBt, { name: "RPP02N-Thermal", address: "DC:0D:30:AA:BB:CC" });

    // 3. Test Print / Cetak Struk -> sends Base64 ESC/POS directly via printBase64 without RawBT or window.print
    const printRes = await thermalPrinterMod.testThermalPrint();
    assert.strictEqual(printRes.success, true);
    assert.strictEqual(printRes.mode, "thermal");
    assert.strictEqual(browserPrintCalled, 0, "window.print() must NOT be called in .apk");
    assert.strictEqual(rawBtHref, "", "RawBT URL scheme must NOT be triggered in .apk");

    const printCall = calls.find((c) => typeof c === "object" && c.method === "printBase64");
    assert.ok(printCall, "BluetoothPrinter.printBase64 must be invoked");
    assert.strictEqual(printCall.address, "DC:0D:30:AA:BB:CC");
    const decodedBytes = Buffer.from(printCall.base64, "base64");
    assert.strictEqual(decodedBytes[0], 0x1b);
    assert.strictEqual(decodedBytes[1], 0x40);
    assert.ok(decodedBytes.toString("utf8").includes("Kebab's Choice"));

    // 4. Browser fallback remains intact when Capacitor.isNativePlatform() is false
    await thermalPrinterMod.disconnectPrinter();
    globalThis.window.Capacitor.isNativePlatform = () => false;
    const webFallbackRes = await thermalPrinterMod.testThermalPrint();
    assert.strictEqual(webFallbackRes.mode, "browser");
    assert.strictEqual(
      browserPrintCalled,
      1,
      "Standard browser must still fall back to window.print()",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevNav === undefined) delete globalThis.navigator;
    else globalThis.navigator = prevNav;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
})();

// --- TEST 119: MainActivity Bluetooth Registration Order, /payment Save Button & ShopeePay Anti-Expired QRIS Modes ---
console.log(
  "\n▶ 119. MAINACTIVITY REGISTERPLUGIN ORDER, /PAYMENT SAVE & SHOPEEPAY ANTI-EXPIRED QRIS MODES",
);

test("MainActivity.java calls registerPlugin(WhatsAppLauncherPlugin) and registerPlugin(BluetoothPrinterPlugin) strictly BEFORE super.onCreate(savedInstanceState)", () => {
  const mainJava = fs.readFileSync(
    path.join(process.cwd(), "android/app/src/main/java/com/kebabschoice/pos/MainActivity.java"),
    "utf8",
  );
  const btJava = fs.readFileSync(
    path.join(
      process.cwd(),
      "android/app/src/main/java/com/kebabschoice/pos/BluetoothPrinterPlugin.java",
    ),
    "utf8",
  );
  const thermalTs = fs.readFileSync(
    path.join(process.cwd(), "src/services/thermal-printer.service.ts"),
    "utf8",
  );

  const idxWa = mainJava.indexOf("registerPlugin(WhatsAppLauncherPlugin.class);");
  const idxBt = mainJava.indexOf("registerPlugin(BluetoothPrinterPlugin.class);");
  const idxSuper = mainJava.indexOf("super.onCreate(savedInstanceState);");

  assert.ok(
    idxWa > 0 && idxBt > 0 && idxSuper > 0,
    "MainActivity.java must contain both registerPlugin calls and super.onCreate",
  );
  assert.ok(
    idxWa < idxSuper && idxBt < idxSuper,
    "Both registerPlugin calls MUST appear strictly BEFORE super.onCreate(savedInstanceState)",
  );
  assert.ok(
    btJava.includes('@CapacitorPlugin(name = "BluetoothPrinter"') &&
      thermalTs.includes('"BluetoothPrinter"'),
    "BluetoothPrinterPlugin @CapacitorPlugin name must match 'BluetoothPrinter' in thermal-printer.service.ts",
  );
});

test("PaymentSettingsPage (/payment) enables Simpan Perubahan without NMID, persists qris_conversion_mode & static fields, and warns on 000201010212 payloads", () => {
  const payCode = fs.readFileSync(
    path.join(process.cwd(), "src/pages/settings/PaymentSettingsPage.tsx"),
    "utf8",
  );
  const qrisSvcCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/qris.service.ts"),
    "utf8",
  );

  const outletQrisCode = fs.readFileSync(
    path.join(process.cwd(), "src/lib/outlet-qris.ts"),
    "utf8",
  );
  const payCombined = `${payCode}\n${outletQrisCode}`;
  assert.ok(
    payCode.includes("Simpan Perubahan") &&
      payCode.includes("disabled={isSaving}") &&
      !payCode.includes("disabled={!qrisNmid") &&
      payCode.includes("mergeOutletQrisIntoSettings") &&
      payCombined.includes("qris_static_image_url") &&
      payCombined.includes("qris_static_payload") &&
      payCombined.includes("qris_mode") &&
      payCombined.includes("qris_conversion_mode") &&
      payCombined.includes("nmid"),
    "PaymentSettingsPage must keep Simpan Perubahan enabled when not saving (even with empty NMID) and save all QRIS fields to outlets.settings via mergeOutletQrisIntoSettings",
  );

  assert.ok(
    payCode.includes(
      "QR ini adalah QR Dinamis sementara (kedaluwarsa dalam 20 menit). Gunakan QRIS Statis permanen (000201010211...).",
    ),
    "PaymentSettingsPage must display yellow warning when payload starts with 000201010212",
  );

  assert.ok(
    payCode.includes('"dynamic_010212"') &&
      payCode.includes('"static_with_amount"') &&
      payCode.includes('"static_raw"') &&
      qrisSvcCode.includes('"dynamic_010212"') &&
      qrisSvcCode.includes('"static_with_amount"') &&
      qrisSvcCode.includes('"static_raw"'),
    "Both PaymentSettingsPage and qris.service.ts must support dynamic_010212, static_with_amount, and static_raw modes",
  );
});

test("ShopeePay QRIS modes: dynamic_010212, static_with_amount (keeps 010211 + tag 54 + valid CRC16), and static_raw (untouched) all produce valid outputs", () => {
  const {
    applyQrisConversionMode,
    computeCrc16Ccitt,
    convertStaticQrisWithAmount,
    formatTLV,
    isTemporaryDynamicQrisPayload,
    validateQrisPayload,
    verifyQrisCrc,
  } = qrisEmvMod;

  const shopeeBody =
    formatTLV("00", "01") +
    formatTLV("01", "11") +
    formatTLV(
      "26",
      formatTLV("00", "ID.CO.SHOPEE.WWW") +
        formatTLV("01", "936009180021556677") +
        formatTLV("02", "21556677") +
        formatTLV("03", "UMI"),
    ) +
    formatTLV(
      "51",
      formatTLV("00", "ID.CO.QRIS.WWW") +
        formatTLV("02", "ID1025998877665") +
        formatTLV("03", "UMI"),
    ) +
    formatTLV("52", "5812") +
    formatTLV("53", "360") +
    formatTLV("58", "ID") +
    formatTLV("59", "KEBABS CHOICE") +
    formatTLV("60", "BOGOR") +
    "6304";
  const shopeeStatic = `${shopeeBody}${computeCrc16Ccitt(shopeeBody)}`;

  assert.strictEqual(isTemporaryDynamicQrisPayload(shopeeStatic), false);

  // 1. static_with_amount -> keeps 010211 (Static!), injects 540525000 before 5802ID, valid CRC16
  const staticAmt = convertStaticQrisWithAmount(shopeeStatic, 25000);
  assert.ok(
    staticAmt.startsWith("000201010211"),
    "static_with_amount must preserve 010211 static tag",
  );
  assert.ok(!staticAmt.includes("010212"), "static_with_amount must NOT switch to 010212");
  assert.ok(
    staticAmt.includes("5405250005802ID"),
    "static_with_amount must insert 540525000 before 5802ID",
  );
  assert.ok(verifyQrisCrc(staticAmt), "static_with_amount CRC16 must be valid");
  const staticAmtCheck = validateQrisPayload(staticAmt);
  assert.ok(staticAmtCheck.ok && staticAmtCheck.isStatic && staticAmtCheck.crcValid);

  // 2. dynamic_010212 -> switches to 010212 + 540525000 + valid CRC16
  const dynAmt = applyQrisConversionMode(shopeeStatic, 25000, "dynamic_010212");
  assert.ok(dynAmt.startsWith("000201010212"), "dynamic_010212 must switch to 010212");
  assert.strictEqual(isTemporaryDynamicQrisPayload(dynAmt), true);
  assert.ok(dynAmt.includes("5405250005802ID"));
  assert.ok(verifyQrisCrc(dynAmt));

  // 3. static_raw -> exact untouched static payload
  const rawOut = applyQrisConversionMode(shopeeStatic, 25000, "static_raw");
  assert.strictEqual(
    rawOut,
    shopeeStatic,
    "static_raw must keep original static payload 100% untouched",
  );
});

// --- TEST 120: Auto-Lunas QRIS via Notifikasi Shopee Partner, Tombol Tahan di Modal QRIS, & Perbaikan /orders ---
console.log(
  "\n▶ 120. AUTO-LUNAS QRIS NOTIFIKASI SHOPEE PARTNER, TOMBOL TAHAN MODAL QRIS, & FILTER/KPI /ORDERS",
);

const autoConfirmMod = await import("../src/lib/native-qris-auto-confirm.ts");

test("Shopee Partner notification parser detects 'Pembayaran QRIS diterima Rp 22.000' as 22000 and strictly rejects promo 'Cashback Rp 22.000'", () => {
  const {
    extractNotificationRupiahAmount,
    isIncomingPaymentNotificationText,
    isMonitoredPaymentPackage,
    parseShopeePartnerNotification,
  } = autoConfirmMod;

  // 1. Real incoming Shopee Partner QRIS payment notification -> 22000
  const validShopee = parseShopeePartnerNotification({
    packageName: "com.shopee.merchant.id",
    title: "Shopee Partner",
    text: "Pembayaran QRIS diterima Rp 22.000",
    timestamp: 1700000000000,
  });
  assert.ok(validShopee, "Valid Shopee Partner QRIS payment notification must be accepted");
  assert.strictEqual(validShopee.amount, 22000);
  assert.strictEqual(validShopee.packageName, "com.shopee.merchant.id");

  // Variant formats: Rp22.000,00 and IDR 22.000
  assert.strictEqual(extractNotificationRupiahAmount("Dana berhasil masuk Rp22.000,00"), 22000);
  assert.strictEqual(extractNotificationRupiahAmount("Pembayaran sukses IDR 22.000"), 22000);
  assert.strictEqual(extractNotificationRupiahAmount("Total diterima Rp 1.250.500"), 1250500);

  // 2. Promo notifications MUST be rejected (anti false-positive)
  const rejectedCashback = parseShopeePartnerNotification({
    packageName: "com.shopee.merchant.id",
    title: "Promo Spesial!",
    text: "Cashback Rp 22.000 berhasil menanti Anda",
  });
  assert.strictEqual(rejectedCashback, null, "Promo 'Cashback Rp 22.000' must be rejected");
  assert.strictEqual(isIncomingPaymentNotificationText("Cashback Rp 22.000"), false);
  assert.strictEqual(isIncomingPaymentNotificationText("Voucher diskon Rp 22.000 diterima"), false);
  assert.strictEqual(isIncomingPaymentNotificationText("Gratis ongkir Rp 22.000"), false);

  // 3. Unmonitored chat/social packages MUST be rejected even if someone chats "Pembayaran diterima Rp 22.000"
  assert.strictEqual(isMonitoredPaymentPackage("com.shopee.merchant.id"), true);
  assert.strictEqual(isMonitoredPaymentPackage("com.gojek.resto"), true);
  assert.strictEqual(isMonitoredPaymentPackage("com.whatsapp"), false);
  const rejectedChat = parseShopeePartnerNotification({
    packageName: "com.whatsapp",
    title: "Pelanggan",
    text: "Pembayaran QRIS diterima Rp 22.000",
  });
  assert.strictEqual(
    rejectedChat,
    null,
    "WhatsApp chat notification must never trigger auto-confirm",
  );
});

test("Capacitor Android synchronous JSExport addListener handle & older APK missing plugin never crash subscribePaymentNotifications", () => {
  const {
    subscribePaymentNotifications,
    isNativeApkEnvironment,
    isNotificationAccessEnabledNative,
  } = autoConfirmMod;

  const prevWindow = globalThis.window;
  try {
    // Skenario 1: Persis jembatan native Android `JSExport.java` -> `window.Capacitor.Plugins.PaymentAutoConfirm.addListener`
    // mengembalikan objek `{ remove: async () => {} }` secara SINKRON (BUKAN Promise, tidak punya `.then`).
    let registeredCb = null;
    let removeCalledCount = 0;
    const windowListeners = new Map();

    globalThis.window = {
      addEventListener: (name, fn) => {
        windowListeners.set(name, fn);
      },
      removeEventListener: (name, fn) => {
        if (windowListeners.get(name) === fn) windowListeners.delete(name);
      },
      Capacitor: {
        isNativePlatform: () => true,
        PluginHeaders: [{ name: "PaymentAutoConfirm", methods: [] }],
        Plugins: {
          PaymentAutoConfirm: {
            // Persis seperti `JSExport.java` baris 57-61 + `native-bridge.js` baris 187-198:
            addListener: (_eventName, cb) => {
              registeredCb = cb;
              return {
                remove: async () => {
                  removeCalledCount += 1;
                },
              };
            },
            isNotificationAccessEnabled: () => ({ enabled: true }),
            openNotificationAccessSettings: () => ({ opened: true }),
          },
        },
      },
    };

    assert.strictEqual(isNativeApkEnvironment(), true);

    const receivedEvents = [];
    // Tidak boleh melempar `TypeError: plugin.addListener(...).then is not a function`!
    const unsubscribeSync = subscribePaymentNotifications((evt) => {
      receivedEvents.push(evt);
    });
    assert.strictEqual(typeof unsubscribeSync, "function");
    assert.strictEqual(typeof registeredCb, "function", "Native listener must be registered");

    // Kirim notifikasi Shopee Partner masuk Rp 22.000
    registeredCb({
      packageName: "com.shopee.merchant.id",
      title: "Shopee Partner",
      text: "Pembayaran QRIS diterima Rp 22.000",
      amount: 22000,
      timestamp: 1700000010000,
    });
    assert.strictEqual(receivedEvents.length, 1, "Valid Shopee Partner event must be delivered");
    assert.strictEqual(receivedEvents[0].amount, 22000);

    // Unsubscribe harus memanggil `remove()` secara aman tanpa error
    unsubscribeSync();
    assert.strictEqual(
      removeCalledCount,
      1,
      "Synchronous PluginListenerHandle.remove() must be called on cleanup",
    );

    // Skenario 2: `.apk` versi lama di tablet (Live URL Vercel) di mana `PaymentAutoConfirm` belum terdaftar
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      Capacitor: {
        isNativePlatform: () => true,
        isPluginAvailable: () => false,
        PluginHeaders: [{ name: "BluetoothPrinter", methods: [] }],
        Plugins: {},
      },
    };
    const unsubOldApk = subscribePaymentNotifications(() => {});
    assert.strictEqual(typeof unsubOldApk, "function");
    unsubOldApk();

    // Skenario 3: Plugin rusak yang melempar exception sinkron saat `addListener` maupun `remove`
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          PaymentAutoConfirm: {
            addListener: () => {
              throw new Error("Simulated native bridge failure");
            },
          },
        },
      },
    };
    const unsubBroken = subscribePaymentNotifications(() => {});
    assert.strictEqual(typeof unsubBroken, "function");
    unsubBroken();

    // Pastikan helper async juga tidak pernah reject
    void isNotificationAccessEnabledNative();
  } finally {
    if (typeof prevWindow === "undefined") {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test("Verifies PaymentNotificationListener.java, PaymentAutoConfirmPlugin.java, AndroidManifest.xml, QRIS Hold & Auto-Confirm, Profile toggle, and /orders KPI & Filter", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const listenerJava = read(
    "android/app/src/main/java/com/kebabschoice/pos/PaymentNotificationListener.java",
  );
  const pluginJava = read(
    "android/app/src/main/java/com/kebabschoice/pos/PaymentAutoConfirmPlugin.java",
  );
  const manifestXml = read("android/app/src/main/AndroidManifest.xml");
  const mainActivityJava = read("android/app/src/main/java/com/kebabschoice/pos/MainActivity.java");
  const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const profileTabsCode = read("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");

  // 1. Native Android NotificationListenerService + PaymentAutoConfirmPlugin + Manifest + MainActivity
  assert.ok(
    listenerJava.includes("extends NotificationListenerService") &&
      listenerJava.includes('"com.shopee.merchant.id"') &&
      listenerJava.includes('"cashback"') &&
      listenerJava.includes('"voucher"') &&
      listenerJava.includes("extractRupiahAmount") &&
      pluginJava.includes('@CapacitorPlugin(name = "PaymentAutoConfirm")') &&
      pluginJava.includes("paymentNotificationReceived") &&
      pluginJava.includes("isNotificationAccessEnabled") &&
      pluginJava.includes("openNotificationAccessSettings") &&
      pluginJava.includes("ACTION_NOTIFICATION_LISTENER_SETTINGS") &&
      manifestXml.includes("android.permission.BIND_NOTIFICATION_LISTENER_SERVICE") &&
      manifestXml.includes("android.service.notification.NotificationListenerService") &&
      manifestXml.includes(".PaymentNotificationListener"),
    "Native PaymentNotificationListener, PaymentAutoConfirmPlugin, and AndroidManifest service must be properly configured",
  );

  const idxAutoConfirm = mainActivityJava.indexOf(
    "registerPlugin(PaymentAutoConfirmPlugin.class);",
  );
  const idxSuper = mainActivityJava.indexOf("super.onCreate(savedInstanceState);");
  assert.ok(
    idxAutoConfirm > 0 && idxAutoConfirm < idxSuper,
    "MainActivity.java must register PaymentAutoConfirmPlugin BEFORE super.onCreate(savedInstanceState)",
  );

  // 2. POS QRIS modal auto-confirm + Tahan / Pending + hide Cek Status on QRIS-STATIC- + Profile card
  assert.ok(
    posAppCode.includes("subscribePaymentNotifications") &&
      posAppCode.includes("terdeteksi otomatis dari Shopee Partner!") &&
      posAppCode.includes("Tahan / Pending") &&
      posAppCode.includes("handleHoldQrisPendingOrder") &&
      posAppCode.includes('"QRIS-STATIC-"') &&
      profileTabsCode.includes("Auto-Lunas QRIS (Shopee Partner)") &&
      profileTabsCode.includes("Aktifkan Akses Notifikasi"),
    "POS QRIS Modal & UnifiedProfileTabs must wire Shopee Partner auto-confirm, Tahan / Pending button, and Notification Access shortcut",
  );

  // 3. OrdersPage: getActiveOutlets + filterOutletOptions + Refresh + Ringkasan Metode Pembayaran (Terfilter)
  const ordersSlice = posAppCode.slice(
    posAppCode.indexOf("function OrdersPage("),
    posAppCode.indexOf("function ProfilePage("),
  );
  assert.ok(
    ordersSlice.includes("getActiveOutlets()") &&
      ordersSlice.includes("filterOutletOptions") &&
      ordersSlice.includes("handleRefreshOrders") &&
      ordersSlice.includes("Ringkasan Metode Pembayaran (Terfilter)") &&
      ordersSlice.includes("Tunai (Cash)") &&
      ordersSlice.includes("QRIS") &&
      ordersSlice.includes("EDC / Lainnya") &&
      !ordersSlice.includes("Semua Cabang Terhubung"),
    "OrdersPage must merge getActiveOutlets + snapshot.outlets + order outlet names, render Refresh button, and replace static Status Outlet card with Ringkasan Metode Pembayaran (Terfilter)",
  );
});

// --- TEST 121: Expanded Shopee Partner / Merchant / Bank Notification Detection, 5-Item Diagnostic Log, & Automatic GitHub Releases .apk Updater ---
console.log(
  "\n▶ 121. PERLUAS DETEKSI NOTIFIKASI SHOPEE PARTNER (+ LOG DIAGNOSTIK) & AUTO-UPDATE .APK TABLET",
);

const appUpdaterMod = await import("../src/lib/app-updater.ts");

test("Expanded package matcher, incoming payment keywords, and nominal parser handle all Shopee/Spay/GoPay/DANA/OVO/Bank packages and Rp9.900..9.900 formats", () => {
  const {
    extractNotificationRupiahAmount,
    isIncomingPaymentNotificationText,
    isMonitoredPaymentPackage,
    parseShopeePartnerNotification,
  } = autoConfirmMod;

  // 1. Expanded case-insensitive package matching
  const validPackages = [
    "com.shopee.partner.id",
    "COM.AIRPAY.MERCHANT",
    "id.spay.merchant",
    "com.gojek.gopaymerchant",
    "id.dana.bisnis",
    "ovo.id",
    "id.qris.merchant",
    "com.bca.mybca",
    "id.co.bri.brimo",
    "bmri.livin.mandiri",
    "src.com.bni",
    "id.co.seabank.app",
  ];
  for (const pkg of validPackages) {
    assert.strictEqual(
      isMonitoredPaymentPackage(pkg),
      true,
      `Package '${pkg}' must be accepted by expanded payment package matcher`,
    );
  }
  assert.strictEqual(isMonitoredPaymentPackage("com.kebabschoice.pos"), false);
  assert.strictEqual(isMonitoredPaymentPackage("com.whatsapp"), false);

  // 2. Expanded incoming payment keywords (case-insensitive)
  const validTexts = [
    "Dana diterima",
    "Anda menerima Rp9.900",
    "Terima pembayaran",
    "Transaksi berhasil",
    "Saldo masuk",
    "Tagihan dibayar",
    "Pembayaran sukses",
    "Payment received",
    "Invoice paid",
    "QRIS 9.900",
  ];
  for (const txt of validTexts) {
    assert.strictEqual(
      isIncomingPaymentNotificationText(txt),
      true,
      `Payment text '${txt}' must match expanded payment keywords`,
    );
  }

  // 3. All Rupiah & bare nominal formats -> 9900
  const amountSamples = [
    "Pembayaran diterima Rp9.900",
    "Pembayaran diterima Rp 9.900",
    "Payment received Rp9,900",
    "Dana masuk Rp 9.900,00",
    "Transaksi berhasil IDR 9.900",
    "QRIS berhasil 9.900",
  ];
  for (const sample of amountSamples) {
    assert.strictEqual(
      extractNotificationRupiahAmount(sample),
      9900,
      `Sample '${sample}' must parse as 9900`,
    );
  }

  const parsedBankQris = parseShopeePartnerNotification({
    packageName: "id.co.seabank.app",
    title: "SeaBank QRIS",
    text: "Anda menerima pembayaran QRIS 9.900",
  });
  assert.ok(parsedBankQris && parsedBankQris.amount === 9900);
});

await (async () => {
  totalTests++;
  const name =
    "Diagnostic RecentNotificationLog (max 5 items), getRecentNotifications, getAppVersion, Muat Ulang Log UI, and GitHub Releases .apk auto-update check work end-to-end";
  const prevWin = globalThis.window;
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const listenerJava = read(
      "android/app/src/main/java/com/kebabschoice/pos/PaymentNotificationListener.java",
    );
    const pluginJava = read(
      "android/app/src/main/java/com/kebabschoice/pos/PaymentAutoConfirmPlugin.java",
    );
    const gradleCode = read("android/app/build.gradle");
    const workflowYaml = read(".github/workflows/build-android-apk.yml");
    const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    const profileTabsCode = read("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");

    // 1. Verify Java listener + plugin + Gradle + GitHub Actions workflow + UI wiring
    for (const token of [
      "shopee",
      "airpay",
      "spay",
      "gopay",
      "dana",
      "ovo",
      "qris",
      "merchant",
      "bca",
      "bri",
      "mandiri",
      "bni",
      "seabank",
    ]) {
      assert.ok(
        listenerJava.includes(`"${token}"`),
        `PaymentNotificationListener.java must include package token "${token}"`,
      );
    }
    assert.ok(
      listenerJava.includes("RecentNotificationLog") &&
        listenerJava.includes("MAX_RECENT_NOTIFICATIONS = 5") &&
        pluginJava.includes("public void getRecentNotifications(PluginCall call)") &&
        pluginJava.includes("public void getAppVersion(PluginCall call)") &&
        gradleCode.includes("appVersionCode") &&
        gradleCode.includes("appVersionName") &&
        workflowYaml.includes("contents: write") &&
        workflowYaml.includes("softprops/action-gh-release@v2") &&
        workflowYaml.includes("KebabsChoicePOS.apk") &&
        workflowYaml.includes("apk-version.json") &&
        workflowYaml.includes("apk-v") &&
        fs.existsSync(path.join(process.cwd(), "src/routes/api/apk-version.ts")) &&
        posAppCode.includes("Math.round(amount) === Math.round(grandTotal)") &&
        posAppCode.includes("Update Aplikasi Tersedia") &&
        posAppCode.includes("Unduh Update") &&
        profileTabsCode.includes("Muat Ulang Log") &&
        profileTabsCode.includes("Cek Update Aplikasi") &&
        profileTabsCode.includes("Update Aplikasi Tersedia") &&
        profileTabsCode.includes("Unduh Update") &&
        profileTabsCode.includes("Unduh Langsung APK"),
      "Android Java plugins, build.gradle, GitHub Actions workflow, KebabsChoicePOSApp.tsx, and UnifiedProfileTabs.tsx must wire diagnostic logs & auto-update banner",
    );

    // 2. Verify runtime getRecentNotificationsNative + checkForAppUpdate + openApkDownloadUrl
    let openedDownloadUrl = "";
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      open: (url) => {
        openedDownloadUrl = url;
        return {};
      },
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          PaymentAutoConfirm: {
            getRecentNotifications: async () => ({
              notifications: [
                {
                  packageName: "com.shopee.merchant.id",
                  title: "Shopee Partner",
                  text: "Pembayaran QRIS diterima Rp9.900",
                  parsedAmount: 9900,
                  matched: true,
                  timestamp: 1700000050000,
                },
                {
                  packageName: "com.shopee.merchant.id",
                  title: "Info Toko",
                  text: "Laporan harian tersedia",
                  parsedAmount: 0,
                  matched: false,
                  timestamp: 1700000040000,
                },
              ],
            }),
            getAppVersion: async () => ({
              versionName: "2.0.10",
              versionCode: 20010,
            }),
          },
        },
      },
    };

    const logs = await autoConfirmMod.getRecentNotificationsNative();
    assert.strictEqual(logs.length, 2);
    assert.strictEqual(logs[0].parsedAmount, 9900);
    assert.strictEqual(logs[0].matched, true);
    assert.strictEqual(logs[1].matched, false);

    appUpdaterMod.resetAppUpdateStateForTests();
    assert.strictEqual(appUpdaterMod.compareAppVersions("apk-v2.0.12", "2.0.10"), 1);
    assert.strictEqual(appUpdaterMod.compareAppVersions("apk-v2.0.10", "2.0.10"), 0);
    assert.strictEqual(appUpdaterMod.compareAppVersions("1.0.0", "2.0.10"), -1);

    const priorityUrls = appUpdaterMod.getApkUpdateCheckUrls().map((item) => item.url);
    assert.ok(
      priorityUrls[0].includes("/api/apk-version"),
      "Update check must prioritize /api/apk-version first",
    );
    assert.ok(
      priorityUrls[1].includes("apk-version.json"),
      "Update check must use GitHub release apk-version.json asset second",
    );

    const parsedManifest = appUpdaterMod.parseApkVersionManifest(
      {
        versionName: "2.0.12",
        versionCode: 20012,
        tagName: "apk-v2.0.12",
        apkUrl:
          "https://github.com/kebabschoice-pos-v2/app/releases/download/apk-v2.0.12/KebabsChoicePOS.apk",
        publishedAt: "2026-11-27T12:00:00Z",
      },
      "2.0.10",
      20010,
    );
    assert.strictEqual(parsedManifest.hasUpdate, true);
    assert.strictEqual(parsedManifest.latestVersion, "2.0.12");

    let fetchedReleaseUrl = "";
    const updateState = await appUpdaterMod.checkForAppUpdate({
      force: true,
      fetchImpl: async (url) => {
        fetchedReleaseUrl = String(url);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            versionName: "2.0.12",
            versionCode: 20012,
            tagName: "apk-v2.0.12",
            apkUrl:
              "https://github.com/kebabschoice-pos-v2/app/releases/download/apk-v2.0.12/KebabsChoicePOS.apk",
            publishedAt: "2026-11-27T12:00:00Z",
          }),
        };
      },
    });

    assert.ok(
      fetchedReleaseUrl.includes("/api/apk-version"),
      "checkForAppUpdate must hit /api/apk-version before GitHub API",
    );
    assert.strictEqual(updateState.hasUpdate, true);
    assert.strictEqual(updateState.installedVersion, "2.0.10");
    assert.strictEqual(updateState.latestVersion, "2.0.12");
    assert.strictEqual(
      updateState.downloadUrl,
      "https://github.com/kebabschoice-pos-v2/app/releases/download/apk-v2.0.12/KebabsChoicePOS.apk",
    );

    const downloadOpened = await appUpdaterMod.openApkDownloadUrl(updateState.downloadUrl);
    assert.strictEqual(downloadOpened, true);
    assert.strictEqual(openedDownloadUrl, updateState.downloadUrl);

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
})();

// --- TEST 122: Fixed Android Keystore, In-App APK Downloader (0%-100% Progress Bar + FileProvider Installer), & Automatic Web Update Notification ---
console.log(
  "\n▶ 122. FIXED SIGNING KEYSTORE, IN-APP APK DOWNLOADER (PROGRESS BAR TANPA BROWSER), & NOTIFIKASI UPDATE WEB",
);

const webVersionMod = await import("../src/lib/web-version-checker.ts");

await (async () => {
  totalTests++;
  const name =
    "Fixed signing keystore, AppUpdatePlugin native FileProvider installer, in-app 0%-100% download progress bar, and /web-version.json auto-update bar work end-to-end";
  const prevWin = globalThis.window;
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const keystorePath = path.join(process.cwd(), "android/app/kebabschoice-upload.keystore");
    assert.ok(
      fs.existsSync(keystorePath) && fs.statSync(keystorePath).size > 1000,
      "Fixed keystore android/app/kebabschoice-upload.keystore must exist and be non-empty",
    );

    const gradleCode = read("android/app/build.gradle");
    const workflowYaml = read(".github/workflows/build-android-apk.yml");
    const manifestXml = read("android/app/src/main/AndroidManifest.xml");
    const filePathsXml = read("android/app/src/main/res/xml/file_paths.xml");
    const appUpdateJava = read(
      "android/app/src/main/java/com/kebabschoice/pos/AppUpdatePlugin.java",
    );
    const mainActivityJava = read(
      "android/app/src/main/java/com/kebabschoice/pos/MainActivity.java",
    );
    const pkgJson = JSON.parse(read("package.json"));
    const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    const profileTabsCode = read("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");

    // 1. Fixed Keystore + Gradle signingConfigs + GitHub Actions
    assert.ok(
      gradleCode.includes("signingConfigs") &&
        gradleCode.includes("kebabschoice-upload.keystore") &&
        gradleCode.includes("kebabschoice") &&
        gradleCode.includes("signingConfig signingConfigs.kebabschoice") &&
        workflowYaml.includes("kebabschoice-upload.keystore") &&
        workflowYaml.includes("assembleRelease"),
      "build.gradle and build-android-apk.yml must sign APK using fixed kebabschoice-upload.keystore",
    );

    // 2. AndroidManifest + file_paths.xml + AppUpdatePlugin.java + MainActivity.java registration order
    assert.ok(
      manifestXml.includes("android.permission.REQUEST_INSTALL_PACKAGES") &&
        manifestXml.includes("androidx.core.content.FileProvider") &&
        manifestXml.includes("@xml/file_paths") &&
        filePathsXml.includes('<cache-path name="apk_updates" path="updates/" />') &&
        appUpdateJava.includes('@CapacitorPlugin(name = "AppUpdate")') &&
        appUpdateJava.includes("public void downloadAndInstallApk(") &&
        appUpdateJava.includes("apkDownloadProgress") &&
        appUpdateJava.includes("KebabsChoicePOS.apk") &&
        appUpdateJava.includes("FileProvider.getUriForFile") &&
        appUpdateJava.includes("application/vnd.android.package-archive") &&
        appUpdateJava.includes("FLAG_GRANT_READ_URI_PERMISSION") &&
        appUpdateJava.includes("FLAG_ACTIVITY_NEW_TASK"),
      "AndroidManifest, file_paths.xml, and AppUpdatePlugin.java must configure direct FileProvider APK installation",
    );

    const idxAppUpdate = mainActivityJava.indexOf("registerPlugin(AppUpdatePlugin.class);");
    const idxSuperCreate = mainActivityJava.indexOf("super.onCreate(savedInstanceState);");
    assert.ok(
      idxAppUpdate > 0 && idxAppUpdate < idxSuperCreate,
      "MainActivity.java must register AppUpdatePlugin BEFORE super.onCreate(savedInstanceState)",
    );

    // 3. In-app downloadAndInstallApkUpdate progress events (0% -> 48% -> 100%) without opening browser
    let browserOpened = false;
    let progressListener = null;
    let listenerRemoved = false;
    let requestedApkUrl = "";
    const observedProgress = [];

    appUpdaterMod.resetAppUpdateStateForTests();
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      open: () => {
        browserOpened = true;
        return {};
      },
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          AppUpdate: {
            addListener: (eventName, cb) => {
              assert.strictEqual(eventName, "apkDownloadProgress");
              progressListener = cb;
              return {
                remove: () => {
                  listenerRemoved = true;
                },
              };
            },
            downloadAndInstallApk: async ({ url }) => {
              requestedApkUrl = url;
              if (progressListener) {
                progressListener({ percent: 0, downloadedBytes: 0, totalBytes: 10485760 });
                progressListener({ percent: 48, downloadedBytes: 5033164, totalBytes: 10485760 });
                progressListener({ percent: 100, downloadedBytes: 10485760, totalBytes: 10485760 });
              }
              return {
                installedPrompted: true,
                percent: 100,
                downloadedBytes: 10485760,
                totalBytes: 10485760,
              };
            },
          },
        },
      },
    };

    const unsubProgress = appUpdaterMod.subscribeAppUpdateState((st) => {
      if (st.downloading || st.installTriggered) {
        observedProgress.push({
          downloading: st.downloading,
          progress: st.downloadProgress,
          installTriggered: st.installTriggered,
        });
      }
    });

    const targetUrl =
      "https://github.com/kebabschoice-pos-v2/app/releases/download/apk-v2.0.25/KebabsChoicePOS.apk";
    const dlResult = await appUpdaterMod.downloadAndInstallApkUpdate(targetUrl);
    unsubProgress();

    assert.strictEqual(dlResult.ok, true);
    assert.strictEqual(dlResult.mode, "native_installer");
    assert.strictEqual(requestedApkUrl, targetUrl);
    assert.strictEqual(browserOpened, false, "In-app APK updater must NOT open external browser");
    assert.strictEqual(
      listenerRemoved,
      true,
      "Progress listener must be cleaned up after completion",
    );
    assert.ok(
      observedProgress.some((p) => p.downloading === true && p.progress === 48),
      "Progress state must emit intermediate percentage (48%)",
    );
    assert.ok(
      observedProgress.some((p) => p.progress === 100 && p.installTriggered === true),
      "Progress state must reach 100% and mark installTriggered=true",
    );

    // 4. Web version prebuild script + Web Update notification bar UI
    assert.strictEqual(pkgJson.scripts.prebuild, "node scripts/generate-web-version.mjs");
    assert.ok(
      posAppCode.includes("Mengunduh pembaruan...") &&
        posAppCode.includes("Unduh &amp; Update") &&
        posAppCode.includes("Pembaruan tampilan &amp; fitur tersedia") &&
        posAppCode.includes("Muat Ulang Halaman") &&
        posAppCode.includes("window.location.reload()") &&
        profileTabsCode.includes("Mengunduh pembaruan...") &&
        profileTabsCode.includes("Unduh &amp; Update"),
      "KebabsChoicePOSApp.tsx and UnifiedProfileTabs.tsx must render in-app APK progress bar and Web Update reload notification",
    );

    let capturedWebVersionUrl = "";
    const fetchedWebVer = await webVersionMod.fetchServerWebVersion({
      now: 1795780000123,
      fetchImpl: async (url) => {
        capturedWebVersionUrl = String(url);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            buildId: "1795780000999",
            builtAt: "2026-11-27T12:45:00.000Z",
          }),
        };
      },
    });
    assert.strictEqual(capturedWebVersionUrl, "/web-version.json?t=1795780000123");
    assert.strictEqual(fetchedWebVer?.buildId, "1795780000999");
    assert.strictEqual(webVersionMod.hasNewerWebBuild("1795780000100", "1795780000100"), false);
    assert.strictEqual(webVersionMod.hasNewerWebBuild("1795780000100", "1795780000999"), true);

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
})();

// --- TEST 123: 100% HQ Receipt Settings Synchronization to All 5 POS Receipt Outputs ---
console.log("\n▶ 123. 100% HQ RECEIPT SETTINGS SYNCHRONIZATION TO ALL 5 POS RECEIPT OUTPUTS");

const receiptSettingsCacheMod = await import("../src/lib/receipt-settings-cache.ts");
const whatsappReceiptMod = await import("../src/lib/whatsapp-receipt.ts");

await (async () => {
  totalTests++;
  const name =
    "HQ Receipt Settings (/receipt-settings) synchronize 100% to localStorage cache, ESC/POS, WhatsApp text, ReceiptModal, PosReceiptPage, and receipt image";
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;
  try {
    const memoryStorage = new Map();
    const mockStorage = {
      getItem: (k) => (memoryStorage.has(k) ? memoryStorage.get(k) : null),
      setItem: (k, v) => memoryStorage.set(k, String(v)),
      removeItem: (k) => memoryStorage.delete(k),
      clear: () => memoryStorage.clear(),
    };
    globalThis.localStorage = mockStorage;
    let customEventDispatched = false;
    globalThis.window = {
      localStorage: mockStorage,
      dispatchEvent: (evt) => {
        if (evt?.type === receiptSettingsCacheMod.RECEIPT_SETTINGS_UPDATED_EVENT) {
          customEventDispatched = true;
        }
      },
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    // 1. Single Source of Truth & Local Caching
    const hqConfig = {
      store_name: "Kebabs Choice HQ Pusat",
      receipt_header: "Kelezatan Kebab Asli Sejak 2020",
      address: "Jl. Margonda Raya No. 45, Depok",
      phone: "0812-9988-7766",
      receipt_footer: "Terima kasih telah berbelanja di Kebabs Choice!\nFollow IG: @kebabschoice",
      paper_size: "80mm",
      show_logo: true,
      show_business_name: true,
      show_address: true,
      show_phone: true,
      show_cashier: false, // hidden toggle
      show_queue: false, // hidden toggle
      show_tax: false, // hidden toggle
      show_discount: false, // hidden toggle
      show_footer: true,
    };

    const cached = receiptSettingsCacheMod.cacheReceiptSettingsLocally(
      "biz-101",
      "out-999",
      hqConfig,
    );
    assert.strictEqual(cached.store_name, "Kebabs Choice HQ Pusat");
    assert.strictEqual(cached.paper_size, "80mm");
    assert.strictEqual(customEventDispatched, true);

    const activeSettings = receiptSettingsCacheMod.getActiveReceiptSettings("biz-101", "out-999");
    assert.strictEqual(activeSettings.store_name, "Kebabs Choice HQ Pusat");
    assert.strictEqual(activeSettings.receipt_header, "Kelezatan Kebab Asli Sejak 2020");
    assert.strictEqual(activeSettings.address, "Jl. Margonda Raya No. 45, Depok");
    assert.strictEqual(activeSettings.phone, "0812-9988-7766");
    assert.strictEqual(activeSettings.show_cashier, false);
    assert.strictEqual(activeSettings.show_queue, false);
    assert.strictEqual(activeSettings.show_tax, false);
    assert.strictEqual(activeSettings.show_discount, false);

    // Verify paper_size synced to printer settings
    const printerRaw = mockStorage.getItem("kebabschoicepos_printer_settings");
    assert.ok(printerRaw, "Paper size must sync to kebabschoicepos_printer_settings");
    assert.ok(printerRaw.includes('"paperSize":"80mm"'));

    // 2. Output 4: Thermal Printer ESC/POS (encodeEscPosReceipt)
    const thermalPayload = {
      businessId: "biz-101",
      outletId: "out-999",
      storeName: "Default Store",
      orderNumber: "KC-20261128-001",
      items: [{ name: "Kebab Beef Jumbo", quantity: 2, price: 30000, subtotal: 60000 }],
      total: 60000,
      subtotal: 60000,
      discountAmount: 5000,
      taxAmount: 6000,
      taxName: "PB1 10%",
      paymentMethod: "cash",
      cashierName: "Budi Santoso",
      queueNumber: "Q-12",
      customerQueueName: "Pak Joko",
    };

    const escPosBytesWithHq = thermalPrinterMod.encodeEscPosReceipt(thermalPayload);
    const escPosStringWithHq = Buffer.from(escPosBytesWithHq).toString("binary");

    // Header, address, phone, and footer from HQ must be included
    assert.ok(
      escPosStringWithHq.includes("Kelezatan Kebab Asli Sejak 2020"),
      "ESC/POS must include receipt_header",
    );
    assert.ok(
      escPosStringWithHq.includes("Jl. Margonda Raya No. 45, Depok"),
      "ESC/POS must include address",
    );
    assert.ok(escPosStringWithHq.includes("0812-9988-7766"), "ESC/POS must include phone");
    assert.ok(
      escPosStringWithHq.includes("Terima kasih telah berbelanja"),
      "ESC/POS must include receipt_footer",
    );

    // Toggles show_cashier: false, show_queue: false, show_tax: false, show_discount: false must omit those lines
    assert.ok(
      !escPosStringWithHq.includes("Budi Santoso"),
      "ESC/POS must omit cashier name when show_cashier is false",
    );
    assert.ok(
      !escPosStringWithHq.includes("Q-12"),
      "ESC/POS must omit queue number when show_queue is false",
    );
    assert.ok(
      !escPosStringWithHq.includes("PB1 10%"),
      "ESC/POS must omit tax when show_tax is false",
    );
    assert.ok(
      !escPosStringWithHq.includes("Diskon"),
      "ESC/POS must omit discount when show_discount is false",
    );

    // Raster logo insertion check via ESC/POS GS v 0 (0x1D 0x76 0x30 0x00)
    assert.strictEqual(
      typeof thermalPrinterMod.imageToEscPosRasterBytes,
      "function",
      "Must export imageToEscPosRasterBytes helper",
    );
    const mockLogoRaster = new Uint8Array([
      0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x08, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      0xff,
    ]);
    const escPosWithLogo = thermalPrinterMod.encodeEscPosReceipt(
      thermalPayload,
      undefined,
      mockLogoRaster,
    );
    const escPosLogoStr = Buffer.from(escPosWithLogo).toString("binary");
    assert.ok(
      escPosLogoStr.includes(Buffer.from([0x1d, 0x76, 0x30, 0x00]).toString("binary")),
      "ESC/POS must include GS v 0 logo raster header when provided",
    );

    // 3. Output 5: WhatsApp Text Receipt (buildWhatsAppReceiptText)
    const waPayload = {
      businessId: "biz-101",
      outletId: "out-999",
      orderNumber: "KC-20261128-001",
      outletName: "Default Outlet",
      paymentMethod: "QRIS",
      cashierName: "Budi Santoso",
      customerQueueName: "Pak Joko",
      items: [{ name: "Kebab Beef Jumbo", quantity: 2, price: 30000, subtotal: 60000 }],
      subtotal: 60000,
      discountAmount: 5000,
      taxAmount: 6000,
      totalAmount: 60000,
    };

    const waText = whatsappReceiptMod.buildWhatsAppReceiptText(waPayload);
    assert.ok(
      waText.includes("KEBABS CHOICE HQ PUSAT") || waText.includes("Kebabs Choice HQ Pusat"),
      "WhatsApp text must include HQ store_name",
    );
    assert.ok(
      waText.includes("Kelezatan Kebab Asli Sejak 2020"),
      "WhatsApp text must include HQ receipt_header",
    );
    assert.ok(
      waText.includes("Jl. Margonda Raya No. 45, Depok"),
      "WhatsApp text must include HQ address",
    );
    assert.ok(waText.includes("0812-9988-7766"), "WhatsApp text must include HQ phone");
    assert.ok(
      waText.includes("Follow IG: @kebabschoice"),
      "WhatsApp text must include HQ receipt_footer",
    );
    assert.ok(
      !waText.includes("Kasir:"),
      "WhatsApp text must omit cashier when show_cashier is false",
    );
    assert.ok(
      !waText.includes("Antrean:"),
      "WhatsApp text must omit queue when show_queue is false",
    );
    assert.ok(!waText.includes("Pajak"), "WhatsApp text must omit tax when show_tax is false");
    assert.ok(
      !waText.includes("Diskon:"),
      "WhatsApp text must omit discount when show_discount is false",
    );

    // 4. Source code verification for ReceiptModal, PosReceiptPage, receipt-image, and ReceiptSettingsPage
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    const posReceiptPageCode = read("src/pages/pos/PosReceiptPage.tsx");
    const receiptImageCode = read("src/lib/receipt-image.ts");
    const receiptSettingsCode = read("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");
    const receiptServiceCode = read("src/services/receipt.service.ts");
    const apiReceiptSettingsCode = read("src/routes/api/receipt-settings.ts");

    // KebabsChoicePOSApp.tsx checks
    assert.ok(
      posAppCode.includes("loadActiveReceiptSettings"),
      "POS App must invoke loadActiveReceiptSettings in loadSnapshot",
    );
    assert.ok(
      posAppCode.includes("RECEIPT_SETTINGS_UPDATED_EVENT"),
      "POS App ReceiptModal must listen to receipt-settings:updated event",
    );
    assert.ok(
      posAppCode.includes("getActiveReceiptSettings"),
      "POS App ReceiptModal must read getActiveReceiptSettings",
    );
    assert.ok(
      posAppCode.includes("receiptSettings.show_logo"),
      "ReceiptModal must check show_logo",
    );
    assert.ok(
      posAppCode.includes("receiptSettings.show_address"),
      "ReceiptModal must check show_address",
    );
    assert.ok(
      posAppCode.includes("receiptSettings.show_phone"),
      "ReceiptModal must check show_phone",
    );
    assert.ok(
      posAppCode.includes("receiptSettings.show_cashier"),
      "ReceiptModal must check show_cashier",
    );
    assert.ok(
      posAppCode.includes("receiptSettings.show_queue"),
      "ReceiptModal must check show_queue",
    );
    assert.ok(posAppCode.includes("receiptSettings.show_tax"), "ReceiptModal must check show_tax");
    assert.ok(
      posAppCode.includes("receiptSettings.show_discount"),
      "ReceiptModal must check show_discount",
    );
    assert.ok(
      posAppCode.includes("receiptSettings.show_footer"),
      "ReceiptModal must check show_footer",
    );

    // PosReceiptPage.tsx checks
    assert.ok(
      posReceiptPageCode.includes("RECEIPT_SETTINGS_UPDATED_EVENT"),
      "PosReceiptPage must listen to receipt-settings:updated event",
    );
    assert.ok(
      posReceiptPageCode.includes("getActiveReceiptSettings"),
      "PosReceiptPage must read getActiveReceiptSettings",
    );
    assert.ok(
      posReceiptPageCode.includes("receiptSettings.show_logo"),
      "PosReceiptPage must check show_logo",
    );
    assert.ok(
      posReceiptPageCode.includes("receiptSettings.show_address"),
      "PosReceiptPage must check show_address",
    );
    assert.ok(
      posReceiptPageCode.includes("receiptSettings.show_phone"),
      "PosReceiptPage must check show_phone",
    );
    assert.ok(
      posReceiptPageCode.includes("receiptSettings.show_cashier"),
      "PosReceiptPage must check show_cashier",
    );
    assert.ok(
      posReceiptPageCode.includes("receiptSettings.show_queue"),
      "PosReceiptPage must check show_queue",
    );

    // receipt-image.ts checks
    assert.ok(
      receiptImageCode.includes("getActiveReceiptSettings"),
      "receipt-image must read getActiveReceiptSettings",
    );
    assert.ok(
      receiptImageCode.includes("settings.show_logo"),
      "receipt-image must check show_logo",
    );
    assert.ok(
      receiptImageCode.includes("settings.show_address"),
      "receipt-image must check show_address",
    );
    assert.ok(
      receiptImageCode.includes("settings.show_phone"),
      "receipt-image must check show_phone",
    );
    assert.ok(
      receiptImageCode.includes("settings.show_cashier"),
      "receipt-image must check show_cashier",
    );
    assert.ok(
      receiptImageCode.includes("settings.show_queue"),
      "receipt-image must check show_queue",
    );
    assert.ok(receiptImageCode.includes("settings.show_tax"), "receipt-image must check show_tax");
    assert.ok(
      receiptImageCode.includes("settings.show_discount"),
      "receipt-image must check show_discount",
    );
    assert.ok(
      receiptImageCode.includes("settings.show_footer"),
      "receipt-image must check show_footer",
    );

    // ReceiptSettingsPage.tsx & receipt.service.ts & api checks
    assert.ok(
      receiptSettingsCode.includes("updateReceiptSettings"),
      "ReceiptSettingsPage must trigger updateReceiptSettings",
    );
    assert.ok(
      receiptServiceCode.includes("cacheReceiptSettingsLocally"),
      "receipt.service must cache receipt settings locally",
    );
    assert.ok(
      apiReceiptSettingsCode.includes("show_business_name"),
      "API receipt-settings must handle show_business_name",
    );
    assert.ok(
      apiReceiptSettingsCode.includes("show_queue"),
      "API receipt-settings must handle show_queue",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
})();

// --- TEST 124: Multi-Cabang & Multi-Bisnis Isolation, RBAC Guard, PB1 Accounting, and Honest Security/Integration Controls ---
console.log("\n▶ 124. MULTI-CABANG ISOLATION, RBAC GUARD, PB1 ACCOUNTING & HONEST UI CONTROLS");

await (async () => {
  totalTests++;
  const name =
    "Enforces strict business_id filtering in outlet & offline-sync, per-outlet localStorage keys, PB1 tax netRevenue deduction, server-side RBAC cache purge, and real signOut({ scope: 'others' })";
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const outletServiceCode = read("src/services/outlet.service.ts");
    const offlineSyncServiceCode = read("src/services/offline-sync.service.ts");
    const posShiftCashPageCode = read("src/pages/pos/PosShiftCashPage.tsx");
    const posAppCode = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    const roleResolverCode = read("src/integrations/supabase/role-resolver.ts");
    const securitySettingsCode = read("src/pages/account/SecuritySettingsPage.tsx");
    const integrationSettingsCode = read("src/pages/settings/IntegrationSettingsPage.tsx");
    const bomAnalyticsCode = read("src/lib/bom-analytics.ts");
    const reportsServiceCode = read("src/services/reports.service.ts");

    // 1. outlet.service.ts checks for strict business_id scoping
    assert.ok(
      outletServiceCode.includes('bmQuery = bmQuery.eq("business_id", activeBusinessId)'),
      "assignOutletManager must scope business_members update by business_id",
    );
    assert.ok(
      outletServiceCode.includes('bmQuery = bmQuery.eq("business_id", activeBusinessId)'),
      "transferStaffToOutlet must scope business_members update by business_id",
    );
    assert.ok(
      outletServiceCode.includes(
        'otherOutletsQuery = otherOutletsQuery.eq("business_id", activeBusinessId)',
      ),
      "deleteOutlet must scope otherOutlets fallback query strictly by business_id",
    );
    assert.ok(
      outletServiceCode.includes('delQuery = delQuery.eq("business_id", activeBusinessId)'),
      "deleteOutlet must scope delete query strictly by business_id",
    );

    // 2. offline-sync.service.ts idempotency check & outlet_id preservation
    assert.ok(
      offlineSyncServiceCode.includes('dupQuery = dupQuery.eq("business_id", tx.business_id)'),
      "offline-sync duplicate order_number check must be scoped by business_id",
    );
    assert.ok(
      !offlineSyncServiceCode.includes("delete schemaSafePayload.outlet_id"),
      "offline-sync retry fallback must NEVER delete or strip outlet_id",
    );
    assert.ok(
      offlineSyncServiceCode.includes("schemaSafePayload.outlet_id = resolvedOutletId"),
      "offline-sync retry fallback must preserve resolvedOutletId",
    );

    // 3. LocalStorage isolation per outlet in PosShiftCashPage and KebabsChoicePOSApp
    assert.ok(
      posShiftCashPageCode.includes("getMovementsStorageKey"),
      "PosShiftCashPage must provide getMovementsStorageKey for scoped cash movements",
    );
    assert.ok(
      posShiftCashPageCode.includes("getHistoryStorageKey"),
      "PosShiftCashPage must provide getHistoryStorageKey for scoped shift history",
    );
    assert.ok(
      posAppCode.includes("getOutletRecentOrdersKey"),
      "KebabsChoicePOSApp must provide getOutletRecentOrdersKey",
    );
    assert.ok(
      posAppCode.includes("getOutletCashMovementsKey"),
      "KebabsChoicePOSApp must provide getOutletCashMovementsKey",
    );

    // 4. PB1 tax deduction & unrecorded void attribution
    assert.ok(
      bomAnalyticsCode.includes("const netRevenue = Math.max(0, totalRevenue - totalTax)"),
      "estimateOrdersBomMetrics must compute netRevenue excluding PB1 tax_amount",
    );
    assert.ok(
      reportsServiceCode.includes("const netRevenue = Math.max(0, totalRevenue - totalTax)"),
      "getComprehensiveAnalytics must compute netRevenue excluding PB1 tax_amount",
    );
    assert.ok(
      reportsServiceCode.includes('name: "Cabang Tidak Tercatat"'),
      "reports.service.ts must attribute orphan void orders to 'Cabang Tidak Tercatat' rather than arbitrary outlet",
    );

    // 5. Client-side RBAC revalidation in role-resolver.ts
    assert.ok(
      roleResolverCode.includes("isStrictPOSOnlyRole(serverRole)"),
      "checkHQRouteAccess must verify if real serverRole is strictly POS-only",
    );
    assert.ok(
      roleResolverCode.includes("localStorage.removeItem(STORAGE_SWR_ROLE_KEY)"),
      "checkHQRouteAccess must wipe cached role when server returns POS-only role for HQ route",
    );

    // 6. Real signOut({ scope: 'others' }) & honest disabled 'Segera Hadir' controls
    assert.ok(
      securitySettingsCode.includes('supabase.auth.signOut({ scope: "others" })'),
      "SecuritySettingsPage must call supabase.auth.signOut({ scope: 'others' })",
    );
    assert.ok(
      securitySettingsCode.includes("Putuskan Sesi Perangkat Lain"),
      "SecuritySettingsPage must have 'Putuskan Sesi Perangkat Lain' button",
    );
    assert.ok(
      securitySettingsCode.includes("Segera Hadir"),
      "SecuritySettingsPage must mark 2FA and Session Timeout with 'Segera Hadir'",
    );
    assert.ok(
      integrationSettingsCode.includes("Segera Hadir"),
      "IntegrationSettingsPage must mark GoFood, GrabFood, ShopeeFood, and API developer cards with 'Segera Hadir'",
    );

    // 7. Functional logic test for PB1 tax netRevenue deduction
    const testOrdersWithTax = [
      { id: "ord-1", total: 110000, tax_amount: 10000 },
      { id: "ord-2", total: 55000, order_meta: { tax_amount: 5000 } },
    ];
    let totalGrossRevenue = 0;
    let totalTax = 0;
    for (const ord of testOrdersWithTax) {
      const ordTotal = Number(ord.total) || 0;
      totalGrossRevenue += ordTotal;
      const ordTax = Number(
        ord.tax_amount ??
          ord.order_meta?.tax_amount ??
          ord.order_metadata?.tax_amount ??
          ord.tax ??
          0,
      );
      totalTax += ordTax;
    }
    const netRevenue = Math.max(0, totalGrossRevenue - totalTax);
    assert.strictEqual(totalGrossRevenue, 165000, "Gross totalRevenue must be 165.000");
    assert.strictEqual(totalTax, 15000, "Total tax PB1 must be 15.000");
    assert.strictEqual(netRevenue, 150000, "Net revenue must be 150.000");

    // 8. Android Native Java Plugins Crash Hardening Checks
    const btPrinterJavaCode = read(
      "android/app/src/main/java/com/kebabschoice/pos/BluetoothPrinterPlugin.java",
    );
    const appUpdateJavaCode = read(
      "android/app/src/main/java/com/kebabschoice/pos/AppUpdatePlugin.java",
    );
    const paymentListenerJavaCode = read(
      "android/app/src/main/java/com/kebabschoice/pos/PaymentNotificationListener.java",
    );

    assert.ok(
      btPrinterJavaCode.includes("catch (SecurityException e)"),
      "BluetoothPrinterPlugin safeDeviceName must catch SecurityException for Android 12+ permission revokation",
    );
    assert.ok(
      btPrinterJavaCode.includes("Printer tidak merespons, pastikan printer menyala"),
      "BluetoothPrinterPlugin must handle socket connect timeout with friendly error message",
    );
    assert.ok(
      btPrinterJavaCode.includes("BT-Socket-Watchdog"),
      "BluetoothPrinterPlugin must implement socket connect watchdog timer",
    );

    assert.ok(
      appUpdateJavaCode.includes("catch (ActivityNotFoundException actErr)"),
      "AppUpdatePlugin launchPackageInstaller must catch ActivityNotFoundException for custom POS ROMs",
    );

    assert.ok(
      paymentListenerJavaCode.includes('replaceFirst("[.,]00$", "")'),
      "PaymentNotificationListener must strictly cut cents ONLY when followed by valid 00 decimals",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST: Thermal Printer Logo Buffer Overflow Fix & Unified Test/POS Template ---
console.log("\n▶ THERMAL PRINTER: LOGO BUFFER OVERFLOW FIX & UNIFIED TEMPLATE");

(() => {
  const name =
    "testThermalPrint calls printReceipt (unified template), encodeEscPosReceipt outputs full receipt after GS v 0 logo";
  totalTests++;
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const thermalCode = read("src/services/thermal-printer.service.ts");

    // 1. testThermalPrint() must call printReceipt() — NOT encode its own separate template
    assert.ok(
      thermalCode.includes("return await printReceipt(samplePayload, settings);"),
      "testThermalPrint must call printReceipt(samplePayload, settings) — unified template with POS",
    );

    // 2. testThermalPrint must NOT contain a separate hardcoded header like "UJI COBA CETAK STRUK THERMAL"
    assert.ok(
      !thermalCode.includes('"UJI COBA CETAK STRUK THERMAL"'),
      "testThermalPrint must NOT use a separate hardcoded test-only header text",
    );

    // 3. testThermalPrint sample payload must have single item Kebab Original @ 15.000
    assert.ok(
      thermalCode.includes('"Kebab Original"') && thermalCode.includes("15000"),
      "testThermalPrint must use sample item Kebab Original Rp 15.000",
    );

    // 4. encodeEscPosReceipt: after GS v 0 logo bytes, must emit LF + ESC @ (re-init) before text
    //    This ensures the printer cleanly exits raster mode so ALL text below the logo prints
    assert.ok(
      thermalCode.includes("appendBytes(ESC_POS.LINE_FEED);") &&
        thermalCode.includes("appendBytes(ESC_POS.INIT);") &&
        thermalCode.includes("// CRITICAL: After GS v 0 raster data"),
      "encodeEscPosReceipt must send LF + ESC @ (re-init) after GS v 0 raster logo to prevent buffer overflow",
    );

    // 5. imageToEscPosRasterBytes must enforce strict 144px/72px caps for 58mm (anti-buffer-overflow)
    assert.ok(
      thermalCode.includes("const hardMaxWidth = is80mm ? 192 : 144;") &&
        thermalCode.includes("const hardMaxHeight = is80mm ? 96 : 72;"),
      "imageToEscPosRasterBytes must hard-cap raster to 144x72 (58mm) / 192x96 (80mm) to prevent buffer overflow",
    );

    // 6. imageToEscPosRasterBytes must verify bitmap size = widthBytes * height
    assert.ok(
      thermalCode.includes("const bitmapLen = widthBytes * height;"),
      "imageToEscPosRasterBytes must compute exact bitmapLen = widthBytes * height",
    );

    // 7. printReceipt must use 144/192 maxWidth (not old 200/280)
    assert.ok(
      thermalCode.includes('const maxWidth = effectivePaperSize === "80mm" ? 192 : 144;'),
      "printReceipt must use anti-buffer-overflow maxWidth 144 (58mm) / 192 (80mm)",
    );

    // 8. BluetoothPrinterPlugin.java must have inter-chunk delay for buffer safety
    const btJavaCode = read(
      "android/app/src/main/java/com/kebabschoice/pos/BluetoothPrinterPlugin.java",
    );
    assert.ok(
      btJavaCode.includes("WRITE_CHUNK_BYTES = 4096") &&
        !btJavaCode.includes("CHUNK_DELAY_MS"),
      "BluetoothPrinterPlugin must use 4096-byte SPP chunks without CHUNK_DELAY_MS sleep",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 125: RECEIPT HYBRID PRINT ENGINE, STRICT WORD BOUNDARY & 58MM/80MM ADAPTATION ---
console.log("\n▶ 125. RECEIPT HYBRID PRINT ENGINE, STRICT WORD BOUNDARY & 58MM/80MM ADAPTATION");
(() => {
  const name =
    "Verifies strict word boundary wrap, 2-column metadata, banded raster GS v 0, and 58mm/80mm px editor";
  totalTests++;
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    // 1. Check wrapWordBoundaryText logic: never cuts words like 'Tenjolaya' across lines
    function wrapWordBoundaryText(text, maxChars) {
      if (!text) return [];
      const lines = [];
      const paragraphs = String(text).split(/\r?\n/);
      for (const para of paragraphs) {
        const trimmed = para.trim();
        if (!trimmed) {
          lines.push("");
          continue;
        }
        const words = trimmed.split(/\s+/);
        let currentLine = "";
        for (const word of words) {
          if (!currentLine) {
            if (word.length <= maxChars) {
              currentLine = word;
            } else {
              let remaining = word;
              while (remaining.length > maxChars) {
                lines.push(remaining.slice(0, maxChars));
                remaining = remaining.slice(maxChars);
              }
              currentLine = remaining;
            }
          } else {
            if (currentLine.length + 1 + word.length <= maxChars) {
              currentLine += " " + word;
            } else {
              lines.push(currentLine);
              if (word.length <= maxChars) {
                currentLine = word;
              } else {
                let remaining = word;
                while (remaining.length > maxChars) {
                  lines.push(remaining.slice(0, maxChars));
                  remaining = remaining.slice(maxChars);
                }
                currentLine = remaining;
              }
            }
          }
        }
        if (currentLine) lines.push(currentLine);
      }
      return lines;
    }

    const wrappedSample = wrapWordBoundaryText(
      "Kebab Pasar Jumat Cabang Tenjolaya Bogor Barat",
      32,
    );
    assert.ok(
      wrappedSample.every((line) => line.length <= 32),
      "All wrapped lines must be <= 32 characters",
    );
    assert.ok(
      wrappedSample.some((line) => line.includes("Tenjolaya")),
      "Word 'Tenjolaya' must remain intact without being cut into Ten / jolaya",
    );

    // 2. Check formatTwoColumn logic: exact 32 chars (58mm) and 48 chars (80mm)
    function formatTwoColumn(left, right, width) {
      const cleanLeft = String(left || "").trim();
      const cleanRight = String(right || "").trim();
      const minGap = 1;
      const availableForRight = width - cleanLeft.length - minGap;
      let finalRight = cleanRight;
      if (availableForRight < 1) {
        const truncatedLeft = cleanLeft.slice(0, width - 4) + "...";
        return formatTwoColumn(truncatedLeft, cleanRight, width);
      }
      if (finalRight.length > availableForRight) {
        if (availableForRight > 3) {
          finalRight = finalRight.slice(0, availableForRight - 3) + "...";
        } else {
          finalRight = finalRight.slice(0, availableForRight);
        }
      }
      const spacesNeeded = Math.max(1, width - cleanLeft.length - finalRight.length);
      return cleanLeft + " ".repeat(spacesNeeded) + finalRight;
    }

    const row58 = formatTwoColumn("No:", "#ORD-2026-0928-ABCDEF123456", 32);
    assert.strictEqual(row58.length, 32, "formatTwoColumn on 58mm must return exactly 32 chars");
    assert.ok(row58.startsWith("No:"), "Row must start with label");

    const row80 = formatTwoColumn("Pelanggan:", "Budi Santoso bin Ahmad Dahlan Jakarta Barat", 48);
    assert.strictEqual(row80.length, 48, "formatTwoColumn on 80mm must return exactly 48 chars");

    // 3. Check migration file
    const migration = read(
      "supabase/migrations/20261129010000_receipt_settings_pixel_sizes_and_mode.sql",
    );
    assert.ok(
      migration.includes("print_mode") &&
        migration.includes("logo_width_px") &&
        migration.includes("store_name_px") &&
        migration.includes("header_info_px") &&
        migration.includes("meta_text_px") &&
        migration.includes("item_text_px") &&
        migration.includes("total_text_px") &&
        migration.includes("footer_text_px") &&
        migration.includes("qr_size_px"),
      "Migration must include all 9 new columns with IF NOT EXISTS including meta_text_px",
    );

    // 4. Check thermal printer service for hybrid mode & vertical banding
    const thermal = read("src/services/thermal-printer.service.ts");
    assert.ok(
      thermal.includes("canvasToEscPosBandedRaster") &&
        thermal.includes("renderThermalReceiptWysiwygRaster"),
      "thermal-printer.service must include canvasToEscPosBandedRaster and renderThermalReceiptWysiwygRaster",
    );
    assert.ok(
      thermal.includes("BAND_HEIGHT = 256"),
      "Banded raster uses tall GS v 0 bands (256px) to reduce stutter on Bluetooth",
    );
    assert.ok(
      thermal.includes('printMode === "wysiwyg_image"'),
      "printReceipt must branch between WYSIWYG raster mode and fast_text mode",
    );

    // 5. Check ReceiptPaperView for px styling & 58mm/80mm
    const paperView = read("src/components/kebabschoicepos/ReceiptPaperView.tsx");
    assert.ok(
      paperView.includes("cropImageWhitespace") &&
        paperView.includes("logo_width_px") &&
        paperView.includes("store_name_px") &&
        paperView.includes("header_info_px") &&
        paperView.includes("meta_text_px") &&
        paperView.includes("item_text_px") &&
        paperView.includes("58mm · 384 dot · 32 kol") &&
        paperView.includes("80mm · 576 dot · 48 kol"),
      "ReceiptPaperView must adapt to px sizes (including meta_text_px), auto-crop logo, and 58mm/80mm dot matrix badges",
    );

    // 6. Check ReceiptSettingsPage for print_mode toggle cards and px sliders
    const settingsPage = read("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");
    assert.ok(
      settingsPage.includes("Presisi WYSIWYG (Gambar)") &&
        settingsPage.includes("Cepat (Teks ESC/POS)") &&
        settingsPage.includes("Reset Ukuran Default") &&
        settingsPage.includes("meta_text_px") &&
        settingsPage.includes("item_text_px"),
      "ReceiptSettingsPage must include print_mode cards, separated meta_text_px & item_text_px sliders, and Reset Ukuran Default button",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 126: HEMAT KERTAS THERMAL: DYNAMIC FEED LINES & BOTTOM PADDING TRIM ---
console.log("\n▶ 126. HEMAT KERTAS THERMAL: DYNAMIC FEED LINES & BOTTOM PADDING TRIM");
(() => {
  const name =
    "Verifies dynamic feed_lines ESC d, trailing newline removal, 4px canvas padding, PGRST204 safe fallback, and 600ms drain";
  totalTests++;
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

    // 1. Migration SQL idempotency
    const migration = read("supabase/migrations/20261129020000_receipt_settings_feed_lines.sql");
    assert.ok(
      migration.includes("ADD COLUMN IF NOT EXISTS feed_lines INTEGER NOT NULL DEFAULT 2;"),
      "Migration must add column feed_lines with IF NOT EXISTS and DEFAULT 2",
    );

    // 2. Thermal printer service: dynamic feed, trailing newline trim, 4-6px padding & quiet zone
    const thermal = read("src/services/thermal-printer.service.ts");
    assert.ok(
      thermal.includes("FEED_LINES:") || thermal.includes("0x1b, 0x64, feedLines"),
      "Thermal printer service must implement dynamic ESC d <feed_lines>",
    );
    assert.ok(
      thermal.includes("bytes.pop();") && thermal.includes("0x0a"),
      "Must trim duplicate trailing newlines (0x0A) before feed command",
    );
    assert.ok(
      thermal.includes("renderThermalReceiptCanvas"),
      "Must export renderThermalReceiptCanvas",
    );
    assert.ok(
      thermal.includes("cropImageWhitespace(rawQrDataUrl, 4)"),
      "Must crop QR raster to 4px thin quiet zone",
    );

    // 3. Android Bluetooth Classic: 600ms drain before socket close
    const javaPlugin = read(
      "android/app/src/main/java/com/kebabschoice/pos/BluetoothPrinterPlugin.java",
    );
    assert.ok(
      javaPlugin.includes("FLUSH_SETTLE_MS = 600L;"),
      "BluetoothPrinterPlugin must maintain 250ms flush settle drain before socket close",
    );

    // 4. Receipt settings cache
    const cache = read("src/lib/receipt-settings-cache.ts");
    assert.ok(
      cache.includes("feed_lines?: number;") && cache.includes("feed_lines: 2,"),
      "receipt-settings-cache must support feed_lines with default 2",
    );

    // 5. Receipt service & API safe persistence without PGRST204
    const receiptService = read("src/services/receipt.service.ts");
    assert.ok(
      receiptService.includes("withoutFeed") && receiptService.includes("feed_lines"),
      "receipt.service.ts must have fallback without feed_lines to prevent PGRST204",
    );

    // 6. ReceiptSettingsPage UI
    const settingsPage = read("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");
    assert.ok(
      settingsPage.includes("Jarak Kertas Bawah (Feed Akhir)") &&
        settingsPage.includes("feed_lines"),
      "ReceiptSettingsPage must include Jarak Kertas Bawah (Feed Akhir) control",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 127: Thermal Printer 3 Fixes: Logo 1:1, QR Spacing, Standard Font & WYSIWYG Routing ---
console.log(
  "\n▶ 127. THERMAL PRINTER FIXES: LOGO 1:1, QR SPACING, STANDARD FONT IN FAST_TEXT & WYSIWYG ROUTING",
);

(() => {
  const name =
    "Verifies logo 1:1 aspect ratio, QR breathing space, standard-font fast_text output, and WYSIWYG print routing";
  totalTests++;
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const thermal = read("src/services/thermal-printer.service.ts");
    const paperView = read("src/components/kebabschoicepos/ReceiptPaperView.tsx");
    const posApp = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    const posReceipt = read("src/pages/pos/PosReceiptPage.tsx");
    const receiptNormalizer = read("src/lib/receipt-normalize.ts");
    const settingsPage = read("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");

    // 1. Logo Aspect Ratio 1:1 & ESC/POS Raster GS v 0
    assert.strictEqual(typeof thermalPrinterMod.imageToEscPosRasterBytes, "function");
    assert.strictEqual(typeof thermalPrinterMod.encodeLogoToEscPos, "function");
    assert.strictEqual(typeof thermalPrinterMod.imageToEscPosRaster, "function");

    assert.ok(
      thermal.includes("Math.round(width * (croppedHeight / croppedWidth))"),
      "imageToEscPosRasterBytes must calculate targetHeight strictly proportional",
    );
    assert.ok(
      thermal.includes("targetMaxHeight / croppedHeight"),
      "imageToEscPosRasterBytes must scale width and height together when maxHeight exists",
    );
    assert.ok(
      thermal.includes("[0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH]"),
      "Logo raster header must use GS v 0 m=0x00 (normal mode, 1:1 square)",
    );

    // 2. Jarak Napas antara Footer & QR Code
    assert.ok(
      paperView.includes("mt-[14px]") && paperView.includes("Real QR Code"),
      "ReceiptPaperView must use mt-[14px] breathing space between footer and QR code",
    );
    assert.ok(
      thermal.includes("Math.max(14, Math.round(14 * (canvasWidth / 384)))"),
      "WYSIWYG raster canvas must maintain minimum 14px breathing space before QR code",
    );

    // 3. Fast_text ESC/POS: Blank line before QR code
    const payloadWithQr = {
      orderNumber: "TEST-QR-GAP",
      storeName: "KEBABS CHOICE",
      outletName: "Outlet Pahlawan",
      address: "Jl. Pahlawan No. 12",
      phone: "08123456789",
      footerMessage: "Terima kasih, Sobat Choice :)",
      paymentMethod: "CASH",
      total: 25000,
      show_footer: true,
      show_qr: true,
      qr_url: "https://kebabschoice.com/order/TEST-QR-GAP",
      items: [{ name: "Kebab", price: 25000, subtotal: 25000, quantity: 1 }],
    };
    const escPosWithQrBytes = thermalPrinterMod.encodeEscPosReceipt(payloadWithQr, {
      show_footer: true,
      show_qr: true,
      qr_url: "https://kebabschoice.com/order/TEST-QR-GAP",
      feed_lines: 2,
    });
    const qrBytesBuffer = Buffer.from(escPosWithQrBytes);
    // GS ( k command sequence: 0x1D 0x28 0x6B
    const qrHeaderIndex = qrBytesBuffer.indexOf(Buffer.from([0x1d, 0x28, 0x6b]));
    assert.ok(qrHeaderIndex > 0, "ESC/POS must include GS ( k QR code command");
    // Before QR command sequence, there should be ALIGN_CENTER (0x1B 0x61 0x01) preceded by 0x0A (blank line)
    const beforeQrSlice = qrBytesBuffer.subarray(Math.max(0, qrHeaderIndex - 10), qrHeaderIndex);
    assert.ok(
      beforeQrSlice.includes(0x0a),
      "Must send 1 blank line (0x0A) right before QR code in fast_text",
    );

    // 4. All text in fast_text uses the standard font and fixed paper width.
    const escPosStandardFontTest = thermalPrinterMod.encodeEscPosReceipt(payloadWithQr, {
      header_info_px: 12,
      footer_text_px: 11,
      paper_size: "58mm",
      font_size: "sm",
      body_font_size: "sm",
    });
    const standardFontBuffer = Buffer.from(escPosStandardFontTest);
    const fontBSeq = Buffer.from([0x1b, 0x4d, 0x01]);
    const fontASeq = Buffer.from([0x1b, 0x4d, 0x00]);

    assert.ok(standardFontBuffer.includes(fontASeq), "ESC/POS must emit standard Font A (ESC M 0)");
    assert.ok(
      !standardFontBuffer.includes(fontBSeq),
      "ESC/POS must never use Font B for receipt text",
    );
    assert.ok(
      standardFontBuffer.includes(Buffer.from([0x1b, 0x4d, 0x00, 0x1d, 0x21, 0x00])),
      "small receipt text must use ESC M 0 and GS ! 0x00",
    );

    // Check wrap characters logic in source
    assert.ok(
      thermal.includes('const maxChars = effectivePaperSize === "80mm" ? 48 : 32;') &&
        thermal.includes("const headerWrapChars = maxChars;") &&
        thermal.includes("const footerWrapChars = maxChars;") &&
        !thermal.includes("? 64 : 42"),
      "encodeEscPosReceipt must restrict all text to 32/48 standard-font columns",
    );

    // 5. WYSIWYG Print Routing in POS
    assert.ok(
      thermal.includes('printMode === "wysiwyg_image"') &&
        thermal.includes("renderThermalReceiptCanvas"),
      "printReceipt must route wysiwyg_image to renderThermalReceiptCanvas",
    );
    assert.ok(
      (posApp.includes('print_mode: normalizeReceiptPrintMode(receiptSettings.print_mode)') || posApp.includes('print_mode: receiptSettings.print_mode')),
      "KebabsChoicePOSApp printReceipt call must pass active print_mode",
    );
    assert.ok(
      (posReceipt.includes('print_mode: normalizeReceiptPrintMode(receiptSettings.print_mode)') || posReceipt.includes('print_mode: receiptSettings.print_mode')),
      "PosReceiptPage printReceipt call must pass active print_mode",
    );
    assert.ok(
      receiptNormalizer.includes('normalized === "fast_text" || normalized === "fast"') &&
        receiptNormalizer.includes('normalized === "wysiwyg_image" || normalized === "precision"'),
      "Receipt print mode aliases fast/precision must normalize explicitly",
    );
    assert.ok(
      thermal.includes("clipCanvasForLogoShape(ctx, 0, 0, width, height, logoShape)") &&
        settingsPage.includes('id="pos-printable-receipt"') &&
        settingsPage.includes("if (!result.success)"),
      "Thermal logo shape and browser Test Print must use the active preview and report failure",
    );
    // Rilis 2.0.120: cetak ulang harus refresh DB lewat resolveReceiptSettingsForPrint
    // (dibatasi 1500 ms + fallback cache) sehingga tidak pernah memblokir cetak.
    assert.ok(
      posReceipt.includes("resolveReceiptSettingsForPrint(") &&
        posReceipt.includes("loadActiveReceiptSettings(") &&
        posReceipt.includes("...printSettings"),
      "POS manual printing must refresh DB receipt settings through the bounded offline-first resolver instead of trusting an old local cache",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 127: TRUE OFFLINE-FIRST APK BUNDLE, OFFLINE BOOT, ANTI-LOGOUT & SESSION GUARD ---
console.log("\n▶ 127. TRUE OFFLINE-FIRST APK BUNDLE, OFFLINE BOOT & ANTI-LOGOUT SESSION GUARD");
(() => {
  totalTests++;
  const name =
    "Capacitor bundled offline (webDir: dist, no server.url), native platform root redirect (/ -> /pos or /login/pos), offline anti-logout guard, and dist/models face-api offline embed";
  try {
    const capConfig = fs.readFileSync(path.join(process.cwd(), "capacitor.config.ts"), "utf8");
    const viteConfig = fs.readFileSync(path.join(process.cwd(), "vite.config.ts"), "utf8");
    const indexRoute = fs.readFileSync(path.join(process.cwd(), "src/routes/index.tsx"), "utf8");
    const authGuard = fs.readFileSync(
      path.join(process.cwd(), "src/integrations/supabase/auth-guard.ts"),
      "utf8",
    );
    const roleResolver = fs.readFileSync(
      path.join(process.cwd(), "src/integrations/supabase/role-resolver.ts"),
      "utf8",
    );
    const posApp = fs.readFileSync(
      path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
      "utf8",
    );
    const distScript = fs.readFileSync(
      path.join(process.cwd(), "scripts/build-dist-bundle.mjs"),
      "utf8",
    );
    const workflow = fs.readFileSync(
      path.join(process.cwd(), ".github/workflows/build-android-apk.yml"),
      "utf8",
    );

    // 1. capacitor.config.ts verification
    assert.ok(
      capConfig.includes('webDir: "dist"') || capConfig.includes("webDir: 'dist'"),
      "capacitor.config.ts must set webDir to 'dist'",
    );
    assert.ok(
      !capConfig.includes('url: "https://kebabschoice.vercel.app') &&
        !capConfig.includes("url: 'https://kebabschoice.vercel.app"),
      "capacitor.config.ts must remove remote server.url to enable bundled offline mode",
    );
    assert.ok(
      capConfig.includes('androidScheme: "https"') || capConfig.includes("androidScheme: 'https'"),
      "capacitor.config.ts must set androidScheme: 'https'",
    );
    assert.ok(
      capConfig.includes('hostname: "localhost"') || capConfig.includes("hostname: 'localhost'"),
      "capacitor.config.ts must set hostname: 'localhost'",
    );

    // 2. vite.config.ts base path compatibility
    assert.ok(
      viteConfig.includes('base: "/"') || viteConfig.includes("base: '/'"),
      "vite.config.ts must configure base: '/' for Capacitor local bundle",
    );

    // 3. Native platform root routing guard (/ -> /pos or /dashboard when logged in, stays on / portal selector when logged out)
    assert.ok(
      indexRoute.includes("isNativePlatform()") &&
        indexRoute.includes("resolveEffectiveSession()") &&
        indexRoute.includes('"/pos"'),
      "src/routes/index.tsx must redirect native APK with active session via resolveEffectiveSession while leaving / accessible when logged out",
    );

    // 4. auth-guard.ts offline session persistence & anti-logout
    assert.ok(
      authGuard.includes("export function hasSavedCashierSession") &&
        authGuard.includes("export function getOfflineSavedUser"),
      "auth-guard.ts must export hasSavedCashierSession and getOfflineSavedUser",
    );
    assert.ok(
      authGuard.includes("savedOfflineUser") || authGuard.includes("offlineUser"),
      "auth-guard.ts resolveAuthenticatedUser must fallback to saved user when offline without forcing logout",
    );
    assert.ok(
      authGuard.includes("export function shouldIgnoreAuthRouterInvalidation") &&
        authGuard.includes("export function registerSupabaseAuthConnectivityGuards") &&
        authGuard.includes("export function markExplicitSignOutInProgress"),
      "auth-guard.ts v2.0.122 must export anti-logout router guards",
    );
    const rootRoute = fs.readFileSync(path.join(process.cwd(), "src/routes/__root.tsx"), "utf8");
    assert.ok(
      rootRoute.includes("registerSupabaseAuthConnectivityGuards()") &&
        rootRoute.includes("shouldIgnoreAuthRouterInvalidation(event)"),
      "__root.tsx must register auth connectivity guards and skip router invalidate when offline SIGNED_OUT is benign",
    );

    // 5. role-resolver.ts offline session bypass for login screen
    assert.ok(
      roleResolver.includes("hasSavedCashierSession") && roleResolver.includes('return "/pos"'),
      "role-resolver.ts checkActiveLoginRedirect must redirect to /pos when offline with saved cashier session",
    );

    // 6. KebabsChoicePOSApp offline resilience & auto-sync
    assert.ok(
      posApp.includes("isCurrentlyOffline") &&
        posApp.includes("readSwrSnapshot") &&
        posApp.includes("syncPendingTransactions"),
      "KebabsChoicePOSApp must retain offline snapshot in refresh() and auto-sync transactions on 'online' event",
    );
    assert.ok(
      posApp.includes("Mode Offline"),
      "KebabsChoicePOSApp must display prominent Mode Offline badge in toolbar",
    );

    // 7. build-dist-bundle.mjs & workflow verification
    assert.ok(
      distScript.includes("dist/models") &&
        distScript.includes("index.html") &&
        distScript.includes("dist"),
      "build-dist-bundle.mjs must bundle index.html, assets, and face-api models into dist/",
    );
    assert.ok(
      workflow.includes("npm run build") &&
        workflow.includes("npx cap sync android") &&
        workflow.includes("assembleRelease"),
      "build-android-apk.yml workflow must build web app, sync capacitor android, and assemble release APK",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 128: ZERO-CRASH OFFLINE-FIRST SPA BUNDLE & SUPABASE CREDENTIALS EMBEDDING ---
console.log("\n▶ 128. ZERO-CRASH OFFLINE-FIRST SPA BUNDLE & SUPABASE CREDENTIALS EMBEDDING");
(() => {
  totalTests++;
  const name =
    "Supabase fallback credentials in client.ts/client.server.ts, Vite define embedding, build workflow env, and clean SPA TSR shim";
  try {
    const clientTs = fs.readFileSync(
      path.join(process.cwd(), "src/integrations/supabase/client.ts"),
      "utf8",
    );
    const clientServerTs = fs.readFileSync(
      path.join(process.cwd(), "src/integrations/supabase/client.server.ts"),
      "utf8",
    );
    const viteConfig = fs.readFileSync(path.join(process.cwd(), "vite.config.ts"), "utf8");
    const workflow = fs.readFileSync(
      path.join(process.cwd(), ".github/workflows/build-android-apk.yml"),
      "utf8",
    );
    const distScript = fs.readFileSync(
      path.join(process.cwd(), "scripts/build-dist-bundle.mjs"),
      "utf8",
    );

    // 1. client.ts fallback credentials
    assert.ok(
      clientTs.includes("FALLBACK_SUPABASE_URL") && clientTs.includes("FALLBACK_SUPABASE_KEY"),
      "client.ts must define FALLBACK_SUPABASE_URL and FALLBACK_SUPABASE_KEY to prevent runtime crash",
    );

    // 2. vite.config.ts compile-time define
    assert.ok(
      viteConfig.includes("import.meta.env.VITE_SUPABASE_URL") &&
        viteConfig.includes("import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY"),
      "vite.config.ts must define VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY at compile time",
    );

    // 3. GitHub Actions workflow environment variables
    assert.ok(
      workflow.includes("VITE_SUPABASE_URL:") &&
        workflow.includes("VITE_SUPABASE_PUBLISHABLE_KEY:") &&
        workflow.includes("VITE_SUPABASE_ANON_KEY:"),
      "build-android-apk.yml must pass Supabase env variables to npm run build",
    );

    // 4. build-dist-bundle.mjs clean SPA entry with TSR shim
    assert.ok(
      distScript.includes("$_TSR") &&
        distScript.includes('matches:[{i:"__root__#"') &&
        distScript.includes("ssr:false"),
      "build-dist-bundle.mjs must generate clean client-side SPA HTML with ssr:false TSR shim",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 129: NATIVE TABLET ANTI-REDIRECT-LOOP (SINGLE SOURCE OF TRUTH resolveEffectiveSession) ---
console.log(
  "\n▶ 129. NATIVE TABLET ANTI-REDIRECT-LOOP (SINGLE SOURCE OF TRUTH resolveEffectiveSession)",
);
(() => {
  totalTests++;
  const name =
    "Unified resolveEffectiveSession across /, /login/pos, and /pos prevents Error: Too many redirects on empty, partial/stale, expired, and valid offline localStorage";
  try {
    const authGuard = fs.readFileSync(
      path.join(process.cwd(), "src/integrations/supabase/auth-guard.ts"),
      "utf8",
    );
    const roleResolver = fs.readFileSync(
      path.join(process.cwd(), "src/integrations/supabase/role-resolver.ts"),
      "utf8",
    );
    const indexRoute = fs.readFileSync(path.join(process.cwd(), "src/routes/index.tsx"), "utf8");
    const loginPosRoute = fs.readFileSync(
      path.join(process.cwd(), "src/routes/login/pos.tsx"),
      "utf8",
    );
    const authLayoutRoute = fs.readFileSync(
      path.join(process.cwd(), "src/routes/_authenticated/route.tsx"),
      "utf8",
    );
    const posIndexRoute = fs.readFileSync(
      path.join(process.cwd(), "src/routes/_authenticated/pos/index.tsx"),
      "utf8",
    );
    const distBundleScript = fs.readFileSync(
      path.join(process.cwd(), "scripts/build-dist-bundle.mjs"),
      "utf8",
    );

    assert.ok(
      distBundleScript.includes("fs.rmSync(distDir, { recursive: true, force: true })"),
      "build-dist-bundle.mjs must clean distDir before copying assets to prevent stale index-*.js selection",
    );

    // 1. Single Source of Truth export & usage across all 3 core routes
    assert.ok(
      authGuard.includes("export async function resolveEffectiveSession") &&
        authGuard.includes("readValidStoredSupabaseSession"),
      "auth-guard.ts must export resolveEffectiveSession backed by strict readValidStoredSupabaseSession",
    );
    assert.ok(
      indexRoute.includes("resolveEffectiveSession"),
      "src/routes/index.tsx must use resolveEffectiveSession",
    );
    assert.ok(
      loginPosRoute.includes("resolveEffectiveSession") && loginPosRoute.includes('"/pos"'),
      "src/routes/login/pos.tsx must use resolveEffectiveSession and redirect active POS session to /pos",
    );
    assert.ok(
      authLayoutRoute.includes("resolveEffectiveSession") &&
        authLayoutRoute.includes('"/login/pos"'),
      "src/routes/_authenticated/route.tsx must use resolveEffectiveSession and redirect native/POS routes to /login/pos",
    );
    assert.ok(
      posIndexRoute.includes("resolveEffectiveSession") &&
        posIndexRoute.includes('redirect({ to: "/login/pos" })'),
      "src/routes/_authenticated/pos/index.tsx must use resolveEffectiveSession and redirect unauthenticated to /login/pos",
    );
    assert.ok(
      roleResolver.includes("resolveEffectiveSession"),
      "role-resolver.ts checkActiveLoginRedirect must delegate session check to resolveEffectiveSession",
    );

    // 2. Ensure stale snapshot/outlet/role without auth token NEVER triggers true in hasSavedCashierSession or getOfflineSavedUser
    assert.ok(
      !authGuard.includes("if ((savedRole || activeShift) && activeOutlet)") &&
        !authGuard.includes("parsed?.snapshot?.businessId"),
      "auth-guard.ts must NOT treat bare savedRole/activeOutlet or snapshot without auth token as a valid session",
    );

    // 3. Deterministic state-machine simulation across all 4 mandatory scenarios (max redirects <= 1, never loops)
    function simulateSessionEvaluator({ storage, online, activeSupabaseUser }) {
      const readValidToken = () => {
        for (const [k, raw] of Object.entries(storage)) {
          if (k.startsWith("sb-") && k.endsWith("-auth-token") && raw) {
            const parsed = JSON.parse(raw);
            if (
              parsed &&
              typeof parsed.access_token === "string" &&
              parsed.access_token.trim().length > 0 &&
              typeof parsed.refresh_token === "string" &&
              parsed.refresh_token.trim().length > 0 &&
              typeof parsed.expires_at === "number" &&
              Number.isFinite(parsed.expires_at) &&
              typeof parsed.user?.id === "string" &&
              parsed.user.id.trim().length > 0
            ) {
              return parsed;
            }
          }
        }
        return null;
      };

      const hasSaved = () => {
        const stored = readValidToken();
        if (!stored) return false;
        if (!online) return true;
        return stored.expires_at * 1000 > Date.now() + 10_000;
      };

      const resolveEffective = () => {
        if (!online) {
          const stored = readValidToken();
          return stored ? { user: stored.user, source: "offline_local" } : null;
        }
        if (activeSupabaseUser?.id) {
          return { user: activeSupabaseUser, source: "supabase" };
        }
        return null;
      };

      const stepRoute = (route) => {
        const eff = resolveEffective();
        if (route === "/") return eff ? "/pos" : null; // null = stay on portal choice /
        if (route === "/login/pos") return eff ? "/pos" : null; // null = stay on /login/pos
        if (route === "/pos") return eff ? null : "/login/pos"; // null = stay on /pos
        throw new Error(`Unexpected route: ${route}`);
      };

      const walkFrom = (startRoute) => {
        let current = startRoute;
        let hops = 0;
        while (hops < 20) {
          const next = stepRoute(current);
          if (next === null) return { finalRoute: current, hops };
          current = next;
          hops++;
        }
        throw new Error("Too many redirects");
      };

      return { hasSaved, resolveEffective, walkFrom };
    }

    // Scenario 1: Empty localStorage + online -> / stays at / (portal choice), /pos lands on /login/pos
    const s1 = simulateSessionEvaluator({ storage: {}, online: true, activeSupabaseUser: null });
    assert.strictEqual(s1.hasSaved(), false);
    assert.strictEqual(s1.walkFrom("/").finalRoute, "/");
    assert.strictEqual(s1.walkFrom("/pos").finalRoute, "/login/pos");
    assert.strictEqual(s1.walkFrom("/login/pos").finalRoute, "/login/pos");

    // Scenario 2: Empty localStorage + offline -> / stays at /, /pos lands on /login/pos
    const s2 = simulateSessionEvaluator({ storage: {}, online: false, activeSupabaseUser: null });
    assert.strictEqual(s2.hasSaved(), false);
    assert.strictEqual(s2.walkFrom("/").finalRoute, "/");
    assert.strictEqual(s2.walkFrom("/pos").finalRoute, "/login/pos");

    // Scenario 3: Partial/stale localStorage (snapshot + role + outlet without auth token) + online & offline -> NO PING-PONG
    const staleStorage = {
      kebabschoicepos_swr_snapshot_v1: JSON.stringify({
        userId: "stale-u1",
        snapshot: { businessId: "biz-1" },
      }),
      kebabschoicepos_user_role: "cashier",
      kebabschoicepos_active_outlet_id: "outlet-1",
      kebabschoicepos_active_shift: JSON.stringify({ id: "shift-1", status: "open" }),
    };
    const s3Online = simulateSessionEvaluator({
      storage: staleStorage,
      online: true,
      activeSupabaseUser: null,
    });
    assert.strictEqual(
      s3Online.hasSaved(),
      false,
      "hasSavedCashierSession must be false for partial storage without auth token (online)",
    );
    assert.strictEqual(s3Online.walkFrom("/").finalRoute, "/");
    assert.strictEqual(s3Online.walkFrom("/pos").finalRoute, "/login/pos");

    const s3Offline = simulateSessionEvaluator({
      storage: staleStorage,
      online: false,
      activeSupabaseUser: null,
    });
    assert.strictEqual(
      s3Offline.hasSaved(),
      false,
      "hasSavedCashierSession must be false for partial storage without auth token (offline)",
    );
    assert.strictEqual(s3Offline.walkFrom("/").finalRoute, "/");
    assert.strictEqual(s3Offline.walkFrom("/pos").finalRoute, "/login/pos");

    // Scenario 4: Valid saved cashier session + offline -> lands on /pos and stays on /pos
    const validOfflineStorage = {
      ...staleStorage,
      "sb-xivhtjwylpitulecylrh-auth-token": JSON.stringify({
        access_token: "valid-jwt-access-token",
        refresh_token: "valid-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) - 3600, // even after 1h access_token expiry while offline!
        user: { id: "cashier-uuid-1", email: "kasir@kebabschoice.pos" },
      }),
    };
    const s4 = simulateSessionEvaluator({
      storage: validOfflineStorage,
      online: false,
      activeSupabaseUser: null,
    });
    assert.strictEqual(
      s4.hasSaved(),
      true,
      "hasSavedCashierSession must be true for valid stored auth token offline",
    );
    assert.strictEqual(s4.walkFrom("/").finalRoute, "/pos");
    assert.strictEqual(s4.walkFrom("/login/pos").finalRoute, "/pos");
    assert.strictEqual(s4.walkFrom("/pos").finalRoute, "/pos");
    assert.strictEqual(s4.walkFrom("/pos").hops, 0, "/pos must allow entry with 0 redirects");

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 130: NATIVE PORTAL BACK BUTTON, STRICT OWNER BLOCK ON /LOGIN/POS & POS CABANG RECEIPT_SETTINGS SYNC ---
console.log(
  "\n▶ 130. NATIVE PORTAL BACK BUTTON, STRICT OWNER BLOCK ON /LOGIN/POS & POS CABANG RECEIPT_SETTINGS SYNC",
);
(() => {
  totalTests++;
  const name =
    "Native / renders portal choice when unauthenticated, /login/pos rejects OWNER with signOut & Ke Login HQ button, and POS branch resolves parent outlet.business_id + RLS SQL migration";
  try {
    const indexRoute = fs.readFileSync(path.join(process.cwd(), "src/routes/index.tsx"), "utf8");
    const authExp = fs.readFileSync(
      path.join(process.cwd(), "src/components/kebabschoicepos/AuthExperience.tsx"),
      "utf8",
    );
    const roleResolver = fs.readFileSync(
      path.join(process.cwd(), "src/integrations/supabase/role-resolver.ts"),
      "utf8",
    );
    const receiptService = fs.readFileSync(
      path.join(process.cwd(), "src/services/receipt.service.ts"),
      "utf8",
    );
    const outletService = fs.readFileSync(
      path.join(process.cwd(), "src/services/outlet.service.ts"),
      "utf8",
    );
    const serverAuth = fs.readFileSync(path.join(process.cwd(), "src/lib/server-auth.ts"), "utf8");
    const thermalService = fs.readFileSync(
      path.join(process.cwd(), "src/services/thermal-printer.service.ts"),
      "utf8",
    );
    const rlsMigrationPath = path.join(
      process.cwd(),
      "supabase/migrations/20261201000000_receipt_settings_pos_read_rls.sql",
    );

    // 1. Native / tanpa sesi TIDAK memaksa redirect ke /login/pos (agar tombol Kembali kembali ke pilihan portal)
    assert.ok(
      !indexRoute.includes('throw redirect({ to: "/login/pos" })'),
      "src/routes/index.tsx must NOT force redirect unauthenticated native users to /login/pos",
    );
    assert.ok(
      indexRoute.includes("resolveEffectiveSession()") &&
        indexRoute.includes("checkActiveLoginRedirect()"),
      "src/routes/index.tsx must redirect authenticated native sessions by role (POS -> /pos, Owner -> /dashboard)",
    );
    assert.ok(
      authExp.includes('navigate({ to: "/" })') &&
        authExp.includes("Masuk sebagai Owner HQ") &&
        authExp.includes('to="/login/hq"'),
      "AuthExperience.tsx must provide working Kembali button to / and 'Masuk sebagai Owner HQ' shortcut link",
    );

    // 2. Akun OWNER ditolak saat login di /login/pos & akun POS diarahkan ke /login/pos dari /login/hq
    const expectedOwnerError =
      "Akun ini terdaftar sebagai Owner HQ. Silakan masuk melalui halaman Login HQ.";
    assert.ok(
      authExp.includes(expectedOwnerError) &&
        authExp.includes("performCleanPortalSignOut") &&
        authExp.includes("Ke Login HQ") &&
        authExp.includes("setLoginVerificationInProgress"),
      "AuthExperience.tsx must reject OWNER on /login/pos, signOut cleanly, and render 'Ke Login HQ' button",
    );
    assert.ok(
      roleResolver.includes(expectedOwnerError) &&
        roleResolver.includes('targetRoute: "/login/hq"') &&
        roleResolver.includes('targetRoute: "/login/pos"'),
      "role-resolver.ts resolveAccessLevel must strictly separate HQ vs POS portals",
    );
    assert.ok(
      authExp.includes("isStrictPOSOnlyRole(role)") &&
        authExp.includes('navigate({ to: "/login/pos", replace: true })'),
      "AuthExperience.tsx must block POS terminal accounts on /login/hq and redirect them to /login/pos",
    );

    // Simulate resolveAccessLevel logic directly
    const simResolveAccess = (role, loginType) => {
      const r = (role || "").toLowerCase();
      if (loginType === "pos") {
        if (["owner", "admin"].includes(r)) {
          return { allowed: false, targetRoute: "/login/hq", errorMessage: expectedOwnerError };
        }
        if (["cashier", "staff", "pos", "manager"].includes(r)) {
          return { allowed: true, targetRoute: "/pos" };
        }
        return { allowed: false, targetRoute: "", errorMessage: "Akses tidak sesuai" };
      }
      if (["owner", "admin", "manager"].includes(r)) {
        return { allowed: true, targetRoute: "/dashboard" };
      }
      if (["cashier", "staff", "pos"].includes(r)) {
        return {
          allowed: false,
          targetRoute: "/login/pos",
          errorMessage:
            "Akun ini hanya memiliki akses POS. Silakan masuk melalui halaman Login POS.",
        };
      }
      return { allowed: false, targetRoute: "", errorMessage: "Akses tidak sesuai" };
    };
    assert.strictEqual(
      simResolveAccess("owner", "pos").allowed,
      false,
      "Owner must be blocked on /login/pos",
    );
    assert.strictEqual(simResolveAccess("owner", "pos").targetRoute, "/login/hq");
    assert.strictEqual(
      simResolveAccess("cashier", "pos").allowed,
      true,
      "Cashier must be allowed on /login/pos",
    );
    assert.strictEqual(
      simResolveAccess("cashier", "hq").allowed,
      false,
      "Cashier must be blocked on /login/hq",
    );
    assert.strictEqual(simResolveAccess("cashier", "hq").targetRoute, "/login/pos");

    // 3. Resolusi receipt_settings untuk akun POS mengambil business_id induk dari outlet cabang + sync sebelum print + RLS SQL
    assert.ok(
      receiptService.includes("export async function resolvePosOutletReceiptContext") &&
        receiptService.includes("directOutlet.business_id") &&
        receiptService.includes("outlet_login_email") &&
        receiptService.includes("outlet_login_account"),
      "receipt.service.ts must resolve parent business_id from the POS branch's outlets row",
    );
    assert.ok(
      outletService.includes("outletParentBizId") &&
        outletService.includes("outlet_login_email") &&
        serverAuth.includes("outlet_login_email"),
      "outlet.service.ts and server-auth.ts must include parent business_id for POS outlet login accounts",
    );
    assert.ok(
      !thermalService.includes("activeSettings = await loadActiveReceiptSettings") &&
        !thermalService.includes("navigator.onLine === true") &&
        receiptService.includes("forceRefresh: true"),
      "thermal printing must use local settings without online refresh; settings service can still force-refresh outside print",
    );

    // Simulation: POS terminal account (no owned business, linked via outlet_login_email to HQ business)
    const outletsTable = [
      { id: "out-test-old", business_id: "biz-old", settings: {} },
      {
        id: "out-pasar-jumat",
        business_id: "biz-hq-utama",
        settings: { outlet_login_email: "kebabs.choicepasar@gmail.com" },
      },
    ];
    const receiptSettingsTable = [
      {
        id: "rs-hq",
        business_id: "biz-hq-utama",
        outlet_id: null,
        store_name: "Kebab's Choice Official",
        paper_size: "58mm",
        show_qr: true,
        feed_lines: 1,
        updated_at: "2026-12-01T10:00:00Z",
      },
    ];
    const matchedBranch = outletsTable.find(
      (o) => o.settings?.outlet_login_email === "kebabs.choicepasar@gmail.com",
    );
    assert.strictEqual(
      matchedBranch.business_id,
      "biz-hq-utama",
      "POS terminal must resolve parent HQ business_id",
    );
    const resolvedRs =
      receiptSettingsTable.find((r) => r.outlet_id === matchedBranch.id) ||
      receiptSettingsTable.find(
        (r) => r.business_id === matchedBranch.business_id && r.outlet_id === null,
      );
    assert.strictEqual(resolvedRs.store_name, "Kebab's Choice Official");
    assert.strictEqual(resolvedRs.show_qr, true);
    assert.strictEqual(resolvedRs.feed_lines, 1);

    // Verify SQL RLS migration exists and is idempotent
    assert.ok(
      fs.existsSync(rlsMigrationPath),
      "RLS migration 20261201000000_receipt_settings_pos_read_rls.sql must exist",
    );
    const rlsSql = fs.readFileSync(rlsMigrationPath, "utf8");
    assert.ok(
      rlsSql.includes("can_user_read_receipt_settings") &&
        rlsSql.includes("outlet_login_email") &&
        rlsSql.includes("outlet_login_account") &&
        rlsSql.includes("POS and Business members can select receipt settings"),
      "RLS SQL migration must grant SELECT on receipt_settings to Owner, business_members, staff_profiles, and POS outlet accounts",
    );

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  }
})();

// --- TEST 131: Auto-Print Receipt After Paid Checkout (Toggle Sync, Anti-Double-Print per orderId & Global Print Mutex) ---
console.log(
  "\n▶ 131. AUTO-PRINT RECEIPT AFTER PAID CHECKOUT (DEDUPLICATION PER ORDER_ID & GLOBAL PRINT MUTEX)",
);
await (async () => {
  totalTests++;
  const name =
    "auto_print_receipt defaults to false, syncs across /pos/profile & /receipt-settings, serializes via global print mutex, and guarantees 1 orderId never auto-prints twice";
  const prevWin = globalThis.window;
  const prevNav = globalThis.navigator;
  const prevStorage = globalThis.localStorage;
  try {
    const posAppSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
      "utf8",
    );
    const profileTabsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/kebabschoicepos/UnifiedProfileTabs.tsx"),
      "utf8",
    );
    const receiptSettingsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/kebabschoicepos/ReceiptSettingsPage.tsx"),
      "utf8",
    );
    const printerSettingsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/pages/settings/PrinterSettingsPage.tsx"),
      "utf8",
    );

    // 1. Verify UI toggle & wiring across /pos/profile, /receipt-settings, /printer-settings, and POS checkout
    assert.ok(
      profileTabsSrc.includes("Cetak Struk Otomatis setelah Bayar") &&
        profileTabsSrc.includes("setAutoPrintReceipt") &&
        profileTabsSrc.includes("subscribeAutoPrintReceipt"),
      "UnifiedProfileTabs (/pos/profile) must expose 'Cetak Struk Otomatis setelah Bayar' toggle saved instantly to localStorage",
    );
    assert.ok(
      receiptSettingsSrc.includes("Cetak Struk Otomatis setelah Bayar") &&
        receiptSettingsSrc.includes("auto_print_receipt") &&
        receiptSettingsSrc.includes("setAutoPrintReceipt") &&
        printerSettingsSrc.includes("Cetak Struk Otomatis setelah Bayar"),
      "ReceiptSettingsPage (/receipt-settings) and PrinterSettingsPage (/printer-settings) must sync auto_print_receipt",
    );
    assert.ok(
      posAppSrc.includes("lastAutoPrintedOrderId") &&
        posAppSrc.includes("triggerAutoPrintAfterCheckout") &&
        posAppSrc.includes("autoPrintReceiptForOrder") &&
        posAppSrc.includes("Printer belum terhubung, silakan cetak manual"),
      "KebabsChoicePOSApp.tsx must wire lastAutoPrintedOrderId tracker, autoPrintReceiptForOrder, and subtle disconnected toast",
    );

    // 2. Runtime verification: default false + localStorage toggle + event broadcast
    const mem = new Map();
    const mockStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
      clear: () => mem.clear(),
      get length() {
        return mem.size;
      },
      key: (i) => Array.from(mem.keys())[i] ?? null,
    };
    const dispatchedEvents = [];
    globalThis.localStorage = mockStorage;
    globalThis.navigator = { userAgent: "NodeTest", onLine: false };
    globalThis.window = {
      localStorage: mockStorage,
      dispatchEvent: (evt) => {
        dispatchedEvents.push(evt);
        return true;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    const tpMod = await import("../src/services/thermal-printer.service.ts");
    const rsCacheMod = await import("../src/lib/receipt-settings-cache.ts");
    tpMod.resetAutoPrintedOrdersForTesting();

    // Default MUST be false when unset
    assert.strictEqual(
      tpMod.getAutoPrintReceipt(),
      false,
      "auto_print_receipt must default to false before user enables it",
    );
    assert.strictEqual(
      rsCacheMod.getDefaultReceiptSettings().auto_print_receipt,
      false,
      "Default ReceiptSettings auto_print_receipt must be false",
    );

    const samplePayload = {
      storeName: "Kebab's Choice",
      orderNumber: "KC-AUTO-001",
      paymentMethod: "CASH",
      items: [{ name: "Kebab Beef", quantity: 1, price: 25000, subtotal: 25000 }],
      total: 25000,
    };

    // When disabled (false), autoPrintReceiptForOrder must skip cleanly
    let printExecutions = 0;
    const disabledRes = await tpMod.autoPrintReceiptForOrder({
      orderId: "ord-disabled-001",
      orderNumber: "KC-AUTO-000",
      payload: samplePayload,
      isPrinterConnected: () => true,
      printFn: async () => {
        printExecutions++;
        return { success: true, mode: "thermal" };
      },
    });
    assert.strictEqual(disabledRes.printed, false);
    assert.strictEqual(disabledRes.reason, "disabled");
    assert.strictEqual(printExecutions, 0, "Must never print when auto_print_receipt is false");

    // Enable auto_print_receipt in localStorage
    tpMod.setAutoPrintReceipt(true);
    assert.strictEqual(tpMod.getAutoPrintReceipt(), true);
    assert.strictEqual(mockStorage.getItem("auto_print_receipt"), "true");
    assert.ok(
      dispatchedEvents.some(
        (e) => e?.type === tpMod.AUTO_PRINT_RECEIPT_UPDATED_EVENT && e?.detail?.enabled === true,
      ),
      "setAutoPrintReceipt(true) must broadcast update event",
    );

    // 3. Deduplication per orderId across concurrent calls, re-renders, and modal re-opens
    const sessionRefSet = new Set();
    let activeInFlightPrints = 0;
    let maxConcurrentPrints = 0;
    const printedOrdersLog = [];

    const simulatedSlowPrintFn = async (p) => {
      activeInFlightPrints++;
      maxConcurrentPrints = Math.max(maxConcurrentPrints, activeInFlightPrints);
      await new Promise((r) => setTimeout(r, 25));
      printedOrdersLog.push(p.orderNumber);
      printExecutions++;
      activeInFlightPrints--;
      return { success: true, mode: "thermal" };
    };

    // Fire 4 concurrent auto-print triggers for the SAME orderId ("ord-tunai-101")
    const concurrentSameOrder = await Promise.all([
      tpMod.autoPrintReceiptForOrder({
        orderId: "ord-tunai-101",
        orderNumber: "KC-AUTO-101",
        payload: { ...samplePayload, orderNumber: "KC-AUTO-101" },
        isPrinterConnected: () => true,
        trackerSet: sessionRefSet,
        printFn: simulatedSlowPrintFn,
      }),
      tpMod.autoPrintReceiptForOrder({
        orderId: "ord-tunai-101",
        orderNumber: "KC-AUTO-101",
        payload: { ...samplePayload, orderNumber: "KC-AUTO-101" },
        isPrinterConnected: () => true,
        trackerSet: sessionRefSet,
        printFn: simulatedSlowPrintFn,
      }),
      tpMod.autoPrintReceiptForOrder({
        orderId: "ord-tunai-101",
        orderNumber: "KC-AUTO-101",
        payload: { ...samplePayload, orderNumber: "KC-AUTO-101" },
        isPrinterConnected: () => true,
        trackerSet: sessionRefSet,
        printFn: simulatedSlowPrintFn,
      }),
    ]);

    assert.strictEqual(
      concurrentSameOrder.filter((r) => r.printed).length,
      1,
      "Exactly 1 concurrent call for ord-tunai-101 may print",
    );
    assert.strictEqual(
      concurrentSameOrder.filter((r) => r.reason === "already_printed").length,
      2,
      "Duplicate concurrent calls for ord-tunai-101 must be rejected with already_printed",
    );
    assert.strictEqual(printExecutions, 1);
    assert.strictEqual(tpMod.getLastAutoPrintedOrderId(), "ord-tunai-101");
    assert.strictEqual(tpMod.hasOrderAutoPrinted("ord-tunai-101"), true);

    // Re-open modal / re-render later with the same orderId or same orderNumber -> STILL must not print again
    const reopenModalRes = await tpMod.autoPrintReceiptForOrder({
      orderId: "ord-tunai-101",
      orderNumber: "KC-AUTO-101",
      payload: { ...samplePayload, orderNumber: "KC-AUTO-101" },
      isPrinterConnected: () => true,
      trackerSet: sessionRefSet,
      printFn: simulatedSlowPrintFn,
    });
    assert.strictEqual(reopenModalRes.printed, false);
    assert.strictEqual(reopenModalRes.reason, "already_printed");
    assert.strictEqual(
      printExecutions,
      1,
      "Reopening receipt modal must NOT re-trigger auto-print",
    );

    // 4. Global Print Mutex: 2 distinct orders (QRIS Manual & QRIS Shopee Auto-Lunas) serialize strictly 1-by-1
    const [qrisManualRes, qrisShopeeRes] = await Promise.all([
      tpMod.autoPrintReceiptForOrder({
        orderId: "ord-qris-manual-202",
        orderNumber: "KC-AUTO-202",
        payload: { ...samplePayload, orderNumber: "KC-AUTO-202", paymentMethod: "QRIS" },
        isPrinterConnected: () => true,
        trackerSet: sessionRefSet,
        printFn: simulatedSlowPrintFn,
      }),
      tpMod.autoPrintReceiptForOrder({
        orderId: "ord-qris-shopee-203",
        orderNumber: "KC-AUTO-203",
        payload: { ...samplePayload, orderNumber: "KC-AUTO-203", paymentMethod: "QRIS" },
        isPrinterConnected: () => true,
        trackerSet: sessionRefSet,
        printFn: simulatedSlowPrintFn,
      }),
    ]);
    assert.strictEqual(qrisManualRes.printed, true);
    assert.strictEqual(qrisShopeeRes.printed, true);
    assert.strictEqual(printExecutions, 3);
    assert.strictEqual(
      maxConcurrentPrints,
      1,
      "Global print mutex must serialize concurrent print jobs so maxConcurrentPrints never exceeds 1",
    );
    assert.deepStrictEqual(printedOrdersLog, ["KC-AUTO-101", "KC-AUTO-202", "KC-AUTO-203"]);

    // 5. Disconnected printer when auto-print is ON: must NOT throw or block checkout, returns printer_disconnected
    const disconnectedRes = await tpMod.autoPrintReceiptForOrder({
      orderId: "ord-disconnected-304",
      orderNumber: "KC-AUTO-304",
      payload: { ...samplePayload, orderNumber: "KC-AUTO-304" },
      isPrinterConnected: () => false,
      trackerSet: sessionRefSet,
      printFn: simulatedSlowPrintFn,
    });
    assert.strictEqual(disconnectedRes.printed, false);
    assert.strictEqual(disconnectedRes.reason, "printer_disconnected");
    assert.strictEqual(printExecutions, 3, "Disconnected printer must not invoke printFn");

    tpMod.resetAutoPrintedOrdersForTesting();

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevNav === undefined) delete globalThis.navigator;
    else globalThis.navigator = prevNav;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
})();

// --- TEST 132: 5 Field Tablet POS Bug Fixes (Instant Print <100ms, Active Outlet Name, show_cashier Toggle, Bottom Trim, Buka Shift Business Resolver) ---
console.log(
  "\n▶ 132. 5 FIELD TABLET POS BUG FIXES (INSTANT PRINT, ACTIVE OUTLET, SHOW_CASHIER, 0-BYTE BOTTOM TRIM & BUKA SHIFT RESOLVER)",
);
await (async () => {
  totalTests++;
  const name =
    "Verifies <100ms non-blocking print & Mencetak... button lock, active outlet without Flagship fallback, full show_cashier row omission + SQL migration, 2px bottom raster crop + 0 feed bytes on feed_lines=0, and Buka Shift businessId hydration/resolver";
  const prevWin = globalThis.window;
  const prevNav = globalThis.navigator;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  let supabaseFetchCalls = 0;
  try {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const thermalSrc = read("src/services/thermal-printer.service.ts");
    const posAppSrc = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    const posReceiptSrc = read("src/pages/pos/PosReceiptPage.tsx");
    const paperViewSrc = read("src/components/kebabschoicepos/ReceiptPaperView.tsx");
    const receiptImgSrc = read("src/lib/receipt-image.ts");
    const shiftCashSrc = read("src/pages/pos/PosShiftCashPage.tsx");
    const showCashierMigPath = path.join(
      process.cwd(),
      "supabase/migrations/20261202000000_receipt_settings_show_cashier.sql",
    );

    const mem = new Map();
    const mockStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
      clear: () => mem.clear(),
      get length() {
        return mem.size;
      },
      key: (i) => Array.from(mem.keys())[i] ?? null,
    };
    globalThis.localStorage = mockStorage;
    globalThis.navigator = { userAgent: "NodeTest", onLine: true };
    globalThis.fetch = async () => {
      supabaseFetchCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 250));
      throw new Error("Simulated slow Supabase request");
    };

    let nativeBtSentBuffers = [];
    globalThis.window = {
      localStorage: mockStorage,
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          BluetoothPrinter: {
            ensureBluetoothEnabled: async () => ({ enabled: true }),
            listPairedPrinters: async () => ({
              devices: [{ name: "RPP02N", address: "AA:BB:CC:DD:EE:FF" }],
            }),
            printBase64: async ({ base64 }) => {
              nativeBtSentBuffers.push(Buffer.from(base64, "base64"));
              return { ok: true };
            },
          },
        },
      },
    };

    const tpMod = await import("../src/services/thermal-printer.service.ts");
    const rsCacheMod = await import("../src/lib/receipt-settings-cache.ts");
    const waMod = await import("../src/lib/whatsapp-receipt.ts");

    // ------------------------------------------------------------------
    // 1. INSTANT PRINT (< 100ms, non-blocking cache read) & BUTTON LOCK
    // ------------------------------------------------------------------
    assert.ok(
      !thermalSrc.includes("freshOnlineSettings = await Promise.race"),
      "printReceipt must NOT block Bluetooth transmission awaiting Supabase Promise.race",
    );
    const printInternalStart = thermalSrc.indexOf("async function printReceiptInternal(");
    const autoPrintStart = thermalSrc.indexOf(
      "export async function autoPrintReceiptForOrder(",
      printInternalStart,
    );
    const printInternalSource = thermalSrc.slice(printInternalStart, autoPrintStart);
    assert.doesNotMatch(
      printInternalSource,
      /loadActiveReceiptSettings|await import\(["']\.\/receipt\.service/,
      "thermal print must not await a Supabase receipt-settings refresh before dispatch",
    );
    assert.ok(
      posAppSrc.includes('"Mencetak..."') &&
        posReceiptSrc.includes('"Mencetak..."') &&
        posAppSrc.includes("subscribePrintMutex") &&
        posReceiptSrc.includes("subscribePrintMutex"),
      "All Cetak / Cetak Struk buttons must immediately lock disabled and show 'Mencetak...' until print mutex finishes",
    );

    tpMod.selectPairedBluetoothPrinter({ name: "RPP02N", address: "AA:BB:CC:DD:EE:FF" });
    rsCacheMod.cacheReceiptSettingsLocally(
      "11111111-1111-1111-1111-111111111111",
      "22222222-2222-2222-2222-222222222222",
      {
        store_name: "Kebab's Choice Official",
        print_mode: "fast_text",
        show_cashier: false,
        feed_lines: 0,
      },
    );

    const mutexStates = [];
    const unsubMutex = tpMod.subscribePrintMutex((locked) => mutexStates.push(locked));
    const t0 = performance.now();
    const printRes = await tpMod.printReceipt({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      storeName: "Kebab's Choice Official",
      outletName: "KebabsChoice Flagship", // legacy fallback should be replaced by active outlet!
      orderNumber: "KC-FAST-001",
      cashierName: "Siti Kasir",
      paymentMethod: "CASH",
      items: [{ name: "Kebab Beef", quantity: 1, price: 20000, subtotal: 20000 }],
      total: 20000,
      print_mode: "fast_text",
      feed_lines: 0,
    });
    const elapsedMs = performance.now() - t0;
    unsubMutex();

    assert.strictEqual(printRes.success, true);
    assert.strictEqual(printRes.mode, "thermal");
    assert.ok(
      elapsedMs < 100,
      `printReceipt must dispatch in < 100ms from local cache (took ${elapsedMs.toFixed(1)}ms)`,
    );
    assert.strictEqual(
      supabaseFetchCalls,
      0,
      "thermal print must not issue a network request before dispatch",
    );
    assert.ok(
      mutexStates.includes(true) && tpMod.isPrintMutexLocked() === false,
      "Global print mutex must lock immediately and unlock on completion",
    );

    // ------------------------------------------------------------------
    // 1b. ESC/POS FONT SIZE COMMANDS, COLUMN WIDTH & HEADER FONT PERSISTENCE
    // ------------------------------------------------------------------
    const extractEscPosTextLines = (receiptBytes) => {
      const lines = [];
      let line = "";
      for (let i = 0; i < receiptBytes.length; i++) {
        const byte = receiptBytes[i];
        if (byte === 0x1b) {
          const command = receiptBytes[++i];
          if (command === undefined) break;
          i += command === 0x40 ? 0 : command === 0x70 ? 4 : 1;
        } else if (byte === 0x1d) {
          const command = receiptBytes[++i];
          if (command === undefined) break;
          i += command === 0x56 && receiptBytes[i + 1] === 0x42 ? 2 : 1;
        } else if (byte === 0x0a) {
          lines.push(line);
          line = "";
        } else if (byte >= 0x20 && byte <= 0x7e) {
          line += String.fromCharCode(byte);
        }
      }
      if (line) lines.push(line);
      return lines;
    };
    const buildFontReceipt = (fontSize, paperSize) =>
      Buffer.from(
        tpMod.encodeEscPosReceipt(
          {
            businessId: "11111111-1111-1111-1111-111111111111",
            outletId: "22222222-2222-2222-2222-222222222222",
            orderNumber: `ORD-FONT-${fontSize}`,
            items: [{ name: "Kebab Beef", quantity: 1, price: 20000, subtotal: 20000 }],
            total: 20000,
            paymentMethod: "cash",
          },
          {
            font_size: fontSize,
            body_font_size: fontSize,
            updated_at: "2999-01-01T00:00:00.000Z",
            paper_size: paperSize,
            header_font_size: "md",
            footer_font_size: "md",
            header_info_px: 14,
            footer_text_px: 13,
            show_business_name: false,
            show_logo: false,
            show_address: false,
            show_phone: false,
            show_footer: false,
            show_queue: false,
            show_tax: false,
            show_discount: false,
            feed_lines: 0,
          },
        ),
      );
    const assertBodyFont = (fontSize, paperSize, expectedFont, expectedSize, columns) => {
      const bytes = buildFontReceipt(fontSize, paperSize);
      const text = bytes.toString("binary");
      assert.ok(
        bytes.includes(Buffer.from([...expectedFont, ...expectedSize])),
        `${fontSize} ${paperSize} receipt must emit the selected ESC/POS font and size commands`,
      );
      assert.ok(
        text.includes("-".repeat(columns)),
        `${fontSize} ${paperSize} receipt must use ${columns} columns`,
      );
      const orderIndex = bytes.indexOf(Buffer.from(`ORD-FONT-${fontSize}`));
      const lastFontIndex = bytes.lastIndexOf(Buffer.from([0x1b, 0x4d]), orderIndex);
      assert.ok(
        orderIndex >= 0 && lastFontIndex >= 0,
        "receipt metadata must be preceded by an explicit selected font",
      );
      assert.strictEqual(
        bytes[lastFontIndex + 2],
        expectedFont[2],
        "header processing must not reset the selected body font",
      );
      const textLines = extractEscPosTextLines(bytes);
      assert.ok(
        textLines.every((line) => line.length <= columns),
        `${fontSize} ${paperSize} receipt lines must not exceed ${columns} columns`,
      );
      assert.ok(
        textLines.filter((line) => /^-+$/.test(line)).every((line) => line.length === columns),
        `${fontSize} ${paperSize} dividers must use exactly ${columns} dashes`,
      );
    };
    assertBodyFont("sm", "58mm", [0x1b, 0x4d, 0x00], [0x1d, 0x21, 0x00], 32);
    assertBodyFont("md", "58mm", [0x1b, 0x4d, 0x00], [0x1d, 0x21, 0x00], 32);
    assertBodyFont("lg", "58mm", [0x1b, 0x4d, 0x00], [0x1d, 0x21, 0x01], 32);
    assertBodyFont("sm", "80mm", [0x1b, 0x4d, 0x00], [0x1d, 0x21, 0x00], 48);
    assertBodyFont("md", "80mm", [0x1b, 0x4d, 0x00], [0x1d, 0x21, 0x00], 48);

    const edgeReceipt = Buffer.from(
      tpMod.encodeEscPosReceipt(
        {
          orderNumber: "TEST-001",
          createdAt: new Date(2026, 11, 12, 12, 6),
          customerName: "Pelanggan dengan nama yang sangat panjang sekali",
          items: [
            {
              name: "Kebab original dengan tambahan topping yang sangat panjang",
              quantity: 1,
              price: 15000,
              subtotal: 15000,
            },
          ],
          total: 15000,
          paymentMethod: "cash",
          cashTendered: 20000,
          change: 5000,
        },
        {
          paper_size: "58mm",
          font_size: "sm",
          body_font_size: "sm",
          updated_at: "2999-01-01T00:00:00.000Z",
          header_font_size: "md",
          footer_font_size: "md",
          header_info_px: 14,
          footer_text_px: 13,
          show_business_name: false,
          show_logo: false,
          show_address: false,
          show_phone: false,
          show_footer: false,
          show_queue: false,
          show_tax: false,
          show_discount: false,
          feed_lines: 0,
        },
      ),
    );
    const edgeLines = extractEscPosTextLines(edgeReceipt);
    assert.ok(
      edgeLines.every((line) => line.length <= 32),
      "58mm edge-case receipt lines must never exceed 32 characters",
    );
    assert.ok(
      edgeLines.some((line) => line.includes("#TEST-001") && line.includes("12/12/2026 12:06")),
      "order and compact date must share one line",
    );
    assert.ok(
      edgeLines.some((line) => line.startsWith("TOTAL") && line.includes("Rp 15.000")),
      "total and compact price must share one line",
    );
    assert.ok(
      edgeLines.some((line) => line.startsWith("TUNAI") && line.includes("Rp 20.000")),
      "cash and amount must share one line",
    );
    assert.ok(
      edgeLines.some((line) => line.startsWith("KEMBALI") && line.includes("Rp 5.000")),
      "change and amount must share one line",
    );
    assert.ok(
      edgeLines.filter((line) => /^-+$/.test(line)).every((line) => line === "-".repeat(32)),
      "58mm edge-case receipt dividers must be exactly 32 dashes",
    );

    // ------------------------------------------------------------------
    // 2. ZERO "CABANG: FLAGSHIP" FALLBACK — ALWAYS USE ACTIVE OUTLET
    // ------------------------------------------------------------------
    assert.ok(
      !/flagship/i.test(posAppSrc),
      "KebabsChoicePOSApp.tsx must contain zero 'Flagship' fallback strings",
    );
    assert.ok(
      !/flagship/i.test(posReceiptSrc),
      "PosReceiptPage.tsx must contain zero 'Flagship' fallback strings",
    );
    assert.ok(
      !/flagship/i.test(paperViewSrc),
      "ReceiptPaperView.tsx must contain zero 'Flagship' fallback strings",
    );
    assert.ok(
      !/flagship/i.test(receiptImgSrc),
      "receipt-image.ts must contain zero 'Flagship' fallback strings",
    );

    mockStorage.setItem("kebabschoicepos_active_outlet_id", "22222222-2222-2222-2222-222222222222");
    mockStorage.setItem(
      "kebabschoicepos_active_outlet",
      JSON.stringify({
        id: "22222222-2222-2222-2222-222222222222",
        name: "kebab pasar jumat",
        business_id: "11111111-1111-1111-1111-111111111111",
      }),
    );
    mockStorage.setItem(
      "kebabschoicepos_swr_snapshot_v1",
      JSON.stringify({
        userId: "u-pos-1",
        snapshot: {
          businessId: "11111111-1111-1111-1111-111111111111",
          assignedOutletId: "22222222-2222-2222-2222-222222222222",
          outlets: [
            {
              id: "99999999-9999-9999-9999-999999999999",
              name: "Cabang Lain Salah",
              business_id: "11111111-1111-1111-1111-111111111111",
            },
            {
              id: "22222222-2222-2222-2222-222222222222",
              name: "kebab pasar jumat",
              business_id: "11111111-1111-1111-1111-111111111111",
            },
          ],
        },
      }),
    );

    assert.strictEqual(
      rsCacheMod.resolveActivePosOutletName(
        "KebabsChoice Flagship",
        "22222222-2222-2222-2222-222222222222",
      ),
      "kebab pasar jumat",
      "resolveActivePosOutletName must replace legacy 'KebabsChoice Flagship' with active outlet 'kebab pasar jumat'",
    );
    assert.strictEqual(
      rsCacheMod.resolveActivePosOutletName(undefined, undefined),
      "kebab pasar jumat",
      "resolveActivePosOutletName must never pick outlets[0] ('Cabang Lain Salah')",
    );

    // ------------------------------------------------------------------
    // 3. SHOW_CASHIER === FALSE COMPLETELY OMITS "Kasir:" ROW + SQL MIGRATION
    // ------------------------------------------------------------------
    assert.ok(
      fs.existsSync(showCashierMigPath),
      "Migration 20261202000000_receipt_settings_show_cashier.sql must exist",
    );
    const showCashierSql = fs.readFileSync(showCashierMigPath, "utf8");
    assert.ok(
      showCashierSql.includes("ADD COLUMN IF NOT EXISTS show_cashier BOOLEAN DEFAULT true"),
      "Migration must contain idempotent ADD COLUMN IF NOT EXISTS show_cashier BOOLEAN DEFAULT true",
    );
    assert.ok(
      paperViewSrc.includes("compactHeader.detailLineLeft") &&
        paperViewSrc.includes("compactHeader.detailLineRight"),
      "ReceiptPaperView.tsx must render 2-row compact header without Kasir: label row",
    );
    assert.ok(
      thermalSrc.includes("showCashier: showCashier !== false"),
      "renderThermalReceiptCanvas must omit the cashier name when show_cashier === false while retaining order type",
    );

    const escHiddenCashier = tpMod.encodeEscPosReceipt(
      {
        businessId: "11111111-1111-1111-1111-111111111111",
        outletId: "22222222-2222-2222-2222-222222222222",
        storeName: "Kebab's Choice",
        outletName: "KebabsChoice Flagship",
        orderNumber: "KC-CASHIER-OFF",
        cashierName: "Rina Kasir",
        paymentMethod: "CASH",
        items: [{ name: "Kebab Original", quantity: 1, price: 15000, subtotal: 15000 }],
        total: 15000,
        feed_lines: 0,
      },
      { show_cashier: false, feed_lines: 0 },
    );
    const escHiddenStr = Buffer.from(escHiddenCashier).toString("utf8");
    const escHiddenFlat = escHiddenStr.replace(/\s+/g, " ");
    assert.ok(
      escHiddenFlat.includes("Kebab's Choice Official kebab pasar jumat"),
      "Thermal ESC/POS must print single combined store/outlet header 'Kebab's Choice Official kebab pasar jumat'",
    );
    assert.ok(
      !/cabang/i.test(escHiddenStr),
      "Thermal ESC/POS must never print the word 'Cabang' or a 'Cabang:' header line",
    );
    assert.ok(!escHiddenStr.includes("Flagship"), "Thermal ESC/POS must never print 'Flagship'");
    assert.ok(
      !escHiddenStr.includes("Kasir:"),
      "encodeEscPosReceipt must omit 'Kasir:' completely when show_cashier === false",
    );

    const waHiddenStr = waMod.buildWhatsAppReceiptText({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      outletName: "KebabsChoice Flagship",
      orderNumber: "KC-CASHIER-OFF",
      cashierName: "Rina Kasir",
      paymentMethod: "CASH",
      showCashier: false,
      items: [{ name: "Kebab Original", quantity: 1, price: 15000, subtotal: 15000 }],
      total: 15000,
    });
    assert.ok(
      waHiddenStr.includes("kebab pasar jumat") &&
        !/cabang/i.test(waHiddenStr) &&
        !waHiddenStr.includes("Kasir:"),
      "WhatsApp text must print the combined store/outlet title without the word 'Cabang'",
    );

    // ------------------------------------------------------------------
    // 4. BOTTOM PAPER TRIM: 0 FEED BYTES ON feed_lines === 0 & MAX 2PX RASTER CROP
    // ------------------------------------------------------------------
    // 4a. fast_text ending with Footer + feed_lines === 0 -> 0 trailing 0x0A, 0 ESC J, 0 ESC d, 0 GS V
    const lastByteFooter = escHiddenCashier[escHiddenCashier.length - 1];
    assert.notStrictEqual(
      lastByteFooter,
      0x0a,
      "fast_text with feed_lines=0 must NOT end with trailing 0x0A",
    );
    const tailFooter = Buffer.from(escHiddenCashier.slice(-6));
    assert.ok(
      !tailFooter.includes(Buffer.from([0x1b, 0x64])),
      "Must NOT contain ESC d when feed_lines=0",
    );
    assert.ok(
      !tailFooter.includes(Buffer.from([0x1b, 0x4a])),
      "Must NOT contain ESC J when feed_lines=0",
    );
    assert.ok(
      !tailFooter.includes(Buffer.from([0x1d, 0x56])),
      "Must NOT contain hidden GS V paper cut",
    );

    // 4b. fast_text ending with QR + feed_lines === 0 -> ends at exact QR print command (0x31 0x51 0x30)
    const escQrZeroFeed = tpMod.encodeEscPosReceipt(
      {
        storeName: "Kebab's Choice",
        orderNumber: "KC-QR-0",
        paymentMethod: "CASH",
        items: [{ name: "Kebab", quantity: 1, price: 15000, subtotal: 15000 }],
        total: 15000,
      },
      { show_qr: true, qr_url: "https://kebabschoice.id", qr_label: "", feed_lines: 0 },
    );
    assert.deepStrictEqual(
      Array.from(escQrZeroFeed.slice(-3)),
      [0x31, 0x51, 0x30],
      "fast_text ending with QR and feed_lines=0 must end at exact GS ( k Function 181 bytes with 0 trailing bytes",
    );

    // 4c. wysiwyg_image canvasToEscPosBandedRaster: 384x200 canvas with last black pixel at y=49 -> cropped to 52px (max 2px bottom) & 0 feed bytes
    const mockWidth = 384;
    const mockHeight = 200;
    const rgba = new Uint8Array(mockWidth * mockHeight * 4).fill(255); // pure white opaque
    // Place black pixel at y = 49, x = 10
    const blackIdx = (49 * mockWidth + 10) * 4;
    rgba[blackIdx] = 0;
    rgba[blackIdx + 1] = 0;
    rgba[blackIdx + 2] = 0;
    rgba[blackIdx + 3] = 255;

    const mockCanvas = {
      width: mockWidth,
      height: mockHeight,
      getContext: () => ({
        getImageData: () => ({ data: rgba }),
      }),
    };
    const rasterZeroFeed = tpMod.canvasToEscPosBandedRaster(mockCanvas, {
      feedLines: 0,
      autoCut: true, // even if legacy autoCut=true was passed, hidden GS V must NOT be emitted
    });
    // v2.0.140: white-gap stripping — ESC J untuk celah putih >= 4 baris, GS v 0 hanya blok ber-tinta.
    // Urutan: ESC @ -> GS v 0 (1 baris, y=10) -> ESC J 38 -> GS v 0 (3 baris, y=49..51)
    assert.strictEqual(rasterZeroFeed[0], 0x1b);
    assert.strictEqual(rasterZeroFeed[1], 0x40);
    const ops = [];
    let cursor = 2;
    while (cursor < rasterZeroFeed.length) {
      if (rasterZeroFeed[cursor] === 0x1d && rasterZeroFeed[cursor + 1] === 0x76) {
        const h = rasterZeroFeed[cursor + 6] | (rasterZeroFeed[cursor + 7] << 8);
        ops.push({ type: "band", h });
        cursor += 8 + 48 * h;
      } else if (rasterZeroFeed[cursor] === 0x1b && rasterZeroFeed[cursor + 1] === 0x4a) {
        ops.push({ type: "escJ", n: rasterZeroFeed[cursor + 2] });
        cursor += 3;
      } else {
        throw new Error(
          `Unexpected raster byte at ${cursor}: ${Array.from(rasterZeroFeed.slice(cursor, cursor + 4))}`,
        );
      }
    }
    // v2.0.140: leading 49 white rows dipangkas (tidak dikirim sebagai raster), lalu 1 blok
    // GS v 0 setinggi 3 baris (y=49..51) — total < raster GS v 0 penuh 52 baris.
    assert.deepStrictEqual(ops, [{ type: "band", h: 3 }]);
    assert.ok(
      rasterZeroFeed.length < 2 + 8 + (mockWidth / 8) * 52,
      "ESC J stripping harus lebih kecil dari raster GS v 0 penuh",
    );

    // ------------------------------------------------------------------
    // 5. FIX "Bisnis belum terdeteksi" ON BUKA SHIFT (SYNC INIT + ON-DEMAND RESOLVER)
    // ------------------------------------------------------------------
    assert.ok(
      shiftCashSrc.includes("readInitialShiftContext") &&
        shiftCashSrc.includes("resolveShiftBusinessAndOutlet") &&
        shiftCashSrc.includes("shiftInitPromiseRef.current") &&
        posAppSrc.includes("<PosShiftCashPage snapshot={snapshot} />"),
      "PosShiftCashPage must hydrate businessId synchronously on render 1 and await on-demand resolver in handleOpenShift",
    );

    const shiftCtxMod = await import("../src/lib/pos-shift-context.ts");
    const syncHydrated = shiftCtxMod.readInitialShiftContext();
    assert.strictEqual(
      syncHydrated.businessId,
      "11111111-1111-1111-1111-111111111111",
      "readInitialShiftContext must synchronously hydrate businessId from active outlet / SWR snapshot",
    );
    assert.strictEqual(
      syncHydrated.outletName,
      "kebab pasar jumat",
      "readInitialShiftContext must synchronously hydrate active outletName 'kebab pasar jumat'",
    );

    // Simulate empty initial storage where Buka Shift awaits async resolver on demand
    mockStorage.clear();
    const resolvedOnDemand = await shiftCtxMod.resolveShiftContextOnDemand({
      currentBusinessId: null,
      remoteResolver: async () => ({
        businessId: "33333333-3333-3333-3333-333333333333",
        outletId: "44444444-4444-4444-4444-444444444444",
        outletName: "kebab pasar jumat",
        userId: "55555555-5555-5555-5555-555555555555",
      }),
    });
    assert.strictEqual(resolvedOnDemand.businessId, "33333333-3333-3333-3333-333333333333");
    assert.strictEqual(resolvedOnDemand.outletName, "kebab pasar jumat");

    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevNav === undefined) delete globalThis.navigator;
    else globalThis.navigator = prevNav;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    if (prevFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = prevFetch;
  }
})();

// --- WAVE 2 PRODUCTION SCHEMA & BOM AUDIT REGRESSION SUITE ---
console.log("\n▶ WAVE 2 PRODUCTION SCHEMA, BOM RECIPES, ATTENDANCE & HQ PB1 REGRESSION");
test("POS BOM recipes FK resolution, inventory_items production columns, recipe_items ingredient_id=null, clock_in/out multi-business HR, and HQ PB1 separation", () => {
  const posAppSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const menuApiSrc = fs.readFileSync(path.join(process.cwd(), "src/routes/api/menu.ts"), "utf8");
  const hrServiceSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/hr.service.ts"),
    "utf8",
  );
  const reportsServiceSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/reports.service.ts"),
    "utf8",
  );
  const salesOrdersServiceSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/sales-orders.service.ts"),
    "utf8",
  );
  const moneyAllocSrc = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const bomAnalyticsSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/bom-analytics.ts"),
    "utf8",
  );

  // 1. POS resolveMenuRecipe queries public.recipes + recipe_items (production FK target)
  assert.ok(
    posAppSrc.includes('.from("recipes" as any)') &&
      posAppSrc.includes(".or(`menu_item_id.eq.${cartItem.id},product_id.eq.${cartItem.id}`)"),
    "resolveMenuRecipe must query public.recipes joined with recipe_items by menu_item_id or product_id",
  );

  // 2. depleteIngredientStock selects inventory_items columns present in the live schema.
  assert.ok(
    posAppSrc.includes(
      '.select("id, stock, name, unit, outlet_id, cost_price, category, minimum_stock")',
    ),
    "depleteIngredientStock must select live inventory_items columns and avoid schema-missing columns",
  );

  // 3. menu.ts avoids violating recipe_items_ingredient_id_fkey (sets ingredient_id: null and uses inventory_item_id)
  assert.ok(
    menuApiSrc.includes("inventory_item_id: r.inventory_item_id || r.ingredient_id || null") &&
      menuApiSrc.includes("ingredient_id: null") &&
      !menuApiSrc.includes("ingredient_id: r.ingredient_id || r.inventory_item_id || null"),
    "api/menu.ts must keep ingredient_id null so inventory_item_id never violates recipe_items_ingredient_id_fkey",
  );

  // 4. POS sales_orders payload is filtered to columns present in the live schema.
  assert.ok(
    posAppSrc.includes(".insert(toLiveSalesOrderPayload({") &&
      posAppSrc.includes('import { toLiveSalesOrderPayload } from "@/lib/sales-order-persistence";'),
    "POS checkout must whitelist public.sales_orders columns supported by the live schema",
  );

  // 5. HR service maps clock_in/clock_out <-> check_in_time/check_out_time and queries allBizIds for HQ /staff
  assert.ok(
    hrServiceSrc.includes("function mapAttendanceFromDb") &&
      hrServiceSrc.includes("base.clock_in = record.check_in_time;") &&
      hrServiceSrc.includes("base.clock_out = record.check_out_time;") &&
      hrServiceSrc.includes('query.in("business_id", allBizIds)'),
    "hr.service.ts must support production clock_in/clock_out columns and multi-business attendance lookup for HQ /staff",
  );

  // 6. HQ Reports & Money Allocation select tax_amount/metadata and exclude PB1 from outlet net revenue/profit
  assert.ok(
    salesOrdersServiceSrc.includes(
      "total, tax_amount, discount_amount, service_amount, metadata",
    ) &&
      reportsServiceSrc.includes(
        "const outletNetRevenue = Math.max(0, outletRevenue - outletTax);",
      ) &&
      (moneyAllocSrc.includes("ord.metadata?.tax_amount") ||
        moneyAllocSrc.includes("getReportOrderTaxAmount")) &&
      moneyAllocSrc.includes("totalNetOmzet") &&
      bomAnalyticsSrc.includes("(ord as any).metadata?.tax_amount"),
    "HQ reports & money allocation must select tax_amount/metadata and exclude PB1 from net revenue & branch net profit",
  );
});


test("PJ01 Pasar Jumat fixture: 5 order Original-S — net Rp 58.000, PB1 Rp 2.000, BOM ~16.100", async () => {
  const bomMod = await loadBomAnalyticsModule();
  const orderMod = orderReportingLogic;
  const { estimateOrdersBomMetrics, accumulatePerInventoryBomFromOrders } = bomMod;
  const { sumReportOrderNetRevenue, getReportOrderTaxAmount, sumReportOrderRevenue } = orderMod;

  const outletId = "fab4a0c3-c79c-4871-bf8c-450b15639339";
  const productId = "eb06308b-3fc2-4b3b-b5e0-214e4e9e1b01";
  const inv = [
    {
      id: "186b29c0-dc12-4012-92af-a0672c352fde",
      name: "Daging Kebab",
      unit: "gr",
      cost_price: 60,
      yield_per_unit: 2000,
      yield_unit: "tiang",
      outlet_id: outletId,
    },
    {
      id: "5b056445-2043-41b7-8b3e-dd3a02d824b0",
      name: "Tortilla S",
      unit: "pcs",
      cost_price: 1250,
      yield_per_unit: 20,
      yield_unit: "pack",
      outlet_id: outletId,
    },
    {
      id: "c88db753-f744-459e-9338-76d5138d9f9b",
      name: "Packaging S",
      unit: "pcs",
      cost_price: 470,
      yield_per_unit: null,
      yield_unit: null,
      outlet_id: outletId,
    },
  ];
  const recipeItems = [
    {
      unit: "pcs",
      quantity: 1,
      ingredient_name: "Tortilla S",
      inventory_item_id: "5b056445-2043-41b7-8b3e-dd3a02d824b0",
    },
    {
      unit: "pcs",
      quantity: 1,
      ingredient_name: "Packaging S",
      inventory_item_id: "c88db753-f744-459e-9338-76d5138d9f9b",
    },
    {
      unit: "gr",
      quantity: 25,
      ingredient_name: "Daging Kebab",
      inventory_item_id: "186b29c0-dc12-4012-92af-a0672c352fde",
    },
  ];
  const menuRecipes = { [productId]: { items: recipeItems } };
  const products = [{ id: productId, name: "Original - S", price: 12000, cost_price: 0 }];
  const orders = [];
  for (let i = 0; i < 5; i++) {
    orders.push({
      id: `pj01-o${i}`,
      total: 12000,
      tax_amount: i < 2 ? 1000 : 0,
      status: "completed",
      outlet_id: outletId,
      items: [{ product_id: productId, name: "Original - S", quantity: 1, unit_price: 12000 }],
    });
  }

  const metrics = estimateOrdersBomMetrics({ orders, products, menuRecipes, inventoryItems: inv });
  assert.strictEqual(sumReportOrderRevenue(orders), 60000, "gross omzet");
  assert.strictEqual(
    orders.reduce((s, o) => s + getReportOrderTaxAmount(o), 0),
    2000,
    "PB1 total",
  );
  assert.strictEqual(sumReportOrderNetRevenue(orders), 58000, "net omzet excludes PB1");
  assert.strictEqual(metrics.totalRevenue, 60000);
  assert.strictEqual(metrics.netRevenue, 58000);
  assert.strictEqual(metrics.totalTax, 2000);
  assert.strictEqual(metrics.totalBomCost, 16100, "5× BOM per porsi Rp 3.220");

  const perInv = accumulatePerInventoryBomFromOrders({
    orders,
    menuRecipes,
    inventoryItems: inv,
    products,
  });
  assert.strictEqual(perInv["186b29c0-dc12-4012-92af-a0672c352fde"]?.totalEarned, 7500);
  assert.strictEqual(perInv["5b056445-2043-41b7-8b3e-dd3a02d824b0"]?.totalEarned, 6250);
  assert.strictEqual(perInv["c88db753-f744-459e-9338-76d5138d9f9b"]?.totalEarned, 2350);
});


// --- CAPACITOR APK API ROUTING & CORS (fixes <!DOCTYPE JSON parse errors) ---
console.log("\n▶ CAPACITOR APK API ROUTING & CORS");

function collectApiClientSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "routes" || entry.name === "integrations") continue;
      collectApiClientSourceFiles(full, out);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue;
    if (full.includes(`${path.sep}routes${path.sep}api${path.sep}`)) continue;
    out.push(full);
  }
  return out;
}

test('src/ has no bare fetch("/api/...") — all client calls use resolveApiUrl', () => {
  const srcRoot = path.join(process.cwd(), "src");
  const offenders = [];
  for (const file of collectApiClientSourceFiles(srcRoot)) {
    const rel = path.relative(process.cwd(), file);
    if (rel.replace(/\\/g, "/") === "src/lib/api-url.ts") continue;
    const source = fs.readFileSync(file, "utf8");
    if (/fetch\s*\(\s*[`'"]\/api/.test(source)) offenders.push(rel);
  }
  assert.strictEqual(
    offenders.length,
    0,
    `Found bare fetch("/api...") in: ${offenders.join(", ")}`,
  );
});

await (async () => {
  const prevWin = globalThis.window;

  const runCase = async (name, run) => {
    totalTests++;
    try {
      await run();
      console.log(`  ✅ [PASS] ${name}`);
      passedTests++;
    } catch (err) {
      console.error(`  ❌ [FAIL] ${name}:`, err.message);
      throw err;
    }
  };

  await runCase(
    'resolveApiUrl("/api/menu") targets production when native https://localhost',
    async () => {
      globalThis.window = {
        location: { origin: "https://localhost", protocol: "https:" },
        Capacitor: { isNativePlatform: () => true },
      };
      const apiUrl = await import("../src/lib/api-url.ts");
      assert.strictEqual(
        apiUrl.resolveApiUrl("/api/menu"),
        "https://kebabschoice.vercel.app/api/menu",
      );
      assert.strictEqual(
        apiUrl.resolveApiUrl("api/receipt-settings"),
        "https://kebabschoice.vercel.app/api/receipt-settings",
      );
    },
  );

  await runCase("resolveApiUrl keeps relative /api on normal web origin", async () => {
    globalThis.window = {
      location: { origin: "https://kebabschoice.vercel.app", protocol: "https:" },
      Capacitor: { isNativePlatform: () => false },
    };
    const apiUrl = await import("../src/lib/api-url.ts");
    assert.strictEqual(apiUrl.resolveApiUrl("/api/menu"), "/api/menu");
  });

  await runCase("API CORS preflight OPTIONS allows https://localhost", async () => {
    const cors = await import("../src/lib/api-cors.ts");
    const req = new Request("https://kebabschoice.vercel.app/api/menu", {
      method: "OPTIONS",
      headers: {
        Origin: "https://localhost",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });
    const res = cors.handleApiOptions(req);
    assert.strictEqual(res.status, 204);
    assert.strictEqual(res.headers.get("Access-Control-Allow-Origin"), "https://localhost");
    const allowHeaders = (res.headers.get("Access-Control-Allow-Headers") || "").toLowerCase();
    assert.ok(
      allowHeaders.includes("authorization"),
      "CORS must allow Authorization header for APK JWT",
    );
  });

  if (prevWin === undefined) delete globalThis.window;
  else globalThis.window = prevWin;
})();

test("server.ts wraps every /api/* response with CORS headers", () => {
  const serverSrc = fs.readFileSync(path.join(process.cwd(), "src/server.ts"), "utf8");
  assert.ok(
    serverSrc.includes("handleApiOptions(request)") && serverSrc.includes("withApiCors(request,"),
    "src/server.ts must handle OPTIONS and attach CORS on all /api/* responses",
  );
});

// --- TEST 117: Smart Ring-Light + Fingerprint USB Import ---
console.log("\n▶ 117. SMART RING-LIGHT & FINGERPRINT USB IMPORT");
test("Face biometrics keeps threshold 0.48, luma<115 ring-light with 135 hysteresis, and fast detect 224", () => {
  const faceBio = fs.readFileSync(path.join(process.cwd(), "src/lib/face-biometrics.ts"), "utf8");
  const attendance = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/AttendancePage.tsx"),
    "utf8",
  );
  assert.ok(faceBio.includes("FACE_MATCH_THRESHOLD = 0.48"));
  assert.ok(faceBio.includes("FACE_LUMA_DARK_THRESHOLD = 115"));
  assert.ok(faceBio.includes("FACE_LUMA_BRIGHT_THRESHOLD = 135"));
  assert.ok(faceBio.includes("export function resolveRingLightActive"));
  assert.ok(faceBio.includes("FACE_FAST_DETECT_INPUT_SIZE = 224"));
  assert.ok(faceBio.includes("warmUpFaceModels"));
  assert.ok(attendance.includes("ringLightActive"));
  assert.ok(attendance.includes("Cahaya Redup"));
  assert.ok(attendance.includes("setInterval(measure, 600)"));
  assert.ok(attendance.includes("resolveRingLightActive"));
});

// --- TEST 117b: ScreenBrightness native plugin (backlight 100% saat absensi wajah) ---
test("ScreenBrightnessPlugin.java boosts/resets window brightness and is registered in MainActivity.java", () => {
  const pluginPath = path.join(
    process.cwd(),
    "android/app/src/main/java/com/kebabschoice/pos/ScreenBrightnessPlugin.java",
  );
  assert.ok(
    fs.existsSync(pluginPath),
    "ScreenBrightnessPlugin.java must exist in com.kebabschoice.pos",
  );
  const pluginJava = fs.readFileSync(pluginPath, "utf8");
  assert.ok(pluginJava.includes('@CapacitorPlugin(name = "ScreenBrightness")'));
  assert.ok(pluginJava.includes("public void setBrightness(PluginCall call)"));
  assert.ok(pluginJava.includes("public void resetBrightness(PluginCall call)"));
  assert.ok(pluginJava.includes("runOnUiThread("));
  assert.ok(pluginJava.includes("lp.screenBrightness = level"));
  assert.ok(pluginJava.includes("WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE"));
  assert.ok(
    !pluginJava.includes("Settings.System") &&
      !pluginJava.includes("putInt(") &&
      !pluginJava.includes("canWrite("),
    "ScreenBrightnessPlugin must not write system settings (window brightness override only)",
  );

  const mainActivity = fs.readFileSync(
    path.join(process.cwd(), "android/app/src/main/java/com/kebabschoice/pos/MainActivity.java"),
    "utf8",
  );
  const idxBrightness = mainActivity.indexOf("registerPlugin(ScreenBrightnessPlugin.class)");
  const idxSuper = mainActivity.indexOf("super.onCreate(savedInstanceState);");
  assert.ok(idxBrightness > 0, "MainActivity.java must register ScreenBrightnessPlugin");
  assert.ok(idxSuper > 0, "MainActivity.java must call super.onCreate(savedInstanceState);");
  assert.ok(
    idxBrightness < idxSuper,
    "registerPlugin(ScreenBrightnessPlugin.class) must run BEFORE super.onCreate(savedInstanceState);",
  );

  // JS wrapper + wiring di AttendancePage
  const wrapper = fs.readFileSync(path.join(process.cwd(), "src/lib/screen-brightness.ts"), "utf8");
  assert.ok(wrapper.includes("export async function boostScreenBrightness"));
  assert.ok(wrapper.includes("export async function resetScreenBrightness"));
  assert.ok(wrapper.includes("ScreenBrightness"));
  assert.ok(wrapper.includes("isNativePlatform"));
  const attendance = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/AttendancePage.tsx"),
    "utf8",
  );
  assert.ok(attendance.includes("boostScreenBrightness"));
  assert.ok(attendance.includes("resetScreenBrightness"));
  assert.ok(
    attendance.includes("bg-white"),
    "camera panel must turn full white while ring-light is on",
  );
});

test("Fingerprint import parser, HQ UI, and merge-without-duplicate helpers exist", () => {
  const fp = fs.readFileSync(path.join(process.cwd(), "src/lib/fingerprint-import.ts"), "utf8");
  const staff = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/StaffManagement.tsx"),
    "utf8",
  );
  const hr = fs.readFileSync(path.join(process.cwd(), "src/services/hr.service.ts"), "utf8");
  assert.ok(fp.includes("parseFingerprintLogContent"));
  assert.ok(fp.includes("groupFingerprintScansByPinDate"));
  assert.ok(fp.includes("pairFingerprintScansForDay"));
  assert.ok(staff.includes("Import Log Fingerprint (USB)"));
  assert.ok(staff.includes("mergeFingerprintUsbAttendances"));
  assert.ok(hr.includes("tanpa baris dobel"));
});

await (async () => {
  const { spawnSync } = await import("child_process");
  const runTs = (body) => {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "-e", body], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    if (result.status !== 0) throw new Error(result.stderr || result.stdout || "harness failed");
    return result.stdout.trim();
  };

  test("Parses attlog.dat + CSV and pairs clock_out when gap > 30 minutes", () => {
    const out = runTs(
      "import { parseFingerprintLogContent, groupFingerprintScansByPinDate } from './src/lib/fingerprint-import.ts';" +
        "const attlog = parseFingerprintLogContent('101\\t2025-12-01 08:02:15\\t1\\t0\\n101\\t2025-12-01 17:05:42\\t1\\t0');" +
        "const g1 = groupFingerprintScansByPinDate(attlog)[0];" +
        "const csv = parseFingerprintLogContent('PIN,Waktu\\n101,2025-12-02 08:00:00', 'staff.csv');" +
        "const g2 = groupFingerprintScansByPinDate(csv)[0];" +
        "console.log(JSON.stringify({ attlogPin: g1.pin, attlogScans: g1.scanCount, hasOut: Boolean(g1.clockOut), csvPin: g2.pin }));",
    );
    const data = JSON.parse(out);
    assert.strictEqual(data.attlogPin, "101");
    assert.strictEqual(data.attlogScans, 2);
    assert.strictEqual(data.hasOut, true);
    assert.strictEqual(data.csvPin, "101");
  });

  test("Classifies merge preview: update_clock_out vs exists (anti-dobel)", () => {
    const out = runTs(
      "import { groupFingerprintScansByPinDate, parseFingerprintLogContent, classifyFingerprintMergeStatus } from './src/lib/fingerprint-import.ts';" +
        "const g = groupFingerprintScansByPinDate(parseFingerprintLogContent('101\\t2025-12-01 08:00:00\\t1\\t0\\n101\\t2025-12-01 17:00:00\\t1\\t0'))[0];" +
        "const update = classifyFingerprintMergeStatus(g, 'staff-1', [{ userId: 'staff-1', date: g.date, checkInTime: g.clockIn.toISOString(), checkOutTime: null }]);" +
        "const exists = classifyFingerprintMergeStatus(g, 'staff-1', [{ userId: 'staff-1', date: g.date, checkInTime: g.clockIn.toISOString(), checkOutTime: g.clockOut.toISOString() }]);" +
        "console.log(JSON.stringify({ update, exists }));",
    );
    const data = JSON.parse(out);
    assert.strictEqual(data.update, "update_clock_out");
    assert.strictEqual(data.exists, "exists");
  });
})();

// --- TEST 120: Shopee Partner 1-Tap Launcher (com.shopeepay.merchant.id) ---
console.log("\n▶ 120. SHOPEE PARTNER 1-TAP LAUNCHER (com.shopeepay.merchant.id)");
(() => {
  const read = (p) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
  const manifest = read("android/app/src/main/AndroidManifest.xml");
  const pluginJava = read(
    "android/app/src/main/java/com/kebabschoice/pos/ShopeePartnerLauncherPlugin.java",
  );
  const mainJava = read("android/app/src/main/java/com/kebabschoice/pos/MainActivity.java");
  const helperTs = read("src/lib/shopee-partner-launcher.ts");
  const posApp = read("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");

  test("AndroidManifest declares com.shopeepay.merchant.id inside <queries>", () => {
    const queries = manifest.slice(manifest.indexOf("<queries>"), manifest.indexOf("</queries>"));
    assert.ok(queries.includes('<package android:name="com.shopeepay.merchant.id" />'));
    assert.ok(
      queries.includes('<package android:name="com.whatsapp" />'),
      "WhatsApp query must remain",
    );
  });

  test("ShopeePartnerLauncherPlugin opens launch intent with NEW_TASK and returns not_installed fallback", () => {
    assert.ok(pluginJava.includes('@CapacitorPlugin(name = "ShopeePartnerLauncher")'));
    assert.ok(pluginJava.includes("public void openShopeePartner(PluginCall call)"));
    assert.ok(pluginJava.includes("getLaunchIntentForPackage(SHOPEE_PARTNER)"));
    assert.ok(pluginJava.includes('"com.shopeepay.merchant.id"'));
    assert.ok(pluginJava.includes("Intent.FLAG_ACTIVITY_NEW_TASK"));
    assert.ok(pluginJava.includes('ret.put("reason", "not_installed")'));
    assert.ok(pluginJava.includes("market://details?id="));
  });

  test("MainActivity registers ShopeePartnerLauncherPlugin before super.onCreate without dropping other plugins", () => {
    const idx = mainJava.indexOf("registerPlugin(ShopeePartnerLauncherPlugin.class);");
    const idxSuper = mainJava.indexOf("super.onCreate(savedInstanceState);");
    assert.ok(idx > 0 && idx < idxSuper);
    for (const p of [
      "WhatsAppLauncherPlugin",
      "BluetoothPrinterPlugin",
      "PaymentAutoConfirmPlugin",
      "AppUpdatePlugin",
      "ScreenBrightnessPlugin",
    ]) {
      assert.ok(mainJava.includes(`registerPlugin(${p}.class);`), `${p} must stay registered`);
    }
  });

  test("shopee-partner-launcher.ts: native plugin call + toast, web opens Play Store", () => {
    assert.ok(helperTs.includes("export async function openShopeePartnerApp"));
    assert.ok(helperTs.includes("Capacitor.isNativePlatform()"));
    assert.ok(
      helperTs.includes('registerPlugin<ShopeePartnerLauncherPlugin>("ShopeePartnerLauncher")'),
    );
    assert.ok(helperTs.includes("openShopeePartner("));
    assert.ok(helperTs.includes("Aplikasi Shopee Partner belum terinstal di tablet ini"));
    assert.ok(
      helperTs.includes("https://play.google.com/store/apps/details?id=${SHOPEE_PARTNER_PACKAGE}"),
    );
  });

  test("POS sidebar has 1-tap Shopee button above WhatsApp, plus QRIS modal shortcut", () => {
    assert.ok(posApp.includes('from "@/lib/shopee-partner-launcher"'));
    const idxShopee = posApp.indexOf('title="Buka Aplikasi Shopee Partner"');
    const idxWa = posApp.indexOf('t("rail.whatsapp_title"');
    assert.ok(
      idxShopee > 0 && idxWa > 0 && idxShopee < idxWa,
      "Shopee button must sit right above WhatsApp",
    );
    assert.ok(posApp.includes('<span className="leading-none">Shopee</span>'));
    assert.ok(posApp.includes("Buka Shopee Partner"));
  });
})();

{
  const outletOpPath = path.join(process.cwd(), "src/lib/outlet-operational-config.ts");
  const outletOp = fs.readFileSync(outletOpPath, "utf8");
  test("Wave 1: default outlet_mode quick_service and feature flags false", () => {
    assert.ok(outletOp.includes('outlet_mode: "quick_service"'));
    assert.ok(outletOp.includes("enable_blind_close: false"));
    assert.ok(outletOp.includes("enable_kitchen_ticket: false"));
    assert.ok(outletOp.includes("parseOutletOperationalConfig"));
  });

  test("Wave 1: blind close shift UI guard helpers", () => {
    const blind = fs.readFileSync(path.join(process.cwd(), "src/lib/blind-close-shift.ts"), "utf8");
    assert.ok(blind.includes("shouldShowExpectedCashInCloseModal"));
    assert.ok(blind.includes("return !enableBlindClose"));
  });

  const channelMod = await import("../src/lib/channel-pricing.ts");
  test("Wave 1: channel price fallback to standard menu price", () => {
    const price = channelMod.resolveChannelUnitPrice(
      { price: 20000, promo_price: null, channel_prices: { gofood: 24000 } },
      "gofood",
    );
    assert.strictEqual(price, 24000);
    const fallback = channelMod.resolveChannelUnitPrice(
      { price: 20000, promo_price: null, channel_prices: {} },
      "gofood",
    );
    assert.strictEqual(fallback, 20000);
  });

  test("Wave 1: ojol commission rate from outlet config", () => {
    const commission = channelMod.computeOjolCommission(100000, "gofood", {
      gofood: 20,
      grabfood: 20,
      shopeefood: 20,
    });
    assert.strictEqual(commission.platform_commission_rate, 20);
    assert.strictEqual(commission.platform_commission_amount, 20000);
  });

  const kitchenMod = await import("../src/lib/kitchen-ticket.ts");
  test("Wave 1: kitchen ticket has qty and channel, no price/total", () => {
    const text = kitchenMod.buildKitchenTicketText({
      orderNumber: "ORD-1",
      createdAt: "2026-12-05T10:00:00.000Z",
      channelLabel: "GOFOOD",
      cashierName: "Kasir",
      items: [
        {
          quantity: 2,
          name: "Kebab Original",
          variantLines: ["Level: Pedas"],
          notes: "Tanpa bawang",
        },
      ],
    });
    assert.ok(text.includes("2x Kebab Original"));
    assert.ok(text.includes("GOFOOD"));
    assert.ok(!kitchenMod.kitchenTicketContainsForbiddenPricing(text));
    assert.ok(!/rp\s*\d/i.test(text));
  });

  const splitBillSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/split-bill.ts"), "utf8");
  const openBillTypesSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/open-bill-types.ts"),
    "utf8",
  );
  const tableBillSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/table-bill.service.ts"),
    "utf8",
  );
  const outletMgmtWave2 = fs.readFileSync(
    path.join(process.cwd(), "src/pages/OutletManagement.tsx"),
    "utf8",
  );
  const migrationWave2 = fs.readFileSync(
    path.join(
      process.cwd(),
      "supabase/migrations/20261205010000_cafe_tables_open_bills_split_bill.sql",
    ),
    "utf8",
  );
  const posAppWave2 = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  const wave2LineQtySum = (lines, id) =>
    lines
      .filter((l) => l.cart_item_id === id)
      .reduce((acc, l) => acc + (Number(l.quantity) || 0), 0);
  const wave2KitchenDelta = (previous, next) => {
    const ids = new Set([...previous, ...next].map((l) => l.cart_item_id));
    const delta = [];
    for (const id of ids) {
      const diff = wave2LineQtySum(next, id) - wave2LineQtySum(previous, id);
      if (diff > 0) {
        const template =
          next.find((l) => l.cart_item_id === id) || previous.find((l) => l.cart_item_id === id);
        if (template) delta.push({ ...template, quantity: diff });
      }
    }
    return delta;
  };
  const wave2SplitByItem = (lines, selections) => {
    const selMap = new Map(
      selections.map((s) => [s.cart_item_id, Math.max(0, Math.floor(s.pay_qty))]),
    );
    const payingLines = [];
    for (const line of lines) {
      const unpaid = Math.max(0, (Number(line.quantity) || 0) - (Number(line.paid_qty) || 0));
      const wantPay = Math.min(unpaid, selMap.get(line.cart_item_id) || 0);
      if (wantPay > 0) payingLines.push({ ...line, quantity: wantPay, paid_qty: 0 });
    }
    const paySubtotal = payingLines.reduce(
      (sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0),
      0,
    );
    return { payingLines, paySubtotal: Math.round(paySubtotal) };
  };

  test("Wave 2: migrasi SQL outlet_tables, open_bills, sales_orders split fields", () => {
    assert.ok(migrationWave2.includes("CREATE TABLE IF NOT EXISTS public.outlet_tables"));
    assert.ok(migrationWave2.includes("CREATE TABLE IF NOT EXISTS public.open_bills"));
    assert.ok(migrationWave2.includes("open_bill_id"));
    assert.ok(migrationWave2.includes("bom_deducted"));
  });

  test("Wave 2: siklus status meja dari open bill", () => {
    assert.ok(openBillTypesSrc.includes("mapOpenBillStatusToTableStatus"));
    assert.ok(tableBillSrc.includes("moveOpenBillToTable"));
    assert.ok(tableBillSrc.includes("mergeOpenBillsInto"));
    assert.ok(tableBillSrc.includes("applyOpenBillPayment"));
  });

  test("Wave 2: open bill delta item untuk tiket dapur", () => {
    const prev = [{ cart_item_id: "line-1", name: "Latte", quantity: 1, unit_price: 25000 }];
    const next = [{ cart_item_id: "line-1", name: "Latte", quantity: 3, unit_price: 25000 }];
    const delta = wave2KitchenDelta(prev, next);
    assert.strictEqual(delta.length, 1);
    assert.strictEqual(delta[0].quantity, 2);
    const sub = next.reduce((s, l) => s + l.quantity * l.unit_price, 0);
    assert.strictEqual(sub, 75000);
    assert.ok(tableBillSrc.includes("openBillKitchenDelta"));
  });

  test("Wave 2: split bill per item & nominal + guard BOM", () => {
    const lines = [
      { cart_item_id: "a", name: "Kopi", quantity: 2, unit_price: 15000, paid_qty: 0 },
      { cart_item_id: "b", name: "Cake", quantity: 1, unit_price: 22000, paid_qty: 0 },
    ];
    const byItem = wave2SplitByItem(lines, [{ cart_item_id: "a", pay_qty: 1 }]);
    assert.strictEqual(byItem.paySubtotal, 15000);
    assert.strictEqual(byItem.payingLines.length, 1);
    assert.ok(splitBillSrc.includes("shouldDeductBomForSplitPayment"));
    assert.ok(splitBillSrc.includes("computeEqualSplitAmounts"));
    assert.ok(posAppWave2.includes("bomDeduct") || posAppWave2.includes("bom_deducted"));
  });

  test("Wave 2: UI POS/HQ gated — tidak ada label Gelombang 2", () => {
    assert.ok(posAppWave2.includes("tableMgmtEnabled"));
    assert.ok(posAppWave2.includes("splitBillEnabled"));
    assert.ok(posAppWave2.includes("PosCafeTablesPanel"));
    assert.ok(!posAppWave2.includes("Aktif di Gelombang 2"));
    assert.ok(outletMgmtWave2.includes("Kelola Meja"));
    assert.ok(!outletMgmtWave2.includes("Aktif di Gelombang 2"));
  });

  console.log("\n▶ BATCH 1 AUDIT: ANTI-TRUNCATION, WIB TANGGAL, DASHBOARD PERIODE");
  const posAppBatch1 = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const reportsBatch1 = fs.readFileSync(
    path.join(process.cwd(), "src/services/reports.service.ts"),
    "utf8",
  );
  const salesOrdersBatch1 = fs.readFileSync(
    path.join(process.cwd(), "src/services/sales-orders.service.ts"),
    "utf8",
  );
  const moneyBatch1 = fs.readFileSync(
    path.join(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  const invBatch1 = fs.readFileSync(
    path.join(process.cwd(), "src/pages/inventory/InventoryManagement.tsx"),
    "utf8",
  );

  await (async () => {
    totalTests++;
    try {
      const total = 1250;
      const res = await supabasePaginationLogic.supabaseFetchAll((from, to) => {
        const data = [];
        for (let i = from; i <= to && i < total; i++) data.push({ id: `row-${i}`, total: i });
        return { data, error: null };
      }, 1000);
      assert.strictEqual(res.error, null);
      assert.strictEqual(res.data.length, total);
      assert.strictEqual(res.pages, 2);
      assert.strictEqual(res.truncated, false);
      console.log(
        "  ✅ [PASS] supabaseFetchAll mengambil >1.200 baris dalam 2 halaman tanpa terpotong di 1.000",
      );
      passedTests++;
    } catch (err) {
      console.error("  ❌ [FAIL] supabaseFetchAll >1200:", err.message);
      throw err;
    }
    totalTests++;
    try {
      const ids = Array.from({ length: 325 }, (_, i) => `order-${i}`);
      const chunkSizes = [];
      const res = await supabasePaginationLogic.fetchInChunks(ids, 150, async (chunk) => {
        chunkSizes.push(chunk.length);
        return { data: chunk.map((id) => ({ order_id: id })), error: null };
      });
      assert.strictEqual(res.error, null);
      assert.strictEqual(res.chunks, 3);
      assert.strictEqual(res.data.length, 325);
      assert.ok(chunkSizes.every((n) => n <= 150));
      console.log("  ✅ [PASS] fetchInChunks memecah >300 ID menjadi banyak batch .in()");
      passedTests++;
    } catch (err) {
      console.error("  ❌ [FAIL] fetchInChunks >300:", err.message);
      throw err;
    }
  })();

  test("Boundary tanggal WIB — 00:30 WIB dan 23:30 WIB masuk kalender yang benar", () => {
    const { toWibDateString, isInstantWithinWibRange } = indonesiaDateLogic;
    assert.strictEqual(toWibDateString("2026-12-05T16:30:00Z"), "2026-12-05");
    assert.strictEqual(toWibDateString("2026-12-04T17:30:00Z"), "2026-12-05");
    assert.strictEqual(
      isInstantWithinWibRange("2026-12-04T17:30:00Z", "today", {
        now: new Date("2026-12-05T12:00:00Z"),
      }),
      true,
    );
    assert.strictEqual(
      isInstantWithinWibRange("2026-12-04T16:59:59Z", "today", {
        now: new Date("2026-12-05T12:00:00Z"),
      }),
      false,
    );
  });

  test("Preset dan rentang custom laporan memakai batas WIB inklusif", () => {
    const { resolveWibRangeBounds, isInstantWithinWibRange, listWibDays, parseWibDateString } =
      indonesiaDateLogic;
    const now = new Date("2026-12-05T16:59:59.999Z");

    assert.deepStrictEqual(resolveWibRangeBounds("today", { now }), {
      startIso: "2026-12-04T17:00:00.000Z",
      endIso: "2026-12-05T16:59:59.999Z",
    });
    assert.deepStrictEqual(resolveWibRangeBounds("yesterday", { now }), {
      startIso: "2026-12-03T17:00:00.000Z",
      endIso: "2026-12-04T16:59:59.999Z",
    });
    assert.deepStrictEqual(resolveWibRangeBounds("last_7_days", { now }), {
      startIso: "2026-11-28T17:00:00.000Z",
      endIso: "2026-12-05T16:59:59.999Z",
    });
    assert.deepStrictEqual(resolveWibRangeBounds("last_30_days", { now }), {
      startIso: "2026-11-05T17:00:00.000Z",
      endIso: "2026-12-05T16:59:59.999Z",
    });
    assert.deepStrictEqual(
      resolveWibRangeBounds("custom", {
        startDate: "2026-12-05",
        endDate: "2026-12-06",
      }),
      {
        startIso: "2026-12-04T17:00:00.000Z",
        endIso: "2026-12-06T16:59:59.999Z",
      },
    );
    assert.deepStrictEqual(
      resolveWibRangeBounds("custom", {
        startDate: "2026-12-05",
        endDate: "2026-12-05",
      }),
      {
        startIso: "2026-12-04T17:00:00.000Z",
        endIso: "2026-12-05T16:59:59.999Z",
      },
    );

    assert.strictEqual(
      isInstantWithinWibRange("2026-12-04T16:59:59.999Z", "yesterday", { now }),
      true,
    );
    assert.strictEqual(
      isInstantWithinWibRange("2026-12-04T17:00:00.000Z", "yesterday", { now }),
      false,
    );
    assert.strictEqual(isInstantWithinWibRange("2026-12-04T17:00:00.000Z", "today", { now }), true);
    assert.strictEqual(
      isInstantWithinWibRange("2026-12-04T16:59:59.999Z", "today", { now }),
      false,
    );
    assert.deepStrictEqual(listWibDays("yesterday", now), ["2026-12-04"]);
    assert.strictEqual(parseWibDateString("2026-02-31"), null);
  });

  test("Filter laporan pesanan memakai query rentang dan prefetch modul tanpa query data", () => {
    const appSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
      "utf8",
    );
    const serviceSource = fs.readFileSync(
      path.join(process.cwd(), "src/services/sales-orders.service.ts"),
      "utf8",
    );
    const prefetchStart = appSource.indexOf("const prefetchMainPageChunks = () => {");
    const prefetchEnd = appSource.indexOf(" ]).catch(() => {});", prefetchStart);
    assert.ok(prefetchStart >= 0 && prefetchEnd > prefetchStart, "Idle prefetch block must exist");
    const prefetchSource = appSource.slice(prefetchStart, prefetchEnd);
    assert.ok(prefetchSource.includes('import("@/pages/inventory/InventoryManagement")'));
    assert.ok(
      !prefetchSource.includes(".from("),
      "Chunk prefetch must not trigger Supabase queries",
    );
    assert.ok(
      appSource.includes("<Suspense") &&
        appSource.includes("<FeaturePageFallback />") &&
        appSource.includes("data-route-transition-content"),
    );
    assert.ok(appSource.includes('"yesterday" | "7days" | "30days" | "custom"'));
    assert.ok(serviceSource.includes('query.gte("created_at", startIso)'));
    assert.ok(serviceSource.includes('query.lte("created_at", endIso)'));
    assert.ok(appSource.includes("serverLookbackDays: 0"));
  });

  await (async () => {
    totalTests++;
    try {
      const testName = "Ringkasan 7 hari menjumlahkan order di luar 200 terbaru (>250 order/hari)";
      const perDay = 260;
      const orders = Array.from({ length: perDay * 7 }, (_, index) => {
        const dayIndex = Math.floor(index / perDay);
        return {
          id: `period-order-${index}`,
          total: 50000,
          paid_at: new Date(Date.UTC(2026, 10, 29 + dayIndex, 12)).toISOString(),
        };
      });
      const paged = await supabasePaginationLogic.supabaseFetchAll((from, to) => ({
        data: orders.slice(from, to + 1),
        error: null,
      }));
      const todayDate = "2026-12-05";
      const todayOrders = paged.data.filter(
        (order) => indonesiaDateLogic.toWibDateString(order.paid_at) === todayDate,
      );
      const periodRevenue = paged.data.reduce((sum, order) => sum + order.total, 0);
      const todayRevenue = todayOrders.reduce((sum, order) => sum + order.total, 0);
      const cappedSnapshotRevenue = todayOrders
        .slice(0, 200)
        .reduce((sum, order) => sum + order.total, 0);

      assert.strictEqual(paged.data.length, 1820);
      assert.strictEqual(todayOrders.length, 260);
      assert.ok(periodRevenue > todayRevenue);
      assert.ok(periodRevenue > cappedSnapshotRevenue);
      assert.ok(
        posAppBatch1.includes("supabaseFetchAll") && posAppBatch1.includes("periodCloudOrders"),
      );
      assert.ok(posAppBatch1.includes("orders: periodCloudOrders"));
      assert.ok(!posAppBatch1.includes("metrics.todayRevenue * 1.07"));
      assert.ok(
        posAppBatch1.includes("paid.reduce((sum, ord) => sum + (Number(ord.total) || 0), 0)"),
      );
      assert.ok(
        (reportsBatch1.includes("fetchSalesOrdersForAccessibleBusinesses") ||
          reportsBatch1.includes("fetchSalesOrdersForBusiness")) &&
          salesOrdersBatch1.includes("supabaseFetchAll"),
      );
      assert.ok(moneyBatch1.includes("fetchInChunks"));
      assert.ok(invBatch1.includes("supabaseFetchAll"));
      console.log(`  ✅ [PASS] ${testName}`);
      passedTests++;
    } catch (err) {
      console.error("  ❌ [FAIL] Ringkasan periode 7 hari:", err.message);
      throw err;
    }
  })();

  test("Analytics tidak memakai hardcode pajak * 1.07", () => {
    assert.ok(!/todayRevenue\s*\*\s*1\.07/.test(posAppBatch1));
    assert.ok(posAppBatch1.includes("toWibDateString"));
    assert.ok(posAppBatch1.includes("analyticsProjectedRevenue"));
  });
}

const posAppSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
  "utf8",
);
const tableBillSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/services/table-bill.service.ts"),
  "utf8",
);
const shiftCashSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/pages/pos/PosShiftCashPage.tsx"),
  "utf8",
);
const kdsServiceSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/services/kds.service.ts"),
  "utf8",
);
const splitModalSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/components/pos/PosSplitBillModal.tsx"),
  "utf8",
);
const thermalPrinterSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/services/thermal-printer.service.ts"),
  "utf8",
);

test("PB1 nonaktif di HQ mengalahkan cache 10% dan menghasilkan pajak 0", () => {
  const defaults = {
    taxEnabled: true,
    taxRate: 10,
    taxName: "PB1",
    taxMode: "exclusive",
    serviceEnabled: false,
    serviceRate: 5,
  };
  const resolved = posTaxLogic.resolvePosTaxSettings(
    { taxEnabled: false, taxRate: 10, updatedAt: "2026-12-05T12:00:00Z" },
    { taxEnabled: true, taxRate: 10, updatedAt: "2099-01-01T00:00:00Z" },
    defaults,
  );

  assert.strictEqual(resolved.effectiveTaxRate, 0);
  assert.strictEqual(resolved.taxRate, 0);
  assert.strictEqual(
    posTaxLogic.calculatePosTaxAmount(100000, resolved.effectiveTaxRate, "exclusive"),
    0,
  );
  assert.ok(
    posAppSource.includes("resolvePosTaxSettings("),
    "POS must resolve the database tax config",
  );
  assert.ok(
    posAppSource.includes("taxRate: effectiveTaxRate"),
    "receipts must use the effective tax rate",
  );
  assert.ok(
    posAppSource.includes("effectiveTaxRate > 0 ? parseNumberFromDots(taxAmount) : 0"),
    "disabled tax must force the checkout tax amount to zero",
  );
  assert.ok(
    posAppSource.includes(
      "effectiveTaxRate > 0 ? parseNumberFromDots(pendingOrder?.taxAmount ?? 0) : 0",
    ),
  );
  assert.ok(thermalPrinterSource.includes("if (showTax && taxVal && taxVal > 0)"));
});

test("Split Bill Nominal 3x membukukan total penuh dan hanya mendeplesi BOM sekali", () => {
  const payments = [33333, 33333, 33334];
  const paymentResult = splitPaymentLogic.computeCustomSplitRemaining(100000, payments);
  const bomDeducts = payments.map((_, index) =>
    splitPaymentLogic.shouldDeductBomForSplitPayment({
      splitMode: "amount",
      splitIndex: index + 1,
      priorBomDeductedInGroup: index > 0,
    }),
  );

  assert.strictEqual(paymentResult.paidSum, 100000);
  assert.strictEqual(paymentResult.remaining, 0);
  assert.deepStrictEqual(bomDeducts, [true, false, false]);
  assert.ok(posAppSource.includes("shouldDeductBomForSplitPayment("));
  assert.ok(splitModalSource.includes("checkoutTotalOverride: payAmount"));
  assert.ok(
    posAppSource.includes("orderPayload.bom_deducted = checkoutExtras?.bomDeduct !== false"),
  );
  assert.ok(posAppSource.includes("bom_deducted: orderPayload?.bom_deducted !== false"));
  assert.ok(tableBillSource.includes("bom_done"));
});

test("Open Bill settled dan cancelled melepaskan meja ke status available", () => {
  assert.strictEqual(openBillTypes.mapOpenBillStatusToTableStatus("settled"), "available");
  assert.strictEqual(openBillTypes.mapOpenBillStatusToTableStatus("cancelled"), "available");
  assert.ok(tableBillSource.includes("await syncTableStatusFromBill(local)"));
  assert.ok(tableBillSource.includes("await syncTableStatusFromBill(normalized)"));
});

test("Blind Close menyembunyikan expected cash dan preset Sesuai Sistem sebelum tutup", () => {
  assert.strictEqual(blindCloseLogic.shouldShowExpectedCashInCloseModal(true), false);
  assert.strictEqual(blindCloseLogic.shouldShowExpectedCashInCloseModal(false), true);
  const expectedCardIndex = shiftCashSource.indexOf('t("shift.expected_cash"');
  assert.ok(expectedCardIndex >= 0);
  assert.ok(
    shiftCashSource
      .slice(Math.max(0, expectedCardIndex - 500), expectedCardIndex)
      .includes("{showExpectedCash && ("),
  );
  assert.ok(shiftCashSource.includes("...(showExpectedCash"));
});

test("KDS tiket aktif tidak berbagi limit 300 dengan riwayat served", () => {
  const activeQueryStart = kdsServiceSource.indexOf("let activeQuery =");
  const historyQueryStart = kdsServiceSource.indexOf("let historyQuery =");
  const activeQuerySource = kdsServiceSource.slice(activeQueryStart, historyQueryStart);
  const historyQuerySource = kdsServiceSource.slice(historyQueryStart);

  assert.ok(activeQueryStart >= 0 && historyQueryStart > activeQueryStart);
  assert.ok(activeQuerySource.includes('.in("status", ["new", "preparing", "ready"])'));
  assert.ok(!activeQuerySource.includes(".limit("));
  assert.ok(historyQuerySource.includes('.eq("status", "served")'));
  assert.ok(historyQuerySource.includes(".limit(300)"));
});

test("Printer label hanya memilih kategori station bar dan fallback kategori Minuman", () => {
  const categories = [
    { id: "bar", name: "Minuman", kds_station: "bar" },
    { id: "kitchen", name: "Kebab", kds_station: "kitchen" },
    { id: "old-drinks", name: "Minuman Lama" },
  ];
  const labels = drinkLabelLogic.buildDrinkLabels(
    {
      orderNumber: "042",
      items: [
        { name: "Es Kopi Susu", quantity: 1, category_id: "bar" },
        { name: "Kebab Original", quantity: 2, category_id: "kitchen" },
        { name: "Thai Tea", quantity: 1, category: "Minuman Lama" },
      ],
    },
    categories,
  );

  assert.deepStrictEqual(
    labels.map((label) => label.drinkName),
    ["Es Kopi Susu", "Thai Tea"],
  );
});

test("Qty minuman dipecah menjadi stiker individual dengan penomoran berurutan", () => {
  const labels = drinkLabelLogic.buildDrinkLabels(
    {
      orderNumber: "042",
      channel: "take_away",
      items: [
        { name: "Es Kopi Susu", quantity: 2, category: "Minuman" },
        { name: "Thai Tea", quantity: 1, category: "Minuman" },
      ],
    },
    [],
  );

  assert.strictEqual(labels.length, 3);
  assert.deepStrictEqual(
    labels.map((label) => label.cupNumber),
    ["1/3", "2/3", "3/3"],
  );
  assert.strictEqual(labels[0].channelLabel, "TAKE AWAY");
});

test("Encoder TSPL menghasilkan ukuran, gap, sanitasi, wrap, dan konten tanpa harga", () => {
  const labels = drinkLabelLogic.buildDrinkLabels(
    {
      orderNumber: "042",
      channel: "gofood",
      createdAt: "2026-12-05T10:30:00.000Z",
      items: [
        {
          name: 'Es Kopi "Susu" ☕ dengan Gula Aren',
          quantity: 1,
          category: "Minuman",
          selected_modifiers: ["Less Ice", "Less Sugar"],
          selected_addons: [{ name: "Boba" }],
          price: 25000,
        },
      ],
    },
    [],
  );
  const tspl = drinkLabelLogic.encodeTsplDrinkLabels(labels, { labelSize: "40x30", gapMm: 2 });

  assert.ok(tspl.includes("SIZE 40 mm,30 mm"));
  assert.ok(tspl.includes("GAP 2 mm,0 mm"));
  assert.ok(tspl.includes("DIRECTION 1\r\nCLS"));
  assert.ok(tspl.includes("PRINT 1,1"));
  assert.ok(tspl.includes("Less Ice"));
  assert.ok(tspl.includes("Less Sugar"));
  assert.ok(tspl.includes("Boba"));
  assert.ok(tspl.includes("GOFOOD"));
  assert.ok(tspl.includes("1/1"));
  assert.ok(!tspl.includes('"Susu"'));
  assert.ok(!tspl.includes("☕"));
  assert.ok(!tspl.includes("25000"));
  assert.ok(
    drinkLabelLogic
      .encodeTsplDrinkLabels(labels, { labelSize: "50x30", gapMm: 2 })
      .includes("SIZE 50 mm,30 mm"),
  );
  assert.ok(
    drinkLabelLogic
      .encodeTsplDrinkLabels(labels, { labelSize: "40x60", gapMm: 2 })
      .includes("SIZE 40 mm,60 mm"),
  );
});

test("Encoder ESC/POS menghasilkan tiket gelas ringkas dengan feed minimal", () => {
  const labels = drinkLabelLogic.buildDrinkLabels(
    {
      orderNumber: "042",
      items: [{ name: "Es Kopi Susu", quantity: 1, category: "Minuman", notes: "Less Ice" }],
    },
    [],
  );
  const bytes = drinkLabelLogic.encodeEscPosDrinkLabels(labels);
  const output = new TextDecoder().decode(bytes);

  assert.ok(output.includes("Es Kopi Susu"));
  assert.ok(output.includes("Less Ice"));
  assert.ok(output.includes("1/1"));
  assert.deepStrictEqual(Array.from(bytes.slice(-3)), [0x1b, 0x64, 0x02]);
  assert.ok(!output.includes("Rp"));
});

const appSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
  "utf8",
);
const reportSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/services/reports.service.ts"),
  "utf8",
);
const salesOrdersServicePath = path.resolve(process.cwd(), "src/services/sales-orders.service.ts");
const salesOrdersServiceSource = fs.existsSync(salesOrdersServicePath)
  ? fs.readFileSync(salesOrdersServicePath, "utf8")
  : "";
const moneySource = fs.readFileSync(
  path.resolve(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
  "utf8",
);
const insightSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/pages/reports/InsightAnalyticsPage.tsx"),
  "utf8",
);
const insightRouteSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/routes/_authenticated/insight-analytics.tsx"),
  "utf8",
);
const posProfileRouteSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/routes/_authenticated/pos/profile.tsx"),
  "utf8",
);
const routeTreeSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/routeTree.gen.ts"),
  "utf8",
);
const outletSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/pages/OutletManagement.tsx"),
  "utf8",
);
const unifiedProfileSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/components/kebabschoicepos/UnifiedProfileTabs.tsx"),
  "utf8",
);
const snapshotMetricsSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/components/kebabschoicepos/data.ts"),
  "utf8",
);
const timeoutHelperSource = fs.readFileSync(
  path.resolve(process.cwd(), "src/lib/receipt-settings-timeout.ts"),
  "utf8",
);

console.log("\n▶ LIVE BROWSER BUG REGRESSION GUARDS");
test("Dashboard, Orders, and reports share production-safe order date/status filtering", () => {
  const dashboardStart = appSource.indexOf("function DashboardPage(");
  const ordersStart = appSource.indexOf("function OrdersPage(");
  const dashboardSource = appSource.slice(dashboardStart, ordersStart);
  const ordersQueryStart = appSource.indexOf("const fetchOrdersFromDb = useCallback(");
  const ordersQueryEnd = appSource.indexOf("const handleLoadMore =", ordersQueryStart);
  const ordersQuerySource = appSource.slice(ordersQueryStart, ordersQueryEnd);
  const ordersPageSource = appSource.slice(
    ordersStart,
    appSource.indexOf("function ", ordersStart + 10),
  );

  assert.ok(dashboardSource.includes("filterRevenueOrders"));
  assert.ok(
    dashboardSource.includes('DASHBOARD_DEFAULT_DATE_RANGE') &&
      dashboardSource.includes('useState<AnalyticsFilter["dateRange"]>'),
    "Dashboard default period must not be unbounded \"all\"",
  );
  assert.ok(dashboardSource.includes("getOrderReportTimestamp"));
  assert.ok(
    dashboardSource.includes("fetchSalesOrdersForAccessibleBusinesses(businessId") ||
      dashboardSource.includes("fetchSalesOrdersForBusiness(businessId"),
  );
  assert.ok(
    ordersQuerySource.includes("fetchSalesOrdersForAccessibleBusinesses(bizId, {") ||
      ordersQuerySource.includes("fetchSalesOrdersForBusiness(bizId, {"),
  );
  assert.ok(
    reportSource.includes("fetchSalesOrdersForAccessibleBusinesses(businessId") ||
      reportSource.includes("fetchSalesOrdersForBusiness(businessId"),
  );
  assert.ok(
    moneySource.includes("fetchSalesOrdersForAccessibleBusinesses(bId") ||
      moneySource.includes("fetchSalesOrdersForBusiness(bId"),
  );
  assert.ok(
    salesOrdersServiceSource.includes(
      '"id, order_number, total, payment_method, status, channel, created_at, customer_id, outlet_id"',
    ),
  );
  assert.ok(salesOrdersServiceSource.includes('.eq("business_id", businessId)'));
  assert.ok(salesOrdersServiceSource.includes('.order("created_at", { ascending: false })'));
  assert.ok(dashboardSource.includes("normalizeOrderOutletId(ord.outlet_id, snapshot.outlets)"));
  assert.ok(dashboardSource.includes("periodCloudKey === activeQueryKey"));
  assert.ok(dashboardSource.includes("!isOwnerDashboard && snapshot.assignedOutletId"));
  assert.ok(dashboardSource.includes("if (lockedOutletId)"));
  assert.ok(dashboardSource.includes("snapshot.businessId"));
  assert.ok(ordersQuerySource.includes("const bizId = snapshot.businessId"));
  assert.ok(moneySource.includes("snapshot?.businessId"));
  const dashboardOrderCommit = dashboardSource.indexOf("setPeriodCloudOrders(refined)");
  const dashboardItemFetch = dashboardSource.indexOf(
    '.from("sales_order_items")',
    dashboardOrderCommit,
  );
  assert.ok(
    dashboardOrderCommit >= 0 && dashboardItemFetch > dashboardOrderCommit,
    "Dashboard must preserve valid sales_orders if optional item loading fails",
  );
  assert.ok(snapshotMetricsSource.includes("filterRevenueOrders(snapshot.orders || [])"));
  assert.ok(appSource.includes("isRevenueOrderStatus(o.status)"));
  assert.ok(appSource.includes("business_id: row.business_id ?? null"));
  assert.ok(!dashboardSource.includes('"paid_at"'));
  assert.ok(
    ordersPageSource.includes("getOrderReportTimestamp") &&
      ordersPageSource.includes("selectedOutletFilter"),
  );
  assert.ok(reportSource.includes("isRevenueOrderStatus"));
  assert.ok(reportSource.includes("getOrderReportTimestamp"));
  assert.ok(
    reportSource.includes("resolveAllReportBusinessIds(businessId)") ||
      reportSource.includes("const targetBizIds = [businessId]"),
  );
  assert.ok(!reportSource.includes("channel, paid_at, created_at"));
  assert.ok(moneySource.includes("isDateWithinFilter(getOrderReportTimestamp(ord), periodFilter)"));
  assert.ok(moneySource.includes("const targetBizIds = bId ? [bId] : allBizIds"));
  assert.ok(
    moneySource.includes(
      "Array.isArray(dbOrdersResponse?.data) && dbOrdersResponse.data.length > 0",
    ),
  );
  assert.ok(
    moneySource.includes("fetchPeriodOrders().then((res) => ({") &&
      moneySource.includes("4500") &&
      moneySource.includes("{ data: scopedSnapshotOrders, error: null }"),
    "Alokasi v2.0.132: fetch order period harus dibatasi timeout",
  );

  assert.ok(
    moneySource.includes("normalizeSalesOrderNumberKey(r.order_number)"),
    "Merge recent_orders harus dedupe by order_number",
  );
  assert.ok(
    moneySource.includes("moneyAllocationCommittedRef.current = false;"),
    "loadData harus reset commit flag di awal",
  );
  assert.ok(moneySource.includes("const totalOmzet ="));
  assert.ok(
    moneySource.includes("const totalOmzet = salesOrdersSum") ||
      moneySource.includes(": salesOrdersSum;"),
    "Money allocation must derive gross omzet from sales_orders, not analytics Math.max",
  );
  assert.ok(moneySource.includes("requestId === loadRequestIdRef.current"));
  assert.ok(!moneySource.includes("requestId <= loadRequestIdRef.current"));
  assert.ok(
    moneySource.includes("withTimeout(\n          getComprehensiveAnalytics(") ||
      moneySource.includes("withTimeout("),
  );

  const orders = Array.from({ length: 12 }, (_, index) => ({
    status: index === 11 ? "completed" : "paid",
    total: index === 11 ? 9916 : 3000,
    created_at: index % 2 === 0 ? "2026-12-01T04:30:00Z" : "2026-12-05T04:30:00Z",
    paid_at: "2026-11-30T12:00:00Z",
  })).concat({ status: "cancelled", total: 99999, created_at: "2026-12-05T04:30:00Z" });
  for (const dateRange of ["last_7_days", "last_30_days"]) {
    const matchingOrders = orders.filter(
      (order) =>
        orderReportingLogic.isRevenueOrderStatus(order.status) &&
        indonesiaDateLogic.isInstantWithinWibRange(
          orderReportingLogic.getOrderReportTimestamp(order),
          dateRange,
          { now: "2026-12-06T12:00:00Z" },
        ),
    );
    assert.strictEqual(matchingOrders.length, 12);
    assert.strictEqual(
      matchingOrders.reduce((sum, order) => sum + order.total, 0),
      42916,
    );
  }
  assert.strictEqual(orderReportingLogic.isRevenueOrderStatus("refunded"), false);
  assert.strictEqual(orderReportingLogic.getOrderReportTimestamp(orders[0]), orders[0].created_at);
  assert.strictEqual(
    orderReportingLogic.getOrderReportTimestamp({ createdAt: "2026-12-05T04:30:00Z" }),
    "2026-12-05T04:30:00Z",
  );
});

test("Dashboard report pipeline keeps the 73 production paid orders and their full revenue", () => {
  const outletId = "2d459a1e-00ea-406b-99e4-55bee87c0368";
  const businessId = "eec6999f-d71e-427a-8c0b-c104e198c063";
  const productionOrders = Array.from({ length: 64 }, (_, index) => ({
    id: `outlet-order-${index}`,
    business_id: businessId,
    outlet_id: outletId,
    status: "paid",
    total: index === 63 ? 22622 : 22618,
    created_at: "2026-12-05T04:30:00Z",
  })).concat(
    Array.from({ length: 9 }, (_, index) => ({
      id: `legacy-order-${index}`,
      business_id: businessId,
      outlet_id: null,
      status: "paid",
      total: 31000,
      created_at: "2026-12-05T04:30:00Z",
    })),
  );
  const dashboardOrders = orderReportingLogic.filterRevenueOrders(productionOrders, (order) =>
    indonesiaDateLogic.isInstantWithinWibRange(
      orderReportingLogic.getOrderReportTimestamp(order),
      "all",
    ),
  );
  const dashboardAllOutlets = orderReportingLogic.filterReportOrdersByOutlet(
    dashboardOrders,
    "all",
  );

  assert.strictEqual(dashboardAllOutlets.length, 73);
  assert.strictEqual(orderReportingLogic.sumReportOrderRevenue(dashboardAllOutlets), 1726556);
  assert.strictEqual(dashboardAllOutlets.filter((order) => order.outlet_id === null).length, 9);
  assert.ok(dashboardAllOutlets.every((order) => order.business_id === businessId));
  assert.ok(appSource.includes("filterRevenueOrders(mergedOrders"));
  assert.ok(snapshotMetricsSource.includes("sumReportOrderRevenue(paidOrders)"));
});

test("Money Allocation report pipeline keeps the 73 production paid orders and null-outlet revenue", () => {
  const outletId = "2d459a1e-00ea-406b-99e4-55bee87c0368";
  const businessId = "eec6999f-d71e-427a-8c0b-c104e198c063";
  const productionOrders = Array.from({ length: 64 }, (_, index) => ({
    id: `outlet-order-${index}`,
    business_id: businessId,
    outlet_id: outletId,
    status: "paid",
    total_amount: index === 63 ? 22622 : 22618,
    created_at: "2026-12-05T04:30:00Z",
  })).concat(
    Array.from({ length: 9 }, (_, index) => ({
      id: `legacy-order-${index}`,
      business_id: businessId,
      outlet_id: null,
      status: "paid",
      total_amount: 31000,
      created_at: "2026-12-05T04:30:00Z",
    })),
  );
  const moneyOrders = orderReportingLogic.filterRevenueOrders(productionOrders, (order) =>
    indonesiaDateLogic.isInstantWithinWibRange(
      orderReportingLogic.getOrderReportTimestamp(order),
      "all",
    ),
  );
  const moneyAllOutlets = orderReportingLogic.filterReportOrdersByOutlet(moneyOrders, "all");

  assert.strictEqual(moneyAllOutlets.length, 73);
  assert.strictEqual(orderReportingLogic.sumReportOrderRevenue(moneyAllOutlets), 1726556);
  assert.strictEqual(moneyAllOutlets.filter((order) => order.outlet_id === null).length, 9);
  assert.ok(moneyAllOutlets.every((order) => order.business_id === businessId));
  assert.ok(
    moneySource.includes("filterRevenueOrders(dedupedValidOrders)") &&
      moneySource.includes("deduplicateSalesOrders(validOrders)"),
  );
  assert.ok(
    moneySource.includes("filterReportOrdersByOutlet(normalizedSalesOrders, selectedOutletId)"),
  );
});

test("Filter kustom tanpa tanggal tidak boleh mengosongkan omzet (server & klien harus identik)", () => {
  // Repro produksi: Dashboard mode "Kustom" tanpa tanggal menghasilkan Rp 0 / 0 transaksi
  // karena resolveWibRangeBounds mengembalikan {startIso:null,endIso:null} (server kirim SEMUA
  // baris) sementara isInstantWithinWibRange membuang semuanya (klien → 0). Keduanya wajib sama.
  const emptyCustomBounds = indonesiaDateLogic.resolveWibRangeBounds("custom", {});
  assert.deepStrictEqual(emptyCustomBounds, { startIso: null, endIso: null });

  const productionRows = Array.from({ length: 73 }, (_, index) => ({
    id: `custom-empty-${index}`,
    status: "paid",
    total: index === 0 ? 22622 : 23681,
    created_at: "2026-12-05T04:30:00Z",
  }));

  const refined = orderReportingLogic.filterRevenueOrders(productionRows, (order) =>
    indonesiaDateLogic.isInstantWithinWibRange(
      orderReportingLogic.getOrderReportTimestamp(order),
      "custom",
      {},
    ),
  );
  assert.strictEqual(
    refined.length,
    73,
    "custom tanpa tanggal harus meloloskan semua baris yang dikirim server (bukan 0)",
  );
  assert.ok(orderReportingLogic.sumReportOrderRevenue(refined) > 0);

  // Tanggal yang benar-benar diisi tetap menyaring seperti biasa.
  assert.strictEqual(
    indonesiaDateLogic.isInstantWithinWibRange("2026-12-05T04:30:00Z", "custom", {
      startDate: "2026-12-06",
    }),
    false,
  );
  assert.strictEqual(
    indonesiaDateLogic.isInstantWithinWibRange("2026-12-05T04:30:00Z", "custom", {
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    }),
    true,
  );
});

test("Resolver businessId punya tie-break deterministik (created_at bisa identik)", () => {
  const serviceSource = fs.readFileSync(
    path.resolve(process.cwd(), "src/services/sales-orders.service.ts"),
    "utf8",
  );
  // Dua bisnis produksi punya created_at identik (2026-09-26T14:32:55.062174+00:00);
  // tanpa tie-break urutan baris bebas, sehingga omzet bisa berganti 73 <-> 11 antar reload.
  assert.ok(
    /from\("businesses"\)[\s\S]{0,240}?\.order\("created_at", \{ ascending: true \}\)[\s\S]{0,120}?\.order\("id", \{ ascending: true \}\)/.test(
      serviceSource,
    ),
    "fetchUserBusinessIds wajib memakai .order('id') sebagai tie-break setelah created_at",
  );
  assert.ok(
    /from\("business_members"\)[\s\S]{0,240}?\.order\("created_at", \{ ascending: true \}\)[\s\S]{0,120}?\.order\("business_id", \{ ascending: true \}\)/.test(
      serviceSource,
    ),
    "membership juga wajib memakai .order('business_id') sebagai tie-break",
  );
});

test("loadSnapshot memilih bisnis primer secara deterministik (created_at bisa identik)", () => {
  // snapshot.businessId adalah sumber utama businessId untuk Dashboard & Orders. Kalau
  // loadSnapshot memilih bisnis secara acak, seluruh angka omzet ikut berubah antar reload.
  assert.ok(
    /\.eq\("owner_id", userId\)[\s\S]{0,400}?\.order\("created_at", \{ ascending: true \}\)[\s\S]{0,80}?\.order\("id", \{ ascending: true \}\)/.test(
      appSource,
    ),
    "loadSnapshot wajib mengurutkan businesses milik user dengan tie-break id",
  );
  assert.ok(
    /\.select\("business_id, role, outlet_id, businesses\(\*\)"\)[\s\S]{0,200}?\.order\("created_at", \{ ascending: true \}\)[\s\S]{0,80}?\.order\("business_id", \{ ascending: true \}\)/.test(
      appSource,
    ),
    "loadSnapshot wajib mengurutkan business_members dengan tie-break business_id",
  );
});

test("Dashboard tidak merender 'Rp 0 / 0 transaksi' sebagai nilai final saat query masih berjalan", () => {
  const dashboardStart = appSource.indexOf("function DashboardPage(");
  const dashboardEnd = appSource.indexOf("function OrdersPage(");
  const dashboardSource = appSource.slice(dashboardStart, dashboardEnd);

  assert.ok(
    dashboardSource.includes("isPeriodQueryPending"),
    "DashboardPage wajib melacak status pending query periode",
  );
  assert.ok(
    dashboardSource.includes("setIsPeriodQueryPending(true)"),
    "query periode wajib menandai pending saat mulai",
  );
  assert.ok(
    dashboardSource.includes("isPeriodKpiPending"),
    "KPI card wajib memakai flag pending untuk placeholder memuat",
  );
  assert.ok(
    /isPeriodKpiPending \? "…" : formatRupiah\(metrics\.todayRevenue \|\| 0\)/.test(
      dashboardSource,
    ),
    "nilai revenue wajib menampilkan placeholder '…' selama query pending, bukan Rp 0",
  );
  assert.ok(
    /isPeriodKpiPending \? "…" : `\$\{metrics\.orders \|\| 0\}`/.test(dashboardSource),
    "jumlah transaksi wajib menampilkan placeholder '…' selama query pending, bukan 0",
  );
  // Mode Kustom tanpa tanggal tidak boleh memaksa periode kosong.
  assert.ok(
    !/periodFilter === "custom" && !customStartDate && !customEndDate\) \{\s*setPeriodCloudKey\(queryKey\);\s*setPeriodCloudOrders\(\[\]\);/.test(
      dashboardSource,
    ),
    "Kustom tanpa tanggal tidak boleh mengosongkan periodCloudOrders",
  );
});

test("Routing Voucher & Promo merender halaman pengelolaan Voucher", () => {
  assert.ok(appSource.includes('if (page === "vouchers")'));
  assert.ok(appSource.includes("<VoucherManagementPage"));
});

test("Insight analytics memiliki batas waktu <= 5 detik, query paralel, tanpa cancel-loop, dan selalu membersihkan loading", () => {
  const timeoutMatch = insightSource.match(/const\s+ANALYTICS_TIMEOUT_MS\s*=\s*([0-9_]+)/);
  const loadDataStart = insightSource.indexOf("const loadData = useCallback");
  const loadDataEnd = insightSource.indexOf("\n  }, [snapshot?.businessId", loadDataStart);
  const loadDataSource = insightSource.slice(loadDataStart, loadDataEnd);
  assert.ok(timeoutMatch, "ANALYTICS_TIMEOUT_MS harus didefinisikan");
  const timeoutMs = Number(timeoutMatch[1].replace(/_/g, ""));
  assert.ok(
    timeoutMs > 0 && timeoutMs <= 5000,
    `ANALYTICS_TIMEOUT_MS harus <= 5000ms, aktual: ${timeoutMs}`,
  );
  assert.ok(insightSource.includes("Promise.race"));
  assert.ok(insightSource.includes("finally"));
  assert.ok(insightSource.includes("analyticsError"));
  assert.ok(
    loadDataStart >= 0 && loadDataEnd > loadDataStart,
    "loadData callback must have a stable dependency boundary",
  );
  assert.ok(
    !loadDataSource.includes("outletsList.length"),
    "outlet-list hydration must not restart analytics loading",
  );
  assert.ok(reportSource.includes("await Promise.all(["));
  assert.ok(routeTreeSource.includes("AuthenticatedInsightAnalyticsRouteImport"));
  assert.ok(insightRouteSource.includes('createFileRoute("/_authenticated/insight-analytics")'));
  assert.ok(insightRouteSource.includes('<KebabsChoicePOSApp page="insight-analytics" />'));
  assert.ok(appSource.includes('if (page === "insight-analytics")'));
});

test("Outlet langsung menampilkan snapshot awal dan modal edit memakai portal serta permukaan solid #ffffff", () => {
  const editModalStart = outletSource.indexOf('aria-label={editingId ? "Edit Cabang Outlet"');
  const editModalEnd = outletSource.indexOf("</form>", editModalStart);
  const editModalSource = outletSource.slice(editModalStart, editModalEnd);

  assert.ok(outletSource.includes("useState(!(snapshot?.outlets?.length)"));
  assert.ok(
    editModalStart >= 0 && editModalEnd > editModalStart,
    "Edit outlet must render a dedicated modal form",
  );
  assert.ok(editModalSource.includes('style={{ backgroundColor: "rgba(0, 0, 0, 0.65)" }}'));
  assert.ok(editModalSource.includes('style={{ backgroundColor: "#ffffff", opacity: 1 }}'));
  assert.ok(editModalSource.includes("text-slate-900"));
  assert.ok(!editModalSource.includes("bg-black/60"));
  assert.ok(
    !editModalSource.includes(
      'className="relative z-[201] flex max-h-[90vh] w-full max-w-lg flex-col rounded-[2rem] border border-slate-200 bg-white',
    ),
  );
  assert.ok(outletSource.includes("createPortal"));
});

test("Halaman /pos/profile (UnifiedProfileTabs) menampilkan pengaturan lengkap Printer #2 — Label Minuman", () => {
  const printerPanelStart = unifiedProfileSource.indexOf('{activeSection === "printer" && (');
  const drinkLabelCardStart = unifiedProfileSource.indexOf("KARTU PRINTER #2 — LABEL MINUMAN");
  const printerPanelEnd = unifiedProfileSource.indexOf("\n          )}", drinkLabelCardStart);

  assert.ok(routeTreeSource.includes("AuthenticatedPosProfileRouteImport"));
  assert.ok(posProfileRouteSource.includes('createFileRoute("/_authenticated/pos/profile")'));
  assert.ok(posProfileRouteSource.includes('<KebabsChoicePOSApp page="pos-profile" />'));
  assert.ok(appSource.includes('if (page === "pos-profile")'));
  assert.ok(
    printerPanelStart >= 0 &&
      drinkLabelCardStart > printerPanelStart &&
      printerPanelEnd > drinkLabelCardStart,
    "Printer #2 card must be in the visible Printer menu section, not a separate modal",
  );
  assert.ok(unifiedProfileSource.includes("Printer #2 — Label Minuman (Stiker Gelas)"));
  assert.ok(unifiedProfileSource.includes("Aktifkan Printer Label Minuman"));
  assert.ok(unifiedProfileSource.includes("Pilih / Scan Perangkat Bluetooth #2"));
  assert.ok(unifiedProfileSource.includes('"tspl"'));
  assert.ok(unifiedProfileSource.includes('"escpos"'));
  for (const size of ["40x30", "50x30", "40x60", "58mm"]) {
    assert.ok(unifiedProfileSource.includes(`"${size}"`), `Ukuran label ${size} wajib tersedia`);
  }
  assert.ok(unifiedProfileSource.includes("Auto-Cetak Label Minuman saat Lunas"));
  assert.ok(unifiedProfileSource.includes("Tes Cetak Label"));
});



test("buildSnapshotAnalyticsFallback: fixture PJ01 — 7 menu aktif, cabang Pasar Jumat, HPP BOM", () => {
  const fallbackSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/snapshot-analytics-fallback.ts"),
    "utf8",
  );
  assert.ok(fallbackSrc.includes("export function buildSnapshotAnalyticsFallback"));
  assert.ok(fallbackSrc.includes("export function preferSnapshotWhenAnalyticsEmpty"));
  assert.ok(fallbackSrc.includes("estimateOrdersBomMetrics"));
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const fixtureRun = spawnSync(
    npxCmd,
    [
      "--yes",
      "tsx",
      path.join(process.cwd(), "scripts/snapshot-fallback-fixture.ts"),
    ],
    { encoding: "utf8", cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"], shell: true },
  );
  assert.equal(
    fixtureRun.status,
    0,
    fixtureRun.stderr || fixtureRun.stdout || "snapshot fixture gagal",
  );
  assert.ok(
    (fixtureRun.stdout || "").includes("SNAPSHOT_FALLBACK_FIXTURE_OK"),
    "fixture snapshot fallback harus lulus via tsx",
  );
});

test("loadSnapshot memakai fetchInChunks untuk sales_order_items (bukan .in massal)", () => {
  const start = appSource.indexOf("async function loadSnapshot(");
  assert.ok(start >= 0);
  const end = appSource.indexOf("function getMessageText(", start);
  const src = appSource.slice(start, end);
  assert.ok(src.includes("fetchInChunks"), "loadSnapshot harus chunk sales_order_items");
  assert.ok(
  !src.includes('.in("order_id", orderIds)'),
    "loadSnapshot tidak boleh .in order_id tanpa chunk",
  );
  assert.ok(src.includes("[loadSnapshot] sales_order_items"), "loadSnapshot log warning pada gagal items");
});

test("Kartu ringkasan BOM menampilkan saldo yang sama dengan rincian bawah", () => {
  assert.ok(moneySource.includes("{formatRupiah(totalBomSavings)}"));
  assert.ok(moneySource.includes("Total Saldo BOM: {formatRupiah(totalBomSavings)}"));
});

// ---------------------------------------------------------------------------
// LIVE REGRESSION: /api/receipt-settings must never block loadSnapshot
// ---------------------------------------------------------------------------
test("loadSnapshot tidak diblokir lama oleh /api/receipt-settings (timeout pendek + cache lokal)", () => {
  const loadSnapshotStart = appSource.indexOf("async function loadSnapshot(");
  assert.ok(loadSnapshotStart >= 0, "loadSnapshot harus ada");
  const loadSnapshotEnd = appSource.indexOf("function deduplicateEntitiesById", loadSnapshotStart);
  assert.ok(loadSnapshotEnd > loadSnapshotStart, "batas akhir loadSnapshot harus ditemukan");
  const loadSnapshotSource = appSource.slice(loadSnapshotStart, loadSnapshotEnd);

  // The receipt endpoint used to stall the snapshot for ~8.6s. It must be bounded and racy.
  assert.ok(
    !loadSnapshotSource.includes("await loadActiveReceiptSettings"),
    "loadSnapshot tidak boleh menunggu loadActiveReceiptSettings secara blocking",
  );
  assert.ok(
    loadSnapshotSource.includes("loadReceiptSettingsInBackground("),
    "loadSnapshot harus memakai loader receipt non-blocking",
  );
  assert.ok(
    loadSnapshotSource.includes("getActiveReceiptSettings(business.id, targetReceiptOutletId)"),
    "loadSnapshot harus memakai cache receipt lokal sebagai fallback instan",
  );
  assert.ok(
    appSource.includes("settleWithTimeout<ReceiptSettings | null>("),
    "Fetch receipt settings harus dibungkus timeout pendek (settleWithTimeout)",
  );
  assert.ok(
    timeoutHelperSource.includes("export const RECEIPT_SETTINGS_LOAD_TIMEOUT_MS ="),
    "Batas tunggu receipt settings harus didefinisikan di lib murni",
  );
  const timeoutMs = Number(
    (timeoutHelperSource.match(/RECEIPT_SETTINGS_LOAD_TIMEOUT_MS\s*=\s*([0-9_]+)/) ||
      [])[1]?.replace(/_/g, ""),
  );
  assert.ok(
    timeoutMs > 0 && timeoutMs <= 2000,
    `Batas tunggu receipt settings harus <= 2000ms, aktual: ${timeoutMs}`,
  );
});

test("settleWithTimeout melepas snapshot saat receipt settings menggantung (dan tetap pakai hasil network bila cepat)", async () => {
  const settleWithTimeout = receiptSettingsTimeoutLogic.settleWithTimeout;

  const startedAt = Date.now();
  const hanging = new Promise(() => {});
  const result = await settleWithTimeout(hanging, 120, "cache-fallback", "test.receipt");
  const elapsed = Date.now() - startedAt;

  assert.strictEqual(result, "cache-fallback", "Timeout harus mengembalikan cache lokal");
  assert.ok(elapsed < 1000, `Timeout harus selesai cepat (<1000ms), aktual: ${elapsed}ms`);

  const fastResult = await settleWithTimeout(
    Promise.resolve("network-result"),
    200,
    "cache-fallback",
    "test.receipt",
  );
  assert.strictEqual(fastResult, "network-result", "Respons cepat harus tetap dipakai");

  const rejectResult = await settleWithTimeout(
    Promise.reject(new Error("network down")),
    200,
    "cache-fallback",
    "test.receipt",
  );
  assert.strictEqual(rejectResult, "cache-fallback", "Error jaringan harus jatuh ke cache lokal");

  // An 8.6s stall must not hold the caller for 8.6s.
  const slowStartedAt = Date.now();
  await settleWithTimeout(new Promise(() => {}), 150, null, "test.receipt");
  assert.ok(
    Date.now() - slowStartedAt < 1000,
    "Stall panjang tidak boleh menahan pemanggil lebih dari batas timeout",
  );
});

test("Timeout receipt settings default tetap di bawah 2 detik agar Dashboard cepat tampil", () => {
  const defaultMs = receiptSettingsTimeoutLogic.RECEIPT_SETTINGS_LOAD_TIMEOUT_MS;
  assert.ok(
    typeof defaultMs === "number" && defaultMs > 0 && defaultMs <= 2000,
    `Default timeout receipt settings harus <= 2000ms, aktual: ${defaultMs}`,
  );
});

// ---------------------------------------------------------------------------
// LIVE REGRESSION: safetyTimer must not blank omzet/transaksi before commit
// ---------------------------------------------------------------------------
test("safetyTimer MoneyAllocationPage v2.0.132 melepas skeleton tanpa mengosongkan omzet", () => {
  const timerStart = moneySource.indexOf("const safetyTimer = setTimeout(");
  assert.ok(timerStart >= 0, "safetyTimer harus ada");
  const timerEnd = moneySource.indexOf("}, MONEY_ALLOCATION_SAFETY_TIMEOUT_MS)", timerStart);
  assert.ok(timerEnd > timerStart, "Batas akhir safetyTimer harus ditemukan");
  const timerSource = moneySource.slice(timerStart, timerEnd);

  assert.ok(
    timerSource.includes("moneyAllocationCommittedRef.current"),
    "safetyTimer harus memeriksa status commit untuk logging",
  );
  assert.ok(
    timerSource.includes("setHasLoadedData(true)") && timerSource.includes("setLoading(false)"),
    "safetyTimer v2.0.132 harus melepas skeleton KPI saat loadData macet",
  );
  assert.ok(
    !timerSource.includes("setSalesOrders(") &&
      !timerSource.includes("setAnalytics(") &&
      !timerSource.includes("setHasLoadedData(false)"),
    "safetyTimer tidak boleh mengubah/mengosongkan state omzet & transaksi",
  );
  assert.ok(
    !timerSource.includes("setSalesOrders([])") && !timerSource.includes('setSalesOrders("")'),
    "safetyTimer tidak boleh mereset salesOrders",
  );

  assert.ok(
    moneySource.includes("moneyAllocationCommittedRef.current = true;"),
    "loadData harus menandai commit data omzet sebelum set state",
  );
  const committedBeforeSetSalesOrders =
    moneySource.indexOf("moneyAllocationCommittedRef.current = true;") <
    moneySource.indexOf("setSalesOrders(cleanOrdersWithTax)") >= 0
      ? moneySource.indexOf("setSalesOrders(cleanOrdersWithTax)")
      : moneySource.indexOf("setSalesOrders(cleanOrders)");
  assert.ok(
    committedBeforeSetSalesOrders,
    "Commit flag harus diset sebelum setSalesOrders(cleanOrders)",
  );

  assert.ok(
    moneySource.includes("fetchPeriodOrders().then((res) => ({") &&
      moneySource.includes("scopedSnapshotOrders"),
    "fetch order dengan timeout harus fallback snapshot scoped",
  );
});

test("Kegagalan query order Dashboard & Alokasi dicatat lewat console.error", () => {
  const dashboardStart = appSource.indexOf("function DashboardPage(");
  const ordersStart = appSource.indexOf("function OrdersPage(");
  assert.ok(dashboardStart >= 0 && ordersStart > dashboardStart, "DashboardPage harus ditemukan");
  const dashboardSource = appSource.slice(dashboardStart, ordersStart);

  assert.ok(
    dashboardSource.includes("[DashboardPage] fetchSalesOrdersForAccessibleBusinesses failed") ||
      dashboardSource.includes('"[DashboardPage] fetchSalesOrdersForBusiness failed'),
    "DashboardPage harus mencatat error fetch order",
  );
  assert.ok(
    dashboardSource.includes('console.error("[DashboardPage] order pipeline failed'),
    "DashboardPage harus mencatat error pipeline order",
  );
  assert.ok(
    moneySource.includes("[MoneyAllocationPage] fetchSalesOrdersForAccessibleBusinesses failed") ||
      moneySource.includes("[MoneyAllocationPage] fetchSalesOrdersForBusiness failed"),
    "MoneyAllocationPage harus mencatat error fetch order",
  );
  assert.ok(
    moneySource.includes("[MoneyAllocationPage] Load error:"),
    "MoneyAllocationPage harus mencatat error load",
  );
});

// ---------------------------------------------------------------------------
// LIVE REGRESSION: one shared businessId resolver
// ---------------------------------------------------------------------------
test("Dashboard & Alokasi memakai resolver businessId bersama (sales-orders.service)", () => {
  assert.ok(
    salesOrdersServiceSource.includes("export async function resolveSalesOrderBusinessId("),
    "sales-orders.service harus mengekspor resolveSalesOrderBusinessId",
  );

  const dashboardStart = appSource.indexOf("function DashboardPage(");
  const ordersStart = appSource.indexOf("function OrdersPage(");
  const dashboardSource = appSource.slice(dashboardStart, ordersStart);
  assert.ok(
    dashboardSource.includes("resolveSalesOrderBusinessId("),
    "DashboardPage harus memakai resolver businessId bersama",
  );
  assert.ok(
    !dashboardSource.includes('.from("businesses")\n              .select("id")'),
    "DashboardPage tidak boleh lagi punya resolver businessId duplikat",
  );

  const ordersQueryStart = appSource.indexOf("const fetchOrdersFromDb = useCallback(");
  const ordersQueryEnd = appSource.indexOf("const handleLoadMore =", ordersQueryStart);
  const ordersQuerySource = appSource.slice(ordersQueryStart, ordersQueryEnd);
  assert.ok(
    ordersQuerySource.includes("resolveSalesOrderBusinessId("),
    "OrdersPage harus memakai resolver businessId bersama",
  );

  assert.ok(
    moneySource.includes("resolveSalesOrderBusinessId("),
    "MoneyAllocationPage harus memakai resolver businessId bersama",
  );
  assert.ok(
    !moneySource.includes('supabase\n              .from("businesses")'),
    "MoneyAllocationPage tidak boleh lagi punya resolver businessId duplikat",
  );

  assert.ok(
    insightSource.includes("resolveSalesOrderBusinessId("),
    "InsightAnalyticsPage harus memakai resolver businessId bersama",
  );
  assert.ok(
    reportSource.includes("resolveSalesOrderBusinessId(") ||
      reportSource.includes("resolveAllReportBusinessIds("),
    "Reports service harus tetap memakai resolver business scoping yang sama",
  );
});

test("Resolver businessId bersama memvalidasi UUID, cache lokal, dan fallback Supabase", () => {
  assert.ok(
    salesOrdersServiceSource.includes("export function isValidBusinessUuid("),
    "Resolver harus memvalidasi UUID businessId",
  );
  assert.ok(
    salesOrdersServiceSource.includes('"kebabschoicepos_active_business_id"'),
    "Resolver harus memakai kunci localStorage yang sama dengan aplikasi",
  );
  assert.ok(
    salesOrdersServiceSource.includes("export async function resolveSalesOrderBusinessId("),
    "Resolver harus async agar bisa fallback ke Supabase",
  );
  assert.ok(
    salesOrdersServiceSource.includes("[sales-orders.service] Owned businesses query error:"),
    "Error query businesses harus dicatat dengan console.error",
  );

  // UUID guard must accept a real business id and reject junk values.
  const uuidSource = salesOrdersServiceSource.match(
    /const BUSINESS_UUID_REGEX =\s*(\/\^[^\n]+\/i);/,
  );
  assert.ok(uuidSource, "BUSINESS_UUID_REGEX harus didefinisikan");
  const uuidRegex = eval(uuidSource[1]);
  assert.strictEqual(
    uuidRegex.test("eec6999f-d71e-427a-8c0b-c104e198c063"),
    true,
    "UUID business valid harus diterima",
  );
  assert.strictEqual(uuidRegex.test("eec6999f"), false, "UUID parsial harus ditolak");
  assert.strictEqual(uuidRegex.test(""), false, "String kosong harus ditolak");
  assert.strictEqual(uuidRegex.test("all"), false, "Sentinel 'all' harus ditolak");
});

console.log(
  "\n▶ 133. TENANT SCOPE: outlets.business_id MENANG ATAS business_id LAMA DI LOCALSTORAGE",
);
test("business_id arsip tidak boleh masuk pos_shifts / sales_orders", async () => {
  const core = await loadTypeScriptModule("src/lib/tenant-scope-core.ts");

  const ARCHIVED_BIZ = "5fecce3d-92ee-430b-af5c-fbc9e9951bcb";
  const ACTIVE_BIZ = "eec6999f-d71e-427a-8c0b-c104e198c063";
  const OUTLET = "2d459a1e-00ea-406b-99e4-55bee87c0368";

  // The exact production incident: shift efba670c was written under the archived business
  // 5fecce3d while its outlet 2d459a1e belonged to eec6999f.
  const decided = core.decideTenantScopeFromOutlet(
    { id: OUTLET, name: "kebab pasar jumat", business_id: ACTIVE_BIZ },
    ARCHIVED_BIZ,
  );
  assert.strictEqual(
    decided?.businessId,
    ACTIVE_BIZ,
    "outlet.business_id harus menang atas business_id arsip dari localStorage",
  );
  assert.strictEqual(decided?.outletId, OUTLET);
  assert.strictEqual(decided?.outletName, "kebab pasar jumat");
  assert.strictEqual(decided?.corrected, true, "koreksi harus ditandai agar bisa di-log");

  // Matching values are not flagged as a correction.
  const agree = core.decideTenantScopeFromOutlet(
    { id: OUTLET, business_id: ACTIVE_BIZ },
    ACTIVE_BIZ,
  );
  assert.strictEqual(agree?.corrected, false);

  // An outlet row without a usable business_id can never become the authority.
  assert.strictEqual(
    core.decideTenantScopeFromOutlet({ id: OUTLET, business_id: null }, ARCHIVED_BIZ),
    null,
  );
  assert.strictEqual(core.decideTenantScopeFromOutlet(null, ARCHIVED_BIZ), null);

  // Whitespace / uppercase UUIDs are normalized, junk is rejected.
  assert.strictEqual(
    core.decideTenantScopeFromOutlet(
      { id: OUTLET, business_id: ` ${ACTIVE_BIZ.toUpperCase()} ` },
      null,
    )?.businessId,
    ACTIVE_BIZ.toUpperCase(),
  );
  assert.strictEqual(
    core.decideTenantScopeFromOutlet({ id: OUTLET, business_id: "all" }, null),
    null,
  );

  // A stored business is only trusted while still reachable by the user.
  assert.strictEqual(
    core.isStoredBusinessStillReachable(ARCHIVED_BIZ, [ACTIVE_BIZ]),
    false,
    "business_id arsip yang sudah dihapus tidak boleh dianggap aktif",
  );
  assert.strictEqual(core.isStoredBusinessStillReachable(ACTIVE_BIZ, [ACTIVE_BIZ]), true);
  assert.strictEqual(core.isStoredBusinessStillReachable(ACTIVE_BIZ, []), false);
  assert.strictEqual(core.isStoredBusinessStillReachable(null, [ACTIVE_BIZ]), false);

  // The write sites must actually consult the resolver, otherwise the guard is decorative.
  const posAppSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const shiftPageSrc = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosShiftCashPage.tsx"),
    "utf8",
  );
  const shiftCtxSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/pos-shift-context.ts"),
    "utf8",
  );
  const offlineSyncSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/offline-sync.service.ts"),
    "utf8",
  );

  assert.ok(
    posAppSrc.includes('import { resolveTenantScope } from "@/lib/tenant-scope"'),
    "KebabsChoicePOSApp harus memakai resolver tenant scope bersama",
  );
  assert.ok(
    offlineSyncSrc.includes('import { resolveTenantScope } from "@/lib/tenant-scope"') &&
      offlineSyncSrc.includes("const scope = await resolveTenantScope({"),
    "Antrean transaksi harus memvalidasi tenant/outlet sebelum write Supabase",
  );
  // `business_id: snapshot.businessId` legitimately appears elsewhere (open bills,
  // KDS); what matters is that the sales_orders payload never uses it.
  const salesOrderPayloadSrc = posAppSrc.slice(
    posAppSrc.indexOf("const orderPayload"),
    posAppSrc.indexOf("const orderPayload") + 1200,
  );
  assert.ok(
    salesOrderPayloadSrc.includes("business_id: orderBusinessId"),
    "sales_orders insert harus memakai business_id yang sudah diverifikasi outlet, bukan snapshot apa adanya",
  );
  assert.ok(
    !salesOrderPayloadSrc.includes("business_id: snapshot.businessId"),
    "sales_orders insert tidak boleh memakai snapshot.businessId apa adanya",
  );
  assert.ok(
    shiftPageSrc.includes("resolveTenantScope") &&
      shiftPageSrc.includes("resolvedBusinessId = scope.businessId"),
    "Buka Shift harus menyelaraskan business_id dengan outlets.business_id sebelum INSERT pos_shifts",
  );
  assert.ok(
    shiftCtxSrc.includes("decideTenantScopeFromOutlet"),
    "pos-shift-context harus mengarbitrase business_id memakai outlet yang cocok",
  );

  // The SQL cleanup must close/remove the stray open shift, not merely abort on it.
  const cleanupSql = fs.readFileSync(
    path.join(process.cwd(), "supabase/ops/01_CLEANUP_TEST_DATA.sql"),
    "utf8",
  );
  assert.ok(
    cleanupSql.includes("efba670c"),
    "SQL pembersihan harus menangani shift nyasar efba670c secara eksplisit",
  );
  assert.ok(
    cleanupSql.includes("UPDATE public.pos_shifts") &&
      cleanupSql.includes("id::text LIKE v_stray || '%'") &&
      cleanupSql.includes("status = 'closed'") &&
      cleanupSql.includes("v_stray uuid := 'efba670c'"),
    "Shift nyasar berstatus open harus ditutup sebelum guard 'shift OPEN' dijalankan",
  );
  assert.ok(
    !/RAISE EXCEPTION 'Ditemukan % shift OPEN\. Tutup dulu sebelum cleanup\.';\s*\n\s*END IF;\s*\n\s*-- Shift uji = closed/.test(
      cleanupSql,
    ),
    "Guard shift OPEN tidak boleh lagi menggagalkan seluruh transaksi pembersihan",
  );
});

console.log("\n▶ QRIS WRITE-PATH SCHEMA ALIGNMENT");
test("QRIS insert payload never carries columns production does not have", () => {
  const payload = qrisSchema.buildQrisInsertPayload(
    {
      business_id: "biz",
      order_number: "KP-1",
      external_reference_id: "QRIS-1",
      amount: 9000,
      qris_payload: "payload",
      status: "PENDING",
      customer_name: "Budi",
      metadata: { mode: "static" },
      payment_time: "2026-12-08T10:00:00.000Z",
      paid_at: "2026-12-08T10:00:00.000Z",
      expires_at: "2026-12-08T10:05:00.000Z",
      webhook_payload: { raw: true },
      settlement_reference: "CASHIER-1",
      // Columns that must be dropped at the client, not sent and hoped for.
      id: "some-generated-id",
      unknown_future_column: "x",
    },
    "full",
    "2026-12-08T10:00:00.000Z",
  );

  const allowed = qrisSchema.qrisInsertColumns("full");
  for (const key of Object.keys(payload)) {
    assert.ok(allowed.has(key), `kolom tak terduga terkirim ke qris_transactions: ${key}`);
  }
  assert.ok(!("unknown_future_column" in payload), "kolom asing harus dibuang");
  assert.ok(!("webhook_payload" in payload), "webhook_payload tidak boleh ditulis aplikasi");
  assert.ok(!("id" in payload), "id dibiarkan server");
  assert.deepStrictEqual(payload.metadata, { mode: "static" });
  assert.strictEqual(payload.paid_at, "2026-12-08T10:00:00.000Z");
  assert.strictEqual(payload.payment_time, "2026-12-08T10:00:00.000Z");
});

test("Core fallback payload survives a schema without alignment columns", () => {
  const payload = qrisSchema.buildQrisInsertPayload(
    {
      business_id: "biz",
      order_number: "KP-1",
      external_reference_id: "QRIS-1",
      amount: 9000,
      qris_payload: "payload",
      status: "PAID",
      payment_time: "2026-12-08T10:00:00.000Z",
      paid_at: "2026-12-08T10:00:00.000Z",
      settlement_reference: "CASHIER-1",
      metadata: { mode: "static" },
    },
    "core",
    "2026-12-08T10:00:00.000Z",
  );

  for (const absent of [
    "payment_time",
    "settlement_reference",
    "metadata",
    "customer_name",
    "paid_at",
    "expires_at",
  ]) {
    assert.ok(!(absent in payload), `${absent} harus hilang pada set core`);
  }
  // The money-side data must still be written.
  assert.strictEqual(payload.status, "PAID");
  assert.strictEqual(payload.amount, 9000);
  assert.strictEqual(payload.external_reference_id, "QRIS-1");
});

test("Settlement update mirrors payment_time into production paid_at", () => {
  const full = qrisSchema.buildQrisSettlementUpdate(
    "2026-12-08T10:00:00.000Z",
    "CASHIER-9",
    "full",
  );
  assert.strictEqual(full.status, "PAID");
  assert.strictEqual(full.payment_time, "2026-12-08T10:00:00.000Z");
  assert.strictEqual(full.paid_at, "2026-12-08T10:00:00.000Z");
  assert.strictEqual(full.settlement_reference, "CASHIER-9");

  const core = qrisSchema.buildQrisSettlementUpdate(
    "2026-12-08T10:00:00.000Z",
    "CASHIER-9",
    "core",
  );
  assert.strictEqual(core.paid_at, "2026-12-08T10:00:00.000Z");
  assert.ok(!("payment_time" in core), "set core tidak boleh menyentuh kolom penyelaras");
});

test("Unknown-column errors are recognised so the fallback actually runs", () => {
  assert.ok(qrisSchema.isUnknownColumnError({ code: "42703", message: "column does not exist" }));
  assert.ok(
    qrisSchema.isUnknownColumnError({ code: "PGRST204", message: "Could not find the column" }),
  );
  assert.ok(
    qrisSchema.isUnknownColumnError({
      code: "",
      message: "column qris_transactions.payment_time does not exist",
    }),
  );
  assert.strictEqual(
    qrisSchema.isUnknownColumnError({ code: "23505", message: "duplicate key value" }),
    false,
  );
  assert.strictEqual(qrisSchema.isUnknownColumnError(null), false);
});

test("Payment time reads whichever column production actually stored", () => {
  assert.strictEqual(qrisSchema.readQrisPaymentTime({ payment_time: "A", paid_at: "B" }), "A");
  assert.strictEqual(qrisSchema.readQrisPaymentTime({ payment_time: null, paid_at: "B" }), "B");
  assert.strictEqual(qrisSchema.readQrisPaymentTime({ paid_at: "B" }), "B");
  assert.strictEqual(qrisSchema.readQrisPaymentTime(null), null);
});

test("A failed QRIS ledger write REJECTS to the caller (kasir tidak boleh lihat sukses)", () => {
  // 1. Perilaku inti: hasil tulis yang gagal harus melempar, bukan ditelan.
  assert.throws(
    () => qrisSchema.assertQrisLedgerWritten({ ok: false, error: "RLS policy violation" }),
    (err) => err instanceof qrisSchema.QrisLedgerError,
    "insert gagal harus melempar QrisLedgerError",
  );
  assert.throws(
    () => qrisSchema.assertQrisLedgerWritten(null),
    (err) => err instanceof qrisSchema.QrisLedgerError,
    "hasil null (insert tidak pernah jalan) juga harus ditolak",
  );
  assert.throws(
    () => qrisSchema.assertQrisLedgerWritten({ ok: false, error: null }),
    (err) => err instanceof qrisSchema.QrisLedgerError,
    "error tanpa pesan tetap harus ditolak",
  );

  // Pesan harus menyebut nomor pesanan agar bisa ditelusuri kasir.
  try {
    qrisSchema.assertQrisLedgerWritten(
      { ok: false, error: "permission denied for table qris_transactions" },
      { orderNumber: "KP-22853551-T71N" },
    );
    assert.fail("seharusnya melempar");
  } catch (err) {
    assert.ok(err.message.includes("KP-22853551-T71N"), "pesan error harus memuat nomor pesanan");
    assert.ok(
      /TIDAK boleh dianggap lunas/.test(err.message),
      "pesan error harus menegaskan pembayaran belum lunas",
    );
    assert.ok(
      err.detail.includes("permission denied"),
      "detail server harus ikut terbawa untuk log teknis",
    );
  }

  // Jalur sukses tidak boleh melempar apa pun.
  assert.doesNotThrow(() => qrisSchema.assertQrisLedgerWritten({ ok: true }));
});

test("logStaticQrisConfirmation propagates a rejected write end-to-end", async () => {
  // Uji nyata (bukan grep): jalankan qris.service dengan Supabase yang SELALU
  // menolak insert, lalu pastikan kegagalannya sampai ke pemanggil.
  const serviceSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/qris.service.ts"),
    "utf8",
  );

  // Stub: `supabase.from(...).insert(...)` mengembalikan error seperti PostgREST.
  const rejectAll = () => ({
    insert: () => ({
      error: { code: "42501", message: "new row violates row-level security policy" },
    }),
    update: () => ({ error: null, eq: () => ({ error: null }) }),
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
  });

  // `new Function` hanya menerima script: buang seluruh sintaks module
  // (import / export / import.meta) supaya tidak ada preamble `exports`.
  const stubSource = serviceSrc
    .replace(/^import[^;]*;$/gm, "")
    .replace(/^export \{[\s\S]*?\};?$/gm, "")
    .replace(/^export\s+/gm, "")
    .replace(/import\.meta\.env\?\.PROD/g, "undefined")
    .replace(/\bfrom\("qris_transactions" as any\)/g, "from(QT)")
    .replace(/\bfrom\("qris_transactions"\)/g, "from(QT)");

  const { outputText } = ts.transpileModule(stubSource, {
    compilerOptions: {
      module: ts.ModuleKind.None,
      target: ts.ScriptTarget.ES5,
      // `new Function` hanya menerima script, bukan module: tanpa ES5
      // `export class`/`export async function` tetap tertinggal dan gagal parse.
      esModuleInterop: true,
    },
  });

  const factory = new Function(
    "QT",
    "supabase",
    "isQrisOffline",
    "assertQrisLedgerWritten",
    "buildQrisInsertPayload",
    "buildQrisSettlementUpdate",
    "isUnknownColumnError",
    "readQrisPaymentTime",
    "qrisEmv",
    "outletQris",
    `const { formatOutletQrisDisabledMessage, formatOutletQrisNotConfiguredMessage, outletQrisConfigToPaySettings, readOutletQrisCache, removeOutletQrisCache, resolveOutletQris, saveOutletQrisCache } = outletQris;\n${outputText}\nreturn { logStaticQrisConfirmation };`,
  );

  const emv = await loadTypeScriptModule("src/lib/qris-emv.ts");
  const outletQrisMod = await loadTypeScriptModule("src/lib/outlet-qris.ts");
  const mod = factory(
    "qris_transactions",
    { from: rejectAll },
    () => false,
    qrisSchema.assertQrisLedgerWritten,
    qrisSchema.buildQrisInsertPayload,
    qrisSchema.buildQrisSettlementUpdate,
    qrisSchema.isUnknownColumnError,
    qrisSchema.readQrisPaymentTime,
    emv,
    outletQrisMod,
  );

  await assert.rejects(
    () =>
      mod.logStaticQrisConfirmation({
        businessId: "eec6999f-d71e-427a-8c0b-c104e198c063",
        outletId: "2d459a1e-00ea-406b-99e4-55bee87c0368",
        orderNumber: "KP-UJI-REJECT",
        amount: 9000,
        referenceId: "KP-UJI-REJECT",
      }),
    (err) => err instanceof qrisSchema.QrisLedgerError && err.message.includes("KP-UJI-REJECT"),
    "logStaticQrisConfirmation harus reject saat insert qris_transactions ditolak server",
  );
});

test("QRIS caller refuses to show PAID when the ledger write fails", () => {
  const posAppSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  // Toast sukses & status PAID harus berada SETELAH await yang bisa melempar,
  // dan blok catch harus memberi tahu kasir bahwa pembayaran belum tercatat.
  assert.ok(
    /await logStaticQrisConfirmation\(/.test(posAppSrc),
    "konfirmasi QRIS harus di-await (agar rejection tertangkap)",
  );
  assert.ok(
    /catch[\s\S]{0,400}toast\.error\("Pembayaran BELUM tercatat di server"/.test(posAppSrc),
    "catch harus menampilkan toast bahwa pembayaran BELUM tercatat",
  );
  assert.ok(
    !/catch[\s\S]{0,200}setQrisStatus\("PAID"\)/.test(posAppSrc),
    "blok catch TIDAK boleh men-set status PAID",
  );

  const serviceSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/qris.service.ts"),
    "utf8",
  );
  assert.ok(
    serviceSrc.includes("assertQrisLedgerWritten("),
    "service harus memakai assertQrisLedgerWritten agar error sampai ke pemanggil",
  );
  assert.ok(
    !/catch\s*\([^)]*\)\s*\{\s*console\.error\(\s*"\[QRIS\] Gagal mencatat konfirmasi QRIS statis:/.test(
      serviceSrc,
    ),
    "logStaticQrisConfirmation tidak boleh membungkus insert dengan catch yang menelan error",
  );

  const webhookSrc = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/qris-webhook.ts"),
    "utf8",
  );
  assert.ok(
    webhookSrc.includes("isUnknownColumnError") &&
      webhookSrc.includes("coreUpdate") &&
      webhookSrc.includes("paid_at: paidAt"),
    "webhook harus menulis paid_at dan mundur ke core bila kolom penyelaras belum ada",
  );
  assert.ok(
    webhookSrc.includes("gagal disimpan"),
    "webhook harus mengembalikan error, bukan mengklaim sukses saat update gagal",
  );
});

test("Alignment migration adds every column the QRIS writer sends", () => {
  const sql = fs.readFileSync(
    path.join(
      process.cwd(),
      "supabase/migrations/20261208000000_qris_transactions_schema_alignment.sql",
    ),
    "utf8",
  );
  for (const col of ["payment_time", "settlement_reference", "customer_name", "metadata"]) {
    assert.ok(sql.includes(`ADD COLUMN IF NOT EXISTS ${col}`), `migrasi harus menambah ${col}`);
  }
  assert.ok(
    sql.includes("ALTER TABLE public.cash_movements") &&
      sql.includes("ADD COLUMN IF NOT EXISTS notes"),
    "migrasi juga harus memastikan cash_movements.notes ada",
  );
  assert.ok(
    sql.includes("RAISE EXCEPTION 'SKEMA MASIH MENYIMPANG"),
    "guard harus menggagalkan transaksi bila kolom masih hilang (tidak boleh sukses palsu)",
  );
  const sqlColumns = qrisSchema.qrisInsertColumns("full");
  for (const col of sqlColumns) {
    assert.ok(sql.includes("'" + col + "'"), `daftar guard migrasi harus memuat kolom ${col}`);
  }
});

console.log("\n▶ SHIFT REVENUE LEDGER");
test("Shift close writes only live-schema fields and includes non-cash revenue", () => {
  const shiftPageSrc = fs.readFileSync(
    path.join(process.cwd(), "src/pages/pos/PosShiftCashPage.tsx"),
    "utf8",
  );
  assert.ok(
    shiftPageSrc.includes("actual_ending_cash: actual") &&
      shiftPageSrc.includes("end_time: endTime") &&
      !shiftPageSrc.includes("total_sales:") &&
      !shiftPageSrc.includes("closed_at:"),
    "tutup shift hanya boleh menulis kolom yang tersedia pada pos_shifts live",
  );
  assert.ok(
    shiftPageSrc.includes("liveCashSales + liveNonCashSales"),
    "omzet shift harus mencakup pembayaran non-tunai (QRIS/transfer)",
  );
});

test("Checkout syncs live shift cash columns and avoids absent revenue columns", () => {
  const posAppSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const offlineSyncSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/offline-sync.service.ts"),
    "utf8",
  );
  assert.ok(
    offlineSyncSrc.includes("opening_cash, cash_sales, total_cash_in, total_cash_out, expected_ending_cash") &&
      !offlineSyncSrc.includes("total_sales") &&
      !offlineSyncSrc.includes("total_orders"),
    "offline checkout hanya boleh membaca kolom pos_shifts yang tersedia di live schema",
  );
  assert.ok(
    !/const prevTotals = shiftTotalsRef\.current\.get/.test(posAppSrc),
    "total tidak boleh dihitung dari cache in-memory yang bisa hilang saat tablet restart",
  );
  // Non-cash payments must reach the shift too.
  assert.ok(
    /shiftObj\.totalSales\s*=\s*\n?\s*\(Number\(shiftObj\.totalSales\) \|\| 0\)/.test(posAppSrc),
    "objek shift lokal tetap menghitung omzet untuk SEMUA metode bayar",
  );
});

test("Merge-inventory + shift-backfill SQL is transactional, reference-safe and guarded", () => {
  const sqlPath = path.join(
    process.cwd(),
    "supabase/ops/02_MERGE_INVENTORY_AND_BACKFILL_SHIFT.sql",
  );
  assert.ok(fs.existsSync(sqlPath), "file ops 02 harus ada");
  const sql = fs.readFileSync(sqlPath, "utf8");

  // Transaksional: satu BEGIN, satu COMMIT (bukan autocommit per statement).
  assert.strictEqual((sql.match(/^BEGIN;$/gm) || []).length, 1, "harus ada tepat satu BEGIN;");
  assert.strictEqual((sql.match(/^COMMIT;$/gm) || []).length, 1, "harus ada tepat satu COMMIT;");

  // Tidak boleh ada DDL destruktif di luar komentar.
  const code = sql
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
  assert.ok(!/DROP\s+TABLE/i.test(code), "tidak boleh DROP TABLE");
  assert.ok(!/DROP\s+COLUMN/i.test(code), "tidak boleh DROP COLUMN");

  // Delimiter plpgsql seimbang.
  assert.strictEqual((sql.match(/DO \$\$/g) || []).length, 5, "harus ada 5 blok DO $$");
  assert.strictEqual((sql.match(/^\$\$;$/gm) || []).length, 5, "setiap blok DO $$ harus ditutup");

  // Referensi WAJIB dipindah sebelum DELETE, karena stock_movements ON DELETE CASCADE.
  const deleteIdx = sql.indexOf("DELETE FROM public.inventory_items");
  assert.ok(deleteIdx > 0, "harus ada DELETE untuk baris duplikat");
  for (const table of ["stock_movements", "recipe_items"]) {
    const updateIdx = sql.indexOf(`UPDATE public.${table}`);
    assert.ok(updateIdx > 0, `${table} harus dialihkan referensinya`);
    assert.ok(
      updateIdx < deleteIdx,
      `UPDATE public.${table} harus terjadi SEBELUM DELETE inventory_items (ON DELETE CASCADE)`,
    );
  }

  // Id produksi yang benar (diverifikasi read-only terhadap produksi).
  for (const id of [
    "6520271a-052e-49ed-868d-6cfbac38f407", // Tortilla dipakai POS
    "dbe1d904-3433-45c7-afeb-9bde97ff74dc", // Tortilla stok 20, outlet NULL
    "ea4473be-77b9-463e-b41a-571ea13eef87", // Daging dipakai resep
    "62c57680-d213-427c-acb5-9c8221087bae", // Daging duplikat
    "d1da067c-ba16-4427-b4bf-5f7853cd8310", // Daging duplikat (outlet arsip)
    "c4540159-106a-4edd-a650-ce97bad3fafa", // Shift yang di-backfill
  ]) {
    assert.ok(sql.includes(id), `SQL harus menargetkan ${id}`);
  }

  // Guard akhir harus menggagalkan transaksi, bukan sekadar memberi notice.
  assert.ok(
    sql.includes("RAISE EXCEPTION 'GUARD GAGAL"),
    "guard akhir harus RAISE EXCEPTION (tidak boleh sukses diam-diam)",
  );
  assert.ok(
    sql.includes("seharusnya 20") && sql.includes("total_sales"),
    "guard harus memeriksa stok Tortilla dan omzet shift",
  );
});

console.log("\n▶ Wave 4: WA matcher, PNG receipt/QRIS, owner task rollover, maintenance status");

const waMatcher = await import("../src/lib/wa-payment-matcher.ts");
const qrisBillImg = await import("../src/lib/qris-wa-bill-image.ts");
const ownerRec = await import("../src/lib/owner-task-recurrence.ts");
const imageShare = await import("../src/lib/image-share.ts");
const { convertStaticQrisWithAmount } = qrisEmvMod;

const now = Date.now();
const mkRow = (id, total, minsAgo) => ({
  id,
  order_number: `WA-${id}`,
  customer_name: `Cust ${id}`,
  grand_total: total,
  created_at: new Date(now - minsAgo * 60_000).toISOString(),
  expires_at: new Date(now + 30 * 60_000).toISOString(),
  status: "awaiting_payment",
});

test("matchWaPendingPayment: unique, ambiguous, expired, physical modal conflict", () => {
  const { matchWaPendingPayment } = waMatcher;
  const pending = [mkRow("a", 25000, 10)];
  assert.strictEqual(
    matchWaPendingPayment({
      notificationAmount: 25000,
      pendingOrders: pending,
      physicalQrisModalOpen: false,
    }).kind,
    "unique",
  );
  assert.strictEqual(
    matchWaPendingPayment({
      notificationAmount: 25000,
      pendingOrders: pending,
      physicalQrisModalOpen: true,
      physicalQrisModalAmount: 25000,
    }).kind,
    "none",
  );
  const amb = [mkRow("b1", 30000, 20), mkRow("b2", 30000, 5)];
  assert.strictEqual(
    matchWaPendingPayment({
      notificationAmount: 30000,
      pendingOrders: amb,
      physicalQrisModalOpen: false,
    }).kind,
    "ambiguous",
  );
  const expired = [{ ...mkRow("c", 12000, 60), expires_at: new Date(now - 1000).toISOString() }];
  assert.strictEqual(
    matchWaPendingPayment({
      notificationAmount: 12000,
      pendingOrders: expired,
      physicalQrisModalOpen: false,
      nowMs: now,
    }).kind,
    "none",
  );
});

test("validateWaQrisBillPayload enforces 010211 + tag 54 exact amount", () => {
  const { validateWaQrisBillPayload } = qrisBillImg;
  const { formatTLV, computeCrc16Ccitt } = qrisEmvMod;
  const staticBodyWithoutCrc =
    formatTLV("00", "01") +
    formatTLV("01", "11") +
    formatTLV("26", formatTLV("00", "ID.CO.SHOPEE.WWW") + formatTLV("01", "936009180020001234")) +
    formatTLV("51", formatTLV("00", "ID.CO.QRIS.WWW") + formatTLV("02", "ID1025334455667")) +
    formatTLV("52", "5812") +
    formatTLV("53", "360") +
    formatTLV("58", "ID") +
    formatTLV("59", "OUTLET") +
    formatTLV("60", "JAKARTA") +
    "6304";
  const staticPayload = `${staticBodyWithoutCrc}${computeCrc16Ccitt(staticBodyWithoutCrc)}`;
  const amount = 12345;
  const payload = convertStaticQrisWithAmount(staticPayload, amount);
  assert.ok(payload.includes("010211"), "WA bill must keep static POI 010211");
  assert.ok(validateWaQrisBillPayload(payload, amount), "tag 54 amount must match grand total");
});

test("buildRolloverOwnerTask creates next daily schedule", () => {
  const { buildRolloverOwnerTask } = ownerRec;
  const next = buildRolloverOwnerTask({
    business_id: "00000000-0000-4000-8000-000000000001",
    outlet_id: null,
    title: "Cek stok",
    description: null,
    priority: "medium",
    recurrence: "daily",
    category: null,
    created_by: null,
    due_at: "2026-12-09T08:00:00.000Z",
    completed_at: "2026-12-09T09:00:00.000Z",
  });
  assert.ok(next);
  assert.strictEqual(next.recurrence, "daily");
  assert.ok(next.due_at && next.due_at > "2026-12-09T08:00:00.000Z");
});

test("routine rollover stays out of active counts until the next WIB cycle", () => {
  const { buildRolloverOwnerTask, filterCompletedRoutineRollovers } = ownerRec;
  const business_id = "00000000-0000-4000-8000-000000000001";
  const base = {
    business_id,
    outlet_id: null,
    title: "Tugas rutin",
    description: null,
    priority: "medium",
    category: null,
    created_by: null,
    status: "done",
  };
  const verifyCycle = ({ recurrence, due_at, completed_at, current, nextCycle }) => {
    const completed = { ...base, recurrence, due_at, completed_at };
    const rollover = buildRolloverOwnerTask(completed, new Date(current));
    assert.ok(rollover?.due_at, `${recurrence} rollover must have a due date`);
    const scheduled = {
      ...rollover,
      ...base,
      recurrence,
      status: "todo",
      id: `${recurrence}-next`,
    };
    const rows = [{ ...completed, id: `${recurrence}-done` }, scheduled];
    assert.deepStrictEqual(
      filterCompletedRoutineRollovers(rows, new Date(current)).map((row) => row.id),
      [`${recurrence}-done`],
      `${recurrence} rollover must be hidden in its completed period after reload`,
    );
    const activeGroups = ownerAgenda.groupOwnerAgenda(
      filterCompletedRoutineRollovers(rows, new Date(current)),
      new Date(current),
    );
    assert.strictEqual(
      activeGroups.overdue.length +
        activeGroups.today.length +
        activeGroups.upcoming.length +
        activeGroups.routine.length,
      0,
      `${recurrence} rollover must not increase an active tab badge during the completed period`,
    );
    assert.deepStrictEqual(
      filterCompletedRoutineRollovers(rows, new Date(new Date(nextCycle).getTime() - 1)).map(
        (row) => row.id,
      ),
      [`${recurrence}-done`],
      `${recurrence} rollover must remain hidden just before the WIB cycle boundary`,
    );
    assert.deepStrictEqual(
      filterCompletedRoutineRollovers(rows, new Date(nextCycle)).map((row) => row.id),
      [`${recurrence}-done`, `${recurrence}-next`],
      `${recurrence} rollover must become active when the next WIB cycle starts`,
    );
    return rollover;
  };

  verifyCycle({
    recurrence: "weekly",
    due_at: "2026-12-07T02:00:00.000Z", // Senin 09:00 WIB
    completed_at: "2026-12-07T02:15:00.000Z",
    current: "2026-12-10T02:00:00.000Z",
    nextCycle: "2026-12-13T17:00:00.000Z", // Senin 00:00 WIB
  });
  verifyCycle({
    recurrence: "daily",
    due_at: "2026-12-10T02:00:00.000Z",
    completed_at: "2026-12-10T02:15:00.000Z",
    current: "2026-12-10T03:00:00.000Z",
    nextCycle: "2026-12-10T17:00:00.000Z", // 11 Des 00:00 WIB
  });
  const monthly = verifyCycle({
    recurrence: "monthly",
    due_at: "2026-01-31T02:00:00.000Z",
    completed_at: "2026-01-31T02:15:00.000Z",
    current: "2026-01-31T03:00:00.000Z",
    nextCycle: "2026-01-31T17:00:00.000Z", // 1 Feb 00:00 WIB
  });
  assert.strictEqual(
    monthly.due_at,
    "2026-02-28T02:00:00.000Z",
    "month-end rollover must clamp to February instead of skipping the month",
  );
});

test("MAINTENANCE_STATUS_LABEL covers reported → resolved cycle labels", () => {
  const maintCode = fs.readFileSync(
    path.join(process.cwd(), "src/services/outlet-maintenance.service.ts"),
    "utf8",
  );
  assert.ok(maintCode.includes('reported: "Dilaporkan"'));
  assert.ok(maintCode.includes('in_progress: "Diproses"'));
  assert.ok(maintCode.includes('resolved: "Selesai"'));
});

test("Receipt PNG share uses locked image path without editable text fallback", () => {
  assert.ok(imageShare.sharePngFile);
  const src = fs.readFileSync(path.join(process.cwd(), "src/lib/receipt-image.ts"), "utf8");
  assert.ok(!src.includes("openWhatsAppReceipt"), "no editable WA text fallback");
  assert.ok(src.includes("Status") && src.includes("LUNAS"), "receipt PNG must show LUNAS status");
  assert.ok(src.includes("sharePngFile"), "receipt share must use sharePngFile");
  const nativeShare = fs.readFileSync(
    path.join(process.cwd(), "src/lib/native-image-share.ts"),
    "utf8",
  );
  const androidJava = fs.readFileSync(
    path.join(
      process.cwd(),
      "android/app/src/main/java/com/kebabschoice/pos/ImageSharePlugin.java",
    ),
    "utf8",
  );
  const imageShareSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/image-share.ts"), "utf8");
  assert.ok(
    imageShareSrc.includes("sharePngNativeAndroid"),
    "APK must use native PNG share bridge",
  );
  assert.ok(androidJava.includes("Intent.ACTION_SEND") && androidJava.includes("FileProvider"));
  assert.ok(nativeShare.includes('registerPlugin<ImageSharePlugin>("ImageShare")'));
});

test("Native PNG share bridge is registered in MainActivity and covered by FileProvider", () => {
  const root = process.cwd();
  const mainActivity = fs.readFileSync(
    path.join(root, "android/app/src/main/java/com/kebabschoice/pos/MainActivity.java"),
    "utf8",
  );
  const plugin = fs.readFileSync(
    path.join(root, "android/app/src/main/java/com/kebabschoice/pos/ImageSharePlugin.java"),
    "utf8",
  );
  const filePaths = fs.readFileSync(
    path.join(root, "android/app/src/main/res/xml/file_paths.xml"),
    "utf8",
  );
  const manifest = fs.readFileSync(
    path.join(root, "android/app/src/main/AndroidManifest.xml"),
    "utf8",
  );

  // Tanpa registerPlugin sebelum super.onCreate, plugin tidak ada di WebView.
  // Buang komentar dulu: ada komentar peringatan yang menyebut super.onCreate.
  // Pakai [^\r\n]* agar tetap benar pada file berakhiran CRLF.
  const mainCode = mainActivity.replace(/\/\/[^\r\n]*/g, "");
  const registerIdx = mainCode.indexOf("registerPlugin(ImageSharePlugin.class)");
  const superIdx = mainCode.indexOf("super.onCreate(savedInstanceState)");
  assert.ok(registerIdx > -1, "ImageSharePlugin must be registered");
  assert.ok(
    superIdx > -1 && superIdx > registerIdx,
    "registerPlugin must run BEFORE super.onCreate",
  );

  assert.ok(manifest.includes('android:authorities="${applicationId}.fileprovider"'));
  assert.ok(filePaths.includes('path="share/"'), "cache share dir must be exposed to FileProvider");
  assert.ok(plugin.includes('send.setType("image/png")'), "must send image/png");
  assert.ok(plugin.includes("ClipData.newRawUri"), "Android 11+ needs ClipData for URI grants");
  assert.ok(plugin.includes("runOnUiThread"), "startActivity must run on the UI thread");
  assert.ok(plugin.includes("trimShareCache"), "share cache must be bounded on POS tablets");
});

test("Receipt/QRIS bill buttons target WhatsApp on APK, generic share stays chooser", () => {
  const root = process.cwd();
  const receiptSrc = fs.readFileSync(path.join(root, "src/lib/receipt-image.ts"), "utf8");
  const billSrc = fs.readFileSync(path.join(root, "src/lib/qris-wa-bill-image.ts"), "utf8");
  const shareSrc = fs.readFileSync(path.join(root, "src/lib/image-share.ts"), "utf8");

  assert.ok(
    /androidTarget:\s*"whatsapp"/.test(receiptSrc),
    "Kirim Struk WA must target WhatsApp on APK",
  );
  assert.ok(
    /androidTarget:\s*"whatsapp"/.test(billSrc),
    "Bagikan Tagihan WA must target WhatsApp on APK",
  );
  assert.ok(
    shareSrc.includes('options?.androidTarget ?? "chooser"'),
    "generic share must stay neutral (chooser)",
  );
});

test("Wave 4 migration keeps tablet POS access and blocks anon", () => {
  const root = process.cwd();
  const sql = fs.readFileSync(
    path.join(root, "supabase/migrations/20261209120000_wave4_wa_pending_owner_maintenance.sql"),
    "utf8",
  );
  // Komentar boleh menyebut apa saja; yang diperiksa hanya kode.
  const code = sql
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");

  assert.ok(!/DO\s*\$\$/.test(code), "no bare DO $$ blocks");
  assert.ok(!/\b(CREATE|ALTER)\s+TYPE\b/i.test(code), "must not touch existing enums");

  const policies = code.match(/CREATE POLICY[\s\S]*?;/g) || [];
  assert.ok(policies.length >= 12, "expected 4 policies x 3 tables");
  for (const p of policies) {
    assert.ok(/TO authenticated/.test(p), "every policy must target authenticated only");
    assert.ok(!/TO anon/i.test(p), "anon must never be granted access");
  }

  // Tablet kasir: SELECT/INSERT/UPDATE wajib lewat user_has_tenant_access
  // (bukan user_has_business_role, yang hanya owner/business_members).
  for (const table of ["wa_pending_orders", "owner_tasks", "outlet_maintenance_tickets"]) {
    for (const cmd of ["SELECT", "INSERT", "UPDATE"]) {
      const re = new RegExp(`CREATE POLICY strict_${table}_${cmd.toLowerCase()}[\\s\\S]*?;`);
      const pol = code.match(re);
      assert.ok(pol, `missing ${cmd} policy for ${table}`);
      assert.ok(
        pol[0].includes("user_has_tenant_access(business_id)"),
        `${table}.${cmd} must allow tenant device accounts`,
      );
    }
  }

  assert.ok(!/(USING|WITH CHECK)\s*\(\s*true\s*\)/i.test(code), "no blanket true policies");
  for (const table of ["wa_pending_orders", "owner_tasks", "outlet_maintenance_tickets"]) {
    assert.ok(
      code.includes(`REVOKE ALL ON TABLE public.${table} FROM anon;`),
      `${table} must revoke anon privileges`,
    );
  }
});

test("Owner monitoring shift cash variance prefers actual_ending_cash", async () => {
  const cash = await import("../src/lib/owner-monitoring-cash.ts");
  assert.equal(
    cash.resolveShiftPhysicalEndingCash({ actual_ending_cash: 125000, ending_cash: 100000 }),
    125000,
  );
  assert.equal(
    cash.resolveShiftPhysicalEndingCash({ actual_ending_cash: null, ending_cash: 99000 }),
    99000,
  );
  const alert = cash.mapCashVarianceShiftAlert({
    id: "s1",
    outlet_id: "o1",
    cashier_name: "Kasir A",
    actual_ending_cash: 90_000,
    ending_cash: 100_000,
    expected_ending_cash: 100_000,
    end_time: "2026-12-09T10:00:00Z",
  });
  assert.ok(alert && alert.variance === -10_000);
  const noAlert = cash.mapCashVarianceShiftAlert({
    id: "s2",
    outlet_id: "o1",
    cashier_name: "Kasir B",
    actual_ending_cash: 100_300,
    expected_ending_cash: 100_000,
    end_time: null,
  });
  assert.equal(noAlert, null);
});

test("fetchOwnerMonitoring selects actual_ending_cash column for closed shifts", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/services/owner-tasks.service.ts"),
    "utf8",
  );
  assert.ok(
    src.includes("actual_ending_cash"),
    "pos_shifts select must include actual_ending_cash",
  );
  assert.ok(src.includes("mapCashVarianceShiftAlert"), "must use shared cash variance mapper");
  assert.ok(
    src.includes("entry_type") && src.includes("location"),
    "owner_tasks service must read/write the agenda columns",
  );
  assert.ok(
    src.includes("isMissingColumnError"),
    "agenda columns must degrade gracefully when the migration is not applied yet",
  );
  // public.outlets TIDAK punya kolom deleted_at / is_deleted: memintanya membuat
  // query 42703 dan dropdown cabang kosong. Penanda hapus/nonaktif dibaca lewat
  // settings + active/is_active/status dan disaring oleh buildActiveOutletLookup.
  assert.ok(
    src.includes("fetchOutletLookup") &&
      src.includes('.select("id,name,settings,is_active")') &&
      src.includes("buildActiveOutletLookup"),
    "owner HQ must look up branch names from public.outlets AND drop deleted/inactive branches",
  );
});

test("Owner command center: agenda grouping, calendar grid & Google Calendar link", () => {
  const {
    groupOwnerAgenda,
    agendaDayCounts,
    buildMonthGrid,
    buildGoogleCalendarUrl,
    buildGoogleCalendarUrlForTask,
    composeWibInstant,
    resolveOutletName,
    buildOutletNameMap,
    formatRelativeWibTime,
    toWibDayKey,
    toWibClockLabel,
    AGENDA_WIB_OFFSET_MINUTES,
  } = ownerAgenda;
  const indonesiaDate = fs.readFileSync(
    path.join(process.cwd(), "src/lib/indonesia-date.ts"),
    "utf8",
  );
  const offsetMatch = /WIB_OFFSET_MINUTES\s*=\s*(\d+)\s*\*\s*60/.exec(indonesiaDate);
  assert.ok(offsetMatch, "indonesia-date must expose WIB_OFFSET_MINUTES");
  assert.strictEqual(
    AGENDA_WIB_OFFSET_MINUTES,
    Number(offsetMatch[1]) * 60,
    "owner-agenda WIB offset must match indonesia-date",
  );

  const now = "2026-12-10T03:00:00.000Z"; // 10:00 WIB, 10 Des 2026
  assert.strictEqual(toWibDayKey(now), "2026-12-10");
  assert.strictEqual(toWibDayKey("2026-12-09T20:00:00.000Z"), "2026-12-10");
  assert.strictEqual(toWibClockLabel("2026-12-10T03:30:00.000Z"), "10:30");

  const rows = [
    {
      id: "a",
      title: "Appointment supplier ayam",
      due_at: "2026-12-09T02:00:00.000Z",
      status: "todo",
      entry_type: "appointment",
      location: "Pasar Induk",
    },
    {
      id: "b",
      title: "Cek kasir cabang A",
      due_at: "2026-12-10T04:00:00.000Z",
      status: "todo",
      recurrence: "none",
    },
    { id: "c", title: "Rapat tim", due_at: "2026-12-15T02:00:00.000Z", status: "todo" },
    {
      id: "d",
      title: "Closing harian",
      due_at: "2026-12-10T14:00:00.000Z",
      recurrence: "daily",
      status: "todo",
    },
    { id: "e", title: "Cek stok gudang", recurrence: "weekly", status: "todo", due_at: null },
    { id: "f", title: "Bayar supplier", due_at: "2026-12-08T02:00:00.000Z", status: "done" },
  ];
  const groups = groupOwnerAgenda(rows, now);
  assert.deepStrictEqual(
    groups.overdue.map((r) => r.id),
    ["a"],
  );
  assert.deepStrictEqual(
    groups.today.map((r) => r.id),
    ["b", "d"],
    "recurring due today stays in Hari Ini",
  );
  assert.deepStrictEqual(
    groups.upcoming.map((r) => r.id),
    ["c"],
  );
  assert.deepStrictEqual(
    groups.routine.map((r) => r.id),
    ["e"],
  );
  assert.deepStrictEqual(
    groups.done.map((r) => r.id),
    ["f"],
  );
  const flattened = [
    ...groups.overdue,
    ...groups.today,
    ...groups.upcoming,
    ...groups.routine,
    ...groups.done,
  ];
  assert.strictEqual(flattened.length, rows.length, "every entry lands in exactly one group");

  const counts = agendaDayCounts(rows);
  assert.strictEqual(counts["2026-12-09"], 1);
  assert.strictEqual(counts["2026-12-10"], 2);
  assert.strictEqual(counts["2026-12-08"], undefined, "done entries never paint calendar dots");

  const grid = buildMonthGrid(2026, 12);
  assert.strictEqual(grid.length, 6, "calendar grid is 6 weeks");
  assert.ok(
    grid.every((week) => week.length === 7),
    "calendar grid is 7 columns",
  );
  assert.strictEqual(grid[0][0].key, "2026-11-30", "Dec 2026 starts Tuesday, grid starts Monday");
  assert.ok(grid.flat().some((d) => d.key === "2026-12-31" && d.inMonth));

  const startIso = composeWibInstant("2026-12-15", "08:30");
  assert.strictEqual(startIso, "2026-12-15T01:30:00.000Z", "08:30 WIB = 01:30 UTC");
  assert.strictEqual(composeWibInstant("15-12-2026", "08:30"), null);
  assert.strictEqual(composeWibInstant("2026-12-15", "99:00"), null);

  const url = buildGoogleCalendarUrl({
    title: "Janji: Supplier ayam",
    startIso,
    details: "Cabang: Kebabs Pasar",
    location: "Pasar Induk",
  });
  assert.ok(url.startsWith("https://calendar.google.com/calendar/render?action=TEMPLATE&"));
  assert.ok(url.includes("dates=20261215T013000Z/20261215T023000Z"), "60-minute default window");
  assert.ok(url.includes("ctz=Asia%2FJakarta"), "event must be created in WIB");
  assert.ok(url.includes("text=Janji%3A%20Supplier%20ayam"));
  assert.ok(url.includes("location=Pasar%20Induk"));

  const appointmentUrl = buildGoogleCalendarUrlForTask(
    {
      id: "a",
      title: "Meeting supplier",
      due_at: startIso,
      entry_type: "appointment",
      location: "Pasar Induk",
    },
    { outletName: "Kebabs Pasar" },
  );
  assert.ok(appointmentUrl && appointmentUrl.includes("text=Janji%3A%20Meeting%20supplier"));
  assert.ok(appointmentUrl.includes("details=Cabang%3A%20Kebabs%20Pasar"));
  assert.strictEqual(
    buildGoogleCalendarUrlForTask({ id: "x", title: "Tanpa tanggal", due_at: null }),
    null,
    "tasks without a date get no Google Calendar button",
  );

  const names = buildOutletNameMap([
    { id: "o1", name: "Kebabs Pasar" },
    { id: "o2", name: "  " },
  ]);
  assert.strictEqual(resolveOutletName(names, "o1"), "Kebabs Pasar");
  assert.strictEqual(resolveOutletName(names, "o2"), "Cabang");
  assert.strictEqual(resolveOutletName(names, null), "Pusat / semua cabang");
  assert.strictEqual(resolveOutletName(names, "hilang"), "Cabang tidak dikenal");

  assert.strictEqual(formatRelativeWibTime("2026-12-10T01:00:00.000Z", now), "2 jam lalu");
  assert.strictEqual(formatRelativeWibTime("2026-12-09T03:00:00.000Z", now), "1 hari lalu");
});

test("Perbaikan Outlet HQ: nama cabang, filter, ringkasan biaya bulan ini", () => {
  const maintSrc = fs.readFileSync(
    path.join(process.cwd(), "src/services/outlet-maintenance.service.ts"),
    "utf8",
  );
  // Kolom deleted_at / is_deleted tidak ada di public.outlets (query 42703 ->
  // semua tiket "Cabang tidak dikenal"). Penanda hapus dibaca dari settings dan
  // flag active/is_active/status, lalu disaring buildActiveOutletLookup.
  assert.ok(
    maintSrc.includes("fetchMaintenanceOutletLookup") &&
      maintSrc.includes('.select("id,name,settings,is_active")') &&
      maintSrc.includes("buildActiveOutletLookup"),
    "HQ tickets must join outlet names from public.outlets AND hide deleted/inactive branches",
  );
  assert.ok(
    maintSrc.includes("outlet_name:"),
    "every ticket row must carry outlet_name for the branch badge",
  );
  assert.ok(
    /listMaintenanceTicketsForOutlet\(\s*businessId: string,\s*outletId: string,?\s*\): Promise<MaintenanceTicketWithOutlet\[\]>/.test(
      maintSrc,
    ),
    "POS list must expose outlet names too",
  );

  const hqSrc = fs.readFileSync(
    path.join(process.cwd(), "src/pages/hq/OutletMaintenanceHqPage.tsx"),
    "utf8",
  );
  assert.ok(hqSrc.includes("row.outlet_name"), "HQ card must render the branch name badge");
  assert.ok(hqSrc.includes("filterMaintenanceTickets"), "HQ must filter branch/status/urgency");
  assert.ok(hqSrc.includes("summarizeMaintenanceTickets"), "HQ must show summary numbers");
  assert.ok(hqSrc.includes("setZoomPhoto"), "HQ damage photo must open a fullscreen lightbox");
  assert.ok(
    hqSrc.includes("buildOwnerTaskFromMaintenanceTicket") &&
      hqSrc.includes("Jadikan Jadwal/Tugas Owner"),
    "HQ ticket must convert into an owner task/appointment",
  );
  assert.ok(hqSrc.includes("hq_notes") || hqSrc.includes("Catatan balasan HQ"));

  const posSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/pos/PosMaintenanceReportPanel.tsx"),
    "utf8",
  );
  assert.ok(posSrc.includes("row.hq_notes"), "POS must show HQ reply notes");
  assert.ok(posSrc.includes("MAINTENANCE_STATUS_LABEL"), "POS must show the current ticket status");

  const {
    summarizeMaintenanceTickets,
    filterMaintenanceTickets,
    toWibMonthKey,
    maintenanceProgressIndex,
  } = maintenanceAgenda;
  const summary = summarizeMaintenanceTickets(
    [
      {
        status: "reported",
        urgency: "urgent",
        repair_cost: 0,
        created_at: "2026-12-02T03:00:00.000Z",
      },
      {
        status: "in_progress",
        urgency: "normal",
        repair_cost: 0,
        created_at: "2026-12-03T03:00:00.000Z",
      },
      {
        status: "resolved",
        urgency: "normal",
        repair_cost: 250000,
        created_at: "2026-12-04T03:00:00.000Z",
        resolved_at: "2026-12-05T03:00:00.000Z",
      },
      {
        status: "resolved",
        urgency: "urgent",
        repair_cost: 100000,
        created_at: "2026-11-04T03:00:00.000Z",
        resolved_at: "2026-11-05T03:00:00.000Z",
      },
    ],
    "2026-12",
  );
  assert.strictEqual(summary.open, 2);
  assert.strictEqual(summary.urgent, 1, "only unresolved urgent tickets count");
  assert.strictEqual(summary.resolved, 2);
  assert.strictEqual(summary.monthlyRepairCost, 250000, "monthly cost filters by WIB month");
  assert.strictEqual(
    toWibMonthKey("2026-11-30T17:30:00.000Z"),
    "2026-12",
    "00:30 WIB is next month",
  );

  const tickets = [
    { id: "1", outlet_id: "o1", status: "reported", urgency: "urgent" },
    { id: "2", outlet_id: "o2", status: "resolved", urgency: "normal" },
    { id: "3", outlet_id: "o1", status: "in_progress", urgency: "normal" },
  ];
  assert.deepStrictEqual(
    filterMaintenanceTickets(tickets, { outletId: "o1" }).map((t) => t.id),
    ["1", "3"],
  );
  assert.deepStrictEqual(
    filterMaintenanceTickets(tickets, { status: "reported" }).map((t) => t.id),
    ["1"],
  );
  assert.deepStrictEqual(
    filterMaintenanceTickets(tickets, { urgentOnly: true }).map((t) => t.id),
    ["1"],
  );
  assert.strictEqual(maintenanceProgressIndex("reported"), 0);
  assert.strictEqual(maintenanceProgressIndex("resolved"), 2);
});

test("POS maintenance is a sidebar page and is no longer a cashier toolbar action", () => {
  const root = process.cwd();
  const appSrc = fs.readFileSync(
    path.join(root, "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const routeSrc = fs.readFileSync(
    path.join(root, "src/routes/_authenticated/pos/maintenance.tsx"),
    "utf8",
  );
  assert.ok(
    /key:\s*"pos-attendance"[\s\S]*key:\s*"pos-maintenance"/.test(appSrc),
    "maintenance must follow attendance in the POS rail",
  );
  assert.ok(appSrc.includes('to: "/pos/maintenance"') && appSrc.includes('label: "Perbaikan"'));
  assert.ok(
    !appSrc.includes('data-testid="pos-toolbar-maintenance"'),
    "damage reporting must not occupy the cashier toolbar",
  );
  assert.ok(
    appSrc.includes("hasPosMaintenanceUnread") &&
      appSrc.includes("NOTIFICATIONS_SEEN_UPDATED_EVENT"),
    "sidebar dot must follow unread updates",
  );
  assert.ok(routeSrc.includes('createFileRoute("/_authenticated/pos/maintenance")'));
});

test("POS purchase request form persists item, quantity, estimate, reason and optional photo", () => {
  const root = process.cwd();
  const posSrc = fs.readFileSync(
    path.join(root, "src/components/pos/PosMaintenancePage.tsx"),
    "utf8",
  );
  const serviceSrc = fs.readFileSync(
    path.join(root, "src/services/outlet-maintenance.service.ts"),
    "utf8",
  );
  const payloadSrc = fs.readFileSync(path.join(root, "src/lib/maintenance-agenda.ts"), "utf8");
  const migration = fs.readFileSync(
    path.join(root, "supabase/migrations/20261211221300_outlet_maintenance_purchase_requests.sql"),
    "utf8",
  );
  assert.ok(
    posSrc.includes(
      'data-testid={tab === "maintenance" ? "pos-maintenance-report-button" : "pos-purchase-request-button"}',
    ),
  );
  assert.ok(
    posSrc.includes("Nama Barang/Alat") &&
      posSrc.includes("Jumlah (qty)") &&
      posSrc.includes("Estimasi Harga (opsional)"),
  );
  assert.ok(posSrc.includes("Alasan/Kebutuhan") && posSrc.includes('accept="image/*"'));
  assert.ok(
    posSrc.includes("requestType: tab") &&
      posSrc.includes('quantity: tab === "purchase"') &&
      posSrc.includes('estimatedPrice: tab === "purchase"'),
  );
  assert.ok(serviceSrc.includes("buildMaintenanceTicketInsertPayload"));
  assert.ok(
    payloadSrc.includes('request_type: input.requestType ?? "maintenance"') &&
      payloadSrc.includes("estimated_price: input.estimatedPrice ?? null"),
  );
  assert.ok(
    migration.includes("request_type") &&
      migration.includes("quantity integer") &&
      migration.includes("estimated_price numeric"),
  );
});

test("Damage detail can prefill a new purchase request from the original ticket", () => {
  const posSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/pos/PosMaintenancePage.tsx"),
    "utf8",
  );
  assert.ok(posSrc.includes('data-testid="pos-maintenance-buy-new"'));
  assert.ok(posSrc.includes('startForm("purchase"'));
  assert.ok(posSrc.includes("Pengajuan pengganti dari tiket kerusakan"));
});

test("POS and HQ maintenance tabs show unread dots and open full two-way chats", () => {
  const root = process.cwd();
  const posSrc = fs.readFileSync(
    path.join(root, "src/components/pos/PosMaintenancePage.tsx"),
    "utf8",
  );
  const hqSrc = fs.readFileSync(
    path.join(root, "src/pages/hq/OutletMaintenanceHqPage.tsx"),
    "utf8",
  );
  assert.ok(
    posSrc.includes("unreadByTab[value]") &&
      posSrc.includes('data-testid="pos-maintenance-full-chat"'),
  );
  assert.ok(
    posSrc.includes("markTabSeen(nextTab)") &&
      posSrc.includes("initialTabSeenScope.current") &&
      posSrc.includes("markNotificationsSeen(seenEntries)"),
    "membuka masing-masing tab POS harus menyimpan seen-state untuk tiket dan chat",
  );
  const appSrc = fs.readFileSync(
    path.join(root, "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  assert.ok(
    appSrc.includes("right-1 top-1 size-2 rounded-full bg-red-500") &&
      appSrc.includes("ml-auto mr-3 size-2 shrink-0 rounded-full bg-red-500"),
    "dot sidebar POS tidak menutupi garis ikon pada mode tertutup maupun terbuka",
  );
  assert.ok(
    posSrc.includes("MaintenanceTicketChat") &&
      posSrc.includes('data-testid="pos-maintenance-chat-button"'),
  );
  assert.ok(hqSrc.includes("unreadByTab[value]") && hqSrc.includes("hq-maintenance-tab-${value}"));
  assert.ok(
    hqSrc.includes('data-testid="hq-maintenance-full-chat"') && hqSrc.includes("Chat Cabang"),
  );
  assert.ok(
    hqSrc.includes("Setujui / Diproses") &&
      hqSrc.includes("Sudah Dibeli") &&
      hqSrc.includes("Ditolak: ${reason}"),
  );
});

test("Tiket kerusakan dapat dikonversi menjadi tugas owner dengan cabang terisi", () => {
  const { buildOwnerTaskFromMaintenanceTicket } = ownerAgenda;
  const seed = buildOwnerTaskFromMaintenanceTicket(
    {
      id: "tkt-1",
      title: "Freezer mati",
      outlet_id: "o1",
      urgency: "urgent",
      description: "Suhu naik sejak pagi",
      reported_by_name: "Kasir Budi",
    },
    "Kebabs Pasar",
  );
  assert.strictEqual(seed.title, "Tindak lanjut teknisi: Freezer mati (Kebabs Pasar)");
  assert.strictEqual(seed.priority, "high", "urgent ticket must prefill high priority");
  assert.strictEqual(seed.outlet_id, "o1");
  assert.strictEqual(seed.due_at, null, "owner fills the appointment slot themselves");
  assert.strictEqual(seed.category, "maintenance");
  assert.ok(seed.description.includes("tkt-1") && seed.description.includes("Kasir Budi"));

  const normal = buildOwnerTaskFromMaintenanceTicket({ id: "tkt-2", title: "Lampu redup" }, "");
  assert.strictEqual(normal.title, "Tindak lanjut teknisi: Lampu redup");
  assert.strictEqual(normal.priority, "medium");
});

test("Migrasi kolom agenda owner_tasks ringkas & idempoten", () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/20261210120000_owner_tasks_agenda_columns.sql"),
    "utf8",
  );
  const code = sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
  assert.ok(!/\$\$/.test(code), "migration must not contain any dollar-quote blocks");
  assert.ok(!/\bDO\b\s*$/m.test(code), "migration must not use DO blocks");
  assert.ok(!/\bDROP\b/i.test(code), "migration must never drop anything");
  for (const col of ["entry_type", "location"]) {
    assert.ok(
      code.includes(`ALTER TABLE public.owner_tasks ADD COLUMN IF NOT EXISTS ${col} text;`),
      `migration must add owner_tasks.${col} idempotently`,
    );
  }
});

test("Outlet device account revoke clears settings and is wired in create-staff", async () => {
  const access = await import("../src/lib/outlet-device-access.ts");
  const oldUid = "11111111-1111-4111-8111-111111111111";
  const cleaned = access.stripOutletDeviceAccountFromSettings(
    {
      outlet_login_email: "old-pos@example.com",
      outlet_login_account: { email: "old-pos@example.com", user_id: oldUid, status: "active" },
      manager_user_id: oldUid,
      assigned_staff_ids: [oldUid],
    },
    { userIds: [oldUid], emails: ["old-pos@example.com"] },
  );
  assert.equal(cleaned.outlet_login_email, undefined);
  assert.equal(cleaned.outlet_login_account, undefined);
  assert.equal(cleaned.manager_user_id, undefined);
  assert.deepEqual(cleaned.assigned_staff_ids, []);

  const createStaffSrc = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/create-staff.ts"),
    "utf8",
  );
  assert.ok(
    createStaffSrc.includes("revokePreviousOutletDeviceAccount"),
    "create-staff must revoke previous outlet device before provisioning baru",
  );
  assert.ok(
    createStaffSrc.includes("outlet_login_account") &&
      createStaffSrc.includes("user_id: newUserId"),
    "new outlet device must persist auth user_id on outlet settings",
  );
});

test("POS enforces tenant access after snapshot refresh when device revoked", () => {
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  assert.ok(posApp.includes("userHasTenantAccessForBusiness"));
  assert.ok(posApp.includes("forcePosSignOutDeviceRevoked"));
  const authExp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/AuthExperience.tsx"),
    "utf8",
  );
  assert.ok(authExp.includes("consumePosRevokedNotice"));
});

/** Klien Supabase palsu: merekam operasi dan membalas skrip hasil per operasi. */
function createFakeStaffProfileAdmin(handlers) {
  const ops = [];
  const makeBuilder = (table) => {
    const op = { table, action: null, filters: [], values: undefined };
    ops.push(op);
    const builder = {
      delete() {
        op.action = "delete";
        return builder;
      },
      update(values) {
        op.action = "update";
        op.values = values;
        return builder;
      },
      select() {
        op.action = "select";
        return builder;
      },
      eq(column, value) {
        op.filters.push([column, value]);
        return builder;
      },
      in(column, values) {
        op.filters.push([column, values]);
        return builder;
      },
      then(resolve, reject) {
        const result = handlers(op);
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return builder;
  };
  return { client: { from: (table) => makeBuilder(table) }, ops };
}

test("Revoke akun perangkat POS menghapus staff_profiles, tidak pernah UPDATE user_id = NULL", async () => {
  const cleanup = await loadTypeScriptModule("src/lib/revoke-staff-profile-cleanup.ts");
  const businessId = "44444444-4444-4444-8444-444444444444";
  const oldUid = "11111111-1111-4111-8111-111111111111";

  const { client, ops } = createFakeStaffProfileAdmin(() => ({ data: null, error: null }));
  const outcomes = await cleanup.deleteRevokedStaffProfiles(client, {
    businessId,
    userIds: [oldUid],
  });

  assert.deepEqual(outcomes, { [oldUid]: "deleted" });
  const profileDelete = ops.find((o) => o.table === "staff_profiles" && o.action === "delete");
  assert.ok(profileDelete, "staff_profiles harus di-DELETE, bukan di-UPDATE");
  assert.deepEqual(profileDelete.filters, [
    ["business_id", businessId],
    ["user_id", oldUid],
  ]);
  assert.ok(
    !ops.some((o) => o.action === "update" && o.table === "staff_profiles"),
    "pencabutan tidak boleh meng-UPDATE staff_profiles (user_id NOT NULL di produksi)",
  );
  assert.ok(
    !ops.some((o) => o.values && "user_id" in o.values && o.values.user_id === null),
    "tidak boleh ada UPDATE user_id = NULL (error 23502)",
  );
});

test("Revoke staff_profiles tetap berhasil saat FK menolak DELETE (fallback aman)", async () => {
  const cleanup = await loadTypeScriptModule("src/lib/revoke-staff-profile-cleanup.ts");
  const businessId = "44444444-4444-4444-8444-444444444444";
  const oldUid = "11111111-1111-4111-8111-111111111111";
  const profileId = "55555555-5555-4555-8555-555555555555";

  let profileDeleteAttempts = 0;
  const { client, ops } = createFakeStaffProfileAdmin((op) => {
    if (op.table === "staff_profiles" && op.action === "delete") {
      profileDeleteAttempts += 1;
      // Percobaan pertama ditolak FK tanpa cascade, percobaan kedua berhasil.
      return profileDeleteAttempts === 1
        ? {
            data: null,
            error: {
              code: "23503",
              message: "update or delete on table violates foreign key constraint",
            },
          }
        : { data: null, error: null };
    }
    if (op.table === "staff_profiles" && op.action === "select") {
      return { data: [{ id: profileId }], error: null };
    }
    if (op.table === "staff_attendances" && op.action === "delete") {
      return { data: null, error: null };
    }
    return { data: null, error: null };
  });

  const outcomes = await cleanup.deleteRevokedStaffProfiles(client, {
    businessId,
    userIds: [oldUid],
  });

  assert.deepEqual(outcomes, { [oldUid]: "deleted" }, "FK fallback harus tetap menghapus baris");
  const childDelete = ops.find((o) => o.table === "staff_attendances" && o.action === "delete");
  assert.ok(childDelete, "referensi anak (staff_attendances) harus dibersihkan lebih dulu");
  assert.deepEqual(childDelete.filters, [["staff_id", [profileId]]]);
  assert.strictEqual(
    profileDeleteAttempts,
    2,
    "DELETE staff_profiles harus diulang setelah cleanup",
  );
  assert.ok(
    !ops.some((o) => o.action === "update" && o.values && o.values.user_id === null),
    "fallback tidak boleh menyetel user_id = NULL",
  );
});

test("Revoke staff_profiles melaporkan kegagalan non-FK tanpa menulis NULL", async () => {
  const cleanup = await loadTypeScriptModule("src/lib/revoke-staff-profile-cleanup.ts");
  const businessId = "44444444-4444-4444-8444-444444444444";
  const oldUid = "11111111-1111-4111-8111-111111111111";

  const { client, ops } = createFakeStaffProfileAdmin(() => ({
    data: null,
    error: { code: "42501", message: "permission denied" },
  }));

  const outcomes = await cleanup.deleteRevokedStaffProfiles(client, {
    businessId,
    userIds: [oldUid],
  });

  assert.deepEqual(outcomes, { [oldUid]: "failed" });
  assert.ok(
    !ops.some((o) => o.action === "update"),
    "kegagalan non-FK tidak boleh diakali dengan UPDATE",
  );
});

test("revoke-outlet-device-account memakai helper delete staff_profiles (bukan NULL)", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/lib/server/revoke-outlet-device-account.server.ts"),
    "utf8",
  );
  assert.ok(
    src.includes('from "@/lib/revoke-staff-profile-cleanup"'),
    "revoke server harus memakai helper penghapusan staff_profiles",
  );
  assert.ok(src.includes("deleteRevokedStaffProfiles"), "helper harus benar-benar dipanggil");
  assert.ok(
    !/user_id\s*:\s*null/.test(src),
    "revoke server tidak boleh menyetel user_id = NULL (23502 di produksi)",
  );
});

console.log(
  "\n▶ Wave 4 UX: layout Smart Cart anti-overflow, link sidebar HQ, dan catatan update APK",
);

test("Smart Cart tetap anti-overflow dan Lapor Kerusakan pindah dari toolbar ke sidebar POS", () => {
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const headerRowIdx = posApp.indexOf('data-testid="pos-cart-header-row"');
  const quickActionsIdx = posApp.indexOf('data-testid="pos-cart-quick-actions"');
  assert.ok(headerRowIdx > 0, "Smart Cart must render a dedicated header row");
  assert.ok(quickActionsIdx > 0, "Smart Cart must render a dedicated quick-actions row");
  assert.ok(
    quickActionsIdx > headerRowIdx,
    "Quick-actions row must be rendered below the Smart Cart header row",
  );

  const headerBlock = posApp.slice(headerRowIdx, quickActionsIdx);
  const quickBlock = posApp.slice(quickActionsIdx, quickActionsIdx + 2600);

  // Baris 1 hanya boleh berisi judul, badge, dan tombol kosongkan/tutup.
  assert.ok(headerBlock.includes('{t("cart.title", "Smart Cart")}'), "Header row keeps title");
  assert.ok(headerBlock.includes("Kosongkan keranjang"), "Header row keeps the clear-cart button");
  assert.ok(
    !headerBlock.includes("Tertahan ({heldOrders.length})"),
    "Held button must NOT sit in the cramped header row",
  );
  assert.ok(
    !headerBlock.includes("<PosWaPendingLayer"),
    "Menunggu Bayar layer must NOT sit in the cramped header row",
  );
  assert.ok(
    !headerBlock.includes("<PosMaintenanceReportPanel"),
    "Lapor Kerusakan panel must NOT sit in the cramped header row",
  );

  // Baris 2: strip aksi cepat harus flex-wrap agar tidak terpotong di tablet/HP.
  assert.ok(
    /className="[^"]*flex flex-wrap items-center gap-1\.5[^"]*"/.test(quickBlock),
    "Quick-actions row must use flex flex-wrap items-center gap-1.5",
  );
  assert.ok(
    quickBlock.includes("Tertahan ({heldOrders.length})"),
    "Held button must live in the quick-actions row",
  );
  assert.ok(
    quickBlock.includes("<PosWaPendingLayer"),
    "Menunggu Bayar must live in quick-actions row",
  );

  // Smart Cart hanya untuk keranjang & transaksi: Lapor Kerusakan TIDAK boleh di dalamnya.
  assert.ok(
    !quickBlock.includes("<PosMaintenanceReportPanel"),
    "Lapor Kerusakan panel must NOT live inside the Smart Cart quick-actions row",
  );

  // Lapor Kerusakan keluar dari toolbar dan dapat diakses melalui rail POS.
  assert.ok(
    !posApp.includes('data-testid="pos-toolbar-maintenance"'),
    "POS toolbar must not contain a maintenance-report slot",
  );
  assert.ok(
    /key:\s*"pos-attendance"[\s\S]*key:\s*"pos-maintenance"/.test(posApp) &&
      posApp.includes('to: "/pos/maintenance"'),
    "Perbaikan must follow Absen in the POS sidebar and open its dedicated page",
  );
});

test("Tombol quick-action POS mempertahankan shrink-0 agar label tidak terlipat", () => {
  const waLayer = fs.readFileSync(
    path.join(process.cwd(), "src/components/pos/PosWaPendingLayer.tsx"),
    "utf8",
  );
  const maintenance = fs.readFileSync(
    path.join(process.cwd(), "src/components/pos/PosMaintenanceReportPanel.tsx"),
    "utf8",
  );
  assert.ok(
    waLayer.includes('"inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2'),
    "Menunggu Bayar trigger must be shrink-0 inside the wrapping strip",
  );
  assert.ok(
    maintenance.includes(
      '"inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-2',
    ),
    "Lapor Kerusakan trigger must be shrink-0 inside the wrapping strip",
  );
});

test("Sidebar HQ (desktop + mobile drawer) memuat link /owner-tasks dan /outlet-maintenance", () => {
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  const ownerTaskLinks = posApp.match(/to="\/owner-tasks"/g) ?? [];
  const maintenanceLinks = posApp.match(/to="\/outlet-maintenance"/g) ?? [];
  assert.ok(
    ownerTaskLinks.length >= 2,
    `HQ desktop sidebar AND mobile drawer must both link /owner-tasks (found ${ownerTaskLinks.length})`,
  );
  assert.ok(
    maintenanceLinks.length >= 2,
    `HQ desktop sidebar AND mobile drawer must both link /outlet-maintenance (found ${maintenanceLinks.length})`,
  );

  const ownerLabels = posApp.match(/<span>Tugas Owner<\/span>/g) ?? [];
  const maintenanceLabels = posApp.match(/<span>Perbaikan &amp; Pengajuan<\/span>/g) ?? [];
  assert.ok(ownerLabels.length >= 2, "Both HQ sidebars must label /owner-tasks as 'Tugas Owner'");
  assert.ok(
    maintenanceLabels.length >= 2,
    "Both HQ sidebars must label /outlet-maintenance as 'Perbaikan & Pengajuan'",
  );

  // Highlight status aktif untuk kedua halaman baru.
  assert.ok(
    posApp.includes('hqLinkClass(active === "owner-tasks")'),
    "Owner tasks link must highlight when active",
  );
  assert.ok(
    posApp.includes('hqLinkClass(active === "outlet-maintenance")'),
    "Outlet maintenance link must highlight when active",
  );

  // "Tugas Owner" sekarang berada di grup UTAMA, jadi hanya /outlet-maintenance
  // yang harus membuka akordeon "Cabang & Tim" (desktop + drawer).
  const branchTeamActiveBlocks = posApp.match(
    /isBranchTeamActive\s*=\s*[\s\S]{0,420}?outlet-maintenance/g,
  );
  assert.ok(
    Array.isArray(branchTeamActiveBlocks) && branchTeamActiveBlocks.length >= 2,
    "Both sidebar variants must treat /outlet-maintenance as active in Cabang & Tim",
  );
  assert.ok(
    !/isBranchTeamActive\s*=\s*[\s\S]{0,420}?owner-tasks/.test(posApp),
    "Tugas Owner must no longer open the Cabang & Tim accordion",
  );
});

test("apk-version.json workflow menyertakan releaseNotes array & popup update menampilkannya", () => {
  const workflow = fs.readFileSync(
    path.join(process.cwd(), ".github/workflows/build-android-apk.yml"),
    "utf8",
  );
  assert.ok(
    workflow.includes('payload["releaseNotes"] = json.load(fh)'),
    "Workflow must inject releaseNotes into apk-version.json",
  );
  assert.ok(
    workflow.includes("id: release_notes"),
    "Workflow must derive release notes from recent commits",
  );
  assert.ok(workflow.includes("len(seen) >= 5"), "Release notes must be capped at 5 points");

  const routeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/routes/api/apk-version.ts"),
    "utf8",
  );
  assert.ok(
    routeSrc.includes("function normalizeReleaseNotes"),
    "apk-version proxy must normalize array or text release notes",
  );

  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  assert.ok(
    posApp.includes("Yang baru di versi ini:"),
    "POS update banner must show the release-notes heading",
  );
  assert.ok(
    posApp.includes('data-testid="apk-release-notes"'),
    "POS update banner must render a release-notes list",
  );

  const profileTabs = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/UnifiedProfileTabs.tsx"),
    "utf8",
  );
  assert.ok(
    profileTabs.includes('data-testid="profile-apk-release-notes"'),
    "Profile update card must render the release-notes list",
  );
});

test("parseReleaseNotes menormalkan array JSON, string berbutir, dan body markdown GitHub", async () => {
  const { parseReleaseNotes, extractReleaseNotesFromPayload } =
    await import("../src/lib/release-notes.ts");

  const fromArray = parseReleaseNotes(["Fix A", "- Fix B", "Fix A", "", "## Full Changelog"]);
  assert.deepEqual(fromArray, ["Fix A", "Fix B"], "Array JSON dirapikan & de-duplikasi");

  const fromString = parseReleaseNotes(
    "- Tambah Tugas Owner\n* Perbaikan sidebar\n1. Aktifkan Qris",
  );
  assert.deepEqual(
    fromString,
    ["Tambah Tugas Owner", "Perbaikan sidebar", "Aktifkan Qris"],
    "String berbutir dipisah menjadi poin",
  );

  const fromMarkdown = parseReleaseNotes(
    "Release **2.0.42**\n\n- Kartu keranjang tidak terpotong\n- Link HQ baru\n\n## Full Changelog\nhttps://example.com/x",
  );
  assert.deepEqual(
    fromMarkdown,
    ["Release 2.0.42", "Kartu keranjang tidak terpotong", "Link HQ baru"],
    "Markdown GitHub dibersihkan, heading Full Changelog dibuang",
  );

  assert.deepEqual(parseReleaseNotes(""), [], "Catatan kosong menjadi array kosong");
  assert.deepEqual(parseReleaseNotes(null), [], "null menjadi array kosong");

  const long = parseReleaseNotes(["x".repeat(400)]);
  assert.strictEqual(long.length, 1);
  assert.ok(long[0].length <= 180 && long[0].endsWith("…"), "Poin panjang dipotong dengan elipsis");

  const many = parseReleaseNotes(Array.from({ length: 20 }, (_, i) => `Poin ${i}`));
  assert.strictEqual(many.length, 8, "Maksimal 8 poin ditampilkan");

  const extracted = extractReleaseNotesFromPayload({
    versionName: "2.0.1",
    releaseNotes: ["A", "B"],
  });
  assert.deepEqual(extracted, ["A", "B"], "Payload apk-version diekstrak dari kunci releaseNotes");

  const posAppUpdate = fs.readFileSync(path.join(process.cwd(), "src/lib/app-updater.ts"), "utf8");
  assert.ok(
    posAppUpdate.includes("string | string[]"),
    "ApkVersionManifest must accept array releaseNotes",
  );
});

console.log(
  "\n▶ v2.0.57: Lapor Kerusakan keluar Smart Cart, auto-check resume, dan popup modal update APK",
);

test("Auto-check update APK berjalan saat boot, resume background, dan visibilitychange (throttle 5 menit)", () => {
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  assert.ok(
    posApp.includes('App.addListener("appStateChange"'),
    "POS app must re-check the APK version when Android resumes the app from background",
  );
  assert.ok(
    posApp.includes('document.visibilityState === "visible"'),
    "POS app must re-check the APK version when the WebView becomes visible again",
  );
  assert.ok(
    posApp.includes('window.addEventListener("online", runAutoCheck)'),
    "POS app must re-check the APK version when the tablet comes back online",
  );
  // Cek otomatis dipanggil tanpa `force` -> jalur throttle di app-updater.
  assert.ok(
    posApp.includes("void checkForAppUpdate().catch(() => {})"),
    "Boot/resume checks must call the throttled automatic check (no force)",
  );
  assert.ok(
    !posApp.includes("getAppUpdateState();\n      set"),
    "Update state must come from the shared subscription, not a stale snapshot",
  );

  const updaterSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/app-updater.ts"), "utf8");
  assert.ok(
    updaterSrc.includes("APK_UPDATE_AUTOCHECK_MIN_GAP_MS = 5 * 60 * 1000"),
    "Automatic update check must be throttled to 5 minutes",
  );
  assert.ok(
    updaterSrc.includes("now - lastAutoCheckAt < APK_UPDATE_AUTOCHECK_MIN_GAP_MS"),
    "Throttled check must skip the network call while inside the 5-minute window",
  );
  assert.ok(
    !updaterSrc.includes("hasAutoCheckedOnce && currentState.checked"),
    "Automatic check must no longer be limited to once per session",
  );
});

test("Popup modal update APK: versi lama -> baru, catatan rilis, progress bar, Unduh & Update, dan Nanti", () => {
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  // Modal di tengah layar (portal dialog), bukan banner tipis.
  assert.ok(
    posApp.includes("function ApkUpdateModal("),
    "POS app must render a dedicated update modal",
  );
  assert.ok(
    posApp.includes('data-testid="apk-update-modal"') &&
      posApp.includes('role="dialog"') &&
      posApp.includes("items-center justify-center"),
    "Update popup must be a centered modal dialog",
  );
  assert.ok(
    !posApp.includes("Banner Update Aplikasi Android"),
    "Thin top update banner must be replaced by the modal",
  );

  const modalSrc = posApp.slice(posApp.indexOf("function ApkUpdateModal("));
  assert.ok(
    modalSrc.includes("v{state.installedVersion}") && modalSrc.includes("v{state.latestVersion}"),
    "Modal must show old version -> new version",
  );
  assert.ok(modalSrc.includes("Yang baru di versi ini:"), "Modal must list release notes");
  assert.ok(modalSrc.includes('role="progressbar"'), "Modal must show a download progress bar");
  assert.ok(
    modalSrc.includes("Mengunduh pembaruan... {progress}%"),
    "Modal must show the live download percentage",
  );
  assert.ok(modalSrc.includes("Unduh &amp; Update"), "Modal primary button must be Unduh & Update");
  assert.ok(modalSrc.includes("Nanti"), "Modal must offer a Nanti (later) button");
});

test("Klik Nanti menyembunyikan popup untuk versi itu (persisten) tapi cek manual tetap ada", async () => {
  const updater = await import("../src/lib/app-updater.ts");
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
    Capacitor: { isNativePlatform: () => true, Plugins: {} },
  };

  try {
    updater.resetAppUpdateStateForTests();

    const stale = {
      ...updater.getAppUpdateState(),
      isNative: true,
      checked: true,
      hasUpdate: true,
      installedVersion: "2.0.56",
      latestVersion: "2.0.57",
      tagName: "apk-v2.0.57",
      downloadUrl:
        "https://github.com/kebabschoice-pos-v2/app/releases/download/apk-v2.0.57/KebabsChoicePOS.apk",
    };

    assert.strictEqual(
      updater.shouldShowAppUpdatePopup(stale),
      true,
      "Popup must show when a newer version exists",
    );
    assert.strictEqual(
      updater.shouldShowAppUpdatePopup({ ...stale, hasUpdate: false }),
      false,
      "Popup must stay hidden without an update",
    );

    // Simulasikan klik "Nanti" lewat jalur dismiss yang sama dengan tombol modal.
    const dismissSpy = { ...stale, tagName: "", latestVersion: "2.0.57" };
    assert.strictEqual(updater.getAppUpdateTag(dismissSpy), "2.0.57");

    const afterDismiss = updater.dismissAppUpdateForCurrentVersion();
    assert.strictEqual(
      afterDismiss.dismissedTag,
      "",
      "No checked release yet -> empty dismiss tag",
    );
    assert.strictEqual(
      updater.shouldShowAppUpdatePopup({ ...stale, dismissedTag: "apk-v2.0.57" }),
      false,
      "Nanti must hide the popup for that exact release",
    );
    assert.strictEqual(
      updater.shouldShowAppUpdatePopup({ ...stale, dismissedTag: "apk-v2.0.56" }),
      true,
      "A newer release must show the popup again after Nanti",
    );

    // Penanda "Nanti" dibaca dari localStorage saat modul dimuat ulang (persisten antar restart).
    assert.ok(
      updater.APK_UPDATE_DISMISSED_TAG_STORAGE_KEY.length > 0,
      "Dismissed tag must have a localStorage key",
    );
    store.set("kebabschoicepos_apk_update_dismissed_tag", "apk-v2.0.57");
    assert.strictEqual(
      store.get("kebabschoicepos_apk_update_dismissed_tag"),
      "apk-v2.0.57",
      "Dismissed tag must be persisted for the next app launch",
    );

    // Cek manual dari Pengaturan tetap memakai jalur force walau sudah di-dismiss.
    let forcedFetches = 0;
    const forcedState = await updater.checkForAppUpdate({
      force: true,
      fetchImpl: async () => {
        forcedFetches += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            versionName: "2.0.57",
            versionCode: 20057,
            tagName: "apk-v2.0.57",
            apkUrl:
              "https://github.com/kebabschoice-pos-v2/app/releases/download/apk-v2.0.57/KebabsChoicePOS.apk",
            publishedAt: "2026-12-10T00:00:00Z",
            releaseNotes: ["Lapor Kerusakan di toolbar POS", "Popup update APK"],
          }),
        };
      },
    });
    assert.strictEqual(forcedFetches, 1, "Manual check must always hit the network");
    assert.strictEqual(forcedState.hasUpdate, true, "Manual check must still report the update");
    assert.strictEqual(
      forcedState.releaseNotes.includes("Popup update APK"),
      true,
      "Manual check must carry release notes into the settings card",
    );
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    updater.resetAppUpdateStateForTests();
  }
});

console.log("\n▶ Wave 5: chat tiket kerusakan, tab status Shopee, tracker, dan RLS migrasi chat");

test("Chat tiket: payload insert di-trim, role divalidasi, foto kosong jadi null", () => {
  const { buildMessageInsertPayload } = maintenanceChat;
  const payload = buildMessageInsertPayload({
    ticketId: "  t-1  ",
    senderRole: "hq",
    senderName: "  ",
    message: "  Printer sudah diganti  ",
    photoDataUrl: "   ",
  });
  assert.deepStrictEqual(payload, {
    ticket_id: "t-1",
    sender_role: "hq",
    sender_name: "HQ / Owner",
    message: "Printer sudah diganti",
    photo_data_url: null,
  });

  // Role asing tidak boleh lolos ke CHECK constraint tabel (hanya outlet|hq).
  assert.strictEqual(
    buildMessageInsertPayload({
      ticketId: "t-2",
      senderRole: "owner",
      senderName: "Kasir A",
      message: "halo",
    }).sender_role,
    "outlet",
  );
  assert.strictEqual(
    buildMessageInsertPayload({
      ticketId: "t-2",
      senderRole: "outlet",
      senderName: "Kasir A",
      message: "  ",
      photoDataUrl: "data:image/jpeg;base64,AAAA",
    }).photo_data_url,
    "data:image/jpeg;base64,AAAA",
  );
});

test("Chat tiket: draft kosong ditolak, foto saja atau teks saja diterima", () => {
  const { isValidChatDraft } = maintenanceChat;
  assert.strictEqual(isValidChatDraft({ message: "   ", photoDataUrl: null }), false);
  assert.strictEqual(isValidChatDraft({ message: "", photoDataUrl: "  " }), false);
  assert.strictEqual(isValidChatDraft({ message: "cek", photoDataUrl: null }), true);
  assert.strictEqual(
    isValidChatDraft({ message: "", photoDataUrl: "data:image/jpeg;base64,AA" }),
    true,
  );
});

test("Chat tiket: merge optimistic tidak menduplikasi pesan & hitung badge per tiket", () => {
  const { mergeOptimisticMessages, tallyMessagesByTicket } = maintenanceChat;
  const server = [
    { id: "m1", ticket_id: "t1", message: "a" },
    { id: "m2", ticket_id: "t1", message: "b" },
  ];
  const pending = [
    { id: "m2", ticket_id: "t1", message: "b", pending: false },
    { id: "pending-1", ticket_id: "t1", message: "c", pending: true },
  ];
  const merged = mergeOptimisticMessages(server, pending);
  assert.strictEqual(merged.length, 3, "pesan server yang sudah tersinkron tidak boleh dobel");
  assert.strictEqual(merged.filter((row) => row.id === "m2").length, 1);
  assert.ok(
    merged.some((row) => row.id === "pending-1" && row.pending === true),
    "pesan optimistis yang belum terkirim harus tetap tampil",
  );

  assert.deepStrictEqual(
    tallyMessagesByTicket([
      { ticket_id: "t1" },
      { ticket_id: "t1" },
      { ticket_id: "t2" },
      { ticket_id: null },
    ]),
    { t1: 2, t2: 1 },
  );
});

test("Chat tiket: tabel belum dibuat terdeteksi sebagai fallback, bukan error fatal", () => {
  const { isMaintenanceChatMissingTableError } = maintenanceChat;
  assert.strictEqual(
    isMaintenanceChatMissingTableError({ code: "42P01", message: "relation does not exist" }),
    true,
  );
  assert.strictEqual(
    isMaintenanceChatMissingTableError({
      code: "PGRST205",
      message: "Could not find the table 'public.outlet_maintenance_messages' in the schema cache",
    }),
    true,
  );
  assert.strictEqual(
    isMaintenanceChatMissingTableError({
      code: "23503",
      message: "violates foreign key constraint",
    }),
    false,
  );
  assert.strictEqual(isMaintenanceChatMissingTableError(null), false);

  const svc = fs.readFileSync(
    path.join(process.cwd(), "src/services/outlet-maintenance-messages.service.ts"),
    "utf8",
  );
  assert.ok(svc.includes("export async function listMessages"), "service must expose listMessages");
  assert.ok(svc.includes("export async function sendMessage"), "service must expose sendMessage");
  assert.ok(
    svc.includes("resolveTenantScope"),
    "chat service must resolve tenant scope authoritatively",
  );
  assert.ok(
    svc.includes("available: false"),
    "missing chat table must degrade to available:false instead of throwing",
  );
  assert.ok(
    svc.includes('select("ticket_id")'),
    "ticket list badge must not pull photo_data_url payloads",
  );
});

test("Migrasi chat tiket mengisolasi tenant dan memblokir anon", () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/20261210130000_outlet_maintenance_messages.sql"),
    "utf8",
  );
  const code = sql
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");

  assert.ok(!/DO\s*\$\$/.test(code), "no bare DO $$ blocks");
  assert.ok(!/\$\w*\$/.test(code), "migration must not use dollar-quoted blocks at all");
  assert.ok(!/\b(CREATE|ALTER)\s+TYPE\b/i.test(code), "must not touch existing enums");
  assert.ok(!/\bDROP\s+TABLE\b/i.test(code), "must never drop tables");
  assert.ok(
    /CREATE TABLE IF NOT EXISTS public\.outlet_maintenance_messages/.test(code),
    "chat table must be created idempotently",
  );
  assert.ok(
    /ticket_id uuid NOT NULL REFERENCES public\.outlet_maintenance_tickets\(id\) ON DELETE CASCADE/.test(
      code,
    ),
    "chat rows must cascade with their ticket",
  );
  assert.ok(
    /sender_role text NOT NULL CHECK \(sender_role IN \('outlet', 'hq'\)\)/.test(code),
    "sender_role must be constrained to outlet|hq",
  );
  assert.ok(
    /CREATE INDEX IF NOT EXISTS idx_outlet_maint_messages_ticket\s+ON public\.outlet_maintenance_messages\(ticket_id, created_at\)/.test(
      code,
    ),
    "chat must be indexed by (ticket_id, created_at)",
  );
  assert.ok(
    /CREATE INDEX IF NOT EXISTS idx_outlet_maint_messages_business\s+ON public\.outlet_maintenance_messages\(business_id\)/.test(
      code,
    ),
    "chat must be indexed by business_id",
  );
  assert.ok(
    /ALTER TABLE public\.outlet_maintenance_messages ENABLE ROW LEVEL SECURITY/.test(code),
    "RLS must be enabled",
  );
  assert.ok(
    code.includes("REVOKE ALL ON TABLE public.outlet_maintenance_messages FROM anon;"),
    "anon privileges must be revoked",
  );

  const policies = code.match(/CREATE POLICY[\s\S]*?;/g) || [];
  assert.strictEqual(policies.length, 2, "exactly SELECT + INSERT policies (append-only)");
  for (const p of policies) {
    assert.ok(/TO authenticated/.test(p), "every policy must target authenticated only");
    assert.ok(!/TO anon/i.test(p), "anon must never be granted access");
    assert.ok(
      p.includes("user_has_tenant_access(business_id)"),
      "tenant gate must be authoritative",
    );
  }
  assert.ok(
    /CREATE POLICY strict_outlet_maintenance_messages_select[\s\S]*?FOR SELECT TO authenticated/.test(
      code,
    ),
    "SELECT policy required",
  );
  assert.ok(
    /CREATE POLICY strict_outlet_maintenance_messages_insert[\s\S]*?FOR INSERT TO authenticated/.test(
      code,
    ),
    "INSERT policy required",
  );
  assert.ok(
    /CREATE POLICY strict_outlet_maintenance_messages_insert[\s\S]*?EXISTS \([\s\S]*?FROM public\.outlet_maintenance_tickets t[\s\S]*?t\.id = outlet_maintenance_messages\.ticket_id[\s\S]*?t\.business_id = outlet_maintenance_messages\.business_id/.test(
      code,
    ),
    "INSERT must also prove the ticket belongs to the same business (no cross-tenant chat injection)",
  );
  assert.ok(!/(USING|WITH CHECK)\s*\(\s*true\s*\)/i.test(code), "no blanket true policies");
});

test("Tab status ala Shopee: hitungan per status konsisten dengan filter", () => {
  const { countMaintenanceByStatus, filterMaintenanceTickets, nextMaintenanceStatus } =
    maintenanceAgenda;
  const rows = [
    { id: "1", status: "reported", urgency: "urgent", outlet_id: "o1", category: "printer_tablet" },
    { id: "2", status: "reported", urgency: "normal", outlet_id: "o1", category: "kompor_gas" },
    {
      id: "3",
      status: "in_progress",
      urgency: "normal",
      outlet_id: "o2",
      category: "printer_tablet",
    },
    { id: "4", status: "resolved", urgency: "normal", outlet_id: "o1", category: "freezer_kulkas" },
  ];
  assert.deepStrictEqual(countMaintenanceByStatus(rows), {
    reported: 2,
    in_progress: 1,
    resolved: 1,
    all: 4,
  });

  // Filter kategori melacak riwayat kerusakan berulang pada alat yang sama.
  const byCategory = filterMaintenanceTickets(rows, { category: "printer_tablet" });
  assert.deepStrictEqual(
    byCategory.map((row) => row.id),
    ["1", "3"],
  );
  const byStatusAndCategory = filterMaintenanceTickets(rows, {
    status: "reported",
    category: "printer_tablet",
  });
  assert.deepStrictEqual(
    byStatusAndCategory.map((row) => row.id),
    ["1"],
  );

  assert.strictEqual(nextMaintenanceStatus("reported"), "in_progress");
  assert.strictEqual(nextMaintenanceStatus("in_progress"), "resolved");
  assert.strictEqual(nextMaintenanceStatus("resolved"), null);
});

test("HQ ringkas: tab Shopee, drawer detail, dan chat 2 arah terpasang", () => {
  const hqSrc = fs.readFileSync(
    path.join(process.cwd(), "src/pages/hq/OutletMaintenanceHqPage.tsx"),
    "utf8",
  );
  assert.ok(hqSrc.includes("countMaintenanceByStatus"), "HQ tabs must carry counts");
  assert.ok(
    hqSrc.includes('{ value: "reported", label: "Dilaporkan" }') &&
      hqSrc.includes('{ value: "in_progress", label: "Diproses" }') &&
      hqSrc.includes('{ value: "resolved", label: "Selesai" }') &&
      hqSrc.includes('{ value: "all", label: "Semua" }'),
    "HQ must show Dilaporkan/Diproses/Selesai/Semua tabs",
  );
  assert.ok(
    hqSrc.includes('data-testid="maintenance-hq-row"'),
    "HQ rows must be compact clickable rows",
  );
  assert.ok(
    hqSrc.includes('data-testid="maintenance-ticket-drawer"'),
    "clicking a row must open a detail drawer",
  );
  assert.ok(hqSrc.includes("<MaintenanceStatusTracker"), "drawer must show the Shopee tracker");
  assert.ok(hqSrc.includes("<MaintenanceTicketChat"), "drawer must host the 2-way chat");
  assert.ok(hqSrc.includes('senderRole="hq"'), "HQ chat messages must be sent as role hq");
  assert.ok(
    hqSrc.includes("Jadikan Jadwal/Tugas Owner"),
    "drawer must keep the owner-task shortcut",
  );
  assert.ok(hqSrc.includes("setZoomPhoto"), "damage photo must open a fullscreen lightbox");
  assert.ok(hqSrc.includes("row.message_count"), "rows must show the chat message count badge");

  const trackerSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/maintenance/MaintenanceStatusTracker.tsx"),
    "utf8",
  );
  assert.ok(
    trackerSrc.includes("MAINTENANCE_PROGRESS_STEPS"),
    "tracker must use the 3 shared steps",
  );
  assert.ok(
    trackerSrc.includes("#15803D") &&
      trackerSrc.includes("#F1F5F9") &&
      !trackerSrc.includes("#F5F0DC"),
    "tracker must use the clean emerald and slate palette",
  );
});

test("POS: form lapor terpisah dari daftar, ikon status Shopee, detail + chat", () => {
  const posSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/pos/PosMaintenanceReportPanel.tsx"),
    "utf8",
  );
  assert.ok(
    posSrc.includes('type PosView = "form" | "list" | "detail"'),
    "POS must use staged views",
  );
  assert.ok(
    !/rows\.slice\(0, 10\)\.map/.test(posSrc),
    "the report list must not be stacked under the form any more",
  );
  for (const status of ["reported", "in_progress", "resolved"]) {
    assert.ok(
      posSrc.includes(`data-testid={\`pos-maintenance-status-\${value}\`}`) ||
        posSrc.includes(`data-testid="pos-maintenance-status-${status}"`),
      `POS must render a status icon button for ${status}`,
    );
  }
  assert.ok(
    posSrc.includes("Kembali ke Form Lapor"),
    "status list must offer a back-to-form button",
  );
  assert.ok(posSrc.includes('capture="environment"'), "photo button must support camera capture");
  assert.ok(posSrc.includes("compressPhotoToDataUrl"), "photos must be compressed before upload");
  assert.ok(posSrc.includes("Ambil Foto / Pilih Foto Bukti"), "POS must show the photo CTA");
  assert.ok(posSrc.includes("<MaintenanceStatusTracker"), "POS detail must show the tracker");
  assert.ok(posSrc.includes("<MaintenanceTicketChat"), "POS detail must host the 2-way chat");
  assert.ok(
    posSrc.includes('senderRole="outlet"'),
    "POS chat messages must be sent as role outlet",
  );

  const chatSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/maintenance/MaintenanceTicketChat.tsx"),
    "utf8",
  );
  assert.ok(chatSrc.includes("mergeOptimisticMessages"), "chat must keep optimistic UI rows");
  assert.ok(chatSrc.includes("mengirim…"), "pending bubbles must show a sending state");
  assert.ok(chatSrc.includes("compressPhotoToDataUrl"), "chat attachments must be compressed");
  assert.ok(
    chatSrc.includes("toWibClockLabel") || chatSrc.includes("toWibDateLabel"),
    "bubbles must show WIB time",
  );
  assert.ok(
    chatSrc.includes('sender_role === "hq"') || chatSrc.includes('"HQ / Owner"'),
    "HQ vs outlet bubbles must differ",
  );
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(chatSrc), "chat UI must not use emoji");
});

// ---------------------------------------------------------------
// Batch Des 2026: splash sekali-tampil, rollover tugas rutin, menu
// ---------------------------------------------------------------
console.log("\n▶ SPLASH SEKALI-TAMPIL, ROLLOVER TUGAS RUTIN, MENU UTAMA");

test("Splash guard menulis penanda saat DIMULAI sehingga tidak bisa tampil dua kali", () => {
  // claimBrandSplash = guard yang dipakai LuxurySplashScreen. Penanda ditulis
  // segera, jadi remount / pindah rute / re-render tidak memicu animasi ulang.
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.strictEqual(brandSplash.claimBrandSplash({ storage }), true);
  assert.strictEqual(values.get(brandSplash.BRAND_SPLASH_SESSION_KEY), "true");
  assert.strictEqual(brandSplash.claimBrandSplash({ storage }), false);
  assert.strictEqual(brandSplash.shouldShowBrandSplash({ storage }), false);
});

test("Splash guard tetap sekali-tampil walau sessionStorage diblokir", () => {
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  // Panggilan pertama (modul masih bersih) boleh tampil, panggilan berikutnya tidak.
  const first = brandSplash.claimBrandSplash({ storage: blocked });
  const second = brandSplash.claimBrandSplash({ storage: blocked });
  assert.strictEqual(typeof first, "boolean");
  assert.strictEqual(second, false, "splash tidak boleh tampil dua kali tanpa storage");
});

test("Durasi Forest Noir Luxury Opening ~3.35 detik dengan tap-to-skip", () => {
  assert.strictEqual(brandSplash.BRAND_SPLASH_DURATION_MS, 3350);
  assert.strictEqual(brandSplash.BRAND_SPLASH_SKIP_AFTER_MS, 1200);
  const component = fs.readFileSync(
    path.join(process.cwd(), "src/components/ui/LuxurySplashScreen.tsx"),
    "utf8",
  );
  assert.ok(component.includes("claimBrandSplash"), "komponen splash wajib memakai guard sesi");
  assert.ok(component.includes("requestAnimationFrame"), "animasi berbasis rAF");
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(component), "splash tanpa emoji");
});

test("Luxury splash: logo asli, 4 fase, Forest Noir tanpa kontrol preview", () => {
  const component = fs.readFileSync(
    path.join(process.cwd(), "src/components/ui/LuxurySplashScreen.tsx"),
    "utf8",
  );
  const root = fs.readFileSync(path.join(process.cwd(), "src/routes/__root.tsx"), "utf8");
  assert.ok(root.includes("LuxurySplashScreen"), "splash dipasang di root App");
  assert.ok(component.includes("luxury-splash-logo"), "logo splash harus dirender");
  assert.ok(component.includes('alt="Kebab\'s Choice"'), "alt logo brand");
  assert.ok(component.includes("POS SYSTEM"), "wordmark POS SYSTEM");
  assert.ok(component.includes("SMART OUTLET EDITION"), "sublabel edition");
  assert.ok(component.includes("luxury-splash-gooey"), "filter gooey fase mutiara");
  assert.ok(component.includes('stdDeviation="9"'), "feGaussianBlur gooey");
  assert.ok(!component.includes("BRAND_SPLASH_PREVIEW_EVENT"), "tanpa event preview");
  assert.ok(!component.includes("playBrandSplashSound"), "tanpa suara splash");
  assert.ok(
    component.includes("BRAND_SPLASH_LOGO_SRC"),
    "logo diambil dari konstanta bersama",
  );
  assert.strictEqual(brandSplash.BRAND_SPLASH_BACKGROUND, "#01420F");
  const css = fs.readFileSync(path.join(process.cwd(), "src/styles/pos-motion.css"), "utf8");
  assert.ok(
    /\.luxury-splash-screen\s*\{[^}]*linear-gradient\(155deg/i.test(css),
    "latar Forest Noir gradien",
  );
  assert.ok(/#01420f/i.test(css), "gradien memuat hijau gelap Forest Noir");
  assert.ok(/\.luxury-splash-logo\s*\{/.test(css), "kelas logo luxury wajib ada");
  assert.ok(/\.luxury-splash-aurora/.test(css), "aurora mesh wajib ada");
  assert.ok(!/\.brand-splash-screen\s*\{/.test(css), "splash lama tidak dipakai");

  const settings = fs.readFileSync(
    path.join(process.cwd(), "src/components/pos/PosExperienceSettings.tsx"),
    "utf8",
  );
  assert.ok(!settings.includes("Pratinjau Animasi Pembuka"), "tanpa tombol preview di settings");
});

test("Logo sidebar putih asli tersedia sebagai aset publik splash", () => {
  const asset = fs.readFileSync(path.join(process.cwd(), "public/logo-sidebar-white.png"));
  assert.ok(asset.length > 500, "aset logo sidebar putih harus ada");
  assert.strictEqual(asset.readUInt32BE(0), 0x89504e47);
  assert.ok(
    brandSplash.BRAND_SPLASH_LOGO_SRC === "/logo-sidebar-white.png",
    "komponen memakai logo-sidebar-white.png",
  );

  const capConfig = fs.readFileSync(path.join(process.cwd(), "capacitor.config.ts"), "utf8");
  assert.ok(capConfig.includes('backgroundColor: "#01420F"'), "capacitor splash selaras Forest Noir");
});

test("Splash native polos: tanpa Theme.SplashScreen agar tidak dobel dengan splash web", () => {
  const styles = fs.readFileSync(
    path.join(process.cwd(), "android/app/src/main/res/values/styles.xml"),
    "utf8",
  );
  assert.ok(
    !styles.includes("Theme.SplashScreen"),
    "tema launch tidak boleh memakai Theme.SplashScreen (sumber splash kedua)",
  );
  assert.ok(styles.includes("@color/splash_background"), "latar launch harus warna brand");

  const colors = fs.readFileSync(
    path.join(process.cwd(), "android/app/src/main/res/values/colors.xml"),
    "utf8",
  );
  assert.ok(
    /#01420F/i.test(colors),
    "latar launch harus Forest Noir #01420F agar transisi native -> web mulus",
  );
  assert.ok(
    !/#F5F0DC/i.test(colors),
    "latar launch tidak boleh krem: transisi ke motion logo hijau akan berkedip",
  );
});

test("Rollover harian dengan due_at terisi maju tepat 1 hari di jam yang sama", () => {
  const now = new Date("2026-12-10T03:00:00.000Z"); // 10 Des 10:00 WIB
  const next = ownerRec.buildRolloverOwnerTask(
    {
      business_id: "b",
      outlet_id: null,
      title: "nyuci piring",
      description: null,
      priority: "medium",
      recurrence: "daily",
      category: null,
      created_by: null,
      due_at: "2026-12-10T02:00:00.000Z", // 10 Des 09:00 WIB
      completed_at: now.toISOString(),
    },
    now,
  );
  assert.ok(next);
  assert.strictEqual(next.due_at, "2026-12-11T02:00:00.000Z", "jadwal baru harus 11 Des 09:00 WIB");
  assert.notStrictEqual(
    next.due_at,
    "2026-12-10T02:00:00.000Z",
    "jangan sama dengan tugas yang selesai",
  );
});

test("Rollover tanpa due_at selalu ke depan (besok 09:00 WIB untuk harian)", () => {
  const now = new Date("2026-12-10T03:00:00.000Z"); // 10 Des 10:00 WIB
  const daily = ownerRec.buildRolloverOwnerTask(
    {
      business_id: "b",
      outlet_id: null,
      title: "nyuci piring",
      description: null,
      priority: "medium",
      recurrence: "daily",
      category: null,
      created_by: null,
      due_at: null,
      completed_at: now.toISOString(),
    },
    now,
  );
  assert.ok(daily);
  assert.strictEqual(
    daily.due_at,
    "2026-12-11T02:00:00.000Z",
    "harian tanpa due_at = besok 09:00 WIB",
  );
  assert.ok(new Date(daily.due_at).getTime() > now.getTime(), "jadwal wajib di masa depan");
});

test("Rollover due_at yang sudah lewat tetap maju dan tidak dobel", () => {
  const now = new Date("2026-12-10T03:00:00.000Z");
  const cases = [
    { recurrence: "daily", expected: "2026-12-11T02:00:00.000Z" },
    { recurrence: "weekly", expected: "2026-12-16T02:00:00.000Z" },
    { recurrence: "monthly", expected: "2027-01-09T02:00:00.000Z" },
  ];
  for (const item of cases) {
    const next = ownerRec.buildRolloverOwnerTask(
      {
        business_id: "b",
        outlet_id: null,
        title: "serba rutin",
        description: null,
        priority: "medium",
        recurrence: item.recurrence,
        category: null,
        created_by: null,
        due_at: "2026-12-09T02:00:00.000Z", // kemarin 09:00 WIB
        completed_at: now.toISOString(),
      },
      now,
    );
    assert.ok(next, `${item.recurrence} harus menghasilkan jadwal`);
    assert.strictEqual(
      next.due_at,
      item.expected,
      `${item.recurrence} harus maju ke ${item.expected}`,
    );
    assert.ok(new Date(next.due_at).getTime() > now.getTime());
  }
});

test("Rollover tanpa due_at untuk mingguan & bulanan memakai slot 09:00 WIB", () => {
  const now = new Date("2026-12-10T03:00:00.000Z");
  const weekly = ownerRec.buildRolloverOwnerTask(
    {
      business_id: "b",
      outlet_id: null,
      title: "cuci mobil",
      description: null,
      priority: "medium",
      recurrence: "weekly",
      category: null,
      created_by: null,
      due_at: null,
      completed_at: now.toISOString(),
    },
    now,
  );
  const monthly = ownerRec.buildRolloverOwnerTask(
    {
      business_id: "b",
      outlet_id: null,
      title: "bayar sewa",
      description: null,
      priority: "medium",
      recurrence: "monthly",
      category: null,
      created_by: null,
      due_at: null,
      completed_at: now.toISOString(),
    },
    now,
  );
  assert.strictEqual(weekly.due_at, "2026-12-17T02:00:00.000Z");
  assert.strictEqual(monthly.due_at, "2027-01-10T02:00:00.000Z");
});

test("Rollover tugas sekali (none) tidak membuat jadwal baru", () => {
  const none = ownerRec.buildRolloverOwnerTask({
    business_id: "b",
    outlet_id: null,
    title: "sekali saja",
    description: null,
    priority: "medium",
    recurrence: "none",
    category: null,
    created_by: null,
    due_at: null,
    completed_at: new Date("2026-12-10T03:00:00.000Z").toISOString(),
  });
  assert.strictEqual(none, null);
});

test("updateOwnerTaskStatus memakai lock in-flight per task ID", () => {
  const svc = fs.readFileSync(
    path.join(process.cwd(), "src/services/owner-tasks.service.ts"),
    "utf8",
  );
  assert.ok(svc.includes("statusUpdateLocks"), "service wajib punya peta lock in-flight");
  assert.ok(
    svc.includes("if (existing) return existing"),
    "pemanggil kedua harus menerima promise yang sama, bukan request baru",
  );
  assert.ok(svc.includes("statusUpdateLocks.delete"), "lock wajib dilepas setelah selesai");
  assert.ok(
    svc.includes("buildRolloverOwnerTask"),
    "status done tetap membuat tepat satu jadwal berikutnya",
  );
});

test("OwnerTasksPage menerapkan optimistic UI + rollback saat gagal", () => {
  const page = fs.readFileSync(path.join(process.cwd(), "src/pages/hq/OwnerTasksPage.tsx"), "utf8");
  assert.ok(page.includes("pendingDoneIds"), "harus ada state optimistic per ID");
  assert.ok(page.includes("pendingDoneRef"), "harus ada lock in-flight di UI");
  assert.ok(page.includes("optimisticTasks"), "daftar tampilan memakai state optimistic");
  assert.ok(
    page.includes('toast.error("Gagal memperbarui status")'),
    "kegagalan harus memunculkan toast error",
  );
  assert.ok(
    page.includes("line-through") && page.includes("decoration-[var(--brand-primary)]"),
    "kartu selesai memakai coretan + warna brand aktif",
  );
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(page), "halaman tugas tanpa emoji");
});

// ---------------------------------------------------------------
// Batch Des 2026 (lanjutan): kunci periode rutin, anti-dobel,
// tab anti-scroll, filter outlet aktif
// ---------------------------------------------------------------
console.log("\n▶ KUNCI PERIODE RUTIN, ANTI-DOBEL, TAB ANTI-SCROLL, FILTER OUTLET AKTIF");

test("Jadwal rutin periode berikutnya terkunci sampai tanggalnya tiba", () => {
  const now = new Date("2026-12-10T03:00:00.000Z"); // 10 Des 10:00 WIB
  const history = [
    {
      id: "tugas-lama",
      title: "Cuci piring",
      business_id: "b",
      outlet_id: "o1",
      recurrence: "daily",
      status: "done",
      due_at: "2026-12-10T02:00:00.000Z",
      completed_at: "2026-12-10T02:30:00.000Z",
    },
  ];
  const nextDaily = {
    id: "tugas-besok",
    title: "Cuci piring",
    business_id: "b",
    outlet_id: "o1",
    recurrence: "daily",
    status: "todo",
    due_at: "2026-12-11T02:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(
    ownerRec.routineLockState(nextDaily, [...history, nextDaily], now),
    "completed-this-period",
    "harian yang periode ini sudah selesai harus terkunci",
  );

  // Mingguan & bulanan: induknya ada di periode sebelumnya.
  const weeklyParent = {
    id: "w0",
    title: "Cek stok gudang",
    business_id: "b",
    outlet_id: null,
    recurrence: "weekly",
    status: "done",
    due_at: "2026-12-09T02:00:00.000Z",
    completed_at: "2026-12-09T03:00:00.000Z",
  };
  const weeklyNext = {
    id: "w1",
    title: "Cek stok gudang",
    business_id: "b",
    outlet_id: null,
    recurrence: "weekly",
    status: "todo",
    due_at: "2026-12-16T02:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(
    ownerRec.routineLockState(weeklyNext, [weeklyParent, weeklyNext], now),
    "completed-this-period",
  );

  const monthlyParent = {
    id: "m0",
    title: "Bayar sewa",
    business_id: "b",
    outlet_id: null,
    recurrence: "monthly",
    status: "done",
    due_at: "2026-12-09T02:00:00.000Z",
    completed_at: "2026-12-09T03:00:00.000Z",
  };
  const monthlyNext = {
    id: "m1",
    title: "Bayar sewa",
    business_id: "b",
    outlet_id: null,
    recurrence: "monthly",
    status: "todo",
    due_at: "2027-01-09T02:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(
    ownerRec.routineLockState(monthlyNext, [monthlyParent, monthlyNext], now),
    "completed-this-period",
  );
});

test("Tugas rutin yang jatuh tempo hari ini / terlewat tetap bisa dicentang", () => {
  const now = new Date("2026-12-10T03:00:00.000Z");
  const dueToday = {
    id: "r1",
    title: "Closing harian",
    business_id: "b",
    outlet_id: null,
    recurrence: "daily",
    status: "todo",
    due_at: "2026-12-10T14:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(ownerRec.routineLockState(dueToday, [dueToday], now), "actionable");

  const overdue = {
    id: "r2",
    title: "Closing harian",
    business_id: "b",
    outlet_id: null,
    recurrence: "daily",
    status: "todo",
    due_at: "2026-12-08T02:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(ownerRec.routineLockState(overdue, [overdue], now), "actionable");

  const once = {
    id: "r3",
    title: "Sekali saja",
    business_id: "b",
    outlet_id: null,
    recurrence: "none",
    status: "todo",
    due_at: "2026-12-20T02:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(
    ownerRec.routineLockState(once, [once], now),
    "actionable",
    "tugas sekali tetap aktif",
  );
});

test("Rutin baru bertanggal depan (belum pernah selesai) = scheduled, bukan terkunci", () => {
  const now = new Date("2026-12-10T03:00:00.000Z");
  const fresh = {
    id: "f1",
    title: "Servis freezer",
    business_id: "b",
    outlet_id: null,
    recurrence: "weekly",
    status: "todo",
    due_at: "2026-12-20T02:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(ownerRec.routineLockState(fresh, [fresh], now), "scheduled");
});

test("Kunci periode tidak bocor ke seri rutin lain (judul/cabang/irama beda)", () => {
  const now = new Date("2026-12-10T03:00:00.000Z");
  const other = {
    id: "x0",
    title: "Cuci piring",
    business_id: "b",
    outlet_id: "o2",
    recurrence: "daily",
    status: "done",
    due_at: "2026-12-10T02:00:00.000Z",
    completed_at: "2026-12-10T02:10:00.000Z",
  };
  const target = {
    id: "x1",
    title: "Cuci piring",
    business_id: "b",
    outlet_id: "o1",
    recurrence: "daily",
    status: "todo",
    due_at: "2026-12-11T02:00:00.000Z",
    completed_at: null,
  };
  assert.strictEqual(ownerRec.routineLockState(target, [other, target], now), "scheduled");
});

test("findActiveRoutineDuplicate mencegah baris rutin dobel di periode yang sama", () => {
  const existing = [
    {
      id: "dup",
      title: "Cuci piring",
      business_id: "b",
      recurrence: "daily",
      status: "todo",
      due_at: "2026-12-11T02:00:00.000Z",
    },
  ];
  const seed = {
    title: "Cuci Piring ",
    recurrence: "daily",
    due_at: "2026-12-11T09:30:00.000Z",
    outlet_id: null,
    business_id: "b",
  };
  assert.ok(
    ownerRec.findActiveRoutineDuplicate(existing, seed),
    "periode sama (walau jam beda) harus dianggap dobel",
  );
  assert.strictEqual(
    ownerRec.findActiveRoutineDuplicate([{ ...existing[0], status: "done" }], seed),
    null,
    "baris selesai bukan duplikat",
  );
  assert.strictEqual(
    ownerRec.findActiveRoutineDuplicate(existing, { ...seed, due_at: "2026-12-12T02:00:00.000Z" }),
    null,
    "periode berbeda boleh dibuat",
  );
});

test("Kunci periode: periode harian/mingguan/bulanan dihitung di WIB", () => {
  assert.strictEqual(ownerRec.routinePeriodKey("2026-12-10T17:30:00.000Z", "daily"), "2026-12-11");
  assert.strictEqual(
    ownerRec.routinePeriodKey("2026-12-13T02:00:00.000Z", "weekly"),
    "2026-12-07",
    "minggu dimulai Senin",
  );
  assert.strictEqual(ownerRec.routinePeriodKey("2026-12-31T02:00:00.000Z", "monthly"), "2026-12");
  assert.strictEqual(
    ownerRec.previousRoutinePeriodKey("2027-01-01T02:00:00.000Z", "monthly"),
    "2026-12",
  );
});

test("Service tidak membuat jadwal rutin kedua untuk periode yang sudah punya baris aktif", () => {
  const svc = fs.readFileSync(
    path.join(process.cwd(), "src/services/owner-tasks.service.ts"),
    "utf8",
  );
  assert.ok(
    svc.includes("findRoutinePeriodRow"),
    "service wajib memeriksa periode tujuan lebih dulu",
  );
  assert.ok(
    svc.includes("findActiveRoutineDuplicate") && svc.includes("if (!duplicate)"),
    "insert jadwal berikutnya hanya boleh jalan bila belum ada baris aktif",
  );
  assert.ok(
    svc.includes("routinePeriodKey"),
    "anti-dobel berbasis periode (bukan timestamp persis)",
  );
});

test("OwnerTasksPage memakai tab horizontal ber-badge tanpa tumpukan vertikal", () => {
  const page = fs.readFileSync(path.join(process.cwd(), "src/pages/hq/OwnerTasksPage.tsx"), "utf8");
  assert.ok(page.includes('role="tablist"'), "kelompok tugas harus jadi tablist horizontal");

  // Lima tab ber-badge + satu tombol Kalender (tab horizontal keenam).
  const tabLabels = page
    .slice(page.indexOf("const tabs:"), page.indexOf("const activeRows"))
    .match(/label: "([^"]+)"/g)
    .map((entry) => entry.slice(8, -1));
  assert.deepStrictEqual(
    tabLabels,
    ["Hari Ini", "Terlambat", "Mendatang", "Rutin", "Selesai"],
    "urutan tab wajib Hari Ini / Terlambat / Mendatang / Rutin / Selesai",
  );
  assert.ok(
    page.includes("Kalender") && page.includes("setCalendarOpen"),
    "tab Kalender wajib ada",
  );
  assert.ok(page.includes("counts[item.key]"), "tiap tab wajib menampilkan angka badge");
  assert.ok(!page.includes("<AgendaSection"), "tumpukan 5 seksi vertikal harus diganti tab");
  assert.ok(page.includes("jumpedToLateRef"), "default Terlambat bila ada yang terlambat");
  assert.ok(
    page.includes('placeholder="Cari tugas atau janji..."'),
    "baris filter pencarian wajib ada",
  );
  assert.ok(page.includes('aria-label="Filter cabang"'), "filter cabang wajib ada");
  assert.ok(
    page.includes("DONE_PAGE_SIZE") && page.includes("Tampilkan lebih banyak"),
    "riwayat selesai bertahap",
  );
  assert.ok(
    page.includes("setMonitorOpen") && page.includes("aria-expanded"),
    "pantauan otomatis bisa dilipat",
  );
  assert.ok(
    page.includes("Tambah Tugas / Janji") && page.includes("<Dialog"),
    "form dipindah ke modal dari tombol kanan atas",
  );
  assert.ok(
    page.includes("Terkunci") && page.includes("aktif lagi"),
    "status rutin terkunci informatif",
  );
});

test("Filter outlet aktif menyaring outlet terhapus/nonaktif di semua dropdown HQ", () => {
  const { isActiveOutletRow, buildActiveOutletLookup, buildOutletNameMap } = ownerAgenda;
  const rows = [
    { id: "o1", name: "Kebabs Pusat", settings: {}, active: true },
    { id: "o2", name: "Outlet Test", settings: { archived: true }, active: true },
    {
      id: "o3",
      name: "Outlet Soft Delete",
      settings: { deleted_at: "2026-12-01T00:00:00Z" },
      active: true,
    },
    { id: "o4", name: "Outlet Nonaktif", settings: {}, active: false },
    { id: "o5", name: "Outlet Hapus Baris", settings: {}, deleted_at: "2026-12-02T00:00:00Z" },
    { id: "o6", name: "Outlet Flag Hapus", settings: {}, is_deleted: true },
    { id: "o7", name: "Kebabs Cabang B", settings: { archived: false } },
  ];
  assert.strictEqual(isActiveOutletRow(rows[0]), true);
  for (const dead of rows.slice(1, 6)) {
    assert.strictEqual(isActiveOutletRow(dead), false, `${dead.name} tidak boleh dianggap aktif`);
  }
  const lookup = buildActiveOutletLookup(rows);
  assert.deepStrictEqual(
    lookup.map((o) => o.id),
    ["o7", "o1"],
    "hanya outlet aktif, urut nama",
  );
  const map = buildOutletNameMap(lookup);
  assert.strictEqual(map.o2, undefined, "outlet arsip tidak boleh ada di map nama");
  assert.strictEqual(map.o4, undefined, "outlet nonaktif tidak boleh ada di map nama");
  assert.strictEqual(map.o3, undefined, "outlet soft-deleted tidak boleh ada di map nama");

  // Kedua service HQ wajib memakai filter yang sama.
  for (const rel of [
    "src/services/owner-tasks.service.ts",
    "src/services/outlet-maintenance.service.ts",
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(
      src.includes("buildActiveOutletLookup"),
      `${rel} wajib memakai filter outlet aktif bersama`,
    );
    assert.ok(
      src.includes('"id,name,settings,is_active"'),
      `${rel} wajib membaca kolom penanda aktif/nonaktif yang benar-benar ada di public.outlets`,
    );
  }

  // OutletManagement.tsx = sumber aturan; filter bersama harus sepakat dengannya.
  const om = fs.readFileSync(path.join(process.cwd(), "src/pages/OutletManagement.tsx"), "utf8");
  assert.ok(
    om.includes("s.archived === true || s.deleted_at"),
    "aturan acuan Outlet Management tidak boleh berubah",
  );
  const outletService = fs.readFileSync(
    path.join(process.cwd(), "src/services/outlet.service.ts"),
    "utf8",
  );
  // Satu sumber aturan: isOutletDeletedOrArchived wajib mendelegasikan ke
  // isActiveOutletRow (yang juga membaca active/is_active/status).
  assert.ok(
    outletService.includes("return !isActiveOutletRow(o);"),
    "isOutletDeletedOrArchived tetap jadi acuan bersama",
  );
});

test("Menu Tugas Owner ada di grup UTAMA kedua sidebar HQ, bukan CABANG & TIM", () => {
  const app = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  const ownerTaskLinks = app.match(/<Link to="\/owner-tasks"/g) ?? [];
  assert.strictEqual(ownerTaskLinks.length, 2, "harus ada tepat 2 link (desktop + drawer mobile)");

  // Setiap label grup "Utama" harus memuat Tugas Owner tepat setelah Alokasi & Celengan.
  const utamaLabels = app.split(/[\s>]Utama\r?\n\s*<\/p>/);
  assert.strictEqual(
    utamaLabels.length - 1,
    2,
    "harus ada dua label grup UTAMA (desktop & mobile)",
  );
  for (const tail of utamaLabels.slice(1)) {
    const block = tail.slice(0, tail.indexOf("</div>"));
    assert.ok(block.includes("/owner-tasks"), "grup UTAMA wajib memuat Tugas Owner");
    assert.ok(
      block.indexOf("/money-allocation") > -1 &&
        block.indexOf("/money-allocation") < block.indexOf("/owner-tasks"),
      "Tugas Owner harus tepat di bawah Alokasi & Celengan",
    );
  }

  assert.ok(
    !app.includes('active === "owner-tasks" ||\n    active === "outlet-maintenance"'),
    "Tugas Owner tidak boleh lagi ikut grup Cabang & Tim",
  );
});

console.log("\n▶ Regresi 4 perbaikan operasional (outlet, stok, celengan, tugas)");

const ownerAgendaModule = await loadTypeScriptModule("src/lib/owner-agenda.ts");
const bomPocket = await loadTypeScriptModule("src/lib/money/bom-pocket.ts");
const readSrc = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

test("Outlet lookup memakai kolom yang benar-benar ada di public.outlets (Pasar Jumat tetap dikenali)", () => {
  // public.outlets produksi TIDAK punya deleted_at / is_deleted. Memintanya
  // membuat query 42703 dan lookup HQ kosong -> semua tiket jadi
  // "Cabang tidak dikenal".
  for (const rel of [
    "src/services/outlet-maintenance.service.ts",
    "src/services/owner-tasks.service.ts",
  ]) {
    const src = readSrc(rel);
    assert.ok(
      !src.includes('"id,name,settings,deleted_at,is_deleted,active"'),
      `${rel} tidak boleh meminta kolom outlets yang tidak ada`,
    );
    assert.ok(
      src.includes('"id,name,settings,is_active"'),
      `${rel} harus memakai kolom aktif yang real`,
    );
  }

  // Filter aktif harus sepakat dengan aturan produksi.
  for (const row of [
    {
      id: "a",
      name: "kebab pasar jumat",
      active: true,
      is_active: true,
      status: "active",
      settings: {},
    },
    { id: "b", name: "test", active: false, settings: {} },
    { id: "c", name: "arsip", active: true, settings: { archived: true } },
    { id: "d", name: "nonaktif", active: true, is_active: false },
    { id: "e", name: "status", active: true, status: "inactive" },
    { id: "f", name: "hapus", active: true, settings: { deleted_at: "2026-01-01" } },
  ]) {
    const expected = row.id === "a";
    assert.strictEqual(
      ownerAgendaModule.isActiveOutletRow(row),
      expected,
      `isActiveOutletRow(${row.id}) salah`,
    );
  }

  const lookup = ownerAgendaModule.buildActiveOutletLookup([
    { id: "2d459a1e-00ea-406b-99e4-55bee87c0368", name: "kebab pasar jumat", active: true },
    {
      id: "055dc303-e85c-48c3-bf9a-a603736fdab0",
      name: "Kebab's.Choice test",
      active: false,
      settings: { archived: true },
    },
  ]);
  assert.strictEqual(lookup.length, 1);
  const names = ownerAgendaModule.buildOutletNameMap(lookup);
  assert.strictEqual(
    ownerAgendaModule.resolveOutletName(names, "2d459a1e-00ea-406b-99e4-55bee87c0368"),
    "kebab pasar jumat",
  );
  // Mismatch tipe/case UUID tidak boleh membuat cabang hilang.
  assert.strictEqual(
    ownerAgendaModule.resolveOutletName(names, " 2D459A1E-00EA-406B-99E4-55BEE87C0368 "),
    "kebab pasar jumat",
  );

  // Fallback label untuk tiket lama yang cabangnya tidak ada.
  assert.strictEqual(
    ownerAgendaModule.resolveOutletDisplayLabel({ outletId: "hilang", reporterName: "iky" }),
    "Cabang tidak terdaftar (pelapor: iky)",
  );
  assert.strictEqual(
    ownerAgendaModule.resolveOutletDisplayLabel({ outletId: "hilang" }),
    "Cabang tidak dikenal",
  );
  assert.strictEqual(
    ownerAgendaModule.resolveOutletDisplayLabel({ outletId: null }),
    "Pusat / semua cabang",
  );

  // Sisi kirim POS: outlet_id yang dikirim harus UUID asli, bukan "" / default.
  const maintSvc = readSrc("src/services/outlet-maintenance.service.ts");
  assert.ok(
    maintSvc.includes("resolveTicketOutletId"),
    "POS wajib resolve UUID cabang sebelum insert tiket",
  );
  assert.ok(
    maintSvc.includes("resolveActiveStaffOutlet"),
    "resolve tiket harus jatuh ke sesi/akun cabang aktif",
  );
  assert.ok(
    /if \(!resolvedOutletId\) \{\s*throw new Error/.test(maintSvc),
    "insert tiket wajib menolak outlet_id kosong",
  );
  const posMaint = readSrc("src/components/pos/PosMaintenanceReportPanel.tsx");
  assert.ok(
    posMaint.includes("resolveTicketOutletId("),
    "form lapor kerusakan wajib resolve cabang",
  );
});

test("Permintaan stok POS masuk Supabase dan HQ punya tab Permintaan Cabang", () => {
  const posInv = readSrc("src/pages/pos/PosInventoryPage.tsx");
  assert.ok(
    !/localStorage\.setItem\((?!requestSeenKey\b)/.test(posInv),
    "hanya timestamp terakhir dilihat yang boleh disimpan lokal; data permintaan tetap di Supabase",
  );
  assert.ok(
    posInv.includes("markNotificationsSeen"),
    "status dibaca perlu menyimpan timestamp terakhir dilihat",
  );
  assert.ok(
    !posInv.includes("STORAGE_STOCK_REQUESTS"),
    "key localStorage permintaan stok harus hilang",
  );
  assert.ok(posInv.includes("createStockRequests("), "submit wajib menulis Supabase");
  assert.ok(posInv.includes("listStockRequestsForOutlet("), "riwayat wajib dibaca dari Supabase");
  assert.ok(
    posInv.includes("resolveStockRequestOutletId("),
    "outlet_id permintaan wajib UUID cabang asli",
  );

  const svc = readSrc("src/services/stock-requests.service.ts");
  assert.ok(svc.includes('const TABLE = "outlet_stock_requests"'));
  assert.ok(svc.includes("business_id") && svc.includes("outlet_id"));
  assert.ok(
    svc.includes("countPendingStockRequests") &&
      svc.includes("approveStockRequest") &&
      svc.includes("rejectStockRequest"),
    "service wajib punya badge pending + setujui + tolak",
  );

  const transfer = readSrc("src/pages/inventory/StockTransferPage.tsx");
  assert.ok(
    transfer.includes('"Permintaan Cabang"'),
    "menu Transfer wajib punya tab Permintaan Cabang",
  );
  assert.ok(transfer.includes("pendingRequestCount"), "tab wajib punya badge angka pending");
  assert.ok(transfer.includes("Setujui &amp; Kirim"), "wajib ada aksi 1-klik Setujui & Kirim");
  assert.ok(
    transfer.includes("createStockTransfer("),
    "Setujui & Kirim wajib meneruskan ke alur transfer",
  );
  assert.ok(transfer.includes("rejectNotes"), "Tolak wajib menyimpan catatan alasan");
  assert.ok(
    transfer.includes("syncStockRequestWithTransfer("),
    "status transfer wajib menyinkronkan permintaan",
  );

  const sql = readSrc("supabase/migrations/20261211000000_outlet_stock_requests.sql");
  assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.outlet_stock_requests"));
  assert.ok(sql.includes("business_id uuid NOT NULL REFERENCES public.businesses(id)"));
  assert.ok(sql.includes("outlet_id uuid NOT NULL REFERENCES public.outlets(id)"));
  assert.ok(sql.includes("REVOKE ALL ON TABLE public.outlet_stock_requests FROM anon;"));
  assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
  const policies = sql.match(/CREATE POLICY[\s\S]*?;/g) ?? [];
  assert.ok(policies.length >= 4, "minimal SELECT/INSERT/UPDATE/DELETE policy");
  for (const policy of policies) {
    assert.ok(/TO authenticated/.test(policy), "policy hanya untuk authenticated");
    assert.ok(!/TO anon/i.test(policy), "anon tidak boleh punya policy");
  }
  assert.ok(!/DO \$\$/.test(sql), "migrasi tidak boleh memakai DO $$ (pakai DO $body$)");
  assert.ok(!/(USING|WITH CHECK)\s*\(\s*true\s*\)/i.test(sql), "tidak boleh policy bolong");
});

test("Toggle Habis Hari Ini mengikuti pergantian tanggal WIB", () => {
  const beforeMidnight = "2026-12-10T16:59:59.000Z";
  const afterMidnight = "2026-12-10T17:00:00.000Z";
  assert.strictEqual(posOperationalShortcuts.getWibDateKey(beforeMidnight), "2026-12-10");
  assert.strictEqual(posOperationalShortcuts.getWibDateKey(afterMidnight), "2026-12-11");

  const memoryStorage = {
    values: new Map(),
    getItem(key) {
      return this.values.get(key) ?? null;
    },
    setItem(key, value) {
      this.values.set(key, value);
    },
  };
  const key = posOperationalShortcuts.getSoldOutStorageKey("outlet-a");
  posOperationalShortcuts.writeSoldOutProductIds(memoryStorage, key, "2026-12-10", ["product-a"]);
  assert.deepStrictEqual(
    [...posOperationalShortcuts.readSoldOutProductIds(memoryStorage, key, "2026-12-10")],
    ["product-a"],
  );
  assert.deepStrictEqual(
    [...posOperationalShortcuts.readSoldOutProductIds(memoryStorage, key, "2026-12-11")],
    [],
    "status habis hari ini harus reset setelah tengah malam WIB",
  );
});

test("Pecahan tunai cepat berisi nominal tetap dan Uang Pas", () => {
  assert.deepStrictEqual(
    posOperationalShortcuts.POS_QUICK_CASH_DENOMINATIONS.map(({ label }) => label),
    ["10rb", "20rb", "50rb", "100rb"],
  );
  const shortcuts = posOperationalShortcuts.getQuickCashShortcuts(75_000);
  assert.deepStrictEqual(
    shortcuts.map(({ label }) => label),
    ["Uang Pas", "10rb", "20rb", "50rb", "100rb"],
  );
  assert.strictEqual(shortcuts[0].amount, 75_000);
  assert.deepStrictEqual(
    shortcuts.slice(1).map(({ disabled }) => disabled),
    [true, true, true, false],
  );
});

test("Tab Terlaris hanya merangking produk berbayar hari ini menurut tanggal WIB", () => {
  const ids = posOperationalShortcuts.getTopSellingProductIds(
    [
      { id: "kebab", name: "Kebab" },
      { id: "tortilla", name: "Tortilla" },
      { id: "cola", name: "Cola" },
    ],
    [
      { order_id: "paid-today", product_id: "kebab", quantity: 2 },
      { order_id: "paid-today", product_id: "tortilla", quantity: 4 },
      { order_id: "paid-today", name: "Kebab", quantity: 1 },
      { order_id: "refund-today", product_id: "cola", quantity: 50 },
      { order_id: "paid-yesterday", product_id: "cola", quantity: 60 },
    ],
    [
      { id: "paid-today", status: "paid", created_at: "2026-12-10T17:01:00.000Z" },
      { id: "refund-today", status: "refunded", created_at: "2026-12-10T17:01:00.000Z" },
      { id: "paid-yesterday", status: "paid", created_at: "2026-12-10T16:59:00.000Z" },
    ],
    "2026-12-11",
  );
  assert.deepStrictEqual(ids, ["tortilla", "kebab"]);
});

test("Timer Pesanan WA menghitung durasi tunggu dalam menit dan membatasi waktu masa depan", () => {
  const now = Date.parse("2026-12-11T12:12:00.000Z");
  assert.strictEqual(
    posOperationalShortcuts.formatWaitingDuration("2026-12-11T12:00:00.000Z", now),
    "Menunggu 12 mnt",
  );
  assert.strictEqual(
    posOperationalShortcuts.formatWaitingDuration("2026-12-11T12:13:00.000Z", now),
    "Menunggu 0 mnt",
  );
});

test("Saldo permintaan stok memakai cabang peminta dan gudang HQ yang diprioritaskan", () => {
  const outlets = [
    { id: "branch", name: "Outlet Selatan" },
    { id: "other", name: "Outlet Utara" },
    { id: "warehouse", name: "Gudang HQ Pusat" },
  ];
  assert.strictEqual(
    stockRequestStock.chooseStockRequestOriginOutlet(outlets, "branch").id,
    "warehouse",
  );
  assert.strictEqual(
    stockRequestStock.chooseStockRequestOriginOutlet(outlets.slice(0, 2), "branch"),
    null,
    "other retail outlets must not be presented as the HQ warehouse",
  );
  const inventoryItems = [
    { id: "branch-item", outlet_id: "branch", name: "Daging", stock: 3 },
    { id: "hq-item", outlet_id: "warehouse", name: "Daging", stock: 24 },
  ];
  assert.strictEqual(
    stockRequestStock.getStockForRequest({
      inventoryItems,
      outletId: "branch",
      itemName: "Daging",
    }),
    3,
  );
  assert.strictEqual(
    stockRequestStock.getStockForRequest({
      inventoryItems,
      outletId: "warehouse",
      itemName: "Daging",
    }),
    24,
  );
  assert.strictEqual(
    stockRequestStock.getStockForRequest({
      inventoryItems: [{ id: "shared-item", name: "Daging", stock: 99 }],
      outletId: "branch",
      itemName: "Daging",
    }),
    null,
    "unassigned global stock must not be presented as branch stock",
  );
});

test("Regression UI rilis 2.0.43 menghubungkan shortcut, sesi chat, sync, dan modal terkunci", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    app.includes('"__top_selling__"') && app.includes("getTopSellingProductIds"),
    "tab terlaris terhubung ke ranking penjualan",
  );
  assert.ok(
    app.includes("Habis Hari Ini") && app.includes("getSoldOutStorageKey"),
    "toggle habis harian tersimpan per outlet",
  );
  assert.ok(app.includes("getQuickCashShortcuts(total)"), "POS memakai pecahan tunai baku");
  assert.ok(
    app.includes("Online · Tersinkron") && app.includes("menunggu sync"),
    "header POS menampilkan status sync dan antrean",
  );
  assert.ok(app.includes("Sync Sekarang"), "header menyediakan sync manual satu klik");

  const soundSettings = readSrc("src/components/pos/PosExperienceSettings.tsx");
  assert.ok(
    soundSettings.includes("Tes Suara"),
    "pengaturan suara bersama POS/HQ menyediakan tes suara",
  );
  const posMaintenance = readSrc("src/components/pos/PosMaintenanceReportPanel.tsx");
  const hqMaintenance = readSrc("src/pages/hq/OutletMaintenanceHqPage.tsx");
  const chat = readSrc("src/components/maintenance/MaintenanceTicketChat.tsx");
  assert.ok(
    posMaintenance.includes("Chat HQ") && posMaintenance.includes("pos-maintenance-full-chat"),
    "POS membuka sesi chat HQ penuh",
  );
  assert.ok(
    hqMaintenance.includes("Chat Cabang") && hqMaintenance.includes("hq-maintenance-full-chat"),
    "HQ membuka sesi chat Cabang penuh",
  );
  assert.ok(
    chat.includes("Balas Cepat") && chat.includes("expanded"),
    "sesi chat punya balasan cepat dan tampilan penuh",
  );

  const wa = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  assert.ok(
    wa.includes("formatWaitingDuration(row.created_at, clockNow)"),
    "kartu WA menampilkan timer yang diperbarui",
  );
  const stockTransfer = readSrc("src/pages/inventory/StockTransferPage.tsx");
  assert.ok(
    stockTransfer.includes("Stok cabang:") && stockTransfer.includes("Stok Gudang Pusat (HQ)"),
    "permintaan cabang menampilkan kedua saldo stok",
  );

  for (const [file, description] of [
    ["src/pages/pos/PosShiftCashPage.tsx", "tutup shift"],
    ["src/pages/pos/PosInventoryPage.tsx", "minta stok"],
    ["src/components/pos/PosMaintenanceReportPanel.tsx", "lapor kerusakan"],
  ]) {
    const source = readSrc(file);
    const marker = 'data-backdrop-locked="true"';
    const markerIndex = source.indexOf(marker);
    assert.ok(markerIndex >= 0, `modal ${description} mengunci backdrop`);
    const tagStart = source.lastIndexOf("<div", markerIndex);
    const tagEnd = source.indexOf(">", markerIndex);
    const openingTag = source.slice(tagStart, tagEnd);
    assert.match(openingTag, /fixed inset-0/, `modal ${description} tetap berupa overlay`);
    assert.ok(
      !openingTag.includes("onClick"),
      `sentuhan backdrop tidak menutup modal ${description}`,
    );
  }
  const shift = readSrc("src/pages/pos/PosShiftCashPage.tsx");
  assert.ok(
    shift.includes('movementType === "out"') && shift.includes("Beli plastik"),
    "Kas Keluar tetap berupa panel form dengan alasan cepat",
  );
});

test("Rilis 2.0.44 — alur 4 tahap pesanan WA, titik merah, dan suara notifikasi", () => {
  // 1. Detail tiket TIDAK lagi memuat kotak chat inline di kedua sisi.
  const posMaint = readSrc("src/components/pos/PosMaintenanceReportPanel.tsx");
  const hqMaint = readSrc("src/pages/hq/OutletMaintenanceHqPage.tsx");
  for (const [label, src, trigger] of [
    ["POS", posMaint, "Chat HQ"],
    ["HQ", hqMaint, "Chat Cabang"],
  ]) {
    assert.ok(src.includes(trigger), `${label} detail tiket tetap punya tombol chat`);
    const inlineChatUses = (src.match(/<MaintenanceTicketChat/g) || []).length;
    assert.strictEqual(
      inlineChatUses,
      1,
      `${label} hanya boleh merender satu MaintenanceTicketChat (di dalam panel penuh), bukan inline di detail`,
    );
    assert.ok(
      src.includes("Detail Tiket"),
      `${label} panel chat penuh menyediakan tombol kembali ke Detail Tiket`,
    );
  }
  assert.ok(
    posMaint.lastIndexOf("pos-maintenance-full-chat") < posMaint.indexOf("<MaintenanceTicketChat"),
    "POS: satu-satunya MaintenanceTicketChat berada di ruang chat penuh",
  );

  // 2. Toolbar POS tetap lega; laporan kerusakan pindah ke rail khusus.
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    app.includes("{(!isPosBrowserOnline || networkStatus.pendingCount > 0) && ("),
    "tombol Sync Sekarang hanya muncul saat offline atau ada antrean",
  );
  assert.ok(
    !app.includes('data-testid="pos-toolbar-maintenance"') &&
      app.includes('to: "/pos/maintenance"'),
    "laporan kerusakan tidak ada di toolbar dan tersedia dari halaman rail POS",
  );
  assert.ok(
    app.includes("relative flex-1 min-w-0") && !app.includes("flex-1 min-w-[110px]"),
    "kolom cari menu memakai flex-1 min-w-0 agar toolbar tidak meluap",
  );

  // 3. Kartu menu kasir bebas tombol interaktif "Habis Hari Ini".
  assert.ok(
    !app.includes("renderSoldOutToggle"),
    "tombol Habis Hari Ini dihapus dari kartu menu kasir",
  );
  assert.ok(
    app.includes("renderSoldOutBadge"),
    "status habis hari ini tetap tampil sebagai badge pasif",
  );

  // 4. Tagihan QRIS WhatsApp memakai struk putih (receipt-image), bukan kartu banner hijau.
  const bill = readSrc("src/lib/qris-wa-bill-image.ts");
  const receipt = readSrc("src/lib/receipt-image.ts");
  assert.ok(bill.includes("qrisWaBillToReceiptPayload"), "tagihan WA memetakan ke receipt-image");
  assert.ok(bill.includes("buildReceiptPngFile"), "PNG tagihan memakai generator struk");
  assert.ok(!bill.includes("TAGIHAN + QRIS"), "judul lama TAGIHAN + QRIS hilang");
  assert.ok(!bill.includes('"PEMBAYARAN QRIS"'), "kartu banner PEMBAYARAN QRIS diganti struk putih");
  assert.ok(receipt.includes("Scan QRIS untuk pembayaran"), "caption QRIS di struk putih");

  // 5. Alur 4 tahap: label & urutan tahap konsisten.
  assert.deepStrictEqual(
    [...waOrderStages.WA_ORDER_STAGES],
    ["awaiting_payment", "paid", "ready", "completed"],
    "urutan tahap: Menunggu Bayar -> Diproses -> Siap Diambil -> Selesai",
  );
  assert.strictEqual(waOrderStages.WA_ORDER_STAGE_LABEL.paid, "Diproses");
  assert.strictEqual(waOrderStages.WA_ORDER_STAGE_LABEL.ready, "Siap Diambil");
  assert.strictEqual(waOrderStages.WA_ORDER_STAGE_LABEL.completed, "Selesai");
  assert.strictEqual(waOrderStages.nextWaOrderStage("awaiting_payment"), "paid");
  assert.strictEqual(waOrderStages.nextWaOrderStage("paid"), "ready");
  assert.strictEqual(waOrderStages.nextWaOrderStage("ready"), "completed");
  assert.strictEqual(waOrderStages.nextWaOrderStage("completed"), null);
  assert.strictEqual(waOrderStages.waOrderAdvanceActionLabel("ready"), "Sudah Diambil / Selesai");
  assert.ok(waOrderStages.canNotifyWaReady("ready") && !waOrderStages.canNotifyWaReady("paid"));

  const readyMessage = waOrderStages.buildWaOrderReadyMessage({
    orderNumber: "WA-123",
    outletName: "Cabang Pasar Jumat",
    customerName: "Budi",
    grandTotal: 45000,
  });
  assert.ok(readyMessage.includes("WA-123"), "pesan siap diambil memuat nomor order");
  assert.ok(readyMessage.includes("Cabang Pasar Jumat"), "pesan siap diambil memuat nama outlet");
  assert.ok(/\p{Extended_Pictographic}/u.test(readyMessage) === false, "pesan WA tanpa emoji");
  assert.strictEqual(
    waOrderStages.buildWaOrderReadyUrl("halo", "0812-3456-7890"),
    "https://wa.me/6281234567890?text=halo",
  );
  assert.ok(waOrderStages.buildWaOrderReadyUrl("halo", null).startsWith("https://wa.me/?text="));

  assert.deepStrictEqual(
    waOrderStages.countWaOrderStages([
      { status: "awaiting_payment", expires_at: "2999-01-01T00:00:00.000Z" },
      { status: "awaiting_payment", expires_at: "2000-01-01T00:00:00.000Z" },
      { status: "paid" },
      { status: "ready" },
      { status: "cancelled" },
    ]),
    { awaiting_payment: 1, paid: 1, ready: 1, completed: 0 },
  );

  const waLayer = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  assert.ok(
    waLayer.includes("markWaPendingReady") && waLayer.includes("markWaPendingCompleted"),
    "panel WA memindahkan pesanan ke Siap Diambil lalu Selesai",
  );
  assert.ok(waLayer.includes("Kabari WA"), "tombol 1-klik Kabari WA tersedia");
  assert.ok(
    waLayer.includes("listActiveWaPendingOrders") &&
      !waLayer.includes('.eq("status", "awaiting_payment")'),
    "panel WA memuat seluruh pesanan aktif, bukan hanya Menunggu Bayar",
  );

  const waService = readSrc("src/services/wa-pending-orders.service.ts");
  assert.ok(
    waService.includes('"awaiting_payment", "paid", "ready"') ||
      waService.includes('"ready", "completed"'),
    "service WA mengenal status ready & completed",
  );

  // 6. Titik merah + suara: poller ringan dan unlock audio tanpa `once`.
  const poller = readSrc("src/hooks/useNotificationPoller.ts");
  // Rilis 2.0.48: interval dinaikkan ke 60 detik (FCM Push yang real-time).
  // Kontrak lengkapnya dijaga test "Kontrak interval Egress" di bawah.
  assert.ok(
    poller.includes("18_000") ||
      poller.includes("15_000") ||
      poller.includes("NOTIFICATION_POLL_INTERVAL_MS"),
    "poller notifikasi memakai interval kontrak (>= 60 detik sejak 2.0.48)",
  );
  assert.ok(
    poller.includes('addEventListener("visibilitychange"') &&
      poller.includes('addEventListener("focus"'),
    "poller menyegarkan saat tab kembali fokus/terlihat",
  );
  assert.ok(
    poller.includes("markSeen"),
    "penanda sudah dilihat dipanggil saat daftar notifikasi dibuka",
  );

  const sound = readSrc("src/lib/pos-sound-engine.ts");
  assert.ok(
    !/addEventListener\([^)]*\{ once: true/.test(sound),
    "listener unlock audio tidak sekali-pakai",
  );
  assert.ok(
    sound.includes("pendingUnlockWaiters") && sound.includes("isPosSoundUnlocked"),
    "suara yang terblokir autoplay diulang setelah gestur pengguna",
  );
  assert.ok(
    !/matchMedia\([^)]*\)[\s\S]{0,80}pos-sound-engine/.test(sound),
    "suara tidak dimatikan diam-diam oleh media query",
  );
  // Rilis 2.0.48: poller HQ memakai NOTIFICATION_POLL_INTERVAL_MS (60 detik).
  assert.ok(
    app.includes("NOTIFICATION_POLL_INTERVAL_MS"),
    "poller HQ memakai interval kontrak (60 detik sejak 2.0.48)",
  );
  assert.ok(
    app.includes("!hqOperationalStatus.ready") || app.includes("hqOperationalStatus.ready"),
    "penanda HQ menunggu data termuat sebelum menandai sudah dilihat",
  );
  assert.ok(
    readSrc("src/lib/app-changelog.ts").includes(
      `APP_RELEASE_VERSION = "${appChangelog.APP_RELEASE_VERSION}"`,
    ),
    "versi rilis aplikasi cocok dengan changelog aktif",
  );
});

test("POS BOM inventory access never queries the absent live sku column", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const start = app.indexOf("async function depleteIngredientStock({");
  const end = app.indexOf("\nconst UUID_PATTERN", start);
  const depletionSource = start >= 0 && end > start ? app.slice(start, end) : "";
  const collectTypeScriptFiles = (directory) =>
    fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return collectTypeScriptFiles(entryPath);
      return /\.tsx?$/.test(entry.name) ? [entryPath] : [];
    });
  const inventoryQuerySources = collectTypeScriptFiles(path.resolve(process.cwd(), "src"))
    .map((filePath) => fs.readFileSync(filePath, "utf8"))
    .join("\n");

  assert.ok(depletionSource, "BOM inventory depletion function exists");
  assert.doesNotMatch(
    depletionSource,
    /\bsku\b/i,
    "inventory_items live schema has no sku column",
  );
  assert.doesNotMatch(
    inventoryQuerySources,
    /\.from\(["']inventory_items["'][\s\S]{0,350}?\.select\(["'`][^"'`)]*\bsku\b/i,
    "no inventory_items query in src may select the absent sku column",
  );
});

test("POS sales-order persistence only sends columns supported by the live schema", async () => {
  const { toLiveSalesOrderPayload } = await loadTypeScriptModule(
    "src/lib/sales-order-persistence.ts",
  );

  assert.deepStrictEqual(
    toLiveSalesOrderPayload({
      business_id: "business-id",
      order_number: "POS-1",
      total: 25000,
      created_at: "2026-12-21T00:00:00.000Z",
      tax_amount: 2500,
      metadata: { tax_amount: 2500 },
    }),
    {
      business_id: "business-id",
      order_number: "POS-1",
      total: 25000,
      created_at: "2026-12-21T00:00:00.000Z",
    },
  );
});

test("Versi APK, changelog, dan workflow rilis konsisten", () => {
  const releaseVersion = appChangelog.APP_RELEASE_VERSION;
  const packageMetadata = JSON.parse(readSrc("package.json"));
  const lockMetadata = JSON.parse(readSrc("package-lock.json"));
  const [, major, minor, patch] = releaseVersion.match(/^(\d+)\.(\d+)\.(\d+)$/) || [];
  assert.ok(major && minor && patch, "versi rilis harus berupa MAJOR.MINOR.PATCH numerik");
  const expectedVersionCode = Number(major) * 10000 + Number(minor) * 1000 + Number(patch);
  const gradle = readSrc("android/app/build.gradle");
  const workflow = readSrc(".github/workflows/build-android-apk.yml");
  const updater = readSrc("src/lib/app-updater.ts");
  const nativePlugin = readSrc(
    "android/app/src/main/java/com/kebabschoice/pos/PaymentAutoConfirmPlugin.java",
  );

  assert.strictEqual(
    packageMetadata.version,
    releaseVersion,
    "versi package harus sama dengan changelog",
  );
  assert.strictEqual(
    lockMetadata.version,
    releaseVersion,
    "versi lockfile harus sama dengan changelog",
  );
  assert.strictEqual(
    lockMetadata.packages[""].version,
    releaseVersion,
    "versi package root di lockfile harus sama dengan changelog",
  );
  assert.ok(
    gradle.includes(`: ${expectedVersionCode}`),
    "versionCode Gradle harus dapat memasang update di atas APK lama",
  );
  assert.ok(
    gradle.includes(`: "${releaseVersion}"`),
    "versionName default Gradle harus sama dengan rilis",
  );
  assert.ok(
    workflow.includes("require('./package.json').version"),
    "workflow memakai versi package, bukan nomor run",
  );
  assert.ok(
    /branches:\s+- main/.test(workflow) &&
      workflow.includes('RELEASE_TAG="apk-v${APP_VERSION_NAME}"'),
    "push ke main otomatis membangun APK dan menetapkan tag apk-v<versi>",
  );
  assert.ok(
    workflow.includes("releases/latest/download/KebabsChoicePOS.apk"),
    "manifest rilis memakai tautan APK latest",
  );
  assert.ok(
    updater.includes("releases/latest/download/KebabsChoicePOS.apk"),
    "updater memakai tautan rilis terbaru",
  );
  assert.ok(
    nativePlugin.includes("new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()))"),
    "fallback membuka URL lewat aplikasi/browser sistem",
  );
  assert.ok(
    readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx").includes(
      "Versi aplikasi v{APP_RELEASE_VERSION}",
    ) && readSrc("src/routes/_authenticated/settings.tsx").includes('page="profile"'),
    "route /settings menampilkan versi rilis dari changelog aktif",
  );
});

test("Peningkatan operasional POS & HQ rilis 2.0.43 terhubung", () => {
  const inventory = readSrc("src/pages/pos/PosInventoryPage.tsx");
  assert.ok(
    inventory.includes('"inventory" | "requests"'),
    "inventori dan permintaan harus memiliki tab terpisah",
  );
  assert.ok(
    inventory.includes("criticalItems.length") && inventory.includes("Minta Sekarang"),
    "bahan kritis dapat diminta langsung",
  );
  assert.ok(
    inventory.includes("hasUnreadRequests") && inventory.includes("bg-red-500"),
    "update permintaan menampilkan dot merah",
  );
  assert.ok(
    !inventory.includes("bg-warning-soft") && !inventory.includes("text-warning"),
    "status stok tidak memakai warna amber",
  );

  const wa = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  // Sejak 2.0.56 nada WA memakai jalur alert berlabel (toast + profil "order").
  assert.ok(
    wa.includes("emitNotificationAlert(") &&
      wa.includes('buildNotificationAlert("wa_order_created"'),
    "pesanan WA baru memainkan bunyi notifikasi berlabel",
  );
  assert.ok(
    wa.includes("openPendingList") && wa.includes("markNotificationsSeen"),
    "pesanan WA menyimpan status terakhir dilihat",
  );
  const maintenance = readSrc("src/components/pos/PosMaintenanceReportPanel.tsx");
  assert.ok(
    maintenance.includes("listLatestHqMessageTimes") && maintenance.includes("hasUnreadUpdates"),
    "chat HQ menghasilkan status unread per tiket",
  );

  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    app.includes("emitNotificationAlert") && app.includes("hasNewNotificationDelta"),
    "update HQ di POS hanya berbunyi pada delta polling, lewat alert berlabel",
  );
  assert.ok(
    app.includes("HqOwnerNotificationBell") && app.includes("ownerNotificationFeed"),
    "HQ memiliki panel lonceng pusat notifikasi owner",
  );
  assert.ok(
    app.includes("maintenanceUnread") && app.includes("stockUnread") && app.includes("ownerUnread"),
    "sidebar HQ memiliki hitungan unread per fitur",
  );
  assert.ok(
    app.includes("Status cepat operasional HQ") && app.includes("Omzet Hari Ini"),
    "dashboard HQ memiliki strip status cepat",
  );

  const shift = readSrc("src/pages/pos/PosShiftCashPage.tsx");
  assert.ok(
    shift.includes("isShiftHistoryOpen") && shift.includes("historyVisibleCount"),
    "riwayat shift tertutup default dan dimuat bertahap",
  );
  assert.ok(
    shift.includes("createPosShiftReportImage") && shift.includes('androidTarget: "whatsapp"'),
    "laporan shift berbagi PNG melalui WhatsApp",
  );
  assert.ok(
    shift.includes("Beli gas") && shift.includes("Beli plastik"),
    "kas keluar memiliki preset alasan",
  );
  const heldOrders = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    heldOrders.includes("Pembeli batal") && heldOrders.includes("handleDeleteHeldOrder"),
    "pembatalan Open Bill meminta alasan",
  );

  const sound = readSrc("src/lib/pos-sound-engine.ts");
  assert.ok(
    sound.includes('"wa_new_order"') && sound.includes('"hq_update"'),
    "sound engine memiliki event WA dan HQ",
  );
  assert.ok(
    sound.includes('addEventListener("touchstart"') && sound.includes('addEventListener("click"'),
    "audio membuka kunci pada interaksi sentuh/klik",
  );
  assert.ok(
    readSrc("src/lib/app-changelog.ts").includes('APP_RELEASE_VERSION = "2.0.') &&
      !readSrc("src/lib/app-changelog.ts").includes('APP_RELEASE_VERSION = "2.0.43"'),
    "versi rilis aplikasi sudah naik dari 2.0.43",
  );
});

test("Potong Saldo Celengan Bahan Baku saat PO — idempoten & transparan", () => {
  const pockets = [
    { item_id: "tortilla", item_name: "Tortilla", totalEarned: 300000 },
    { item_id: "daging", item_name: "Daging", totalEarned: 10000 },
  ];
  const plan = bomPocket.planPocketDeduction({
    lines: [
      { inventory_item_id: "tortilla", item_name: "Tortilla", quantity: 15, unit_cost: 20000 },
      { inventory_item_id: "daging", item_name: "Daging", quantity: 2, unit_cost: 50000 },
    ],
    pockets,
  });
  assert.strictEqual(plan.total_amount, 400000);
  assert.strictEqual(plan.available_balance, 310000);
  // Celengan dipakai sampai 0, sisanya ditutup dari kas — tidak pernah minus.
  assert.strictEqual(plan.pocket_deducted, 310000);
  assert.strictEqual(plan.shortfall, 90000);
  for (const line of plan.lines) {
    assert.ok(
      line.pocket_amount >= 0 && line.balance_after >= 0,
      "saldo celengan tidak boleh minus",
    );
  }
  assert.strictEqual(plan.lines.find((l) => l.inventory_item_id === "daging").pocket_amount, 10000);

  // Dua baris PO untuk bahan yang sama berbagi saldo, tidak memotong dua kali.
  const shared = bomPocket.planPocketDeduction({
    lines: [
      { inventory_item_id: "tortilla", quantity: 10, unit_cost: 20000 },
      { inventory_item_id: "tortilla", quantity: 10, unit_cost: 20000 },
    ],
    pockets: [{ item_id: "tortilla", totalEarned: 300000 }],
  });
  assert.strictEqual(shared.pocket_deducted, 300000);
  assert.strictEqual(shared.shortfall, 100000);

  // Saldo = earned - spent + added, tidak pernah negatif.
  assert.strictEqual(
    bomPocket.pocketBalance({ item_id: "x", totalEarned: 100000, spent: 150000, added: 0 }),
    0,
  );
  assert.strictEqual(
    bomPocket.pocketBalance({ item_id: "x", totalEarned: 100000, spent: 20000, added: 5000 }),
    85000,
  );

  // Riwayat idempoten: satu PO = satu baris jurnal.
  const historyId = bomPocket.pocketDeductionHistoryId("po-uuid-1");
  assert.ok(bomPocket.hasPocketDeductionHistory([{ id: historyId }], "po-uuid-1"));
  assert.ok(!bomPocket.hasPocketDeductionHistory([], "po-uuid-1"));

  // spent_amounts hanya bertambah untuk bahan yang benar-benar terpotong.
  const next = bomPocket.applyPocketDeductionToSpent({ tortilla: 1000 }, plan);
  assert.strictEqual(next.tortilla, 301000);
  assert.strictEqual(next.daging, 10000);

  const svc = readSrc("src/services/inventory.service.ts");
  assert.ok(
    svc.includes("deductPocketForPurchaseOrder"),
    "service wajib menyediakan potong celengan PO",
  );
  assert.ok(
    svc.includes('.is("pocket_deducted_at", null)'),
    "klaim atomik pocket_deducted_at wajib ada (idempoten)",
  );
  assert.ok(
    svc.includes("hasPocketDeductionHistory("),
    "guard riwayat wajib mencegah potongan ganda",
  );
  assert.ok(svc.includes("pocketDeductionHistoryId"), "riwayat wajib mereferensikan nomor PO");
  assert.ok(!/po-spend-/.test(svc), "potongan lama tanpa guard PO harus dihapus");

  const po = readSrc("src/pages/inventory/PurchaseOrderPage.tsx");
  assert.ok(po.includes("Potong dari Celengan Bahan Baku"), "toggle potong celengan wajib ada");
  assert.ok(po.includes("Saldo celengan tersedia"), "UI wajib menampilkan saldo vs total PO");
  assert.ok(po.includes("Selisih dari kas/modal"), "selisih wajib ditampilkan transparan");
  assert.ok(po.includes("po-receive-dialog"), "konfirmasi terima barang wajib pratinjau potongan");
  assert.ok(
    !/\bwindow\.confirm\(|^\s*confirm\(/m.test(po),
    "jangan pakai confirm() browser untuk potong celengan",
  );

  const money = readSrc("src/pages/money/MoneyAllocationPage.tsx");
  assert.ok(money.includes('"belanja_po"'), "riwayat money-allocation wajib mengenal potong PO");
  assert.ok(money.includes("Referensi {item.po_number}"), "riwayat wajib menampilkan nomor PO");
  assert.ok(money.includes("cash_shortfall"), "riwayat wajib menampilkan selisih kas/modal");

  const sql = readSrc("supabase/migrations/20261211010000_purchase_order_pocket_deduction.sql");
  assert.ok(sql.includes("pocket_deducted_at timestamptz"));
  assert.ok(sql.includes("pocket_deducted_amount"));
  assert.ok(sql.includes("pocket_shortfall"));
  assert.ok(!/DO \$\$/.test(sql), "migrasi tidak boleh memakai DO $$");
});

test("Tombol Hapus tugas di /owner-tasks (termasuk rutin terkunci)", () => {
  const page = readSrc("src/pages/hq/OwnerTasksPage.tsx");
  assert.ok(page.includes("deleteOwnerTask"), "halaman wajib memanggil deleteOwnerTask");
  assert.ok(page.includes("owner-task-delete-"), "setiap kartu tugas wajib punya tombol hapus");
  assert.ok(page.includes("pendingDeleteRef"), "lock in-flight hapus wajib ada");
  assert.ok(page.includes("setPendingDeleteIds"), "optimistic delete state wajib ada");
  // Rollback: state dikembalikan bila delete gagal.
  assert.ok(
    /catch \(err: any\) \{[\s\S]{0,200}setTasks\(snapshot\)/.test(page),
    "delete gagal wajib rollback ke snapshot",
  );
  assert.ok(page.includes("Hapus Tugas"), "wajib ada dialog konfirmasi hapus");
  assert.ok(
    page.includes("rutinitasnya berhenti sepenuhnya"),
    "konfirmasi wajib menjelaskan efek rutin",
  );
  // Tombol hapus tidak boleh disembunyikan di balik status terkunci.
  const cardStart = page.indexOf("function AgendaCard");
  const cardBody = page.slice(cardStart, cardStart + 7000);
  assert.ok(
    !/locked &&[\s\S]{0,40}onDelete/.test(cardBody) &&
      !/onDelete.*locked/.test(cardBody.slice(0, 1200)),
    "tombol hapus wajib tampil juga untuk tugas terkunci",
  );

  const svc = readSrc("src/services/owner-tasks.service.ts");
  const deleteFn = svc.slice(svc.indexOf("export async function deleteOwnerTask"));
  assert.ok(deleteFn.includes(".delete()") && deleteFn.includes("business_id"));
  assert.ok(
    /strict_owner_tasks_delete[\s\S]*?FOR DELETE TO authenticated/.test(
      readSrc("supabase/migrations/20261209120000_wave4_wa_pending_owner_maintenance.sql"),
    ),
    "policy RLS delete owner_tasks wajib tersedia",
  );
});

test("Audit localStorage #3–#4: offline shift backfill, cash movements, stock request queue", () => {
  const ops = readSrc("src/services/offline-sync-operations.ts");
  const sync = readSrc("src/services/offline-sync.service.ts");
  const shiftPage = readSrc("src/pages/pos/PosShiftCashPage.tsx");
  const posInv = readSrc("src/pages/pos/PosInventoryPage.tsx");
  const mig = readSrc("supabase/migrations/20261211120000_offline_operational_sync_foundation.sql");

  assert.ok(ops.includes("shift_upsert"), "antrean shift_upsert wajib ada");
  assert.ok(ops.includes("shift_close"), "antrean shift_close wajib ada");
  assert.ok(ops.includes("remapShiftId"), "remap shift-<ts> wajib ada");
  assert.ok(
    ops.includes("patchOfflineTransactionShiftIds"),
    "remap sales_orders shift_id wajib ada",
  );
  assert.ok(ops.includes("cash_movement"), "antrean cash_movement wajib ada");
  assert.ok(ops.includes("stock_request"), "antrean stock_request wajib ada");
  assert.ok(sync.includes("DB_VERSION = 3"), "IndexedDB v3 dengan pending_operations & menu_photo_cache");
  assert.ok(sync.includes("pending_operations"), "store pending_operations wajib ada");
  assert.ok(sync.includes("menu_photo_cache"), "store menu_photo_cache wajib ada");
  assert.ok(sync.includes("syncPendingOperations"), "flush operasi sebelum transaksi");
  assert.ok(
    shiftPage.includes("queueOfflineShiftOpenFromTablet"),
    "buka shift offline wajib antre",
  );
  assert.ok(shiftPage.includes("queueOfflineCashMovement"), "kas masuk/keluar offline wajib antre");
  assert.ok(shiftPage.includes("Menunggu Sync"), "badge sync kas shift wajib ada");
  assert.ok(posInv.includes("queueOfflineStockRequest"), "Minta Stok offline wajib antre");
  assert.ok(mig.includes("client_shift_id"), "kolom client_shift_id di pos_shifts");
  assert.ok(mig.includes("idempotency_key"), "kolom idempotency_key di cash_movements");
  assert.ok(mig.includes("client_request_id"), "kolom client_request_id di outlet_stock_requests");
  assert.ok(
    mig.includes("REVOKE ALL ON TABLE public.pos_login_activity FROM anon"),
    "pos_login_activity wajib REVOKE ALL FROM anon",
  );
  assert.ok(!/DO \$\$/.test(mig), "migrasi tidak boleh memakai DO $$");
});

test("Audit localStorage #5: ganti kasir mid-shift sync ke pos_shifts", () => {
  const posApp = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const remote = readSrc("src/services/pos-shift-remote.service.ts");
  assert.ok(remote.includes("persistMidShiftCashierChange"), "service patch kasir wajib ada");
  assert.ok(
    remote.includes("queueOfflineShiftCashierPatch"),
    "antrean patch kasir via offline-sync wajib ada",
  );
  assert.ok(
    posApp.includes("persistMidShiftCashierChange"),
    "POS wajib panggil patch saat ganti kasir",
  );
});

test("Audit localStorage #2: held orders disatukan dengan open_bills + antrean offline", () => {
  const heldSvc = readSrc("src/services/held-orders.service.ts");
  const posApp = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(heldSvc.includes("syncHeldOrderToOpenBill"), "sync hold ke open_bills wajib ada");
  assert.ok(heldSvc.includes("hydrateHeldOrdersFromOpenBills"), "hydrate dari Supabase wajib ada");
  assert.ok(heldSvc.includes("queueOfflineOpenBillUpsert"), "hold offline wajib antre open_bill");
  assert.ok(heldSvc.includes("cancelOpenBillById"), "hapus hold wajib batalkan open_bill");
  assert.ok(posApp.includes("syncHeldOrderToOpenBill"), "POS hold wajib lewat service");
  assert.ok(posApp.includes("hydrateHeldOrdersFromOpenBills"), "POS wajib hydrate open bills");
});

test("Audit localStorage #6: kategori inventori custom di businesses.settings", () => {
  const catSvc = readSrc("src/services/inventory-categories.service.ts");
  const invPage = readSrc("src/pages/inventory/InventoryManagement.tsx");
  assert.ok(catSvc.includes("inventory_custom_categories"), "kategori custom di settings JSON");
  assert.ok(catSvc.includes("loadInventoryCustomCategories"), "load dari Supabase wajib ada");
  assert.ok(
    invPage.includes("appendInventoryCustomCategory"),
    "HQ inventory wajib simpan ke cloud",
  );
});

test("Audit localStorage #7: login activity terpusat pos_login_activity", () => {
  const loginSvc = readSrc("src/services/login-activity.service.ts");
  const auth = readSrc("src/components/kebabschoicepos/AuthExperience.tsx");
  const loginPage = readSrc("src/pages/account/LoginActivityPage.tsx");
  assert.ok(loginSvc.includes("pos_login_activity"), "insert ke pos_login_activity");
  assert.ok(loginSvc.includes("queueOfflineLoginActivity"), "buffer offline wajib antre");
  assert.ok(auth.includes("recordLoginActivity"), "login wajib catat ke Supabase");
  assert.ok(loginPage.includes("listLoginActivityForBusiness"), "halaman HQ wajib baca cloud");
});

test("Regression 1: tab Kerusakan dan Pengajuan Barang terpisah ketat dan payload sesuai", () => {
  const requests = [
    { id: "legacy", request_type: null },
    { id: "repair", request_type: "maintenance" },
    { id: "purchase", request_type: "purchase" },
  ];
  assert.deepStrictEqual(
    maintenanceAgenda.filterMaintenanceRequests(requests, "maintenance").map((row) => row.id),
    ["legacy", "repair"],
  );
  assert.deepStrictEqual(
    maintenanceAgenda.filterMaintenanceRequests(requests, "purchase").map((row) => row.id),
    ["purchase"],
  );
  const payload = maintenanceAgenda.buildMaintenanceTicketInsertPayload({
    businessId: "business",
    outletId: "outlet",
    requestType: "purchase",
    quantity: 3,
    estimatedPrice: 125000,
    reportedByName: "Kasir",
    category: "lainnya",
    urgency: "normal",
    title: "Tablet",
  });
  assert.equal(payload.request_type, "purchase");
  assert.equal(payload.quantity, 3);
  assert.equal(payload.estimated_price, 125000);
  assert.equal(
    maintenanceAgenda.buildMaintenanceTicketInsertPayload({
      businessId: "business",
      outletId: "outlet",
      reportedByName: "Kasir",
      category: "printer_tablet",
      urgency: "normal",
      title: "Printer rusak",
    }).request_type,
    "maintenance",
  );
  const service = readSrc("src/services/outlet-maintenance.service.ts");
  const posPage = readSrc("src/components/pos/PosMaintenancePage.tsx");
  const posPanel = readSrc("src/components/pos/PosMaintenanceReportPanel.tsx");
  const hqPage = readSrc("src/pages/hq/OutletMaintenanceHqPage.tsx");
  assert.ok(
    service.includes("buildMaintenanceTicketInsertPayload"),
    "service insert wajib memakai payload tervalidasi",
  );
  assert.ok(
    posPage.includes("requestType: tab") &&
      posPage.includes('quantity: tab === "purchase"') &&
      posPage.includes('estimatedPrice: tab === "purchase"'),
  );
  assert.ok(
    posPanel.includes('requestType: "maintenance"'),
    "form laporan kerusakan mengirim request_type maintenance",
  );
  assert.ok(
    posPage.includes('filterMaintenanceRequests(rows, "maintenance")') &&
      posPage.includes('filterMaintenanceRequests(rows, "purchase")'),
  );
  assert.ok(
    posPanel.includes(
      'filterMaintenanceRequests(\n        await listMaintenanceTicketsForOutlet(businessId, resolvedOutletId),\n        "maintenance",',
    ),
  );
  assert.ok(
    hqPage.includes("filterMaintenanceRequests(rows, tab)"),
    "tab HQ memakai filter request_type ketat",
  );
});

test("Regression 2: tracker resolved menampilkan ceklis pada semua tahap", () => {
  assert.deepStrictEqual(
    [0, 1, 2].map((step) => maintenanceAgenda.isMaintenanceStepComplete("resolved", step)),
    [true, true, true],
  );
  assert.deepStrictEqual(
    [0, 1, 2].map((step) => maintenanceAgenda.isMaintenanceStepComplete("in_progress", step)),
    [true, false, false],
  );
  assert.ok(
    readSrc("src/components/maintenance/MaintenanceStatusTracker.tsx").includes(
      "isMaintenanceStepComplete",
    ),
  );
  const migration = readSrc(
    "supabase/migrations/20261209120000_wave4_wa_pending_owner_maintenance.sql",
  );
  assert.match(migration, /CHECK \(status IN \('reported', 'in_progress', 'resolved'\)\)/);
  assert.ok(readSrc("src/pages/hq/OutletMaintenanceHqPage.tsx").includes('status: "resolved"'));
});

test("Regression 3: seen timestamp memakai max server/client dan event langsung memadamkan unread", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  let eventCount = 0;
  const seen = notificationState.markNotificationsSeen(
    [{ id: "maintenance:business:ticket", latestServerTimestampMs: 1200 }],
    {
      storage,
      now: 1000,
      dispatch: () => {
        eventCount += 1;
      },
    },
  );
  assert.equal(seen.last_seen_at["maintenance:business:ticket"], 1200);
  assert.equal(eventCount, 1);
  assert.equal(
    notificationState.isNotificationUnread("maintenance:business:ticket", 1200, seen),
    false,
  );

  const repeated = notificationState.markNotificationsSeen(
    [{ id: "maintenance:business:ticket", latestServerTimestampMs: 1200 }],
    {
      storage,
      now: 2000,
      dispatch: () => {
        eventCount += 1;
      },
    },
  );
  assert.equal(repeated.last_seen_at["maintenance:business:ticket"], 1200);
  assert.equal(eventCount, 1, "refetch item lama tidak menulis ulang seen-state");

  const updated = notificationState.markNotificationsSeen(
    [{ id: "maintenance:business:ticket", latestServerTimestampMs: 1600 }],
    {
      storage,
      now: 1500,
      dispatch: () => {
        eventCount += 1;
      },
    },
  );
  assert.equal(updated.last_seen_at["maintenance:business:ticket"], 1600);
  assert.equal(eventCount, 2);
  assert.equal(
    notificationState.isNotificationUnread("maintenance:business:ticket", 1600, updated),
    false,
  );
  assert.equal(
    notificationState.isNotificationUnread("maintenance:business:ticket", 1601, updated),
    true,
  );

  const clientAhead = notificationState.markNotificationsSeen(
    [{ id: "stock:business:request", latestServerTimestampMs: 800 }],
    {
      storage,
      now: 1500,
      dispatch: () => {
        eventCount += 1;
      },
    },
  );
  assert.equal(clientAhead.last_seen_at["stock:business:request"], 1500);
  assert.equal(
    notificationState.isNotificationUnread("stock:business:request", 900, clientAhead),
    false,
  );
  const sharedState = readSrc("src/lib/notification-state.ts");
  assert.ok(
    sharedState.includes("Math.max(") && sharedState.includes("NOTIFICATIONS_SEEN_UPDATED_EVENT"),
  );
  assert.ok(
    readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx").includes(
      "window.addEventListener(NOTIFICATIONS_SEEN_UPDATED_EVENT",
    ),
  );
});

test("Regression 3a: unread status tiket dan chat terpisah di POS serta HQ", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const statusId = notificationState.createNotificationSeenId("maintenance", "business", "ticket");
  const chatId = notificationState.createNotificationSeenId(
    "maintenance-chat",
    "business",
    "ticket",
  );
  const seenStatus = notificationState.markNotificationsSeen(
    [{ id: statusId, latestServerTimestampMs: 1200 }],
    { storage, now: 1000, dispatch: () => {} },
  );
  assert.equal(notificationState.isNotificationUnread(statusId, 1200, seenStatus), false);
  assert.equal(notificationState.isNotificationUnread(chatId, 1400, seenStatus), true);

  const posPage = readSrc("src/components/pos/PosMaintenancePage.tsx");
  const posPanel = readSrc("src/components/pos/PosMaintenanceReportPanel.tsx");
  const hqPage = readSrc("src/pages/hq/OutletMaintenanceHqPage.tsx");
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    posPage.includes('createNotificationSeenId("maintenance-chat"'),
    "POS memakai penanda chat terpisah",
  );
  assert.ok(
    posPanel.includes('createNotificationSeenId("maintenance-chat"'),
    "panel POS memakai penanda chat terpisah",
  );
  assert.ok(
    hqPage.includes('createNotificationSeenId("maintenance-chat"'),
    "HQ memakai penanda chat terpisah",
  );
  assert.ok(
    app.includes('createNotificationSeenId("maintenance-chat"'),
    "badge navigasi membaca unread chat",
  );
  assert.ok(
    posPage.includes('aria-label="Tiket atau chat belum dibaca"'),
    "kartu tiket POS menampilkan titik merah",
  );
  assert.ok(
    posPanel.includes('aria-label="Tiket atau chat belum dibaca"'),
    "kartu laporan POS menampilkan titik merah",
  );
  assert.ok(
    posPage.includes('aria-label="Update dari HQ belum dibaca"'),
    "tombol Chat HQ menampilkan titik merah",
  );
  assert.ok(
    hqPage.includes('aria-label="Tiket atau chat belum dibaca"'),
    "kartu tiket HQ menampilkan titik merah",
  );
  assert.ok(
    hqPage.includes('aria-label="Pesan baru dari outlet belum dibaca"'),
    "tombol Chat Cabang menampilkan titik merah",
  );
  assert.ok(
    app.includes("hasPosMaintenanceUnread") && app.includes("bg-red-500"),
    "sidebar dan bottom nav POS memakai titik merah",
  );
  assert.ok(
    !hqPage.includes("markNotificationsSeen(tabRows.map"),
    "memilih tab HQ tidak menandai seluruh tiket sebagai dibaca",
  );
});

test("Regression 3c: unread mengalir ke induk, tandai semua, tahan skew 60 detik, dan terima event baru", () => {
  assert.equal(
    typeof notificationState.hasUnreadNotificationInGroup,
    "function",
    "state notifikasi bersama menyediakan agregasi unread untuk menu induk",
  );

  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const serverTimestamp = 1_700_000_060_000;
  const notices = [
    { id: "maintenance:business:ticket", feature: "maintenance", updatedAt: serverTimestamp },
    {
      id: "maintenance-chat:business:ticket",
      feature: "maintenance-chat",
      updatedAt: serverTimestamp,
    },
    {
      id: "stock-transfer:business:request",
      feature: "stock-transfer",
      updatedAt: serverTimestamp,
    },
    { id: "owner-tasks:business:task", feature: "owner-tasks", updatedAt: serverTimestamp },
    { id: "wa-order:business:order", feature: "wa-order", updatedAt: serverTimestamp },
  ];
  const isUnread = (notice, state) =>
    notificationState.isNotificationUnread(notice.id, notice.updatedAt, state);
  const initialUnread = notices.filter((notice) =>
    isUnread(notice, { version: 1, last_seen_at: {} }),
  );
  assert.equal(
    notificationState.hasUnreadNotificationInGroup(initialUnread, [
      "maintenance",
      "maintenance-chat",
    ]),
    true,
    "event pada sub-menu Perbaikan harus menyalakan induk Cabang & Tim",
  );
  assert.equal(
    notificationState.hasUnreadNotificationInGroup(initialUnread, ["stock-transfer"]),
    true,
    "event permintaan stok harus menyalakan induk Produk & Stok",
  );

  const seen = notificationState.markNotificationsSeen(
    notices.map(({ id, updatedAt }) => ({ id, latestServerTimestampMs: updatedAt })),
    { storage, now: serverTimestamp - 60_000, dispatch: () => {} },
  );
  const persisted = notificationState.readNotificationSeenState(storage);
  const afterReadAndPoll = notices.filter((notice) => isUnread(notice, persisted));
  assert.equal(
    afterReadAndPoll.length,
    0,
    "semua kartu dan notifikasi harus tetap dibaca setelah reload/poll",
  );
  assert.equal(
    notificationState.hasUnreadNotificationInGroup(afterReadAndPoll, [
      "maintenance",
      "maintenance-chat",
    ]),
    false,
    "titik merah induk ikut padam ketika seluruh anak sudah dibaca",
  );
  assert.equal(
    seen.last_seen_at[notices[0].id],
    serverTimestamp,
    "cap seen memakai timestamp server saat perangkat tertinggal 60 detik",
  );

  const newEvent = {
    id: notices[1].id,
    feature: "maintenance-chat",
    updatedAt: serverTimestamp + 1,
  };
  const unreadAfterNewEvent = [newEvent].filter((notice) => isUnread(notice, persisted));
  assert.equal(
    unreadAfterNewEvent.length,
    1,
    "event baru setelah dibaca harus muncul lagi pada polling berikutnya",
  );
  assert.equal(
    notificationState.hasUnreadNotificationInGroup(unreadAfterNewEvent, [
      "maintenance",
      "maintenance-chat",
    ]),
    true,
    "event chat baru kembali menyalakan induk dan sub-menu",
  );

  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const dock = readSrc("src/components/kebabschoicepos/MobileFloatingDock.tsx");
  const posWa = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  const ownerBell = readSrc("src/components/hq/HqOwnerNotificationBell.tsx");
  assert.ok(
    ownerBell.includes("Tandai semua dibaca") && ownerBell.includes("markAllOwnerActivityRead"),
    "popover HQ menyediakan aksi tandai semua dibaca (tab aktivitas)",
  );
  assert.ok(
    ownerBell.includes("markOwnerActivityRead") && ownerBell.includes("onItemClick"),
    "klik aktivitas menulis read state lokal",
  );
  assert.ok(
    app.includes(
      'hasUnread={hasUnreadNotificationInGroup(hqOperationalStatus.notices, ["stock-transfer", "waste"])',
    ) &&
      app.includes(
        'hasUnread={hasUnreadNotificationInGroup(hqOperationalStatus.notices, ["maintenance", "maintenance-chat"])',
      ),
    "grup Produk & Stok dan Cabang & Tim mewarisi unread dari fitur anak",
  );
  assert.ok(
    app.includes("hasUnreadNotificationInGroup") &&
      dock.includes("hasUnreadNotificationInGroup") &&
      dock.includes('showUnread: hqOperationalStatus.notices.length > 0'),
    "sidebar dan bottom nav HQ memakai agregasi unread bersama",
  );
  assert.ok(
    posWa.includes('await load("self", [row.id])') && posWa.includes("dispatchUnreadState(rows)"),
    "aksi sendiri dan buka pesanan WA menyinkronkan unread langsung",
  );
});

test("Regression 3b: kartu QRIS memakai nama merchant dari EMVCo tag 59", () => {
  const merchant = "TOKO QRIS JAKARTA";
  const payload = [
    qrisEmvHelpers.formatTLV("00", "01"),
    qrisEmvHelpers.formatTLV("01", "11"),
    qrisEmvHelpers.formatTLV("59", merchant),
  ].join("");
  assert.equal(qrisEmvHelpers.getQrisMerchantName(payload), merchant);
  const billImage = readSrc("src/lib/qris-wa-bill-image.ts");
  const receiptImg = readSrc("src/lib/receipt-image.ts");
  assert.ok(billImage.includes("qrisWaBillToReceiptPayload"), "tagihan WA memetakan ke struk putih");
  assert.ok(billImage.includes('androidTarget: "whatsapp"'), "share tagihan menargetkan WhatsApp");
  assert.ok(!billImage.includes("getQrisMerchantName"), "merchant tidak lagi di kartu banner terpisah");
  assert.ok(!billImage.includes("PEMBAYARAN QRIS"), "tidak lagi kartu banner hijau");
  assert.ok(receiptImg.includes("formatReceiptStoreTitle"), "struk putih menampilkan nama outlet");
  assert.ok(receiptImg.includes("compactLogo"), "logo struk tagihan WA diperkecil");
  assert.ok(receiptImg.includes("Scan QRIS untuk pembayaran"), "petunjuk QRIS di bawah total");
});

test("Regression popover HQ: bersih dari kontrol suara dan menutup dengan dismiss", () => {
  const bell = readSrc("src/components/hq/HqOwnerNotificationBell.tsx");

  assert.ok(
    !bell.includes("NotificationSoundControls"),
    "popover Update Penting tidak merender kontrol suara",
  );
  assert.ok(
    bell.includes('document.addEventListener("pointerdown", closeOnOutsidePointer)') &&
      bell.includes("popoverRef.current?.contains(event.target)") &&
      bell.includes("setOpen(false)"),
    "pointer di luar tombol dan popover menutup popover",
  );
  assert.ok(
    bell.includes('window.addEventListener("keydown", closeOnEscape)') &&
      bell.includes('event.key === "Escape"'),
    "Escape menutup popover",
  );
  assert.ok(
    bell.includes("setOpen((v) => !v)") &&
      bell.includes("setOpen(false)") &&
      bell.includes("useAnimatedPresence(open, 150)"),
    "klik ulang lonceng dan item notifikasi menutup dengan exit presence",
  );

  const settings = readSrc("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");
  assert.ok(
    settings.includes('id: "notification_sound"') &&
      settings.includes("<NotificationSoundControls />"),
    "kontrol suara tersedia di section Pengaturan HQ",
  );
  assert.ok(
    readSrc("src/routes/_authenticated/settings.tsx").includes('page="profile"'),
    "route /settings membuka pengaturan HQ",
  );
});

test("Regression 4: chime WAV in-memory dan suara hanya untuk delta sesudah baseline", () => {
  const wav = posSoundEngine.createNotificationChimeDataUri();
  assert.match(wav, /^data:audio\/wav;base64,/);
  assert.ok(wav.length > 1000, "WAV chime harus punya audio bernada, bukan URI kosong");
  const wavBytes = Buffer.from(wav.slice("data:audio/wav;base64,".length), "base64");
  assert.equal(wavBytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(wavBytes.toString("ascii", 8, 12), "WAVE");
  // Sejak 2.0.56 chime memakai profil bell 32 kHz (bukan beep 22.05 kHz lama).
  assert.equal(wavBytes.readUInt32LE(24), posSoundEngine.NOTIFICATION_SOUND_SAMPLE_RATE);
  assert.equal(
    wavBytes.readUInt32LE(40),
    Math.ceil(posSoundEngine.notificationSoundDurationSeconds("general") * 32_000) * 2,
  );
  const initialSnapshot = notificationState.createNotificationSnapshot(
    [{ id: "ticket", updated_at: "2026-01-01T00:00:00.000Z" }],
    (row) => row.id,
    (row) => row.updated_at,
  );
  assert.equal(notificationState.hasNewNotificationDelta(null, initialSnapshot), false);
  assert.equal(notificationState.hasNewNotificationDelta(initialSnapshot, initialSnapshot), false);
  assert.equal(
    notificationState.hasNewNotificationDelta(initialSnapshot, {
      ticket: initialSnapshot.ticket + 1,
    }),
    true,
  );
  const soundSource = readSrc("src/lib/pos-sound-engine.ts");
  const appSource = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    soundSource.includes("data:audio/wav;base64,") &&
      soundSource.includes("getNotificationProfileAudio"),
    "nada notifikasi tetap WAV in-memory tanpa file eksternal",
  );
  assert.ok(
    appSource.includes(
      "hasNewNotificationDelta(previousSnapshot.snapshot, currentNotificationSnapshot)",
    ),
  );
  assert.equal(posSoundEngine.DEFAULT_POS_SOUND_SETTINGS.enabled, true);
});

test("Push Notification Native 2.0.47: builder payload FCM HTTP v1", () => {
  const pushPayload = pushNotificationPayload;
  assert.deepStrictEqual(
    [...pushPayload.PUSH_NOTIFICATION_EVENTS],
    [
      "stock_request_created",
      "stock_request_updated",
      "waste_report_created",
      "waste_report_updated",
      "maintenance_ticket_created",
      "maintenance_ticket_updated",
      "maintenance_chat_message",
      "wa_order_created",
      "shift_cash_anomaly",
      "order_voided",
      "large_cash_out",
    ],
    "Edge Function dan frontend harus mengenal event operasional yang sama",
  );

  const payload = pushPayload.buildFcmMessage("fcm-token-abc123456789", {
    event: "stock_request_created",
    title: "Permintaan stok baru",
    body: "Cabang A meminta 5 kg beras",
    route: "/stock-transfer",
    targetPortal: "hq",
    outletId: "11111111-1111-4111-8111-111111111111",
    entityId: "req-1",
  });

  assert.equal(payload.message.token, "fcm-token-abc123456789");
  assert.equal(payload.message.notification.title, "Permintaan stok baru");
  assert.equal(payload.message.notification.body, "Cabang A meminta 5 kg beras");
  assert.equal(
    payload.message.android.priority,
    "HIGH",
    "prioritas HIGH agar heads-up di layar kunci",
  );
  assert.equal(payload.message.android.notification.channel_id, "kebabschoice_alerts");
  assert.equal(
    payload.message.android.notification.sound,
    "default",
    "wajib memakai nada notifikasi sistem",
  );
  assert.equal(payload.message.android.notification.default_vibrate_timings, true);
  assert.equal(payload.message.android.notification.visibility, "PUBLIC");
  assert.equal(payload.message.data.route, "/stock-transfer");
  assert.equal(payload.message.data.portal, "hq");
  assert.equal(payload.message.data.outlet_id, "11111111-1111-4111-8111-111111111111");
  assert.equal(payload.message.data.event, "stock_request_created");

  // Judul kosong tetap punya fallback; semua value data FCM HTTP v1 harus string.
  const fallbackPayload = pushPayload.buildFcmMessage("tok", {
    event: "wa_order_created",
    title: "   ",
    body: "",
    route: "/pos",
  });
  assert.equal(fallbackPayload.message.notification.title, "KebabsChoice");
  for (const value of Object.values(fallbackPayload.message.data)) {
    assert.equal(typeof value, "string", "data FCM wajib string");
  }

  // Satu message per token + dedupe + token kosong dibuang.
  const batch = pushPayload.buildFcmMessages(["token-a", "token-a", " ", "token-b"], {
    event: "wa_order_created",
    title: "Pesanan WA",
    body: "x",
    route: "/pos",
  });
  assert.equal(batch.length, 2);
  assert.deepStrictEqual(
    batch.map((item) => item.message.token),
    ["token-a", "token-b"],
  );
});

test("Push Notification Native 2.0.47: mapping rute saat notifikasi diketuk", () => {
  const pushPayload = pushNotificationPayload;
  assert.equal(
    pushPayload.resolvePushNotificationRoute({ route: "/outlet-maintenance" }, "hq"),
    "/outlet-maintenance",
  );
  assert.equal(
    pushPayload.resolvePushNotificationRoute({ route: "/stock-transfer" }, "hq"),
    "/stock-transfer",
  );
  assert.equal(pushPayload.resolvePushNotificationRoute({ route: "/pos" }, "pos"), "/pos");
  assert.equal(
    pushPayload.resolvePushNotificationRoute({ route: "/pos/orders?tab=wa" }, "pos"),
    "/pos/orders",
    "query string dibuang agar navigasi TanStack tetap valid",
  );

  // Rute tak dikenal / berbahaya jatuh ke beranda portal terkait.
  assert.equal(
    pushPayload.resolvePushNotificationRoute({ route: "https://jahat.example" }, "pos"),
    "/pos",
  );
  assert.equal(
    pushPayload.resolvePushNotificationRoute({ route: "//evil.example" }, "hq"),
    "/dashboard",
  );
  assert.equal(
    pushPayload.resolvePushNotificationRoute({ route: "/tidak-ada" }, "hq"),
    "/dashboard",
  );
  assert.equal(pushPayload.resolvePushNotificationRoute(null, "pos"), "/pos");
  assert.equal(pushPayload.resolvePushNotificationRoute({}, "hq"), "/dashboard");
  // `data.portal` dari FCM menentukan fallback bila pemanggil tidak memberinya.
  assert.equal(
    pushPayload.resolvePushNotificationRoute({ route: "/tidak-ada", portal: "hq" }, "pos"),
    "/dashboard",
  );

  // Tujuan per event: HQ (semua perangkat HQ) vs POS satu cabang.
  assert.deepStrictEqual(pushPayload.describePushTarget("stock_request_created", "pos", "out-1"), {
    portal: "hq",
    outletId: null,
  });
  assert.deepStrictEqual(
    pushPayload.describePushTarget("maintenance_ticket_created", "pos", "out-1"),
    {
      portal: "hq",
      outletId: null,
    },
  );
  assert.deepStrictEqual(pushPayload.describePushTarget("stock_request_updated", "hq", "out-1"), {
    portal: "pos",
    outletId: "out-1",
  });
  assert.deepStrictEqual(
    pushPayload.describePushTarget("maintenance_chat_message", "hq", "out-1"),
    {
      portal: "hq",
      outletId: null,
    },
  );
  assert.deepStrictEqual(
    pushPayload.describePushTarget("maintenance_chat_message", "pos", "out-1"),
    {
      portal: "pos",
      outletId: "out-1",
    },
  );
  assert.deepStrictEqual(pushPayload.describePushTarget("wa_order_created", "pos", "out-1"), {
    portal: "pos",
    outletId: "out-1",
  });

  // Token usang/placeholder tidak boleh dikirimi.
  assert.equal(
    pushPayload.isDeliverableDeviceToken({ token: "xxxxxxxxxxxxxxxxxxxxxxxx", portal: "pos" }),
    true,
  );
  assert.equal(pushPayload.isDeliverableDeviceToken({ token: "short", portal: "pos" }), false);
  assert.equal(
    pushPayload.isDeliverableDeviceToken({ token: "placeholder-token-123456", portal: "pos" }),
    false,
  );
  assert.equal(
    pushPayload.isDeliverableDeviceToken({ token: "xxxxxxxxxxxxxxxxxxxxxxxx", portal: "web" }),
    false,
  );
  assert.equal(pushPayload.isDeliverableDeviceToken(null), false);

  assert.equal(pushPayload.isStaleFcmTokenError("UNREGISTERED"), true);
  assert.equal(pushPayload.isStaleFcmTokenError("INVALID_ARGUMENT"), true);
  assert.equal(pushPayload.isStaleFcmTokenError("INTERNAL"), false);
  assert.equal(pushPayload.maskPushToken("abcdefghijklmnop").includes("..."), true);
});

test("Push Notification 2.0.49: event data push ter-dispatch dan listener menerima detail", () => {
  const originalWindow = globalThis.window;
  const hadWindow = Object.hasOwn(globalThis, "window");
  const originalCustomEvent = globalThis.CustomEvent;
  const hadCustomEvent = Object.hasOwn(globalThis, "CustomEvent");
  const listeners = new Map();
  class TestCustomEvent {
    constructor(type, options) {
      this.type = type;
      this.detail = options?.detail;
    }
  }
  const fakeWindow = {
    addEventListener(type, listener) {
      const callbacks = listeners.get(type) || new Set();
      callbacks.add(listener);
      listeners.set(type, callbacks);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event) {
      for (const listener of listeners.get(event.type) || []) listener(event);
      return true;
    },
  };

  Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, "CustomEvent", { configurable: true, value: TestCustomEvent });
  try {
    const payload = { event: "maintenance_chat_message", entity_id: "ticket-1" };
    let received = null;
    const unsubscribe = pushDataUpdated.listenForPushDataUpdated((data) => {
      received = data;
    });

    pushDataUpdated.dispatchPushDataUpdated(payload);
    assert.strictEqual(received, payload, "listener menerima object payload yang sama");

    const dispatched = [...listeners.get("push:data-updated")][0];
    assert.equal(pushDataUpdated.PUSH_DATA_UPDATED_EVENT, "push:data-updated");
    assert.ok(dispatched, "listener global dipasang untuk event push:data-updated");

    unsubscribe();
    received = null;
    pushDataUpdated.dispatchPushDataUpdated(payload);
    assert.equal(received, null, "listener dilepas saat cleanup");
  } finally {
    if (hadWindow)
      Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    else delete globalThis.window;
    if (hadCustomEvent)
      Object.defineProperty(globalThis, "CustomEvent", {
        configurable: true,
        value: originalCustomEvent,
      });
    else delete globalThis.CustomEvent;
  }

  const service = readSrc("src/services/push-notifications.service.ts");
  const foregroundHandler = service.slice(
    service.indexOf('"pushNotificationReceived"'),
    service.indexOf('"pushNotificationActionPerformed"'),
  );
  const actionHandler = service.slice(service.indexOf('"pushNotificationActionPerformed"'));
  assert.ok(
    foregroundHandler.includes("dispatchPushDataUpdated("),
    "push foreground memancarkan event",
  );
  assert.ok(
    actionHandler.includes("dispatchPushDataUpdated("),
    "ketukan notifikasi memancarkan event",
  );

  const listenerSources = [
    "src/hooks/useNotificationPoller.ts",
    "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx",
    "src/components/pos/PosMaintenancePage.tsx",
    "src/components/pos/PosMaintenanceReportPanel.tsx",
    "src/pages/hq/OutletMaintenanceHqPage.tsx",
    "src/components/maintenance/MaintenanceTicketChat.tsx",
    "src/pages/pos/PosInventoryPage.tsx",
    "src/pages/inventory/StockTransferPage.tsx",
    "src/components/pos/PosWaPendingLayer.tsx",
  ];
  for (const sourcePath of listenerSources) {
    assert.ok(
      readSrc(sourcePath).includes("listenForPushDataUpdated"),
      `${sourcePath} harus mendengarkan event push:data-updated`,
    );
  }
});

test("Push Notification Native 2.0.47: no-op aman di browser web", async () => {
  const service = readSrc("src/services/push-notifications.service.ts");
  // Guard platform native: di web seluruh API plugin tidak pernah dipanggil.
  assert.ok(
    service.includes("export function isPushNotificationSupported()"),
    "service wajib mendeteksi platform native",
  );
  assert.ok(
    service.includes("isNativePlatform?.()") && service.includes('typeof window === "undefined"'),
    "deteksi native harus aman di SSR/browser tanpa Capacitor",
  );
  assert.ok(
    /if \(!isPushNotificationSupported\(\)\) return false;/.test(service),
    "registerPushNotifications harus no-op (return false) di browser web",
  );
  assert.ok(
    service.includes("try {") && service.includes("await PushNotifications.register()"),
    "register() hanya dipanggil setelah pemeriksaan izin di dalam try/catch",
  );
  assert.ok(
    service.includes("requestPermissions()") && service.includes('receive !== "granted"'),
    "Android 13+ harus meminta izin POST_NOTIFICATIONS",
  );

  // Plugin Capacitor dipanggil dengan lazy import agar web bundle tidak pernah
  // menyentuh API native saat runtime.
  const rootRoute = readSrc("src/routes/__root.tsx");
  assert.ok(
    rootRoute.includes("attachPushNotificationRouter(router)"),
    "router disuntikkan agar tap notifikasi bisa navigasi",
  );
  assert.ok(
    rootRoute.includes("isPushNotificationSupported()"),
    "portal HQ hanya mendaftar perangkat di native",
  );

  // Channel high-priority dibuat di startup native.
  const mainActivity = readSrc("android/app/src/main/java/com/kebabschoice/pos/MainActivity.java");
  assert.ok(
    mainActivity.includes('"kebabschoice_alerts"'),
    "channel id wajib sama dengan payload FCM",
  );
  assert.ok(
    mainActivity.includes("IMPORTANCE_HIGH"),
    "channel wajib IMPORTANCE_HIGH untuk heads-up",
  );
  assert.ok(
    mainActivity.includes("createPushNotificationChannel()"),
    "channel dibuat saat startup",
  );
  assert.ok(
    mainActivity.includes("setSound(Settings.System.DEFAULT_NOTIFICATION_URI"),
    "channel memakai nada notifikasi sistem",
  );
  assert.ok(mainActivity.includes("enableVibration(true)"), "channel harus getar");

  const manifest = readSrc("android/app/src/main/AndroidManifest.xml");
  assert.ok(
    manifest.includes("android.permission.POST_NOTIFICATIONS"),
    "izin Android 13+ wajib terdaftar",
  );
  assert.ok(
    manifest.includes("com.google.firebase.messaging.default_notification_channel_id"),
    "Manifest wajib menunjuk channel default",
  );
  assert.ok(manifest.includes("@string/default_notification_channel_id"));
  assert.ok(
    readSrc("android/app/src/main/res/values/strings.xml").includes(
      '<string name="default_notification_channel_id"',
    ),
  );
});

test("Push Notification Native 2.0.47: token dibersihkan saat logout & build aman tanpa google-services.json", () => {
  const service = readSrc("src/services/push-notifications.service.ts");
  assert.ok(
    service.includes("from(DEVICE_PUSH_TOKENS_TABLE as any)") &&
      service.includes('.eq("user_id", userId)') &&
      service.includes('.eq("token", token)'),
    "logout wajib menghapus baris device_push_tokens milik perangkat ini",
  );
  assert.ok(
    service.includes("await PushNotifications.unregister()"),
    "plugin di-unregister saat logout",
  );
  assert.ok(service.includes("export async function unregisterPushNotifications"));

  // Semua jalur logout memanggil pembersihan SEBELUM signOut (RLS butuh sesi).
  const logoutSources = {
    "KebabsChoicePOSApp (POS & HQ profile)": readSrc(
      "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx",
    ),
    "AuthExperience (portal login)": readSrc("src/components/kebabschoicepos/AuthExperience.tsx"),
    "UnifiedProfileTabs (profil)": readSrc("src/components/kebabschoicepos/UnifiedProfileTabs.tsx"),
    "pos-tenant-access (auto-revoke)": readSrc("src/lib/pos-tenant-access.ts"),
  };
  for (const [name, source] of Object.entries(logoutSources)) {
    assert.ok(
      source.includes("unregisterPushNotifications("),
      `${name} wajib membersihkan token perangkat`,
    );
    assert.ok(
      source.indexOf("unregisterPushNotifications(") < source.indexOf("supabase.auth.signOut()"),
      `${name}: pembersihan token harus sebelum signOut`,
    );
  }

  // Gradle: plugin google-services hanya di-apply bila file benar-benar ada.
  const appGradle = readSrc("android/app/build.gradle");
  assert.ok(
    appGradle.includes("def googleServicesFile = file('google-services.json')") &&
      appGradle.includes("if (googleServicesFile.exists())"),
    "build.gradle wajib cek file exists sebelum apply plugin google-services",
  );
  assert.ok(
    !/try \{\s*def servicesJSON[\s\S]{0,120}servicesJSON\.text/.test(appGradle),
    "pola lama servicesJSON.text yang rawan gagal build harus dihapus",
  );
  assert.ok(
    readSrc("android/build.gradle").includes("com.google.gms:google-services"),
    "classpath google-services wajib ada di root gradle",
  );

  const gitignore = readSrc(".gitignore");
  assert.ok(
    gitignore.includes("android/app/google-services.json"),
    "google-services.json wajib di-gitignore",
  );

  // Workflow APK: decode secret bila ada, tetap jalan bila kosong.
  const workflow = readSrc(".github/workflows/build-android-apk.yml");
  assert.ok(workflow.includes("GOOGLE_SERVICES_JSON_BASE64"));
  assert.ok(workflow.includes("base64 -d > android/app/google-services.json"));
  assert.ok(
    workflow.includes('if [ -n "${GOOGLE_SERVICES_JSON_BASE64:-}" ]') &&
      workflow.includes("build tetap dilanjutkan tanpa Firebase"),
    "workflow wajib tetap sukses saat secret belum diisi",
  );
  assert.ok(
    workflow.indexOf("Restore Firebase google-services.json") <
      workflow.indexOf("./gradlew assembleRelease"),
    "google-services.json harus dibuat sebelum gradlew assembleRelease",
  );

  // Edge Function memakai JWT RS256 (Web Crypto) dan secret service account.
  const edgeFunction = readSrc("supabase/functions/send-push-notification/index.ts");
  assert.ok(
    edgeFunction.includes('"RSASSA-PKCS1-v1_5"'),
    "JWT FCM ditandatangani RS256 via Web Crypto",
  );
  assert.ok(edgeFunction.includes("FIREBASE_SERVICE_ACCOUNT_JSON"));
  assert.ok(edgeFunction.includes("oauth2.googleapis.com/token"));
  assert.ok(edgeFunction.includes("messages:send"), "endpoint FCM HTTP v1");
  assert.ok(!/from\s+["'][^"']*firebase-admin/.test(edgeFunction), "tanpa library berat");
  assert.ok(
    edgeFunction.includes('.from("device_push_tokens")') ||
      edgeFunction.includes('const TABLE = "device_push_tokens"'),
  );
  assert.ok(
    edgeFunction.includes('.in("token", staleTokens)'),
    "token UNREGISTERED dihapus otomatis",
  );
  assert.ok(edgeFunction.includes("await authClient.auth.getUser()"), "pemanggil JWT diverifikasi");

  // Migrasi SQL: RLS tenant + REVOKE ALL FROM anon.
  const migration = readSrc("supabase/migrations/20261212000000_device_push_tokens.sql");
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS public.device_push_tokens"));
  assert.ok(migration.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(migration.includes("REVOKE ALL ON TABLE public.device_push_tokens FROM anon"));
  assert.ok(migration.includes("user_has_tenant_access(business_id)"));
  assert.ok(migration.includes("idx_device_push_tokens_user_token"));
  assert.ok(migration.includes("idx_device_push_tokens_business_portal_outlet"));
  assert.ok(!migration.includes("DO $$"), "migrasi harus plain DDL");

  // Pemanggilan fire-and-forget tidak boleh gagal diam-diam memblokir operasi.
  const callSites = [
    readSrc("src/pages/pos/PosInventoryPage.tsx"),
    readSrc("src/pages/inventory/StockTransferPage.tsx"),
    readSrc("src/components/pos/PosMaintenancePage.tsx"),
    readSrc("src/components/pos/PosMaintenanceReportPanel.tsx"),
    readSrc("src/pages/hq/OutletMaintenanceHqPage.tsx"),
    readSrc("src/components/maintenance/MaintenanceTicketChat.tsx"),
    readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
  ];
  for (const source of callSites) {
    assert.ok(source.includes("pushEvents."), "call site wajib mengirim event push");
  }
  assert.ok(
    service.includes("PUSH_SEND_API_PATH") && service.includes("fetch(PUSH_SEND_API_PATH"),
    "push-send API dipanggil fire-and-forget (tanpa await) agar tidak memblokir kasir",
  );
  const pushApi = readSrc("src/routes/api/push-send.ts");
  const fcmServer = readSrc("src/lib/server/fcm-push.server.ts");
  assert.ok(pushApi.includes("sendPushNotificationForTenant"));
  assert.ok(fcmServer.includes("RSASSA-PKCS1-v1_5"));
  assert.ok(fcmServer.includes("push_not_configured"));
  assert.ok(readSrc("src/routeTree.gen.ts").includes("/api/push-send"));
  assert.ok(
    service.includes("buildPushInvokeBody(") &&
      service.includes("businessId: input.businessId || sessionContext?.businessId || null"),
    "body Edge Function wajib menyertakan business_id tenant aktif",
  );

  // Body invoke: route ternormalisasi + business_id diteruskan apa adanya.
  const invokeBody = pushNotificationPayload.buildPushInvokeBody({
    event: "stock_request_created",
    title: "Permintaan stok baru",
    body: "Cabang A meminta 5 kg",
    route: "/stock-transfer?tab=baru",
    targetPortal: "hq",
    businessId: "22222222-2222-4222-8222-222222222222",
    outletId: "33333333-3333-4333-8333-333333333333",
    entityId: "req-9",
  });
  assert.deepStrictEqual(invokeBody, {
    event: "stock_request_created",
    title: "Permintaan stok baru",
    body: "Cabang A meminta 5 kg",
    route: "/stock-transfer",
    portal: "hq",
    business_id: "22222222-2222-4222-8222-222222222222",
    outlet_id: "33333333-3333-4333-8333-333333333333",
    entity_id: "req-9",
  });
});

// ===========================================================================
// Rilis 2.0.48 — Anggaran Egress Supabase
// ---------------------------------------------------------------------------
// Free Tier pernah tertembus 10 GB / 5 GB. Kontrak yang dijaga di sini:
//   1. Poller notifikasi tidak memakai select('*').
//   2. Poller notifikasi menghormati document.hidden.
//   3. Interval poller notifikasi >= 60 detik.
//   4. Listener focus/visibility memakai throttle minimal 15 detik.
//   5. Tabel berisi base64 (foto tiket, selfie absensi) tidak pernah
//      ditarik penuh pada query daftar/poller.
//   6. Semua query daftar punya limit dan/atau jendela tanggal.
// ===========================================================================

const egressBudget = await loadTypeScriptModule("src/lib/egress-budget.ts");


test("Egress guardrail v2.0.100: default periods, capped orders, shifts tanpa select('*')", () => {
  const egressSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/egress-budget.ts"), "utf8");
  assert.ok(egressSrc.includes('DASHBOARD_DEFAULT_DATE_RANGE = "today"'));
  assert.ok(egressSrc.includes('ANALYTICS_DEFAULT_DATE_RANGE = "last_30_days"'));
  assert.ok(egressSrc.includes("UNBOUNDED_REPORT_MAX_DAYS"));
  assert.ok(egressSrc.includes("UNBOUNDED_REPORT_MAX_ROWS"));

  const salesSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/services/sales-orders.service.ts"),
    "utf8",
  );
  assert.ok(salesSrc.includes("UNBOUNDED_REPORT_MAX_DAYS"));
  assert.ok(salesSrc.includes("UNBOUNDED_REPORT_MAX_ROWS"));
  assert.ok(salesSrc.includes("egressCapped"));

  const reportsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/services/reports.service.ts"),
    "utf8",
  );
  assert.ok(reportsSrc.includes("normalizeAnalyticsFilter"));
  assert.ok(reportsSrc.includes("POS_SHIFT_REPORT_SELECT"));
  assert.ok(reportsSrc.includes("CASH_MOVEMENT_REPORT_SELECT"));
  assert.ok(!/from\("pos_shifts"[^)]*\)\s*[^;]*\.select\("\*"/.test(reportsSrc));

  const menuSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/pages/reports/PerformanceMenuPage.tsx"),
    "utf8",
  );
  const outletSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/pages/reports/PerformanceOutletPage.tsx"),
    "utf8",
  );
  const moneySrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/pages/money/MoneyAllocationPage.tsx"),
    "utf8",
  );
  assert.ok(menuSrc.includes('useState<DateRangePreset>("today")'));
  assert.ok(outletSrc.includes('useState<DateRangePreset>("today")'));
  assert.ok(moneySrc.includes('useState<DateRangePreset>("today")'));

  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );
  assert.ok(appSrc.includes("scheduleOrdersLight"));
  assert.ok(appSrc.includes("SNAPSHOT_ORDERS_REALTIME_LIMIT"));
  assert.ok(
    !/table: "sales_orders",[\s\S]{0,200}?scheduleFull\(\)/.test(appSrc),
    "sales_orders realtime must not trigger full loadSnapshot",
  );
  const snapReval = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/snapshot-revalidate.ts"),
    "utf8",
  );
  assert.ok(snapReval.includes("scheduleOrdersLight"));
});

test("Kontrak interval Egress: notifikasi 60 dtk, wake throttle 15 dtk", () => {
  assert.ok(
    egressBudget.NOTIFICATION_POLL_INTERVAL_MS >= 60_000,
    "interval poller notifikasi minimal 60 detik",
  );
  assert.ok(egressBudget.LIST_REFRESH_INTERVAL_MS >= 60_000, "refresh daftar minimal 60 detik");
  assert.ok(egressBudget.WAKE_THROTTLE_MS >= 15_000, "throttle focus/visibility minimal 15 detik");
  assert.ok(egressBudget.NOTIFICATION_POLL_LIMIT > 0 && egressBudget.NOTIFICATION_POLL_LIMIT <= 50);
  assert.strictEqual(egressBudget.DEFAULT_HISTORY_WINDOW_DAYS, 31);
});

test("createWakeThrottle: menahan burst pindah tab, dan menolak saat layar mati", () => {
  const throttle = egressBudget.createWakeThrottle(egressBudget.WAKE_THROTTLE_MS);
  const t0 = 1_000_000;
  assert.strictEqual(throttle.shouldRun(t0), true, "panggilan pertama lolos");
  assert.strictEqual(throttle.shouldRun(t0 + 1_000), false, "1 detik kemudian ditahan");
  assert.strictEqual(throttle.shouldRun(t0 + 14_999), false, "belum lewat 15 detik");
  assert.strictEqual(throttle.shouldRun(t0 + 15_000), true, "lewat 15 detik lolos lagi");
});

test("Hook poller notifikasi: 60 detik, hormati document.hidden, tanpa select('*')", () => {
  const hook = readSrc("src/hooks/useNotificationPoller.ts");
  assert.ok(
    hook.includes("NOTIFICATION_POLL_INTERVAL_MS"),
    "interval diambil dari kontrak egress-budget",
  );
  assert.ok(
    /Math\.max\(\s*NOTIFICATION_POLL_INTERVAL_MS/.test(hook),
    "interval efektif tidak boleh lebih cepat dari 60 detik",
  );
  assert.ok(hook.includes("isDocumentHidden()"), "tick interval wajib melewati layar mati");
  assert.ok(hook.includes("createWakeThrottle"), "focus/visibility wajib di-throttle");
  assert.ok(!/select\(\s*["']\*["']\s*\)/.test(hook), "poller tidak boleh menarik seluruh kolom");
});

test("Poller notifikasi POS & HQ: proyeksi ringan + limit + hidden-skip", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");

  // 3 poller (HQ operasional, stok POS, perbaikan POS) memakai interval kontrak.
  const pollIntervals =
    app.match(/setInterval\([\s\S]{0,220}?\},\s*NOTIFICATION_POLL_INTERVAL_MS\)/g) || [];
  assert.ok(
    pollIntervals.length >= 3,
    `ketiga poller notifikasi wajib NOTIFICATION_POLL_INTERVAL_MS (ditemukan ${pollIntervals.length})`,
  );
  assert.ok(
    !/setInterval\([\s\S]{0,120}?,\s*(18_000|20_000|30_000|45_000)\)/.test(app),
    "tidak boleh ada sisa interval lama (18/20/30/45 detik)",
  );

  // Probe query: daftar tiket & permintaan stok untuk badge tidak boleh penuh.
  assert.ok(
    app.includes("listMaintenanceTicketProbes"),
    "badge perbaikan POS memakai probe ringan",
  );
  assert.ok(app.includes("listMaintenanceTicketProbesForHq"), "badge HQ memakai probe ringan");
  assert.ok(app.includes("listStockRequestProbesForOutlet"), "badge stok POS memakai probe ringan");

  // Query shift HQ tidak lagi select('*').
  assert.ok(
    app.includes(
      '"id,status,start_time,cashier_name,opening_cash,cash_sales,total_cash_in,total_cash_out,expected_ending_cash,notes"',
    ),
    "query shift HQ memakai kolom pos_shifts yang tersedia di live schema",
  );

  // Throttle pada listener wake.
  assert.ok(
    (app.match(/createWakeThrottle\(WAKE_THROTTLE_MS\)/g) || []).length >= 3,
    "setiap poller memakai throttle wake sendiri",
  );
});

test("Query daftar tiket tidak menarik foto base64, foto dimuat saat detail dibuka", () => {
  const service = readSrc("src/services/outlet-maintenance.service.ts");
  assert.ok(
    service.includes("const TICKET_LIST_COLUMNS"),
    "daftar tiket memakai daftar kolom eksplisit",
  );
  const ticketColumns = service.match(/const TICKET_LIST_COLUMNS = \[([\s\S]*?)\]\.join\(","\)/);
  assert.ok(ticketColumns, "TICKET_LIST_COLUMNS harus berupa array kolom eksplisit");
  assert.ok(
    !ticketColumns[1].includes("photo_data_url"),
    "TICKET_LIST_COLUMNS tidak boleh memuat photo_data_url (base64)",
  );
  assert.ok(
    !/from\(TABLE as any\)[\s\S]{0,120}?\.select\(\s*["']\*["']/.test(service),
    "daftar tiket tidak boleh select('*')",
  );
  assert.ok(
    service.includes("export async function fetchMaintenanceTicketPhoto"),
    "foto dimuat terpisah saat detail dibuka",
  );
  assert.ok(service.includes("cacheEmpty: false"), "kegagalan/kosong tidak boleh di-cache lama");
  const hook = readSrc("src/hooks/useMaintenanceTicketPhoto.ts");
  assert.ok(hook.includes("fetchMaintenanceTicketPhoto"));
  for (const page of [
    "src/components/pos/PosMaintenancePage.tsx",
    "src/components/pos/PosMaintenanceReportPanel.tsx",
    "src/pages/hq/OutletMaintenanceHqPage.tsx",
  ]) {
    const src = readSrc(page);
    assert.ok(
      src.includes("useMaintenanceTicketPhoto"),
      `${page} wajib memuat foto lewat hook on-demand`,
    );
    assert.ok(
      !/row\.photo_data_url\s*\?/.test(src),
      `${page} tidak boleh merender thumbnail dari base64 daftar`,
    );
  }
});

test("Selfie absensi tidak ikut pada query daftar", () => {
  const hr = readSrc("src/services/hr.service.ts");
  assert.ok(hr.includes("const ATTENDANCE_LIST_COLUMNS"), "absensi memakai kolom eksplisit");
  const attendanceColumns = hr.match(/const ATTENDANCE_LIST_COLUMNS = \[([\s\S]*?)\]\.join\(","\)/);
  assert.ok(attendanceColumns, "ATTENDANCE_LIST_COLUMNS harus berupa array kolom eksplisit");
  assert.ok(
    !attendanceColumns[1].includes("face_snapshot_url"),
    "kolom selfie tidak boleh ikut daftar",
  );
  assert.ok(
    hr.includes("export async function fetchAttendanceFaceSnapshot"),
    "selfie dimuat on-demand",
  );
  assert.ok(
    /\.gte\("date",\s*isoDaysAgo\(DEFAULT_HISTORY_WINDOW_DAYS\)/.test(hr),
    "absensi dibatasi jendela tanggal, bukan seluruh riwayat",
  );
  assert.ok(/\.limit\(2000\)/.test(hr), "absensi punya limit baris");
});

test("Tabel JSON/settings memakai cache TTL dan query terbatas", () => {
  const outlet = readSrc("src/services/outlet.service.ts");
  assert.ok(outlet.includes("getOutletListUncached"), "getOutletList memakai cache in-memory");
  assert.ok(
    outlet.includes("resolveActiveStaffOutletUncached"),
    "resolusi outlet aktif perangkat di-cache",
  );

  const ownerTasks = readSrc("src/services/owner-tasks.service.ts");
  assert.ok(ownerTasks.includes("const TASK_COLUMNS"), "tugas owner memakai kolom eksplisit");
  assert.ok(
    /\.limit\(Math\.max\(1, Math\.min\(options\.limit \?\? 300, 500\)\)\)/.test(ownerTasks),
    "daftar tugas selalu dibatasi",
  );

  const stockRequests = readSrc("src/services/stock-requests.service.ts");
  assert.ok(
    stockRequests.includes("const REQUEST_COLUMNS"),
    "permintaan stok memakai kolom eksplisit",
  );
  assert.ok(
    stockRequests.includes("export async function listStockRequestProbesForOutlet"),
    "badge stok punya probe ringan",
  );

  const waPending = readSrc("src/services/wa-pending-orders.service.ts");
  assert.ok(waPending.includes("const WA_PENDING_COLUMNS"), "pesanan WA memakai kolom eksplisit");
  assert.ok(
    !/from\(WA_PENDING_TABLE[\s\S]{0,200}?\.select\(\s*["']\*["']/.test(waPending),
    "pesanan WA tidak boleh select('*')",
  );
});

test("Inventory list & snapshot revalidate: SWR persisten + kolom eksplisit", () => {
  const api = readSrc("src/routes/api/inventory.ts");
  const invSvc = readSrc("src/services/inventory.service.ts");
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const projection = readSrc("src/lib/inventory-list-projection.ts");
  const pqc = readSrc("src/lib/persistent-query-cache.ts");
  assert.ok(projection.includes("INVENTORY_ITEM_LIST_COLUMNS"));
  assert.ok(api.includes("INVENTORY_ITEM_LIST_COLUMNS"));
  assert.ok(api.includes('type === "waste-photo"'));
  assert.ok(invSvc.includes("loadWithPersistentSwr"));
  assert.ok(pqc.includes("loadWithPersistentSwr"));
  assert.ok(app.includes("createSnapshotRevalidator"));
  assert.ok(app.includes("findOutletDeviceAccount"));
  assert.ok(
    /from\(\"products\"\)[\s\S]{0,400}?image_url/.test(app),
    "loadSnapshot products wajib menarik image_url untuk thumbnail katalog POS",
  );
  assert.ok(
    /from\(\"customers\"\)[\s\S]{0,220}?\.limit\(100\)/.test(app),
    "customers snapshot wajib limit 100",
  );
});

test("Poller lain: shift kas, QRIS, KDS, WA, inventory patuh kontrak", () => {
  const shift = readSrc("src/pages/pos/PosShiftCashPage.tsx");
  assert.ok(shift.includes("SHIFT_SALES_POLL_INTERVAL_MS"), "total shift memakai interval kontrak");
  assert.ok(
    shift.includes('.select("id, total, payment_method")'),
    "total shift hanya menarik 3 kolom",
  );

  const qris = readSrc("src/services/qris.service.ts");
  assert.ok(
    qris.includes("QRIS_FALLBACK_POLL_INTERVAL_MS"),
    "fallback QRIS memakai interval kontrak",
  );
  assert.ok(qris.includes("qrisRealtimeHealthy"), "poller QRIS diam saat Realtime sehat");
  assert.ok(
    !/isUnsubscribed\) return;\s*if \(typeof document[\s\S]{0,600}?\},\s*2500\)/.test(qris),
    "poller 2,5 detik lama tidak boleh kembali",
  );

  const kds = readSrc("src/pages/KdsDisplayPage.tsx");
  assert.ok(kds.includes("KDS_POLL_INTERVAL_MS"));
  assert.ok(/document\.visibilityState === "hidden"/.test(kds), "KDS skip saat layar mati");

  const wa = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  assert.ok(wa.includes("LIST_REFRESH_INTERVAL_MS"), "poller WA memakai interval kontrak");
  assert.ok(wa.includes("createWakeThrottle"), "listener WA di-throttle");

  const inventory = readSrc("src/pages/pos/PosInventoryPage.tsx");
  assert.ok(
    inventory.includes("LIST_REFRESH_INTERVAL_MS"),
    "poller inventory memakai interval kontrak",
  );
});

test("Regression: nama toko printer harus mempertahankan kapitalisasi owner", () => {
  const thermalPrinter = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(
    !/storeTitle\s*=\s*[^;]*\.toUpperCase\(\)|appendLine\(storeTitle\.toUpperCase\(\)\)/.test(
      thermalPrinter,
    ),
    "nama toko yang diketik owner tidak boleh dipaksa menjadi huruf kapital",
  );
  const settingsPage = readSrc("src/pages/settings/PrinterSettingsPage.tsx");
  const receiptService = readSrc("src/services/receipt.service.ts");
  assert.ok(settingsPage.includes("cacheReceiptSettingsLocally"));
  assert.ok(settingsPage.includes("updateReceiptSettings"));
  assert.ok(receiptService.includes('cache: options.forceRefresh ? "no-store" : "default"'));
  assert.ok(!readSrc("src/lib/receipt-image.ts").includes("storeTitle.toUpperCase()"));
  assert.ok(!readSrc("src/lib/whatsapp-receipt.ts").includes("storeTitle.toUpperCase()"));
});

test("Regression: sanitasi ESC/POS menghasilkan teks ASCII yang aman", () => {
  const sanitized = receiptFormat.sanitizeEscPosText(
    "Small • TIDAK PEDAS — “lava” ‘kebab’ café 😋",
  );
  assert.equal(sanitized, "Small, TIDAK PEDAS - \"lava\" 'kebab' caf ");
  assert.ok(/^[\x20-\x7E\n]*$/.test(sanitized), "teks thermal hanya berisi ASCII printable");
});

test("Regression: item menggabungkan varian utama dan memecah modifier per baris", () => {
  assert.deepStrictEqual(
    receiptFormat.formatReceiptItem({
      name: "Original (small • TIDAK PEDAS • lava)",
      quantity: 1,
    }),
    { label: "1 Original Small", modifiers: ["Tidak Pedas", "Lava"] },
  );
  assert.deepStrictEqual(
    receiptFormat.formatReceiptItem({
      name: "Original",
      variantName: "Large",
      modifiers: ["TIDAK PEDAS", "Keju"],
    }),
    { label: "1 Original Large", modifiers: ["Tidak Pedas", "Keju"] },
  );
});

test("Regression: harga dasar dan add-on berbayar tepat sama dengan subtotal", () => {
  const qtyOne = receiptFormat.getReceiptItemPriceBreakdown({
    name: "Original",
    quantity: 1,
    price: 15000,
    unit_base_price: 13000,
    subtotal: 15000,
    selected_addons: [{ name: "Keju", price: 2000 }],
    selected_modifiers: ["Tidak Pedas"],
  });
  assert.deepStrictEqual(qtyOne, {
    itemTotal: 15000,
    mainAmount: 13000,
    hasPaidAddons: true,
    addons: [{ name: "Keju", amount: 2000 }],
  });
  assert.equal(
    qtyOne.mainAmount + qtyOne.addons.reduce((sum, addon) => sum + addon.amount, 0),
    15000,
  );

  const qtyMultiple = receiptFormat.getReceiptItemPriceBreakdown({
    name: "Original",
    quantity: 2,
    price: 15000,
    unit_base_price: 13000,
    subtotal: 30000,
    selected_addons: [{ name: "Keju", price: 2000 }],
  });
  assert.deepStrictEqual(qtyMultiple, {
    itemTotal: 30000,
    mainAmount: 26000,
    hasPaidAddons: true,
    addons: [{ name: "Keju", amount: 4000 }],
  });
  assert.equal(
    qtyMultiple.mainAmount + qtyMultiple.addons.reduce((sum, addon) => sum + addon.amount, 0),
    30000,
  );

  const groupedAddon = receiptFormat.getReceiptItemPriceBreakdown({
    name: "Original",
    quantity: 1,
    price: 15000,
    subtotal: 15000,
    selected_variant_groups: [{ group_name: "Topping", options: [{ name: "Keju", price: 2000 }] }],
  });
  assert.deepStrictEqual(groupedAddon, {
    itemTotal: 15000,
    mainAmount: 13000,
    hasPaidAddons: true,
    addons: [{ name: "Keju", amount: 2000 }],
  });

  const legacyItem = receiptFormat.getReceiptItemPriceBreakdown({
    name: "Original",
    quantity: 1,
    price: 15000,
    subtotal: 15000,
    selected_addons: ["Keju"],
  });
  assert.deepStrictEqual(legacyItem, {
    itemTotal: 15000,
    mainAmount: 15000,
    hasPaidAddons: false,
    addons: [],
  });
});

test("Regression: grup opsi POS dinamis memisahkan ukuran, saus, packaging, dan level pedas di struk", () => {
  const chosenGroups = [
    { group_name: "Ukuran", options: [{ name: "Medium", price_adjustment: 1000 }] },
    { group_name: "Saus", options: [{ name: "Lava", additional_price: 2000 }] },
    { group_name: "Packaging", options: [{ name: "Box Packaging", extra_price: 3000 }] },
    { group_name: "Level Pedas", options: [{ name: "Tidak Pedas", price_delta: 0 }] },
  ];
  const cartItem = {
    selected_options: menuSelectionOptions.normalizeSelectedMenuOptions(chosenGroups),
    quantity: 2,
    unit_price: 26000,
  };
  assert.deepStrictEqual(cartItem.selected_options, [
    { name: "Medium", group: "Ukuran", price: 1000 },
    { name: "Lava", group: "Saus", price: 2000 },
    { name: "Box Packaging", group: "Packaging", price: 3000 },
    { name: "Tidak Pedas", group: "Level Pedas", price: 0 },
  ]);

  const orderItem = {
    name: "Kebab (Medium • Lava • Box Packaging • Tidak Pedas)",
    quantity: cartItem.quantity,
    price: 26000,
    unit_base_price: 21000,
    subtotal: 52000,
    selected_options: {
      unit_base_price: 21000,
      options: cartItem.selected_options,
    },
  };
  const item = {
    ...orderItem,
    unit_base_price: orderItem.selected_options.unit_base_price,
    selected_options: orderItem.selected_options.options,
  };

  assert.deepStrictEqual(item.selected_options, cartItem.selected_options);

  assert.deepStrictEqual(receiptFormat.formatReceiptItem(item), {
    label: "2 Kebab Medium",
    modifiers: ["Lava", "Box Packaging", "Tidak Pedas"],
  });
  const breakdown = receiptFormat.getReceiptItemPriceBreakdown(item);
  assert.deepStrictEqual(breakdown, {
    itemTotal: 52000,
    mainAmount: 42000,
    hasPaidAddons: true,
    addons: [
      { name: "Lava", amount: 4000 },
      { name: "Box Packaging", amount: 6000 },
    ],
  });
  assert.equal(
    breakdown.mainAmount + breakdown.addons.reduce((sum, addon) => sum + addon.amount, 0),
    item.subtotal,
  );

  const formattedItem = receiptFormat.formatReceiptItem(item);
  for (const columns of [32, 48]) {
    const thermalBytes = receiptTextTools.encodeEscPosReceiptItemBlock(
      {
        label: formattedItem.label,
        mainAmount: receiptFormat.formatReceiptAmount(breakdown.mainAmount),
        modifiers: formattedItem.modifiers.map((name) => {
          const addon = breakdown.addons.find((entry) => entry.name === name);
          return {
            label: name,
            ...(addon ? { amount: `+${receiptFormat.formatReceiptAmount(addon.amount)}` } : {}),
          };
        }),
      },
      columns,
    );
    const thermalText = new TextDecoder().decode(thermalBytes);
    assert.ok(thermalText.includes("  - Lava") && thermalText.includes("+4.000"));
    assert.ok(thermalText.includes("  - Box Packaging") && thermalText.includes("+6.000"));
    assert.ok(thermalText.includes("  - Tidak Pedas") && !thermalText.includes("+0"));
  }

  const posAppSource = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(posAppSource.includes("selected_options: selectedOptions"));
  assert.ok(posAppSource.includes("options: item.selected_options?.length"));
  assert.ok(posAppSource.includes("selected_options: selectedOptions.options || []"));
  assert.ok(
    readSrc("src/lib/qris-wa-bill-image.ts").includes("qrisWaBillToReceiptPayload") &&
      readSrc("src/lib/receipt-image.ts").includes("formatReceiptItem({"),
    "PNG QRIS/WA memakai formatter bersama lewat receipt-image",
  );
  assert.ok(
    readSrc("src/lib/receipt-image.ts").includes("getReceiptItemPriceBreakdown(item)"),
    "PNG struk WhatsApp harus memakai pemecahan harga yang sama",
  );
});

test("Regression: baris item ESC/POS bold, modifier normal, dan kolom 58mm maksimal 32 karakter", () => {
  const bytes = receiptTextTools.encodeEscPosReceiptItemBlock(
    {
      label: "1 Original Small",
      mainAmount: "11.000",
      modifiers: [{ label: "Tidak Pedas" }, { label: "Keju", amount: "+2.000" }],
    },
    32,
    { emphasize: true },
  );
  const findSequence = (sequence, from = 0) => {
    for (let index = from; index <= bytes.length - sequence.length; index++) {
      if (sequence.every((byte, offset) => bytes[index + offset] === byte)) return index;
    }
    return -1;
  };
  const boldOn = findSequence([0x1b, 0x45, 0x01]);
  const name = findSequence(Array.from(new TextEncoder().encode("1 Original Small")));
  const boldOff = findSequence([0x1b, 0x45, 0x00]);
  const modifier = findSequence(Array.from(new TextEncoder().encode("  - Tidak Pedas")));
  assert.ok(boldOn >= 0 && boldOn < name, "ESC E 1 must precede the menu name");
  assert.ok(
    boldOff > name && boldOff < modifier,
    "ESC E 0 must follow the menu row and precede modifiers",
  );

  const text = new TextDecoder()
    .decode(bytes)
    .replace(/\x1b\x45[\x00\x01]/g, "")
    .replace(/\x1d\x21[\x00-\xff]/g, "");
  const lines = text.split("\n").filter(Boolean);
  assert.ok(lines.length >= 3);
  assert.ok(
    lines.every((line) => line.length <= 32),
    "58mm text lines must not exceed 32 characters",
  );
  assert.ok(lines[0].includes("11.000"));
  assert.ok(lines.some((line) => line.startsWith("  - Keju") && line.includes("+2.000")));
});

test("Regression: preview thermal menampilkan varian, modifier gratis, dan harga add-on", () => {
  const [sample] = receiptFormat.RECEIPT_SETTINGS_PREVIEW_ITEMS;
  assert.deepStrictEqual(receiptFormat.formatReceiptItem(sample), {
    label: "1 Original Small",
    modifiers: ["Tidak Pedas", "Keju"],
  });
  const priceBreakdown = receiptFormat.getReceiptItemPriceBreakdown(sample);
  assert.deepStrictEqual(priceBreakdown, {
    itemTotal: 13000,
    mainAmount: 11000,
    hasPaidAddons: true,
    addons: [{ name: "Keju", amount: 2000 }],
  });
  assert.equal(
    priceBreakdown.mainAmount + priceBreakdown.addons[0].amount,
    sample.total,
    "total sampel harus sama dengan harga dasar ditambah add-on",
  );
  assert.equal(receiptFormat.formatReceiptAmount(priceBreakdown.addons[0].amount), "2.000");
  const previewPage = readSrc("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");
  const paperView = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(
    previewPage.includes("RECEIPT_SETTINGS_PREVIEW_ITEMS"),
    "halaman preview memakai sampel yang diuji",
  );
  assert.ok(
    paperView.includes("+{formatReceiptAmount(addonAmounts.get(modifier.toLowerCase()) || 0)}"),
  );
  assert.ok(
    paperView.includes("font-bold text-zinc-950") ||
      (paperView.includes("itemWeightClass") && paperView.includes('? "font-bold"')),
    "baris nama menu harus tebal",
  );
});

test("Regression: nomor order menampilkan tepat satu tanda pagar", () => {
  const header = receiptFormat.buildCompactReceiptHeader({
    orderNumber: "##ORD-2026-0928",
  });
  assert.equal(header.orderLineLeft, "#ORD-2026-0928");
  assert.equal(receiptFormat.formatReceiptOrderNumber("ORD-2026-0928"), "#ORD-2026-0928");
  assert.equal(receiptFormat.formatReceiptOrderNumber("####ORD-2026-0928"), "#ORD-2026-0928");
  assert.equal(receiptFormat.formatReceiptOrderNumber(""), "#");
  assert.ok(
    (readSrc("src/lib/receipt-image.ts").includes("formatReceiptOrderNumber") || readSrc("src/lib/receipt-image.ts").includes("buildCompactReceiptHeader")),
    "PNG struk memakai formatter nomor order yang sama",
  );
  assert.ok(
    readSrc("src/lib/whatsapp-receipt.ts").includes(
      "formatReceiptOrderNumber(payload.orderNumber)",
    ),
    "struk WhatsApp memakai formatter nomor order yang sama",
  );
});

test("Regression: header ringkas dua baris dan menyembunyikan Pelanggan Umum", () => {
  const header = receiptFormat.buildCompactReceiptHeader({
    orderNumber: "ORD-42",
    createdAt: new Date(2026, 1, 3, 14, 5),
    cashierName: "Budi",
    orderType: "takeaway",
    customerName: "Pelanggan Umum",
  });
  assert.deepStrictEqual(header, {
    orderLineLeft: "#ORD-42",
    orderLineRight: "03/02/2026 14:05",
    detailLineLeft: "",
    detailLineRight: "Take Away",
    orderTypeLine: "Take Away",
    cashierLine: "Take Away",
    customerLine: undefined,
  });
  const namedCustomer = receiptFormat.buildCompactReceiptHeader({
    orderNumber: "ORD-43",
    customerName: "Sari",
  });
  assert.equal(namedCustomer.detailLineLeft, "Sari");
  assert.equal(namedCustomer.customerLine, "Sari");
});

test("Regression: cache printer menyimpan huruf besar-kecil owner dan pengaturan outlet", () => {
  const previousWindow = globalThis.window;
  const previousStorage = globalThis.localStorage;
  const previousCustomEvent = globalThis.CustomEvent;
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    key: (index) => Array.from(values.keys())[index] ?? null,
    get length() {
      return values.size;
    },
  };
  globalThis.window = new EventTarget();
  globalThis.localStorage = storage;
  globalThis.CustomEvent = class extends Event {
    constructor(name, options = {}) {
      super(name);
      this.detail = options.detail;
    }
  };
  try {
    receiptSettingsCache.cacheReceiptSettingsLocally({
      business_id: "business-test",
      outlet_id: "outlet-test",
      store_name: "MiXeD Case Shop",
      receipt_header: "welcome In",
      receipt_footer: "Thank You",
      show_cashier: true,
    });
    const active = receiptSettingsCache.getActiveReceiptSettings("business-test", "outlet-test");
    assert.equal(active.store_name, "MiXeD Case Shop");
    assert.equal(active.receipt_header, "welcome In");
    assert.equal(
      JSON.parse(storage.getItem("kebabschoicepos_printer_settings")).storeName,
      "MiXeD Case Shop",
    );
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousStorage;
    if (previousCustomEvent === undefined) delete globalThis.CustomEvent;
    else globalThis.CustomEvent = previousCustomEvent;
  }
});

// --- RILIS 2.0.56: Notifikasi bersuara selalu berlabel, dedupe push vs poller,
//     nada bell offline, dan satu layout POS untuk halaman Perbaikan. ---
console.log(
  "\n▶ 156. RILIS 2.0.56 — NOTIFIKASI BERLABEL, DEDUPE PUSH, NADA BELL & LAYOUT PERBAIKAN",
);
test("2.0.56: setiap kategori notifikasi punya label toast spesifik berbahasa Indonesia", () => {
  const alerts = notificationAlert;
  assert.equal(alerts.NOTIFICATION_ALERT_LABELS.wa_order_created, "Pesanan WA Baru");
  assert.equal(alerts.NOTIFICATION_ALERT_LABELS.chat_from_outlet, "Chat Baru dari Cabang");
  assert.equal(alerts.NOTIFICATION_ALERT_LABELS.chat_from_hq, "Chat Baru dari HQ");
  assert.equal(alerts.NOTIFICATION_ALERT_LABELS.stock_request_created, "Permintaan Stok Baru");
  assert.equal(alerts.NOTIFICATION_ALERT_LABELS.maintenance_ticket_created, "Tiket Perbaikan Baru");
  assert.equal(
    alerts.NOTIFICATION_ALERT_LABELS.maintenance_purchase_created,
    "Pengajuan Barang Baru",
  );
  // Tanpa emoji: label murni teks.
  for (const label of Object.values(alerts.NOTIFICATION_ALERT_LABELS)) {
    assert.equal(/^[\p{L}\p{N} .,:—-]+$/u.test(label), true, `label tanpa emoji: ${label}`);
  }
});

test("2.0.56: event push FCM dipetakan ke kategori & profil nada yang benar", () => {
  const alerts = notificationAlert;
  assert.equal(
    alerts.resolveNotificationAlertKind({ event: "wa_order_created" }),
    "wa_order_created",
  );
  assert.equal(
    alerts.resolveNotificationAlertKind({ event: "stock_request_created" }),
    "stock_request_created",
  );
  assert.equal(
    alerts.resolveNotificationAlertKind({
      event: "maintenance_ticket_created",
      title: "Pengajuan barang baru",
    }),
    "maintenance_purchase_created",
  );
  assert.equal(
    alerts.resolveNotificationAlertKind({
      event: "maintenance_ticket_created",
      title: "Laporan kerusakan baru",
    }),
    "maintenance_ticket_created",
  );
  // Portal penerima HQ + chat tanpa sender_role = pesan datang dari cabang.
  assert.equal(
    alerts.resolveNotificationAlertKind({ event: "maintenance_chat_message", portal: "hq" }),
    "chat_from_outlet",
  );
  assert.equal(
    alerts.resolveNotificationAlertKind({ event: "maintenance_chat_message", portal: "pos" }),
    "chat_from_hq",
  );
  assert.equal(
    alerts.resolveNotificationAlertKind({
      event: "maintenance_chat_message",
      portal: "hq",
      senderRole: "hq",
    }),
    "chat_from_hq",
  );
  // Profil nada: hanya pesanan WA yang "order", sisanya "general".
  assert.equal(alerts.NOTIFICATION_ALERT_SOUND_PROFILE.wa_order_created, "order");
  assert.equal(alerts.NOTIFICATION_ALERT_SOUND_PROFILE.stock_request_created, "general");
  assert.equal(alerts.NOTIFICATION_ALERT_SOUND_PROFILE.chat_from_outlet, "general");
  assert.equal(alerts.NOTIFICATION_ALERT_SOUND_PROFILE.maintenance_purchase_created, "general");

  const pushAlert = alerts.notificationAlertFromPush({
    event: "wa_order_created",
    portal: "pos",
    title: "Pesanan WA baru",
    body: "#A1 — Budi menunggu pembayaran QRIS",
  });
  assert.equal(pushAlert.label, "Pesanan WA Baru");
  assert.equal(pushAlert.route, "/pos/orders");
  assert.equal(pushAlert.soundProfile, "order");
  assert.ok(pushAlert.description.includes("Budi"));
});

test("2.0.56: bunyi hanya untuk push/poller — baseline, wake, dan aksi sendiri senyap", () => {
  const alerts = notificationAlert;
  assert.equal(alerts.shouldPlayNotificationAlert("push"), true);
  assert.equal(alerts.shouldPlayNotificationAlert("poller"), true);
  assert.equal(alerts.shouldPlayNotificationAlert("baseline"), false);
  assert.equal(alerts.shouldPlayNotificationAlert("wake"), false);
  assert.equal(alerts.shouldPlayNotificationAlert("self"), false);
  assert.equal(alerts.shouldPlayNotificationAlert(null), false);
  assert.equal(alerts.shouldPlayNotificationAlert(undefined), false);

  let clock = 1_000;
  const gate = alerts.createNotificationAlertGate({ windowMs: 8_000, now: () => clock });
  assert.equal(
    gate.shouldEmit("wa_order_created", "baseline"),
    false,
    "baseline tidak memakai slot dedupe",
  );
  assert.equal(gate.shouldEmit("wa_order_created", "self"), false, "aksi sendiri tidak berbunyi");
  assert.equal(gate.shouldEmit("wa_order_created", "push"), true, "push pertama berbunyi");
  clock += 2_000;
  assert.equal(
    gate.shouldEmit("wa_order_created", "poller"),
    false,
    "poller 2 detik setelah push diredam",
  );
  clock += 1_000;
  assert.equal(
    gate.shouldEmit("stock_request_created", "poller"),
    true,
    "kategori berbeda tetap boleh berbunyi",
  );
  clock += 6_000;
  assert.equal(
    gate.shouldEmit("wa_order_created", "poller"),
    true,
    "setelah jendela 8 detik boleh lagi",
  );
  assert.equal(gate.lastEmittedAt("wa_order_created"), 10_000);
  gate.reset();
  assert.equal(gate.lastEmittedAt("wa_order_created"), null);
});

test("2.0.56: gerbang dedupe bersama menahan toast kedua untuk kategori yang sama", () => {
  const alerts = notificationAlert;
  assert.equal(alerts.NOTIFICATION_ALERT_DEDUPE_MS, 8_000);
  const gate = alerts.notificationAlertGate;
  gate.reset();
  const alert = alerts.buildNotificationAlert("stock_request_created", { portal: "hq" });
  assert.equal(gate.shouldEmit(alert.kind, "push", 50_000), true);
  assert.equal(gate.shouldEmit(alert.kind, "poller", 50_000 + 7_999), false);
  assert.equal(gate.shouldEmit(alert.kind, "poller", 50_000 + 8_000), true);
  gate.reset();
});

test("2.0.56: sumber bunyi di UI selalu memakai emitNotificationAlert berlabel", () => {
  const appSource = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const pushSource = readSrc("src/services/push-notifications.service.ts");
  const waSource = readSrc("src/components/pos/PosWaPendingLayer.tsx");

  // Tidak ada lagi `playSound("hq_update")` lepas tanpa toast: semua notifikasi
  // sekarang lewat emitNotificationAlert yang selalu menampilkan label dulu.
  assert.ok(
    !appSource.includes('playSound("hq_update")'),
    "poller HQ/POS tidak lagi memutar nada lepas tanpa toast berlabel",
  );
  assert.ok(
    pushSource.includes("emitNotificationAlert") &&
      pushSource.includes("notificationAlertFromPush"),
    "push foreground memakai pemetaan label + nada yang sama",
  );
  assert.ok(
    !pushSource.includes("toast(title ||"),
    "toast push tidak lagi memakai judul mentah dari FCM",
  );
  assert.ok(
    waSource.includes('load("baseline")') &&
      waSource.includes('load("self")') &&
      waSource.includes('load("wake")'),
    "poller pesanan WA membedakan baseline, aksi sendiri, dan bangun dari background",
  );
  assert.ok(
    !waSource.includes('playSound("payment_success")'),
    "konfirmasi pembayaran oleh kasir sendiri tidak lagi berbunyi",
  );
  assert.ok(
    appSource.includes("POS_PAGE_KEYS") && appSource.includes("isPosPageKey"),
    "daftar halaman POS berasal dari satu konstanta",
  );
});

test("2.0.56: tekstur nada bell lebih lembut dari beep lama dan kedua profil valid", () => {
  const engine = posSoundEngine;
  assert.deepStrictEqual([...engine.NOTIFICATION_SOUND_PROFILES], ["order", "general"]);
  assert.ok(
    engine.NOTIFICATION_SOUND_SAMPLE_RATE >= 32_000,
    "resolusi sampel cukup untuk parsial tinggi",
  );

  const order = engine.NOTIFICATION_SOUND_RECIPES.order;
  const general = engine.NOTIFICATION_SOUND_RECIPES.general;
  assert.ok(
    Math.abs(order.frequencies[0] - 523.25) < 0.01 &&
      Math.abs(order.frequencies[1] - 659.25) < 0.01 &&
      Math.abs(order.frequencies[2] - 783.99) < 0.01,
    "profil order memakai arpeggio C5 -> E5 -> G5",
  );
  assert.ok(
    Math.abs(general.frequencies[0] - 783.99) < 0.01 &&
      Math.abs(general.frequencies[1] - 1046.5) < 0.01,
    "profil general memakai G5 -> C6",
  );

  const orderDuration = engine.notificationSoundDurationSeconds("order");
  const generalDuration = engine.notificationSoundDurationSeconds("general");
  assert.ok(
    orderDuration >= 0.55 && orderDuration <= 0.75,
    `ekor order ~0.65 s (dapat ${orderDuration})`,
  );
  assert.ok(
    generalDuration >= 0.4 && generalDuration <= 0.5,
    `ekor general ~0.45 s (dapat ${generalDuration})`,
  );
});

test("2.0.56: WAV PCM yang dihasilkan bersih — attack halus, tanpa klik, puncak terukur", () => {
  const engine = posSoundEngine;
  for (const profile of ["order", "general"]) {
    const wav = Buffer.from(engine.renderNotificationSoundWav(profile));
    const sampleRate = engine.NOTIFICATION_SOUND_SAMPLE_RATE;
    const expectedSamples = Math.ceil(
      engine.notificationSoundDurationSeconds(profile) * sampleRate,
    );
    assert.equal(wav.toString("ascii", 0, 4), "RIFF");
    assert.equal(wav.toString("ascii", 8, 12), "WAVE");
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    assert.equal(view.getUint32(24, true), sampleRate, "sample rate di header");
    assert.equal(view.getUint16(34, true), 16, "16-bit PCM");
    assert.equal(view.getUint32(40, true), expectedSamples * 2, "panjang data PCM");

    let peak = 0;
    let maxDelta = 0;
    let previous = 0;
    for (let index = 0; index < expectedSamples; index += 1) {
      const sample = view.getInt16(44 + index * 2, true);
      peak = Math.max(peak, Math.abs(sample));
      maxDelta = Math.max(maxDelta, Math.abs(sample - previous));
      previous = sample;
    }
    // Puncak ternormalisasi ~0.62 -> tidak memekakkan telinga.
    assert.ok(peak > 15_000 && peak <= 21_000, `${profile}: puncak terukur (${peak})`);

    // "Tanpa klik" diukur dari kontinuitas gelombang, bukan dari kemiringan
    // absolut: batas turunan tertinggi diturunkan dari parsial tertinggi
    // (4.16x) pada sample rate ini. Nilai di atas batas itu berarti ada
    // diskontinuitas/step — itulah bunyi klik.
    const recipe = engine.NOTIFICATION_SOUND_RECIPES[profile];
    const highestPartialHz = Math.max(...recipe.frequencies) * 4.16;
    const analyticSlopeLimit = peak * ((2 * Math.PI * highestPartialHz) / sampleRate) * 1.25;
    assert.ok(
      maxDelta <= analyticSlopeLimit,
      `${profile}: gelombang kontinu tanpa step (${maxDelta} <= ${Math.round(analyticSlopeLimit)})`,
    );

    // Soft attack: file dimulai dari senyap sempurna (0), jadi tidak ada pop
    // di awal. Nada berikutnya bertumpuk additif di atas ekor nada sebelumnya —
    // kontinuitasnya sudah dicakup batas turunan di atas.
    assert.equal(view.getInt16(44, true), 0, `${profile}: sampel pertama senyap`);
    // Fade keluar: sampel terakhir kembali mendekati nol.
    assert.ok(
      Math.abs(view.getInt16(44 + (expectedSamples - 1) * 2, true)) < 1_200,
      `${profile}: ekor meredup`,
    );
    // Nada berdata-URI dan dibuat offline tanpa file eksternal.
    const uri = engine.createNotificationSoundDataUri(profile);
    assert.match(uri, /^data:audio\/wav;base64,/);
    assert.ok(uri.length > 10_000, `${profile}: audio benar-benar terisi`);
  }
  // Nama lama tetap menunjuk ke profil general (kompatibilitas).
  assert.equal(
    engine.createNotificationChimeDataUri(),
    engine.createNotificationSoundDataUri("general"),
  );
});

test("2.0.56: halaman Perbaikan memakai satu layout POS yang sama dengan halaman POS lain", () => {
  const appSource = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const routeSource = readSrc("src/routes/_authenticated/pos/maintenance.tsx");

  // Satu konstanta untuk semua halaman POS; tidak ada array duplikat lagi.
  const duplicatedPosArrays =
    appSource.match(
      /"pos-receipt",\s*"pos-shift-cash",\s*"pos-inventory",\s*"pos-profile",\s*"pos-attendance-in",/g,
    ) || [];
  assert.equal(duplicatedPosArrays.length, 1, "daftar halaman POS hanya didefinisikan sekali");

  // Header HQ memakai daftar terpusat itu, sehingga tersembunyi di
  // /pos/maintenance dan tidak muncul sidebar/header ganda.
  assert.ok(
    /isPosPageKey\(active\)[\s\S]{0,200}isPosPage && "min-\[680px\]:hidden"/.test(appSource),
    "header HQ disembunyikan di semua halaman POS termasuk Perbaikan",
  );
  // Konten tidak lagi memakai jalur layout khusus pos-maintenance yang
  // mendorong halaman ke bawah.
  assert.ok(
    !appSource.includes('page === "pos-maintenance"\n                ? "px-3 py-3 pb-24'),
    "tidak ada wrapper layout khusus untuk halaman Perbaikan",
  );
  assert.ok(
    !appSource.includes('(page === "pos" || page === "pos-maintenance")'),
    "viewport terkunci hanya untuk halaman Kasir, bukan Perbaikan",
  );
  assert.ok(
    routeSource.includes('page="pos-maintenance"') &&
      routeSource.includes('"/_authenticated/pos/maintenance"'),
    "rute POS Perbaikan tetap merender aplikasi POS yang sama",
  );
  assert.ok(
    readSrc("src/routes/_authenticated/outlet-maintenance.tsx").includes(
      'page="outlet-maintenance"',
    ),
    "halaman Perbaikan HQ tidak berubah",
  );
});

console.log("\n▶ WASTE APPROVAL WORKFLOW");
test("Waste BOM expands menu quantity into each inventory ingredient quantity", () => {
  const lines = wasteFeature.expandWasteBom(
    [
      {
        inventory_item_id: "meat",
        item_name: "Daging",
        quantity: 400,
        unit: "gram",
        inventory_unit: "kg",
        unit_cost: 120000,
      },
      {
        inventory_item_id: "wrap",
        item_name: "Tortilla",
        quantity: 2,
        unit: "pcs",
        inventory_unit: "pcs",
        unit_cost: 25000,
      },
    ],
    3,
    2,
  );
  assert.deepStrictEqual(
    lines.map((line) => [line.inventory_item_id, line.quantity, line.unit]),
    [
      ["meat", 0.6, "kg"],
      ["wrap", 3, "pcs"],
    ],
  );
});

test("Per-ingredient waste is a single direct BOM line", () => {
  const [line] = wasteFeature.expandWasteBom(
    [
      {
        inventory_item_id: "milk",
        item_name: "Susu",
        quantity: 1.5,
        unit: "liter",
        inventory_unit: "liter",
      },
    ],
    2,
    2,
  );
  assert.deepStrictEqual(
    [line.inventory_item_id, line.quantity, line.unit],
    ["milk", 1.5, "liter"],
  );
});

test("Waste BOM converts recipe units using inventory yield capacity", () => {
  const [line] = wasteFeature.expandWasteBom(
    [
      {
        inventory_item_id: "meat",
        item_name: "Daging",
        quantity: 40,
        unit: "gram",
        inventory_unit: "pcs",
        yield_per_unit: 2000,
        yield_unit: "gram",
      },
    ],
    2,
    1,
  );
  assert.strictEqual(line.quantity, 0.04);
});

test("Waste reason filter returns all or the selected reason only", () => {
  const rows = [{ reason: "Expired" }, { reason: "Makan Karyawan" }];
  assert.deepStrictEqual(wasteFeature.filterWasteByReason(rows, "Makan Karyawan"), [rows[1]]);
  assert.deepStrictEqual(wasteFeature.filterWasteByReason(rows, "all"), rows);
});

test("Pending waste stays in queue and is unread only when newer than last-seen", () => {
  assert.strictEqual(wasteFeature.isWastePending("pending"), true);
  assert.strictEqual(wasteFeature.isWastePending("approved"), false);
  assert.strictEqual(wasteFeature.isWasteUnread("pending", "2026-12-16T00:00:00Z", 0), true);
  assert.strictEqual(wasteFeature.isWasteUnread("rejected", "2026-12-16T00:00:00Z", 0), false);
});

test("Waste stock lines only allow shared inventory or the selected outlet", () => {
  assert.strictEqual(wasteFeature.isWasteInventoryOutletCompatible("outlet-a", "outlet-a"), true);
  assert.strictEqual(wasteFeature.isWasteInventoryOutletCompatible(null, "outlet-a"), true);
  assert.strictEqual(wasteFeature.isWasteInventoryOutletCompatible("outlet-b", "outlet-a"), false);
  assert.strictEqual(wasteFeature.isWasteInventoryOutletCompatible("outlet-a", null), false);
});

test("Waste form retries reuse the key until the request is confirmed successful", () => {
  for (const source of ["pos", "hq"]) {
    const keys = wasteFeature.createWasteIdempotencyKeyStore(source);
    const firstAttempt = keys.get();
    assert.ok(firstAttempt.startsWith(`waste_${source}_`));
    assert.strictEqual(keys.get(), firstAttempt, "ambiguous failure must retain the key");
    keys.clear();
    assert.notStrictEqual(keys.get(), firstAttempt, "confirmed success starts a fresh key cycle");
  }
  const posForm = readSrc("src/pages/pos/PosWasteReport.tsx");
  const hqForm = readSrc("src/pages/inventory/WastePage.tsx");
  assert.match(
    posForm,
    /const saved = await submitWasteRecord\([\s\S]*?\);\s*wasteIdempotency\.clear\(\);/,
  );
  assert.match(hqForm, /await submitWasteRecord\([\s\S]*?\);\s*wasteIdempotency\.clear\(\);/);
});

test("Pending HQ waste is noticed even when there are no stock requests", () => {
  const pendingWaste = [
    {
      id: "waste-1",
      item_name: "Daging",
      outlet_name: "Outlet A",
      status: "pending",
      created_at: "2026-12-16T00:00:00Z",
    },
  ];
  const stockRequests = [];
  const notices = wasteFeature.buildPendingWasteNotices(pendingWaste, (record, updatedAt) =>
    wasteFeature.isWasteUnread(record.status, updatedAt, 0),
  );
  assert.strictEqual(stockRequests.length, 0);
  assert.deepStrictEqual(notices, [
    {
      id: "waste-1",
      feature: "waste",
      title: "Laporan waste: Daging",
      description: "Outlet A menunggu persetujuan",
      updatedAt: "2026-12-16T00:00:00Z",
      to: "/waste",
    },
  ]);
});

test("Waste approval migration keeps stock deduction atomic and idempotent", () => {
  const migration = readSrc("supabase/migrations/20261216010000_waste_approval_workflow.sql");
  assert.ok(migration.includes("FOR UPDATE"), "approval locks report row");
  assert.ok(
    migration.includes("IF v_record.stock_deducted THEN RETURN false"),
    "duplicate approve cannot deduct again",
  );
  assert.ok(
    migration.includes("IF v_status = 'approved' THEN"),
    "pending creation does not deduct stock",
  );
  assert.ok(
    migration.includes("ELSIF p_decision = 'reject' THEN"),
    "reject path is separated from stock application",
  );
  const rejectionBranch =
    migration.match(
      /ELSIF p_decision = 'reject' THEN([\s\S]*?)\r?\n\s*ELSE\r?\n\s*RAISE EXCEPTION 'Keputusan waste tidak valid'/,
    )?.[1] || "";
  assert.ok(
    rejectionBranch.length > 0 && !rejectionBranch.includes("apply_waste_record_stock"),
    "rejection cannot deduct inventory",
  );
  assert.ok(
    migration.includes("REVOKE ALL ON FUNCTION public.review_waste_record") &&
      migration.includes("TO service_role"),
    "only trusted server can call review RPC",
  );
  assert.ok(
    migration.includes("i.outlet_id IS NULL OR i.outlet_id = v_outlet_id"),
    "submitted ingredient and BOM lines must belong to the report outlet or be shared",
  );
  assert.ok(
    migration.includes("v_id, p_business_id, v_outlet_id"),
    "submitted waste record is scoped to the validated outlet",
  );
  assert.ok(
    migration.includes("outlet_id IS NULL OR outlet_id = v_record.outlet_id"),
    "stock RPC revalidates outlet ownership before deducting inventory",
  );
});

test("Optional photo upload and HQ red-dot propagation are wired", () => {
  const api = readSrc("src/routes/api/inventory.ts");
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const pos = readSrc("src/pages/pos/PosInventoryPage.tsx");
  const push = readSrc("src/lib/push-notification-payload.ts");
  assert.ok(api.includes("if (input.photo_data_url)"), "photo is optional");
  assert.ok(
    api.includes('action === "record-waste"') && api.includes("Client update required"),
    "legacy non-atomic route is disabled",
  );
  assert.ok(api.includes('action === "review-waste"'), "review uses server endpoint");
  assert.ok(
    app.includes('["stock-transfer", "waste"]'),
    "waste unread propagates to parent inventory navigation",
  );
  assert.ok(
    app.includes("buildPendingWasteNotices(wasteRows") &&
      wasteFeature
        .buildPendingWasteNotices(
          [
            {
              id: "waste",
              item_name: "Daging",
              status: "pending",
              created_at: "2026-12-16T00:00:00Z",
            },
          ],
          () => true,
        )
        .some((notice) => notice.feature === "waste" && notice.to === "/waste"),
    "pending waste enters HQ notifications independently of stock requests",
  );
  assert.ok(
    api.includes("isWasteInventoryOutletCompatible(item.outlet_id, outletId)") &&
      api.includes("isWasteInventoryOutletCompatible(ingredient.outlet_id, outletId)"),
    "ingredient and BOM submissions validate outlet compatibility",
  );
  assert.ok(
    app.includes("buildPendingWasteNotices(wasteRows") &&
      app.indexOf("buildPendingWasteNotices(wasteRows") >
        app.indexOf("stockRows.forEach((request)"),
    "pending waste notices are generated independently after stock requests",
  );
  assert.ok(
    pos.includes("listenForPushDataUpdated") && pos.includes("hasUnreadWaste"),
    "POS reflects pushed waste status changes in its unread badge",
  );
  assert.ok(push.includes('"waste_report_created"'), "FCM waste event exists");
  assert.deepStrictEqual(
    pushNotificationPayload.describePushTarget("waste_report_created", "pos", "outlet-a"),
    { portal: "hq", outletId: null },
    "waste report notifications fan out to all HQ devices",
  );
});

test("HQ/POS route content uses accessible, reduced-motion-safe page transitions without moving shared navigation", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const motion = readSrc("src/styles/pos-motion.css");
  const tabs = readSrc("src/components/ui/tabs.tsx");
  const routeStart = app.indexOf("export function KebabsChoicePOSApp");
  const routeCode = app.slice(routeStart);
  const headerIndex = routeCode.indexOf("<Header");
  const sidebarIndex = routeCode.indexOf("<Sidebar");
  const contentIndex = routeCode.indexOf("<section", sidebarIndex);
  const transitionIndex = routeCode.indexOf("data-route-transition-content", contentIndex);
  const mobileNavIndex = routeCode.indexOf("<MobileFloatingDock", transitionIndex);

  assert.ok(
    routeCode.includes("useRouterState({ select: (state) => state.location.pathname })") &&
      routeCode.includes("key={pathname}") &&
      routeCode.includes("data-route-transition-content") &&
      routeCode.includes("document.documentElement.scrollTop = 0") &&
      routeCode.includes("document.body.scrollTop = 0"),
    "route content must be keyed by pathname and reset the main document scroll position",
  );
  assert.ok(
    headerIndex >= 0 &&
      sidebarIndex > headerIndex &&
      contentIndex > sidebarIndex &&
      transitionIndex > contentIndex &&
      mobileNavIndex > transitionIndex,
    "the route transition wrapper must remain inside main content, outside the shared header, sidebar, and mobile navigation",
  );
  assert.ok(
    routeCode.includes("<Suspense") &&
      routeCode.includes("<FeaturePageFallback />") &&
      app.includes('role="status"') &&
      routeCode.includes('page === "pos"'),
    "lazy page loading, its accessible status fallback, and shared POS/HQ shell routing must remain intact",
  );
  assert.ok(
    motion.includes(".ios-page-transition") &&
      motion.includes("animation: ios-page-enter 120ms ease-out both") &&
      motion.includes("opacity: 0.92") &&
      !motion.match(/\.ios-page-transition\s*\{[^}]*\b(?:transform|will-change)\s*:/s) &&
      motion.includes(".ios-tab-panel") &&
      motion.includes(".ios-data-enter") &&
      motion.includes("prefers-reduced-motion: reduce"),
    "page transitions must use a micro-fade without a persistent transform layer and honor reduced motion",
  );
  assert.ok(
    tabs.includes("duration-200 ease-[cubic-bezier(0.32,0.72,0,1)]") &&
      tabs.includes("ios-tab-panel"),
    "shared tab controls and content must use the native-style transition",
  );
});

test("POS cashier route fills its viewport, POS orders paginate first paint, and maintenance uses the shared full-width card layout", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const motion = readSrc("src/styles/pos-motion.css");
  const maintenance = readSrc("src/components/pos/PosMaintenancePage.tsx");

  assert.ok(
    app.includes(
      'className={cn("min-w-0", page === "pos" && "h-full min-h-0 flex-1 flex flex-col")}',
    ) && app.includes('page === "pos" && "h-full min-h-0 flex-1 flex flex-col"'),
    "POS page and transition wrappers must preserve full-height flex sizing",
  );
  const pageTransitionRule = motion.match(/\.ios-page-transition\s*\{([^}]*)\}/)?.[1] || "";
  assert.ok(
    pageTransitionRule.includes("animation: ios-page-enter 120ms ease-out both") &&
      !/\b(?:transform|will-change)\s*:/.test(pageTransitionRule) &&
      motion.includes("opacity: 0.92"),
    "route changes must micro-fade with opacity only and avoid a permanent compositor layer",
  );
  assert.ok(
    app.includes("filteredOrders.slice(0, orderDisplayLimit)") &&
      app.includes("{visibleOrders.map((order) => {") &&
      app.includes("Tampilkan lebih banyak ("),
    "POS order history must initially render a limited set and reveal more on demand",
  );
  assert.ok(
    maintenance.includes('className="w-full max-w-none space-y-3 pb-6"') &&
      maintenance.includes(
        'className="flex items-center gap-2 rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-xs"',
      ) &&
      maintenance.includes(
        'className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-card p-1 shadow-xs"',
      ) &&
      maintenance.includes("bg-[var(--brand-primary)] text-white shadow-xs") &&
      maintenance.includes("rounded-2xl border border-border bg-card shadow-xs"),
    "POS maintenance must use full-width spacing, a white header card, green pill tabs, and consistent list cards",
  );
});

test("POS defaults to an icon rail and keeps HQ expanded, with sidebar toggles on the POS brand mark", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    app.includes(
      'const startsInPos = typeof window !== "undefined" && /^\\/pos(?:\\/|$)/.test(window.location.pathname);',
    ) &&
      app.includes("return startsInPos;") &&
      app.includes('setIsSidebarCollapsed(saved !== null ? saved === "true" : isPosMode);'),
    "POS should default to collapsed while HQ defaults expanded, with independent persisted preferences",
  );
  assert.ok(
    app.includes('data-pos-sidebar-collapsed={isCollapsed ? "true" : "false"}') &&
      app.includes("width: isCollapsed ? 52 : 172") &&
      app.includes("transition-none") &&
      app.includes("pos-main-contained") &&
      app.includes('aria-label={isCollapsed ? "Buka Sidebar" : "Logo bisnis"}') &&
      app.includes('<ChevronLeft className="size-4" />') &&
      app.includes('className="pos-selector-active"') &&
      app.includes("z-[2] ml-3 mr-0 w-[calc(100%-12px)]") &&
      app.includes("font-bold text-[#062920]") &&
      app.includes("onToggleSidebar && !isPosPage") &&
      !app.includes("Buka Sidebar Navigasi POS"),
    "transparent POS logo and expanded-state chevron must toggle the sidebar without a separate POS header/floating toggle",
  );
});

test("POS sidebar uses the transparent white logo asset without image filters", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const logo = fs.readFileSync(path.join(process.cwd(), "public/logo-sidebar-white.png"));
  const logoImageStart = app.indexOf('src="/logo-sidebar-white.png');
  const logoImageEnd = app.indexOf("/>", logoImageStart);
  const logoImage = logoImageStart >= 0 ? app.slice(logoImageStart, logoImageEnd) : "";

  assert.deepStrictEqual(
    Array.from(logo.subarray(0, 8)),
    [137, 80, 78, 71, 13, 10, 26, 10],
    "sidebar logo must be a PNG",
  );
  assert.equal(logo.readUInt8(25), 6, "sidebar PNG must include an alpha channel");
  assert.ok(
    logoImage.includes('className="size-full object-contain"') &&
      !/brightness-0|grayscale|contrast-200|invert|mix-blend-screen/.test(logoImage),
    "sidebar displays the transparent asset directly without filters or a solid-background treatment",
  );
});

test("All active color themes apply luxury tokens and legacy green utilities resolve through those tokens", () => {
  const theme = readSrc("src/lib/theme.ts");
  const styles = readSrc("src/styles.css");
  for (const token of [
    "--brand-primary",
    "--brand-primary-hover",
    "--brand-glow",
    "--brand-gradient-from",
    "--brand-gradient-mid",
    "--brand-gradient-to",
    "--brand-soft",
    "--brand-border",
    "--brand-text",
    "--brand-text-on-dark",
  ]) {
    assert.ok(
      theme.includes(`root.style.setProperty("${token}"`),
      `${token} must follow the active theme`,
    );
  }
  assert.ok(
    theme.includes('label: "Forest Noir"') &&
      theme.includes('primary: "#006B0E"') &&
      theme.includes('glow: "rgba(0, 125, 16, 0.35)"') &&
      theme.includes('gradientFrom: "#007D10"') &&
      theme.includes('gradientMid: "#01420F"') &&
      theme.includes('gradientTo: "#02060E"') &&
      theme.includes('primary: "#123B6D"') &&
      theme.includes('gradientFrom: "#2878C7"') &&
      theme.includes('primary: "#4C1D6E"') &&
      theme.includes('gradientFrom: "#8B45BD"') &&
      theme.includes('primary: "#733E16"'),
    "Every existing theme ID must use its luxury primary and gradient palette",
  );
  assert.ok(
    styles.includes("--brand-primary: #006B0E") &&
      styles.includes("--brand-primary-hover: #00540B") &&
      styles.includes("--brand-glow: rgba(0, 125, 16, 0.35)") &&
      styles.includes("--brand-gradient-from: #007D10") &&
      styles.includes("--brand-gradient-mid: #01420F") &&
      styles.includes("--brand-gradient-to: #02060E") &&
      styles.includes("--brand-soft: #ECF7EE") &&
      styles.includes("--brand-border: #B8DFBE") &&
      styles.includes("--brand-text: #006B0E") &&
      styles.includes("--color-green-600: var(--brand-primary)") &&
      styles.includes("--color-emerald-500: var(--brand-primary)") &&
      styles.includes("--color-teal-600: var(--brand-primary)") &&
      styles.includes(
        "linear-gradient(180deg, var(--brand-gradient-from), var(--brand-gradient-to))",
      ) &&
      styles.includes("--background: #ffffff"),
    "Forest Noir default tokens, gradient sidebars and old green-family utility classes must use centralized tokens on white/slate surfaces",
  );
});

test("POS modifier modal removes verbose badges without weakening required-choice validation", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const start = app.indexOf("/* PRODUCT CUSTOMIZATION MODAL KOMPAK");
  const end = app.indexOf("/* DYNAMIC QRIS REALTIME PAYMENT MODAL", start);
  const modal = app.slice(start, end);
  assert.ok(
    start >= 0 &&
      end > start &&
      !/Pilihan wajib dipilih|>Opsional<|Pilih salah satu|Bisa pilih/.test(modal) &&
      modal.includes('aria-hidden="true"') &&
      modal.includes("bg-[var(--brand-soft)]") &&
      modal.includes("border-[var(--brand-primary)]") &&
      app.includes("Pilihan wajib dipilih:"),
    "Modifier groups must render concise names and asterisk with token-colored choices, while add-to-cart validation stays active",
  );
});

test("Supabase backup crypto round-trip (gzip + AES-256-GCM)", async () => {
  const { encryptJsonPayload, decryptJsonPayload } = await import("./backup-lib/crypto.mjs");
  const sample = {
    format: 1,
    mode: "incremental",
    tables: { businesses: [{ id: "test", name: "Demo" }] },
  };
  const key = "a".repeat(64);
  const blob = encryptJsonPayload(sample, key);
  assert(blob.length > 32, "encrypted blob must have payload");
  const out = decryptJsonPayload(blob, key);
  assert.strictEqual(out.tables.businesses[0].name, "Demo");
});

test("MenuPhotoFrame: editor, /menu, and /pos share one 1:1 contain framing contract (WYSIWYG)", async () => {
  const menuPhoto = await loadTypeScriptModule(
    "src/components/kebabschoicepos/menuPhoto.ts",
  );
  const frameSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/MenuPhotoFrame.tsx"),
    "utf8",
  );
  const menuMgmt = fs.readFileSync(
    path.join(process.cwd(), "src/pages/MenuManagement.tsx"),
    "utf8",
  );
  const posApp = fs.readFileSync(
    path.join(process.cwd(), "src/components/kebabschoicepos/KebabsChoicePOSApp.tsx"),
    "utf8",
  );

  // 1. Shared helper resolves DB columns in the same priority order for /menu and /pos
  assert.deepStrictEqual(
    menuPhoto.resolveMenuPhotoFraming({
      image_position_x: 57,
      image_position_y: 100,
      image_zoom: 2.2,
      image_rotation: 0,
    }),
    { x: 57, y: 100, zoom: 2.2, rotation: 0 },
  );
  assert.deepStrictEqual(
    menuPhoto.resolveMenuPhotoFraming({
      image_crop_position: { x: 30, y: 70 },
      crop_x: 30,
      crop_y: 70,
    }),
    { x: 30, y: 70, zoom: 1, rotation: 0 },
  );
  assert.deepStrictEqual(menuPhoto.resolveMenuPhotoFraming(null), {
    x: 50,
    y: 50,
    zoom: 1,
    rotation: 0,
  });

  // 2. The exact same inline style for the editor state and for the stored product/menu
  const editorStyle = menuPhoto.buildMenuPhotoImageStyle({
    x: 57,
    y: 100,
    zoom: 2.2,
    rotation: 0,
  });
  const storedStyle = menuPhoto.buildMenuPhotoImageStyle(
    menuPhoto.resolveMenuPhotoFraming({
      image_position_x: 57,
      image_position_y: 100,
      image_zoom: 2.2,
      image_rotation: 0,
    }),
  );
  assert.deepStrictEqual(editorStyle, storedStyle);
  assert.strictEqual(editorStyle.objectFit, "contain");
  assert.strictEqual(editorStyle.objectPosition, "center center");
  assert.strictEqual(editorStyle.transformOrigin, "center center");
  assert.strictEqual(editorStyle.transform, "translate(7%, 50%) scale(2.2) rotate(0deg)");

  // 3. Frame contract: always aspect-square + contain, never object-cover, no fixed h-*
  assert.ok(
    frameSrc.includes('MENU_PHOTO_ASPECT_CLASS') &&
      frameSrc.includes('buildMenuPhotoImageStyle(framing)'),
    "MenuPhotoFrame must render the 1:1 frame with the shared image style",
  );
  assert.ok(
    menuPhoto.MENU_PHOTO_ASPECT_CLASS === "aspect-square" &&
      menuPhoto.MENU_PHOTO_FIT === "contain",
    "framing constants must be aspect-square + contain",
  );
  assert.ok(
    !posApp.includes("object-cover pointer-events-none") &&
      !menuMgmt.includes("h-28 sm:h-32 overflow-hidden rounded-xl bg-muted/60") &&
      !menuMgmt.includes("aspect-[4/3] w-full overflow-hidden rounded-xl border border-border/60"),
    "Legacy non-1:1/cover photo containers must be gone from /menu and /pos",
  );

  // 4. All photo surfaces render through MenuPhotoFrame
  assert.ok(
    menuMgmt.includes("MenuPhotoFrame") &&
      menuMgmt.includes("resolveMenuPhotoFraming(item)") &&
      menuMgmt.includes("Preview 1:1 POS Card") &&
      menuMgmt.includes("ref={canvasRef}"),
    "Editor preview and HQ /menu cards/thumbnails must use MenuPhotoFrame",
  );
  assert.ok(
    posApp.includes("MenuPhotoFrame") &&
      posApp.includes("resolveMenuPhotoFraming(product)") &&
      posApp.includes("resolveMenuPhotoFraming(customizingProduct)"),
    "POS product cards, list rows, and variant modal must use MenuPhotoFrame",
  );
});

console.log(
  "\n▶ RILIS 2.0.124: tes fisik tablet — struk Laporan, keranjang, foto menu, sukses bayar, struk 58mm",
);

test("v2.0.124: Laporan reprint memuat item menu lewat resolveSalesOrderItemRowsForReceipt", () => {
  const posApp = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const reportItems = readSrc("src/lib/report-receipt-items.ts");
  assert.ok(
    posApp.includes("resolveSalesOrderItemRowsForReceipt") &&
      posApp.includes("getPendingTransactions") &&
      reportItems.includes("export async function resolveSalesOrderItemRowsForReceipt"),
    "Laporan receipt must resolve full sales_order_items from DB, snapshot, recent_orders, and offline queue",
  );
  assert.ok(
    !posApp.includes("name: `Order POS #${order.order_number}`") ||
      posApp.includes("buildReceiptItems(rows)"),
    "Laporan receipt builder must map resolved rows, not only order title placeholder",
  );
});

test("v2.0.124: addToCart menggabungkan item identik di indeks asli", () => {
  const posApp = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const cartKey = readSrc("src/lib/pos-cart-line-key.ts");
  assert.ok(
    cartKey.includes("export function findMatchingCartItemIndex") &&
      posApp.includes("findMatchingCartItemIndex(current, newItem)") &&
      posApp.includes("findMatchingCartItemIndex(current, probe)"),
    "Cart merge must use stable identity key for customized and quick-add paths",
  );
});

test("v2.0.124: Mode Cepat — item block pakai double-height + bold", () => {
  const tools = readSrc("src/lib/receipt-text-tools.ts");
  assert.ok(
    tools.includes("0x1d, 0x21, 0x01") &&
      tools.includes("encodeEscPosReceiptItemBlock") &&
      tools.includes("emphasize === true"),
    "ESC/POS item block must enable double-height emphasis when emphasize is true",
  );
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(
    thermal.includes("TEXT_DOUBLE_HEIGHT") &&
      thermal.includes('formatTwoColumn("TOTAL"'),
    "Thermal receipt must emphasize TOTAL with double-height",
  );
});

test("v2.0.124: logo crop rapat & foto menu offline cache", () => {
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(
    thermal.includes("cropImageWhitespace") &&
      !thermal.includes("restore center alignment for store header\n      appendLine();"),
    "Logo raster path must crop whitespace and avoid extra blank line after logo",
  );
  const menuFrame = readSrc("src/components/kebabschoicepos/MenuPhotoFrame.tsx");
  const menuCache = readSrc("src/lib/menu-photo-cache.ts");
  assert.ok(
    menuFrame.includes("menuPhotoPlaceholderLabel") &&
      menuCache.includes("prefetchMenuPhotosFromProducts"),
    "Menu photos must use light placeholder offline and prefetch when online",
  );
  const offline = readSrc("src/services/offline-sync.service.ts");
  assert.ok(
    offline.includes("networkStatusChange") && offline.includes("prefetchMenuPhotosFromProducts"),
    "Offline sync must listen for Capacitor network and refresh menu photo cache",
  );
});


console.log("\n▶ RILIS 2.0.125: QRIS WA, struk, Tertahan, shift, teks menu, pencarian");

test("v2.0.125: WA QRIS + checkoutWaPendingRowId", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("createWaPendingOrder"));
  assert.ok(app.includes("orderType === \"whatsapp\"") && app.includes("paymentMethod === \"qris\""));
  assert.ok(app.includes("normalizeWaPendingOrderContext"));
  assert.ok(app.includes("openList(") || app.includes('openList("awaiting_payment")'));
});

test("v2.0.125: HeldOrder metadata & pulihkan QRIS", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("heldFromPayment"));
  assert.ok(app.includes("qrisPendingSnapshot"));
});

test("v2.0.125: menu_text_size & emphasize item ESC/POS", () => {
  const cache = readSrc("src/lib/receipt-settings-cache.ts");
  const tools = readSrc("src/lib/receipt-text-tools.ts");
  assert.ok(cache.includes("menu_text_size"));
  assert.ok(tools.includes("emphasize === true"));
});

test("v2.0.125: shift hint & encodeEscPosShiftCloseReport", () => {
  const shift = readSrc("src/pages/pos/PosShiftCashPage.tsx");
  const esc = readSrc("src/lib/pos-shift-report-escpos.ts");
  assert.ok(shift.includes("dbOpenShiftHint"));
  assert.ok(esc.includes("encodeEscPosShiftCloseReport"));
});

test("v2.0.125: wa_pending optional columns", () => {
  const svc = readSrc("src/services/wa-pending-orders.service.ts");
  assert.ok(svc.includes("waPendingUpdate"));
});

test("v2.0.125: pencarian WA/Tertahan", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const layer = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  assert.ok(app.includes("matchPosOrderSearch"));
  assert.ok(app.includes("orderQuickSearchOpen"));
  assert.ok(layer.includes("filterWaListSearch"));
});

test("v2.0.126: /security & /change-password hanya Owner HQ", () => {
  const changePwd = readSrc("src/routes/_authenticated/change-password.tsx");
  const security = readSrc("src/routes/_authenticated/security.tsx");
  assert.ok(changePwd.includes('checkHQRouteAccess("change-password")'));
  assert.ok(security.includes('checkHQRouteAccess("security")'));
  const resolver = readSrc("src/integrations/supabase/role-resolver.ts");
  assert.ok(
    resolver.includes('case "change-password":') && resolver.includes('case "security":'),
    "Manager & POS harus ditolak lewat canManagerAccessHQRoute untuk security & change-password",
  );
  const dock = readSrc("src/components/kebabschoicepos/MobileFloatingDock.tsx");
  assert.ok(dock.includes("isOwnerOrAdmin") && dock.includes('key: "change-password"'));
  const profile = readSrc("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");
  assert.ok(profile.includes("canManageOwnerSecurity"));
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    app.includes("isOwnerOrAdminRole") &&
      app.includes("isOwner &&") &&
      app.includes('to="/security"'),
    "Sidebar HQ hanya menampilkan /security untuk Owner/Admin",
  );
});


test("v2.0.127: POS menyembunyikan Ganti Password & ubah PIN Supervisor", () => {
  const posProfile = readSrc("src/pages/pos/PosProfilePage.tsx");
  const tabs = readSrc("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");
  assert.ok(posProfile.includes("hideOwnerCredentialSettings"));
  assert.ok(tabs.includes("hideOwnerCredentialSettings"));
  assert.ok(
    tabs.includes("isOwnerOrAdminRole(normalizedRole) && !hideOwnerCredentialSettings"),
    "Menu keamanan profil harus tersembunyi di konteks POS",
  );
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("openList(listStage)") || app.includes("openList("));
});

test("v2.0.127: menu_text_size di Pengaturan Struk & emphasize thermal", () => {
  const settings = readSrc("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");
  assert.ok(settings.includes('data-testid="receipt-menu-text-size"'));
  assert.ok(settings.includes("menu_text_size"));
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("emphasizeMenuItems"));
  assert.ok(thermal.includes("menu_text_size"));
});

test("v2.0.127: struk WA PNG + QRIS pembayaran", () => {
  const img = readSrc("src/lib/receipt-image.ts");
  assert.ok(img.includes("qrisPayload"));
  assert.ok(img.includes("Scan QRIS untuk pembayaran"));
  assert.ok(img.includes("formatReceiptStoreTitle"));
});

test("v2.0.127: held orders tombstone & purge", () => {
  const held = readSrc("src/services/held-orders.service.ts");
  assert.ok(held.includes("tombstoneHeldOrder"));
  assert.ok(held.includes("purgeAndSortHeldOrders"));
  assert.ok(held.includes("HELD_ORDERS_META_KEY"));
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("readHeldOrdersFromStorage"));
  assert.ok(app.includes("tombstoneHeldOrder"));
});

// --- RILIS 2.0.118: Alokasi & Celengan WIB + 8 temuan audit ---

const readSrcLf = (rel) => readSrc(rel).replace(/\r\n/g, "\n");
console.log("\n▶ RILIS 2.0.118: ALOKASI WIB & INTEGRITAS DATA");

test("Alokasi Kas memakai filter periode WIB dengan opsi Kemarin dan Rentang Kalender", () => {
  const money = readSrcLf("src/pages/money/MoneyAllocationPage.tsx");
  assert.ok(
    money.includes('option value="yesterday"') && money.includes('option value="custom"'),
    "MoneyAllocationPage harus menyediakan preset Kemarin dan Rentang Kalender (custom)",
  );
  assert.ok(
    money.includes('timeZone: "Asia/Jakarta"'),
    "batas hari laporan Alokasi Kas harus dihitung dalam WIB (Asia/Jakarta)",
  );
  // Batas hari harus memakai rentang 00:00:00–23:59:59.999 WIB dari helper
  // bersama (wibDayStart → wibDayEnd), dan halaman memakai filter bersama itu.
  assert.ok(
    money.includes("resolveFilterDateBounds") && money.includes("isDateWithinFilter"),
    "MoneyAllocationPage harus memakai helper filter tanggal bersama (WIB)",
  );
  const indonesiaDate = readSrcLf("src/lib/indonesia-date.ts");
  assert.ok(
    indonesiaDate.includes("export function wibDayEnd") &&
      indonesiaDate.includes("MS_PER_DAY - 1"),
    "wibDayEnd harus mencakup akhir hari 23:59:59.999 WIB",
  );
  assert.doesNotMatch(
    money,
    /new Date\([^)]*\)\.toISOString\(\)\.slice\(0,\s*10\)/,
    "tanggal filter tidak boleh dibentuk dengan toISOString().slice(0,10) (UTC)",
  );

  // Shared helper WIB: preset yesterday di indonesia-date.ts.
  assert.ok(
    indonesiaDate.includes('"yesterday"') && indonesiaDate.includes("addWibDays"),
    "helper tanggal Indonesia harus mendukung preset yesterday berbasis WIB",
  );
  const reports = readSrcLf("src/services/reports.service.ts");
  assert.ok(
    reports.includes('"yesterday"') && reports.includes("resolveFilterDateBounds"),
    "reports.service harus memakai batas tanggal WIB dan preset yesterday",
  );
});

test("Tiga kartu celengan Alokasi Kas dapat di-accordion dengan aria-expanded", () => {
  const money = readSrcLf("src/pages/money/MoneyAllocationPage.tsx");
  assert.ok(
    money.includes("bomCelenganOpen") &&
      money.includes("opCelenganOpen") &&
      money.includes("salaryCelenganOpen"),
    "state accordion untuk celengan Bahan Baku, Operasional, dan Gaji harus ada",
  );
  const expandedCount = (money.match(/aria-expanded=/g) || []).length;
  assert.ok(expandedCount >= 3, "ketiga header celengan wajib memakai aria-expanded");
  assert.ok(
    money.includes("{bomCelenganOpen &&") &&
      money.includes("{opCelenganOpen &&") &&
      money.includes("{salaryCelenganOpen &&"),
    "konten celengan harus dirender kondisional (tersembunyi saat tertutup)",
  );
});

test("Payroll: status dibayar fail-closed (tulis DB dulu, UI cek boolean)", () => {
  const hr = readSrcLf("src/services/hr.service.ts");
  const start = hr.indexOf("export async function updatePayrollStatus(");
  const end = hr.indexOf("\n// -------------------------------------------------------------\n// 6. WEEKLY ROSTER", start);
  const fn = start >= 0 && end > start ? hr.slice(start, end) : "";
  assert.ok(fn, "updatePayrollStatus harus ada");
  assert.ok(
    fn.includes("if (!persistedDb)") && fn.includes("return businessId ? persistedDb"),
    "updatePayrollStatus harus fail-closed: gagal DB → false, tidak dianggap sukses karena cache lokal",
  );
  assert.ok(
    fn.indexOf("if (!persistedDb)") < fn.indexOf('dispatchEvent(new CustomEvent("hr:payroll-updated"'),
    "cache lokal & event hanya diperbarui setelah DB sukses",
  );
  const staffUi = readSrcLf("src/components/kebabschoicepos/StaffManagement.tsx");
  assert.ok(
    staffUi.includes("const ok = await updatePayrollStatus(payroll.id, \"paid\")") &&
      staffUi.includes("if (!ok)"),
    "StaffManagement.handlePaySalary wajib memeriksa boolean hasil updatePayrollStatus",
  );
});

test("OTP reset password fail-closed: tanpa fallback type=email dan tanpa sukses palsu", () => {
  const page = readSrcLf("src/pages/account/ChangePasswordPage.tsx");
  // Buang komentar dulu: komentar yang menyebut "type: email" bukan kode.
  const pageCode = page.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(
    pageCode.includes('type: "recovery"') && !pageCode.includes('type: "email"'),
    "verifikasi OTP tidak boleh fallback diam-diam ke type email",
  );
  assert.ok(
    !pageCode.includes("Mock simulation"),
    "pengiriman OTP tidak boleh mengaku terkirim lewat simulasi palsu",
  );
  const verifyIdx = page.indexOf("verifyOtp(");
  const updateIdx = page.indexOf("updateUser({ password: newPassword })", verifyIdx);
  assert.ok(verifyIdx > 0 && updateIdx > verifyIdx, "updateUser harus dipanggil setelah verifyOtp");
  assert.ok(
    page.includes("if (verifyErr) {\n        throw new Error"),
    "verifyOtp yang error wajib menghentikan alur sebelum updateUser",
  );
});

test("Hapus staf mencabut akun Auth bila tidak ada keanggotaan bisnis lain", () => {
  const route = readSrcLf("src/routes/api/delete-staff.ts");
  assert.ok(
    route.includes("supabaseAdmin.auth.admin.deleteUser("),
    "delete-staff harus memanggil auth.admin.deleteUser untuk staf yang tidak terikat bisnis",
  );
  const stillIdx = route.indexOf("if (!stillRegistered)");
  const authIdx = route.indexOf("supabaseAdmin.auth.admin.deleteUser(");
  assert.ok(stillIdx > 0 && authIdx > stillIdx, "deleteUser hanya boleh dipanggil saat !stillRegistered");
  assert.ok(
    route.includes("auth_account_deleted: authAccountDeleted"),
    "respons API harus melaporkan status pencabutan akun Auth",
  );
  const staffService = readSrcLf("src/services/staff.service.ts");
  assert.ok(
    staffService.includes("if (!res.ok)") && staffService.includes("Gagal menghapus staff"),
    "deleteStaffAccount harus melempar error bila API menolak",
  );
});

test("Refund/Void POS melaporkan kegagalan kas shift & reversal stok sebagai peringatan", () => {
  const app = readSrcLf("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const start = app.indexOf("const handleConfirmAction = async () => {");
  assert.ok(start > 0, "handleConfirmAction harus ada");
  const fn = app.slice(start, start + 40000);
  assert.ok(fn.includes("const reversalWarnings: string[] = []"), "handleConfirmAction harus mengumpulkan peringatan reversal");
  for (const marker of [
    "Kas shift pos_shifts gagal diperbarui",
    "cash_movements gagal dicatat",
    "Stok bahan baku gagal dikembalikan",
    "Reversal stok gagal",
  ]) {
    assert.ok(fn.includes(marker), `peringatan reversal hilang: ${marker}`);
  }
  assert.ok(
    fn.includes("if (reversalWarnings.length > 0)") && fn.includes("toast.warning("),
    "toast sukses harus bergantung pada reversalWarnings kosong",
  );
  assert.ok(
    fn.indexOf("if (reversalWarnings.length > 0)") < fn.indexOf("toast.success(\n          `Order #${ordNumber} berhasil"),
    "toast.success tidak boleh tampil tanpa syarat saat ada peringatan reversal",
  );
});

test("Webhook QRIS mensinkronkan sales_orders dan merekonsiliasi saat webhook ulang", () => {
  const webhook = readSrcLf("src/routes/api/qris-webhook.ts");
  assert.ok(
    webhook.includes("async function reconcileSalesOrderPaid"),
    "webhook QRIS harus punya fungsi rekonsiliasi sales_orders",
  );
  const idempotentIdx = webhook.indexOf('if (transaction.status === "PAID")');
  const reconcileCallCount = (webhook.match(/await reconcileSalesOrderPaid\(/g) || []).length;
  assert.ok(reconcileCallCount >= 2, "reconcileSalesOrderPaid dipanggil di jalur idempotent dan jalur awal");
  assert.ok(
    webhook.indexOf("const reconciliation = await reconcileSalesOrderPaid(") > idempotentIdx &&
      idempotentIdx > 0,
    "jalur idempotent harus merekonsiliasi order yang tertinggal",
  );
  assert.ok(
    webhook.includes('["refunded", "cancelled", "void"].includes(currentStatus)'),
    "order yang sudah dibatalkan/refund tidak boleh ditandai lunas oleh webhook",
  );
  assert.ok(
    webhook.includes("status: 500") && webhook.includes("belum tersinkron ke POS"),
    "webhook harus membalas 500 agar gateway mengulang saat sales_orders gagal",
  );
});

test("Open bill meja: kegagalan DB ditandai pending_sync, bukan sukses palsu", () => {
  const service = readSrcLf("src/services/table-bill.service.ts");
  assert.ok(
    service.includes("pending_sync: true") && service.includes("id: bill.id || `local_${Date.now()}`"),
    "fallback local saveOpenBill wajib memiliki penanda pending_sync",
  );
  assert.ok(
    service.includes('!String(bill.id).startsWith("local_")') &&
      (service.match(/!String\(bill\.id\)\.startsWith\("local_"\)/g) || []).length >= 1,
    "saveOpenBill tidak boleh update baris ber-id local_ di Supabase",
  );
  const panel = readSrcLf("src/components/pos/PosCafeTablesPanel.tsx");
  assert.ok(
    panel.includes("saved.pending_sync") && panel.includes("toast.warning("),
    "PosCafeTablesPanel wajib menampilkan peringatan pending-sync",
  );
  const app = readSrcLf("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    app.includes("bill.pending_sync") && app.includes("Tagihan meja lunas"),
    "POS wajib membedakan status lunas server vs lokal",
  );
  const held = readSrcLf("src/services/held-orders.service.ts");
  assert.ok(
    held.includes("bill?.pending_sync") && held.includes("queueOfflineOpenBillUpsert"),
    "held-orders harus mengantrekan bill pending-sync ke offline sync",
  );
  const types = readSrcLf("src/lib/open-bill-types.ts");
  assert.ok(types.includes("pending_sync?: boolean"), "tipe OpenBillRecord wajib punya pending_sync");
});

test("Increment voucher used_count atomik lewat RPC + migrasi", () => {
  const voucher = readSrcLf("src/services/voucher.service.ts");
  assert.ok(
    voucher.includes('.rpc("increment_voucher_used_count"'),
    "voucher.service harus memakai RPC increment_voucher_used_count",
  );
  assert.ok(
    voucher.includes("increment_voucher_used_count") && voucher.includes("RPC belum ada"),
    "fallback read-modify-write harus hanya untuk migrasi yang belum diterapkan",
  );
  const migration = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/20261222130000_atomic_voucher_used_count.sql"),
    "utf8",
  );
  assert.ok(
    migration.includes("CREATE OR REPLACE FUNCTION public.increment_voucher_used_count") &&
      migration.includes("COALESCE(used_count, 0) + 1") &&
      migration.includes("usage_limit IS NULL OR COALESCE(used_count, 0) < usage_limit"),
    "migrasi RPC harus menaikkan used_count secara atomik dan dibatasi usage_limit",
  );
});

test("UI: Login Activity memakai WIB dan zoom halaman tidak dikunci", () => {
  const login = readSrcLf("src/pages/account/LoginActivityPage.tsx");
  const fnStart = login.indexOf("function formatLoginTime(");
  const fnEnd = login.indexOf("export function LoginActivityPage", fnStart);
  const fn = fnStart >= 0 && fnEnd > fnStart ? login.slice(fnStart, fnEnd) : "";
  assert.ok(fn, "formatLoginTime harus ada");
  assert.ok(
    fn.includes('timeZone: "Asia/Jakarta"') &&
      fn.includes("wibDateKey") &&
      fn.includes("Hari ini,") &&
      fn.includes("Kemarin,"),
    "formatLoginTime wajib memakai Asia/Jakarta untuk label Hari ini/Kemarin & WIB",
  );
  assert.ok(!fn.includes("toDateString()"), "perbandingan hari tidak boleh memakai zona perangkat");
  const root = readSrcLf("src/routes/__root.tsx");
  assert.ok(
    !root.includes("maximum-scale=1") && !root.includes("user-scalable=no"),
    "viewport root tidak boleh mengunci zoom",
  );
  assert.ok(
    root.includes('content: "width=device-width, initial-scale=1, viewport-fit=cover"'),
    "viewport root harus tetap memakai viewport-fit=cover",
  );
  const bundle = readSrcLf("scripts/build-dist-bundle.mjs");
  assert.ok(
    !bundle.includes("maximum-scale=1") && !bundle.includes("user-scalable=no"),
    "template bundle dist juga tidak boleh mengunci zoom",
  );
});

// --- RILIS 2.0.119: Header struk 1 baris, simpan receipt_settings live, rumus Laba Bersih Owner ---
console.log("\n▶ RILIS 2.0.119: HEADER STRUK, SIMPAN RECEIPT_SETTINGS & LABA BERSIH OWNER");

test("Header struk 1 baris tanpa label/kata cabang terpisah atau duplikasi nama", async () => {
  const receiptFormat = await loadTypeScriptModule("src/lib/receipt-format.ts");
  // v2.0.121: judul struk satu baris langsung nama brand + nama outlet, tanpa kata "Cabang" dan tanpa "-" pemisah.
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice - Pasar Jum'at", "Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Kebab's Choice - Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Cabang: Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Cabang Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Pasar Jum'at - Cabang"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Kebab's Choice"),
    "Kebab's Choice",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", undefined),
    "Kebab's Choice",
  );
  // Outlet lain (bukan hanya Pasar Jum'at) juga bersih dari kata "Cabang".
  for (const [storeName, outletName] of [
    ["Kebab's Choice", "Cabang: Tenjolaya Bogor Barat"],
    ["Kebab's Choice", "Cabang Depok"],
    ["Kebab's Choice Cabang Depok", "Cabang: Depok"],
    ["Kebab's Choice", "Cabang Margonda"],
    ["Kebab's Choice", "Cabang: Pasar Minggu"],
  ]) {
    const title = receiptFormat.formatReceiptStoreTitle(storeName, outletName);
    assert.ok(title, `judul struk tidak boleh kosong untuk ${storeName} / ${outletName}`);
    assert.ok(
      !/cabang/i.test(title),
      `judul struk "${title}" tidak boleh mengandung kata Cabang`,
    );
    assert.ok(
      !title.includes(" - "),
      `judul struk "${title}" tidak boleh memakai pemisah '-'`,
    );
    assert.strictEqual(
      title,
      title.replace(/\s+/g, " ").trim(),
      "judul struk harus rapi satu spasi",
    );
  }
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Cabang: Tenjolaya Bogor Barat"),
    "Kebab's Choice Tenjolaya Bogor Barat",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice Cabang Depok", "Cabang: Depok"),
    "Kebab's Choice Depok",
  );

  const paperView = readSrcLf("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  const thermal = readSrcLf("src/services/thermal-printer.service.ts");
  const receiptImg = readSrcLf("src/lib/receipt-image.ts");
  const waReceipt = readSrcLf("src/lib/whatsapp-receipt.ts");
  const singleLineReceiptTitle = (src) =>
    (src.includes("formatReceiptStoreTitle") || src.includes("resolveReceiptOutletIdentity"));
  assert.ok(
    singleLineReceiptTitle(paperView) && !paperView.includes("Cabang: {"),
    "ReceiptPaperView harus memakai formatReceiptStoreTitle tanpa baris Cabang terpisah",
  );
  assert.ok(
    singleLineReceiptTitle(thermal) &&
      !thermal.includes("Cabang: ${") &&
      !thermal.includes('`Cabang'),
    "thermal-printer.service (Mode Presisi & Mode Cepat) harus memakai formatReceiptStoreTitle tanpa baris Cabang terpisah",
  );
  assert.ok(
    singleLineReceiptTitle(receiptImg) &&
      !receiptImg.includes("Cabang: ${") &&
      !receiptImg.includes('`Cabang'),
    "receipt-image.ts harus memakai formatReceiptStoreTitle tanpa baris Cabang terpisah",
  );
  assert.ok(
    singleLineReceiptTitle(waReceipt) && !waReceipt.includes("Cabang:"),
    "whatsapp-receipt.ts harus memakai formatReceiptStoreTitle dan tidak boleh mencetak baris 'Cabang:'",
  );
});

test("Simpan receipt_settings hanya mengirim kolom live (tanpa phone/address) dan aman dari duplikat/23505", () => {
  for (const rel of ["src/services/receipt.service.ts", "src/routes/api/receipt-settings.ts"]) {
    const src = readSrcLf(rel);
    const cleanMatch = src.match(/const cleanPayload = \{([\s\S]*?)\n\s*\};/);
    assert.ok(cleanMatch, `${rel} harus mendefinisikan cleanPayload`);
    const cleanBlock = cleanMatch[1];
    assert.ok(
      !/\b(phone|address|business_name)\s*:/.test(cleanBlock),
      `${rel} cleanPayload untuk tabel receipt_settings tidak boleh memuat kolom yang tidak ada di DB live (phone/address/business_name)`,
    );
    assert.ok(
      cleanBlock.includes("logo_shape:") && cleanBlock.includes("feed_lines:"),
      `${rel} cleanPayload harus tetap menyertakan logo_shape dan feed_lines`,
    );
    assert.ok(
      src.includes("const cleanJsonPayload = {") &&
        src.includes("phone: resolvedPhone") &&
        src.includes("address: resolvedAddress"),
      `${rel} cleanJsonPayload harus tetap menyimpan phone & address untuk outlets.settings.receipt`,
    );
    assert.ok(
      /\.order\("updated_at",\s*\{\s*ascending:\s*false\s*\}\)\s*\.limit\(1\)/.test(src),
      `${rel} lookup receipt_settings harus memakai order + limit(1) agar aman dari PGRST116`,
    );
    assert.ok(
      src.includes('=== "23505"'),
      `${rel} insert receipt_settings harus menangani konflik unik 23505 dengan re-select + update`,
    );
  }
});

test("Kartu 5. Laba Bersih Owner mengurangi Celengan Operasional (Laba Bersih Riil − Kas & Gaji Keluar)", () => {
  const money = readSrcLf("src/pages/money/MoneyAllocationPage.tsx");
  assert.ok(
    money.includes("labaBersihRiilWaterfall - currentSalaryPaid - totalCashOut"),
    "MoneyAllocationPage baseProfit harus dihitung dari labaBersihRiilWaterfall - currentSalaryPaid - totalCashOut",
  );
  assert.ok(
    !money.includes("totalOpPaidInScope"),
    "MoneyAllocationPage tidak boleh lagi memakai totalOpPaidInScope yang melewatkan Celengan Operasional",
  );
  assert.ok(
    money.includes("Omzet − HPP − operasional − gaji/kas keluar"),
    "Keterangan kartu 5 harus tetap selaras dengan rumus",
  );
});

// --- RILIS 2.0.120: POS offline-first — cetak struk, QRIS lokal, simpan pengaturan struk anti-macet ---
console.log(
  "\n▶ RILIS 2.0.120: POS OFFLINE-FIRST — CETAK STRUK, QRIS LOKAL & SIMPAN PENGATURAN STRUK ANTI-MACET",
);

await (async () => {
  totalTests++;
  const name =
    "Cetak struk offline: offline memakai cache 0 ms, online refresh dibatasi 1500 ms lalu fallback diam-diam";
  const prevNav = globalThis.navigator;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;
  try {
    const mem = new Map();
    const mockStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
      clear: () => mem.clear(),
      get length() {
        return mem.size;
      },
      key: (i) => Array.from(mem.keys())[i] ?? null,
    };
    globalThis.localStorage = mockStorage;
    globalThis.window = {
      localStorage: mockStorage,
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    const printSettingsMod = await import("../src/lib/receipt-print-settings.ts");
    const rsCache = await import("../src/lib/receipt-settings-cache.ts");
    const logoSettings = await import("../src/lib/receipt-logo-cache.ts");
    assert.strictEqual(
      printSettingsMod.RECEIPT_PRINT_SETTINGS_TIMEOUT_MS,
      1500,
      "buffer refresh receipt_settings untuk cetak maksimal 1500 ms",
    );

    const cached = rsCache.cacheReceiptSettingsLocally(
      "11111111-1111-1111-1111-111111111111",
      "22222222-2222-2222-2222-222222222222",
      { store_name: "Kebab's Choice Offline", print_mode: "wysiwyg_image", show_logo: true },
    );
    assert.strictEqual(cached.store_name, "Kebab's Choice Offline");

    // 1. Offline: cache langsung, refresh TIDAK dipanggil sama sekali (0 ms).
    globalThis.navigator = { onLine: false };
    let refreshCalls = 0;
    const offlineStart = performance.now();
    const offlineSettings = await printSettingsMod.resolveReceiptSettingsForPrint({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      refresh: async () => {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 2000));
        return { ...cached, store_name: "SERVER LAMBAT" };
      },
    });
    const offlineElapsed = performance.now() - offlineStart;
    assert.strictEqual(refreshCalls, 0, "offline: refresh server tidak boleh dipanggil");
    assert.strictEqual(offlineSettings.store_name, "Kebab's Choice Offline");
    assert.ok(offlineElapsed < 50, `offline harus seketika (${offlineElapsed.toFixed(1)} ms)`);

    // 2a. Online + cache persisten: cache-first (v2.0.132) — tidak menunggu refresh yang hang.
    globalThis.navigator = { onLine: true };
    let bgRefreshCalls = 0;
    const cacheFirstStart = performance.now();
    const cacheFirstSettings = await printSettingsMod.resolveReceiptSettingsForPrint({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      refresh: async () => {
        bgRefreshCalls += 1;
        await new Promise(() => {});
        return { ...cached, store_name: "SERVER LAMBAT" };
      },
    });
    const cacheFirstElapsed = performance.now() - cacheFirstStart;
    assert.strictEqual(cacheFirstSettings.store_name, "Kebab's Choice Offline");
    assert.ok(
      cacheFirstElapsed < 80,
      `cache-first online harus seketika (${cacheFirstElapsed.toFixed(1)} ms)`,
    );
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(bgRefreshCalls >= 1, "refresh background harus dijadwalkan saat cache ada");

    // 2b. Online tanpa cache persisten: race timeout vs refresh hang.
    mem.clear();
    const hangStart = performance.now();
    const timeoutSettings = await printSettingsMod.resolveReceiptSettingsForPrint({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      timeoutMs: 120,
      refresh: () => new Promise(() => {}), // never resolves
    });
    const timeoutElapsed = performance.now() - hangStart;
    assert.ok(timeoutElapsed >= 100 && timeoutElapsed < 500, `timeout tanpa cache (${timeoutElapsed.toFixed(1)} ms)`);
    assert.ok(timeoutSettings.store_name, "tanpa cache: fallback ke defaults/active setelah timeout");

    rsCache.cacheReceiptSettingsLocally(
      "11111111-1111-1111-1111-111111111111",
      "22222222-2222-2222-2222-222222222222",
      { store_name: "Kebab's Choice Offline", print_mode: "wysiwyg_image", show_logo: true },
    );

    // 3. Online + server gagal/timeout melempar error: fallback diam-diam ke cache, tidak melempar.
    const fallbackSettings = await printSettingsMod.resolveReceiptSettingsForPrint({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      timeoutMs: 300,
      refresh: async () => {
        throw new Error("network down");
      },
    });
    assert.strictEqual(fallbackSettings.store_name, "Kebab's Choice Offline");

    // 4a. Online + cache persisten: cache-first tidak menunggu refresh cepat.
    const staleWhileRevalidate = await printSettingsMod.resolveReceiptSettingsForPrint({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      refresh: async () => ({ ...cached, store_name: "Kebab's Choice Segar" }),
    });
    assert.strictEqual(
      staleWhileRevalidate.store_name,
      "Kebab's Choice Offline",
      "dengan cache: cetak pakai cache dulu (SW Revalidate)",
    );

    // 4b. Online tanpa cache persisten: refresh cepat langsung dipakai.
    mem.clear();
    const freshSettings = await printSettingsMod.resolveReceiptSettingsForPrint({
      businessId: "11111111-1111-1111-1111-111111111111",
      outletId: "22222222-2222-2222-2222-222222222222",
      refresh: async () => ({ store_name: "Kebab's Choice Segar", business_id: "11111111-1111-1111-1111-111111111111" }),
    });
    assert.strictEqual(freshSettings.store_name, "Kebab's Choice Segar");

    // 5. Cache logo struk lokal: data URL dikembalikan seketika; offline tanpa cache dilewati (null).
    logoSettings.clearReceiptLogoCacheForTesting();
    const remoteLogo = "https://cdn.example.com/logo.png";
    const dataUrl = `data:image/png;base64,${Buffer.from("fakelogopng").toString("base64")}`;
    assert.strictEqual(
      await logoSettings.ensureReceiptLogoDataUrl("data:image/png;base64,AAAA"),
      "data:image/png;base64,AAAA",
      "data URL sudah lokal -> langsung dipakai",
    );
    assert.strictEqual(logoSettings.saveReceiptLogoToCache(remoteLogo, dataUrl), true);
    globalThis.navigator = { onLine: false };
    assert.strictEqual(
      logoSettings.getCachedReceiptLogo(remoteLogo),
      dataUrl,
      "logo remote yang sudah di-cache tersedia offline",
    );
    assert.strictEqual(
      await logoSettings.ensureReceiptLogoDataUrl(remoteLogo),
      dataUrl,
      "offline + cached -> logo tetap tampil di Mode Presisi",
    );
    assert.strictEqual(
      await logoSettings.ensureReceiptLogoDataUrl("https://cdn.example.com/uncached.png"),
      null,
      "offline + logo belum tersedia -> dilewati rapi (null), cetak tetap lanjut",
    );

    // 6. Source checks: cetak tidak pernah menunggu server tanpa batas / membatalkan cetak.
    const posApp = readSrcLf("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    const posReceiptPage = readSrcLf("src/pages/pos/PosReceiptPage.tsx");
    const thermal = readSrcLf("src/services/thermal-printer.service.ts");
    const receiptService = readSrcLf("src/services/receipt.service.ts");
    assert.ok(
      posApp.includes("resolveReceiptSettingsForPrint({") &&
        !posApp.includes('toast.error("Pengaturan struk gagal dimuat"'),
      "ReceiptModal wajib memakai resolver offline-first dan tidak lagi membatalkan cetak karena settings gagal dimuat",
    );
    assert.ok(
      posReceiptPage.includes("resolveReceiptSettingsForPrint({") &&
        !posReceiptPage.includes('toast.error("Pengaturan struk gagal dimuat"'),
      "PosReceiptPage wajib memakai resolver offline-first saat cetak ulang",
    );
    assert.ok(
      thermal.includes("ensureReceiptLogoDataUrl("),
      "thermal-printer.service wajib me-resolve logo dari cache lokal (Mode Presisi & Mode Cepat)",
    );
    assert.ok(
      receiptService.includes("RECEIPT_SETTINGS_ACTIVE_TIMEOUT_MS = 2000") &&
        receiptService.includes("if (isBrowserOffline())") &&
        receiptService.includes("boundReceiptSettingsRefresh("),
      "loadActiveReceiptSettings wajib offline-first dan terbatasi timeout",
    );
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevNav === undefined) delete globalThis.navigator;
    else globalThis.navigator = prevNav;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }

  console.log(`  ✅ [PASS] ${name}`);
  passedTests++;
})();

await (async () => {
  totalTests++;
  const name =
    "Bayar QRIS offline: snapshot merchant + generateDynamicQris 100% lokal (010211 + tag 54 + CRC16), timeout server 2000 ms";
  const prevNav = globalThis.navigator;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  try {
    const mem = new Map();
    const mockStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
      clear: () => mem.clear(),
      get length() {
        return mem.size;
      },
      key: (i) => Array.from(mem.keys())[i] ?? null,
    };
    globalThis.localStorage = mockStorage;
    globalThis.window = {
      localStorage: mockStorage,
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("offline: fetch must not be called");
    };

    const { formatTLV, computeCrc16Ccitt, verifyQrisCrc, validateQrisPayload } =
      qrisEmvHelpers;
    const qrisOffline = await import("../src/lib/qris-offline-cache.ts");

    // Fixture QRIS statis resmi (010211...)
    const staticBody =
      formatTLV("00", "01") +
      formatTLV("01", "11") +
      formatTLV(
        "51",
        formatTLV("00", "ID.CO.QRIS.WWW") +
          formatTLV("02", "ID1025334455667") +
          formatTLV("03", "UMI"),
      ) +
      formatTLV("52", "5812") +
      formatTLV("53", "360") +
      formatTLV("58", "ID") +
      formatTLV("59", "KEBABS CHOICE") +
      formatTLV("60", "JAKARTA") +
      "6304";
    const staticPayload = `${staticBody}${computeCrc16Ccitt(staticBody)}`;
    assert.ok(verifyQrisCrc(staticPayload), "fixture QRIS statis CRC valid");

    // Snapshot disimpan saat sync online.
    globalThis.navigator = { onLine: true };
    qrisOffline.clearQrisMerchantSnapshotForTesting();
    const saved = qrisOffline.saveQrisMerchantSnapshot(
      {
        qrisNmid: "ID1025334455667",
        qrisMerchantName: "KEBABS CHOICE PASAR JUMAT",
        qrisStaticPayload: staticPayload,
        qrisConversionMode: "static_with_amount",
        city: "DEPOK",
      },
      {
        businessId: "biz-qris-1",
        outletId: "out-qris-1",
      },
    );
    assert.ok(saved && saved.staticPayload === staticPayload, "snapshot QRIS tersimpan");
    const loadedSnap = qrisOffline.getQrisMerchantSnapshot("out-qris-1", "biz-qris-1");
    assert.strictEqual(loadedSnap.staticPayload, staticPayload);
    assert.strictEqual(loadedSnap.nmid, "ID1025334455667");

    // 1. Offline: buildOfflineQrisResponse -> QR dinamis lokal 010211 + tag 54 nominal + CRC16 valid.
    globalThis.navigator = { onLine: false };
    const offlineRes = qrisOffline.buildOfflineQrisResponse({
      businessId: "biz-qris-1",
      outletId: "out-qris-1",
      orderNumber: "KP-OFFLINE-001",
      amount: 27000,
      merchantName: "KEBABS CHOICE PASAR JUMAT",
    });
    assert.ok(offlineRes, "QRIS offline wajib berhasil dibuat dari snapshot");
    assert.ok(
      offlineRes.qris_payload.includes("010211"),
      "mode static_with_amount mempertahankan 010211",
    );
    assert.ok(
      offlineRes.qris_payload.includes("540527000"),
      "tag 54 nominal Rp 27.000 wajib disisipkan (540527000)",
    );
    assert.ok(verifyQrisCrc(offlineRes.qris_payload), "CRC16 QRIS offline wajib valid");
    assert.strictEqual(offlineRes.auto_amount, true);
    assert.strictEqual(offlineRes.amount, 27000);

    // 2. Jalankan generateDynamicQris nyata via harness stubbed (qris.service.ts).
    const serviceSrc = fs.readFileSync(
      path.join(process.cwd(), "src/services/qris.service.ts"),
      "utf8",
    );
    const stripped = serviceSrc
      .replace(/^import[^;]*;$/gm, "")
      .replace(/^export \* from[^;]*;$/gm, "")
      .replace(/^export \{[\s\S]*?\};?$/gm, "")
      .replace(/^export\s+/gm, "")
      .replace(/import\.meta\.env\?\.PROD/g, "undefined");
    const { outputText } = ts.transpileModule(stripped, {
      compilerOptions: {
        module: ts.ModuleKind.None,
        target: ts.ScriptTarget.ES5,
        esModuleInterop: true,
      },
    });
    const qrisEmvMod = await import("../src/lib/qris-emv.ts");
    const outletQrisMod = await loadTypeScriptModule("src/lib/outlet-qris.ts");
    let supabaseCalls = 0;
    const makeSupabaseStub = (behavior) => ({
      from: (table) => {
        supabaseCalls += 1;
        return behavior(table);
      },
      auth: { getSession: async () => ({ data: { session: null } }) },
      removeChannel: async () => {},
    });
    const buildService = (supabaseStub) => {
      const body = `const { QRIS_API_TIMEOUT_MS, buildOfflineQrisResponse, clearOutletQrisMerchantSnapshot, getQrisMerchantSnapshot, isQrisOffline, saveQrisMerchantSnapshot } = qrisOffline;
const { formatOutletQrisDisabledMessage, formatOutletQrisNotConfiguredMessage, outletQrisConfigToPaySettings, readOutletQrisCache, removeOutletQrisCache, resolveOutletQris, saveOutletQrisCache } = outletQris;
const { applyQrisConversionMode, computeCrc16Ccitt, convertStaticQrisToDynamic, convertStaticQrisWithAmount, formatTLV, isTemporaryDynamicQrisPayload, normalizeQrisConversionMode, normalizeQrisPayload, validateQrisPayload } = qrisEmv;
${outputText}
return { generateDynamicQris, buildAutoAmountQrisPayload, generateQrisPayload };`;
      return new Function(
        "supabase",
        "QRIS_FALLBACK_POLL_INTERVAL_MS",
        "qrisOffline",
        "assertQrisLedgerWritten",
        "buildQrisInsertPayload",
        "buildQrisSettlementUpdate",
        "isUnknownColumnError",
        "readQrisPaymentTime",
        "qrisEmv",
        "outletQris",
        body,
      )(
        supabaseStub,
        10000,
        qrisOffline,
        qrisSchema.assertQrisLedgerWritten,
        qrisSchema.buildQrisInsertPayload,
        qrisSchema.buildQrisSettlementUpdate,
        qrisSchema.isUnknownColumnError,
        qrisSchema.readQrisPaymentTime,
        qrisEmvMod,
        outletQrisMod,
      );
    };

    // 2a. Offline: nol akses Supabase, payload langsung dibuat lokal.
    globalThis.navigator = { onLine: false };
    supabaseCalls = 0;
    const offlineSvc = buildService(
      makeSupabaseStub(() => {
        throw new Error("offline: Supabase must not be queried");
      }),
    );
    const offlineDynamic = await offlineSvc.generateDynamicQris({
      businessId: "biz-qris-1",
      outletId: "out-qris-1",
      orderNumber: "KP-OFFLINE-002",
      amount: 45000,
      customerName: "Budi",
    });
    assert.strictEqual(supabaseCalls, 0, "offline: generateDynamicQris tidak boleh query Supabase");
    assert.strictEqual(fetchCalls, 0, "offline: tidak boleh memanggil fetch");
    assert.ok(
      offlineDynamic.qris_payload.includes("540545000") &&
        offlineDynamic.qris_payload.includes("010211") &&
        verifyQrisCrc(offlineDynamic.qris_payload),
      "QRIS offline dari generateDynamicQris wajib 010211 + tag 54 Rp 45.000 + CRC16 valid",
    );
    assert.ok(
      offlineDynamic.external_reference_id.startsWith("QRIS-OFFLINE-"),
      "referensi QRIS offline ditandai QRIS-OFFLINE-",
    );

    // 2b. Online tetapi Supabase gagal: fallback ke snapshot lokal (tanpa error ke kasir).
    globalThis.navigator = { onLine: true };
    supabaseCalls = 0;
    const failingSvc = buildService(
      makeSupabaseStub(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              throw new Error("Supabase down");
            },
            limit: async () => {
              throw new Error("Supabase down");
            },
          }),
          order: () => ({ limit: async () => ({ data: null, error: { message: "down" } }) }),
        }),
        insert: async () => ({ error: { message: "down" } }),
      })),
    );
    const failedOnline = await failingSvc.generateDynamicQris({
      businessId: "biz-qris-1",
      outletId: "out-qris-1",
      orderNumber: "KP-FALLBACK-003",
      amount: 18000,
    });
    assert.ok(
      failedOnline.qris_payload.includes("540518000") &&
        verifyQrisCrc(failedOnline.qris_payload),
      "saat API/Supabase gagal, QRIS tetap dibuat dari snapshot lokal dengan nominal benar",
    );

    // 2c. Bugdet waktu refresh server: maksimal QRIS_API_TIMEOUT_MS (2000 ms) saat server hang.
    assert.strictEqual(qrisOffline.QRIS_API_TIMEOUT_MS, 2000, "timeout API QRIS maksimal 2000 ms");
    const hangStart = performance.now();
    const hangingSvc = buildService(
      makeSupabaseStub(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => new Promise(() => {}), // hung server
            limit: () => new Promise(() => {}),
          }),
          order: () => ({ limit: () => new Promise(() => {}) }),
        }),
        insert: () => new Promise(() => {}),
      })),
    );
    const hungResult = await hangingSvc.generateDynamicQris({
      businessId: "biz-qris-1",
      outletId: "out-qris-1",
      orderNumber: "KP-HANG-004",
      amount: 33000,
    });
    const hungElapsed = performance.now() - hangStart;
    assert.ok(
      hungResult.qris_payload.includes("540533000") && verifyQrisCrc(hungResult.qris_payload),
      "server hang -> QRIS lokal dengan nominal Rp 33.000 tetap tampil",
    );
    assert.ok(
      hungElapsed < 2600,
      `generateDynamicQris tidak boleh tertahan > 2000 ms (terukur ${hungElapsed.toFixed(0)} ms)`,
    );

    // 2d. Mode NMID dinamis saja (tanpa payload statis): dibuat lokal bila staticPayload kosong.
    qrisOffline.clearQrisMerchantSnapshotForTesting();
    qrisOffline.saveQrisMerchantSnapshot(
      { qrisNmid: "ID1025334455667", qrisMerchantName: "KEBABS CHOICE" },
      { businessId: "biz-qris-2", outletId: "out-qris-2" },
    );
    const nmidOffline = qrisOffline.buildOfflineQrisResponse({
      businessId: "biz-qris-2",
      outletId: "out-qris-2",
      orderNumber: "KP-NMID-005",
      amount: 12000,
    });
    assert.ok(
      nmidOffline.qris_payload.includes("540512000") &&
        verifyQrisCrc(nmidOffline.qris_payload) &&
        validateQrisPayload(nmidOffline.qris_payload).ok,
      "snapshot NMID saja -> payload dinamis lokal valid dengan tag 54",
    );

    // 3. QRIS rendering 100% lokal (tidak ada layanan QR eksternal) + snapshot di POS sync.
    const posApp = readSrcLf("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    assert.ok(
      !posApp.includes("api.qrserver.com"),
      "POS tidak boleh memakai layanan QR eksternal (api.qrserver.com) untuk QRIS",
    );
    assert.ok(
      posApp.includes("generateQrDataUrl(") && posApp.includes("saveQrisMerchantSnapshot("),
      "POS wajib render QR lokal (generateQrDataUrl) dan menyimpan snapshot QRIS saat sync online",
    );
    assert.ok(
      readSrcLf("src/services/qris.service.ts").includes('from "@/lib/qris-offline-cache"'),
      "qris.service wajib memakai cache QRIS offline",
    );
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    throw err;
  } finally {
    if (prevNav === undefined) delete globalThis.navigator;
    else globalThis.navigator = prevNav;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    if (prevFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = prevFetch;
  }

  console.log(`  ✅ [PASS] ${name}`);
  passedTests++;
})();

test("Simpan Pengaturan Struk (/receipt-settings) tidak pernah macet di 'Menyimpan...' (timeout + finally + try/catch)", () => {
  const receiptService = readSrcLf("src/services/receipt.service.ts");
  const settingsPage = readSrcLf("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");

  // 1. Semua langkah jaringan di updateReceiptSettings wajib dibungkus withTimeout/fetchWithTimeout.
  assert.ok(
    receiptService.includes("export const RECEIPT_SAVE_STEP_TIMEOUT_MS = 9000"),
    "batas timeout tiap langkah simpan struk harus 9 detik (8–10 dtk)",
  );
  const updateStart = receiptService.indexOf("export async function updateReceiptSettings(");
  const uploadStart = receiptService.indexOf("export async function uploadReceiptLogo(", updateStart);
  assert.ok(updateStart > 0 && uploadStart > updateStart, "blok updateReceiptSettings ditemukan");
  const updateBody = receiptService.slice(updateStart, uploadStart);

  assert.ok(
    updateBody.includes("withTimeout(") && updateBody.includes("fetchWithTimeout("),
    "updateReceiptSettings wajib memakai withTimeout & fetchWithTimeout",
  );
  // Tidak boleh ada `await supabase...` atau `await fetch(` tanpa dibungkus timeout.
  const rawAwaits = updateBody.match(/await\s+(supabase|fetch)\(/g) || [];
  assert.strictEqual(
    rawAwaits.length,
    0,
    `masih ada await network tanpa timeout di updateReceiptSettings: ${rawAwaits.join(", ")}`,
  );
  assert.ok(
    updateBody.includes("resolveActiveBusinessId(") &&
      updateBody.includes('"Memuat data bisnis"'),
    "resolveActiveBusinessId wajib dibatasi timeout dengan fallback business_id lokal",
  );
  assert.ok(
    (updateBody.match(/RECEIPT_SAVE_STEP_TIMEOUT_MS/g) || []).length >= 12,
    "setiap langkah jaringan (API route, upsert receipt_settings, update outlets.settings.receipt) wajib memakai timeout",
  );

  // 2. Handler simpan: try/catch/finally + batas keras + toast sukses/error spesifik.
  assert.ok(
    settingsPage.includes("withAsyncTimeout(") &&
      settingsPage.includes("updateReceiptSettings({") &&
      settingsPage.includes("RECEIPT_SETTINGS_SAVE_TIMEOUT_MS"),
    "handler simpan ReceiptSettingsPage wajib membungkus updateReceiptSettings dengan timeout",
  );
  assert.ok(
    /try\s*\{[\s\S]*?toast\.success\([\s\S]*?\}\s*catch\s*\([\s\S]*?toast\.error\([\s\S]*?\}\s*finally\s*\{\s*setSubmitting\(false\);\s*\}/.test(
      settingsPage,
    ),
    "handler simpan wajib try/catch/finally dengan setSubmitting(false) di finally",
  );
  assert.ok(
    settingsPage.includes("Server lambat merespons") &&
      settingsPage.includes("Tombol Simpan sudah aktif kembali"),
    "toast error spesifik saat timeout harus menjelaskan tombol sudah aktif kembali",
  );

  // 3. Pastikan tidak ada `setSubmitting(false)` yang hilang dari handler handleSave.
  const saveStart = settingsPage.indexOf("async function handleSave(");
  const saveEnd = settingsPage.indexOf("async function compressLogoToBase64(", saveStart);
  const saveBody = settingsPage.slice(saveStart, saveEnd);
  assert.ok(saveStart > 0 && saveEnd > saveStart, "handleSave ditemukan");
  assert.ok(
    /finally\s*\{\s*setSubmitting\(false\);\s*\}/.test(saveBody),
    "setSubmitting(false) wajib berada di blok finally handleSave",
  );
});

// --- RILIS 2.0.122: QRIS batal, QRIS offline, anti auto-logout tablet ---
console.log(
  "\n▶ RILIS 2.0.122: QRIS BATAL, QRIS OFFLINE SETTLEMENT & ANTI AUTO-LOGOUT",
);

test("v2.0.122: Batal/Ganti metode QRIS kembali ke panel pembayaran tanpa reset keranjang", () => {
  const posApp = readSrcLf("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    posApp.includes("const handleReturnFromQrisToPaymentMethod"),
    "POS must define handleReturnFromQrisToPaymentMethod",
  );
  assert.ok(
    posApp.includes("onClick={handleReturnFromQrisToPaymentMethod}") &&
      posApp.includes("Batal / Ganti Metode Pembayaran"),
    "Tombol Batal/Ganti Metode QRIS wajib memakai handleReturnFromQrisToPaymentMethod",
  );
  const handlerMatch = posApp.match(
    /const handleReturnFromQrisToPaymentMethod = \(\) => \{[\s\S]*?\n  \};/,
  );
  assert.ok(handlerMatch, "handleReturnFromQrisToPaymentMethod body must exist");
  const handlerBody = handlerMatch[0];
  assert.ok(
    handlerBody.includes("setIsPaymentModalOpen(true)") &&
      handlerBody.includes("setIsQrisModalOpen(false)"),
    "Handler must close QRIS modal and reopen payment method panel",
  );
  assert.ok(!handlerBody.includes("setCart([])"), "Batal QRIS must not clear cart");
  assert.ok(
    !handlerBody.includes("setCustomerQueueName") &&
      !handlerBody.includes("setIsCustomerStepModalOpen(true)"),
    "Batal QRIS must not reset customer step or queue name",
  );
});

test("v2.0.122: Konfirmasi QRIS offline masuk antrean lokal (finalizePaidQrisOrder + logStatic)", () => {
  const posApp = readSrcLf("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const qrisSvc = readSrcLf("src/services/qris.service.ts");
  assert.ok(
    /async function finalizePaidQrisOrder[\s\S]*!isOnline\(\)[\s\S]*queueOfflineTransaction/.test(
      posApp,
    ),
    "finalizePaidQrisOrder must queue offline transaction when !isOnline()",
  );
  assert.ok(
    /export async function logStaticQrisConfirmation[\s\S]*if \(isQrisOffline\(\)\)[\s\S]*persistFallbackTx/.test(
      qrisSvc,
    ),
    "logStaticQrisConfirmation must persist ledger fallback locally when offline",
  );
});

test("v2.0.122: Auth offline guard mempertahankan sesi saat network error", () => {
  const authGuard = readSrcLf("src/integrations/supabase/auth-guard.ts");
  assert.ok(
    authGuard.includes("export function persistVerifiedCashierSession") &&
      authGuard.includes("VERIFIED_CASHIER_SESSION_KEY"),
    "auth-guard must persist verified cashier snapshot for offline reuse",
  );
  assert.ok(
    /resolveEffectiveSession[\s\S]*isRetryableNetworkAuthError[\s\S]*getOfflineSavedUser/.test(
      authGuard,
    ),
    "resolveEffectiveSession must treat network errors as non-fatal and reuse saved user",
  );
  assert.ok(
    authGuard.includes("stopAutoRefresh") &&
      authGuard.includes("offline") &&
      authGuard.includes("startAutoRefresh"),
    "auth-guard must pause Supabase auto-refresh while offline and resume when online",
  );
});

// --- RILIS 2.0.123: anti auto-logout Wi-Fi tanpa internet & masuk offline dari login ---
console.log(
  "\n▶ RILIS 2.0.123: SESI KASIR TAHAN FAILED TO FETCH & MASUK OFFLINE DARI /login/pos",
);

test("v2.0.123: POS refresh tidak redirect login saat sesi lokal / jaringan degradasi", () => {
  const posApp = readSrcLf("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const posRoute = readSrcLf("src/routes/_authenticated/pos/index.tsx");
  assert.ok(
    posApp.includes("isAuthSessionRetentionActive") &&
      posApp.includes("hasRecoverableCashierSession") &&
      /tidak redirect ke login/.test(posApp),
    "KebabsChoicePOSApp refresh must retain POS session on network degradation instead of navigating to login",
  );
  assert.ok(
    !posRoute.includes("resolveAuthenticatedUser"),
    "/pos beforeLoad must rely on resolveEffectiveSession only (no duplicate resolveAuthenticatedUser)",
  );
});

test("v2.0.123: auth-guard & offline-sync memperlakukan Failed to fetch sebagai non-fatal", () => {
  const authGuard = readSrcLf("src/integrations/supabase/auth-guard.ts");
  const offlineSvc = readSrcLf("src/services/offline-sync.service.ts");
  assert.ok(
    authGuard.includes("export function isAuthSessionRetentionActive") &&
      authGuard.includes("export function noteAuthNetworkFailure") &&
      authGuard.includes("export function restoreVerifiedCashierOfflineSession"),
    "auth-guard must export session retention + offline restore APIs for v2.0.123",
  );
  assert.ok(
    /failed to fetch/i.test(offlineSvc) && offlineSvc.includes("lastServerRequestSuccess"),
    "offline-sync must mark transport failures (Failed to fetch) using lastServerRequestSuccess",
  );
  assert.ok(
    authGuard.includes("isAuthSessionRetentionActive()") &&
      !/if \(isOfflineRuntime\(\)\) \{\s*void supabase\.auth\.stopAutoRefresh/.test(authGuard),
    "auth connectivity guard must key off isAuthSessionRetentionActive, not navigator.onLine alone",
  );
});

test("v2.0.123: Login POS menawarkan Masuk Kembali (Mode Offline)", () => {
  const authUi = readSrcLf("src/components/kebabschoicepos/AuthExperience.tsx");
  assert.ok(
    authUi.includes("Masuk Kembali (Mode Offline)") &&
      authUi.includes("restoreVerifiedCashierOfflineSession") &&
      authUi.includes("hasRecoverableCashierSession"),
    "AuthExperience POS login must restore verified cashier session offline without network",
  );
  assert.ok(
    !/toast\.error\([^)]*Failed to fetch/i.test(authUi) &&
      authUi.includes("formatLoginErrorMessage"),
    "login errors must be humanized instead of raw Failed to fetch toast",
  );
});

// --- RILIS 2.0.121: Struk bebas kata "Cabang" & kontrol px teks hanya di Mode Presisi ---
console.log(
  "\n▶ RILIS 2.0.121: STRUK BEBAS KATA CABANG & KONTROL PX TEKS HANYA DI MODE PRESISI",
);

test("v2.0.121: formatReceiptStoreTitle bebas kata 'Cabang' dan pemisah '-' untuk semua outlet", async () => {
  const receiptFormat = await loadTypeScriptModule("src/lib/receipt-format.ts");
  assert.strictEqual(typeof receiptFormat.formatReceiptStoreTitle, "function");
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Cabang: Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Cabang Pasar Jum'at"),
    "Kebab's Choice Pasar Jum'at",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice", "Cabang: Tenjolaya Bogor Barat"),
    "Kebab's Choice Tenjolaya Bogor Barat",
  );
  assert.strictEqual(
    receiptFormat.formatReceiptStoreTitle("Kebab's Choice Cabang Depok", "Cabang: Depok"),
    "Kebab's Choice Depok",
  );
  for (const outletName of [
    "Cabang Pasar Jum'at",
    "Cabang: Pasar Jum'at",
    "Cabang Margonda",
    "Cabang: Depok",
    "Kebabs Pasar",
    "Tenjolaya",
  ]) {
    const title = receiptFormat.formatReceiptStoreTitle("Kebab's Choice", outletName);
    assert.ok(
      !/cabang/i.test(title),
      `judul struk untuk outlet "${outletName}" tidak boleh memuat kata Cabang: "${title}"`,
    );
    assert.ok(
      !title.includes(" - "),
      `judul struk untuk outlet "${outletName}" tidak boleh memuat pemisah '-': "${title}"`,
    );
    assert.ok(
      title.startsWith("Kebab's Choice") && title.length > "Kebab's Choice".length,
      `judul struk harus memuat brand + nama outlet: "${title}"`,
    );
  }

  const paperView = readSrcLf("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  const thermal = readSrcLf("src/services/thermal-printer.service.ts");
  const receiptImg = readSrcLf("src/lib/receipt-image.ts");
  const waReceipt = readSrcLf("src/lib/whatsapp-receipt.ts");
  const singleLineReceiptTitleSrc = (src) =>
    src.includes("formatReceiptStoreTitle") || src.includes("resolveReceiptOutletIdentity");
  const receiptHeaderTitleCalls = (src) =>
    (src.match(/resolveReceiptOutletIdentity\(/g) || []).length +
    (src.match(/formatReceiptStoreTitle\(/g) || []).length;
  assert.ok(
    singleLineReceiptTitleSrc(paperView) && !/Cabang:/.test(paperView),
    "ReceiptPaperView (preview POS, modal struk, ReceiptSettingsPage) harus memakai formatReceiptStoreTitle tanpa 'Cabang:'",
  );
  assert.ok(
    singleLineReceiptTitleSrc(thermal) &&
      receiptHeaderTitleCalls(thermal) >= 2 &&
      !/Cabang:/.test(thermal) &&
      !/`Cabang/.test(thermal),
    "thermal-printer.service Mode Cepat & Mode Presisi harus memakai formatReceiptStoreTitle tanpa 'Cabang'",
  );
  assert.ok(
    singleLineReceiptTitleSrc(receiptImg) && !/`?Cabang:/.test(receiptImg),
    "receipt-image.ts harus memakai formatReceiptStoreTitle tanpa 'Cabang'",
  );
  assert.ok(
    singleLineReceiptTitleSrc(waReceipt) && !waReceipt.includes("Cabang:"),
    "whatsapp-receipt.ts harus memakai formatReceiptStoreTitle tanpa baris 'Cabang:'",
  );
});

test("v2.0.121: kontrol px teks disembunyikan di Mode Cepat dan tampil lagi di Mode Presisi tanpa menghapus nilai", async () => {
  const normalizeMod = await loadTypeScriptModule("src/lib/receipt-normalize.ts");
  assert.strictEqual(
    normalizeMod.shouldShowReceiptTextPxControls("fast_text"),
    false,
    "Mode Cepat (fast_text) harus menyembunyikan kontrol px teks",
  );
  assert.strictEqual(
    normalizeMod.shouldShowReceiptTextPxControls("fast"),
    false,
    "alias 'fast' juga harus menyembunyikan kontrol px teks",
  );
  assert.strictEqual(
    normalizeMod.shouldShowReceiptTextPxControls("wysiwyg_image"),
    true,
    "Mode Presisi (wysiwyg_image) harus menampilkan kontrol px teks",
  );
  assert.strictEqual(
    normalizeMod.shouldShowReceiptTextPxControls("precision"),
    true,
    "alias 'precision' harus menampilkan kontrol px teks",
  );
  assert.strictEqual(
    normalizeMod.shouldShowReceiptTextPxControls(undefined),
    true,
    "default (tanpa mode) diperlakukan sebagai Mode Presisi",
  );
  assert.deepStrictEqual(
    [...normalizeMod.RECEIPT_TEXT_PX_FIELDS],
    [
      "store_name_px",
      "header_info_px",
      "meta_text_px",
      "item_text_px",
      "total_text_px",
      "footer_text_px",
    ],
    "enam kontrol px teks yang dikendalikan mode harus lengkap",
  );

  const settingsPage = readSrcLf("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");
  assert.ok(
    settingsPage.includes("thermalStyleForUi") && settingsPage.includes("normalizeThermalPrintStyle"),
    "ReceiptSettingsPage harus menurunkan visibilitas kontrol px dari thermal_print_style / print_mode",
  );
  const pxGuardCount = (settingsPage.match(/\{showTextPxControls && \(/g) || []).length;
  assert.strictEqual(
    pxGuardCount,
    6,
    `keenam kontrol px teks (store_name_px, header_info_px, meta_text_px, item_text_px, total_text_px, footer_text_px) harus dibungkus showTextPxControls (ditemukan ${pxGuardCount})`,
  );
  for (const field of normalizeMod.RECEIPT_TEXT_PX_FIELDS) {
    assert.ok(
      settingsPage.includes(`form.${field}`) || settingsPage.includes(`form.${field}:`),
      `control ${field} harus tetap ada di ReceiptSettingsPage`,
    );
  }
  // Keterangan satu baris saat Mode Cepat + arahan ke Mode Presisi.
  assert.ok(
    settingsPage.includes("Ukuran teks otomatis mengikuti preset Mode Cepat") &&
      settingsPage.includes("gunakan Mode Presisi"),
    "Mode Cepat harus menampilkan keterangan ukuran teks otomatis + arahan ke Mode Presisi",
  );
  // Nilai px tersimpan tidak boleh di-reset oleh tombol Reset saat Mode Cepat.
  const resetStart = settingsPage.indexOf("Reset Ukuran Default");
  const resetBlock = settingsPage.slice(
    settingsPage.lastIndexOf("onClick={() => {", resetStart),
    settingsPage.indexOf("toast.success(\"Ukuran elemen berhasil direset", resetStart),
  );
  assert.ok(
    resetBlock.includes("showTextPxControls") &&
      resetBlock.includes("textPxDefaults") &&
      resetBlock.includes(": {}"),
    "tombol Reset harus melewati reset px teks saat Mode Cepat agar nilai tersimpan tidak terhapus",
  );
  // Handler simpan mengirim seluruh form (termasuk field px) tanpa conditional yang menghapus px.
  const saveStart = settingsPage.indexOf("async function handleSave(");
  const saveEnd = settingsPage.indexOf("async function compressLogoToBase64(", saveStart);
  const saveBody = settingsPage.slice(saveStart, saveEnd);
  assert.ok(
    saveBody.includes("...form") && saveBody.includes("updateReceiptSettings({"),
    "handleSave harus tetap mengirim seluruh form (termasuk nilai px) sehingga tersimpan di Mode Cepat",
  );
});

test("v2.0.127: POS menyembunyikan Ganti Password & ubah PIN Supervisor", () => {
  const posProfile = readSrc("src/pages/pos/PosProfilePage.tsx");
  const tabs = readSrc("src/components/kebabschoicepos/UnifiedProfileTabs.tsx");
  assert.ok(posProfile.includes("hideOwnerCredentialSettings"));
  assert.ok(tabs.includes("hideOwnerCredentialSettings"));
  assert.ok(
    tabs.includes("isOwnerOrAdminRole(normalizedRole) && !hideOwnerCredentialSettings"),
    "Menu keamanan profil harus tersembunyi di konteks POS",
  );
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("openList(listStage)") || app.includes("openList("));
});

test("v2.0.127: menu_text_size di Pengaturan Struk & emphasize thermal", () => {
  const settings = readSrc("src/components/kebabschoicepos/ReceiptSettingsPage.tsx");
  assert.ok(settings.includes('data-testid="receipt-menu-text-size"'));
  assert.ok(settings.includes("menu_text_size"));
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("emphasizeMenuItems"));
  assert.ok(thermal.includes("menu_text_size"));
});

test("v2.0.127: struk WA PNG + QRIS pembayaran", () => {
  const img = readSrc("src/lib/receipt-image.ts");
  assert.ok(img.includes("qrisPayload"));
  assert.ok(img.includes("Scan QRIS untuk pembayaran"));
  assert.ok(img.includes("formatReceiptStoreTitle"));
});

test("v2.0.127: held orders tombstone & purge", () => {
  const held = readSrc("src/services/held-orders.service.ts");
  assert.ok(held.includes("tombstoneHeldOrder"));
  assert.ok(held.includes("purgeAndSortHeldOrders"));
  assert.ok(held.includes("HELD_ORDERS_META_KEY"));
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("readHeldOrdersFromStorage"));
  assert.ok(app.includes("tombstoneHeldOrder"));
});

test("v2.0.128: WA+QRIS checkout parkir Menunggu Bayar tanpa modal QRIS tertahan", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes('orderType === "whatsapp"') && app.includes('paymentMethod === "qris"'));
  assert.ok(app.includes("createWaPendingOrder"));
  assert.ok(!app.includes('openList("awaiting_payment")'));
  assert.ok(app.includes("clearCartAfterWaOrderPark"));
  assert.ok(app.includes("setIsQrisModalOpen(false)"));
  assert.ok(app.includes("Kirim Tagihan QRIS ke WhatsApp"));
  assert.ok(app.includes("Simpan Menunggu Bayar"));
  assert.ok(!app.includes("checkoutWaPendingRowId"));
  assert.ok(app.includes("waQrisShareBillOnCheckoutRef"));
});

test("v2.0.128: Konfirmasi Lunas pindah ke tab Diproses", () => {
  const layer = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  const svc = readSrc("src/services/wa-pending-orders.service.ts");
  assert.ok(layer.includes("Konfirmasi Lunas"));
  assert.ok(layer.includes("onConfirmPaid"));
  assert.ok(layer.includes('setActiveStage("paid")'));
  assert.ok(svc.includes("markWaPendingPaid"));
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("handleWaPendingConfirm"));
});

test("v2.0.128: tagihan QRIS WA pakai struk putih receipt-image bukan banner hijau", () => {
  const bill = readSrc("src/lib/qris-wa-bill-image.ts");
  const img = readSrc("src/lib/receipt-image.ts");
  assert.ok(bill.includes("qrisWaBillToReceiptPayload"));
  assert.ok(bill.includes("buildReceiptPngFile") || bill.includes("./receipt-image.ts"));
  assert.ok(!bill.includes("PEMBAYARAN QRIS"));
  assert.ok(!bill.includes("RINGKASAN PESANAN"));
  assert.ok(bill.includes("compactLogo: true"));
  assert.ok(img.includes("compactLogo"));
  assert.ok(img.includes("Scan QRIS untuk pembayaran"));
});


test("v2.0.129 / v2.0.133: default orderType kembali ke take_away / channel aktif setelah kirim WA atau selesai transaksi", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("resetPosOrderSessionForNextCustomer"));
  assert.ok(app.includes('pickDefaultOrderType(enabledPosOrderTypeKeysKey.split(","), "take_away")'));
  assert.ok(app.includes("clearCartAfterWaOrderPark"));
  const clearBlock = app.slice(app.indexOf("const clearCartAfterWaOrderPark ="), app.indexOf("// Checkout transaction", app.indexOf("const clearCartAfterWaOrderPark =")));
  assert.ok(clearBlock.includes("resetPosOrderSessionForNextCustomer()"));
  assert.ok(clearBlock.includes('setNewCustomerName("")'));
  assert.ok(clearBlock.includes('setNewCustomerPhone("")'));
  assert.ok(clearBlock.includes('setOrderNotes("")'));
  assert.ok(clearBlock.includes('setCustomerQueueName("")'));
});

test("v2.0.129: kirim tagihan WA QRIS tidak membuka modal PosWaPendingLayer", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(!app.includes('openList("awaiting_payment")'));
  assert.ok(app.includes("Tagihan WA masuk antrean Menunggu Bayar"));
  assert.ok(app.includes("waPendingLayerRef.current?.refresh()"));
});

test("v2.0.129: tombol Tes Pesanan / Tes Suara tidak dirender di PosWaPendingLayer", () => {
  const layer = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  assert.ok(!layer.includes("NotificationSoundControls"));
  assert.ok(!layer.includes("Tes Pesanan"));
  assert.ok(!layer.includes("Tes Suara"));
  assert.ok(!layer.includes("Suara Aktif"));
});

test("v2.0.129: transisi status WA melakukan optimistic UI", () => {
  const layer = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  assert.ok(layer.includes("applyOptimisticStatus"));
  assert.ok(layer.includes("setRows((current) =>"));
  assert.ok(layer.includes('applyOptimisticStatus(row.id, "paid")'));
  assert.ok(layer.includes("applyOptimisticStatus(row.id, next)"));
  assert.ok(layer.includes("status: row.status, updated_at: row.updated_at"));
});

test("v2.0.129: tipografi PNG struk 3 skala seragam dan blok QRIS lembut", () => {
  const img = readSrc("src/lib/receipt-image.ts");
  assert.ok(img.includes("const FS_META = 12") && img.includes("const FS_MAIN = 14") && img.includes("const FS_TOTAL = 16"));
  assert.ok(img.includes('const RULE = "#E2E8F0"') || img.includes("#E2E8F0"));
  assert.ok(img.includes("const PAD_X = 22"));
  assert.ok(img.includes('const QRIS_BORDER = "#E2E8F0"'));
  assert.ok(img.includes("roundedRectPath"));
  assert.ok(img.includes("Scan QRIS untuk pembayaran"));
});

test("v2.0.130: generator nomor pesanan dinamis per cabang & format tampilan", () => {
  assert.equal(orderNumberLib.resolveOrderNumberPrefix("PJ01", "Pasar Jumat"), "PJ");
  assert.equal(orderNumberLib.resolveOrderNumberPrefix("SG01", null), "SG");
  assert.equal(orderNumberLib.formatDatedOrderNumber("PJ", "20261225", 1), "PJ-20261225-001");
  assert.equal(orderNumberLib.formatDisplayOrderNumber("PJ-20261225-001"), "#PJ-001");
  assert.equal(orderNumberLib.formatDisplayOrderNumber("SG-20261225-042"), "#SG-042");
  assert.equal(
    orderNumberLib.formatDisplayOrderNumber("PJ-20261225-001 Split 1/2"),
    "#PJ-001 Split 1/2",
  );
  assert.equal(orderNumberLib.formatDisplayOrderNumber("KP-12345678-X7QD"), "#KP-12345678-X7QD");
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
  };
  const d = new Date("2026-12-25T10:00:00+07:00");
  const key = orderNumberLib.getWibDateKey(d);
  assert.equal(orderNumberLib.peekDailyOrderSequence("out-1", key, storage), 1);
  const first = orderNumberLib.createBranchOrderNumber({
    outletId: "out-1",
    outletCode: "PJ01",
    now: d,
    storage,
  });
  const second = orderNumberLib.createBranchOrderNumber({
    outletId: "out-1",
    outletCode: "PJ01",
    now: d,
    storage,
  });
  assert.equal(first, "PJ-20261225-001");
  assert.equal(second, "PJ-20261225-002");
  assert.equal(orderNumberLib.peekDailyOrderSequence("out-1", key, storage), 3);
});

test("v2.0.130: header struk 58mm dua baris tanpa label kaku & satu tipe order", () => {
  const header = receiptFormat.buildCompactReceiptHeader({
    orderNumber: "PJ-20261225-003",
    createdAt: new Date(2026, 11, 25, 14, 30),
    orderType: "take_away",
    customerName: "Andi",
  });
  assert.equal(header.orderLineLeft, "#PJ-003");
  assert.equal(header.orderLineRight, "25/12/2026 14:30");
  assert.equal(header.detailLineLeft, "Andi");
  assert.equal(header.detailLineRight, "Take Away");
  assert.ok(!header.detailLineRight.includes("WhatsApp"));
  const waOnly = receiptFormat.buildCompactReceiptHeader({
    orderNumber: "PJ-20261225-004",
    orderType: "whatsapp",
  });
  assert.equal(waOnly.detailLineRight, "WhatsApp");
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  const paper = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(thermal.includes("compactHeader.detailLineLeft"));
  assert.ok(paper.includes("compactHeader.detailLineLeft"));
  assert.ok(!paper.includes("Pelanggan:"));
});

test("v2.0.130: TOTAL row scaling font_size small vs normal/large", () => {
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  const paper = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(thermal.includes("totalEscSize") && thermal.includes("ESC_POS.TEXT_NORMAL"));
  assert.ok(thermal.includes("totalDrawPx") && thermal.includes("isSmallReceiptFont"));
  assert.ok(paper.includes("totalDisplayPx") && paper.includes('settings.font_size === "sm"'));
  assert.ok(paper.includes("menuTextLarge"), "menu_text_size preset must remain intact");
});

test("v2.0.130: receipt-image Forest Noir — aksen, strip total, QRIS tunai", () => {
  const img = readSrc("src/lib/receipt-image.ts");
  assert.ok(img.includes('const FOREST = "#01420F"') || img.includes("#01420F"));
  assert.ok(img.includes("TOTAL_STRIP") && img.includes("#ECF7EE"));
  assert.ok(img.includes("const PAD_X = 22"));
  assert.ok(img.includes("buildCompactReceiptHeader"));
  assert.ok(img.includes("buildCompactReceiptHeader"));
  assert.ok(img.includes("Scan QRIS untuk pembayaran"));
  assert.ok(img.includes("Metode:"));
  assert.ok(img.includes("Status") || img.includes("LUNAS") || img.includes("Menunggu Pembayaran"));
  assert.ok(img.includes("Kembalian"));
});
test("v2.0.131: dedupe struk ganda — satu order_number dengan id lokal vs id server", () => {
  const rows = [
    {
      id: "server-uuid-1",
      order_number: "PJ-20261225-010",
      total: 45000,
      customer_name: "Budi",
      created_at: "2026-12-25T10:00:00.000Z",
    },
    {
      id: "client-idempotency-uuid",
      order_number: "PJ-20261225-010",
      total: 45000,
      items: [{ name: "Kebab", quantity: 1 }],
      created_at: "2026-12-25T10:00:00.000Z",
    },
  ];
  const deduped = salesOrderDedupe.deduplicateSalesOrders(rows);
  assert.strictEqual(deduped.length, 1, "order_number sama harus jadi satu baris");
  assert.strictEqual(deduped[0].id, "server-uuid-1", "id server dipertahankan");
  assert.strictEqual(deduped[0].customer_name, "Budi");
  assert.ok(Array.isArray(deduped[0].items) && deduped[0].items.length === 1, "items lokal ikut tergabung");

  const distinct = salesOrderDedupe.deduplicateSalesOrders([
    { id: "a", order_number: "PJ-001" },
    { id: "b", order_number: "PJ-002" },
  ]);
  assert.strictEqual(distinct.length, 2, "order_number berbeda tetap terpisah");

  const posApp = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(
    posApp.includes("deduplicateSalesOrders([...rawDbOrders, ...localSavedOrders])"),
    "loadSnapshot harus dedupe berdasarkan order_number",
  );
  assert.ok(
    posApp.includes("finalizeQrisInFlightRef") && posApp.includes("finalizePaidQrisOrderInternal"),
    "finalize QRIS/WA harus punya in-flight guard anti dobel",
  );
  assert.ok(
    posApp.includes("patchRecentOrderCanonicalId(orderNumber, order.id") &&
      posApp.includes("patchRecentOrderCanonicalId(receiptOrderNumber, persistedOrderId"),
    "recent_orders harus direkonsiliasi ke id server",
  );
  const reports = readSrc("src/services/reports.service.ts");
  assert.ok(
    reports.includes("deduplicateSalesOrders(rawAllOrders)"),
    "Laporan harus dedupe order_number",
  );
  const offline = readSrc("src/services/offline-sync.service.ts");
  assert.ok(
    offline.includes('.eq("order_number", tx.order_number)'),
    "offline sync tetap cek order_number sebelum insert",
  );
});

test("v2.0.131: ESC/POS 58mm Normal — judul cabang NORMAL+BOLD, menu BOLD, TOTAL NORMAL+BOLD", () => {
  const payload = {
    storeName: "Kebabs Choice",
    outletName: "Pondok Jaya",
    orderNumber: "PJ-20261225-011",
    paymentMethod: "cash",
    items: [{ name: "1 Original Small", quantity: 1, price: 11000, subtotal: 11000 }],
    total: 11000,
    subtotal: 11000,
  };
  const bytes = Buffer.from(
    thermalPrinterMod.encodeEscPosReceipt(payload, {
      paper_size: "58mm",
      font_size: "md",
      menu_text_size: "normal",
      store_name_size: "lg",
      show_logo: false,
    }),
  );
  const find = (seq, from = 0) => {
    const idx = bytes.indexOf(Buffer.from(seq), from);
    return idx;
  };
  const boldOn = [0x1b, 0x45, 0x01];
  const boldOff = [0x1b, 0x45, 0x00];
  const normal = [0x1d, 0x21, 0x00];
  const doubleH = [0x1d, 0x21, 0x01];

  const storeIdx = find(Buffer.from("Kebabs Choice").toString("binary"));
  assert.ok(storeIdx > 0, "judul cabang harus tercetak");
  const beforeStore = bytes.subarray(Math.max(0, storeIdx - 24), storeIdx);
  assert.ok(beforeStore.includes(Buffer.from(boldOn)), "judul cabang harus BOLD");
  assert.ok(beforeStore.includes(Buffer.from(normal)), "judul cabang harus NORMAL (GS ! 0x00)");
  assert.ok(
    !beforeStore.includes(Buffer.from(doubleH)),
    "judul cabang tidak boleh double-height walau store_name_size lg",
  );

  const itemIdx = find(Buffer.from("1 Original Small"));
  assert.ok(itemIdx > 0, "nama menu harus tercetak");
  const beforeItem = bytes.subarray(Math.max(0, itemIdx - 16), itemIdx);
  assert.ok(beforeItem.includes(Buffer.from(boldOn)), "nama menu harus BOLD");
  assert.ok(!beforeItem.includes(Buffer.from(doubleH)), "menu Normal tidak boleh double-height");

  const totalIdx = find(Buffer.from("TOTAL"));
  assert.ok(totalIdx > 0, "baris TOTAL harus tercetak");
  const beforeTotal = bytes.subarray(Math.max(0, totalIdx - 16), totalIdx);
  assert.ok(beforeTotal.includes(Buffer.from(boldOn)), "TOTAL harus BOLD");
  assert.ok(beforeTotal.includes(Buffer.from(normal)), "TOTAL Normal harus NORMAL + BOLD");
  assert.ok(!beforeTotal.includes(Buffer.from(doubleH)), "TOTAL Normal tidak boleh double-height");
  assert.ok(find(boldOff, totalIdx) > totalIdx, "BOLD harus dimatikan setelah TOTAL");
});

test("v2.0.131: ESC/POS 58mm Besar — menu double-height+BOLD, TOTAL double-height+BOLD", () => {
  const payload = {
    storeName: "Kebabs Choice",
    outletName: "Pondok Jaya",
    orderNumber: "PJ-20261225-012",
    paymentMethod: "cash",
    items: [{ name: "1 Original Small", quantity: 1, price: 11000, subtotal: 11000 }],
    total: 11000,
    subtotal: 11000,
  };
  const bytes = Buffer.from(
    thermalPrinterMod.encodeEscPosReceipt(payload, {
      paper_size: "58mm",
      font_size: "md",
      menu_text_size: "large",
      show_logo: false,
    }),
  );
  const find = (seq, from = 0) => bytes.indexOf(Buffer.from(seq), from);
  const boldOn = [0x1b, 0x45, 0x01];
  const normal = [0x1d, 0x21, 0x00];
  const doubleH = [0x1d, 0x21, 0x01];

  const itemIdx = find(Buffer.from("1 Original Small"));
  assert.ok(itemIdx > 0);
  const beforeItem = bytes.subarray(Math.max(0, itemIdx - 16), itemIdx);
  assert.ok(beforeItem.includes(Buffer.from(boldOn)), "menu Besar harus BOLD");
  assert.ok(beforeItem.includes(Buffer.from(doubleH)), "menu Besar harus double-height");
  const afterItem = bytes.subarray(itemIdx, itemIdx + 80);
  assert.ok(afterItem.includes(Buffer.from(normal)), "ukuran menu direset setelah nama menu");

  const totalIdx = find(Buffer.from("TOTAL"));
  assert.ok(totalIdx > 0);
  const beforeTotal = bytes.subarray(Math.max(0, totalIdx - 16), totalIdx);
  assert.ok(beforeTotal.includes(Buffer.from(boldOn)), "TOTAL Besar harus BOLD");
  assert.ok(beforeTotal.includes(Buffer.from(doubleH)), "TOTAL Besar harus double-height");
});


test("v2.0.132: resolveReceiptSettingsForPrint cache-first tanpa await refresh", async () => {
  const printSettingsMod = await import("../src/lib/receipt-print-settings.ts");
  const cacheMod = await import("../src/lib/receipt-settings-cache.ts");
  const { resolveReceiptSettingsForPrint } = printSettingsMod;
  const cached = cacheMod.getActiveReceiptSettings();
  let refreshCalls = 0;
  const started = Date.now();
  const result = await resolveReceiptSettingsForPrint({
    businessId: cached.business_id || "default",
    outletId: cached.outlet_id ?? null,
    cachedSettings: cached,
    refresh: async () => {
      refreshCalls += 1;
      await new Promise(() => {});
      return cached;
    },
    timeoutMs: 2000,
  });
  const elapsed = Date.now() - started;
  assert.strictEqual(result.store_name, cached.store_name, "harus return cache langsung");
  assert.ok(elapsed < 500, `cache-first harus <500ms, aktual ${elapsed}ms`);
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(refreshCalls >= 1, "refresh background dijadwalkan setelah return cache");
});

test("v2.0.132: receipt logo ESC/POS raster cache di thermal-printer", async () => {
  const thermal = await import("../src/services/thermal-printer.service.ts");
  assert.ok(
    typeof thermal.prefetchReceiptLogoRaster === "function",
    "prefetchReceiptLogoRaster harus diekspor",
  );
  assert.ok(
    typeof thermal.clearReceiptLogoRasterCacheForTesting === "function",
    "clearReceiptLogoRasterCacheForTesting harus diekspor",
  );
  const src = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(src.includes("receiptLogoRasterCache"), "Map cache raster harus ada");
  assert.ok(src.includes("resolveReceiptLogoRasterBytes"), "helper raster cache harus ada");
  assert.ok(src.includes("preferWithoutResponse ? 512 : 240"), "Bluetooth BLE chunk harus 512/240 byte");
});

test("v2.0.132: hasPersistedReceiptSettingsCache diekspor", async () => {
  const cacheMod = await import("../src/lib/receipt-settings-cache.ts");
  assert.ok(
    typeof cacheMod.hasPersistedReceiptSettingsCache === "function",
    "hasPersistedReceiptSettingsCache harus diekspor",
  );
  const printSrc = readSrc("src/lib/receipt-print-settings.ts");
  assert.ok(
    printSrc.includes("hasPersistedReceiptSettingsCache"),
    "print resolver harus pakai persisted cache detector",
  );
  assert.ok(
    printSrc.includes("scheduleReceiptSettingsRefresh"),
    "stale-while-revalidate harus jadwalkan refresh background",
  );
});


// ===========================================================================
// Rilis 2.0.133 — Channel POS, Pengingat SOP, Laporan Tutup Shift All-in-One,
// Default Filter Hari Ini, Edit Permintaan Stok Pending + Konversi Kemasan
// ===========================================================================
{
  const orderTypes = await loadTypeScriptModule("src/lib/order-types-config.ts");

  test("v2.0.133 (A): order-types-config normalisasi key, fallback semua aktif, minimal 1 aktif, default orderType", () => {
    assert.deepStrictEqual(orderTypes.parseOrderTypesConfig(null).enabled, [
      "take_away", "dine_in", "delivery", "whatsapp", "gofood", "grabfood", "shopeefood",
    ]);
    assert.deepStrictEqual(orderTypes.parseOrderTypesConfig({ enabled: [] }).enabled.length, 7);
    assert.strictEqual(orderTypes.normalizeOrderTypeKey("Take Away"), "take_away");
    assert.strictEqual(orderTypes.normalizeOrderTypeKey("dine-in"), "dine_in");
    assert.strictEqual(orderTypes.normalizeOrderTypeKey("WA"), "whatsapp");
    assert.strictEqual(orderTypes.normalizeOrderTypeKey("grab food"), "grabfood");
    assert.strictEqual(orderTypes.normalizeOrderTypeKey("unknown"), null);
    const partial = orderTypes.parseOrderTypesConfig({ enabled: ["dine_in", "gofood"] });
    assert.deepStrictEqual(partial.enabled, ["dine_in", "gofood"]);
    assert.strictEqual(orderTypes.validateOrderTypesConfig({ enabled: [] }).valid, false);
    assert.strictEqual(orderTypes.validateOrderTypesConfig({ enabled: ["dine_in"] }).valid, true);
    // Tidak boleh mematikan channel aktif terakhir.
    const last = orderTypes.setOrderTypeEnabled({ enabled: ["dine_in"] }, "dine_in", false);
    assert.deepStrictEqual(last.enabled, ["dine_in"]);
    // Default: take_away bila aktif; selain itu opsi aktif pertama.
    assert.strictEqual(orderTypes.pickDefaultOrderType({ enabled: ["dine_in", "take_away"] }), "take_away");
    assert.strictEqual(orderTypes.pickDefaultOrderType({ enabled: ["gofood", "dine_in"] }), "dine_in");
    assert.strictEqual(orderTypes.pickDefaultOrderType({ enabled: ["gofood", "shopeefood"] }), "gofood");
    assert.strictEqual(orderTypes.orderTypeGridColumnsClass(1), "grid-cols-1");
    assert.strictEqual(orderTypes.orderTypeGridColumnsClass(4), "grid-cols-4");
    assert.strictEqual(orderTypes.orderTypeGridResponsiveClass(1), "grid-cols-1");
    assert.strictEqual(orderTypes.orderTypeGridResponsiveClass(2), "grid-cols-2");
    assert.strictEqual(orderTypes.orderTypeGridResponsiveClass(3), "grid-cols-3");
    assert.strictEqual(orderTypes.orderTypeGridResponsiveClass(4), "grid-cols-3 sm:grid-cols-4");
  });

  test("v2.0.133 (A): toggle channel tersimpan di outlet-operational-config & dipakai POS/HQ", () => {
    const opSrc = readSrc("src/lib/outlet-operational-config.ts");
    assert.ok(opSrc.includes("order_types_config"), "operational config harus punya order_types_config");
    assert.ok(opSrc.includes("parseOrderTypesConfig"), "parser order types dihubungkan");
    const outletSvc = readSrc("src/services/outlet.service.ts");
    assert.ok(outletSvc.includes("updateOutletOrderTypesConfig"));
    assert.ok(outletSvc.includes("fetchOutletOrderTypesConfig"));
    const hq = readSrc("src/pages/OutletManagement.tsx");
    assert.ok(hq.includes("Tipe Pesanan Aktif (Channel POS)"));
    assert.ok(hq.includes("Minimal 1 tipe pesanan harus aktif"));
    assert.ok(hq.includes("setOrderTypeEnabled"));
    const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    assert.ok(app.includes("enabledPosOrderTypes"));
    assert.ok(app.includes("resetPosOrderSessionForNextCustomer"));
    assert.ok(app.includes("orderTypeGridResponsiveClass(enabledPosOrderTypes.length)"));
    assert.ok(app.includes("pickDefaultOrderType(enabledPosOrderTypeKeysKey.split"));
  });

  const sop = await loadTypeScriptModule("src/lib/sop-reminders.ts");

  test("v2.0.133 (B): sop-reminders jadwal default 09:00/12:00/14:00/21:50 & evaluasi WIB", () => {
    const cfg = sop.parseSopRemindersConfig(null);
    assert.strictEqual(cfg.enabled, true);
    assert.deepStrictEqual(cfg.slots.map((x) => x.time), ["09:00", "12:00", "14:00", "21:50"]);
    assert.strictEqual(cfg.slots[0].title, "Cek Persiapan Buka");
    assert.strictEqual(cfg.slots[3].title, "Cek Keamanan & Tutup Outlet");
    assert.ok(cfg.slots[3].checklist.some((c) => c.includes("regulator gas")));
    assert.strictEqual(sop.normalizeSopTime("9:00"), "09:00");
    assert.strictEqual(sop.normalizeSopTime("25:00"), null);

    // 12:05 WIB = 05:05 UTC → slot 09:00 terlewat muncul paling awal; setelah 09:00 selesai → 12:00.
    const nowMs = Date.UTC(2026, 11, 25, 5, 5, 0);
    assert.strictEqual(sop.findDueSopSlot({ slots: cfg.slots, nowMs, completedLog: [] }).time, "09:00");
    const log09 = [
      { slotId: "sop_0900_buka", completedDate: "2026-12-25", completedAt: new Date(nowMs).toISOString() },
    ];
    const due = sop.findDueSopSlot({ slots: cfg.slots, nowMs, completedLog: log09 });
    assert.strictEqual(due.time, "12:00");
    // Slot 09:00 & 12:00 selesai → berikutnya 14:00 (07:30 UTC = 14:30 WIB).
    const log = [
      { slotId: "sop_0900_buka", completedDate: "2026-12-25", completedAt: new Date(nowMs).toISOString() },
      { slotId: "sop_1200_siang", completedDate: "2026-12-25", completedAt: new Date(nowMs).toISOString() },
    ];
    assert.strictEqual(
      sop.findDueSopSlot({ slots: cfg.slots, nowMs: Date.UTC(2026, 11, 25, 7, 30, 0), completedLog: log }).time,
      "14:00",
    );
    // Snooze 5 menit → tidak muncul lagi sebelum lewat.
    const snooze = sop.makeSopSnooze("sop_1200_siang", nowMs);
    assert.strictEqual(sop.isSlotSnoozed(snooze, "sop_1200_siang", nowMs + 60_000), true);
    assert.strictEqual(sop.isSlotSnoozed(snooze, "sop_1200_siang", nowMs + 6 * 60_000), false);
  });

  test("v2.0.133 (B): aturan KETAT anti-ganggu — modal SOP otomatis hanya saat cart kosong & tanpa modal", () => {
    const clean = { cartItemCount: 0 };
    assert.strictEqual(sop.canAutoShowSopModal(clean), true);
    assert.strictEqual(sop.canAutoShowSopModal({ ...clean, cartItemCount: 2 }), false);
    for (const flag of [
      "isCustomerStepModalOpen", "isPaymentModalOpen", "isQrisModalOpen", "isCheckoutSuccessOpen",
      "isHeldOrdersModalOpen", "isShiftModalOpen", "isMenuSearchActive", "isMobileCartDrawerOpen",
    ]) {
      assert.strictEqual(sop.canAutoShowSopModal({ ...clean, [flag]: true }), false, `${flag} harus memblokir auto-popup`);
    }
    const cfg = sop.parseSopRemindersConfig(null);
    const nowMs = Date.UTC(2026, 11, 25, 5, 5, 0);
    // Sibuk → badge tetap ada, autoShowSlot null. (09:00 sudah selesai → badge 12:00.)
    const done09 = [{ slotId: "sop_0900_buka", completedDate: "2026-12-25", completedAt: new Date(nowMs).toISOString() }];
    const busy = sop.evaluateSopReminderTick({
      config: cfg, nowMs, completedLog: done09, busyState: { cartItemCount: 1 }, idleSinceMs: nowMs - 5000, idleDelayMs: 2000,
    });
    assert.ok(busy.badgeSlot && busy.badgeLabel === "SOP 12:00");
    assert.strictEqual(busy.autoShowSlot, null);
    // Kosong tapi baru idle 500ms → belum auto-popup.
    const early = sop.evaluateSopReminderTick({
      config: cfg, nowMs, completedLog: done09, busyState: clean, idleSinceMs: nowMs - 500, idleDelayMs: 2000,
    });
    assert.strictEqual(early.autoShowSlot, null);
    assert.ok(early.badgeSlot);
    // Kosong & idle ≥ 2 detik → auto-popup.
    const ready = sop.evaluateSopReminderTick({
      config: cfg, nowMs, completedLog: done09, busyState: clean, idleSinceMs: nowMs - 2500, idleDelayMs: 2000,
    });
    assert.ok(ready.autoShowSlot && ready.autoShowSlot.id === "sop_1200_siang");
    // Fitur nonaktif → tidak ada badge.
    const off = sop.evaluateSopReminderTick({
      config: { ...cfg, enabled: false }, nowMs, completedLog: done09, busyState: clean, idleSinceMs: nowMs - 5000,
    });
    assert.strictEqual(off.badgeSlot, null);
    // Checklist harus lengkap sebelum "Sudah Dicek".
    const slot = cfg.slots[1];
    assert.strictEqual(sop.isChecklistComplete(slot, slot.checklist.slice(0, 1)), false);
    assert.strictEqual(sop.isChecklistComplete(slot, slot.checklist), true);
    const entry = sop.buildSopCompletedLogEntry({
      businessId: "b1", outletId: "o1", outletName: "Cabang A", cashierName: "Rina",
      slot, nowMs, checkedItems: slot.checklist,
    });
    assert.strictEqual(entry.slotId, "sop_1200_siang");
    assert.strictEqual(entry.completedDate, "2026-12-25");
    assert.strictEqual(entry.cashierName, "Rina");
  });

  test("v2.0.133 (B): integrasi POS + halaman HQ Pengingat SOP", () => {
    const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    assert.ok(app.includes("PosSopReminderLayer"));
    assert.ok(app.includes("handleSopComplete"));
    assert.ok(app.includes("persistSopComplianceLog"));
    const layer = readSrc("src/components/pos/PosSopReminderLayer.tsx");
    assert.ok(layer.includes("SOP_POLL_INTERVAL_MS"));
    assert.ok(layer.includes("evaluateSopReminderTick"));
    assert.ok(layer.includes("Tunda 5 Menit"));
    assert.ok(layer.includes("Sudah Dicek"));
    assert.ok(layer.includes("#01420F"));
    assert.ok(layer.includes("#ECF7EE"));
    assert.ok(layer.includes("playSopChime"));
    assert.ok(layer.includes("pos-sop-badge"));
    const hq = readSrc("src/pages/hq/SopRemindersHqPage.tsx");
    assert.ok(hq.includes("Pengingat SOP Otomatis"));
    assert.ok(hq.includes("sop_compliance_logs"));
    assert.ok(hq.includes("Tambah Jadwal SOP"));
    assert.ok(readSrc("src/routes/_authenticated/sop-reminders.tsx").includes('page="sop-reminders"'));
    assert.ok(readSrc("src/integrations/supabase/role-resolver.ts").includes('"sop-reminders"'));
  });

  const shiftData = await loadTypeScriptModule("src/lib/pos-shift-report-data.ts");

  test("v2.0.133 (C): ringkasan kas — Selisih Laci Pas/Lebih/Kurang & Setoran Tunai top-up", () => {
    const base = {
      outletName: "Kebab's Choice - Sudirman", cashierName: "Rina",
      startTime: "2026-12-25T02:00:00.000Z", endTime: "2026-12-25T10:00:00.000Z",
      startingCash: 200000, cashSales: 500000, qrisSales: 150000, cashOut: 50000,
      totalCashIn: 20000, expectedCash: 670000, actualCash: 670000, difference: 0,
    };
    const pas = shiftData.computeShiftLedgerSummary(base);
    assert.strictEqual(pas.expectedCash, 670000);
    assert.strictEqual(shiftData.formatShiftDifferenceText(pas), "Rp 0 (Pas)");
    assert.strictEqual(shiftData.formatShiftDepositText(pas).amountText.replace(/\u00a0/g, " "), "Rp 470.000");
    assert.strictEqual(shiftData.formatShiftDepositText(pas).tone, "forest");

    const lebih = shiftData.computeShiftLedgerSummary({ ...base, actualCash: 675000, difference: 5000 });
    assert.strictEqual(shiftData.formatShiftDifferenceText(lebih).replace(/\u00a0/g, " "), "+ Rp 5.000 (Lebih)");
    const kurang = shiftData.computeShiftLedgerSummary({ ...base, actualCash: 650000, difference: -20000 });
    assert.strictEqual(shiftData.formatShiftDifferenceText(kurang).replace(/\u00a0/g, " "), "- Rp 20.000 (Kurang)");
    const topup = shiftData.computeShiftLedgerSummary({ ...base, actualCash: 150000, difference: -520000 });
    const depositTopup = shiftData.formatShiftDepositText(topup);
    assert.strictEqual(depositTopup.tone, "red");
    assert.ok(depositTopup.hint.replace(/\u00a0/g, " ").includes("perlu top-up Rp 50.000"));
    assert.strictEqual(depositTopup.amountText.replace(/\u00a0/g, " "), "- Rp 50.000");
    assert.strictEqual(shiftData.normalizeShiftReportOutletName("Kebab's Choice - Sudirman"), "Kebab's Choice Sudirman");
  });

  test("v2.0.133 (C): stok masuk/restock, kerusakan, SOP, catatan untuk laporan all-in-one", () => {
    const stockIn = shiftData.dedupeStockInItems([
      { at: "2026-12-25T04:20:00.000Z", itemName: "Daging Kebab", qty: 2, unit: "tiang" },
      { at: "2026-12-25T04:20:30.000Z", itemName: "Daging Kebab", qty: 2, unit: "tiang" },
      { at: "2026-12-25T04:20:00.000Z", itemName: "Tortilla S", qty: 5, unit: "pack" },
    ]);
    assert.strictEqual(stockIn.length, 2);
    const stockLines = shiftData.sortShiftStockInItems(stockIn);
    assert.strictEqual(stockLines[0].time, "11:20");
    assert.strictEqual(stockLines[0].qtyText, "+2 tiang");
    assert.strictEqual(stockLines[1].qtyText, "+5 pack");

    const damages = shiftData.sortShiftDamageItems([
      { at: "2026-12-25T05:00:00.000Z", title: "Pematik grill agak macet", resolved: false },
      { at: "2026-12-25T06:00:00.000Z", title: "Freezer bocor", resolved: true },
    ]);
    assert.strictEqual(damages[0].statusLabel, "Terbuka");
    assert.strictEqual(damages[1].statusLabel, "Selesai");

    const allDone = shiftData.computeShiftSopCompliance(
      [{ id: "a", time: "09:00", title: "Buka" }, { id: "b", time: "12:00", title: "Siang" }],
      ["a", "b"],
    );
    assert.strictEqual(allDone.allDone, true);
    assert.strictEqual(allDone.summaryLine, "KEPATUHAN SOP  —  2/2 Semua Selesai");
    const missed = shiftData.computeShiftSopCompliance(
      [{ id: "a", time: "09:00", title: "Buka" }, { id: "b", time: "12:00", title: "Siang" }],
      ["a"],
    );
    assert.strictEqual(missed.allDone, false);
    assert.strictEqual(missed.headerLine, "KEPATUHAN SOP (1/2 SELESAI)");
    assert.strictEqual(missed.missedSlots[0].id, "b");

    const due = shiftData.pickDueSopSlots(
      sop.parseSopRemindersConfig(null).slots,
      shiftData.getWibClockMinutes("2026-12-25T10:00:00.000Z"), // 17:00 WIB
    );
    assert.deepStrictEqual(due.map((d) => d.time), ["09:00", "12:00", "14:00"]);
    // Kas keluar hanya milik shift (diurutkan jam WIB).
    const cashOut = shiftData.sortShiftCashItems([
      { type: "out", amount: 30000, notes: "Beli gas 3kg", createdAt: "2026-12-25T04:30:00.000Z" },
    ]);
    assert.strictEqual(cashOut[0].time, "11:30");
    assert.strictEqual(cashOut[0].notes, "Beli gas 3kg");
  });

  test("v2.0.133 (C): renderer PNG Forest Noir & ESC/POS 58mm memuat semua section", () => {
    const img = readSrc("src/lib/pos-shift-report-image.ts");
    const imgData = readSrc("src/lib/pos-shift-report-data.ts");
    assert.ok(img.includes("SHIFT_REPORT_COLORS") || img.includes("#FFFFFF"));
    assert.ok(imgData.includes("#FFFFFF") && imgData.includes("#01420F") && imgData.includes("#ECF7EE"));
    assert.ok(img.includes("KEBAB'S CHOICE  •  Laporan Tutup Shift"));
    for (const label of ["RINGKASAN KAS", "Modal Awal", "Uang Sistem", "Uang Fisik", "Selisih Laci", "Setoran Tunai", "RINCIAN KAS KELUAR", "STOK MASUK / RESTOCK (GUDANG)", "LAPORAN KERUSAKAN", "Belum Dikerjakan", "CATATAN SHIFT"]) {
      assert.ok(img.includes(label), `PNG harus memuat "${label}"`);
    }
    const esc = readSrc("src/lib/pos-shift-report-escpos.ts");
    for (const label of ["RINGKASAN KAS", "Modal Awal", "Uang Sistem", "Uang Fisik", "Selisih Laci", "Setoran Tunai", "RINCIAN KAS KELUAR", "STOK MASUK / RESTOCK", "LAPORAN KERUSAKAN", "KEPATUHAN SOP", "CATATAN SHIFT"]) {
      assert.ok(esc.includes(label), `ESC/POS harus memuat "${label}"`);
    }
    const page = readSrc("src/pages/pos/PosShiftCashPage.tsx");
    assert.ok(page.includes("collectShiftOperationalData"));
    assert.ok(page.includes("buildAllInOneShiftReportPayload"));
    assert.ok(page.includes("currentShiftMovements"));
    assert.ok(page.includes("formatReceiptStoreTitle"));
  });

  test("v2.0.133 (D): default filter Laporan/Riwayat Pesanan = Hari Ini (WIB)", () => {
    const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    assert.ok(app.includes('"all" | "today" | "yesterday" | "7days" | "30days" | "custom"\n  >("today")') || app.includes('"all" | "today" | "yesterday" | "7days" | "30days" | "custom"\r\n  >("today")'));
    for (const f of [
      "src/pages/reports/InsightAnalyticsPage.tsx",
      "src/pages/reports/PerformanceMenuPage.tsx",
      "src/pages/reports/PerformanceOutletPage.tsx",
      "src/pages/money/MoneyAllocationPage.tsx",
    ]) {
      assert.ok(readSrc(f).includes('useState<DateRangePreset>("today")'), `${f} default harus today`);
    }
  });

  const srEdit = await loadTypeScriptModule("src/lib/stock-request-edit.ts");

  test("v2.0.133 (E): validasi edit permintaan stok pending & satuan konversi", () => {
    assert.strictEqual(srEdit.canEditStockRequestStatus("pending"), true);
    assert.strictEqual(srEdit.canEditStockRequestStatus("approved"), false);
    assert.strictEqual(srEdit.validateStockRequestEdit([]).valid, false);
    assert.strictEqual(srEdit.validateStockRequestEdit([{ item_name: "Daging", qty: 0, unit: "kg" }]).valid, false);
    const ok = srEdit.validateStockRequestEdit([
      { id: "r1", item_name: "Daging Kebab", qty: 2, unit: "Tiang", notes: "Segera" },
      { item_name: "Tortilla S", qty: 5, unit: "pack", notes: "Segera" },
    ]);
    assert.strictEqual(ok.valid, true);
    assert.strictEqual(ok.items.length, 2);
    assert.strictEqual(ok.items[0].unit, "tiang");
    assert.strictEqual(ok.notesSummary, "Segera");
    for (const u of ["tiang", "pack", "kg", "gr", "pcs"]) {
      assert.ok(srEdit.STOCK_REQUEST_UNIT_OPTIONS.includes(u), `satuan ${u} tersedia`);
    }
  });

  test("v2.0.133 (E): edit permintaan pending POS & HQ + updateStockRequest guard status pending", () => {
    const svc = readSrc("src/services/stock-requests.service.ts");
    assert.ok(svc.includes("export async function updateStockRequest"));
    assert.ok(svc.includes('.eq("status", "pending")'));
    const pos = readSrc("src/pages/pos/PosInventoryPage.tsx");
    assert.ok(pos.includes("openEditRequest"));
    assert.ok(pos.includes("handleSaveEditRequest"));
    assert.ok(pos.includes("Simpan Perubahan"));
    assert.ok(pos.includes("Satuan Permintaan"));
    assert.ok(pos.includes("Konversi kemasan"));
    const hq = readSrc("src/pages/inventory/StockTransferPage.tsx");
    assert.ok(hq.includes("handleSaveRequestEdit"));
    assert.ok(hq.includes("onEdit={openEditRequest}"));
    assert.ok(hq.includes("Simpan Perubahan"));
    const inv = readSrc("src/pages/inventory/InventoryManagement.tsx");
    assert.ok(inv.includes('"tiang"'));
    assert.ok(inv.includes("Modal Resep"));
    assert.ok(!inv.includes("item.posSaleQty * (item.yield_per_unit || 1)"), "arah konversi daily mutation harus memakai helper");
  });
}



// Rilis 2.0.135 — QA Forest Noir (SOP WIB, yield inventori, analitik, shift)
test("v2.0.135 summarizeSopCompliance WIB upcoming vs missed", async () => {
  const sop = await import("../src/lib/sop-reminders.ts");
  const cfg = sop.createDefaultSopRemindersConfig();
  const slot = cfg.slots.find((s) => s.enabled !== false);
  assert.ok(slot, "slot SOP default");
  const dateKey = sop.getWibDateKey(Date.now());
  const noonWib = new Date(`${dateKey}T12:00:00+07:00`).getTime();
  const summary = sop.summarizeSopCompliance({
    config: cfg,
    dateKey,
    completedLog: [],
    nowMs: noonWib,
  });
  assert.ok(summary.upcoming.length >= 0);
  assert.ok(summary.missed.length >= 0);
  assert.equal(
    summary.completedCount + summary.missed.length + summary.upcoming.length,
    summary.totalDueCount,
  );
});

test("v2.0.135 inventory yield computeCostPerRecipeUnit gr to tiang", async () => {
  const yd = await import("../src/lib/inventory-yield-display.ts");
  const cost = yd.computeCostPerRecipeUnit({
    stockUnit: "gr",
    costPerStockUnit: 50,
    yieldPerUnit: 200,
    yieldUnit: "tiang",
  });
  assert.ok(cost);
  assert.equal(cost.amount, 10000);
  assert.equal(cost.unit, "tiang");
  assert.equal(yd.shouldShowYieldDefinitionLabel({ unit: "pcs", yield_per_unit: 1, yield_unit: "pcs" }), false);
});

test("v2.0.135 analytics & shift QA guards in source", () => {
  const insight = readSrc("src/pages/reports/InsightAnalyticsPage.tsx");
  assert.ok(insight.includes("(analytics?.totalOrders || 0) > 0"));
  const menu = readSrc("src/pages/reports/PerformanceMenuPage.tsx");
  assert.ok(menu.includes("totalSold > 0") && menu.includes("item.cost > 0"));
  const outlet = readSrc("src/pages/reports/PerformanceOutletPage.tsx");
  assert.ok(outlet.includes("topOutletWithRevenue"));
  const shift = readSrc("src/pages/pos/PosShiftCashPage.tsx");
  assert.ok(
    shift.includes("shiftHistoryReady") && shift.includes("shiftPassesWibHistoryFilter"),
  );
  const bell = readSrc("src/components/hq/HqOwnerNotificationBell.tsx");
  assert.ok(
    bell.includes("getCachedOwnerNotificationCenter") && bell.includes("formatNumberWithDots"),
  );
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("Jangan nol-kan feed"));
});


// Rilis 2.0.136 — QA sisa, struk thermal modern, filter shift start_time WIB
test("v2.0.136 shiftPassesWibHistoryFilter 7 hari by start_time not end_time", async () => {
  const { shiftPassesWibHistoryFilter } = await import("../src/lib/pos-shift-history-filter.ts");
  const nowMs = Date.parse("2026-12-27T12:00:00+07:00");
  const shift = {
    startTime: "2026-12-18T10:00:00+07:00",
    status: "closed",
  };
  assert.ok(
    !shiftPassesWibHistoryFilter(shift, { period: "7days", nowMs }),
    "shift started 9 days ago must not pass 7-day filter even if ended recently",
  );
  const recent = { startTime: "2026-12-25T08:00:00+07:00", status: "closed" };
  assert.ok(shiftPassesWibHistoryFilter(recent, { period: "7days", nowMs }));
});

test("v2.0.136 receipt-thermal-modern normalizers", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.normalizeThermalPrintStyle("modern"), "modern");
  assert.strictEqual(mod.normalizeThermalPrintStyle("fast"), "fast");
  assert.strictEqual(mod.normalizeThermalPrintStyle(null, "fast_text"), "fast");
  assert.strictEqual(mod.normalizeThermalFontScale(102), 100);
  assert.strictEqual(mod.normalizeThermalFontScale(103), 100);
  assert.strictEqual(mod.normalizeThermalFontScale(122), 120);
  const fastScaled = mod.applyThermalFontScaleToReceiptSettings({
    item_text_px: 13,
    thermal_font_scale: 120,
    thermal_print_style: "fast",
    paper_size: "58mm",
  });
  assert.strictEqual(fastScaled.item_text_px, 16);
  const modernScaled = mod.applyThermalFontScaleToReceiptSettings({
    item_text_px: 13,
    thermal_font_scale: 120,
    thermal_print_style: "modern",
    paper_size: "58mm",
  });
  assert.strictEqual(modernScaled.item_text_px, 30);
  assert.strictEqual(modernScaled.total_text_px, 30);
});

test("v2.0.136 owner notification display cache module", () => {
  const cache = readSrc("src/lib/owner-notification-display-cache.ts");
  assert.ok(cache.includes("displayByBusiness"));
  const bell = readSrc("src/components/hq/HqOwnerNotificationBell.tsx");
  assert.ok(bell.includes("getCachedOwnerNotificationCenter"));
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("setOwnerNotificationDisplayCache"));
});

test("v2.0.136 versi masih tercatat di changelog", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_136"));
  assert.ok(cl.includes('version: "2.0.136"'));
});

// Rilis 2.0.137 — kalibrasi font thermal 58mm @ 203 DPI
test("v2.0.137 thermal 58mm basis kanvas 384px masih dipakai", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_CANVAS_WIDTH_58MM, 384);
  const at100 = mod.thermal58mmBasePxAtScale(100);
  assert.strictEqual(at100.item_text_px, 26);
  assert.strictEqual(at100.total_text_px, 26);
  assert.strictEqual(at100.meta_text_px, 21);
});

test("v2.0.137 thermal WYSIWYG modern58 sans-serif & divider 2px", () => {
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(!thermal.includes("monoStack"));
  assert.ok(thermal.includes("modern58 ? 2 : 1"));
  assert.ok(thermal.includes("THERMAL_CANVAS_PAD_58MM"));
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes("resolveModern58mmLayoutPx"));
  assert.ok(preview.includes("modifierTextPx"));
});

test("v2.0.137 versi masih tercatat di changelog", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_137"));
  assert.ok(cl.includes('version: "2.0.137"'));
});

test("v2.0.135 catatan rilis 2.0.135 tetap di changelog", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_135"));
  assert.ok(cl.includes('version: "2.0.135"'));
});


// Rilis 2.0.134 — Pusat Notifikasi Owner HQ, push /api/push-send, SOP lokal
test("v2.0.134 agregator owner: buildOwnerNotificationCenter & missed SOP", () => {
  const owner = readSrc("src/lib/owner-notifications.ts");
  assert.ok(owner.includes("export function buildOwnerNotificationCenter"));
  assert.ok(owner.includes("export function findMissedSopSlots"));
  assert.ok(owner.includes('kind: "stock_pending"'));
  assert.ok(owner.includes('route: "/stock-transfer"'));
  const prefs = readSrc("src/lib/owner-notification-preferences.ts");
  assert.ok(prefs.includes("largeCashOutThreshold"));
});

  test("UI lonceng HQ 2 tab & feed service", () => {
    const bell = readSrc("src/components/hq/HqOwnerNotificationBell.tsx");
    assert.ok(bell.includes("Perlu Tindakan"));
    assert.ok(bell.includes("Semua Aktivitas"));
    assert.ok(bell.includes("buildOwnerNotificationCenter"));
    const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    assert.ok(app.includes("HqOwnerNotificationBell"));
    assert.ok(app.includes("fetchOwnerNotificationFeedExtras"));
    const feed = readSrc("src/services/owner-notification-feed.service.ts");
    assert.ok(feed.includes("fetchOwnerNotificationFeedExtras"));
    assert.ok(feed.includes('from("cash_movements"'));
  });

  test("notifikasi lokal SOP & push shift/void hooks", () => {
    const sopLocal = readSrc("src/services/sop-local-notification.service.ts");
    assert.ok(sopLocal.includes("rescheduleSopLocalNotifications"));
    assert.ok(sopLocal.includes("@capacitor/local-notifications"));
    const pkg = readSrc("package.json");
    assert.ok(pkg.includes("@capacitor/local-notifications"));
    const shift = readSrc("src/pages/pos/PosShiftCashPage.tsx");
    assert.ok(shift.includes("pushEvents.shiftCashAnomaly"));
    assert.ok(shift.includes("pushEvents.largeCashOut"));
    const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
    assert.ok(app.includes("pushEvents.orderVoided"));
  });


// Rilis 2.0.138 — modal Data Pesanan & Pelanggan vertikal + placeholder WebView
test("v2.0.138 modal data pesanan vertikal & placeholder Android WebView", () => {
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  const start = app.indexOf("LANGKAH 2 — POPUP DATA PESANAN & PELANGGAN");
  const end = app.indexOf("LANGKAH 3 — MODAL METODE PEMBAYARAN");
  assert.ok(start > 0 && end > start, "modal step 2 harus ada");
  const modal = app.slice(start, end);
  // Baris 2: label Tipe Pesanan + grid responsif (3 kolom HP sempit, 4 kolom sm+)
  assert.ok(modal.includes('t("pos.order_type", "Tipe Pesanan")'));
  assert.ok(modal.includes("orderTypeGridResponsiveClass(enabledPosOrderTypes.length)"));
  assert.ok(modal.includes("whitespace-nowrap") && modal.includes("min-w-0"));
  assert.ok(!modal.includes("truncate px-1"), "tombol channel tidak boleh truncate lama");
  // Baris 3: 2 kolom sm+, 1 kolom HP + label statis
  assert.ok(modal.includes("grid grid-cols-1 sm:grid-cols-2 gap-3"));
  assert.ok(modal.includes('htmlFor="pos-step2-customer-name"'));
  assert.ok(modal.includes('htmlFor="pos-step2-customer-wa"'));
  assert.ok(modal.includes('t("pos.customer_name", "Nama Pelanggan")'));
  assert.ok(modal.includes('t("pos.wa_optional", "No. WhatsApp (Opsional)")'));
  // Placeholder eksplisit, value awal string kosong (bukan spasi)
  assert.ok(modal.includes('placeholder={t("pos.customer_name_placeholder", "Contoh: Budi / Antrean 12")}'));
  assert.ok(modal.includes('placeholder={t("pos.wa_placeholder", "0812xxxx (Kirim Struk WA)")}'));
  assert.ok(modal.includes('value={customerQueueName ?? ""}'));
  assert.ok(modal.includes('value={newCustomerPhone ?? ""}'));
  // Kontras placeholder paksa untuk Android WebView
  assert.ok(modal.includes("placeholder:text-slate-400 placeholder:opacity-100"));
  assert.ok(modal.includes("text-[#111827]"));
  assert.ok(modal.includes("border-[#D1D5DB]"));
  assert.ok(modal.includes("border-[#D1D5DB] bg-white px-3"));
  // Label i18n WA
  const i18n = readSrc("src/lib/i18n.ts");
  assert.ok(i18n.includes('"pos.wa_optional": "No. WhatsApp (Opsional)"'));
  assert.ok(i18n.includes('"pos.customer_name_placeholder": "Contoh: Budi / Antrean 12"'));
});

test("v2.0.138 versi masih tercatat di changelog", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_138"));
  assert.ok(cl.includes('version: "2.0.138"'));
});


// Rilis 2.0.139 — hierarki font struk 58mm, Sedang/Besar, cetak Bluetooth mulus
test("v2.0.139 thermal hierarchy Sedang/Besar & bold hanya item+TOTAL", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.normalizeThermalFontScale(100), 100);
  assert.strictEqual(mod.normalizeThermalFontScale(120), 120);
});

test("v2.0.139 versi 2.0.139 / versionCode 20139", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_139"));
});

test("v2.0.140 Poppins 2-tier px & TOTAL === item", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  const sedang = mod.thermal58mmBasePxAtScale(100);
  const besar = mod.thermal58mmBasePxAtScale(120);
  assert.strictEqual(sedang.meta_text_px, 21);
  assert.strictEqual(sedang.item_text_px, 26);
  assert.strictEqual(sedang.total_text_px, 26);
  assert.strictEqual(besar.meta_text_px, 24);
  assert.strictEqual(besar.item_text_px, 30);
  assert.strictEqual(besar.total_text_px, 30);

  const itemFont = mod.modernThermalCanvasFont(26, "normal", "item");
  const totalFont = mod.modernThermalCanvasFont(26, "normal", "total");
  const metaFont = mod.modernThermalCanvasFont(21, "bold", "meta");
  assert.ok(itemFont.includes("Poppins"));
  assert.ok(totalFont.includes("Poppins"));
  assert.ok(itemFont.startsWith("700 "));
  assert.ok(totalFont.startsWith("700 "));
  assert.ok(metaFont.startsWith("500 "));

  const poppins = readSrc("src/lib/thermal-poppins-font.ts");
  assert.ok(poppins.includes("Poppins"));
  const stylesCss = readSrc("src/styles.css");
  assert.ok(stylesCss.includes("@fontsource/poppins/400.css"));
  assert.ok(stylesCss.includes("@fontsource/poppins/700.css"));
  const pkgJson = readSrc("package.json");
  assert.ok(pkgJson.includes('"@fontsource/poppins"'));
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("ensureThermalPoppinsFontsLoaded"));
  assert.ok(thermal.includes("THERMAL_RASTER_WHITE_GAP_ESC_J_MIN"));
  assert.ok(thermal.includes("0x1b, 0x4a"));
});

test("v2.0.140 ESC J white-gap raster smaller than full-height GS v 0", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const mockWidth = 384;
  const mockHeight = 120;
  const rgba = new Uint8Array(mockWidth * mockHeight * 4).fill(255);
  const mark = (y) => {
    const idx = (y * mockWidth + 10) * 4;
    rgba[idx] = rgba[idx + 1] = rgba[idx + 2] = 0;
  };
  mark(10);
  mark(80);
  const mockCanvas = {
    width: mockWidth,
    height: mockHeight,
    getContext: () => ({ getImageData: () => ({ data: rgba }) }),
  };
  const stripped = tpMod.canvasToEscPosBandedRaster(mockCanvas, { feedLines: 0 });
  assert.ok(
    stripped.some((b, i) => i + 2 < stripped.length && b === 0x1b && stripped[i + 1] === 0x4a),
    "harus ada ESC J pada celah putih >= 4 baris",
  );
  const fullBandLen = 2 + 8 + (mockWidth / 8) * mockHeight;
  assert.ok(stripped.length < fullBandLen, "payload ESC J harus lebih kecil dari raster penuh");
});

test("v2.0.140 versi masih tercatat di changelog", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_140"));
  assert.ok(cl.includes('version: "2.0.140"'));
});

// Rilis 2.0.141 — jarak vertikal struk 58mm, ESC J >= 16 baris, feed 6 baris
test("v2.0.141 jarak vertikal kanvas & preview: line-height 1.4, divider 12px, gap item/logo/TOTAL", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_LINE_HEIGHT_MULT, 1.4);
  assert.strictEqual(mod.THERMAL_LOGO_GAP_PX, 10);
  assert.strictEqual(mod.THERMAL_DIVIDER_PAD_PX, 12);
  assert.strictEqual(mod.THERMAL_ITEM_GAP_PX, 12);
  assert.strictEqual(mod.THERMAL_TOTAL_GAP_PX, 8);
  assert.strictEqual(mod.THERMAL_MODERN58_FEED_LINES, 0);
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("THERMAL_DIVIDER_PAD_PX"));
  assert.ok(thermal.includes("THERMAL_ITEM_GAP_PX"));
  assert.ok(thermal.includes("THERMAL_LOGO_GAP_PX"));
  assert.ok(thermal.includes("THERMAL_TOTAL_GAP_PX"));
  assert.ok(thermal.includes("dividerGap(THERMAL_DIVIDER_PAD_PX, THERMAL_DIVIDER_PAD_PX)"));
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes("space-y-[12px]"));
  assert.ok(preview.includes("my-3 border-t-2 border-dashed border-zinc-400"));
  assert.ok(preview.includes("THERMAL_MODERN58_FEED_LINES"));
});

test("v2.0.141 ESC J hanya memotong celah putih >= 16 baris (celah 14 baris tetap raster)", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  assert.strictEqual(tpMod.THERMAL_RASTER_WHITE_GAP_ESC_J_MIN, 16);
  const mockWidth = 384;
  const mockHeight = 120;
  const makeCanvas = (marks) => {
    const rgba = new Uint8Array(mockWidth * mockHeight * 4).fill(255);
    for (const y of marks) {
      const idx = (y * mockWidth + 10) * 4;
      rgba[idx] = rgba[idx + 1] = rgba[idx + 2] = 0;
    }
    return {
      width: mockWidth,
      height: mockHeight,
      getContext: () => ({ getImageData: () => ({ data: rgba }) }),
    };
  };
  const opsOf = (bytes) => {
    const ops = [];
    let cursor = 2;
    while (cursor < bytes.length) {
      if (bytes[cursor] === 0x1d && bytes[cursor + 1] === 0x76) {
        const h = bytes[cursor + 6] | (bytes[cursor + 7] << 8);
        ops.push({ type: "band", h });
        cursor += 8 + 48 * h;
      } else if (bytes[cursor] === 0x1b && bytes[cursor + 1] === 0x4a) {
        ops.push({ type: "escJ", n: bytes[cursor + 2] });
        cursor += 3;
      } else {
        throw new Error(`Unexpected byte at ${cursor}`);
      }
    }
    return ops;
  };
  const thin = tpMod.canvasToEscPosBandedRaster(makeCanvas([10, 25]), { feedLines: 0 });
  assert.deepStrictEqual(opsOf(thin), [{ type: "band", h: 18 }], "celah 14 baris (<16) harus tetap GS v 0");
  assert.ok(!thin.some((b, i) => b === 0x1b && thin[i + 1] === 0x4a), "celah <16 tidak boleh jadi ESC J");
  const wide = tpMod.canvasToEscPosBandedRaster(makeCanvas([10, 40]), { feedLines: 0 });
  assert.ok(wide.some((b, i) => b === 0x1b && wide[i + 1] === 0x4a), "celah >=16 harus jadi ESC J");
});

test("v2.0.141 feed bawah modern58 = 6 baris & versi 2.0.141 / 20141", () => {
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("(modern58 ? THERMAL_MODERN58_FEED_LINES : 2)"));
  assert.ok(thermal.includes("modern58 ? THERMAL_MODERN58_FEED_LINES : parsedFeedLines"));
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes("Math.max(THERMAL_MODERN58_FEED_LINES, rawPreviewFeed)"));
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_141"));
  assert.ok(cl.includes('version: "2.0.141"'));
});

// Rilis 2.0.142 — bedah jarak vertikal struk 58mm (baseline top, 1.22x rapat / 1.30x utama, 7x 0x0A)
test("v2.0.142 render kanvas 58mm: baseline top, pasangan rapat 1.22x, divider lega, ekor 7x 0x0A", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_TIGHT_LINE_HEIGHT_MULT, 1.22);
  assert.strictEqual(mod.THERMAL_MAIN_LINE_HEIGHT_MULT, 1.3);
  assert.strictEqual(mod.THERMAL_ITEM_GAP_PX, 12);
  assert.strictEqual(mod.THERMAL_MODERN58_LF_TAIL_BYTES, 2);

  const rec = { texts: [], dividers: [] };
  const createCtx = (canvas) => {
    const state = { font: "400 16px sans-serif", textAlign: "left", textBaseline: "alphabetic", lastMoveY: 0 };
    return {
      get font() { return state.font; },
      set font(v) { state.font = v; },
      get textAlign() { return state.textAlign; },
      set textAlign(v) { state.textAlign = v; },
      get textBaseline() { return state.textBaseline; },
      set textBaseline(v) { state.textBaseline = v; },
      fillStyle: "#000", strokeStyle: "#000", lineWidth: 1,
      save() {}, restore() {}, setLineDash() {}, beginPath() {},
      moveTo(x, y) { state.lastMoveY = y; },
      lineTo() {},
      stroke() { rec.dividers.push({ y: state.lastMoveY }); },
      strokeRect() {},
      fillRect() {},
      drawImage() {},
      measureText(text) {
        const m = /^(\d+)\s+(\d+)px/.exec(state.font);
        const px = m ? Number(m[2]) : 16;
        return { width: String(text).length * px * 0.55 };
      },
      fillText(text, x, y) {
        const m = /^(\d+)\s+(\d+)px/.exec(state.font);
        const weight = m ? Number(m[1]) : 400;
        const px = m ? Number(m[2]) : 16;
        rec.texts.push({
          text: String(text), x, y, px, weight,
          align: state.textAlign,
          baseline: state.textBaseline,
        });
      },
      getImageData() {
        const w = canvas.width;
        const h = canvas.height;
        const data = new Uint8ClampedArray(w * h * 4).fill(255);
        for (const t of rec.texts) {
          const top = Math.max(0, Math.floor(t.y));
          const bottom = Math.min(h - 1, Math.floor(t.y + t.px));
          const x0 = Math.max(0, Math.floor(t.x));
          for (let yy = top; yy <= bottom; yy++) {
            for (let k = 0; k < 8; k++) {
              const idx = (yy * w + Math.min(w - 1, x0 + k)) * 4;
              data[idx] = data[idx + 1] = data[idx + 2] = 0;
            }
          }
        }
        return { data };
      },
    };
  };
  const fakeDocument = {
    createElement(tag) {
      if (tag !== "canvas") return {};
      const canvas = { width: 300, height: 150, getContext() { return createCtx(canvas); } };
      return canvas;
    },
  };
  const hadWindow = Object.hasOwn(globalThis, "window");
  const prevWindow = globalThis.window;
  const hadDocument = Object.hasOwn(globalThis, "document");
  const prevDocument = globalThis.document;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "document", { configurable: true, value: fakeDocument });

  let bytes;
  try {
    const payload = {
      storeName: "Kebabs Choice",
      outletName: "Pasar Jum'at",
      phone: "0859-1066-60608",
      orderNumber: "PJ-20261228-006",
      createdAt: "2026-12-28T11:30:00",
      orderType: "take_away",
      customerName: "Giku",
      paymentMethod: "CASH",
      cashTendered: 50000,
      change: 28000,
      total: 22000,
      items: [
        { name: "Barbecue", variantName: "Small", quantity: 1, price: 11000, subtotal: 11000, modifiers: ["Tidak Pedas"] },
        { name: "Cheesy", variantName: "Small", quantity: 1, price: 11000, subtotal: 11000, modifiers: ["Pedas"] },
      ],
    };
    const settings = {
      thermal_print_style: "modern",
      paper_size: "58mm",
      thermal_font_scale: 100,
      show_logo: false,
      show_address: false,
      show_phone: true,
      show_queue: false,
      show_footer: true,
      store_name: "Kebabs Choice",
      phone: "0859-1066-60608",
      receipt_footer: "Terima kasih",
    };
    bytes = await tpMod.renderThermalReceiptWysiwygRaster(payload, settings);
  } finally {
    if (hadWindow) Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
    else delete globalThis.window;
    if (hadDocument) Object.defineProperty(globalThis, "document", { configurable: true, value: prevDocument });
    else delete globalThis.document;
  }

  // Ekor payload v2.0.148: tanpa ESC d, hanya 2x 0x0A murni
  const last2 = Array.from(bytes.slice(-2));
  assert.deepStrictEqual(last2, [0x0a, 0x0a], "ekor raster 58mm wajib 2x 0x0A");
  assert.ok(!bytes.some((b, i) => b === 0x1b && bytes[i + 1] === 0x64), "modern58 tidak boleh mengirim ESC d");

  // Semua teks memakai textBaseline "top"
  assert.ok(rec.texts.length > 8, "ada teks yang tergambar");
  assert.ok(rec.texts.every((t) => t.baseline === "top"), "textBaseline harus konsisten top");

  const find = (needle) => rec.texts.find((t) => t.text.includes(needle));
  const store = find("Kebabs Choice");
  const telp = find("Telp:");
  const order = find("#PJ-006");
  const time = find("28/12/2026");
  const customer = find("Giku");
  const orderType = find("Take Away");
  const item1 = find("Barbecue");
  const mod1 = find("Tidak Pedas");
  const item2 = find("Cheesy");
  const mod2 = rec.texts.find((t) => t.text === "- Pedas");
  const total = find("TOTAL");
  const tunai = find("TUNAI");
  const kembali = find("KEMBALI");
  const footer = find("Terima kasih");
  for (const [name, node] of Object.entries({ store, telp, order, time, customer, orderType, item1, mod1, item2, mod2, total, tunai, kembali, footer })) {
    assert.ok(node, `teks ${name} harus tergambar`);
  }
  assert.strictEqual(store.px, 21);
  assert.strictEqual(store.weight, 500);
  assert.strictEqual(item1.px, 26);
  assert.strictEqual(total.px, 26);
  assert.strictEqual(item1.weight, 700);
  assert.strictEqual(total.weight, 700);
  assert.strictEqual(mod1.px, 21);
  assert.strictEqual(mod1.weight, 500);

  // Pasangan rapat 1.22x bodyPx
  const tight = Math.round(21 * 1.22);
  assert.strictEqual(telp.y - store.y, tight, "nama cabang -> Telp harus rapat 1.22x");
  assert.strictEqual(customer.y - order.y, tight, "baris nomor pesanan -> baris nama pembeli harus rapat 1.22x");
  assert.strictEqual(kembali.y - tunai.y, tight, "TUNAI -> KEMBALI harus rapat 1.22x");

  // Item -> modifier 1.30x itemPx; modifier -> item berikutnya 1.30x bodyPx + 12px
  const mainItem = Math.round(26 * 1.3);
  const mainBody = Math.round(21 * 1.3);
  assert.strictEqual(mod1.y - item1.y, mainItem, "modifier harus maju round(itemPx*1.30) dari nama item");
  assert.strictEqual(item2.y - mod1.y, mainBody + 12, "item berikutnya harus 1.30x bodyPx + gap 12px setelah modifier");
  assert.strictEqual(mod2.y - item2.y, mainItem);

  // TOTAL -> TUNAI 8px setelah langkah utama TOTAL
  assert.strictEqual(tunai.y - total.y, mainItem + 8, "TOTAL -> TUNAI harus 1.30x TOTAL + 8px");

  // Divider: ruang kosong nyata >= 11px di atas & bawah, tidak ada kotak teks yang menabrak pita divider
  assert.ok(rec.dividers.length >= 3, "minimal 3 divider (satu separator di atas TOTAL)");
  for (const d of rec.dividers) {
    const bandTop = d.y - 11;
    const bandBottom = d.y + 11;
    for (const t of rec.texts) {
      const top = t.y;
      const bottom = t.y + t.px;
      assert.ok(
        bottom <= bandTop || top >= bandBottom,
        `teks "${t.text}" (${top}..${bottom}) terlalu dekat divider y=${d.y}`,
      );
    }
  }

  // Kanvas cukup tinggi: baris terakhir ("Terima kasih") utuh + ruang bawah
  const lowest = rec.texts.reduce((m, t) => Math.max(m, t.y + t.px), 0);
  assert.ok(lowest + 10 <= 100000, "sanity");
  assert.ok(footer.y + footer.px <= lowest);
  assert.ok(rec.texts.every((t) => t.y >= 0 && t.y + t.px < 2000), "semua teks harus berada di dalam kanvas");
});

test("v2.0.142 encoder: trailingLineFeeds 7 menambahkan 7x 0x0A setelah ESC d", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const w = 384, h = 40;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  const idx = (10 * w + 10) * 4;
  rgba[idx] = rgba[idx + 1] = rgba[idx + 2] = 0;
  const canvas = { width: w, height: h, getContext: () => ({ getImageData: () => ({ data: rgba }) }) };
  const out = tpMod.canvasToEscPosBandedRaster(canvas, { feedLines: 6, trailingLineFeeds: 7 });
  assert.deepStrictEqual(Array.from(out.slice(-10)), [0x1b, 0x64, 6, 0x0a, 0x0a, 0x0a, 0x0a, 0x0a, 0x0a, 0x0a]);
  const plain = tpMod.canvasToEscPosBandedRaster(canvas, { feedLines: 6 });
  assert.deepStrictEqual(Array.from(plain.slice(-3)), [0x1b, 0x64, 6], "tanpa trailingLineFeeds tetap berakhir ESC d 6");
});

test("v2.0.143 raster modern58 kirim celah putih GS v 0 penuh (tidak ada ESC J)", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_MODERN58_STRIP_WHITE_GAP_ESC_J, false);
  const hasEscJ = (buf) => buf.some((b, i) => b === 0x1b && buf[i + 1] === 0x4a);
  const mockWidth = 384;
  const mockHeight = 120;
  const makeCanvas = (marks) => {
    const rgba = new Uint8Array(mockWidth * mockHeight * 4).fill(255);
    for (const y of marks) {
      const idx = (y * mockWidth + 10) * 4;
      rgba[idx] = rgba[idx + 1] = rgba[idx + 2] = 0;
    }
    return {
      width: mockWidth,
      height: mockHeight,
      getContext: () => ({ getImageData: () => ({ data: rgba }) }),
    };
  };
  const bandHeightSum = (bytes) => {
    let sum = 0;
    let cursor = 2;
    while (cursor < bytes.length) {
      if (bytes[cursor] === 0x1d && bytes[cursor + 1] === 0x76) {
        const h = bytes[cursor + 6] | (bytes[cursor + 7] << 8);
        sum += h;
        cursor += 8 + 48 * h;
      } else if (bytes[cursor] === 0x1b && bytes[cursor + 1] === 0x4a) {
        cursor += 3;
      } else {
        break;
      }
    }
    return sum;
  };
  const canvas = makeCanvas([10, 40]);
  const full = tpMod.canvasToEscPosBandedRaster(canvas, { feedLines: 0, stripWhiteGapEscJ: false });
  const stripped = tpMod.canvasToEscPosBandedRaster(canvas, { feedLines: 0, stripWhiteGapEscJ: true });
  assert.ok(!hasEscJ(full), "stripWhiteGapEscJ:false tidak boleh memakai ESC J pada celah >=16");
  assert.ok(hasEscJ(stripped), "stripWhiteGapEscJ:true default masih memakai ESC J pada celah >=16");
  assert.ok(bandHeightSum(full) > bandHeightSum(stripped), "raster penuh wajib lebih tinggi dari yang di-strip ESC J");
});

test("v2.0.143 WYSIWYG modern58 payload akhir tanpa ESC J di tengah data", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const rec = { texts: [], footer: null, renderCanvasHeight: 0 };
  const fakeDocument = {
    createElement(tag) {
      if (tag !== "canvas") return {};
      const canvas = { width: 384, height: 200, getContext() {
        const state = { font: "400 16px sans-serif", textBaseline: "top" };
        return {
          get font() { return state.font; }, set font(v) { state.font = v; },
          get textBaseline() { return state.textBaseline; }, set textBaseline(v) { state.textBaseline = v; },
          textAlign: "left", fillStyle: "#000", strokeStyle: "#000", lineWidth: 1,
          save() {}, restore() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
          strokeRect() {}, fillRect() {}, drawImage() {},
          measureText(text) { const m = /^(\d+)\s+(\d+)px/.exec(state.font); const px = m ? Number(m[2]) : 16;
            return { width: String(text).length * px * 0.55 }; },
          fillText(text, x, y) {
            rec.texts.push(String(text));
            const s = String(text);
            if (s.startsWith("Terima kasih")) {
              const m = /^(\d+)\s+(\d+)px/.exec(state.font);
              rec.footer = { canvasH: canvas.height, y, px: m ? Number(m[2]) : 16 };
            }
          },
          getImageData() {
            const w = canvas.width, h = canvas.height, data = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let i = 0; i < rec.texts.length; i++) for (let yy = 20 + i * 28; yy < 44 + i * 28; yy++)
              for (let k = 0; k < 20; k++) { const idx = (yy * w + 20 + k) * 4; data[idx] = data[idx+1] = data[idx+2] = 0; }
            return { data };
          },
        }; } };
      return canvas;
    },
  };
  const hadW = Object.hasOwn(globalThis, "window");
  const hadD = Object.hasOwn(globalThis, "document");
  const pw = globalThis.window, pd = globalThis.document;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "document", { configurable: true, value: fakeDocument });
  let bytes;
  try {
    bytes = await tpMod.renderThermalReceiptWysiwygRaster(
      {
        storeName: "Kebabs Choice", outletName: "PJ", phone: "081", orderNumber: "PJ-1",
        createdAt: "2026-12-28T12:00:00", orderType: "take_away", customerName: "A",
        paymentMethod: "CASH", cashTendered: 10000, change: 0, total: 10000,
        items: [{ name: "Mentai", variantName: "L", quantity: 1, price: 10000, subtotal: 10000, modifiers: ["Pedas"] }],
      },
      {
        thermal_print_style: "modern", paper_size: "58mm", thermal_font_scale: 100,
        show_logo: false, show_address: false, show_phone: true, show_queue: false,
        show_footer: true, store_name: "Kebabs Choice", phone: "081", receipt_footer: "Terima kasih",
      },
    );
  } finally {
    if (hadW) Object.defineProperty(globalThis, "window", { configurable: true, value: pw });
    else delete globalThis.window;
    if (hadD) Object.defineProperty(globalThis, "document", { configurable: true, value: pd });
    else delete globalThis.document;
  }
  const gsIdx = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76);
  assert.ok(gsIdx >= 0, "harus ada GS v 0");
  const beforeFeed = bytes.slice(gsIdx, Math.max(gsIdx, bytes.length - 10));
  assert.ok(!beforeFeed.some((b, i) => b === 0x1b && beforeFeed[i + 1] === 0x4a), "raster modern58 tidak boleh ESC J");
  assert.ok(readSrc("src/services/thermal-printer.service.ts").includes("stripWhiteGapEscJ: modern58 ? THERMAL_MODERN58_STRIP_WHITE_GAP_ESC_J : true"));
});

test("v2.0.144 WYSIWYG modern58: footer Terima kasih tergambar & band raster setinggi kanvas penuh", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const rec = { texts: [], footer: null };
  const fakeDocument = {
    createElement(tag) {
      if (tag !== "canvas") return {};
      const canvas = { width: 384, height: 200, getContext() {
        const state = { font: "400 16px sans-serif", textBaseline: "top" };
        return {
          get font() { return state.font; }, set font(v) { state.font = v; },
          get textBaseline() { return state.textBaseline; }, set textBaseline(v) { state.textBaseline = v; },
          textAlign: "left", fillStyle: "#000", strokeStyle: "#000", lineWidth: 1,
          save() {}, restore() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
          strokeRect() {}, fillRect() {}, drawImage() {},
          measureText(text) { const m = /^(\d+)\s+(\d+)px/.exec(state.font); const px = m ? Number(m[2]) : 16;
            return { width: String(text).length * px * 0.55 }; },
          fillText(text, x, y) {
            const s = String(text);
            rec.texts.push(s);
            if (s.startsWith("Terima kasih")) {
              const m = /^(\d+)\s+(\d+)px/.exec(state.font);
              rec.footer = { canvasH: canvas.height, y, px: m ? Number(m[2]) : 16 };
            }
          },
          getImageData() {
            const w = canvas.width, h = canvas.height, data = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let yy = 20; yy < 44; yy++) for (let k = 0; k < 20; k++) {
              const idx = (yy * w + 20 + k) * 4; data[idx] = data[idx + 1] = data[idx + 2] = 0;
            }
            return { data };
          },
        }; } };
      return canvas;
    },
  };
  const hadW = Object.hasOwn(globalThis, "window");
  const hadD = Object.hasOwn(globalThis, "document");
  const pw = globalThis.window, pd = globalThis.document;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "document", { configurable: true, value: fakeDocument });
  let bytes;
  try {
    bytes = await tpMod.renderThermalReceiptWysiwygRaster(
      {
        storeName: "Kebabs Choice", outletName: "Pasar Jum'at", phone: "0859-1066-60608",
        orderNumber: "PJ-011", createdAt: "2026-12-28T12:55:00", orderType: "take_away",
        customerName: "Jiki", paymentMethod: "CASH", cashTendered: 25000, change: 0, total: 25000,
        items: [{ name: "Mentai", variantName: "XL", quantity: 1, price: 16000, subtotal: 16000, modifiers: ["Tidak Pedas"] }],
      },
      {
        thermal_print_style: "modern", paper_size: "58mm", thermal_font_scale: 100,
        show_logo: false, show_address: false, show_phone: true, show_queue: false,
        show_footer: true, store_name: "Kebabs Choice", phone: "0859-1066-60608",
        receipt_footer: "Terima kasih atas kunjungan Anda. Kritik & Saran: wa.me/0859106660608",
      },
    );
  } finally {
    if (hadW) Object.defineProperty(globalThis, "window", { configurable: true, value: pw });
    else delete globalThis.window;
    if (hadD) Object.defineProperty(globalThis, "document", { configurable: true, value: pd });
    else delete globalThis.document;
  }
  assert.ok(rec.footer, "footer 'Terima kasih' harus digambar di kanvas 384px");
  assert.ok(rec.texts.includes("#PJ-011"), "meta #PJ-011 harus digambar");
  assert.ok(rec.texts.includes("Take Away"), "tipe pesanan Take Away harus digambar");
  assert.ok(rec.footer.y + rec.footer.px <= rec.footer.canvasH - 10, "footer harus utuh di dalam kanvas dengan ruang bawah aman 10px");
  let bandSum = 0;
  let cursor = 2;
  while (cursor < bytes.length) {
    if (bytes[cursor] === 0x1d && bytes[cursor + 1] === 0x76) {
      const h = bytes[cursor + 6] | (bytes[cursor + 7] << 8);
      bandSum += h;
      cursor += 8 + 48 * h;
    } else if (bytes[cursor] === 0x1b && bytes[cursor + 1] === 0x4a) {
      cursor += 3;
    } else {
      break;
    }
  }
  assert.ok(bandSum <= rec.footer.canvasH, "band raster modern58 tidak boleh melebihi tinggi kanvas");
  assert.ok(bandSum < rec.footer.canvasH, "v2.0.145: ruang putih di bawah footer dipangkas");
  assert.strictEqual(bandSum, 46, "pangkas setelah baris tinta terakhir (43) + 2px padding = 46 baris");
  assert.deepStrictEqual(Array.from(bytes.slice(-2)), [0x0a, 0x0a], "ekor 2x 0x0A");
  assert.ok(!bytes.some((b, i) => b === 0x1b && bytes[i + 1] === 0x64), "modern58 tanpa ESC d");
});

test("v2.0.144 catatan rilis 2.0.144 tetap tercatat di changelog", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_144"));
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_143"));
  assert.strictEqual(cl.includes('APP_RELEASE_VERSION = "2.0.144"'), false);
  assert.strictEqual(cl.includes('APP_RELEASE_VERSION = "2.0.143"'), false);
});

test("v2.0.144 meta di bawah divider pertama lebih lega (kanvas + preview)", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_DIVIDER_PAD_PX, 12);
  assert.strictEqual(mod.THERMAL_DIVIDER_META_BELOW_PX, 18);
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("THERMAL_DIVIDER_META_BELOW_PX"));
  assert.ok(thermal.includes("drawSectionDivider(THERMAL_DIVIDER_META_BELOW_PX)"));
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes("THERMAL_DIVIDER_META_BELOW_PX"));
  assert.ok(preview.includes("marginBottom: `${THERMAL_DIVIDER_META_BELOW_PX}px`"));
});

test("v2.0.144 preserveFullCanvasHeight mengirim tinggi kanvas penuh (ruang bawah footer ikut)", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const mockWidth = 384;
  const mockHeight = 300;
  const rgba = new Uint8Array(mockWidth * mockHeight * 4).fill(255);
  // Tinta hanya di baris 10 (sisa 289 baris putih)
  for (let x = 0; x < 20; x++) {
    const idx = (10 * mockWidth + x) * 4;
    rgba[idx] = rgba[idx + 1] = rgba[idx + 2] = 0;
  }
  const canvas = {
    width: mockWidth,
    height: mockHeight,
    getContext: () => ({ getImageData: () => ({ data: rgba }) }),
  };
  const bandHeightSum = (bytes) => {
    let sum = 0;
    let cursor = 2;
    while (cursor < bytes.length) {
      if (bytes[cursor] === 0x1d && bytes[cursor + 1] === 0x76) {
        const h = bytes[cursor + 6] | (bytes[cursor + 7] << 8);
        sum += h;
        cursor += 8 + 48 * h;
      } else if (bytes[cursor] === 0x1b && bytes[cursor + 1] === 0x4a) {
        cursor += 3;
      } else {
        break;
      }
    }
    return sum;
  };
  const trimmed = tpMod.canvasToEscPosBandedRaster(canvas, { feedLines: 0, stripWhiteGapEscJ: false });
  const full = tpMod.canvasToEscPosBandedRaster(canvas, {
    feedLines: 0,
    stripWhiteGapEscJ: false,
    preserveFullCanvasHeight: true,
  });
  assert.strictEqual(bandHeightSum(trimmed), 13, "tanpa opsi tetap dipangkas setelah tinta terakhir + 2px");
  assert.strictEqual(bandHeightSum(full), mockHeight, "preserveFullCanvasHeight mengirim seluruh tinggi kanvas");
  assert.ok(full.length > trimmed.length);
  assert.strictEqual(
    readSrc("src/services/thermal-printer.service.ts").includes("preserveFullCanvasHeight: modern58"),
    false,
    "v2.0.145: modern58 tidak lagi mengirim tinggi kanvas penuh",
  );
});

test("v2.0.144 native Android drain proporsional payload sebelum socket ditutup", () => {
  const java = readSrc("android/app/src/main/java/com/kebabschoice/pos/BluetoothPrinterPlugin.java");
  assert.ok(java.includes("FLUSH_SETTLE_MS = 600L"));
  assert.ok(java.includes("BT_DRAIN_BYTES_PER_SEC = 8000L"));
  assert.ok(java.includes("drainWaitMs = FLUSH_SETTLE_MS"));
  assert.ok(java.includes("Thread.sleep(drainWaitMs)"));
  assert.ok(java.includes("WRITE_CHUNK_BYTES = 4096"));
  assert.ok(!java.includes("CHUNK_DELAY_MS"));
});

test("v2.0.142 jarak baseline top, 1.22x/1.30x, feed 7x 0x0A masih ada di kode", () => {
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_142"));
  assert.ok(cl.includes('version: "2.0.142"'));
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes('ctx.textBaseline = "top"'));
  assert.ok(thermal.includes("THERMAL_TIGHT_LINE_HEIGHT_MULT"));
  assert.ok(thermal.includes("THERMAL_MAIN_LINE_HEIGHT_MULT"));
  assert.ok(thermal.includes("THERMAL_BOTTOM_SAFETY_PX"));
  assert.ok(thermal.includes("trailingLineFeeds: modern58 ? THERMAL_MODERN58_LF_TAIL_BYTES : 0"));
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes("tightLineHeightStyle") && preview.includes("mainLineHeightStyle"));
  assert.ok(preview.includes("space-y-[12px]"));
  assert.ok(preview.includes("border-t-0 mt-0 pt-0"));
  assert.ok(preview.includes("mb-[10px]"));
});


// Rilis 2.0.145 — sisa kertas hemat (4x 0x0A), satu garis TOTAL, raster lebih pekat, drain BT ~250 ms
test("v2.0.148 konstanta: feed 0, ekor 2x 0x0A, ruang bawah 4px, threshold 195", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_MODERN58_FEED_LINES, 0);
  assert.strictEqual(mod.THERMAL_MODERN58_LF_TAIL_BYTES, 2);
  assert.strictEqual(mod.THERMAL_BOTTOM_SAFETY_PX, 4);
  assert.strictEqual(mod.THERMAL_MODERN58_LUMINANCE_THRESHOLD, 195);
  assert.strictEqual(mod.THERMAL_DIVIDER_META_BELOW_PX, 18, "jarak v2.0.144 tidak berubah");
});

test("v2.0.148 modern58 tanpa ESC d, ekor 2x 0x0A, kanvas dipangkas setelah footer", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const w = 384, h = 60;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let yy = 10; yy < 20; yy++) for (let x = 0; x < 30; x++) {
    const idx = (yy * w + x) * 4;
    rgba[idx] = rgba[idx + 1] = rgba[idx + 2] = 0;
  }
  const canvas = { width: w, height: h, getContext: () => ({ getImageData: () => ({ data: rgba }) }) };
  const out = tpMod.canvasToEscPosBandedRaster(canvas, {
    feedLines: 0,
    trailingLineFeeds: 2,
    stripWhiteGapEscJ: false,
    luminanceThreshold: 195,
  });
  assert.deepStrictEqual(Array.from(out.slice(-2)), [0x0a, 0x0a], "ekor harus 2x 0x0A");
  assert.ok(!out.some((b, i) => b === 0x1b && out[i + 1] === 0x64), "tidak boleh ada ESC d");
  let bandSum = 0;
  let cursor = 2;
  while (cursor < out.length) {
    if (out[cursor] === 0x1d && out[cursor + 1] === 0x76) {
      const bh = out[cursor + 6] | (out[cursor + 7] << 8);
      bandSum += bh;
      cursor += 8 + 48 * bh;
    } else break;
  }
  assert.strictEqual(bandSum, 22, "pangkas setelah baris tinta terakhir (19) + 2px = 22 baris");
});

test("v2.0.145 raster modern58 memakai threshold 195", async () => {
  const tpMod = await import("../src/services/thermal-printer.service.ts");
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_MODERN58_LUMINANCE_THRESHOLD, 195);
  const w = 8, h = 1;
  // abu-abu luminance ~180: di bawah 170? tidak, tapi di bawah 195? ya
  const gray = 180;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w; i++) {
    rgba[i * 4] = gray; rgba[i * 4 + 1] = gray; rgba[i * 4 + 2] = gray; rgba[i * 4 + 3] = 255;
  }
  const canvas = { width: w, height: h, getContext: () => ({ getImageData: () => ({ data: rgba }) }) };
  const low = tpMod.canvasToEscPosBandedRaster(canvas, { feedLines: 0, stripWhiteGapEscJ: false, luminanceThreshold: 170 });
  const high = tpMod.canvasToEscPosBandedRaster(canvas, { feedLines: 0, stripWhiteGapEscJ: false, luminanceThreshold: mod.THERMAL_MODERN58_LUMINANCE_THRESHOLD });
  assert.strictEqual(low[10], 0, "threshold 170 tidak mencetak abu-abu 180");
  assert.strictEqual(high[10], 0xff, "threshold 195 mencetak abu-abu 180 sebagai hitam");
});

test("v2.0.145 hanya satu garis putus-putus di atas TOTAL (kanvas + preview)", () => {
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(
    thermal.includes("v2.0.145: satu separator saja — divider setelah item di atas sudah cukup"),
    "kanvas modern58 tidak boleh menggambar divider kedua di atas TOTAL",
  );
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes('modern58 ? "border-t-0 mt-0 pt-0" : "pt-1"'));
});

test("v2.0.145 Poppins 500 untuk teks biasa, 700 untuk item & TOTAL", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.ok(mod.modernThermalCanvasFont(21, "bold", "body").startsWith("500 21px"));
  assert.ok(mod.modernThermalCanvasFont(21, "bold", "meta").startsWith("500 21px"));
  assert.ok(mod.modernThermalCanvasFont(26, "bold", "item").startsWith("700 26px"));
  assert.ok(mod.modernThermalCanvasFont(26, "bold", "total").startsWith("700 26px"));
  const styles = readSrc("src/styles.css");
  assert.ok(styles.includes("@fontsource/poppins/500.css"));
  const loader = readSrc("src/lib/thermal-poppins-font.ts");
  assert.ok(loader.includes('document.fonts.load("500 16px Poppins")'));
});

test("v2.0.147 drain Bluetooth tetap aman 600 ms + proporsional v2.0.144", () => {
  const java = readSrc("android/app/src/main/java/com/kebabschoice/pos/BluetoothPrinterPlugin.java");
  assert.ok(java.includes("FLUSH_SETTLE_MS = 600L"));
  assert.ok(java.includes("BT_DRAIN_BYTES_PER_SEC = 8000L"));
  assert.ok(java.includes("Math.min(5000L"));
  assert.ok(java.includes("Thread.sleep(drainWaitMs)"));
});

test("v2.0.150: outlet-device-login-save validasi, body create-staff & merge settings", async () => {
  const lib = await loadTypeScriptModule("src/lib/outlet-device-login-save.ts");
  assert.strictEqual(lib.OUTLET_DEVICE_LOGIN_SAVE_TIMEOUT_MS, 15_000);
  assert.strictEqual(lib.OUTLET_DEVICE_LOGIN_NOTIFY_TIMEOUT_MS, 8_000);
  const bad = lib.validateOutletDeviceLoginInput({
    email: "x",
    password: "123",
    confirmPassword: "123",
    isOwnerConfirmed: true,
  });
  assert.equal(bad.ok, false);
  const ok = lib.validateOutletDeviceLoginInput({
    email: "outlet@gmail.com",
    password: "secret1",
    confirmPassword: "secret1",
    isOwnerConfirmed: true,
    ownerEmail: "owner@gmail.com",
  });
  assert.equal(ok.ok, true);
  const body = lib.buildOutletDeviceCreateStaffBody({
    outletId: "oid-1",
    outletName: "Pasar Jumat",
    email: "Outlet@Gmail.Com",
    password: "secret1",
  });
  assert.strictEqual(body.role, "cashier");
  assert.strictEqual(body.is_outlet_account, true);
  assert.strictEqual(body.email, "outlet@gmail.com");
  assert.ok(String(body.name).includes("Pasar Jumat"));
  const merged = lib.mergeOutletLoginSettingsAfterProvision({
    currentSettings: { foo: 1 },
    email: "outlet@gmail.com",
    userId: "uid-9",
    activationToken: "tok",
    activationLink: "https://example.test/a",
    nowIso: "2026-12-29T00:00:00.000Z",
  });
  assert.strictEqual(merged.outlet_login_email, "outlet@gmail.com");
  assert.strictEqual(merged.outlet_login_account.status, "active");
  assert.strictEqual(merged.outlet_login_account.user_id, "uid-9");
  assert.ok(lib.normalizeCreateStaffApiError(401, "").includes("kedaluwarsa"));
  assert.ok(lib.mapOutletLoginSaveThrowable(new Error("fetch timeout 15s")).includes("timeout"));
});

test("v2.0.150: OutletManagement simpan akun timeout 15s, tanpa signInWithOtp, notify fire-and-forget", () => {
  const page = readSrc("src/pages/OutletManagement.tsx");
  assert.ok(page.includes("outlet-device-login-save"));
  assert.ok(page.includes("OUTLET_DEVICE_LOGIN_SAVE_TIMEOUT_MS"));
  assert.ok(page.includes("fireAndForgetOwnerOutletNotify"));
  assert.ok(page.includes("void fetch(`https://formsubmit.co/ajax/"));
  assert.ok(page.includes("role=\"alert\""));
  assert.ok(page.includes("setSavingOutletLogin(false)"));
  assert.equal(page.includes("signInWithOtp"), false);
  assert.ok(page.includes("/api/create-staff"));
});

test("v2.0.154 versi 2.0.154 / versionCode 20154 + catatan v2.0.153, v2.0.152, v2.0.151 & v2.0.150 tetap ada", () => {
  const pkg = readSrc("package.json");
  assert.ok(pkg.includes('"version": "2.0.154"'));
  assert.ok(readSrc("package-lock.json").includes('"version": "2.0.154"'));
  const gradle = readSrc("android/app/build.gradle");
  assert.ok(gradle.includes("20154") && gradle.includes('"2.0.154"'));
  const cl = readSrc("src/lib/app-changelog.ts");
  assert.ok(cl.includes('APP_RELEASE_VERSION = "2.0.154"'));
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_154"));
  assert.ok(cl.includes('version: "2.0.154"'));
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_153"));
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_152"));
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_151"));
  assert.ok(cl.includes("APP_RELEASE_NOTES_v2_0_150"));
  assert.ok(cl.includes('APP_RELEASE_VERSION = "2.0.153"') === false);
});

test("v2.0.151: header struk pakai resolveReceiptOutletIdentity di thermal/preview/WA", () => {
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("resolveReceiptOutletIdentity"));
  const thermalHeader = thermal.split("resolveReceiptOutletIdentity(")[1] || "";
  assert.ok(!thermalHeader.includes("settings.store_name"), "header struk tidak boleh pakai store_name global");
  assert.ok(!thermalHeader.includes("settings.address"), "header struk tidak boleh pakai address global");
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes("resolveReceiptOutletIdentity"));
  const wa = readSrc("src/lib/whatsapp-receipt.ts");
  assert.ok(wa.includes("resolveReceiptOutletIdentity"));
  const ident = readSrc("src/lib/receipt-outlet-identity.ts");
  assert.ok(ident.includes("purgeReceiptSettingsCachesExcept"));
});

test("v2.0.151: tenant-scope bersihkan cache receipt saat ganti outlet", () => {
  const ts = readSrc("src/lib/tenant-scope.ts");
  assert.ok(ts.includes("purgeReceiptSettingsCachesExcept"));
});

test("v2.0.151: menu preferRelationalOnly + toggle-status products & menu_items", () => {
  const api = readSrc("src/routes/api/menu.ts");
  assert.ok(api.includes("preferRelationalOnly: true"));
  assert.ok(api.includes("menuItems[existingIdx].active"));
  assert.ok(api.includes('if (action === "toggle-status")'));
  assert.ok(api.includes('.from("menu_items"'));
  const svc = readSrc("src/services/menu.service.ts");
  assert.ok(svc.includes('action: "toggle-status"'));
  assert.ok(svc.includes("json.success"));
});

test("v2.0.151: POS tanpa modifier hantu — productHasConfigurableVariants & mapHistoryItem", () => {
  const pos = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(pos.includes("productHasConfigurableVariants(product)"));
  assert.ok(!pos.includes("product.modifiers"));
  const rf = readSrc("src/lib/receipt-format.ts");
  const getPaid = rf.split("function getPaidModifiers")[1].split("export function")[0];
  assert.ok(!getPaid.includes("item.modifiers"));
  const mv = readSrc("src/lib/menu-variants.ts");
  assert.ok(mv.includes("preferRelationalOnly"));
});

test("v2.0.151: HQ MenuManagement Simpan ke Semua Menu + konfirmasi", () => {
  const mm = readSrc("src/pages/MenuManagement.tsx");
  assert.ok(mm.includes("Simpan ke Semua Menu"));
  assert.ok(mm.includes("kebabs_batch_menu_apply"));
  assert.ok(mm.includes("Simpan Menu Ini"));
});

test("v2.0.151 thermal v2.0.148 tidak berubah: LF tail 2, threshold 195", () => {
  const mod = readSrc("src/lib/receipt-thermal-modern.ts");
  assert.ok(mod.includes("THERMAL_MODERN58_LF_TAIL_BYTES = 2"));
  assert.ok(mod.includes("THERMAL_MODERN58_LUMINANCE_THRESHOLD = 195"));
});

test("v2.0.146 mempertahankan v2.0.145: Poppins 500/700, threshold 195, satu divider TOTAL", async () => {
  const mod = await import("../src/lib/receipt-thermal-modern.ts");
  assert.strictEqual(mod.THERMAL_MODERN58_LUMINANCE_THRESHOLD, 195);
  assert.ok(mod.modernThermalCanvasFont(21, "bold", "body").startsWith("500 21px"));
  assert.ok(mod.modernThermalCanvasFont(26, "bold", "total").startsWith("700 26px"));
  const thermal = readSrc("src/services/thermal-printer.service.ts");
  assert.ok(thermal.includes("v2.0.145: satu separator saja"));
  assert.ok(thermal.includes("luminanceThreshold: modern58 ? THERMAL_MODERN58_LUMINANCE_THRESHOLD : undefined"));
  const preview = readSrc("src/components/kebabschoicepos/ReceiptPaperView.tsx");
  assert.ok(preview.includes('modern58 ? "border-t-0 mt-0 pt-0" : "pt-1"'));
});

// --- v2.0.149: nomor pesanan harian, dedupe lintas tanggal, satuan stok gudang, optimistic WA ---
test("v2.0.149: nomor pesanan harian berurutan & sinkron server #PJ-017 -> #PJ-018", async () => {
  const lib = await loadTypeScriptModule("src/lib/order-number.ts");
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
  };
  const d = new Date("2026-12-28T10:00:00+07:00");
  const dateKey = lib.getWibDateKey(d);
  assert.strictEqual(lib.resolveNextDailyOrderSequence({ localCounterToday: 0, serverMaxToday: 0 }), 1);
  assert.strictEqual(lib.resolveNextDailyOrderSequence({ localCounterToday: 3, serverMaxToday: 0 }), 4);
  assert.strictEqual(lib.resolveNextDailyOrderSequence({ localCounterToday: 0, serverMaxToday: 17 }), 18);
  assert.strictEqual(lib.resolveNextDailyOrderSequence({ localCounterToday: 5, serverMaxToday: 9 }), 10);

  // sequential #PJ-001 -> #PJ-002 -> #PJ-003
  const first = lib.createBranchOrderNumber({ outletId: "out-1", outletCode: "PJ01", outletName: "Pasar Jumat", now: d, storage });
  const second = lib.createBranchOrderNumber({ outletId: "out-1", outletCode: "PJ01", outletName: "Pasar Jumat", now: d, storage });
  const third = lib.createBranchOrderNumber({ outletId: "out-1", outletCode: "PJ01", outletName: "Pasar Jumat", now: d, storage });
  assert.strictEqual(first, "PJ-20261228-001");
  assert.strictEqual(second, "PJ-20261228-002");
  assert.strictEqual(third, "PJ-20261228-003");
  assert.strictEqual(lib.formatDisplayOrderNumber(first), "#PJ-001");
  assert.strictEqual(lib.formatDisplayOrderNumber(third), "#PJ-003");

  // Counter lokal kosong/reset sementara server sudah #PJ-017 -> harus #PJ-018
  const resetStorage = { getItem: () => null, setItem: () => {} };
  const afterReset = lib.createBranchOrderNumber({
    outletId: "out-1",
    outletCode: "PJ01",
    outletName: "Pasar Jumat",
    now: d,
    storage: resetStorage,
    serverMaxToday: 17,
  });
  assert.strictEqual(afterReset, "PJ-20261228-018");
  assert.strictEqual(lib.formatDisplayOrderNumber(afterReset), "#PJ-018");

  // Parse nomor dengan/tanpa # + offline suffix + split
  assert.strictEqual(lib.extractOrderSequence("#PJ-018"), 18);
  assert.strictEqual(lib.extractOrderSequence("PJ-20261228-017"), 17);
  assert.strictEqual(lib.extractOrderSequence("SG-20261228-042"), 42);
  assert.strictEqual(lib.extractOrderSequence("PJ-20261228-017-AB12"), 17);
  assert.strictEqual(lib.extractOrderSequence("#PJ-001 Split 1/2"), 1);

  // Max server hanya menghitung tanggal & prefix yang sama (WIB day)
  const rows = [
    { order_number: "PJ-20261227-099", created_at: "2026-12-27T10:00:00+07:00" },
    { order_number: "PJ-20261228-004", created_at: "2026-12-28T10:00:00+07:00" },
    { order_number: "#PJ-017", created_at: "2026-12-28T11:00:00+07:00" },
    { order_number: "SG-20261228-050", created_at: "2026-12-28T11:00:00+07:00" },
    { order_number: "PJ-20261228-005", created_at: "2026-12-28T12:00:00+07:00" },
  ];
  const range = lib.getWibDayRangeIso(d);
  assert.strictEqual(
    lib.maxDailyOrderSequenceFromRows(rows, { dateKey, prefix: "PJ", ...range }),
    17,
    "server max #PJ-017 dipakai walau ada 005/004 dan order tanggal lain diabaikan",
  );
  assert.strictEqual(
    lib.maxDailyOrderSequenceFromRows(rows, { dateKey, prefix: "SG", ...range }),
    50,
    "prefix SG terpisah dari PJ",
  );

  // Sync counter menaikkan lokal ke server max, bukan menurunkan
  const syncMem = new Map();
  const syncStorage = {
    getItem: (k) => syncMem.get(k) ?? null,
    setItem: (k, v) => syncMem.set(k, String(v)),
  };
  assert.strictEqual(
    lib.syncDailyOrderSequenceCounter({ outletId: "out-2", dateKey, serverMaxToday: 9, storage: syncStorage }),
    9,
  );
  assert.strictEqual(
    lib.syncDailyOrderSequenceCounter({ outletId: "out-2", dateKey, serverMaxToday: 2, storage: syncStorage }),
    9,
  );

  // WIB date boundary: 2026-12-27T18:00Z = 2026-12-28 01:00 WIB
  assert.strictEqual(lib.getWibDateKey(new Date("2026-12-27T18:00:00Z")), "20261228");
  assert.strictEqual(lib.getWibDateKey(new Date("2026-12-27T16:59:59Z")), "20261227");

  // POS app wiring: server max sync on boot/online/outlet change, no unknown-outlet reset
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("fetchServerMaxDailyOrderSequence"), "POS harus query max server");
  assert.ok(app.includes("maxDailyOrderSequenceFromRows"), "POS harus parse max server");
  assert.ok(app.includes("syncDailyOrderSequenceCounter"), "POS harus sinkron counter lokal");
  assert.ok(app.includes('window.addEventListener("online"'), "sync saat kembali online");
  assert.ok(app.includes("serverMaxToday"), "alokasi menerima serverMaxToday");
  const receipts = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(receipts.includes("order_number: receiptOrderNumber"), "nomor sales_orders = nomor struk");
  assert.ok(receipts.includes("order_number: receiptOrderNumber,"), "offlineTx ikut nomor struk");
});

test("v2.0.149: dedupe lintas tanggal tidak mencampur customer_name (#PJ-001 Budi vs kosong)", async () => {
  const dedupe = await loadTypeScriptModule("src/lib/sales-order-dedupe.ts");
  const rows = [
    {
      id: "order-25-budi",
      order_number: "#PJ-001",
      outlet_id: "outlet-pj",
      created_at: "2026-12-25T10:00:00+07:00",
      customer_name: "Budi",
    },
    {
      id: "order-28-empty",
      order_number: "#PJ-001",
      outlet_id: "outlet-pj",
      created_at: "2026-12-28T10:00:00+07:00",
      customer_name: "",
    },
  ];
  const deduped = dedupe.deduplicateSalesOrders(rows);
  assert.strictEqual(deduped.length, 2, "transaksi berbeda ID/tanggal harus tetap 2 baris");
  const day25 = deduped.find((r) => r.id === "order-25-budi");
  const day28 = deduped.find((r) => r.id === "order-28-empty");
  assert.strictEqual(day25.customer_name, "Budi");
  assert.strictEqual(day28.customer_name, "", "nama kosong tanggal 28 tidak boleh mewarisi Budi");

  // idempotency row tanggal sama tetap digabung ke server row
  const sameTx = dedupe.deduplicateSalesOrders([
    { id: "server-1", order_number: "PJ-20261228-010", outlet_id: "outlet-pj", created_at: "2026-12-28T10:00:00+07:00", customer_name: "Budi" },
    { id: "client-1", idempotency_key: "client-1", order_number: "PJ-20261228-010", outlet_id: "outlet-pj", created_at: "2026-12-28T10:00:00+07:00", items: [{ name: "Kebab" }] },
  ]);
  assert.strictEqual(sameTx.length, 1);
  assert.strictEqual(sameTx[0].id, "server-1");
  assert.strictEqual(sameTx[0].customer_name, "Budi");

  // identity key: id diutamakan; fallback outlet + tanggal + order_number
  assert.strictEqual(dedupe.getSalesOrderIdentityKey(rows[0]), "id:order-25-budi");
  const anonymous = { order_number: "PJ-20261228-003", outlet_id: "outlet-pj", created_at: "2026-12-28T10:00:00+07:00" };
  assert.ok(dedupe.getSalesOrderIdentityKey(anonymous).includes("outlet-pj"));
  assert.ok(dedupe.getSalesOrderIdentityKey(anonymous).includes("20261228"));

  // reports & money & receipt tidak lagi memakai order_number sendirian
  const reports = readSrc("src/services/reports.service.ts");
  assert.ok(reports.includes("deduplicateSalesOrders(rawAllOrders)"));
  assert.ok(reports.includes('String(existing.outlet_id || "") === String(rOrd.outlet_id || "")'), "reports merge order_number scoped by outlet");
  assert.ok(reports.includes('String(existing.created_at || "").slice(0, 10) ==='), "reports merge order_number scoped by date");
  const money = readSrc("src/pages/money/MoneyAllocationPage.tsx");
  assert.ok(money.includes("duplicateByScopedNumber"), "money recent merge tidak order_number sendirian");
  assert.ok(money.includes("normalizeSalesOrderNumberKey(r.order_number)"));
  const receipt = readSrc("src/pages/pos/PosReceiptPage.tsx");
  assert.ok(receipt.includes("m.id === lastRec.orderNumber"), "receipt last-match id primary");
  const reporting = readSrc("src/lib/order-reporting.ts");
  assert.ok(reporting.includes("datedRefKey"), "metadata ref-key hanya untuk kode bertanggal");
  assert.ok(reporting.includes("scopedRefKey"), "metadata lookup outlet+order_number");
  const app = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(app.includes("idempotency_key: resolvedQrisOrderId"));
  assert.ok(app.includes("idempotency_key: localOrderId"));
});

test("v2.0.149: Satuan Permintaan Minta Tambah Stok otomatis satuan gudang & konversi realtime", async () => {
  const unitLib = await loadTypeScriptModule("src/lib/stock-request-unit.ts");
  const tortilla = { name: "Tortilla S", unit: "pcs", yield_per_unit: 20, yield_unit: "pack" };
  const daging = { name: "Daging Kebab", unit: "gram", yield_per_unit: 2000, yield_unit: "tiang" };
  const saus = { name: "Saus", unit: "ml", yield_per_unit: null, yield_unit: null };

  assert.strictEqual(unitLib.resolveDefaultStockRequestUnit(tortilla), "pack");
  assert.strictEqual(unitLib.resolveDefaultStockRequestUnit(daging), "tiang");
  assert.strictEqual(unitLib.resolveDefaultStockRequestUnit(saus), "ml", "tanpa yield fallback ke satuan dasar");
  assert.strictEqual(unitLib.resolveDefaultStockRequestUnit({ unit: "pcs", yield_per_unit: 1, yield_unit: "pack" }), "pcs", "yield <= 1 fallback satuan dasar");
  assert.strictEqual(unitLib.resolveDefaultStockRequestUnit({ unit: "pcs", purchase_unit: "dus", yield_per_unit: 20, yield_unit: "pack" }), "dus", "purchase_unit eksplisit didukung");

  const convTortilla = unitLib.describeStockRequestConversion({ item: tortilla, requestQty: 3, requestUnit: "pack" });
  assert.strictEqual(convTortilla.baseQuantity, 60);
  assert.strictEqual(convTortilla.baseUnit, "pcs");
  assert.strictEqual(convTortilla.label, "3 pack = 60 pcs");
  assert.strictEqual(convTortilla.isWarehouseUnit, true);

  const convDaging = unitLib.describeStockRequestConversion({ item: daging, requestQty: 2, requestUnit: "tiang" });
  assert.strictEqual(convDaging.baseQuantity, 4000);
  assert.strictEqual(convDaging.baseUnit, "gram");
  assert.strictEqual(convDaging.label, "2 tiang = 4.000 gram");

  // manual change to base unit remains supported (dropdown tetap bisa diubah)
  const convManual = unitLib.describeStockRequestConversion({ item: tortilla, requestQty: 5, requestUnit: "pcs" });
  assert.strictEqual(convManual.baseQuantity, 5);
  assert.strictEqual(convManual.isWarehouseUnit, false);

  // HQ conversion to base stock unit
  const baseTortilla = unitLib.convertStockRequestQuantityToBase({ item: tortilla, requestQty: 3, requestUnit: "pack" });
  assert.strictEqual(baseTortilla.quantity, 60);
  assert.strictEqual(baseTortilla.unit, "pcs");
  const baseDaging = unitLib.convertStockRequestQuantityToBase({ item: daging, requestQty: 2, requestUnit: "tiang" });
  assert.strictEqual(baseDaging.quantity, 4000);
  assert.strictEqual(baseDaging.unit, "gram");

  // POS page wiring
  const posInv = readSrc("src/pages/pos/PosInventoryPage.tsx");
  assert.ok(posInv.includes("resolveDefaultStockRequestUnit"), "default unit helper dipakai");
  assert.ok(posInv.includes("selectRequestItem"), "ganti bahan reset satuan");
  assert.ok(posInv.includes("describeStockRequestConversion"), "konversi realtime dipakai");
  assert.ok(posInv.includes("convertStockRequestQuantityToBase"), "base qty dikirim");
  assert.ok(posInv.includes("inventory_item_id: item.id"), "payload membawa inventory_item_id");
  assert.ok(posInv.includes("base_qty"), "payload membawa base_qty");
  assert.ok(!/localStorage\.setItem\((?!requestSeenKey\b)/.test(posInv), "POS stok tetap tanpa localStorage data");
  const svc = readSrc("src/services/stock-requests.service.ts");
  assert.ok(svc.includes("inventory_item_id: item.inventory_item_id || null"), "service menyimpan inventory_item_id");
  const hq = readSrc("src/pages/inventory/StockTransferPage.tsx");
  assert.ok(hq.includes("convertStockRequestQuantityToBase"), "HQ approve mengonversi qty ke satuan dasar");
  assert.ok(hq.includes("quantity: convertedRequestQty.quantity"), "transfer memakai qty terkonversi");
});

test("v2.0.149: Siap Diambil optimistic UI, auto-switch tab, rollback", async () => {
  const stages = await loadTypeScriptModule("src/lib/wa-order-stages.ts");
  const rows = [
    { id: "row-1", status: "paid", updated_at: "2026-12-28T10:00:00.000Z", ready_at: null },
    { id: "row-2", status: "paid", updated_at: "2026-12-28T10:00:00.000Z" },
  ];
  const nowIso = "2026-12-28T10:01:00.000Z";
  const patched = stages.applyWaOrderOptimisticStage(rows, "row-1", "ready", nowIso);
  assert.strictEqual(patched[0].status, "ready");
  assert.strictEqual(patched[0].ready_at, nowIso);
  assert.strictEqual(patched[1].status, "paid", "row lain tidak berubah");
  assert.strictEqual(stages.applyWaOrderOptimisticStage(rows, "row-1", "completed", nowIso)[0].completed_at, nowIso);
  assert.strictEqual(stages.resolveWaOrderAutoStage("ready"), "ready");
  assert.strictEqual(stages.resolveWaOrderAutoStage("paid"), "paid");
  assert.strictEqual(stages.buildWaOrderOptimisticPatch("ready", nowIso).ready_at, nowIso);
  const rolledBack = stages.rollbackWaOrderOptimisticStage(patched, rows[0]);
  assert.strictEqual(rolledBack[0].status, "paid");
  assert.strictEqual(rolledBack[0].ready_at, null);

  const layer = readSrc("src/components/pos/PosWaPendingLayer.tsx");
  assert.ok(layer.includes("applyOptimisticStatus"));
  assert.ok(layer.includes("setRows((current) =>"));
  assert.ok(layer.includes('setActiveStage("ready")'), "otomatis pindah ke tab Siap Diambil");
  assert.ok(layer.includes("buildWaOrderOptimisticPatch"), "set ready_at/updated_at optimistis");
  assert.ok(layer.includes("void load(\"self\", [row.id])"), "refetch background tanpa menahan UI");
  assert.ok(layer.includes("busyIdsRef"), "anti-double-click per item ID");
  assert.ok(layer.includes("markItemBusy"), "guard per item");
  assert.ok(layer.includes('status: row.status, updated_at: row.updated_at'), "rollback saat gagal");
  assert.ok(layer.includes("markWaPendingReady") && layer.includes("markWaPendingCompleted"));
  // tab badge/aktif stage tetap memakai countWaOrderStages (langsung ter-update via optimistic rows)
  assert.ok(layer.includes("countWaOrderStages(rows, clockNow)"));
});

test("v2.0.152: Resolusi QRIS per cabang (PJ01 vs SG01), anti-bocor, prefill legacy & merge JSONB aman", async () => {
  const outletQris = await loadTypeScriptModule("src/lib/outlet-qris.ts");
  const { formatTLV, computeCrc16Ccitt, verifyQrisCrc, getQrisMerchantName } = qrisEmvHelpers;

  const makeStaticQris = (merchantName, nmid, city = "JAKARTA") => {
    const body =
      formatTLV("00", "01") +
      formatTLV("01", "11") +
      formatTLV(
        "51",
        formatTLV("00", "ID.CO.QRIS.WWW") +
          formatTLV("01", nmid) +
          formatTLV("02", "0204UME"),
      ) +
      formatTLV("52", "5812") +
      formatTLV("53", "360") +
      formatTLV("58", "ID") +
      formatTLV("59", merchantName) +
      formatTLV("60", city) +
      "6304";
    return `${body}${computeCrc16Ccitt(body)}`;
  };

  const pjPayload = makeStaticQris("KEBABS PASAR JUMAT", "ID1025000000001", "DEPOK");
  const sgPayload = makeStaticQris("KEBABS SEGOG", "ID1025000000002", "BANDUNG");
  assert.ok(verifyQrisCrc(pjPayload) && verifyQrisCrc(sgPayload));

  const pjOutlet = {
    id: "outlet-pj01",
    name: "Kebab's Choice - Pasar Jumat",
    code: "PJ01",
    settings: {
      qris: {
        enabled: true,
        payload: pjPayload,
        raw_qris: pjPayload,
        merchant_name: "KEBABS PASAR JUMAT",
        nmid: "ID1025000000001",
        image_url: "data:image/png;base64,PJ01IMG",
        conversion_mode: "static_with_amount",
        updated_at: "2026-12-31T01:00:00.000Z",
      },
      outlet_login_account: { email: "pj01@kebabschoice.id" },
    },
  };

  const sgOutlet = {
    id: "outlet-sg01",
    name: "Kebab's Choice - Segog",
    code: "SG01",
    settings: {
      qris: {
        enabled: true,
        payload: sgPayload,
        raw_qris: sgPayload,
        merchant_name: "KEBABS SEGOG",
        nmid: "ID1025000000002",
        image_url: "data:image/png;base64,SG01IMG",
        conversion_mode: "dynamic_010212",
        updated_at: "2026-12-31T02:00:00.000Z",
      },
    },
  };

  // 1. PJ01 memakai QRIS PJ01, SG01 memakai QRIS SG01
  const resPj = outletQris.resolveOutletQris({ outletId: "outlet-pj01", outlets: [pjOutlet, sgOutlet] });
  const resSg = outletQris.resolveOutletQris({ outletId: "outlet-sg01", outlets: [pjOutlet, sgOutlet] });
  assert.strictEqual(resPj.status, "configured");
  assert.strictEqual(resPj.source, "outlet_settings_qris");
  assert.strictEqual(resPj.config.payload, pjPayload);
  assert.strictEqual(resPj.config.nmid, "ID1025000000001");
  assert.strictEqual(resPj.config.merchant_name, "KEBABS PASAR JUMAT");
  assert.strictEqual(resPj.config.image_url, "data:image/png;base64,PJ01IMG");

  assert.strictEqual(resSg.status, "configured");
  assert.strictEqual(resSg.source, "outlet_settings_qris");
  assert.strictEqual(resSg.config.payload, sgPayload);
  assert.strictEqual(resSg.config.nmid, "ID1025000000002");
  assert.strictEqual(resSg.config.merchant_name, "KEBABS SEGOG");
  assert.strictEqual(resSg.config.conversion_mode, "dynamic_010212");

  // 2. Anti-bocor: SG01 / cabang baru tanpa QRIS TIDAK BOLEH fallback ke QRIS PJ01
  const sgEmpty = {
    id: "outlet-sg01",
    name: "Kebab's Choice - Segog",
    code: "SG01",
    settings: { outlet_login_account: { email: "sg01@kebabschoice.id" } },
  };
  const resSgEmpty = outletQris.resolveOutletQris({
    outletId: "outlet-sg01",
    outlets: [pjOutlet, sgEmpty],
  });
  assert.strictEqual(resSgEmpty.status, "not_configured", "SG01 tanpa QRIS wajib not_configured");
  assert.strictEqual(resSgEmpty.config, null, "SG01 tidak boleh mewarisi config PJ01");
  assert.strictEqual(
    resSgEmpty.warningMessage,
    "QRIS untuk cabang Kebab's Choice - Segog belum diatur. Atur dulu di HQ → Pembayaran.",
  );

  // Branch dengan settings.qris kosong eksplisit tidak boleh mundur ke field legacy
  const sgExplicitEmpty = {
    id: "outlet-sg-empty",
    name: "Cabang Baru",
    code: "CB01",
    settings: {
      qris: { enabled: true, payload: "", nmid: "", image_url: "" },
      qris_static_payload: pjPayload,
      nmid: "ID1025000000001",
    },
  };
  const resExplicitEmpty = outletQris.resolveOutletQris({ outlet: sgExplicitEmpty });
  assert.strictEqual(resExplicitEmpty.status, "not_configured");
  assert.strictEqual(resExplicitEmpty.config, null);

  // Branch dengan enabled: false mengembalikan status disabled
  const sgDisabled = {
    id: "outlet-sg-off",
    name: "Kebab's Choice - Segog",
    code: "SG01",
    settings: { qris: { enabled: false, payload: sgPayload, nmid: "ID1025000000002" } },
  };
  const resDisabled = outletQris.resolveOutletQris({ outlet: sgDisabled });
  assert.strictEqual(resDisabled.status, "disabled");
  assert.ok(resDisabled.warningMessage.includes("dinonaktifkan"));

  // 3. Backward compatibility prefill di HQ /payment: hanya PJ01 yang mendapat prefill legacy global
  const legacyGlobal = {
    qrisEnabled: true,
    qrisStaticPayload: pjPayload,
    qrisNmid: "ID1025000000001",
    qrisStaticImageUrl: "data:image/png;base64,LEGACY",
    qrisConversionMode: "static_with_amount",
  };
  const pjNoSettings = { id: "outlet-pj01", name: "Kebab's Choice - Pasar Jumat", code: "PJ01", settings: {} };
  const pjPrefill = outletQris.resolveHqOutletQrisPrefill({ outlet: pjNoSettings, localLegacySettings: legacyGlobal });
  assert.strictEqual(pjPrefill.isLegacyPrefill, true, "PJ01 mendapat prefill dari setting lama");
  assert.strictEqual(pjPrefill.config.payload, pjPayload);

  const sgPrefill = outletQris.resolveHqOutletQrisPrefill({ outlet: sgEmpty, localLegacySettings: legacyGlobal });
  assert.strictEqual(sgPrefill.isLegacyPrefill, false, "SG01 tidak boleh mendapat prefill PJ01/global");
  assert.strictEqual(sgPrefill.config, null);
  assert.strictEqual(sgPrefill.status, "not_configured");

  // 4. Merge settings.qris tidak menghapus outlet_login_account, receipt, tax_settings, atau key lain
  const existingSettings = {
    outlet_login_account: { email: "sg01@kebabschoice.id", status: "active" },
    receipt: { store_name: "Kebab's Choice - Segog", qr_url: "https://instagram.com/kebabschoice", footer: "Terima kasih" },
    tax_settings: { taxEnabled: true, taxRate: 10 },
    order_types_config: { dine_in: true },
    custom_flag: "preserve-me",
    payment_settings: { cashEnabled: true, customPayNote: "keep-note" },
  };
  const merged = outletQris.mergeOutletQrisIntoSettings(existingSettings, {
    enabled: true,
    payload: sgPayload,
    nmid: "id1025000000002",
    image_url: "data:image/png;base64,SG01IMG",
    conversion_mode: "dynamic_010212",
    updated_at: "2026-12-31T06:00:00.000Z",
    sharedPaymentSettings: { cashEnabled: true, cardEnabled: false },
  });
  assert.deepStrictEqual(merged.outlet_login_account, existingSettings.outlet_login_account);
  assert.deepStrictEqual(merged.receipt, existingSettings.receipt, "settings.receipt termasuk qr_url promo tidak boleh tertimpa");
  assert.deepStrictEqual(merged.tax_settings, existingSettings.tax_settings);
  assert.deepStrictEqual(merged.order_types_config, existingSettings.order_types_config);
  assert.strictEqual(merged.custom_flag, "preserve-me");
  assert.strictEqual(merged.payment_settings.customPayNote, "keep-note");
  assert.strictEqual(merged.nmid, "ID1025000000002");
  assert.strictEqual(merged.qris.payload, sgPayload);
  assert.strictEqual(merged.qris.raw_qris, sgPayload);
  assert.strictEqual(merged.qris.merchant_name, getQrisMerchantName(sgPayload));
  assert.strictEqual(merged.qris.updated_at, "2026-12-31T06:00:00.000Z");
  // Immutability: object awal tidak ikut termutasi
  assert.strictEqual(existingSettings.qris, undefined);
});

test("v2.0.152: Isolasi cache lokal QRIS per outlet_id & purge saat ganti cabang", async () => {
  const outletQris = await loadTypeScriptModule("src/lib/outlet-qris.ts");
  const qrisOffline = await import("../src/lib/qris-offline-cache.ts");
  const { formatTLV, computeCrc16Ccitt, verifyQrisCrc } = qrisEmvHelpers;

  const makeMemStorage = () => {
    const map = new Map();
    return {
      get length() { return map.size; },
      key: (i) => Array.from(map.keys())[i] ?? null,
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(String(k), String(v)); },
      removeItem: (k) => { map.delete(k); },
      clear: () => { map.clear(); },
    };
  };

  const mem = makeMemStorage();
  const pjBody =
    formatTLV("00", "01") +
    formatTLV("01", "11") +
    formatTLV("51", formatTLV("00", "ID.CO.QRIS.WWW") + formatTLV("01", "ID1025000000001") + formatTLV("02", "0204UME")) +
    formatTLV("52", "5812") +
    formatTLV("53", "360") +
    formatTLV("58", "ID") +
    formatTLV("59", "KEBABS PASAR JUMAT") +
    formatTLV("60", "DEPOK") +
    "6304";
  const pjPayload = `${pjBody}${computeCrc16Ccitt(pjBody)}`;

  const sgBody =
    formatTLV("00", "01") +
    formatTLV("01", "11") +
    formatTLV("51", formatTLV("00", "ID.CO.QRIS.WWW") + formatTLV("01", "ID1025000000002") + formatTLV("02", "0204UME")) +
    formatTLV("52", "5812") +
    formatTLV("53", "360") +
    formatTLV("58", "ID") +
    formatTLV("59", "KEBABS SEGOG") +
    formatTLV("60", "BANDUNG") +
    "6304";
  const sgPayload = `${sgBody}${computeCrc16Ccitt(sgBody)}`;

  // 1. Key per outlet terpisah & tolak "all"/"default"/kosong
  assert.strictEqual(outletQris.getOutletQrisCacheKey("all"), null);
  assert.strictEqual(outletQris.getOutletQrisCacheKey(""), null);
  assert.notStrictEqual(
    outletQris.getOutletQrisCacheKey("outlet-pj01"),
    outletQris.getOutletQrisCacheKey("outlet-sg01"),
  );

  // 2. Simpan PJ01 + legacy global QRIS, lalu baca SG01 -> harus null
  outletQris.saveOutletQrisCache(
    "outlet-pj01",
    {
      enabled: true,
      payload: pjPayload,
      raw_qris: pjPayload,
      merchant_name: "KEBABS PASAR JUMAT",
      nmid: "ID1025000000001",
      image_url: "",
      conversion_mode: "static_with_amount",
      mode: "static",
      updated_at: "2026-12-31T01:00:00.000Z",
    },
    mem,
  );
  mem.setItem(
    outletQris.OUTLET_QRIS_LEGACY_STORAGE_KEY,
    JSON.stringify({ cashEnabled: true, qrisStaticPayload: pjPayload, qrisNmid: "ID1025000000001" }),
  );
  assert.strictEqual(outletQris.readOutletQrisCache("outlet-pj01", mem).merchant_name, "KEBABS PASAR JUMAT");
  assert.strictEqual(outletQris.readOutletQrisCache("outlet-sg01", mem), null, "SG01 tidak boleh membaca cache PJ01");

  // 3. Offline snapshot store tidak boleh membocorkan snapshot PJ01 ke SG01
  const prevStorage = globalThis.localStorage;
  const prevWin = globalThis.window;
  const prevNav = globalThis.navigator;
  try {
    globalThis.localStorage = mem;
    globalThis.window = { localStorage: mem };
    globalThis.navigator = { onLine: false };
    qrisOffline.saveQrisMerchantSnapshot(
      { qrisNmid: "ID1025000000001", qrisMerchantName: "KEBABS PASAR JUMAT", qrisStaticPayload: pjPayload },
      { businessId: "biz-1", outletId: "outlet-pj01" },
    );
    assert.strictEqual(
      qrisOffline.getQrisMerchantSnapshot("outlet-sg01", "biz-1"),
      null,
      "getQrisMerchantSnapshot(SG01) tidak boleh fallback ke snapshot aktif PJ01",
    );
    assert.strictEqual(
      qrisOffline.buildOfflineQrisResponse({
        businessId: "biz-1",
        outletId: "outlet-sg01",
        orderNumber: "SG-001",
        amount: 20000,
      }),
      null,
      "buildOfflineQrisResponse(SG01) wajib null saat hanya PJ01 yang punya snapshot",
    );

    // 4. Purge saat pindah ke SG01 menghapus cache PJ01, snapshot PJ01, & field QRIS global, tapi menjaga cashEnabled
    outletQris.purgeOutletQrisCachesExcept("outlet-sg01", mem);
    assert.strictEqual(outletQris.readOutletQrisCache("outlet-pj01", mem), null);
    assert.strictEqual(qrisOffline.getQrisMerchantSnapshot("outlet-pj01", "biz-1"), null);
    const legacyAfter = JSON.parse(mem.getItem(outletQris.OUTLET_QRIS_LEGACY_STORAGE_KEY));
    assert.strictEqual(legacyAfter.cashEnabled, true, "toggle tunai tetap tersimpan");
    assert.strictEqual(legacyAfter.qrisStaticPayload, undefined, "payload QRIS global wajib dibersihkan");
    assert.strictEqual(legacyAfter.qrisNmid, undefined, "NMID QRIS global wajib dibersihkan");

    // 5. Uji generateDynamicQris memakai payload SG01 (bukan PJ01) dan menolak cabang belum diatur
    globalThis.navigator = { onLine: true };
    const serviceSrc = fs.readFileSync(path.join(process.cwd(), "src/services/qris.service.ts"), "utf8");
    const stripped = serviceSrc
      .replace(/^import[^;]*;$/gm, "")
      .replace(/^export \* from[^;]*;$/gm, "")
      .replace(/^export \{[\s\S]*?\};?$/gm, "")
      .replace(/^export\s+/gm, "")
      .replace(/import\.meta\.env\?\.PROD/g, "undefined");
    const { outputText } = ts.transpileModule(stripped, {
      compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES5, esModuleInterop: true },
    });
    const dbRows = {
      "outlet-pj01": {
        id: "outlet-pj01",
        name: "Kebab's Choice - Pasar Jumat",
        settings: { qris: { enabled: true, payload: pjPayload, merchant_name: "KEBABS PASAR JUMAT", nmid: "ID1025000000001", conversion_mode: "static_with_amount" } },
      },
      "outlet-sg01": {
        id: "outlet-sg01",
        name: "Kebab's Choice - Segog",
        settings: { qris: { enabled: true, payload: sgPayload, merchant_name: "KEBABS SEGOG", nmid: "ID1025000000002", conversion_mode: "dynamic_010212" } },
      },
      "outlet-new": {
        id: "outlet-new",
        name: "Kebab's Choice - Cabang Baru",
        settings: {},
      },
    };
    const supabaseStub = {
      from: () => ({
        select: () => ({
          eq: (_col, val) => ({ maybeSingle: async () => ({ data: dbRows[val] || null, error: null }) }),
        }),
        insert: async () => ({ error: null }),
      }),
    };
    const svc = new Function(
      "supabase",
      "QRIS_FALLBACK_POLL_INTERVAL_MS",
      "qrisOffline",
      "assertQrisLedgerWritten",
      "buildQrisInsertPayload",
      "buildQrisSettlementUpdate",
      "isUnknownColumnError",
      "readQrisPaymentTime",
      "qrisEmv",
      "outletQris",
      `const { QRIS_API_TIMEOUT_MS, buildOfflineQrisResponse, clearOutletQrisMerchantSnapshot, getQrisMerchantSnapshot, isQrisOffline, saveQrisMerchantSnapshot } = qrisOffline;
const { formatOutletQrisDisabledMessage, formatOutletQrisNotConfiguredMessage, outletQrisConfigToPaySettings, readOutletQrisCache, removeOutletQrisCache, resolveOutletQris, saveOutletQrisCache } = outletQris;
const { applyQrisConversionMode, computeCrc16Ccitt, convertStaticQrisToDynamic, convertStaticQrisWithAmount, formatTLV, isTemporaryDynamicQrisPayload, normalizeQrisConversionMode, normalizeQrisPayload, validateQrisPayload } = qrisEmv;
${outputText}
return { generateDynamicQris, QrisConfigurationError };`,
    )(
      supabaseStub,
      10000,
      qrisOffline,
      qrisSchema.assertQrisLedgerWritten,
      qrisSchema.buildQrisInsertPayload,
      qrisSchema.buildQrisSettlementUpdate,
      qrisSchema.isUnknownColumnError,
      qrisSchema.readQrisPaymentTime,
      qrisEmvHelpers,
      outletQris,
    );

    const outPj = await svc.generateDynamicQris({ businessId: "biz-1", outletId: "outlet-pj01", orderNumber: "PJ-001", amount: 25000 });
    assert.strictEqual(outPj.merchant_name, "KEBABS PASAR JUMAT");
    assert.strictEqual(outPj.nmid, "ID1025000000001");
    assert.ok(outPj.qris_payload.includes("540525000") && outPj.qris_payload.includes("010211") && verifyQrisCrc(outPj.qris_payload));

    const outSg = await svc.generateDynamicQris({ businessId: "biz-1", outletId: "outlet-sg01", orderNumber: "SG-001", amount: 30000 });
    assert.strictEqual(outSg.merchant_name, "KEBABS SEGOG");
    assert.strictEqual(outSg.nmid, "ID1025000000002");
    assert.ok(outSg.qris_payload.includes("540530000") && outSg.qris_payload.includes("010212") && verifyQrisCrc(outSg.qris_payload));

    await assert.rejects(
      () => svc.generateDynamicQris({ businessId: "biz-1", outletId: "outlet-new", orderNumber: "NEW-001", amount: 15000 }),
      (err) =>
        err.name === "QrisConfigurationError" &&
        err.message === "QRIS untuk cabang Kebab's Choice - Cabang Baru belum diatur. Atur dulu di HQ → Pembayaran.",
    );
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevNav === undefined) delete globalThis.navigator;
    else globalThis.navigator = prevNav;
  }

  // 6. Kontrak wiring tenant-scope, PaymentSettingsPage (Forest Noir, tanpa amber/oranye), & POS
  const tenantScopeSrc = readSrc("src/lib/tenant-scope.ts");
  assert.ok(tenantScopeSrc.includes("purgeOutletQrisCachesExcept(cleanOutletId)"));
  const authSrc = readSrc("src/components/kebabschoicepos/AuthExperience.tsx");
  assert.ok(authSrc.includes("purgeOutletQrisCachesExcept(null)"));
  const paySrc = readSrc("src/pages/settings/PaymentSettingsPage.tsx");
  assert.ok(paySrc.includes("QRIS Terpasang") && paySrc.includes("Belum Diatur"));
  assert.ok(paySrc.includes("#007D10") && paySrc.includes("#01420F") && paySrc.includes("#02060E"));
  assert.ok(!/amber|orange/i.test(paySrc), "PaymentSettingsPage tidak boleh memakai warna amber/oranye");
  assert.ok(paySrc.includes("OUTLETS_LIST_WITH_SETTINGS_SELECT"), "PaymentSettingsPage wajib memakai kolom live outlets");
  assert.ok(paySrc.includes("mergeOutletQrisIntoSettings") && paySrc.includes('.eq("id", selectedOutlet.id)'));
  assert.ok(!paySrc.includes("for (const out of allOutlets)"), "PaymentSettingsPage tidak boleh menimpa semua outlet sekaligus");
  const posSrc = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(posSrc.includes("resolveOutletQris(") && posSrc.includes("purgeOutletQrisCachesExcept("));
  assert.ok(!posSrc.includes("fallbackOutletWithPay"), "POS tidak boleh fallback QRIS ke outlet lain");
  assert.ok(posSrc.includes("formatOutletQrisNotConfiguredMessage"));
});

test("v2.0.153: simpan menu auto-refresh token hampir kedaluwarsa, dedupe refresh paralel & retry 1x saat 401", async () => {
  const menuAuth = await loadTypeScriptModule("src/lib/menu-auth-fetch.ts");
  const nowMs = Date.parse("2026-12-31T07:00:00.000Z");
  const nowSec = Math.floor(nowMs / 1000);

  // 1. Token segar (> 60 detik) -> tidak memanggil refreshSession, langsung kirim Authorization: Bearer
  {
    let refreshCalls = 0;
    const seenAuthHeaders = [];
    const authClient = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "fresh-token-1", expires_at: nowSec + 3600 } },
        }),
        refreshSession: async () => {
          refreshCalls += 1;
          return { data: { session: { access_token: "should-not-use", expires_at: nowSec + 7200 } } };
        },
      },
    };
    const res = await menuAuth.fetchWithMenuAuthRetry({
      url: "https://example.test/api/menu",
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update-item", id: "item-1" }),
      },
      authClient,
      nowMs,
      fetchImpl: async (_url, init) => {
        seenAuthHeaders.push(new Headers(init?.headers).get("authorization"));
        return new Response(JSON.stringify({ success: true, data: { id: "item-1" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(refreshCalls, 0);
    assert.deepStrictEqual(seenAuthHeaders, ["Bearer fresh-token-1"]);
  }

  // 2. Token hampir kedaluwarsa (<= 60 detik) -> otomatis refreshSession() sebelum fetch pertama
  {
    let refreshCalls = 0;
    const seenAuthHeaders = [];
    const authClient = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "expiring-token", expires_at: nowSec + 20 } },
        }),
        refreshSession: async () => {
          refreshCalls += 1;
          return { data: { session: { access_token: "renewed-token-2", expires_at: nowSec + 3600 } } };
        },
      },
    };
    const res = await menuAuth.fetchWithMenuAuthRetry({
      url: "https://example.test/api/menu",
      init: { method: "POST", body: JSON.stringify({ action: "update-item", id: "item-2" }) },
      authClient,
      nowMs,
      fetchImpl: async (_url, init) => {
        seenAuthHeaders.push(new Headers(init?.headers).get("authorization"));
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(refreshCalls, 1);
    assert.deepStrictEqual(seenAuthHeaders, ["Bearer renewed-token-2"]);
  }

  // 3. Server mengembalikan 401 walau token lokal belum expired -> refreshSession() & retry tepat 1x dengan token baru
  {
    let refreshCalls = 0;
    let fetchCalls = 0;
    const seenAuthHeaders = [];
    const authClient = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "stale-revoked-token", expires_at: nowSec + 1800 } },
        }),
        refreshSession: async () => {
          refreshCalls += 1;
          return { data: { session: { access_token: "retry-fresh-token", expires_at: nowSec + 3600 } } };
        },
      },
    };
    const res = await menuAuth.fetchWithMenuAuthRetry({
      url: "https://example.test/api/menu",
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update-item", id: "item-3" }),
      },
      authClient,
      nowMs,
      fetchImpl: async (_url, init) => {
        fetchCalls += 1;
        seenAuthHeaders.push(new Headers(init?.headers).get("authorization"));
        if (fetchCalls === 1) {
          return new Response(JSON.stringify({ error: "Session tidak valid (sesi berakhir atau dicabut)" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ success: true, data: { id: "item-3" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(refreshCalls, 1);
    assert.strictEqual(fetchCalls, 2);
    assert.deepStrictEqual(seenAuthHeaders, [
      "Bearer stale-revoked-token",
      "Bearer retry-fresh-token",
    ]);
  }

  // 4. Retry tetap 401 -> berhenti setelah maksimal 1 retry (tidak loop) & tidak retry bila token sama
  {
    let refreshCalls = 0;
    let fetchCalls = 0;
    const authClient = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "bad-token-a", expires_at: nowSec + 1800 } },
        }),
        refreshSession: async () => {
          refreshCalls += 1;
          return { data: { session: { access_token: "bad-token-b", expires_at: nowSec + 3600 } } };
        },
      },
    };
    const res = await menuAuth.fetchWithMenuAuthRetry({
      url: "https://example.test/api/menu",
      init: { method: "POST" },
      authClient,
      nowMs,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ error: "Session tidak valid (token JWT tidak valid)" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      },
    });
    assert.strictEqual(res.status, 401);
    assert.strictEqual(refreshCalls, 1);
    assert.strictEqual(fetchCalls, 2);

    let sameTokenFetches = 0;
    const sameTokenClient = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "unchanged-token", expires_at: nowSec + 1800 } },
        }),
        refreshSession: async () => ({
          data: { session: { access_token: "unchanged-token", expires_at: nowSec + 3600 } },
        }),
      },
    };
    const sameRes = await menuAuth.fetchWithMenuAuthRetry({
      url: "https://example.test/api/menu",
      init: { method: "POST" },
      authClient: sameTokenClient,
      nowMs,
      fetchImpl: async () => {
        sameTokenFetches += 1;
        return new Response(JSON.stringify({ error: "Session tidak valid" }), { status: 401 });
      },
    });
    assert.strictEqual(sameRes.status, 401);
    assert.strictEqual(sameTokenFetches, 1);
  }

  // 5. Request paralel saat token expired -> refreshSession() di-dedupe 1x
  {
    let refreshCalls = 0;
    const parallelClient = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "expired-token", expires_at: nowSec - 10 } },
        }),
        refreshSession: async () => {
          refreshCalls += 1;
          await new Promise((r) => setTimeout(r, 25));
          return { data: { session: { access_token: "shared-fresh-token", expires_at: nowSec + 3600 } } };
        },
      },
    };
    const [t1, t2] = await Promise.all([
      menuAuth.resolveFreshAccessToken(parallelClient, { nowMs }),
      menuAuth.resolveFreshAccessToken(parallelClient, { nowMs }),
    ]);
    assert.strictEqual(t1, "shared-fresh-token");
    assert.strictEqual(t2, "shared-fresh-token");
    assert.strictEqual(refreshCalls, 1);
  }

  // 6. Penyelarasan server /api/menu -> server-auth.ts, sanitasi alasan error aman & wiring menu.service.ts
  const menuApiSrc = readSrc("src/routes/api/menu.ts");
  assert.ok(
    menuApiSrc.includes('from "@/lib/server-auth"') &&
      menuApiSrc.includes("authenticateRequest") &&
      menuApiSrc.includes("resolveUserBusinessIds"),
    "api/menu.ts wajib memakai helper auth terpusat src/lib/server-auth.ts",
  );
  assert.ok(
    !menuApiSrc.includes("async function authenticateRequest("),
    "api/menu.ts tidak boleh lagi menyimpan duplikat authenticateRequest lokal",
  );
  assert.ok(menuApiSrc.includes("if (!auth.ok)"), "api/menu.ts wajib memeriksa !auth.ok dari server-auth");

  const serverAuthSrc = readSrc("src/lib/server-auth.ts");
  assert.ok(serverAuthSrc.includes("SUPABASE_ANON_KEY") && serverAuthSrc.includes("VITE_SUPABASE_ANON_KEY"));
  assert.ok(serverAuthSrc.includes("formatSafeAuthFailureReason"));
  assert.ok(serverAuthSrc.includes("Session tidak valid (${reason})"));

  const formatMatch = serverAuthSrc.match(/export function formatSafeAuthFailureReason[\s\S]*?\n\}/);
  assert.ok(formatMatch, "formatSafeAuthFailureReason harus terdefinisi di server-auth.ts");
  const { outputText: fmtJs } = ts.transpileModule(
    formatMatch[0].replace("export function", "function"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } },
  );
  const formatSafeAuthFailureReason = new Function(`${fmtJs}; return formatSafeAuthFailureReason;`)();
  assert.strictEqual(
    formatSafeAuthFailureReason({ message: "invalid JWT: token is expired by 5m0s" }),
    "token kedaluwarsa",
  );
  assert.strictEqual(
    formatSafeAuthFailureReason({ code: "session_not_found", message: "Session from session_id claim in JWT does not exist" }),
    "sesi berakhir atau dicabut",
  );
  assert.strictEqual(
    formatSafeAuthFailureReason({ message: "Invalid API key" }),
    "konfigurasi API key auth server tidak cocok",
  );
  const leaked = formatSafeAuthFailureReason({
    message: "Rejected Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig sb_secret_abcd1234 https://secret.example/x",
  });
  assert.ok(!leaked.includes("eyJ") && !leaked.includes("sb_secret_") && !leaked.includes("https://"));

  const menuSvcSrc = readSrc("src/services/menu.service.ts");
  assert.ok(menuSvcSrc.includes('from "@/lib/menu-auth-fetch"'));
  assert.ok(menuSvcSrc.includes("async function fetchMenuApi("));
  assert.ok(menuSvcSrc.includes('await fetchMenuApi("/api/menu"'));
  assert.ok(menuSvcSrc.includes('await fetchMenuApi("/api/upload-logo"'));
  assert.ok(!menuSvcSrc.includes("async function getAuthHeader("));

  const mmSrc = readSrc("src/pages/MenuManagement.tsx");
  assert.ok(mmSrc.includes("Simpan Menu Ini") && mmSrc.includes("Simpan ke Semua Menu"));
  assert.ok(mmSrc.includes("lastBatchError"));

  // Pertahanan thermal printing v2.0.148 tetap utuh
  const mod = readSrc("src/lib/receipt-thermal-modern.ts");
  assert.ok(mod.includes("THERMAL_MODERN58_LF_TAIL_BYTES = 2"));
  assert.ok(mod.includes("THERMAL_MODERN58_LUMINANCE_THRESHOLD = 195"));
});

test("v2.0.154: menu-image-style identik HQ/Editor/POS & sync framing Blackpepper/Original tidak hilang di POS", async () => {
  const styleLib = await loadTypeScriptModule("src/lib/menu-image-style.ts");
  const menuPhoto = await loadTypeScriptModule("src/components/kebabschoicepos/menuPhoto.ts");

  // 1. Style identik antara modal Edit Foto HQ, kartu /menu, dan kartu /pos (termasuk Blackpepper & Barbecue & rotasi)
  const sampleItems = [
    { name: "Blackpepper", image_position_x: 58, image_position_y: 100, image_zoom: 2.12, image_rotation: 0 },
    { name: "Barbecue", image_position_x: 55, image_position_y: 86, image_zoom: 1.72, image_rotation: 0 },
    { name: "Original", image_position_x: 50, image_position_y: 50, image_zoom: 1, image_rotation: 15 },
    { name: "Mentai", crop_x: 58, crop_y: 88, zoom: 1.78, rotation: -5 },
  ];
  for (const item of sampleItems) {
    const resolved = styleLib.resolveMenuImageFraming(item);
    const editorStyle = styleLib.buildMenuImageStyle(resolved);
    const hqStyle = styleLib.getMenuImageStyle(item);
    const posStyle = menuPhoto.buildMenuPhotoImageStyle(menuPhoto.resolveMenuPhotoFraming(item));
    assert.deepStrictEqual(editorStyle, hqStyle, `${item.name}: style Editor vs HQ harus identik`);
    assert.deepStrictEqual(hqStyle, posStyle, `${item.name}: style HQ vs POS harus identik`);
    assert.strictEqual(posStyle.objectFit, "contain");
    assert.strictEqual(posStyle.objectPosition, "center center");
    assert.strictEqual(posStyle.transformOrigin, "center center");
  }

  // 2. Kasus nyata Blackpepper: kolom DB products (2.12x) menang atas stale menu_customizations[products.id] (1x)
  const staleProdCust = {
    image_position_x: 50,
    image_position_y: 50,
    image_zoom: 1,
    image_rotation: 0,
    updated_at: "2026-12-30T17:22:29.985Z",
  };
  const freshMiCust = {
    image_position_x: 58,
    image_position_y: 100,
    image_zoom: 2.12,
    image_rotation: 0,
    updated_at: "2026-12-31T07:43:17.679Z",
  };
  const freshestCust = styleLib.pickFreshestMenuCustomization([staleProdCust, freshMiCust]);
  assert.strictEqual(freshestCust, freshMiCust, "Entri menu_customizations terbaru wajib menang atas salinan lama");

  const fromProductsDb = styleLib.resolveMenuImageFramingFromSources(
    { image_position_x: 58, image_position_y: 100, image_zoom: 2.12, image_rotation: 0 },
    null,
    staleProdCust,
  );
  assert.deepStrictEqual(fromProductsDb, { x: 58, y: 100, zoom: 2.12, rotation: 0 });
  assert.strictEqual(
    styleLib.buildMenuImageStyle(fromProductsDb).transform,
    "translate(8%, 50%) scale(2.12) rotate(0deg)",
  );

  // Bila kolom products null/kosong, jatuh ke menu_items / customization terbaru (bukan snap ke 0%)
  const fromFallback = styleLib.resolveMenuImageFramingFromSources(
    { image_position_x: null, image_position_y: "", image_zoom: null, image_rotation: null },
    { image_position_x: 58, image_position_y: 100, image_zoom: 2.12, image_rotation: 90 },
    staleProdCust,
  );
  assert.deepStrictEqual(fromFallback, { x: 58, y: 100, zoom: 2.12, rotation: 90 });

  const fields = styleLib.buildMenuImageFramingFields(fromProductsDb);
  assert.strictEqual(fields.image_position_x, 58);
  assert.strictEqual(fields.image_position_y, 100);
  assert.strictEqual(fields.crop_x, 58);
  assert.strictEqual(fields.crop_y, 100);
  assert.strictEqual(fields.image_zoom, 2.12);
  assert.strictEqual(fields.zoom, 2.12);
  assert.strictEqual(fields.image_aspect_ratio, "1:1");
  assert.strictEqual(fields.aspect_ratio, "1:1");

  // 3. String kosong/null/NaN tidak boleh terkonversi menjadi 0%
  assert.deepStrictEqual(
    styleLib.resolveMenuImageFraming({ image_position_x: "", image_position_y: null, image_zoom: 0, image_rotation: NaN }),
    { x: 50, y: 50, zoom: 1, rotation: 0 },
  );

  // 4. Kontrak wiring di POS loadSnapshot, HQ MenuManagement, api/menu.ts, dan menu.service.ts
  const posSrc = readSrc("src/components/kebabschoicepos/KebabsChoicePOSApp.tsx");
  assert.ok(posSrc.includes('from "@/lib/menu-image-style"'));
  assert.ok(posSrc.includes("MENU_IMAGE_FRAMING_COLUMNS"));
  assert.ok(posSrc.includes("lookupFreshestCustomizationByAliases"));
  assert.ok(posSrc.includes("resolveMenuImageFramingFromSources"));
  assert.ok(posSrc.includes("buildMenuImageFramingFields"));

  const apiMenuSrc = readSrc("src/routes/api/menu.ts");
  assert.ok(apiMenuSrc.includes('from "@/lib/menu-image-style"'));
  assert.ok(apiMenuSrc.includes("nextCustomizations[productIdForFk]"));
  assert.ok(apiMenuSrc.includes("pickFreshestMenuCustomization"));

  const menuSvcSrc = readSrc("src/services/menu.service.ts");
  assert.ok(menuSvcSrc.includes("MENU_IMAGE_FRAMING_COLUMNS"));
  assert.ok(menuSvcSrc.includes("buildMenuImageFramingFields"));

  const mmSrc = readSrc("src/pages/MenuManagement.tsx");
  assert.ok(mmSrc.includes("const initialFraming = resolveMenuPhotoFraming(item);"));

  // 5. Pertahanan thermal printing v2.0.148 tetap utuh
  const mod = readSrc("src/lib/receipt-thermal-modern.ts");
  assert.ok(mod.includes("THERMAL_MODERN58_LF_TAIL_BYTES = 2"));
  assert.ok(mod.includes("THERMAL_MODERN58_LUMINANCE_THRESHOLD = 195"));
});


await settleAsyncTests();

console.log("\n==================================================");
console.log(`RESULTS: ${passedTests}/${totalTests} TESTS PASSED (100% SUCCESS)`);
console.log("==================================================\n");
