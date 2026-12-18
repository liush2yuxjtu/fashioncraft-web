#!/usr/bin/env node
// Deterministic offline verification for the baked single-file standalone HTML.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const htmlPath = path.resolve(process.argv[2] || path.join(ROOT, "dist", "fashioncraft-studio-standalone.html"));
const wasmPath = path.join(ROOT, "web", "pkg", "fashioncraft_wasm_bg.wasm");

assert(fs.existsSync(htmlPath), `Missing baked HTML: ${htmlPath}`);
assert(fs.existsSync(wasmPath), `Missing source WASM binary: ${wasmPath}`);

const html = fs.readFileSync(htmlPath, "utf8");

// 1. Zero external or relative script/stylesheet references in document markup (inline data: favicon allowed)
const markupOnly = html
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => m.slice(0, m.indexOf(">") + 1) + "</script>")
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "<style></style>");
const nonDataLinks = [...markupOnly.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["']/gi)]
  .map((m) => m[1])
  .filter((href) => !href.startsWith("data:"));
assert.equal(nonDataLinks.length, 0, `Standalone HTML must not contain external/relative <link href>: ${nonDataLinks.join(", ")}`);
assert(!/<script\b[^>]*\bsrc=/i.test(markupOnly), "Standalone HTML must not contain external/relative <script src>");
assert(!/https?:\/\/fonts\./i.test(markupOnly), "Standalone HTML must not reference remote font CDNs");

// 2. License provenance retained
assert(html.includes("MIT License"), "Missing MIT license notice");
assert(html.includes("MakeHuman"), "Missing MakeHuman CC0 provenance notice");
assert(html.includes("FreeSewing"), "Missing FreeSewing provenance notice");

// 3. Embedded gzipped WASM matches compiled binary byte-for-byte
const wasmMatch = html.match(/<script id="fc-wasm-gzip-b64" type="text\/plain">([\s\S]*?)<\/script>/);
assert(wasmMatch, "Missing #fc-wasm-gzip-b64 payload");
const gzBytes = Buffer.from(wasmMatch[1].trim(), "base64");
const decodedWasm = zlib.gunzipSync(gzBytes);
const expectedWasm = fs.readFileSync(wasmPath);

const actualSha = crypto.createHash("sha256").update(decodedWasm).digest("hex");
const expectedSha = crypto.createHash("sha256").update(expectedWasm).digest("hex");
assert.equal(actualSha, expectedSha, "Decoded embedded WASM SHA-256 mismatch");

// 4. Inline application JavaScript parses cleanly with zero syntax errors
const appScriptMatch = html.match(/<\/script>\s*<script>([\s\S]*?)<\/script>\s*<\/body>/);
assert(appScriptMatch, "Missing inline application <script> block");
new vm.Script(appScriptMatch[1], { filename: "fashioncraft-studio-standalone.inline.js" });

console.log(
  JSON.stringify(
    {
      ok: true,
      htmlPath,
      htmlMiB: Number((Buffer.byteLength(html, "utf8") / (1024 * 1024)).toFixed(2)),
      wasmSha256: actualSha,
      wasmRawBytes: decodedWasm.length,
      wasmGzipBytes: gzBytes.length,
    },
    null,
    2
  )
);
