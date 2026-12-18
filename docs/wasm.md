# WebAssembly (WASM) support

FashionCraft's pattern drafting, sewing, geometry interchange and CPU VBD+OGC cloth solver compile
directly to `wasm32-unknown-unknown` with no extra `RUSTFLAGS`, and ship with ergonomic
JavaScript/TypeScript bindings (`wasm/`) and an offline-ready WebGL2 browser studio (`web/`).

## Architecture

1. **Core library (`opopina/fashioncraft`: `src/platform.rs`, `Cargo.toml`)**:
   - Native-only concurrency (`rayon`) and OS entropy (`getrandom`) are target-gated under
     `[target.'cfg(not(target_arch = "wasm32"))'.dependencies]` in [`opopina/fashioncraft`](https://github.com/opopina/fashioncraft).
   - `src/platform.rs` provides a zero-overhead `std::time` + `rayon` wrapper on native targets
     and non-panicking sequential + optional host-clock fallbacks on `wasm32`.
   - `wasm/Cargo.toml` pulls `fashioncraft` (`default-features = false`) from Git so `opopina/fashioncraft`
     stays strictly focused on the pure-Rust CAD/physics core, CLI, and desktop app.
2. **JavaScript/TypeScript package (`wasm/`)**:
   - Standalone `fashioncraft-wasm` crate (`cdylib` + `rlib`) using `wasm-bindgen`.
   - Registers `Date.now` and `performance.now` callbacks at startup so simulation timings and DXF
     timestamps reflect real wall-clock time.
   - Separates pure-Rust session logic (`wasm/src/session.rs`) from thin `wasm-bindgen` glue
     (`wasm/src/lib.rs`) so core behavior is testable both natively (`cargo test`) and in Node.js.
3. **Browser Atelier (`web/`)**:
   - Dedicated Web Worker (`web/sim-worker.js`) runs CPU VBD+OGC steps off the UI thread and
     streams typed-array vertex/normal buffers via Transferables so camera orbit and controls stay
     responsive at 60 FPS.
   - Integrates **FreeSewing.js** (`@freesewing/teagan`, `@freesewing/aaron`, `@freesewing/sven`,
     MIT, pre-bundled offline in `web/vendor/freesewing.bundle.mjs`) via `web/freesewing-bridge.js`,
     preserving exact cubic Bézier seamlines into FashionCraft `GarmentTemplate` v2 for 3D sewing
     and draping alongside FashionCraft `GarmentSpec` presets and `.json`/`.dxf` imports.

## Prerequisites

- Rust stable with the `wasm32-unknown-unknown` target:
  ```sh
  rustup target add wasm32-unknown-unknown
  ```
- Matching `wasm-bindgen` CLI (`0.2.130`, matching `wasm/Cargo.toml`):
  ```sh
  cargo install wasm-bindgen-cli --version 0.2.130 --locked
  ```
- Python 3 for the shell build script and the local static server.
- Optional: `wasm-opt` (from Binaryen) is invoked automatically on release builds if present in
  `PATH`.

## Quick start (Browser Studio)

macOS / Linux:

```sh
./scripts/build-wasm.sh
python3 -m http.server 8080 -d web
```

Windows (PowerShell):

```powershell
.\scripts\build-wasm.ps1
python -m http.server 8080 -d web
```

Then open `http://localhost:8080` in a WebGL2-capable browser. At runtime the studio loads
only local assets from the static site. Keep [the FreeSewing and runtime dependency notices](../web/vendor/THIRD_PARTY_LICENSES.txt)
with the distribution.

Build script options:

- `--target web|nodejs|bundler` (default `web`)
- `--profile release|dev` (default `release`; `dev` builds faster for local iteration)
- `--out-dir <DIR>` (defaults to `web/pkg` for `web`, `web/pkg-node` for `nodejs`, and `web/pkg-bundler` for `bundler`)
- `--no-opt` (skip `wasm-opt` even if installed)

## Node.js usage and end-to-end smoke test

```sh
./scripts/build-wasm.sh --target nodejs
node web/smoke-node.mjs
```

`web/smoke-node.mjs` loads the generated `.wasm` binary in Node.js, compiles a jersey T-shirt
`GarmentSpec` onto the embedded MakeHuman mannequin, runs 8 CPU VBD+OGC steps, verifies seam gap
convergence and mesh buffers, and checks SVG, OBJ, binary glTF 2.0 (`.glb`) and DXF-AAMA
roundtrip export/import. It also checks the measured mannequin snapshot, sleeve sewing, active
grade exports, Pause and Reset, and scene replacement across the worker boundary.

Run `node web/smoke-node.mjs --matrix` for the larger initialization grid. It covers all three
designs at six gender values, six heights from 152 to 192 cm, and five weight values.

## JavaScript / TypeScript API

The generated `fashioncraft_wasm.d.ts` exports:

### Stateless helpers

- `version(): string`
- `specSchemaJson(): string` — `GarmentSpec` JSON schema properties
- `listPresetsJson(): string` — built-in garment spec presets
- `validateTemplateJson(templateJson: string): string`
- `compileSpecToTemplateJson(specJson: string, bodyJson?: string): string`
- `measureBody(bodyJson?: string): string` — JSON body dimensions in cm and arrangement
  landmarks in metres (Y up). With `mode: "none"`, it measures the same reference mannequin
  for drafting while the session omits its avatar.
- `templateToSvg(templateJson: string): string`
- `templateToPrintSvg(templateJson: string): string`
- `templateToDxf(templateJson: string): string`
- `importDxfToTemplateJson(dxfText: string): string`
- `importDxfWithReportJson(dxfText: string): string` — JSON with `template`,
  `issues` and `notice`.

### Interactive `DrapeSession`

```js
import init, { DrapeSession } from "./pkg/fashioncraft_wasm.js";

await init();

const spec = JSON.stringify({
  kind: "top",
  silhouette: "shift",
  straps: "short_sleeves",
  fabric: "jersey",
  color_rgb: [226, 232, 240],
});

const body = JSON.stringify({
  mode: "mannequin", // or "none" for free-hanging cloth
  gender: 0.0,
  height_cm: 168,
  weight: 0.5,
});

const session = DrapeSession.fromSpec(spec, body, null);
const report = JSON.parse(session.step(10));

const positions = session.clothPositions(); // Float32Array [x,y,z,...] (metres, Y-up)
const normals = session.clothNormals();     // Float32Array
const colors = session.clothColors();       // Float32Array [r,g,b,...] in [0,1]
const indices = session.clothIndices();     // Uint32Array
const svg = session.patternSvg();           // 2D SVG string
const glbBytes = session.exportGlb(true);   // Uint8Array (.glb binary)

session.free();
```

Additional `DrapeSession` methods:

- `DrapeSession.fromTemplate(templateJson, bodyJson?, simOptionsJson?)`
- `reset()`
- `clothUvs()`, `avatarPositions()`, `avatarNormals()`, `avatarIndices()`
- `templateJson()`, `printPatternSvg()`, `exportDxf()`, `exportObj()`
- `summaryJson()`, `checkGarmentJson()`, `comfortJson()`

`step(count)` accepts integers from 0 to 240. A zero count reports the current state. The
option JSON accepts the documented fields in `BodyOptions` and `SimOptions`.
The worker takes a measured snapshot of the selected body before drafting a FreeSewing
pattern. Reset restores the verified initial state after OGC preflight.

The active grade drives simulation, SVG and DXF. Editable JSON retains the base pieces
and grade rules. DXF import returns 2D pieces and records unsupported DXF entities in its
import report. Add sewing relationships in an editor before draping the imported pieces.

Aaron exports omit arm and neck bindings. Sven exports use a classic unribbed hem and omit the neckband, ribbed cuffs, and ribbed waistband.
The studio labels both as partial drape drafts and records the omissions in SVG and DXF.
GLB export uses the fabric colors when texture files are unavailable. `summaryJson()` reports
their IDs in `glb_omitted_assets`. The browser displays those IDs after GLB export.
The fit check includes static pressure for simulated scenes with an avatar and reports
evaluation failures in `comfort_error`.

## Units, invariants and current limitations

- **Units**: SI throughout (`m`, `kg`, `s`, `N`, `Pa`), matching `docs/architecture.md`.
- **Single-threaded CPU simulation**: `wasm32-unknown-unknown` runs the CPU VBD+OGC solver
  sequentially (no `rayon` threads and no WebGPU compute shader backend yet). For interactive
  browser apps, keep per-frame step counts low or run `DrapeSession` inside a Web Worker.
- **Bundle size**: The release `.wasm` is ~13.5 MiB uncompressed because `src/avatar_maker.rs`
  embeds the CC0 MakeHuman mannequin and macro-targets directly so parametric bodies work offline
  without external fetches. Serving with gzip/brotli reduces transfer size substantially.
- **Desktop studio UI**: The `eframe`/`wgpu` desktop application (`feature = "desktop"`) remains
  native-only; `wasm/` targets headless and custom web UI integrations.
- **Host utilities**: Assistant turns, Python scripts, and loopback agent token issuance require
  a native host.

## Local core checkout override

To develop against a local checkout of `opopina/fashioncraft` alongside `fashioncraft-web`,
pass a Cargo patch override without editing `wasm/Cargo.toml`:

```sh
cargo test --manifest-path wasm/Cargo.toml \
  --config 'patch."https://github.com/opopina/fashioncraft.git".fashioncraft.path="../fashioncraft"'
```

## Verification commands

```sh
cargo fmt --manifest-path wasm/Cargo.toml --all -- --check
cargo clippy --manifest-path wasm/Cargo.toml --locked --target wasm32-unknown-unknown -j 2 -- -D warnings
cargo test --manifest-path wasm/Cargo.toml --locked -j 2 -- --test-threads=2
./scripts/build-wasm.sh --target nodejs
./scripts/build-wasm.sh --target web
node web/smoke-node.mjs
node web/smoke-worker.mjs
node web/smoke-node.mjs --matrix
python3 scripts/test-site.py
```

## GitHub Actions CI template

Add the following workflow as `.github/workflows/wasm-ci.yml` to build both WASM packages,
verify the reproducible FreeSewing bundle, and run the Node/Worker smoke suites without
touching the existing `pages.yml` website workflow:

```yaml
name: WebAssembly & Browser Studio
on:
  push:
    branches: [main]
    paths:
      - 'wasm/**'
      - 'web/**'
      - 'scripts/build-wasm.*'
      - '.github/workflows/wasm-ci.yml'
  pull_request:
    paths:
      - 'wasm/**'
      - 'web/**'
      - 'scripts/build-wasm.*'
      - '.github/workflows/wasm-ci.yml'
  workflow_dispatch:

concurrency:
  group: ${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.run_id }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

permissions:
  contents: read

jobs:
  wasm:
    runs-on: ubuntu-24.04
    timeout-minutes: 40
    env:
      RAYON_NUM_THREADS: 2
      WASM_BINDGEN_VERSION: 0.2.130
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - uses: dtolnay/rust-toolchain@stable
        with:
          targets: wasm32-unknown-unknown
          components: rustfmt, clippy
      - name: Restore Rust dependency cache
        uses: Swatinem/rust-cache@d1527c8f67ef9af357290475d4af4b0fab8f12e0
        with:
          prefix-key: fashioncraft-wasm-deps-v1
          key: wasm-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('wasm/Cargo.lock') }}
          workspaces: wasm -> wasm/target
          cache-bin: "false"
          cache-workspace-crates: "false"
          cache-on-failure: "false"
          save-if: ${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}
      - name: Check formatting
        run: cargo fmt --manifest-path wasm/Cargo.toml --all -- --check
      - name: Lint wasm crate for wasm32-unknown-unknown
        run: cargo clippy --manifest-path wasm/Cargo.toml --locked --target wasm32-unknown-unknown -j 2 -- -D warnings
      - name: Run wasm crate native unit tests
        run: cargo test --manifest-path wasm/Cargo.toml --locked -j 2 -- --test-threads=2
      - name: Rebuild the vendored FreeSewing bundle
        run: |
          npm ci --prefix web/vendor/freesewing
          npm run build --prefix web/vendor/freesewing
          git diff --exit-code -- web/vendor/freesewing.bundle.mjs
      - name: Install wasm-bindgen CLI
        run: |
          mkdir -p "$HOME/.local/bin"
          curl -sSfL "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${WASM_BINDGEN_VERSION}/wasm-bindgen-${WASM_BINDGEN_VERSION}-x86_64-unknown-linux-musl.tar.gz" \
            | tar -xz --strip-components=1 -C "$HOME/.local/bin" --wildcards "*/wasm-bindgen"
          echo "$HOME/.local/bin" >> "$GITHUB_PATH"
          "$HOME/.local/bin/wasm-bindgen" --version
      - name: Build both WASM packages and run the studio smoke suites
        run: |
          ./scripts/build-wasm.sh --target nodejs --no-opt
          ./scripts/build-wasm.sh --target web --no-opt
          node web/smoke-node.mjs
          node web/smoke-worker.mjs
      - name: Check measured mannequin initialization
        run: node web/smoke-node.mjs --matrix
```
