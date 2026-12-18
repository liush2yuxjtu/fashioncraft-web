# fashioncraft-web

Website ([fashioncraft.design](https://fashioncraft.design)) and browser builds for [FashionCraft](https://github.com/opopina/fashioncraft).

## Website (`site/`)

See [`site/README.md`](site/README.md) for local preview, release verification and GitHub Pages deployment.

## WebAssembly bindings & offline browser studio (`wasm/`, `web/`)

`wasm/` wraps the headless `fashioncraft` core library (`default-features = false`) for `wasm32-unknown-unknown`, and `web/` provides an offline-ready WebGL2 browser studio with an off-thread Web Worker solver and a pinned MIT-licensed FreeSewing.js bridge (`Teagan`, `Aaron`, `Sven`).

```sh
./scripts/build-wasm.sh
python3 -m http.server 8080 -d web
```

See [`docs/wasm.md`](docs/wasm.md) for prerequisites, Node.js/Worker smoke tests, local core overrides, and third-party license notices ([`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)).

## Examples (`examples/`)

See [`examples/README.md`](examples/README.md) for runnable examples, including baking a single-file offline HTML Studio (`node scripts/bake-standalone.mjs`), a deterministic headless Node.js `Sven` drape script, and a minimal browser integration page.
