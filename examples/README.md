# FashionCraft Web & WASM Examples

Small, deterministic examples built on top of `wasm/` (`fashioncraft-wasm`) and `web/`.
Generated binaries and baked outputs (`web/pkg/`, `web/pkg-node/`, `dist/`) stay out of Git
in line with the core repository's contribution guidelines; run the commands below to
reproduce each artifact locally.

> **Material note**: Fabric presets used in these examples (`jersey`, `rib_knit`,
> `french_terry`) are approximate, uncalibrated SI property sets intended for geometry and
> workflow verification, not certified physical fabric measurements.

## Examples

| Folder | Target | What it demonstrates |
| --- | --- | --- |
| [`standalone-html/`](./standalone-html/README.md) | Single-file offline HTML (`dist/fashioncraft-studio-standalone.html`) | Embeds the full gzip-compressed Rust WASM solver, FreeSewing.js bundle, and WebGL2 Studio into one portable HTML file that runs on both `http(s)://` and `file://`. |
| [`headless-node/`](./headless-node/drape-sven.mjs) | Node.js CLI (`web/pkg-node`) | Drafts a parametric FreeSewing `Sven` sweatshirt on a 180 cm male MakeHuman mannequin, runs 12 CPU VBD+OGC drape steps, executes fit & comfort checks, and optionally writes `.svg`, `.dxf`, and `.glb`. |
| [`browser-minimal/`](./browser-minimal/index.html) | Minimal static HTML (`web/pkg`) | ~95-line zero-framework page showing how to initialize `fashioncraft_wasm.js`, run `DrapeSession.fromSpec`, step cloth physics, and render the 2D SVG layout. |

## Quick reproduction

```sh
# 1. Build web & Node WASM targets
./scripts/build-wasm.sh --target web
./scripts/build-wasm.sh --target nodejs

# 2. Bake and verify the single-file offline standalone Studio HTML
node scripts/bake-standalone.mjs
node scripts/smoke-standalone.mjs

# 3. Run the deterministic headless Node.js Sven drape example
node examples/headless-node/drape-sven.mjs

# 4. Serve the repo root to try the minimal browser example
python3 -m http.server 8080
# Open http://localhost:8080/examples/browser-minimal/
```

## Runtime boundaries (`file://` vs HTTPS)

- **WASM CPU VBD+OGC + WebGL2 (`standalone-html`)**: Runs offline on both `file://` and
  `http(s)://`. On `http(s)://`, physics executes inside a dedicated `blob:` Web Worker; on
  browsers that disallow `blob:` Workers on opaque `file://` origins, the baked runtime
  transparently falls back to an asynchronous in-page bridge.
- **WebGPU / `SharedArrayBuffer` (not yet implemented)**: Future GPU compute or threaded
  WASM backends require a secure `https://` or `http://localhost` origin (with COOP/COEP
  headers for `SharedArrayBuffer`) and are not available when double-clicking a `file://`
  HTML file.
