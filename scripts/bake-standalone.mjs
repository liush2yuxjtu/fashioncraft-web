#!/usr/bin/env node
// Bake the offline FashionCraft Browser Studio (`web/`) + compiled WASM binary
// into a single self-contained HTML file that runs offline on both `http(s)://`
// and `file://` (via gzip + DecompressionStream and an automatic in-page bridge
// fallback when a browser blocks `blob:` Web Workers on opaque `file://` origins).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function parseArgs(argv) {
  const opts = {
    webDir: path.join(ROOT, "web"),
    outFile: path.join(ROOT, "dist", "fashioncraft-studio-standalone.html"),
    title: "FashionCraft Atelier (Standalone)",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--web-dir" && argv[i + 1]) opts.webDir = path.resolve(argv[++i]);
    else if (arg === "--out" && argv[i + 1]) opts.outFile = path.resolve(argv[++i]);
    else if (arg === "--title" && argv[i + 1]) opts.title = argv[++i];
    else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/bake-standalone.mjs [--web-dir web] [--out dist/fashioncraft-studio-standalone.html] [--title ...]"
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function readRequired(filePath, hint = "") {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required file: ${filePath}${hint ? `\n${hint}` : ""}`);
  }
  return fs.readFileSync(filePath, "utf8");
}

function assertReplace(source, pattern, replacement, label) {
  const next = source.replace(pattern, () => replacement);
  if (next === source) {
    throw new Error(`Expected pattern not found while transforming ${label}`);
  }
  return next;
}

function escapeScriptClose(text) {
  return text.replace(/<\/script/gi, "<\\/script");
}

function wrapFreeSewingBundle(bundleSrc) {
  const exportMatch = bundleSrc.match(/export\s*\{([^}]+)\}\s*;?\s*$/);
  if (!exportMatch) {
    throw new Error("Unexpected export syntax at tail of web/vendor/freesewing.bundle.mjs");
  }
  const mappings = exportMatch[1]
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const m = entry.match(/^(\w+)\s+as\s+(\w+)$/);
      return m ? `${m[2]}: ${m[1]}` : `${entry}: ${entry}`;
    });
  const body = bundleSrc.slice(0, exportMatch.index);
  return `const __FREESEWING__ = (() => {\n${body}\nreturn { ${mappings.join(", ")} };\n})();\nconst { Aaron, Sven, Teagan } = __FREESEWING__;`;
}

function wrapWasmBindings(wasmJsSrc) {
  let code = wasmJsSrc;
  const exportNames = [];
  code = code.replace(/^export\s+(class|function)\s+(\w+)/gm, (_, kind, name) => {
    exportNames.push(name);
    return `${kind} ${name}`;
  });
  if (!exportNames.includes("DrapeSession")) {
    throw new Error("Expected DrapeSession export in web/pkg/fashioncraft_wasm.js");
  }
  code = assertReplace(
    code,
    /module_or_path\s*=\s*new URL\(['"]fashioncraft_wasm_bg\.wasm['"],\s*import\.meta\.url\);/,
    'throw new Error("Embedded WASM bytes are required in standalone mode");',
    "fashioncraft_wasm.js import.meta.url fallback"
  );
  code = assertReplace(
    code,
    /^export\s*\{\s*initSync\s*,\s*__wbg_init\s+as\s+default\s*\}\s*;?\s*$/m,
    "",
    "fashioncraft_wasm.js tail export"
  );
  // Keep `{ ...wasm, init: __wbg_init }` semantics identical to `sim-worker.js`
  const fields = exportNames
    .filter((n) => n !== "init")
    .concat(["initSync", "init: __wbg_init"]);
  return `function __createFashionCraftWasm() {\n${code}\nreturn { ${fields.join(", ")} };\n}`;
}

function transformWorkerApi(workerApiSrc) {
  return assertReplace(
    workerApiSrc,
    /^export\s+function\s+simulationHandler\b/m,
    "function simulationHandler",
    "sim-worker-api.js"
  );
}

function transformFreeSewingBridge(bridgeSrc) {
  let code = assertReplace(
    bridgeSrc,
    /^import\s+\{\s*Aaron\s*,\s*Sven\s*,\s*Teagan\s*\}\s+from\s+"\.\/vendor\/freesewing\.bundle\.mjs";\s*$/m,
    "// Aaron, Sven, Teagan provided by inlined __FREESEWING__ bundle.",
    "freesewing-bridge.js import"
  );
  code = code.replace(/^export\s+(const|function)\s+/gm, "$1 ");
  return code;
}

function transformSimClient(simClientSrc) {
  return simClientSrc.replace(/^export\s+(class|async\s+function|function|const)\s+/gm, "$1 ");
}

function transformAppJs(appSrc) {
  let code = assertReplace(
    appSrc,
    /^import\s*\{[\s\S]*?\}\s*from\s*"\.\/freesewing-bridge\.js";\s*$/m,
    "// FreeSewing bridge helpers are inlined above.",
    "app.js freesewing-bridge import"
  );
  code = assertReplace(
    code,
    /^import\s*\{\s*advanceDrape\s*,\s*SimClient\s*\}\s*from\s*"\.\/sim-client\.js";\s*$/m,
    "// SimClient and advanceDrape are inlined above.",
    "app.js sim-client import"
  );
  code = assertReplace(
    code,
    /new Worker\("\.\/sim-worker\.js",\s*\{\s*type:\s*"module"\s*\}\)/,
    "__createStandaloneWorker()",
    "app.js Worker instantiation"
  );
  return code;
}

function buildStandaloneRuntimeShim(wasmFactorySrc, workerApiSrc) {
  // Both Worker mode (preferred on http/https) and LocalWorkerBridge fallback
  // (used automatically when a browser restricts `blob:` Workers on `file://`)
  // share the exact same `wasmFactorySrc` and `workerApiSrc`.
  const workerSource = [
    wasmFactorySrc,
    workerApiSrc,
    `
const __wasmApi = __createFashionCraftWasm();
const __baseInit = __wasmApi.init;
let __wasmBytesPromise = null;
const __wrappedApi = {
  ...__wasmApi,
  async init() {
    if (!__wasmBytesPromise) throw new Error("Embedded WASM bytes not provided to worker");
    const bytes = await __wasmBytesPromise;
    return __baseInit({ module_or_path: bytes });
  },
};
const __handle = simulationHandler(__wrappedApi, (data, transfer = []) => self.postMessage(data, transfer));
self.onmessage = ({ data }) => {
  if (data && data.type === "__set_wasm_bytes__") {
    __wasmBytesPromise = Promise.resolve(data.bytes);
    return;
  }
  __handle(data);
};
`,
  ].join("\n");

  return `
// --- Standalone Offline Embedded WASM Runtime (Blob Worker + file:// fallback) ---

${wasmFactorySrc}

${workerApiSrc}

let __decodedWasmPromise = null;
async function __decodeEmbeddedWasmBytes() {
  if (__decodedWasmPromise) return __decodedWasmPromise;
  __decodedWasmPromise = (async () => {
    const el = document.getElementById("fc-wasm-gzip-b64");
    if (!el) throw new Error("Embedded WASM payload element missing");
    const b64 = el.textContent.replace(/\\s+/g, "");
    const bin = atob(b64);
    const gz = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
    if (typeof DecompressionStream !== "function") {
      throw new Error("This browser lacks DecompressionStream('gzip') required for standalone HTML mode");
    }
    const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  })();
  return __decodedWasmPromise;
}

class __LocalWorkerBridge {
  constructor() {
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    this._terminated = false;
    this._queue = Promise.resolve();
    const wasmApi = __createFashionCraftWasm();
    const baseInit = wasmApi.init;
    const wrappedApi = {
      ...wasmApi,
      async init() {
        const bytes = await __decodeEmbeddedWasmBytes();
        return baseInit({ module_or_path: bytes });
      },
    };
    this._handle = simulationHandler(wrappedApi, (data) => {
      if (this._terminated) return;
      setTimeout(() => {
        if (!this._terminated && typeof this.onmessage === "function") {
          this.onmessage({ data });
        }
      }, 0);
    });
  }

  postMessage(data) {
    if (this._terminated) return;
    // Yield a macrotask so WebGL2/UI frames paint between VBD solver steps on file://
    this._queue = this._queue.then(
      () => new Promise((resolve) => setTimeout(() => resolve(this._handle(data)), 0))
    );
  }

  terminate() {
    this._terminated = true;
  }
}

const __WORKER_BUNDLE_SRC__ = ${JSON.stringify(workerSource)};

function __createStandaloneWorker() {
  // Chromium blocks \`blob:\` Workers on opaque \`file://\` origins; use in-page bridge directly there.
  if (typeof window !== "undefined" && window.location && window.location.protocol === "file:") {
    return new __LocalWorkerBridge();
  }
  try {
    const blob = new Blob([__WORKER_BUNDLE_SRC__], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    const origPost = worker.postMessage.bind(worker);
    let primed = false;
    let initQueue = Promise.resolve();
    worker.postMessage = (msg, transfer) => {
      if (primed) {
        origPost(msg, transfer);
        return;
      }
      initQueue = initQueue.then(async () => {
        if (!primed) {
          const bytes = await __decodeEmbeddedWasmBytes();
          const copy = bytes.slice();
          origPost({ type: "__set_wasm_bytes__", bytes: copy.buffer }, [copy.buffer]);
          primed = true;
        }
        origPost(msg, transfer);
      }).catch((err) => {
        if (typeof worker.onerror === "function") {
          worker.onerror({ message: err instanceof Error ? err.message : String(err) });
        }
      });
    };
    return worker;
  } catch (_err) {
    return new __LocalWorkerBridge();
  }
}
`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { webDir, outFile, title } = opts;

  const indexHtml = readRequired(path.join(webDir, "index.html"));
  const styleCss = readRequired(path.join(webDir, "style.css"));
  const freeSewingBundle = readRequired(path.join(webDir, "vendor", "freesewing.bundle.mjs"));
  const freeSewingBridge = readRequired(path.join(webDir, "freesewing-bridge.js"));
  const simClient = readRequired(path.join(webDir, "sim-client.js"));
  const simWorkerApi = readRequired(path.join(webDir, "sim-worker-api.js"));
  const appJs = readRequired(path.join(webDir, "app.js"));
  const wasmJs = readRequired(
    path.join(webDir, "pkg", "fashioncraft_wasm.js"),
    "Run `./scripts/build-wasm.sh` first to compile web/pkg/."
  );
  const wasmBinPath = path.join(webDir, "pkg", "fashioncraft_wasm_bg.wasm");
  if (!fs.existsSync(wasmBinPath)) {
    throw new Error(`Missing compiled WASM binary: ${wasmBinPath}\nRun \`./scripts/build-wasm.sh\` first.`);
  }
  const wasmBytes = fs.readFileSync(wasmBinPath);
  const wasmSha256 = crypto.createHash("sha256").update(wasmBytes).digest("hex");
  const wasmGz = zlib.gzipSync(wasmBytes, { level: 9 });
  const wasmB64 = wasmGz.toString("base64");

  const wasmFactorySrc = wrapWasmBindings(wasmJs);
  const workerApiSrc = transformWorkerApi(simWorkerApi);
  const runtimeShimSrc = buildStandaloneRuntimeShim(wasmFactorySrc, workerApiSrc);

  const combinedAppJs = [
    "(async () => {",
    '"use strict";',
    wrapFreeSewingBundle(freeSewingBundle),
    transformFreeSewingBridge(freeSewingBridge),
    transformSimClient(simClient),
    runtimeShimSrc,
    transformAppJs(appJs),
    "})();",
  ].join("\n\n");

  const licenseComment = `<!--
  FashionCraft Atelier — Self-Contained Offline Standalone HTML Build
  - FashionCraft core & WASM studio: MIT License (https://github.com/opopina/fashioncraft)
  - Embedded MakeHuman mannequin assets: CC0 (assets/makehuman/LICENSE.ASSETS.md)
  - Embedded FreeSewing.js (@freesewing/teagan, @freesewing/aaron, @freesewing/sven): MIT License
  - Embedded WASM SHA-256 (uncompressed): ${wasmSha256}
-->`;

  let outHtml = indexHtml;
  outHtml = assertReplace(
    outHtml,
    /<title>[\s\S]*?<\/title>/,
    `<title>${title}</title>\n  ${licenseComment}`,
    "index.html <title>"
  );
  outHtml = assertReplace(
    outHtml,
    /<link\s+rel="stylesheet"\s+href="\.\/style\.css"\s*\/?>/,
    `<style>\n${styleCss}\n  </style>`,
    "index.html stylesheet link"
  );
  outHtml = assertReplace(
    outHtml,
    /<script\s+type="module"\s+src="\.\/app\.js"><\/script>/,
    `<script id="fc-wasm-gzip-b64" type="text/plain">${wasmB64}</script>\n  <script>\n${escapeScriptClose(combinedAppJs)}\n  </script>`,
    "index.html app.js script"
  );

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, outHtml, "utf8");

  const outBytes = fs.statSync(outFile).size;
  console.log(
    JSON.stringify(
      {
        outFile,
        wasmRawBytes: wasmBytes.length,
        wasmGzipBytes: wasmGz.length,
        standaloneHtmlBytes: outBytes,
        standaloneHtmlMiB: Number((outBytes / (1024 * 1024)).toFixed(2)),
        wasmSha256,
      },
      null,
      2
    )
  );
}

main();
