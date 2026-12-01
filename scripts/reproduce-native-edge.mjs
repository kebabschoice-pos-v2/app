import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import os from "node:os";

const PORT = 5199;
const DIST_DIR = path.join(process.cwd(), "dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    let reqPath = req.url.split("?")[0];
    try {
      reqPath = decodeURIComponent(reqPath);
    } catch {}

    let filePath = path.join(DIST_DIR, reqPath);

    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }

    // SPA fallback
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      if (reqPath.startsWith("/login/pos")) {
        filePath = path.join(DIST_DIR, "login", "pos", "index.html");
      } else if (reqPath.startsWith("/pos")) {
        filePath = path.join(DIST_DIR, "pos", "index.html");
      } else {
        filePath = path.join(DIST_DIR, "index.html");
      }
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(PORT, "127.0.0.1", () => {
      console.log(`[Static Server] Running at http://127.0.0.1:${PORT}`);
      resolve(server);
    });
  });
}

function findEdgePath() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    path.join(os.homedir(), "AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.callbacks = new Map();
    this.eventListeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(wsUrlFix(this.wsUrl));
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });

    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.callbacks.has(msg.id)) {
        const { resolve, reject } = this.callbacks.get(msg.id);
        this.callbacks.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        const listeners = this.eventListeners.get(msg.method) || [];
        for (const fn of listeners) {
          fn(msg.params);
        }
      }
    };
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.id++;
      this.callbacks.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(event, fn) {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, []);
    }
    this.eventListeners.get(event).push(fn);
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

function wsUrlFix(u) {
  return u;
}

async function runTest() {
  const server = await startStaticServer();
  const edgePath = findEdgePath();
  if (!edgePath) {
    console.error("Microsoft Edge not found!");
    process.exit(1);
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edge-cdp-"));
  const remotePort = 9224;

  console.log(`[Edge] Launching ${edgePath}...`);
  const edgeProcess = spawn(
    edgePath,
    [
      "--headless=new",
      `--remote-debugging-port=${remotePort}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-gpu",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let wsUrl = null;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      const res = await fetch(`http://127.0.0.1:${remotePort}/json`);
      const tabs = await res.json();
      const pageTab = tabs.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (pageTab) {
        wsUrl = pageTab.webSocketDebuggerUrl;
        break;
      }
    } catch {}
  }

  if (!wsUrl) {
    console.error("Failed to connect to Edge CDP!");
    edgeProcess.kill();
    server.close();
    process.exit(1);
  }

  console.log("[CDP] Connected to Edge:", wsUrl);
  const client = new CDPClient(wsUrl);
  await client.connect();

  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Network.enable");

  const scenarios = [
    {
      name: "1. localStorage kosong + ONLINE -> '/' menampilkan pilihan portal POS/HQ (tidak mental)",
      startPath: "/",
      expectedPathname: "/",
      online: true,
      storageMode: "empty",
    },
    {
      name: "2. localStorage kosong + OFFLINE -> '/' menampilkan pilihan portal POS/HQ (tidak mental)",
      startPath: "/",
      expectedPathname: "/",
      online: false,
      storageMode: "empty",
    },
    {
      name: "3a. '/login/pos' klik tombol Kembali -> kembali stabil ke '/' tanpa mental lagi ke '/login/pos'",
      startPath: "/login/pos",
      clickBackToRoot: true,
      expectedPathname: "/",
      online: true,
      storageMode: "empty",
    },
    {
      name: "3b. Direct '/pos' dengan localStorage parsial/basi + ONLINE -> stabil di '/login/pos' (0 ping-pong)",
      startPath: "/pos",
      expectedPathname: "/login/pos",
      online: true,
      storageMode: "partial_stale",
    },
    {
      name: "3c. Direct '/pos' dengan localStorage parsial/basi + OFFLINE -> stabil di '/login/pos' (0 ping-pong)",
      startPath: "/pos",
      expectedPathname: "/login/pos",
      online: false,
      storageMode: "partial_stale",
    },
    {
      name: "4. Sesi kasir tersimpan valid + OFFLINE -> '/' mendarat stabil di '/pos' dan bertahan di '/pos'",
      startPath: "/",
      expectedPathname: "/pos",
      online: false,
      storageMode: "valid_cashier",
    },
  ];

  const results = [];

  for (const scen of scenarios) {
    console.log(`\n==================================================`);
    console.log(`TEST SCENARIO: ${scen.name}`);
    console.log(`==================================================`);

    const consoleErrors = [];
    const pageErrors = [];

    const onConsole = (params) => {
      if (params.type === "error") {
        const text = params.args?.map((a) => a.value || a.description || "").join(" ") || "";
        consoleErrors.push(text);
        console.log(`  [Console.error]`, text);
      }
    };

    const onException = (params) => {
      const text =
        params.exceptionDetails?.exception?.description ||
        params.exceptionDetails?.text ||
        "Unknown exception";
      pageErrors.push(text);
      console.log(`  [PageError/Exception]`, text);
    };

    client.on("Runtime.consoleAPICalled", onConsole);
    client.on("Runtime.exceptionThrown", onException);

    // Note: Asset loading from local static server 127.0.0.1:5199 represents bundled local APK files,
    // so we block external internet hosts via Network.setBlockedURLs when offline + set navigator.onLine = false!
    if (!scen.online) {
      await client.send("Network.setBlockedURLs", {
        urls: ["https://*.supabase.co/*", "https://fonts.googleapis.com/*", "https://fonts.gstatic.com/*"],
      });
    } else {
      await client.send("Network.setBlockedURLs", { urls: [] });
    }

    let storageSetupCode = `localStorage.clear();`;
    if (scen.storageMode === "partial_stale") {
      storageSetupCode = `
        localStorage.clear();
        localStorage.setItem("kebabschoicepos_swr_snapshot_v1", JSON.stringify({
          userId: "stale-user-id",
          snapshot: { businessId: "stale-biz-id", businessName: "Kebab's Choice", role: "cashier" }
        }));
        localStorage.setItem("kebabschoicepos_user_role", "cashier");
        localStorage.setItem("kebabschoicepos_active_outlet_id", "stale-outlet-id");
        localStorage.setItem("kebabschoicepos_selected_outlet_id", "stale-outlet-id");
        localStorage.setItem("kebabschoicepos_active_shift", JSON.stringify({
          id: "shift-stale",
          status: "open",
          outletId: "stale-outlet-id",
          cashierName: "Kasir Lama"
        }));
      `;
    } else if (scen.storageMode === "valid_cashier") {
      storageSetupCode = `
        localStorage.clear();
        localStorage.setItem("kebabschoicepos_swr_snapshot_v1", JSON.stringify({
          userId: "valid-cashier-id",
          snapshot: {
            businessId: "valid-biz-id",
            businessName: "Kebab's Choice",
            role: "cashier",
            assignedOutletId: "outlet-1",
            outlets: [{ id: "outlet-1", name: "Cabang Pasar Jumat", is_active: true }],
            products: [{ id: "prod-1", name: "Kebab Original", price: 15000, category: "Kebab", is_available: true }]
          }
        }));
        localStorage.setItem("kebabschoicepos_user_role", "cashier");
        localStorage.setItem("kebabschoicepos_active_outlet_id", "outlet-1");
        localStorage.setItem("kebabschoicepos_selected_outlet_id", "outlet-1");
        localStorage.setItem("sb-adnsqnzbtvqycpqizlso-auth-token", JSON.stringify({
          access_token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.offline_valid_token",
          refresh_token: "offline_valid_refresh_token",
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) - 1800,
          token_type: "bearer",
          user: {
            id: "valid-cashier-id",
            aud: "authenticated",
            role: "authenticated",
            email: "kasir@kebabschoice.pos",
            user_metadata: { display_name: "Kasir Pasar Jumat" }
          }
        }));
      `;
    }

    const injectScript = `
      // 1. Mock Native Tablet Capacitor exactly as specified
      const capMock = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {}
      };
      window.Capacitor = capMock;
      try {
        Object.defineProperty(window, 'Capacitor', {
          get() { return capMock; },
          set(val) {
            if (val && typeof val === 'object') Object.assign(capMock, val);
            capMock.isNativePlatform = () => true;
            capMock.getPlatform = () => 'android';
            capMock.Plugins = capMock.Plugins || {};
          },
          configurable: true,
          enumerable: true
        });
      } catch (e) {}

      // 2. Emulate navigator.onLine accurately
      try {
        Object.defineProperty(Navigator.prototype, 'onLine', {
          get() { return ${scen.online ? "true" : "false"}; },
          configurable: true
        });
      } catch (e) {}

      // 3. Setup localStorage once per scenario (guarded by sessionStorage flag so redirects keep same localStorage!)
      try {
        if (!sessionStorage.getItem("__scen_initialized_${scen.startPath}_${scen.storageMode}_${scen.online}")) {
          sessionStorage.clear();
          sessionStorage.setItem("__scen_initialized_${scen.startPath}_${scen.storageMode}_${scen.online}", "1");
          ${storageSetupCode}
        }
      } catch (e) {
        console.error("Failed to setup localStorage", e);
      }
    `;

    const { identifier } = await client.send("Page.addScriptToEvaluateOnNewDocument", {
      source: injectScript,
    });

    await client.send("Page.navigate", { url: `http://127.0.0.1:${PORT}${scen.startPath}` });

    // Wait for page to render
    await new Promise((r) => setTimeout(r, 2000));

    if (scen.clickBackToRoot) {
      await client.send("Runtime.evaluate", {
        expression: `(() => {
          const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Kembali'));
          if (btn) btn.click();
        })()`,
      });
      await new Promise((r) => setTimeout(r, 1200));
    }

    const domRes = await client.send("Runtime.evaluate", {
      expression: `({
        title: document.title,
        url: window.location.href,
        pathname: window.location.pathname,
        navigatorOnLine: navigator.onLine,
        isNative: Boolean(window.Capacitor?.isNativePlatform?.()),
        h1: document.querySelector('h1')?.innerText || '',
        hasTooManyRedirects: document.body.innerText.includes('Too many redirects'),
        hasHalamanBelumBisaDimuat: document.body.innerText.includes('Halaman belum bisa dimuat'),
        bodySnippet: document.body.innerText.slice(0, 300).replace(/\\n+/g, ' ')
      })`,
      returnByValue: true,
    });

    const pageInfo = domRes.result?.value || {};
    console.log(`  Final Pathname: ${pageInfo.pathname} (Expected: ${scen.expectedPathname})`);
    console.log(`  navigator.onLine: ${pageInfo.navigatorOnLine} | isNative: ${pageInfo.isNative}`);
    console.log(`  Too many redirects: ${pageInfo.hasTooManyRedirects}`);
    console.log(`  Halaman belum bisa dimuat: ${pageInfo.hasHalamanBelumBisaDimuat}`);
    console.log(`  Body text: ${pageInfo.bodySnippet}`);

    const redirectErrors = [...consoleErrors, ...pageErrors].filter((t) =>
      t.toLowerCase().includes("too many redirects"),
    );

    const pathnameMatched = pageInfo.pathname === scen.expectedPathname;
    const failed =
      !pathnameMatched ||
      pageInfo.hasTooManyRedirects ||
      pageInfo.hasHalamanBelumBisaDimuat ||
      redirectErrors.length > 0 ||
      pageErrors.length > 0;

    results.push({
      scenario: scen.name,
      expectedPathname: scen.expectedPathname,
      pageInfo,
      consoleErrors,
      pageErrors,
      failed,
    });

    await client.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    client.eventListeners.delete("Runtime.consoleAPICalled");
    client.eventListeners.delete("Runtime.exceptionThrown");
  }

  client.close();
  edgeProcess.kill();
  server.close();
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch {}

  console.log(`\n==================================================`);
  console.log(`HEADLESS EDGE NATIVE TABLET ANTI-LOOP SUMMARY`);
  console.log(`==================================================`);
  let hasFailures = false;
  for (const r of results) {
    console.log(`\nScenario: ${r.scenario}`);
    console.log(`  Status: ${r.failed ? "FAIL ❌" : "PASS ✅"}`);
    console.log(`  Final Pathname: ${r.pageInfo.pathname} (Expected: ${r.expectedPathname})`);
    console.log(`  Too many redirects: ${r.pageInfo.hasTooManyRedirects}`);
    console.log(`  Halaman belum bisa dimuat: ${r.pageInfo.hasHalamanBelumBisaDimuat}`);
    console.log(`  PageErrors (${r.pageErrors.length}):`, r.pageErrors);
    if (r.failed) hasFailures = true;
  }

  process.exit(hasFailures ? 1 : 0);
}

runTest().catch((err) => {
  console.error("Test execution error:", err);
  process.exit(1);
});
