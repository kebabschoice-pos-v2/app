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

    // If directory, look for index.html
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }

    // SPA fallback
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      // Check subroutes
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
    this.ws = new WebSocket(this.wsUrl);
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

async function runTest() {
  const server = await startStaticServer();
  const edgePath = findEdgePath();
  if (!edgePath) {
    console.error("Microsoft Edge not found!");
    process.exit(1);
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edge-cdp-"));
  const remotePort = 9223;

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
    { stdio: "ignore" }
  );

  // Wait for remote debugging port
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

  const scenarios = [
    { name: "1. Native Tablet '/' (No session)", path: "/", session: false },
    { name: "2. Native Tablet '/' (With saved session)", path: "/", session: true },
    { name: "3. Native Tablet '/login/pos' (No session)", path: "/login/pos", session: false },
    { name: "4. Native Tablet '/login/pos' (With saved session)", path: "/login/pos", session: true },
    { name: "5. Native Tablet '/pos' (No session)", path: "/pos", session: false },
    { name: "6. Native Tablet '/pos' (With saved session)", path: "/pos", session: true },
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
      const text = params.exceptionDetails?.exception?.description ||
                   params.exceptionDetails?.text ||
                   "Unknown exception";
      pageErrors.push(text);
      console.log(`  [PageError/Exception]`, text);
    };

    client.on("Runtime.consoleAPICalled", onConsole);
    client.on("Runtime.exceptionThrown", onException);

    // Reset document script
    const injectScript = `
      // Mock Capacitor native tablet environment
      window.androidBridge = {};
      const capMock = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        platform: 'android',
        isNative: true,
        Plugins: {}
      };
      window.Capacitor = capMock;
      try {
        Object.defineProperty(window, 'Capacitor', {
          get() { return capMock; },
          set(val) {
            Object.assign(capMock, val);
            capMock.isNativePlatform = () => true;
            capMock.getPlatform = () => 'android';
            capMock.platform = 'android';
            capMock.isNative = true;
          },
          configurable: true,
          enumerable: true
        });
      } catch (e) {}

      // Set or clear session in localStorage
      try {
        localStorage.clear();
        ${
          scen.session
            ? `
          localStorage.setItem("kebabschoicepos_swr_snapshot_v1", JSON.stringify({
            userId: "test-user-id",
            snapshot: { businessId: "test-biz-id" }
          }));
          localStorage.setItem("kebabschoicepos_user_role", "cashier");
          localStorage.setItem("kebabschoicepos_active_outlet_id", "test-outlet-id");
          localStorage.setItem("sb-test-auth-token", JSON.stringify({
            user: { id: "test-user-id", email: "kasir@kebabschoice.pos" }
          }));
        `
            : ""
        }
      } catch (e) {
        console.error("Failed to setup localStorage", e);
      }
    `;

    const { identifier } = await client.send("Page.addScriptToEvaluateOnNewDocument", {
      source: injectScript,
    });

    await client.send("Page.navigate", { url: `http://127.0.0.1:${PORT}${scen.path}` });

    // Wait for page to render/stabilize
    await new Promise((r) => setTimeout(r, 2000));

    // Evaluate DOM
    const domRes = await client.send("Runtime.evaluate", {
      expression: `({
        title: document.title,
        url: window.location.href,
        pathname: window.location.pathname,
        h1: document.querySelector('h1')?.innerText || '',
        h2: document.querySelector('h2')?.innerText || '',
        hasHalamanBelumBisaDimuat: document.body.innerText.includes('Halaman belum bisa dimuat'),
        bodySnippet: document.body.innerText.slice(0, 300).replace(/\\n+/g, ' ')
      })`,
      returnByValue: true,
    });

    const pageInfo = domRes.result?.value || {};
    console.log(`  Final URL: ${pageInfo.url}`);
    console.log(`  H1: ${pageInfo.h1 || "(none)"}`);
    console.log(`  Halaman belum bisa dimuat: ${pageInfo.hasHalamanBelumBisaDimuat}`);
    console.log(`  Body text: ${pageInfo.bodySnippet}`);

    results.push({
      scenario: scen.name,
      pageInfo,
      consoleErrors,
      pageErrors,
      failed: pageInfo.hasHalamanBelumBisaDimuat || pageErrors.length > 0 || consoleErrors.length > 0,
    });

    await client.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    // Remove listeners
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
  console.log(`REPRODUCTION SUMMARY`);
  console.log(`==================================================`);
  let hasFailures = false;
  for (const r of results) {
    console.log(`\nScenario: ${r.scenario}`);
    console.log(`  Failed: ${r.failed ? "YES ❌" : "NO ✅"}`);
    console.log(`  Crash Detected ("Halaman belum bisa dimuat"): ${r.pageInfo.hasHalamanBelumBisaDimuat}`);
    console.log(`  PageErrors (${r.pageErrors.length}):`, r.pageErrors);
    console.log(`  ConsoleErrors (${r.consoleErrors.length}):`, r.consoleErrors);
    if (r.failed) hasFailures = true;
  }

  process.exit(hasFailures ? 1 : 0);
}

runTest().catch((err) => {
  console.error("Test execution error:", err);
  process.exit(1);
});
