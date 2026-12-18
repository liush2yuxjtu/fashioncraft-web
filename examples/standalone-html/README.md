# Standalone Single-File Offline HTML Studio

`scripts/bake-standalone.mjs` packages the entire `web/` studio—CSS, JavaScript, pinned
FreeSewing.js bundle (MIT), and the compiled Rust `fashioncraft_wasm_bg.wasm` solver (with
embedded CC0 MakeHuman mannequin)—into a single portable `.html` file under `dist/`.

## Build and verify

```sh
./scripts/build-wasm.sh --target web
node scripts/bake-standalone.mjs
node scripts/smoke-standalone.mjs
```

Output path (gitignored under `dist/`):

- `dist/fashioncraft-studio-standalone.html`

You can customize the output path or page title:

```sh
node scripts/bake-standalone.mjs \
  --out dist/my-atelier.html \
  --title "FashionCraft Offline Demo"
```

## How single-file packaging works

1. **Compression**: `fashioncraft_wasm_bg.wasm` (~14 MB raw) is compressed with `gzip -9`
   (~8.7 MB) and embedded as Base64 inside `<script id="fc-wasm-gzip-b64" type="text/plain">`,
   producing an ~11.6 MB single HTML file with zero external network requests.
2. **Browser decompression**: At startup, the page decodes the Base64 payload and inflates
   the exact WASM binary using native `DecompressionStream("gzip")`.
3. **Worker + `file://` fallback**:
   - On `http://` / `https://`, the decompressed WASM buffer transfers into a dedicated
     `blob:` Web Worker so the VBD+OGC solver runs off the UI thread.
   - On `file://` (where Chromium restricts `blob:` Workers from opaque origins), the
     runtime automatically switches to an in-page asynchronous bridge using the same
     `simulationHandler`, keeping drafting, draping, WebGL2 orbit, diagnostics, and exports
     functional without a local HTTP server.

## Limitations

- Single-file size is ~11.6 MB because `fashioncraft_wasm_bg.wasm` embeds the CC0 MakeHuman
  mannequin geometry and macro-targets for offline parametric body sizing.
- Requires a modern browser with WebGL2 and `DecompressionStream("gzip")` (Chrome 80+,
  Safari 16.4+, Firefox 113+).
- Runs single-threaded CPU VBD+OGC in WASM (no WebGPU compute solver yet).
