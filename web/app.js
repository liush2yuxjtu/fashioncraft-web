// FashionCraft Atelier FreeSewing.js parametric drafting + FashionCraft WASM 3D draping
// running in a dedicated Web Worker with a daylight studio WebGL2 stage.

import {
  FREESEWING_DESIGNS,
  FREESEWING_DRAPE_STEPS,
  FREESEWING_LINEART,
  draftFreeSewingToFashionCraft,
  partialDraftNotice,
} from "./freesewing-bridge.js";
import { advanceDrape, SimClient } from "./sim-client.js";

const SWATCHES = [
  { name: "Indigo Navy", rgb: [30, 56, 98] },
  { name: "Vermilion Red", rgb: [188, 62, 46] },
  { name: "Pine Green", rgb: [44, 68, 58] },
  { name: "Warm Chalk", rgb: [228, 224, 214] },
  { name: "Charcoal", rgb: [44, 46, 52] },
  { name: "Cobalt", rgb: [42, 92, 168] },
];

const el = (id) => document.getElementById(id);

const ui = {
  atelier: el("atelier"),
  statusText: el("status-text"),
  errorBanner: el("error-banner"),
  noticeBanner: el("notice-banner"),
  btnPlay: el("btn-play"),
  btnStep: el("btn-step"),
  btnReset: el("btn-reset"),
  exportSelect: el("export-select"),
  fsDesign: el("fs-design"),
  fsFlat: el("fs-flat"),
  fsDesc: el("fs-desc"),
  fsFabric: el("fs-fabric"),
  fsOptions: el("fs-options"),
  swatchRow: el("swatch-row"),
  fcPreset: el("fc-preset"),
  fcDesc: el("fc-desc"),
  specEditor: el("spec-editor"),
  fileImport: el("file-import"),
  btnImport: el("btn-import"),
  btnApplySpec: el("btn-apply-spec"),
  chkUseAvatar: el("chk-use-avatar"),
  rngGender: el("rng-gender"),
  rngHeight: el("rng-height"),
  rngWeight: el("rng-weight"),
  valGender: el("val-gender"),
  valHeight: el("val-height"),
  valWeight: el("val-weight"),
  btnApplyBody: el("btn-apply-body"),
  bmHeight: el("bm-height"),
  bmBust: el("bm-bust"),
  bmWaist: el("bm-waist"),
  bmHip: el("bm-hip"),
  bmArm: el("bm-arm"),
  mGap: el("m-gap"),
  mSteps: el("m-steps"),
  mMesh: el("m-mesh"),
  btnCheck: el("btn-check"),
  btnComfort: el("btn-comfort"),
  diagOutput: el("diag-output"),
  chkAvatarVis: el("chk-avatar-vis"),
  chkWireframe: el("chk-wireframe"),
  btnFrame: el("btn-frame"),
  stageHint: el("stage-hint"),
  progressRail: el("progress-rail"),
  progressFill: el("progress-fill"),
  patternTitle: el("pattern-title"),
  patternMeta: el("pattern-meta"),
  svgPreview: el("svg-preview"),
  canvas: el("gl-canvas"),
};

function showError(msg) {
  ui.errorBanner.textContent = String(msg);
  ui.errorBanner.hidden = false;
  ui.statusText.textContent = "Error";
}

function clearError() {
  ui.errorBanner.hidden = true;
}

function showNotice(message) {
  ui.noticeBanner.textContent = message;
  ui.noticeBanner.hidden = !message;
}

function downloadBlob(data, filename, mime) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Minimal Mat4 helpers (column-major, right-handed Y-up) ---

function mat4Perspective(fovyRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovyRad * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

// --- Daylight Studio WebGL2 Viewport ---

class DaylightViewport {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext("webgl2", { antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.camera = { yaw: 0.34, pitch: 0.12, distance: 1.75, target: [0, 1.12, 0] };
    this.cloth = null;
    this.avatar = null;
    this.wireframe = false;
    this.showAvatar = true;
    this.scene = null;
    this.contextLost = false;

    if (!this.gl) {
      showError("WebGL2 is unavailable in this browser; 2D pattern view and exports remain available.");
      return;
    }
    const restore = () => {
      this.contextLost = false;
      try {
        this._initShaders();
        this._initGrid();
        if (this.scene) this._uploadScene();
        this.render();
      } catch (error) {
        this.contextLost = true;
        showError(error);
      }
    };
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.contextLost = true;
      this.cloth = null;
      this.avatar = null;
      this.grid = null;
    });
    canvas.addEventListener("webglcontextrestored", restore);
    restore();
    this._bindControls();
  }

  _compile(type, src) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = new Error(gl.getShaderInfoLog(shader) || "Shader compile failed");
      gl.deleteShader(shader);
      throw error;
    }
    return shader;
  }

  _link(vsSrc, fsSrc) {
    const gl = this.gl;
    const vs = this._compile(gl.VERTEX_SHADER, vsSrc);
    let fs;
    try {
      fs = this._compile(gl.FRAGMENT_SHADER, fsSrc);
      const program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const error = new Error(gl.getProgramInfoLog(program) || "Program link failed");
        gl.deleteProgram(program);
        throw error;
      }
      return program;
    } finally {
      gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
    }
  }

  _initShaders() {
    const meshVs = `#version 300 es
      layout(location = 0) in vec3 a_pos;
      layout(location = 1) in vec3 a_norm;
      layout(location = 2) in vec3 a_color;
      uniform mat4 u_mvp;
      out vec3 v_norm;
      out vec3 v_pos;
      out vec3 v_color;
      void main() {
        v_pos = a_pos;
        v_norm = a_norm;
        v_color = a_color;
        gl_Position = u_mvp * vec4(a_pos, 1.0);
      }
    `;
    const meshFs = `#version 300 es
      precision highp float;
      in vec3 v_norm;
      in vec3 v_pos;
      in vec3 v_color;
      uniform vec3 u_override_color;
      uniform float u_use_vertex_color;
      uniform float u_sheen;
      uniform vec3 u_eye;
      out vec4 out_color;
      void main() {
        vec3 n = normalize(v_norm);
        if (!gl_FrontFacing) n = -n;
        vec3 base = mix(u_override_color, v_color, u_use_vertex_color);
        if (!gl_FrontFacing) base *= 0.80;

        // Soft 3-point daylight studio lighting
        vec3 keyDir = normalize(vec3(0.52, 0.78, 0.68));
        vec3 fillDir = normalize(vec3(-0.72, 0.35, 0.35));
        vec3 rimDir = normalize(vec3(-0.25, 0.55, -0.82));

        float key = max(dot(n, keyDir), 0.0);
        float fill = max(dot(n, fillDir), 0.0);
        float rim = max(dot(n, rimDir), 0.0);
        float hemi = mix(0.30, 0.52, n.y * 0.5 + 0.5);

        vec3 v = normalize(u_eye - v_pos);
        float ndv = max(dot(n, v), 0.0);
        // Subtle woven-fabric grazing sheen
        float fresnel = pow(1.0 - ndv, 3.2) * u_sheen;
        vec3 h = normalize(keyDir + v);
        float spec = pow(max(dot(n, h), 0.0), 22.0) * (0.06 + u_sheen * 0.14);

        vec3 light = vec3(hemi)
          + vec3(1.00, 0.98, 0.95) * (key * 0.62)
          + vec3(0.88, 0.93, 1.00) * (fill * 0.26)
          + vec3(1.00, 0.98, 0.96) * (rim * 0.18);

        vec3 col = base * light + vec3(spec) + mix(base, vec3(1.0), 0.45) * fresnel;
        // Gentle sRGB tone polish
        col = col / (vec3(1.0) + col * 0.18);
        out_color = vec4(col, 1.0);
      }
    `;
    this.meshProgram = this._link(meshVs, meshFs);
    this.uMvp = this.gl.getUniformLocation(this.meshProgram, "u_mvp");
    this.uOverrideColor = this.gl.getUniformLocation(this.meshProgram, "u_override_color");
    this.uUseVertexColor = this.gl.getUniformLocation(this.meshProgram, "u_use_vertex_color");
    this.uSheen = this.gl.getUniformLocation(this.meshProgram, "u_sheen");
    this.uEye = this.gl.getUniformLocation(this.meshProgram, "u_eye");

    const lineVs = `#version 300 es
      layout(location = 0) in vec3 a_pos;
      uniform mat4 u_mvp;
      void main() {
        gl_Position = u_mvp * vec4(a_pos, 1.0);
      }
    `;
    const lineFs = `#version 300 es
      precision highp float;
      uniform vec4 u_color;
      out vec4 out_color;
      void main() {
        out_color = u_color;
      }
    `;
    this.lineProgram = this._link(lineVs, lineFs);
    this.uLineMvp = this.gl.getUniformLocation(this.lineProgram, "u_mvp");
    this.uLineColor = this.gl.getUniformLocation(this.lineProgram, "u_color");
  }

  _initGrid() {
    const gl = this.gl;
    const lines = [];
    const extent = 1.4;
    const step = 0.2;
    for (let i = -7; i <= 7; i++) {
      const p = i * step;
      lines.push(-extent, 0, p, extent, 0, p);
      lines.push(p, 0, -extent, p, 0, extent);
    }
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.grid = { vao, count: lines.length / 3 };
  }

  _uploadMesh(prev, positions, normals, indices, colors) {
    const gl = this.gl;
    if (!gl) return null;
    if (prev) {
      gl.deleteVertexArray(prev.vao);
      gl.deleteBuffer(prev.posBuf);
      gl.deleteBuffer(prev.normBuf);
      gl.deleteBuffer(prev.colBuf);
      gl.deleteBuffer(prev.idxBuf);
      if (prev.wireBuf) gl.deleteBuffer(prev.wireBuf);
    }
    if (!positions.length || !indices.length) return null;

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const normBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, normals, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const colBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
    gl.bufferData(gl.ARRAY_BUFFER, colors || new Float32Array(positions.length), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    const wire = new Uint32Array(indices.length * 2);
    for (let i = 0, w = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      wire[w++] = a; wire[w++] = b;
      wire[w++] = b; wire[w++] = c;
      wire[w++] = c; wire[w++] = a;
    }
    const wireBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wire, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bindVertexArray(null);

    return { vao, posBuf, normBuf, colBuf, idxBuf, wireBuf, count: indices.length, wireCount: wire.length };
  }

  setScene(scene) {
    this.scene = { ...scene };
    if (!this.gl || this.contextLost || this.gl.isContextLost()) return;
    this._uploadScene();
    this.render();
  }

  _uploadScene() {
    const scene = this.scene;
    this.cloth = this._uploadMesh(
      this.cloth,
      scene.clothPositions,
      scene.clothNormals,
      scene.clothIndices,
      scene.clothColors
    );
    this.avatar = this._uploadMesh(
      this.avatar,
      scene.avatarPositions,
      scene.avatarNormals,
      scene.avatarIndices,
      null
    );
  }

  updateCloth(positions, normals) {
    if (!this.scene || positions.length !== this.scene.clothPositions.length || normals.length !== positions.length) {
      throw new Error("Cloth buffers do not match the active scene");
    }
    this.scene.clothPositions = positions;
    this.scene.clothNormals = normals;
    if (!this.gl || this.contextLost || this.gl.isContextLost() || !this.cloth) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cloth.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cloth.normBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, normals);
    this.render();
  }

  frameGarment() {
    const pos = this.scene?.clothPositions;
    if (!pos || !pos.length) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < pos.length; i += 3) {
      if (pos[i] < minY) minY = pos[i];
      if (pos[i] > maxY) maxY = pos[i];
    }
    const midY = (minY + maxY) * 0.5 + 0.04;
    const span = Math.max(maxY - minY, 0.78);
    this.camera.target = [0, midY, 0];
    this.camera.distance = Math.max(1.75, span * 2.45);
    this.camera.yaw = 0.28;
    this.camera.pitch = 0.08;
    this.render();
  }

  _bindControls() {
    let dragging = false;
    let panning = false;
    let lastX = 0;
    let lastY = 0;
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    this.canvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      panning = e.button === 2 || e.shiftKey;
      lastX = e.clientX;
      lastY = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (panning) {
        const scale = this.camera.distance * 0.0018;
        this.camera.target[1] += dy * scale;
        this.camera.target[0] -= dx * scale * Math.cos(this.camera.yaw);
        this.camera.target[2] -= dx * scale * Math.sin(this.camera.yaw);
      } else {
        this.camera.yaw -= dx * 0.008;
        this.camera.pitch = Math.max(-1.25, Math.min(1.25, this.camera.pitch + dy * 0.008));
      }
      this.render();
    });
    const end = () => { dragging = false; };
    this.canvas.addEventListener("pointerup", end);
    this.canvas.addEventListener("pointercancel", end);
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.camera.distance = Math.max(0.55, Math.min(5.0, this.camera.distance * (1 + e.deltaY * 0.001)));
      this.render();
    }, { passive: false });
    window.addEventListener("resize", () => this.render());
  }

  render() {
    const gl = this.gl;
    if (!gl || this.contextLost || gl.isContextLost() || !this.grid) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const { yaw, pitch, distance, target } = this.camera;
    const eye = [
      target[0] + distance * Math.cos(pitch) * Math.sin(yaw),
      target[1] + distance * Math.sin(pitch),
      target[2] + distance * Math.cos(pitch) * Math.cos(yaw),
    ];
    const proj = mat4Perspective((38 * Math.PI) / 180, w / h, 0.05, 40.0);
    const view = mat4LookAt(eye, target, [0, 1, 0]);
    const mvp = mat4Multiply(proj, view);

    // Subtle studio floor grid
    gl.useProgram(this.lineProgram);
    gl.uniformMatrix4fv(this.uLineMvp, false, mvp);
    gl.uniform4f(this.uLineColor, 0.72, 0.70, 0.66, 0.55);
    gl.bindVertexArray(this.grid.vao);
    gl.drawArrays(gl.LINES, 0, this.grid.count);

    gl.useProgram(this.meshProgram);
    gl.uniformMatrix4fv(this.uMvp, false, mvp);
    gl.uniform3fv(this.uEye, eye);

    if (this.showAvatar && this.avatar) {
      // Matte alabaster dress-form mannequin
      gl.uniform3f(this.uOverrideColor, 0.84, 0.81, 0.77);
      gl.uniform1f(this.uUseVertexColor, 0.0);
      gl.uniform1f(this.uSheen, 0.04);
      gl.bindVertexArray(this.avatar.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.avatar.idxBuf);
      gl.drawElements(gl.TRIANGLES, this.avatar.count, gl.UNSIGNED_INT, 0);
    }

    if (this.cloth) {
      gl.uniform3f(this.uOverrideColor, 0.20, 0.32, 0.52);
      gl.uniform1f(this.uUseVertexColor, 1.0);
      gl.uniform1f(this.uSheen, 0.16);
      gl.bindVertexArray(this.cloth.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cloth.idxBuf);
      gl.drawElements(gl.TRIANGLES, this.cloth.count, gl.UNSIGNED_INT, 0);

      if (this.wireframe) {
        gl.useProgram(this.lineProgram);
        gl.uniformMatrix4fv(this.uLineMvp, false, mvp);
        gl.uniform4f(this.uLineColor, 0.08, 0.08, 0.08, 0.35);
        gl.bindVertexArray(this.cloth.vao);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cloth.wireBuf);
        gl.drawElements(gl.LINES, this.cloth.wireCount, gl.UNSIGNED_INT, 0);
      }
    }
    gl.bindVertexArray(null);
  }
}

// --- Atelier State & Orchestration ---

const viewport = new DaylightViewport(ui.canvas);
const sim = new SimClient(new Worker("./sim-worker.js", { type: "module" }), (error) => {
  stopDrape();
  updateControls();
  showError(`Simulation worker error: ${error.message}`);
});

const state = {
  version: "",
  initialized: false,
  scene: null,
  loading: false,
  resetting: false,
  run: null,
  fsDesignId: "teagan",
  fsFabricId: "jersey",
  fsColorRgb: SWATCHES[0].rgb,
  fsOptionValues: {},
  fcPresets: [],
};

function updateControls() {
  const ready = sim.available && state.initialized && !state.loading && !state.resetting;
  const hasScene = ready && state.scene !== null;
  const canDrape = hasScene && !state.scene.importReport;
  for (const control of [
    ui.fsDesign, ui.fsFabric, ui.fcPreset, ui.btnApplySpec, ui.btnImport,
    ...ui.fsOptions.querySelectorAll("input"), ...ui.swatchRow.querySelectorAll("button"),
  ]) control.disabled = !ready;
  ui.btnApplyBody.disabled = !hasScene;
  ui.btnPlay.disabled = !canDrape;
  ui.btnStep.disabled = !canDrape || state.run !== null;
  ui.btnReset.disabled = !hasScene;
  ui.btnCheck.disabled = !hasScene;
  ui.btnComfort.disabled = !hasScene || !state.scene.summary.avatar_vertices;
  ui.btnFrame.disabled = !hasScene;
  ui.exportSelect.disabled = !hasScene;
}

function currentBodyJson() {
  return JSON.stringify({
    mode: ui.chkUseAvatar.checked ? "mannequin" : "none",
    gender: Number(ui.rngGender.value),
    height_cm: Number(ui.rngHeight.value),
    weight: Number(ui.rngWeight.value),
  });
}

function updateBodyMeasurementsUI(bm) {
  const cm = (value) => Number.isFinite(value) ? `${value.toFixed(1)} cm` : "--";
  ui.bmHeight.textContent = cm(bm?.height_cm);
  ui.bmBust.textContent = cm(bm?.bust_cm);
  ui.bmWaist.textContent = cm(bm?.waist_cm);
  ui.bmHip.textContent = cm(bm?.hip_cm);
  ui.bmArm.textContent = cm(bm?.arm_cm);
}

function updateReadouts(metrics) {
  const simS = Number.isFinite(metrics.sim_time_s) && metrics.total_steps > 0
    ? ` (${metrics.sim_time_s.toFixed(2)}s)`
    : "";
  ui.mSteps.textContent = `${metrics.total_steps}${simS}`;
  ui.mGap.textContent = `${(metrics.max_seam_gap_m * 1000).toFixed(1)} mm`;
  ui.mMesh.textContent = `${metrics.vertices.toLocaleString()}v`;
}

function setReadyStatus(report = null) {
  if (sim.available && ui.errorBanner.hidden) {
    if (!state.scene) {
      ui.statusText.textContent = `v${state.version}`;
      return;
    }
    const last = report || window.__FASHIONCRAFT_STUDIO__?.lastStep;
    if (last && last.total_steps > 0) {
      const tag = last.settled ? "Settled" : `Draped ${last.sim_time_s.toFixed(2)}s`;
      ui.statusText.textContent = `${tag} · v${state.version}`;
    } else {
      ui.statusText.textContent = `Ready · v${state.version}`;
    }
  }
}

function stopDrape() {
  if (state.run) state.run.cancelled = true;
  ui.btnPlay.textContent = "Drape";
  ui.progressRail.hidden = true;
}

function runSteppingLoop(maxSteps = Infinity) {
  if (state.run || ui.btnPlay.disabled) return;
  const run = { cancelled: false };
  state.run = run;
  const continuous = maxSteps === Infinity;
  ui.btnPlay.textContent = "Pause";
  ui.progressRail.hidden = false;
  updateControls();

  run.finished = advanceDrape(maxSteps, () => !run.cancelled, (count) => {
    ui.statusText.textContent = "Draping cloth…";
    return sim.call("step", { count });
  }, (res, done) => {
    if (res.sceneId !== state.scene?.id) return;
    viewport.updateCloth(res.clothPositions, res.clothNormals);
    updateReadouts(res.report);
    const pct = continuous
      ? Math.max(8, Math.min(100, 100 - res.report.max_seam_gap_m * 180))
      : done * 100 / maxSteps;
    ui.progressFill.style.width = `${Math.round(pct)}%`;
    window.__FASHIONCRAFT_STUDIO__.lastStep = res.report;
  }).catch(showError).finally(() => {
    stopDrape();
    state.run = null;
    updateControls();
    if (!state.loading && !state.resetting) setReadyStatus();
  });
  return run.finished;
}

function renderSwatches() {
  ui.swatchRow.innerHTML = "";
  for (const s of SWATCHES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch" + (s.rgb === state.fsColorRgb ? " active" : "");
    btn.style.backgroundColor = `rgb(${s.rgb[0]}, ${s.rgb[1]}, ${s.rgb[2]})`;
    btn.title = s.name;
    btn.setAttribute("aria-label", s.name);
    btn.addEventListener("click", () => {
      state.fsColorRgb = s.rgb;
      renderSwatches();
      loadFreeSewingDesign(true);
    });
    ui.swatchRow.appendChild(btn);
  }
}

function renderFreeSewingOptionSliders(design) {
  ui.fsOptions.innerHTML = "";
  for (const opt of design.options) {
    const val = state.fsOptionValues[opt.key] ?? opt.default;
    const wrap = document.createElement("div");
    wrap.className = "slider-field";

    const head = document.createElement("div");
    head.className = "slider-head";
    const lbl = document.createElement("label");
    lbl.textContent = opt.label;
    const out = document.createElement("span");
    out.className = "num";
    out.textContent = opt.fmt(val);
    head.append(lbl, out);

    const input = document.createElement("input");
    input.type = "range";
    input.id = `fs-option-${design.id}-${opt.key}`;
    lbl.htmlFor = input.id;
    input.min = String(opt.min);
    input.max = String(opt.max);
    input.step = String(opt.step);
    input.value = String(val);
    input.addEventListener("input", () => {
      const next = Number(input.value);
      state.fsOptionValues[opt.key] = next;
      out.textContent = opt.fmt(next);
    });
    input.addEventListener("change", () => {
      loadFreeSewingDesign(true);
    });

    wrap.append(head, input);
    ui.fsOptions.appendChild(wrap);
  }
}

function commitScene(scene, view) {
  state.scene = { ...view, id: scene.sceneId, summary: scene.summary };
  viewport.setScene(scene);
  viewport.frameGarment();
  ui.patternTitle.textContent = view.title || scene.summary.name || "FashionCraft pattern";
  ui.patternMeta.textContent = view.meta;
  ui.svgPreview.innerHTML = view.svg || scene.patternSvg;
  if (view.importedFile) ui.specEditor.value = view.json;
  ui.diagOutput.textContent = JSON.stringify({ ...scene.summary, ...(view.importReport && {
    dxf_import: view.importReport,
  }) }, null, 2);
  updateReadouts(scene.summary);
  updateBodyMeasurementsUI(scene.summary.body_measurements || view.measurements);
  showNotice(view.notice || "");
  window.__FASHIONCRAFT_STUDIO__ = {
    ready: true,
    mode: view.mode,
    design: view.designId,
    sceneId: scene.sceneId,
    version: state.version,
    summary: scene.summary,
  };
}

async function loadScene(message, prepare, autoSteps) {
  if (!sim.available || state.loading || state.resetting) return;
  const bodyJson = currentBodyJson();
  state.loading = true;
  clearError();
  updateControls();
  stopDrape();
  if (state.run) await state.run.finished;

  try {
    ui.statusText.textContent = message;
    const { source, json, ...view } = await prepare(bodyJson);
    const scene = await sim.load({
      source, json, bodyJson, simOptionsJson: JSON.stringify({ dt: 1 / 60, iterations: 16 }),
    });
    commitScene(scene, view);
  } catch (error) {
    showError(error);
    return;
  } finally {
    state.loading = false;
    updateControls();
  }
  setReadyStatus();
  if (autoSteps && !state.scene.importReport) await runSteppingLoop(autoSteps);
}

async function loadFreeSewingDesign(autoDrape = true) {
  const design = FREESEWING_DESIGNS.find((d) => d.id === state.fsDesignId);
  const { fsFabricId: fabricId, fsColorRgb: colorRgb } = state;
  const options = { ...state.fsOptionValues };
  ui.fsDesc.textContent = design.description;
  if (ui.fsFlat) ui.fsFlat.innerHTML = FREESEWING_LINEART[design.id] || "";
  return loadScene("Measuring mannequin and drafting pattern…", async (bodyJson) => {
    const measurements = await sim.measureBody(bodyJson);
    const draft = draftFreeSewingToFashionCraft({ designId: design.id, bodyCm: measurements, options, fabricId, colorRgb });
    return {
      source: "template",
      json: JSON.stringify(draft.template),
      mode: "freesewing",
      title: design.label,
      meta: "FreeSewing.js (MIT) · Unfolded seamlines",
      svg: draft.freesewingSvg,
      designId: design.id,
      measurements,
      notice: partialDraftNotice(design),
    };
  }, autoDrape ? FREESEWING_DRAPE_STEPS : 0);
}

function specView(rawJson, importReport) {
  const parsed = JSON.parse(rawJson);
  return {
    source: parsed && Array.isArray(parsed.panels) && Array.isArray(parsed.fabrics) ? "template" : "spec",
    json: rawJson,
    mode: "spec",
    meta: importReport ? "DXF · Unsewn pattern geometry" : "FashionCraft · Rest geometry",
    notice: importReport?.notice,
    importReport,
  };
}

function loadFashionCraftSpec(rawJson, importReport = null) {
  return loadScene("Arranging FashionCraft pattern…", () => specView(rawJson, importReport), 60);
}

async function withScene(type, data, apply) {
  const id = state.scene?.id;
  if (id === undefined || state.loading) return;
  try {
    const result = await sim.call(type, data);
    if (state.scene?.id === result.sceneId && !state.loading) apply(result);
  } catch (error) {
    if (state.scene?.id === id && !state.loading) showError(error);
  }
}

// --- UI Event Wiring ---

document.querySelectorAll(".seg-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".seg-item").forEach((b) => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", String(b === btn));
    });
    ui.atelier.dataset.layout = btn.dataset.layout;
    requestAnimationFrame(() => viewport.render());
  });
});

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", String(b === btn));
    });
    const tab = btn.dataset.tab;
    el("pane-freesewing").hidden = tab !== "freesewing";
    el("pane-spec").hidden = tab !== "spec";
    el("pane-body").hidden = tab !== "body";
  });
});

ui.fsDesign.addEventListener("change", () => {
  const design = FREESEWING_DESIGNS.find((d) => d.id === ui.fsDesign.value);
  if (!design) return;
  state.fsDesignId = design.id;
  state.fsFabricId = design.defaultFabric;
  state.fsOptionValues = {};
  ui.fsFabric.value = design.defaultFabric;
  const match = SWATCHES.find((s) => s.rgb.join() === design.defaultColor.join());
  if (match) state.fsColorRgb = match.rgb;
  renderSwatches();
  renderFreeSewingOptionSliders(design);
  loadFreeSewingDesign(true);
});

ui.fsFabric.addEventListener("change", () => {
  state.fsFabricId = ui.fsFabric.value;
  loadFreeSewingDesign(true);
});

ui.fcPreset.addEventListener("change", () => {
  const preset = state.fcPresets.find((p) => p.id === ui.fcPreset.value);
  if (!preset) return;
  ui.fcDesc.textContent = preset.description;
  ui.specEditor.value = JSON.stringify(preset.spec, null, 2);
  loadFashionCraftSpec(ui.specEditor.value);
});

ui.btnApplySpec.addEventListener("click", () => {
  const rawJson = ui.specEditor.value.trim();
  const report = rawJson === state.scene?.json ? state.scene.importReport : null;
  loadFashionCraftSpec(rawJson, report);
});

ui.rngGender.addEventListener("input", () => {
  ui.valGender.textContent = Number(ui.rngGender.value).toFixed(2);
});
ui.rngHeight.addEventListener("input", () => {
  ui.valHeight.textContent = `${ui.rngHeight.value} cm`;
});
ui.rngWeight.addEventListener("input", () => {
  ui.valWeight.textContent = Number(ui.rngWeight.value).toFixed(2);
});

ui.btnApplyBody.addEventListener("click", () => {
  if (state.scene.mode === "freesewing") loadFreeSewingDesign();
  else loadFashionCraftSpec(state.scene.json, state.scene.importReport);
});

ui.btnPlay.addEventListener("click", () => {
  if (state.run) stopDrape();
  else runSteppingLoop();
});

ui.btnStep.addEventListener("click", () => runSteppingLoop(5));

ui.btnReset.addEventListener("click", async () => {
  if (state.loading || state.resetting || !state.scene) return;
  state.resetting = true;
  clearError();
  updateControls();
  stopDrape();
  if (state.run) await state.run.finished;
  try {
    await withScene("reset", undefined, (res) => {
      viewport.updateCloth(res.clothPositions, res.clothNormals);
      updateReadouts(res.summary);
      state.scene.summary = res.summary;
      const studio = window.__FASHIONCRAFT_STUDIO__;
      studio.summary = res.summary;
      delete studio.lastStep;
    });
  } finally {
    state.resetting = false;
    updateControls();
    setReadyStatus();
  }
});

ui.chkAvatarVis.addEventListener("change", () => {
  viewport.showAvatar = ui.chkAvatarVis.checked;
  viewport.render();
});

ui.chkWireframe.addEventListener("change", () => {
  viewport.wireframe = ui.chkWireframe.checked;
  viewport.render();
});

ui.btnFrame.addEventListener("click", () => viewport.frameGarment());

ui.btnCheck.addEventListener("click", () => withScene("check", undefined, ({ report }) => {
  ui.diagOutput.textContent = JSON.stringify(report, null, 2);
}));

ui.btnComfort.addEventListener("click", () => withScene("comfort", undefined, ({ report }) => {
  ui.diagOutput.textContent = JSON.stringify(report, null, 2);
}));

ui.exportSelect.addEventListener("change", () => {
  const kind = ui.exportSelect.value;
  ui.exportSelect.value = "";
  if (!kind || !state.scene || state.loading) return;
  clearError();
  if (kind === "fs-svg") {
    if (!state.scene.svg) {
      showError("Choose a FreeSewing pattern to export its technical SVG.");
      return;
    }
    downloadBlob(state.scene.svg, `freesewing-${state.scene.designId}.svg`, "image/svg+xml");
    return;
  }
  withScene("export", { kind, includeAvatar: ui.chkAvatarVis.checked }, (res) => {
    if (kind === "glb") {
      downloadBlob(res.bytes, "fashioncraft-drape.glb", "model/gltf-binary");
      if (res.omittedAssets.length) {
        showNotice([state.scene.notice, `GLB exported with fabric colors. Missing texture assets: ${res.omittedAssets.join(", ")}.`]
          .filter(Boolean).join("\n"));
      }
    }
    if (kind === "obj") downloadBlob(res.text, "fashioncraft-drape.obj", "text/plain");
    if (kind === "svg") downloadBlob(res.text, "fashioncraft-pattern.svg", "image/svg+xml");
    if (kind === "dxf") downloadBlob(res.text, "fashioncraft-pattern.dxf", "application/dxf");
    if (kind === "json") downloadBlob(res.text, "fashioncraft-template.json", "application/json");
  });
});

ui.btnImport.addEventListener("click", () => ui.fileImport.click());
ui.fileImport.addEventListener("change", async () => {
  const file = ui.fileImport.files?.[0];
  ui.fileImport.value = "";
  if (!file) return;
  const dxf = file.name.toLowerCase().endsWith(".dxf");
  await loadScene("Importing pattern file…", async () => {
    const text = await file.text();
    if (!dxf) return { ...specView(text, null), importedFile: true };
    const { template, ...report } = await sim.call("importDxf", { dxfText: text });
    const view = specView(JSON.stringify(template, null, 2), report);
    if (report.issues.length) {
      view.notice += `\nDXF import findings (${report.issues.length})\n` +
        report.issues.map((issue) => `${issue.piece || "Drawing"} · ${issue.layer} · ${issue.entity} (${issue.count}) · ${issue.reason}`).join("\n");
    }
    return { ...view, importedFile: true };
  }, dxf ? 0 : 10);
});

async function bootstrap() {
  try {
    const initRes = await sim.call("init");
    state.version = initRes.version;
    state.fcPresets = initRes.presets;

    // Populate FreeSewing selector
    ui.fsDesign.innerHTML = "";
    for (const d of FREESEWING_DESIGNS) {
      const opt = document.createElement("option");
      opt.value = d.id;
      opt.textContent = d.label;
      ui.fsDesign.appendChild(opt);
    }
    ui.fsDesign.value = state.fsDesignId;

    // Populate FashionCraft spec selector
    ui.fcPreset.innerHTML = "";
    for (const p of state.fcPresets) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.label;
      ui.fcPreset.appendChild(opt);
    }
    if (state.fcPresets.length) {
      ui.fcPreset.value = state.fcPresets[0].id;
      ui.fcDesc.textContent = state.fcPresets[0].description;
      ui.specEditor.value = JSON.stringify(state.fcPresets[0].spec, null, 2);
    }

    const firstDesign = FREESEWING_DESIGNS[0];
    state.fsFabricId = firstDesign.defaultFabric;
    ui.fsFabric.value = firstDesign.defaultFabric;
    renderSwatches();
    renderFreeSewingOptionSliders(firstDesign);
    state.initialized = true;
    updateControls();

    // Start immediately with FreeSewing Teagan drafted & draped live in the background worker.
    await loadFreeSewingDesign(true);
  } catch (err) {
    showError(
      `Failed to initialize WebAssembly studio.\n` +
      `Build the bundle first with: ./scripts/build-wasm.sh\n\n` +
      `Details: ${err}`
    );
  }
}

bootstrap();
