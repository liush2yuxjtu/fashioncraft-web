// Bridge between FreeSewing.js (MIT) parametric sewing patterns and FashionCraft
// GarmentTemplate v2 JSON for 2D/3D CPU VBD+OGC cloth simulation in WebAssembly.

import { Aaron, Sven, Teagan } from "./vendor/freesewing.bundle.mjs";

const MM_TO_M = 0.001;
// At dt = 1/60 s, 60 steps = 1.0 s of physical time so the 0.25 -> 0.60 -> 1.00
// seam stiffness ramp completes (at 0.75 s) and gravity drapes the hem smoothly.
export const FREESEWING_DRAPE_STEPS = 60;

// Approximate physical fabric presets matching FashionCraft's SI material units.
export const FABRIC_LIBRARY = {
  jersey: {
    id: "jersey",
    name: "Cotton-blend jersey (approx.)",
    properties: {
      warp: 546.5,
      weft: 181.1,
      shear: 25.0,
      compression_ratio: 0.15,
      compression_transition: 0.005,
      bend_warp: 1.5e-5,
      bend_weft: 1.0e-5,
      density: 0.187,
      thickness: 0.0006,
    },
    roughness: 0.82,
  },
  french_terry: {
    id: "french_terry",
    name: "Heavy French terry knit (approx.)",
    properties: {
      warp: 820.0,
      weft: 360.0,
      shear: 45.0,
      compression_ratio: 0.18,
      compression_transition: 0.005,
      bend_warp: 4.5e-5,
      bend_weft: 3.2e-5,
      density: 0.31,
      thickness: 0.0011,
    },
    roughness: 0.88,
  },
  rib_knit: {
    id: "rib_knit",
    name: "Fine rib-knit cotton (approx.)",
    properties: {
      warp: 480.0,
      weft: 145.0,
      shear: 22.0,
      compression_ratio: 0.14,
      compression_transition: 0.005,
      bend_warp: 1.8e-5,
      bend_weft: 1.2e-5,
      density: 0.21,
      thickness: 0.0007,
    },
    roughness: 0.8,
  },
};

export const FREESEWING_DESIGNS = [
  {
    id: "teagan",
    label: "Teagan Fitted T-Shirt",
    author: "FreeSewing (MIT)",
    description:
      "Fitted short-sleeve knit T-shirt drafted from live body measurements with curved armscyes and set-in sleeves.",
    defaultFabric: "jersey",
    defaultColor: [30, 56, 98],
    options: [
      { key: "chestEase", label: "Chest ease", min: 0.02, max: 0.25, step: 0.01, default: 0.08, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "necklineDepth", label: "Neckline depth", min: 0.15, max: 0.4, step: 0.01, default: 0.25, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "sleeveLength", label: "Sleeve length", min: 0.15, max: 0.5, step: 0.02, default: 0.25, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "lengthBonus", label: "Length bonus", min: -0.1, max: 0.15, step: 0.01, default: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
    ],
  },
  {
    id: "aaron",
    label: "Aaron Ribbed Tank Top",
    author: "FreeSewing (MIT)",
    description:
      "Athletic A-shirt with deeply scooped armholes and neckline. Two symmetrical panels that sew and drape rapidly.",
    omittedPieces: ["arm bindings", "neck binding"],
    defaultFabric: "rib_knit",
    defaultColor: [188, 62, 46],
    options: [
      { key: "chestEase", label: "Chest ease", min: 0.0, max: 0.18, step: 0.01, default: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "armholeDrop", label: "Armhole drop", min: 0.05, max: 0.35, step: 0.02, default: 0.15, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "necklineDrop", label: "Neckline drop", min: 0.1, max: 0.35, step: 0.02, default: 0.2, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "shoulderStrapWidth", label: "Strap width", min: 0.1, max: 0.4, step: 0.02, default: 0.18, fmt: (v) => `${Math.round(v * 100)}%` },
    ],
  },
  {
    id: "sven",
    label: "Sven Crewneck Sweatshirt",
    author: "FreeSewing (MIT)",
    description:
      "Classic long-sleeve crewneck sweatshirt in heavy French terry with generous torso ease and full set-in sleeves.",
    omittedPieces: ["cuffs", "waistband"],
    defaultFabric: "french_terry",
    defaultColor: [44, 68, 58],
    options: [
      { key: "chestEase", label: "Chest ease", min: 0.06, max: 0.25, step: 0.01, default: 0.12, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "bicepsEase", label: "Biceps ease", min: 0.06, max: 0.25, step: 0.01, default: 0.12, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "lengthBonus", label: "Length bonus", min: -0.05, max: 0.15, step: 0.01, default: 0.0, fmt: (v) => `${Math.round(v * 100)}%` },
    ],
  },
];

export function partialDraftNotice(design) {
  return design.omittedPieces
    ? `Partial drape draft. Omitted pieces: ${design.omittedPieces.join(", ")}.`
    : "";
}

// FreeSewing consumes millimetres. Shoulder width includes the surface beyond the joints.
export function makeFreeSewingMeasurements(body) {
  if (!body?.landmarks_m) throw new Error("Measure the mannequin before drafting a FreeSewing pattern.");
  const l = body.landmarks_m;
  const hpsToWaist = (l.shoulder_y - l.waist_y) * 1000;
  const shoulderWidth = 2 * l.shoulder_x * 1000 + body.upper_arm_cm * 10 / (2 * Math.PI);
  return {
    biceps: body.upper_arm_cm * 10,
    chest: body.bust_cm * 10,
    hips: body.hip_cm * 10,
    waist: body.waist_cm * 10,
    hpsToWaistBack: hpsToWaist,
    hpsToWaistFront: hpsToWaist + 10,
    neck: body.neck_cm * 10,
    shoulderSlope: 13,
    shoulderToShoulder: shoulderWidth,
    waistToHips: (l.waist_y - l.hip_y) * 1000,
    waistToArmpit: (l.underarm_y - l.waist_y) * 1000,
    waistToFloor: (l.waist_y - l.floor_y) * 1000,
    shoulderToWrist: body.arm_cm * 10,
    wrist: body.wrist_cm * 10,
  };
}

// --- Cubic Bezier helpers ---

function lerp2(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function splitCubic(p0, cp1, cp2, p3, t = 0.5) {
  const p01 = lerp2(p0, cp1, t);
  const p12 = lerp2(cp1, cp2, t);
  const p23 = lerp2(cp2, p3, t);
  const p012 = lerp2(p01, p12, t);
  const p123 = lerp2(p12, p23, t);
  const mid = lerp2(p012, p123, t);
  return [
    { from: p0, cp1: p01, cp2: p012, to: mid },
    { from: mid, cp1: p123, cp2: p23, to: p3 },
  ];
}

function pt(o) {
  return [o.x, o.y];
}

function mirrorX(p) {
  return [-p[0], p[1]];
}

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function extractSegments(ops) {
  const segs = [];
  let cur = null;
  for (const op of ops) {
    if (op.type === "move") {
      cur = pt(op.to);
    } else if (op.type === "line" && cur) {
      const to = pt(op.to);
      if (dist(cur, to) > 0.25) {
        segs.push({ type: "line", from: cur, to });
      }
      cur = to;
    } else if (op.type === "curve" && cur) {
      const to = pt(op.to);
      if (dist(cur, to) > 0.25) {
        segs.push({ type: "curve", from: cur, cp1: pt(op.cp1), cp2: pt(op.cp2), to });
      }
      cur = to;
    }
  }
  return segs;
}

// Ensure polygon points are in clockwise order in +X right / +Y down screen-pattern space
// (positive signed area in standard screen coordinates where y increases downward).
function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a * 0.5;
}

// Build a normalized FashionCraft PolygonPattern + Pattern bounds from ordered closed segments
// in millimetres. Each segment has { name, from, to, cp1?, cp2? }.
function buildPolygonFromSegments(rawSegs, targetEdgeM = 0.028) {
  // Collect all coordinates (vertices + curve controls) to shift origin to [0, 0].
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of rawSegs) {
    for (const p of [s.from, s.to, s.cp1, s.cp2].filter(Boolean)) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  const toM = (p) => [(p[0] - minX) * MM_TO_M, (p[1] - minY) * MM_TO_M];
  let segs = rawSegs.map((s) => ({
    name: s.name,
    from: toM(s.from),
    to: toM(s.to),
    cp1: s.cp1 ? toM(s.cp1) : null,
    cp2: s.cp2 ? toM(s.cp2) : null,
  }));

  // FashionCraft panels wind clockwise in (u, v) with +v down (signedArea > 0).
  const verts = segs.map((s) => s.from);
  const reversed = signedArea(verts) < 0;
  if (reversed) {
    segs = segs
      .slice()
      .reverse()
      .map((s) => ({
        name: s.name,
        from: s.to,
        to: s.from,
        cp1: s.cp2,
        cp2: s.cp1,
      }));
  }

  const points = segs.map((s) => s.from);
  const edges = segs.map((s) => s.name);
  const curves = {};
  for (const s of segs) {
    if (s.cp1 && s.cp2) {
      curves[s.name] = [s.cp1, s.cp2];
    }
  }
  const width = (maxX - minX) * MM_TO_M;
  const height = (maxY - minY) * MM_TO_M;
  return {
    pattern: { width, height, nx: 1, ny: 1 },
    polygon: {
      points,
      edges,
      subdivisions: 2,
      meshing: {
        target_edge_m: targetEdgeM,
        anisotropy: 1.0,
        axis_degrees: 0.0,
        min_angle_degrees: 25.0,
        max_vertices: 12000,
      },
      curves,
    },
    originMm: [minX, minY],
    reversed,
  };
}

// Unfold a half-bodice cut on fold along x = 0 (right half runs in x >= 0).
// Input `rightSegs` must run continuously from center-top (x=0, neck) -> shoulder -> armhole -> side -> hem -> center-bottom (x=0, hem).
function unfoldSymmetricBodice(rightSegs, targetEdgeM) {
  const full = [];
  for (const s of rightSegs) {
    full.push({
      name: `${s.name}-right`,
      from: s.from,
      to: s.to,
      cp1: s.cp1 || null,
      cp2: s.cp2 || null,
    });
  }
  // Mirror in reverse order so the loop continues from center-bottom -> left hem -> left side -> left armhole -> left shoulder -> left neck -> center-top.
  for (let i = rightSegs.length - 1; i >= 0; i--) {
    const s = rightSegs[i];
    full.push({
      name: `${s.name}-left`,
      from: mirrorX(s.to),
      to: mirrorX(s.from),
      cp1: s.cp2 ? mirrorX(s.cp2) : null,
      cp2: s.cp1 ? mirrorX(s.cp1) : null,
    });
  }
  return buildPolygonFromSegments(full, targetEdgeM);
}

function reverseSeg(s, name) {
  return {
    name,
    from: s.to,
    to: s.from,
    cp1: s.cp2 || null,
    cp2: s.cp1 || null,
  };
}

// Avoid degenerate corner hooks on shallow back necklines (such as Sven) where a
// zero-length centre-back handle pushes cp2 within a few millimetres of the shoulder
// corner, causing curve flattening to pack ~1.5 mm sliver triangles next to the high-
// stiffness shoulder seam. Keeps endpoints and horizontal centre-back tangent intact.
function regularizeNeckCurve(seg) {
  if (!seg.cp1 || !seg.cp2) return seg;
  const startHandle = dist(seg.from, seg.cp1);
  const dxCorner = seg.to[0] - seg.cp2[0];
  const dyDrop = seg.from[1] - seg.to[1];
  const spanX = seg.to[0] - seg.from[0];
  if (startHandle < 1.0 && spanX > 30 && dyDrop > 0 && dyDrop < 20 && dxCorner >= 0 && dxCorner < 18) {
    const backedX = Math.max(seg.from[0] + spanX * 0.5, seg.to[0] - 19);
    return { ...seg, cp2: [backedX, seg.cp2[1]] };
  }
  return seg;
}

function buildBodiceRightHalf(segs) {
  // The FreeSewing half runs from the centre hem to the centre neck. The curves
  // between side and shoulder are the entire armscye, from underarm to shoulder.
  const [hem, side, ...outline] = segs.filter((s) => Math.abs(s.from[0]) > 0.5 || Math.abs(s.to[0]) > 0.5);
  const neck = outline.pop();
  const shoulder = outline.pop();
  return [
    regularizeNeckCurve(reverseSeg(neck, "neck")),
    reverseSeg(shoulder, "shoulder"),
    ...outline.reverse().map((s, i) => reverseSeg(s, `arm-${i + 1}`)),
    reverseSeg(side, "side"),
    reverseSeg(hem, "hem"),
  ];
}

function segmentLength(s) {
  if (!s.cp1) return dist(s.from, s.to);
  // Use the control polygon to bound the error, including nearly straight curves.
  const chord = dist(s.from, s.to);
  const control = dist(s.from, s.cp1) + dist(s.cp1, s.cp2) + dist(s.cp2, s.to);
  if (control - chord < 0.005) return (control + chord) / 2;
  return splitCubic(s.from, s.cp1, s.cp2, s.to).reduce((length, half) => length + segmentLength(half), 0);
}

function sleeveOutline(segs, kind, frontShare) {
  // Both paths start with different straight edges. The cap itself always runs
  // from the front biceps endpoint through the shoulder to the back biceps endpoint.
  const cap = segs.slice();
  const cuff = kind === "teagan" ? cap.shift() : cap.pop();
  const underFront = cap.shift();
  const underBack = cap.pop();
  const lengths = cap.map(segmentLength);
  let remaining = lengths.reduce((a, b) => a + b, 0) * frontShare;
  const front = [];
  while (remaining - lengths[0] >= 0) {
    remaining -= lengths.shift();
    front.push(cap.shift());
  }
  const segment = cap.shift();
  const split = (t) => splitCubic(segment.from, segment.cp1, segment.cp2, segment.to, t);
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (segmentLength(split(mid)[0]) < remaining) lo = mid;
    else hi = mid;
  }
  let shoulder = segment.from;
  // Avoid tiny edges when the balanced shoulder coincides with a FreeSewing cubic joint.
  if (remaining < 0.25) cap.unshift(segment);
  else if (lengths[0] - remaining < 0.25) {
    front.push(segment);
    shoulder = segment.to;
  } else {
    const [a, b] = split((lo + hi) / 2);
    front.push(a);
    cap.unshift(b);
    shoulder = a.to;
  }
  return {
    shoulder,
    front: front.map((s, i) => ({ ...s, name: `cap-front-${i + 1}` })),
    back: cap.map((s, i) => ({ ...s, name: `cap-back-${i + 1}` })),
    underFront: { ...underFront, name: "underarm-front" },
    underBack: { ...underBack, name: "underarm-back" },
    cuff: { ...cuff, name: "cuff" },
  };
}

function buildSleeve(outline, mirrored, targetEdgeM) {
  const { underFront, front, back, underBack, cuff } = outline;
  let edges = [underFront, ...front, ...back, underBack, cuff];
  if (mirrored) {
    edges = edges.slice().reverse().map((s) => ({
      name: s.name,
      from: mirrorX(s.to),
      to: mirrorX(s.from),
      cp1: s.cp2 ? mirrorX(s.cp2) : null,
      cp2: s.cp1 ? mirrorX(s.cp1) : null,
    }));
  }
  return buildPolygonFromSegments(edges, targetEdgeM);
}

function boundary(panel, edge, reversed = false) {
  return { panel, side: "top", edge, range: [0, 1], reversed };
}

function makeSeam(id, a, b, { reverseB = false, stiffness = 120000, allowEase = false } = {}) {
  return {
    id,
    a: a[0], a_tail: a.slice(1),
    b: b[0], b_tail: b.slice(1),
    reverse_b: reverseB,
    notches: [],
    stiffness,
    allow_ease: allowEase,
  };
}

function bodicePlacement(built, landmarks, front) {
  const axisX = -built.originMm[0] * MM_TO_M;
  const midZ = (landmarks.torso_front_z + landmarks.torso_back_z) / 2;
  const side = front ? 1 : -1;
  const halfWidth = landmarks.shoulder_x + 0.055;
  const halfPiece = built.pattern.width / 2 + 0.003;
  let depth = (landmarks.torso_front_z - landmarks.torso_back_z) / 2 + 0.025;
  // Ramanujan's ellipse perimeter, divided into quarters. Leave a gap at both sides.
  const quarter = (a, b) => {
    const h = ((a - b) / (a + b)) ** 2;
    return Math.PI * (a + b) / 4 * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h)));
  };
  while (quarter(halfWidth, depth) < halfPiece) depth += 0.004;
  // The arm roots extend behind the torso. Offset the back further and lean
  // both panels away below the shoulders so the side seams can pass the arms.
  const offset = front ? 0.028 : 0.042;
  return {
    placement: {
      translation: [-axisX, landmarks.shoulder_y - built.originMm[1] * MM_TO_M, midZ + side * (depth + offset)],
      rotation_degrees: [-9 * side, 0, 0],
    },
    wrap: { axis_x_m: axisX, radius_m: side * depth, half_width_m: halfWidth, max_angle_degrees: 90 },
  };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function sleevePlacement(built, outline, body, mirrored) {
  const l = body.landmarks_m;
  const arm = mirrored ? l.negative_x_arm : l.positive_x_arm;
  const [dx, dy, dz] = arm.axis;
  const acrossLength = Math.hypot(dx, dy);
  const sign = mirrored ? -1 : 1;
  // Local +u faces the front on the +x arm and the back on the mirrored arm.
  const x = [-dx * dz * sign / acrossLength, -dy * dz * sign / acrossLength, acrossLength * sign];
  const y = [-dx, -dy, -dz];
  const z = cross(x, y);
  const degrees = 180 / Math.PI;
  // Placement uses Rx * Ry * Rz. The columns here are its local axes in world space.
  const rotation = [Math.atan2(-z[1], z[2]), Math.asin(z[0]), Math.atan2(-y[0], x[0])].map((a) => a * degrees);

  const cuffV = (outline.cuff.from[1] - built.originMm[1]) * MM_TO_M;
  const bicepsV = (outline.underFront.to[1] - built.originMm[1]) * MM_TO_M;
  const bicepsWidth = dist(outline.underFront.to, outline.underBack.from) * MM_TO_M;
  const cuffWidth = dist(outline.cuff.from, outline.cuff.to) * MM_TO_M;
  const arc = 4.45; // Radians. The sleeve edges start below the sides of the arm.
  const bicepsRadius = Math.max(bicepsWidth / arc, body.upper_arm_cm * 0.01 / (2 * Math.PI) + 0.005);
  const cuffRadius = Math.max(cuffWidth / arc, body.wrist_cm * 0.01 / (2 * Math.PI) + 0.003);
  const taper = Math.max(0, bicepsRadius - cuffRadius) / (cuffV - bicepsV);
  const radius = bicepsRadius + taper * bicepsV;
  const axisX = -built.originMm[0] * MM_TO_M;
  const shoulderV = (outline.shoulder[1] - built.originMm[1]) * MM_TO_M;
  // Start the sleeve cap just out from the shoulder joint and above the arm axis.
  const axisOffset = 0.024 - shoulderV;
  const lift = 0.02;
  return {
    placement: {
      translation: arm.shoulder.map((v, i) => v + arm.axis[i] * axisOffset - x[i] * axisX - z[i] * (radius + lift)),
      rotation_degrees: rotation,
    },
    wrap: {
      axis_x_m: axisX, radius_m: -radius, max_angle_degrees: 178, taper_per_m: taper / radius,
    },
  };
}

function renderArchitecturalPatternSvg(template, designMeta, colorRgb) {
  const [r, g, b] = colorRgb || [30, 56, 98];
  const panels = template.panels;
  const cols = panels.length <= 2 ? 1 : 2;
  const rows = Math.ceil(panels.length / cols);
  const cellW = 340;
  const cellH = 380;
  const pad = 28;
  const totalW = cols * cellW + pad * 2;
  const totalH = rows * cellH + pad * 2;

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const piecesSvg = panels
    .map((panel, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const ox = pad + col * cellW;
      const oy = pad + row * cellH;
      const w = panel.pattern.width;
      const h = panel.pattern.height;
      const innerW = cellW - 56;
      const innerH = cellH - 86;
      const scale = Math.min(innerW / Math.max(w, 1e-4), innerH / Math.max(h, 1e-4));
      const drawW = w * scale;
      const drawH = h * scale;
      const tx = ox + (cellW - drawW) * 0.5;
      const ty = oy + 42 + (innerH - drawH) * 0.5;

      const pts = panel.polygon.points;
      const edges = panel.polygon.edges;
      const curves = panel.polygon.curves || {};

      const px = (p) => (tx + p[0] * scale).toFixed(2);
      const py = (p) => (ty + p[1] * scale).toFixed(2);

      let d = `M ${px(pts[0])} ${py(pts[0])}`;
      for (let i = 0; i < pts.length; i++) {
        const next = pts[(i + 1) % pts.length];
        const edgeName = edges[i];
        const c = curves[edgeName];
        if (c && c.length === 2) {
          d += ` C ${px(c[0])} ${py(c[0])}, ${px(c[1])} ${py(c[1])}, ${px(next)} ${py(next)}`;
        } else {
          d += ` L ${px(next)} ${py(next)}`;
        }
      }
      d += " Z";

      // Vertical grainline centered in the panel
      const gx = (tx + drawW * 0.5).toFixed(2);
      const gy1 = (ty + drawH * 0.22).toFixed(2);
      const gy2 = (ty + drawH * 0.78).toFixed(2);

      // Corner & key notch dots
      const dots = pts
        .map((p) => `<circle cx="${px(p)}" cy="${py(p)}" r="2.2" fill="#c93b2b" />`)
        .join("");

      const dimText = `${(w * 100).toFixed(1)} × ${(h * 100).toFixed(1)} cm`;
      const label = panel.name
        .split(" ")
        .map((w0) => w0.charAt(0).toUpperCase() + w0.slice(1))
        .join(" ");

      return `
        <g>
          <text x="${(ox + 16).toFixed(1)}" y="${(oy + 22).toFixed(1)}" font-size="13" font-weight="600" fill="#161614">${esc(label)}</text>
          <text x="${(ox + cellW - 16).toFixed(1)}" y="${(oy + 22).toFixed(1)}" font-size="12" text-anchor="end" fill="#5a5953">${esc(dimText)}</text>
          <path d="${d}" fill="rgba(${r},${g},${b},0.10)" stroke="#161614" stroke-width="1.65" stroke-linejoin="round" />
          <line x1="${gx}" y1="${gy1}" x2="${gx}" y2="${gy2}" stroke="#c93b2b" stroke-width="1" stroke-dasharray="4 3" />
          <path d="M ${gx} ${gy1} l -3.5 6 M ${gx} ${gy1} l 3.5 6 M ${gx} ${gy2} l -3.5 -6 M ${gx} ${gy2} l 3.5 -6" stroke="#c93b2b" stroke-width="1" fill="none" />
          ${dots}
        </g>
      `;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" style="font-family:'Instrument Sans',-apple-system,sans-serif">
    <title>${esc(designMeta.label)} — FreeSewing.js Pattern</title>
    <desc>${esc(partialDraftNotice(designMeta) || designMeta.description)}</desc>
    ${piecesSvg}
  </svg>`;
}

/**
 * Drafts a FreeSewing design in JS and returns:
 * - `template`: FashionCraft GarmentTemplate v2 object ready for `DrapeSession.fromTemplate`
 * - `freesewingSvg`: crisp styled 2D architectural technical pattern SVG
 * - `measurements`: the millimetre body measurements fed to FreeSewing
 * - `design`: metadata for UI display
 */
export function draftFreeSewingToFashionCraft({
  designId = "teagan",
  bodyCm,
  options = {},
  fabricId = null,
  colorRgb = null,
}) {
  const meta = FREESEWING_DESIGNS.find((d) => d.id === designId) || FREESEWING_DESIGNS[0];
  const Design = { teagan: Teagan, aaron: Aaron, sven: Sven }[meta.id];
  const measurements = makeFreeSewingMeasurements(bodyCm);

  const mergedOptions = {};
  for (const o of meta.options) {
    mergedOptions[o.key] = options[o.key] ?? o.default;
  }

  // Draft clean seamline geometry (sa: 0, complete: false) for exact 3D meshing and 2D rendering.
  const cleanPattern = new Design({
    measurements,
    options: mergedOptions,
    sa: 0,
    complete: false,
    paperless: false,
  });
  cleanPattern.draft();
  const parts = cleanPattern.parts[0];

  const chosenFabric = FABRIC_LIBRARY[fabricId || meta.defaultFabric] || FABRIC_LIBRARY.jersey;
  const chosenColor = colorRgb || meta.defaultColor;

  const targetEdgeM = meta.id === "aaron" ? 0.02 : 0.022;
  const notice = partialDraftNotice(meta);
  const panels = [];
  const panelWraps = {};
  const seams = [];

  const addPanel = (id, label, built, arrangement) => {
    panels.push({
      id,
      name: label,
      pattern: built.pattern,
      polygon: built.polygon,
      fabric: chosenFabric.id,
      grain_degrees: 90,
      placement: arrangement.placement,
      ...(notice ? { cutting: { notes: [notice] } } : {}),
    });
    panelWraps[id] = arrangement.wrap;
  };

  const bodice = {};
  for (const side of ["front", "back"]) {
    const half = buildBodiceRightHalf(extractSegments(parts[`${meta.id}.${side}`].paths.seam.ops));
    const built = unfoldSymmetricBodice(half, targetEdgeM);
    bodice[side] = { built, arm: half.slice(2, -2) };
    addPanel(`bodice-${side}`, `${meta.id} ${side}`, built, bodicePlacement(built, bodyCm.landmarks_m, side === "front"));
  }
  for (const side of ["right", "left"]) {
    for (const edge of ["shoulder", "side"]) {
      const id = `${edge}-${side}`;
      seams.push(makeSeam(id, [boundary("bodice-front", id)], [boundary("bodice-back", id)], {
        reverseB: bodice.front.built.reversed !== bodice.back.built.reversed,
        stiffness: edge === "shoulder" ? 180000 : 100000,
      }));
    }
  }

  if (meta.id !== "aaron") {
    const armLength = (side) => bodice[side].arm.reduce((sum, s) => sum + segmentLength(s), 0);
    const frontShare = armLength("front") / (armLength("front") + armLength("back"));
    const outline = sleeveOutline(extractSegments(parts[`${meta.id}.sleeve`].paths.seam.ops), meta.id, frontShare);
    for (const side of ["right", "left"]) {
      const mirrored = side === "left";
      const sleeveId = `sleeve-${side}`;
      const sleeve = buildSleeve(outline, mirrored, targetEdgeM);
      addPanel(sleeveId, `${meta.id} sleeve ${side}`, sleeve, sleevePlacement(sleeve, outline, bodyCm, mirrored));

      // Both chains run shoulder to underarm. Pattern compilation subdivides the
      // combined chains at both sides' rest arclength breakpoints, distributing ease.
      for (const face of ["front", "back"]) {
        const a = bodice[face].arm.map((s) =>
          boundary(`bodice-${face}`, `${s.name}-${side}`, mirrored !== bodice[face].built.reversed));
        const front = face === "front";
        const cap = front ? outline.front.slice().reverse() : outline.back;
        const b = cap.map((s) => boundary(sleeveId, s.name, front !== (mirrored !== sleeve.reversed)));
        seams.push(makeSeam(`${sleeveId}-${face}`, a, b, { allowEase: true }));
      }
      seams.push(makeSeam(`${sleeveId}-underarm`,
        [boundary(sleeveId, "underarm-front")],
        [boundary(sleeveId, "underarm-back")],
        { reverseB: true }));
    }
  }

  const template = {
    format: "clothcraft-template",
    version: 2,
    name: `FreeSewing ${meta.label}${notice ? ` — ${notice}` : ""}`,
    fabrics: [
      {
        id: chosenFabric.id,
        name: chosenFabric.name,
        properties: chosenFabric.properties,
      },
    ],
    fabric_appearance: {
      [chosenFabric.id]: {
        color_srgb: chosenColor,
        roughness: chosenFabric.roughness,
      },
    },
    panels,
    seams,
    panel_wraps: panelWraps,
  };

  const freesewingSvg = renderArchitecturalPatternSvg(template, meta, chosenColor);

  return {
    template,
    freesewingSvg,
    measurements,
    design: meta,
  };
}
