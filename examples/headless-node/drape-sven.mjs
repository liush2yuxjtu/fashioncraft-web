#!/usr/bin/env node
// Deterministic headless Node.js example:
// Draft a FreeSewing Sven sweatshirt on a 180 cm male MakeHuman mannequin,
// run 60 CPU VBD+OGC drape steps (1.0 s), evaluate fit + comfort diagnostics, and
// optionally export SVG, DXF, and binary glTF (.glb).
//
// Prerequisites:
//   ./scripts/build-wasm.sh --target nodejs
// Usage:
//   node examples/headless-node/drape-sven.mjs [--out-dir dist/sven-example]

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import {
  FREESEWING_DRAPE_STEPS,
  draftFreeSewingToFashionCraft,
} from "../../web/freesewing-bridge.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const pkgNodePath = path.join(ROOT, "web", "pkg-node", "fashioncraft_wasm.js");
if (!fs.existsSync(pkgNodePath)) {
  console.error("Missing web/pkg-node/fashioncraft_wasm.js. Run `./scripts/build-wasm.sh --target nodejs` first.");
  process.exit(1);
}

let outDir = null;
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--out-dir" && process.argv[i + 1]) {
    outDir = path.resolve(process.argv[++i]);
  }
}

const require = createRequire(import.meta.url);
const wasm = require(pkgNodePath);

const bodyJson = JSON.stringify({
  mode: "mannequin",
  gender: 1.0,
  height_cm: 180,
  weight: 0.55,
});

const bodyMeasurements = JSON.parse(wasm.measureBody(bodyJson));
const drafted = draftFreeSewingToFashionCraft({
  designId: "sven",
  bodyCm: bodyMeasurements,
  fabricId: "french_terry", // approximate uncalibrated SI knit preset
  colorRgb: [44, 68, 58],
});

const session = wasm.DrapeSession.fromTemplate(
  JSON.stringify(drafted.template),
  bodyJson,
  JSON.stringify({ dt: 1 / 60, iterations: 16 })
);

try {
  const stepReport = JSON.parse(session.step(FREESEWING_DRAPE_STEPS));
  const fitCheck = JSON.parse(session.checkGarmentJson());
  const comfort = JSON.parse(session.comfortJson());

  const exported = [];
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const svgPath = path.join(outDir, "sven-pattern.svg");
    const dxfPath = path.join(outDir, "sven-pattern.dxf");
    const glbPath = path.join(outDir, "sven-drape.glb");
    fs.writeFileSync(svgPath, session.patternSvg(), "utf8");
    fs.writeFileSync(dxfPath, session.exportDxf(), "utf8");
    fs.writeFileSync(glbPath, Buffer.from(session.exportGlb(true)));
    exported.push(svgPath, dxfPath, glbPath);
  }

  const peakStrainPct = (fitCheck.strain_over_limit || []).reduce(
    (acc, item) => Math.max(acc, Number(item.worst || 0)),
    0
  );
  const openSeams = Array.isArray(fitCheck.seams?.open)
    ? fitCheck.seams.open.length
    : (fitCheck.seams?.open_count ?? 0);

  console.log(
    JSON.stringify(
      {
        version: wasm.version(),
        design: "sven",
        fabricNote: "Approximate uncalibrated SI preset (french_terry)",
        mannequin: {
          height_cm: Number(bodyMeasurements.height_cm.toFixed(1)),
          bust_cm: Number(bodyMeasurements.bust_cm.toFixed(1)),
          waist_cm: Number(bodyMeasurements.waist_cm.toFixed(1)),
        },
        steps: stepReport.total_steps,
        max_seam_gap_mm: Number((stepReport.max_seam_gap_m * 1000).toFixed(2)),
        peak_strain_over_limit_pct: Number(peakStrainPct.toFixed(1)),
        open_seam_count: openSeams,
        comfort_contacts: comfort.contacts ?? 0,
        max_pressure_kpa: Number(((comfort.max_pressure_pa ?? 0) / 1000).toFixed(2)),
        exported,
      },
      null,
      2
    )
  );
} finally {
  session.free();
}
