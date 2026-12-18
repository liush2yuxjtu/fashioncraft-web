import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { draftFreeSewingToFashionCraft as draft, FREESEWING_DESIGNS, FREESEWING_DRAPE_STEPS } from "./freesewing-bridge.js";
import { testWorker } from "./smoke-worker.mjs";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const matrix = args.includes("--matrix");
const packagePath = resolve(args.find((arg) => arg !== "--matrix") || "web/pkg-node", "fashioncraft_wasm.js");
const fc = require(packagePath);
const fixture = readFileSync(new URL("../wasm/tests/fixtures/graded-panel.json", import.meta.url), "utf8");
const BODIES = [
  { gender: 0, height_cm: 168, weight: 0.5 },
  { gender: 0, height_cm: 152, weight: 1 },
  { gender: 1, height_cm: 192, weight: 1 },
];

async function testCore() {
  const ver = fc.version();
  assert.ok(typeof ver === "string" && ver.length > 0, "version() should be non-empty");

  const presets = JSON.parse(fc.listPresetsJson());
  assert.ok(Array.isArray(presets) && presets.length >= 5, "listPresetsJson() should return presets");

  const schema = JSON.parse(fc.specSchemaJson());
  assert.ok(schema && typeof schema === "object", "specSchemaJson() should return an object");

  const teeSpec = JSON.stringify(presets[0].spec);
  const session = fc.DrapeSession.fromSpec(teeSpec, null, JSON.stringify({ iterations: 12 }));

  const initial = JSON.parse(session.summaryJson());
  assert.ok(initial.panels >= 2, `expected >=2 panels, got ${initial.panels}`);
  assert.ok(initial.vertices > 100, `expected >100 vertices, got ${initial.vertices}`);
  assert.ok(initial.avatar_vertices > 1000, `expected >1000 avatar vertices, got ${initial.avatar_vertices}`);

  const stepReport = JSON.parse(session.step(8));
  assert.equal(stepReport.total_steps, 8);
  assert.ok(stepReport.sim_time_s > 0, "simulation time should advance");
  assert.ok(stepReport.step_ms >= 0, "step_ms should be non-negative");
  assert.ok(
    stepReport.max_seam_gap_m < initial.max_seam_gap_m,
    `expected seam gap to shrink (${stepReport.max_seam_gap_m} < ${initial.max_seam_gap_m})`
  );

  const pos = session.clothPositions();
  const norm = session.clothNormals();
  const col = session.clothColors();
  const idx = session.clothIndices();
  assert.equal(pos.length, initial.vertices * 3);
  assert.equal(norm.length, pos.length);
  assert.equal(col.length, pos.length);
  assert.ok(idx.length > 0 && idx.length % 3 === 0);

  const svg = session.patternSvg();
  assert.ok(svg.startsWith("<svg"), "patternSvg() should return SVG markup");

  const obj = session.exportObj();
  assert.ok(obj.includes("v ") && obj.includes("f "), "exportObj() should contain vertices and faces");

  const glb = session.exportGlb(true);
  assert.ok(glb instanceof Uint8Array && glb.length > 64, "exportGlb() should return binary GLB bytes");
  assert.equal(new TextDecoder().decode(glb.slice(0, 4)), "glTF", "GLB header magic must be glTF");

  const dxf = session.exportDxf();
  assert.ok(dxf.includes("SECTION") && dxf.includes("EOF"), "exportDxf() should return ASCII DXF");

  const importedTemplate = fc.importDxfToTemplateJson(dxf);
  const validated = JSON.parse(fc.validateTemplateJson(importedTemplate));
  assert.equal(validated.ok, true, "re-imported DXF template must validate");

  const checkReport = JSON.parse(session.checkGarmentJson());
  assert.ok(Array.isArray(checkReport.inside_body));
  assert.equal(checkReport.pressure_measured, true);
  assert.equal(checkReport.comfort_error, undefined);
  assert.deepEqual(session.clothPositions(), pos);
  for (const invalid of [-1, 0.25, NaN, Infinity, 241]) {
    assert.throws(() => session.step(invalid), /Step count must be an integer/);
  }
  const beforeZero = session.summaryJson();
  const zero = JSON.parse(session.step(0));
  assert.equal(zero.steps_executed, 0);
  assert.equal(zero.total_steps, 8);
  assert.equal(zero.step_ms, 0);
  assert.equal(session.summaryJson(), beforeZero);
  assert.deepEqual(session.clothPositions(), pos);

  const ending = dxf.includes("\r\n") ? "\r\n" : "\n";
  const records = dxf.split(ending);
  const blockEnd = records.findIndex((line) => line === "ENDBLK");
  assert.ok(blockEnd > 0);
  records.splice(blockEnd - 1, 0, "0", "CIRCLE", "8", "777", "10", "5", "20", "5", "40", "2");
  const imported = JSON.parse(fc.importDxfWithReportJson(records.join(ending)));
  assert.ok(imported.template.panels.length >= 2);
  assert.equal(imported.template.seams.length, 0);
  assert.match(imported.notice, /no sewing relationships/);
  assert.ok(imported.issues.some((issue) => issue.layer === "777" && issue.entity === "CIRCLE"));

  session.free();
  console.log(`Reference tee 8 steps: seam gap ${(initial.max_seam_gap_m * 1000).toFixed(1)} → ${(stepReport.max_seam_gap_m * 1000).toFixed(1)} mm. Step zero and DXF issue report passed.`);

  return ver;
}

function testGrading() {
  const s = fc.DrapeSession.fromTemplate(fixture, '{"mode":"none"}');
  try {
    const xs = s.clothPositions().filter((_, i) => i % 3 === 0);
    assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 0.2) < 1e-6);
    assert.equal(JSON.parse(s.step(1)).steps_executed, 1);
    const [, w, h] = s.patternSvg().match(/<rect[^>]*width="([\d.]+)" height="([\d.]+)" fill="#233d47"/);
    assert.ok(Math.abs(w / h - 2 / 3) < 1e-8);
    assert.match(s.printPatternSvg(), /200\.0 × 300\.0 mm/);
    const imported = JSON.parse(fc.importDxfToTemplateJson(s.exportDxf()));
    assert.ok(Math.abs(imported.panels[0].pattern.width - 0.2) < 1e-8);
    const authored = JSON.parse(s.templateJson());
    assert.equal(authored.panels[0].pattern.width, 0.15);
    assert.deepEqual(authored.grading, JSON.parse(fixture).grading);
    assert.throws(() => s.comfortJson(), /requires an avatar/);
    assert.throws(() => fc.DrapeSession.fromTemplate(fixture, '{"mode":"none","unknown":1}'), /unknown field/);
    assert.throws(() => fc.DrapeSession.fromTemplate(fixture, '{"mode":"none"}', '{"contact_clearance":0.001}'), /unknown field/);
    console.log("Graded simulation, preview SVG, print SVG and DXF measured 200 mm. Editable JSON kept 150 mm and the grade rules.");
  } finally {
    s.free();
  }
}

function testPreflightReset() {
  const template = JSON.parse(fixture);
  template.panels[0].placement.translation = [-0.10, 1.36, 0.127];
  const s = fc.DrapeSession.fromTemplate(JSON.stringify(template));
  try {
    assert.equal(JSON.parse(s.summaryJson()).separated_at_load, true);
    const initial = s.clothPositions();
    const check = JSON.parse(s.checkGarmentJson());
    assert.ok(Array.isArray(check.inside_body));
    assert.equal(check.inside_body.length, 0);
    s.step(1);
    assert.notDeepEqual(s.clothPositions(), initial);
    s.reset();
    assert.deepEqual(s.clothPositions(), initial);
    console.log("OGC cleared an intersecting panel. Reset recovered the verified positions exactly.");
  } finally {
    s.free();
  }
}

function boundaryGeometry(template, ref) {
  const panel = template.panels.find((p) => p.id === ref.panel);
  const { points, edges, curves } = panel.polygon;
  const i = edges.indexOf(ref.edge);
  assert.ok(i >= 0);
  const p = points[i], q = points[(i + 1) % points.length];
  const controls = curves[ref.edge];
  const from = ref.reversed ? q : p;
  const to = ref.reversed ? p : q;
  if (!controls) return { from, to, length: Math.hypot(q[0] - p[0], q[1] - p[1]) };
  let len = 0, prev = p;
  for (let j = 1; j <= 128; j++) {
    const t = j / 128, u = 1 - t;
    const next = p.map((v, dim) => u ** 3 * v + 3 * t * u ** 2 * controls[0][dim] +
      3 * t ** 2 * u * controls[1][dim] + t ** 3 * q[dim]);
    len += Math.hypot(next[0] - prev[0], next[1] - prev[1]);
    prev = next;
  }
  return { from, to, length: len };
}

function testSleeveSeams(template) {
  const caps = template.seams.filter(({ id }) => /^sleeve-(left|right)-(front|back)$/.test(id));
  assert.equal(caps.length, 4);
  const geometry = (first, tail) => {
    const path = [first, ...tail].map((ref) => boundaryGeometry(template, ref));
    for (let i = 1; i < path.length; i++) assert.deepEqual(path[i - 1].to, path[i].from);
    return {
      from: path[0].from, to: path.at(-1).to,
      length: path.reduce((total, edge) => total + edge.length, 0),
    };
  };
  const sharesPoint = (point, edge) => [edge.from, edge.to]
    .some((other) => point.every((value, i) => value === other[i]));
  const ratio = caps.map((seam) => {
    const [, side, face] = seam.id.split("-");
    assert.ok(seam.a_tail.length && seam.b_tail.length, "armscye and cap need ordered boundary chains");
    assert.deepEqual(seam.notches, [], "the stitch sampler should pair equal shares over each whole chain");
    const a = geometry(seam.a, seam.a_tail), b = geometry(seam.b, seam.b_tail);
    assert.ok(sharesPoint(a.from, boundaryGeometry(template, { panel: seam.a.panel, edge: `shoulder-${side}` })));
    assert.ok(sharesPoint(a.to, boundaryGeometry(template, { panel: seam.a.panel, edge: `side-${side}` })));
    assert.ok(sharesPoint(b.to, boundaryGeometry(template, { panel: seam.b.panel, edge: `underarm-${face}` })));
    const lengthRatio = b.length / a.length;
    assert.ok(Math.abs(lengthRatio - 1) < 0.04, `${seam.id} rest-length ratio ${lengthRatio}`);
    return lengthRatio;
  });
  for (const side of ["left", "right"]) {
    const crowns = caps.filter((seam) => seam.id.startsWith(`sleeve-${side}-`))
      .map((seam) => geometry(seam.b, seam.b_tail).from);
    assert.deepEqual(crowns[0], crowns[1], "both cap chains share the shoulder anchor");
  }
  return ratio;
}

function testFreeSewing() {
  let secondTemplate;
  for (const [i, body] of BODIES.entries()) {
    const bodyJson = JSON.stringify({ mode: "mannequin", ...body });
    const bodyCm = JSON.parse(fc.measureBody(bodyJson));
    assert.ok(Math.abs(bodyCm.height_cm - body.height_cm) < 0.01);
    assert.ok(bodyCm.landmarks_m.torso_front_z > bodyCm.landmarks_m.torso_back_z);
    for (const design of FREESEWING_DESIGNS) {
      const { template, freesewingSvg } = draft({ designId: design.id, bodyCm });
      const input = JSON.stringify(template);
      const s = fc.DrapeSession.fromTemplate(input, bodyJson, JSON.stringify({ dt: 1 / 60, iterations: 16 }));
      try {
        const summary = JSON.parse(s.summaryJson());
        assert.deepEqual(summary.body_measurements, bodyCm);
        assert.equal(summary.panels, design.id === "aaron" ? 2 : 4);
        const check = JSON.parse(s.checkGarmentJson());
        assert.ok(Array.isArray(check.inside_body));
        assert.equal(check.inside_body.length, 0, `${design.id} initializes inside the avatar`);
        assert.equal(check.pressure_measured, false);
        if (design.omittedPieces) {
          const dxf = s.exportDxf();
          const print = s.printPatternSvg();
          for (const omitted of design.omittedPieces) {
            assert.ok(dxf.includes(omitted));
            assert.ok(print.includes(omitted));
            assert.ok(freesewingSvg.includes(omitted));
          }
        }
        if (i === 0 && design.id === "sven") {
          const ratios = testSleeveSeams(template);
          const width = (bicepsEase) => draft({ designId: design.id, bodyCm, options: { bicepsEase } })
            .template.panels.find((p) => p.id === "sleeve-right").pattern.width;
          const [small, large] = [width(0.06), width(0.25)];
          assert.ok(large > small + 0.005);
          const start = s.clothPositions();
          const report = JSON.parse(s.step(FREESEWING_DRAPE_STEPS));
          const fit = JSON.parse(s.checkGarmentJson());
          assert.ok(Array.isArray(fit.inside_body));
          assert.equal(fit.inside_body.length, 0);
          assert.equal(fit.pressure_measured, true);
          assert.equal(fit.comfort_error, undefined);
          assert.deepEqual(fit.seams.open, []);
          assert.ok(Array.isArray(fit.strain_over_limit));
          const peak = Math.max(0, ...fit.strain_over_limit.map((spot) => spot.worst));
          const sleevePeak = Math.max(0, ...fit.strain_over_limit
            .filter((spot) => spot.piece.startsWith("sleeve-")).map((spot) => spot.worst));
          assert.ok(peak < 35 && sleevePeak < 25, `Sven reported peak strain ${peak}%, sleeve peak ${sleevePeak}%`);
          s.reset();
          assert.deepEqual(s.clothPositions(), start);
          secondTemplate = input;
          console.log(`Sven step ${report.total_steps}: max gap ${(report.max_seam_gap_m * 1000).toFixed(2)} mm, peak flagged strain ${peak}% (sleeves ${sleevePeak}%), cap ratios ${ratios.map(r => r.toFixed(4)).join(", ")}, biceps ease widths ${(small * 1000).toFixed(1)} → ${(large * 1000).toFixed(1)} mm.`);
        } else {
          assert.equal(JSON.parse(s.step(1)).steps_executed, 1);
        }
      } finally {
        s.free();
      }
    }
    console.log(`Teagan, Aaron and Sven passed measured mannequin ${JSON.stringify(body)}.`);
  }
  return secondTemplate;
}

function verifyMatrix() {
  const counts = Object.fromEntries(FREESEWING_DESIGNS.map(({ id }) => [id, 0]));
  let separated = 0;
  const failures = [];
  for (const gender of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
    for (const height_cm of [152, 160, 168, 176, 184, 192]) {
      for (const weight of [0, 0.25, 0.5, 0.75, 1]) {
        const bodyJson = JSON.stringify({ mode: "mannequin", gender, height_cm, weight });
        const bodyCm = JSON.parse(fc.measureBody(bodyJson));
        assert.ok(Math.abs(bodyCm.height_cm - height_cm) < 0.01);
        for (const { id } of FREESEWING_DESIGNS) {
          try {
            const { template } = draft({ designId: id, bodyCm });
            const s = fc.DrapeSession.fromTemplate(JSON.stringify(template), bodyJson);
            try {
              const summary = JSON.parse(s.summaryJson());
              assert.deepEqual(summary.body_measurements, bodyCm);
              separated += Number(summary.separated_at_load);
              counts[id]++;
            } finally {
              s.free();
            }
          } catch (error) {
            failures.push(`${id} ${bodyJson}: ${error}`);
          }
        }
      }
    }
    console.log(`Matrix gender ${gender}: ${JSON.stringify(counts)}.`);
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(Object.values(counts), [180, 180, 180]);
  console.log(`Measured matrix: 540 OGC initializations, 0 failures, ${separated} separated.`);
}

if (matrix) verifyMatrix();
else {
  const version = await testCore();
  testGrading();
  testPreflightReset();
  const sven = testFreeSewing();
  await testWorker(packagePath, fixture, sven, JSON.stringify(BODIES[0]));
  console.log(`FashionCraft WASM ${version} smoke passed.`);
}
