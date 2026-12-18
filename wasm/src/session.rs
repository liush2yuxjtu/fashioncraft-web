//! Pure-Rust session and interchange API shared by the `wasm-bindgen` exports and native tests.

use fashioncraft::{
    agent_check, agent_ops,
    avatar::{MeshCollider, SurfaceMesh},
    avatar_maker::{MacroBody, MacroTargets, MadeBody},
    garment::{
        CompiledGarment, GarmentTemplate, appearance,
        dxf_aama::{self, Dialect, ReadOptions, Units, WriteOptions, template as dxf_template},
        export, grading,
        meshing::MeshingSettings,
        presets, sdf_arrange,
    },
    garment_spec::{self, Body, GarmentSpec},
    gltf_export::{self, GltfScene},
    model::State,
    vbd::{EDITOR_FRICTION, VbdMetrics, VbdSettings, VbdSolver},
};
use glam::DVec3;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{borrow::Cow, collections::BTreeSet, sync::Arc};

/// Optional parametric avatar configuration accepted by WASM entry points.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct BodyOptions {
    /// `"mannequin"` (default) builds a MakeHuman body; `"none"` drapes without an avatar.
    pub mode: Option<String>,
    /// 0.0 (female) .. 1.0 (male). Defaults to 0.0 so standard dress/top presets fit out of the box.
    pub gender: Option<f64>,
    /// Age in years (1 .. 90). Defaults to 25.
    pub age_years: Option<f64>,
    /// Target height in centimetres (overrides `height` when given).
    pub height_cm: Option<f64>,
    /// Normalized height slider (0 .. 1).
    pub height: Option<f64>,
    /// Normalized weight slider (0 .. 1).
    pub weight: Option<f64>,
    /// Normalized muscle slider (0 .. 1).
    pub muscle: Option<f64>,
    /// Normalized proportions slider (0 .. 1).
    pub proportions: Option<f64>,
    /// Bust size slider (0 .. 1).
    pub cupsize: Option<f64>,
}

/// Optional VBD+OGC simulation configuration accepted by [`Session`].
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct SimOptions {
    /// Timestep in seconds (default `1/120`).
    pub dt: Option<f64>,
    /// VBD iterations per step (default `16`).
    pub iterations: Option<usize>,
    /// Coulomb friction coefficient (default `0.3`).
    pub friction: Option<f64>,
}

/// Largest number of synchronous solver steps accepted by one call.
pub const MAX_STEP_BATCH: u32 = 240;

/// Summary returned after asking a [`Session`] to advance.
#[derive(Clone, Debug, Serialize)]
pub struct StepReport {
    pub steps_executed: u32,
    pub total_steps: u64,
    pub sim_time_s: f64,
    pub step_ms: f64,
    pub residual_rms_n: Option<f64>,
    pub max_seam_gap_m: f64,
    pub contacts: usize,
    pub contact_terms: usize,
    pub vertices: usize,
    pub triangles: usize,
    pub settled: bool,
    pub max_speed_cm_s: f64,
}

/// Curated ready-to-drape garment presets exposed to web and JS callers.
#[derive(Clone, Debug, Serialize)]
pub struct PresetEntry {
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub spec: Value,
}

pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}

pub fn spec_schema_json() -> String {
    serde_json::to_string_pretty(&garment_spec::schema_properties()).unwrap_or_else(|_| "{}".into())
}

pub fn list_presets_json() -> String {
    let items = vec![
        PresetEntry {
            id: "top-tee",
            label: "T-shirt (Jersey)",
            description: "Short-sleeve shift jersey tee",
            spec: json!({
                "kind": "top",
                "silhouette": "shift",
                "straps": "short_sleeves",
                "fabric": "jersey",
                "color_rgb": [226, 232, 240]
            }),
        },
        PresetEntry {
            id: "slip-v-midi",
            label: "Slip Midi Dress (Satin)",
            description: "V-neck spaghetti-strap satin midi dress",
            spec: json!({
                "length": "midi",
                "neckline": "v",
                "straps": "spaghetti",
                "bodice": "plain",
                "fabric": "satin",
                "color_rgb": [222, 196, 170]
            }),
        },
        PresetEntry {
            id: "red-gown",
            label: "Cowl Ruched Gown (Satin)",
            description: "Floor-length satin cowl gown with ruched bodice and front slit",
            spec: json!({
                "length": "floor",
                "neckline": "cowl",
                "straps": "spaghetti",
                "bodice": "ruched",
                "ruching": 1.5,
                "slit": {"position": "front_left", "height_cm": 70},
                "closure": "back_zip",
                "fabric": "satin",
                "color_rgb": [168, 18, 30]
            }),
        },
        PresetEntry {
            id: "skirt-a-line-midi",
            label: "A-Line Midi Skirt (Denim)",
            description: "Midi A-line denim skirt",
            spec: json!({
                "kind": "skirt",
                "length": "midi",
                "fabric": "denim",
                "color_rgb": [56, 86, 128]
            }),
        },
        PresetEntry {
            id: "polo-shirt",
            label: "Polo Shirt (Jersey)",
            description: "Short-sleeve knit polo with collar and placket",
            spec: json!({
                "kind": "polo",
                "straps": "short_sleeves",
                "fabric": "jersey",
                "color_rgb": [36, 74, 118]
            }),
        },
        PresetEntry {
            id: "trousers-cargo",
            label: "Cargo Trousers (Cotton)",
            description: "Woven cotton cargo trousers",
            spec: json!({
                "kind": "cargo",
                "fabric": "cotton",
                "color_rgb": [92, 96, 64]
            }),
        },
        PresetEntry {
            id: "bomber-cropped",
            label: "Cropped Bomber (Leather)",
            description: "Cropped leather bomber jacket",
            spec: json!({
                "kind": "bomber",
                "fabric": "leather",
                "color_rgb": [36, 38, 44]
            }),
        },
    ];
    serde_json::to_string_pretty(&items).unwrap_or_else(|_| "[]".into())
}

fn parse_body_options(body_json: Option<&str>) -> Result<BodyOptions, String> {
    match body_json {
        None => Ok(BodyOptions::default()),
        Some(raw) if raw.trim().is_empty() => Ok(BodyOptions::default()),
        Some(raw) => {
            serde_json::from_str(raw).map_err(|e| format!("Invalid body options JSON: {e}"))
        }
    }
}

fn parse_sim_options(sim_json: Option<&str>) -> Result<SimOptions, String> {
    match sim_json {
        None => Ok(SimOptions::default()),
        Some(raw) if raw.trim().is_empty() => Ok(SimOptions::default()),
        Some(raw) => {
            serde_json::from_str(raw).map_err(|e| format!("Invalid simulation options JSON: {e}"))
        }
    }
}

fn build_avatar(options: &BodyOptions) -> Result<Option<(MadeBody, Body)>, String> {
    if let Some(mode) = options.mode.as_deref() {
        if mode.eq_ignore_ascii_case("none") {
            return Ok(None);
        }
        if !mode.eq_ignore_ascii_case("mannequin") {
            return Err(format!("Unknown body mode {mode:?}; use mannequin or none"));
        }
    }
    let targets = MacroTargets::bundled()?;
    let gender = options.gender.unwrap_or(0.0).clamp(0.0, 1.0);
    let age_years = options.age_years.unwrap_or(25.0).clamp(1.0, 90.0);
    let mut settings = MacroBody::typical(gender, age_years);
    if let Some(h) = options.height {
        settings.height = h.clamp(0.0, 1.0);
    }
    if let Some(w) = options.weight {
        settings.weight = w.clamp(0.0, 1.0);
    }
    if let Some(m) = options.muscle {
        settings.muscle = m.clamp(0.0, 1.0);
    }
    if let Some(p) = options.proportions {
        settings.proportions = p.clamp(0.0, 1.0);
    }
    if let Some(c) = options.cupsize {
        settings.cupsize = c.clamp(0.0, 1.0);
    }
    if let Some(cm) = options.height_cm {
        settings.height = match targets.height_for(&settings, cm) {
            Ok(height) => height,
            Err(_) if (152.0..=192.0).contains(&cm) => {
                // At the ends of the studio's height range the selected morph can run out of
                // travel. Use its nearest shape and resize the whole surface and skeleton.
                let shortest = MacroBody {
                    height: 0.0,
                    ..settings
                };
                if cm < targets.height_cm(&shortest)? {
                    0.0
                } else {
                    1.0
                }
            }
            Err(error) => return Err(error),
        };
    }
    let mut made = targets.make(&settings)?;
    if let Some(cm) = options.height_cm {
        let height = made
            .surface
            .vertices
            .iter()
            .map(|v| v.y)
            .fold(0.0_f64, f64::max);
        let scale = cm * 0.01 / height;
        for v in made
            .surface
            .vertices
            .iter_mut()
            .chain(made.joints.values_mut())
        {
            *v *= scale;
        }
    }
    let body = Body::measure(&made.surface, &made.joints)?;
    Ok(Some((made, body)))
}

fn body_measurements(body: &Body) -> Value {
    let arm = |side: usize| {
        let [shoulder, elbow] = body.arms[side];
        let wrist = body.wrists[side];
        json!({
            "shoulder": shoulder,
            "elbow": elbow,
            "wrist": wrist,
            "axis": (wrist - shoulder).normalize(),
        })
    };
    json!({
        "height_cm": body.height * 100.0,
        "bust_cm": body.bust * 100.0,
        "waist_cm": body.waist * 100.0,
        "hip_cm": body.hip * 100.0,
        "arm_cm": body.arm * 100.0,
        "upper_arm_cm": body.upper_arm_girth * 100.0,
        "wrist_cm": body.wrist_girth * 100.0,
        "neck_cm": body.neck_girth * 100.0,
        "landmarks_m": {
            "floor_y": body.floor_y,
            "shoulder_y": body.shoulder_y,
            "shoulder_x": body.shoulders / 2.0,
            "underarm_y": body.underarm_y,
            "bust_y": body.bust_y,
            "waist_y": body.waist_y,
            "hip_y": body.hip_y,
            "torso_front_z": body.torso_z[0],
            "torso_back_z": body.torso_z[1],
            "positive_x_arm": arm(0),
            "negative_x_arm": arm(1),
        }
    })
}

pub fn measure_body(body_json: Option<&str>) -> Result<String, String> {
    let mut options = parse_body_options(body_json)?;
    // The placement checkbox controls collision, not the studio's reference measurements.
    if options
        .mode
        .as_deref()
        .is_some_and(|mode| mode.eq_ignore_ascii_case("none"))
    {
        options.mode = None;
    }
    let (_, body) = build_avatar(&options)?.ok_or("Body measurements require a mannequin")?;
    serde_json::to_string(&body_measurements(&body)).map_err(|e| e.to_string())
}

fn parse_template(template_json: &str) -> Result<GarmentTemplate, String> {
    serde_json::from_str(template_json).map_err(|e| format!("Invalid template JSON: {e}"))
}

pub fn validate_template_json(template_json: &str) -> Result<String, String> {
    let template = parse_template(template_json)?;
    let compiled = template.compile()?;
    let summary = json!({
        "ok": true,
        "name": template.name,
        "version": template.version,
        "panels": template.panels.len(),
        "seams": template.seams.len(),
        "fabrics": template.fabrics.len(),
        "vertices": compiled.mesh.masses.len(),
        "triangles": compiled.mesh.triangles.len(),
        "warnings": compiled.warnings,
    });
    serde_json::to_string_pretty(&summary).map_err(|e| e.to_string())
}

pub fn compile_spec_to_template_json(
    spec_json: &str,
    body_json: Option<&str>,
) -> Result<String, String> {
    let spec: GarmentSpec =
        serde_json::from_str(spec_json).map_err(|e| format!("Invalid garment spec JSON: {e}"))?;
    let body_opts = parse_body_options(body_json)?;
    let (made, body) = match build_avatar(&body_opts)? {
        Some(pair) => pair,
        None => {
            // Pattern drafting still requires target body dimensions; fall back to the default mannequin.
            let targets = MacroTargets::bundled()?;
            let made = targets.make(&MacroBody::typical(0.0, 25.0))?;
            let body = Body::measure(&made.surface, &made.joints)?;
            (made, body)
        }
    };
    let compiled = garment_spec::compile(&spec, &body, Some(&made.surface.vertices))?;
    serde_json::to_string_pretty(&compiled.template).map_err(|e| e.to_string())
}

// Return an export/simulation view without grading. The original stays editable.
fn resolved_size(template: &GarmentTemplate) -> Result<Option<GarmentTemplate>, String> {
    let Some(grading) = &template.grading else {
        return Ok(None);
    };
    grading.validate()?;
    Ok(Some(match grading::apply::view(template)? {
        Some(active) => active,
        None => {
            let mut base = template.clone();
            base.grading = None;
            base
        }
    }))
}

fn read_pattern_template(template_json: &str) -> Result<GarmentTemplate, String> {
    let authored = parse_template(template_json)?;
    let pattern = resolved_size(&authored)?.unwrap_or(authored);
    pattern.compile()?;
    Ok(pattern)
}

pub fn template_to_svg(template_json: &str) -> Result<String, String> {
    let template = read_pattern_template(template_json)?;
    Ok(export::pattern_svg(&template))
}

pub fn template_to_print_svg(template_json: &str) -> Result<String, String> {
    let template = read_pattern_template(template_json)?;
    export::print_pattern_svg(&template)
}

pub fn template_to_dxf(template_json: &str) -> Result<String, String> {
    let template = read_pattern_template(template_json)?;
    export_template_dxf(&template)
}

pub fn import_dxf_to_template_json(dxf_text: &str) -> Result<String, String> {
    let (template, _) = import_dxf(dxf_text)?;
    serde_json::to_string_pretty(&template).map_err(|e| e.to_string())
}

pub fn import_dxf_with_report_json(dxf_text: &str) -> Result<String, String> {
    let (template, issues) = import_dxf(dxf_text)?;
    serde_json::to_string_pretty(&json!({
        "template": template,
        "issues": issues,
        "notice": "DXF imports 2D pattern geometry with no sewing relationships. Add seams in an editor before draping."
    }))
    .map_err(|e| e.to_string())
}

fn import_dxf(dxf_text: &str) -> Result<(GarmentTemplate, Vec<dxf_aama::Issue>), String> {
    let pattern_file = dxf_aama::read(dxf_text, ReadOptions::default())?;
    if pattern_file.pieces.is_empty() {
        return Err("No pattern pieces found in DXF".into());
    }
    let base = presets::empty();
    let fabric_id = base
        .fabrics
        .first()
        .map(|f| f.id.clone())
        .ok_or_else(|| "Default template has no fabric".to_owned())?;
    let selected: Vec<usize> = (0..pattern_file.pieces.len()).collect();
    let edit = dxf_template::prepare(
        &base,
        &pattern_file,
        &selected,
        &fabric_id,
        MeshingSettings::default(),
        DVec3::new(0.0, 1.2, 0.2),
    )?;
    Ok((edit.template, pattern_file.issues))
}

fn export_template_dxf(template: &GarmentTemplate) -> Result<String, String> {
    let pieces = dxf_template::pieces(template, &dxf_template::PieceOptions::default())?;
    let options = WriteOptions {
        dialect: Dialect::Aama,
        units: Units::Millimetres,
        style: dxf_template::file_stem(&template.name),
        sample_size: "M".into(),
        author: dxf_template::author(),
        created: Some(dxf_template::now_utc()),
        grade_rule_table: String::new(),
    };
    let bytes = dxf_aama::write(&pieces, &options)?;
    String::from_utf8(bytes).map_err(|e| format!("DXF output was not valid UTF-8: {e}"))
}

fn compute_vertex_normals(positions: &[DVec3], triangles: &[[usize; 3]]) -> Vec<f32> {
    let mut accum = vec![DVec3::ZERO; positions.len()];
    for &[a, b, c] in triangles {
        let n = (positions[b] - positions[a]).cross(positions[c] - positions[a]);
        accum[a] += n;
        accum[b] += n;
        accum[c] += n;
    }
    let mut out = Vec::with_capacity(positions.len() * 3);
    for n in accum {
        let u = n.normalize_or_zero();
        let u = if u.length_squared() > 0.0 {
            u
        } else {
            DVec3::Y
        };
        out.push(u.x as f32);
        out.push(u.y as f32);
        out.push(u.z as f32);
    }
    out
}

/// Interactive in-memory garment compilation and CPU VBD+OGC draping session.
pub struct Session {
    template: GarmentTemplate,
    active_size: Option<GarmentTemplate>,
    garment: Arc<CompiledGarment>,
    initial_state: State,
    state: State,
    separated_at_load: bool,
    solver: VbdSolver,
    settings: VbdSettings,
    avatar: Option<Arc<SurfaceMesh>>,
    collider: Option<Arc<MeshCollider>>,
    body: Option<Body>,
    spec_summary: Option<String>,
    spec_notes: Vec<String>,
    front_triangles: Vec<[usize; 3]>,
    cloth_colors: Vec<f32>,
    cloth_uvs: Vec<f32>,
    avatar_normals: Vec<f32>,
    total_steps: u64,
    last_metrics: Option<VbdMetrics>,
    seam_base_stiffnesses: Vec<f64>,
    seam_ramp_mask: Vec<bool>,
    seam_ramp_stage: usize,
}

impl Session {
    pub fn from_spec(
        spec_json: &str,
        body_json: Option<&str>,
        sim_json: Option<&str>,
    ) -> Result<Self, String> {
        let spec: GarmentSpec = serde_json::from_str(spec_json)
            .map_err(|e| format!("Invalid garment spec JSON: {e}"))?;
        let body_opts = parse_body_options(body_json)?;
        let avatar_pair = build_avatar(&body_opts)?;
        let (draft_surface_vertices, draft_body) = match &avatar_pair {
            Some((made, body)) => (Some(made.surface.vertices.clone()), body.clone()),
            None => {
                let targets = MacroTargets::bundled()?;
                let made = targets.make(&MacroBody::typical(0.0, 25.0))?;
                let body = Body::measure(&made.surface, &made.joints)?;
                (Some(made.surface.vertices), body)
            }
        };
        let built = garment_spec::compile(&spec, &draft_body, draft_surface_vertices.as_deref())?;
        Self::build(
            built.template,
            avatar_pair,
            sim_json,
            Some(built.summary),
            built.notes,
        )
    }

    pub fn from_template(
        template_json: &str,
        body_json: Option<&str>,
        sim_json: Option<&str>,
    ) -> Result<Self, String> {
        let template = parse_template(template_json)?;
        let body_opts = parse_body_options(body_json)?;
        let avatar_pair = build_avatar(&body_opts)?;
        Self::build(template, avatar_pair, sim_json, None, Vec::new())
    }

    fn build(
        template: GarmentTemplate,
        avatar_pair: Option<(MadeBody, Body)>,
        sim_json: Option<&str>,
        spec_summary: Option<String>,
        spec_notes: Vec<String>,
    ) -> Result<Self, String> {
        let sim_opts = parse_sim_options(sim_json)?;
        let settings = VbdSettings {
            dt: sim_opts.dt.unwrap_or(1.0 / 120.0),
            iterations: sim_opts.iterations.unwrap_or(16),
            friction: sim_opts.friction.unwrap_or(EDITOR_FRICTION),
            ..Default::default()
        };
        settings.validate()?;

        let active_size = resolved_size(&template)?;
        let pattern = active_size.as_ref().unwrap_or(&template);
        let garment = Arc::new(pattern.compile()?);
        let mut state = garment.initial_state.clone();
        let (avatar, body, collider) = match avatar_pair {
            Some((made, body)) => {
                let surface = Arc::new(made.surface);
                let collider = Arc::new(MeshCollider::new(
                    surface.clone(),
                    settings.contact.stiffness,
                )?);
                (Some(surface), Some(body), Some(collider))
            }
            None => (None, None, None),
        };
        let mut separated_at_load = false;
        let mut solver = match VbdSolver::new(garment.clone(), avatar.as_deref(), &state) {
            Err(error) if collider.is_some() && error.starts_with("OGC initial") => {
                sdf_arrange::separate_for_ogc(
                    pattern,
                    &garment,
                    &mut state,
                    collider.as_deref(),
                    &[],
                    sdf_arrange::ArrangeOptions::from_contact_radius(settings.contact.radius),
                )
                .map_err(|separation| format!("{error}; arrangement failed: {separation}"))?;
                separated_at_load = true;
                VbdSolver::new(garment.clone(), avatar.as_deref(), &state)?
            }
            result => result?,
        };

        // Mirror core headless/atelier gentle seam stiffness ramp (0.25 -> 0.60 -> 1.00)
        // when seams start wider than 5 cm so panels close smoothly instead of snapping the hem up.
        let seam_base_stiffnesses: Vec<f64> = garment.seams.iter().map(|s| s.stiffness).collect();
        let seam_ramp_mask = sdf_arrange::open_seam_mask(&garment, &state.x);
        let final_stage = sdf_arrange::SEAM_RAMP_STAGES.len() - 1;
        let seam_ramp_stage = if seam_ramp_mask.iter().any(|&b| b) {
            let (stage, scale) = sdf_arrange::seam_ramp_stage(0.0, 1.0);
            if stage < final_stage {
                let ramped = Arc::new(sdf_arrange::scale_masked_garment_seams(
                    &garment,
                    &seam_base_stiffnesses,
                    &seam_ramp_mask,
                    scale,
                ));
                solver.set_garment(ramped)?;
            }
            stage
        } else {
            final_stage
        };

        let front_triangles = gltf_export::front_triangles(pattern, &garment);
        let appearances = appearance::bind(pattern, &garment);
        let mut cloth_colors = Vec::with_capacity(garment.mesh.masses.len() * 3);
        for &slot in &garment.vertex_material {
            let rgb = appearances
                .get(slot)
                .and_then(|a| a.as_ref())
                .map_or([224u8, 228, 235], |a| a.color_srgb);
            cloth_colors.push(f32::from(rgb[0]) / 255.0);
            cloth_colors.push(f32::from(rgb[1]) / 255.0);
            cloth_colors.push(f32::from(rgb[2]) / 255.0);
        }
        let uvs = gltf_export::texture_coordinates(pattern, &garment);
        let mut cloth_uvs = Vec::with_capacity(uvs.len() * 2);
        for uv in uvs {
            cloth_uvs.push(uv.x as f32);
            cloth_uvs.push(uv.y as f32);
        }
        let avatar_normals = avatar
            .as_ref()
            .map(|a| compute_vertex_normals(&a.vertices, &a.triangles))
            .unwrap_or_default();

        Ok(Self {
            template,
            active_size,
            garment,
            initial_state: state.clone(),
            state,
            separated_at_load,
            solver,
            settings,
            avatar,
            collider,
            body,
            spec_summary,
            spec_notes,
            front_triangles,
            cloth_colors,
            cloth_uvs,
            avatar_normals,
            total_steps: 0,
            last_metrics: None,
            seam_base_stiffnesses,
            seam_ramp_mask,
            seam_ramp_stage,
        })
    }

    pub fn step(&mut self, count: f64) -> Result<String, String> {
        if !(0.0..=f64::from(MAX_STEP_BATCH)).contains(&count) || count.fract() != 0.0 {
            return Err(format!(
                "Step count must be an integer from 0 to {MAX_STEP_BATCH}"
            ));
        }
        let count = count as u32;
        let final_stage = sdf_arrange::SEAM_RAMP_STAGES.len() - 1;
        let mut step_ms = 0.0;
        for _ in 0..count {
            let metrics = self.solver.step(&mut self.state, &self.settings, None)?;
            step_ms += metrics.step_ms;
            self.total_steps += 1;
            self.last_metrics = Some(metrics);
            if self.seam_ramp_stage < final_stage {
                let (next, scale) = sdf_arrange::seam_ramp_stage(self.state.time + 1e-9, 1.0);
                if next > self.seam_ramp_stage {
                    self.seam_ramp_stage = next;
                    let updated = if next >= final_stage {
                        self.garment.clone()
                    } else {
                        Arc::new(sdf_arrange::scale_masked_garment_seams(
                            &self.garment,
                            &self.seam_base_stiffnesses,
                            &self.seam_ramp_mask,
                            scale,
                        ))
                    };
                    self.solver.set_garment(updated)?;
                }
            }
        }
        let metrics = self.last_metrics.as_ref();
        let max_seam_gap_m = self
            .garment
            .seams
            .iter()
            .map(|s| s.max_gap(&self.state.x))
            .fold(0.0_f64, f64::max);
        let max_speed_m_s = self
            .state
            .v
            .iter()
            .map(|v| v.length())
            .fold(0.0_f64, f64::max);
        let rms_speed_m_s = if self.state.v.is_empty() {
            0.0
        } else {
            (self.state.v.iter().map(|v| v.length_squared()).sum::<f64>()
                / self.state.v.len() as f64)
                .sqrt()
        };
        let settled = self.total_steps > 0
            && self.seam_ramp_stage >= final_stage
            && max_speed_m_s < agent_check::SETTLED_MAX_SPEED
            && rms_speed_m_s < agent_check::SETTLED_RMS_SPEED;
        let report = StepReport {
            steps_executed: count,
            total_steps: self.total_steps,
            sim_time_s: self.state.time,
            step_ms,
            residual_rms_n: metrics.and_then(|m| m.residual_rms_n),
            max_seam_gap_m,
            contacts: metrics.map_or(0, |m| m.contacts),
            contact_terms: metrics.map_or(0, |m| m.contact_terms),
            vertices: self.state.x.len(),
            triangles: self.front_triangles.len(),
            settled,
            max_speed_cm_s: (max_speed_m_s * 1000.0).round() / 10.0,
        };
        serde_json::to_string(&report).map_err(|e| e.to_string())
    }

    pub fn reset(&mut self) -> Result<(), String> {
        let state = self.initial_state.clone();
        let final_stage = sdf_arrange::SEAM_RAMP_STAGES.len() - 1;
        let (seam_ramp_stage, initial_garment) = if self.seam_ramp_mask.iter().any(|&b| b) {
            let (stage, scale) = sdf_arrange::seam_ramp_stage(0.0, 1.0);
            if stage < final_stage {
                (
                    stage,
                    Arc::new(sdf_arrange::scale_masked_garment_seams(
                        &self.garment,
                        &self.seam_base_stiffnesses,
                        &self.seam_ramp_mask,
                        scale,
                    )),
                )
            } else {
                (final_stage, self.garment.clone())
            }
        } else {
            (final_stage, self.garment.clone())
        };
        let solver = VbdSolver::new(initial_garment, self.avatar.as_deref(), &state)?;
        self.state = state;
        self.solver = solver;
        self.total_steps = 0;
        self.last_metrics = None;
        self.seam_ramp_stage = seam_ramp_stage;
        Ok(())
    }

    pub fn cloth_positions_f32(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.state.x.len() * 3);
        for p in &self.state.x {
            out.push(p.x as f32);
            out.push(p.y as f32);
            out.push(p.z as f32);
        }
        out
    }

    pub fn cloth_normals_f32(&self) -> Vec<f32> {
        compute_vertex_normals(&self.state.x, &self.front_triangles)
    }

    pub fn cloth_colors_f32(&self) -> Vec<f32> {
        self.cloth_colors.clone()
    }

    pub fn cloth_uvs_f32(&self) -> Vec<f32> {
        self.cloth_uvs.clone()
    }

    pub fn cloth_indices_u32(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.front_triangles.len() * 3);
        for &[a, b, c] in &self.front_triangles {
            out.push(a as u32);
            out.push(b as u32);
            out.push(c as u32);
        }
        out
    }

    pub fn avatar_positions_f32(&self) -> Vec<f32> {
        let Some(avatar) = &self.avatar else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(avatar.vertices.len() * 3);
        for p in &avatar.vertices {
            out.push(p.x as f32);
            out.push(p.y as f32);
            out.push(p.z as f32);
        }
        out
    }

    pub fn avatar_normals_f32(&self) -> Vec<f32> {
        self.avatar_normals.clone()
    }

    pub fn avatar_indices_u32(&self) -> Vec<u32> {
        let Some(avatar) = &self.avatar else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(avatar.triangles.len() * 3);
        for &[a, b, c] in &avatar.triangles {
            out.push(a as u32);
            out.push(b as u32);
            out.push(c as u32);
        }
        out
    }

    pub fn template_json(&self) -> Result<String, String> {
        serde_json::to_string_pretty(&self.template).map_err(|e| e.to_string())
    }

    fn pattern(&self) -> &GarmentTemplate {
        self.active_size.as_ref().unwrap_or(&self.template)
    }

    pub fn pattern_svg(&self) -> String {
        export::pattern_svg(self.pattern())
    }

    pub fn print_pattern_svg(&self) -> Result<String, String> {
        export::print_pattern_svg(self.pattern())
    }

    pub fn export_dxf(&self) -> Result<String, String> {
        export_template_dxf(self.pattern())
    }

    pub fn export_obj(&self) -> String {
        export::obj(&self.garment, &self.state)
    }

    fn omitted_glb_assets(&self) -> BTreeSet<&str> {
        self.pattern()
            .fabric_appearance
            .values()
            .filter_map(|appearance| appearance.texture.as_ref())
            .flat_map(|texture| {
                [
                    Some(texture.asset_id.as_str()),
                    texture.normal_asset_id.as_deref(),
                    texture.roughness_asset_id.as_deref(),
                    texture.metalness_asset_id.as_deref(),
                    texture.opacity_asset_id.as_deref(),
                    texture.displacement_asset_id.as_deref(),
                    texture.occlusion_asset_id.as_deref(),
                ]
            })
            .flatten()
            .collect()
    }

    pub fn export_glb(&self, include_avatar: bool) -> Result<Vec<u8>, String> {
        let mut template = Cow::Borrowed(self.pattern());
        if !self.omitted_glb_assets().is_empty() {
            for appearance in template.to_mut().fabric_appearance.values_mut() {
                appearance.texture = None;
            }
        }
        let scene = GltfScene {
            template: &template,
            garment: &self.garment,
            state: &self.state,
            images: &[],
            avatar: if include_avatar {
                self.avatar.as_deref()
            } else {
                None
            },
            take: None,
        };
        gltf_export::glb(&scene)
    }

    pub fn summary_json(&self) -> String {
        let max_seam_gap_m = self
            .garment
            .seams
            .iter()
            .map(|s| s.max_gap(&self.state.x))
            .fold(0.0_f64, f64::max);
        let body_measurements = self.body.as_ref().map(body_measurements);
        let summary = json!({
            "name": self.template.name,
            "summary": self.spec_summary,
            "notes": self.spec_notes,
            "panels": self.template.panels.len(),
            "seams": self.template.seams.len(),
            "fabrics": self.template.fabrics.iter().map(|f| &f.name).collect::<Vec<_>>(),
            "vertices": self.state.x.len(),
            "triangles": self.front_triangles.len(),
            "avatar_vertices": self.avatar.as_ref().map_or(0, |a| a.vertices.len()),
            "avatar_triangles": self.avatar.as_ref().map_or(0, |a| a.triangles.len()),
            "body_measurements": body_measurements,
            "separated_at_load": self.separated_at_load,
            "glb_omitted_assets": self.omitted_glb_assets(),
            "total_steps": self.total_steps,
            "sim_time_s": self.state.time,
            "max_seam_gap_m": max_seam_gap_m,
            "warnings": self.garment.warnings,
        });
        serde_json::to_string_pretty(&summary).unwrap_or_else(|_| "{}".into())
    }

    fn check_input(&self) -> agent_check::Input<'_> {
        let body_cm = self.body.as_ref().map(|b| {
            [
                b.height * 100.0,
                b.bust * 100.0,
                b.waist * 100.0,
                b.hip * 100.0,
                b.arm * 100.0,
                0.0,
            ]
        });
        agent_check::Input {
            template: self.pattern(),
            live: agent_ops::Live {
                garment: &self.garment,
                x: &self.state.x,
                simulated: self.total_steps > 0,
            },
            v: &self.state.v,
            body: self.collider.as_deref(),
            pressure: None,
            body_cm,
        }
    }

    pub fn check_garment_json(&self) -> String {
        let input = self.check_input();
        let comfort = (input.live.simulated && input.body.is_some())
            .then(|| input.evaluate_comfort(&self.settings.contact))
            .transpose();
        let mut report = input.check_with_comfort(comfort.as_ref().ok().and_then(Option::as_ref));
        if let Err(error) = comfort {
            report["ok"] = json!(false);
            report["comfort_error"] = json!(error);
            if let Some(problems) = report["problems"].as_array_mut() {
                problems.push(json!(format!("Comfort evaluation failed: {error}")));
            }
        }
        serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".into())
    }

    pub fn comfort_json(&self) -> Result<String, String> {
        if self.avatar.is_none() {
            return Err("Comfort evaluation requires an avatar".into());
        }
        let report = self
            .check_input()
            .evaluate_comfort(&self.settings.contact)?;
        let max_pressure_pa = report.instant_pa.iter().copied().fold(0.0_f64, f64::max);
        let hotspots: Vec<Value> = report
            .hotspots
            .iter()
            .take(8)
            .map(|h| {
                json!({
                    "zone": format!("{:?}", h.zone),
                    "peak_pa": h.peak_pa,
                    "p95_pa": h.p95_pa,
                    "limit_pa": h.limit_pa,
                    "ratio": h.ratio,
                    "area_m2": h.area_m2,
                    "force_n": h.force_n,
                    "over_limit": h.over_limit,
                })
            })
            .collect();
        let summary = json!({
            "total_normal_force_n": report.total_normal_force_n,
            "contact_area_m2": report.contact_area_m2,
            "over_limit_area_m2": report.over_limit_area_m2,
            "max_pressure_pa": max_pressure_pa,
            "contacts": report.contacts,
            "compute_ms": report.compute_ms,
            "hotspots": hotspots,
        });
        serde_json::to_string_pretty(&summary).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_and_schema_are_valid_json() {
        let presets: Value = serde_json::from_str(&list_presets_json()).unwrap();
        assert!(presets.as_array().is_some_and(|a| a.len() >= 5));
        let schema: Value = serde_json::from_str(&spec_schema_json()).unwrap();
        assert!(schema.is_object());
    }

    const GRADED_PANEL: &str = include_str!("../tests/fixtures/graded-panel.json");

    #[test]
    fn active_grade_drives_simulation_and_pattern_exports() {
        let mut session =
            Session::from_template(GRADED_PANEL, Some(r#"{"mode":"none"}"#), None).unwrap();
        let width = session
            .state
            .x
            .iter()
            .map(|p| p.x)
            .fold(f64::NEG_INFINITY, f64::max);
        assert!((width - 0.2).abs() < 1e-10);
        assert!(session.step(1.0).is_ok());

        let svg = session.pattern_svg();
        // At the preview's fixed 280 px panel height, the horizontal extent is 2/3 of it.
        let bounds = svg.split("fill=\"#233d47\"").next().unwrap();
        let attr = |name: &str| -> f64 {
            bounds
                .rsplit_once(&format!("{name}=\""))
                .unwrap()
                .1
                .split_once('"')
                .unwrap()
                .0
                .parse()
                .unwrap()
        };
        assert!((attr("width") / attr("height") - 2.0 / 3.0).abs() < 1e-8);
        assert!(
            session
                .print_pattern_svg()
                .unwrap()
                .contains("200.0 × 300.0 mm")
        );
        let dxf = session.export_dxf().unwrap();
        let (imported, _) = import_dxf(&dxf).unwrap();
        assert!((imported.panels[0].pattern.width - 0.2).abs() < 1e-8);

        let authored = parse_template(&session.template_json().unwrap()).unwrap();
        assert_eq!(authored.panels[0].pattern.width, 0.15);
        assert_eq!(
            authored.grading,
            parse_template(GRADED_PANEL).unwrap().grading
        );
        assert_eq!(template_to_svg(GRADED_PANEL).unwrap(), svg);
        assert!(
            template_to_print_svg(GRADED_PANEL)
                .unwrap()
                .contains("200.0 × 300.0 mm")
        );
        assert!(
            (import_dxf(&template_to_dxf(GRADED_PANEL).unwrap())
                .unwrap()
                .0
                .panels[0]
                .pattern
                .width
                - 0.2)
                .abs()
                < 1e-8
        );
    }

    #[test]
    fn step_validation_and_unknown_options() {
        let no_avatar = Some(r#"{"mode":"none"}"#);
        let mut session = Session::from_template(GRADED_PANEL, no_avatar, None).unwrap();
        session.step(1.0).unwrap();
        let before = session.cloth_positions_f32();
        let time = session.state.time;
        for invalid in [
            -1.0,
            0.5,
            f64::NAN,
            f64::INFINITY,
            f64::from(MAX_STEP_BATCH) + 1.0,
        ] {
            assert!(session.step(invalid).is_err());
        }
        let report: Value = serde_json::from_str(&session.step(0.0).unwrap()).unwrap();
        assert_eq!(report["steps_executed"], 0);
        assert_eq!(report["total_steps"], 1);
        assert_eq!(session.cloth_positions_f32(), before);
        assert_eq!(session.state.time, time);
        assert!(
            parse_sim_options(Some(r#"{"contact_clearance":0.01}"#))
                .unwrap_err()
                .contains("unknown field")
        );
        assert!(
            parse_body_options(Some(r#"{"weightt":0.2}"#))
                .unwrap_err()
                .contains("unknown field")
        );
    }

    #[test]
    fn glb_falls_back_to_colors_and_reports_missing_assets() {
        let mut raw: Value = serde_json::from_str(GRADED_PANEL).unwrap();
        raw["fabric_appearance"] = json!({
            "plain": { "color_srgb": [24, 68, 96], "roughness": 0.8,
                "texture": { "asset_id": "fabric", "normal_asset_id": "normal", "width_mm": 50, "height_mm": 60 }
            }
        });
        let session =
            Session::from_template(&raw.to_string(), Some(r#"{"mode":"none"}"#), None).unwrap();
        assert_eq!(
            session.omitted_glb_assets(),
            BTreeSet::from(["fabric", "normal"])
        );
        let glb = session.export_glb(false).unwrap();
        let json_len = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
        let scene: Value = serde_json::from_slice(&glb[20..20 + json_len]).unwrap();
        let material = &scene["materials"][0]["pbrMetallicRoughness"];
        assert!(material["baseColorFactor"].is_array());
        assert!(material.get("baseColorTexture").is_none());
        assert!(session.template_json().unwrap().contains("normal_asset_id"));
    }

    #[test]
    fn spec_compile_drape_and_export_roundtrip() {
        let spec =
            r#"{"kind":"top","silhouette":"shift","straps":"short_sleeves","fabric":"jersey"}"#;
        let mut session = Session::from_spec(spec, None, None).unwrap();
        let initial_summary: Value = serde_json::from_str(&session.summary_json()).unwrap();
        assert!(initial_summary["panels"].as_u64().unwrap() >= 2);
        assert!(initial_summary["vertices"].as_u64().unwrap() > 100);
        assert!(initial_summary["avatar_vertices"].as_u64().unwrap() > 1000);

        let initial_gap = initial_summary["max_seam_gap_m"].as_f64().unwrap();
        let step_json = session.step(10.0).unwrap();
        let step: Value = serde_json::from_str(&step_json).unwrap();
        assert_eq!(step["total_steps"].as_u64().unwrap(), 10);
        assert!(step["sim_time_s"].as_f64().unwrap() > 0.0);
        assert!(step["max_seam_gap_m"].as_f64().unwrap() < initial_gap);

        assert_eq!(
            session.cloth_positions_f32().len(),
            session.cloth_normals_f32().len()
        );
        assert_eq!(
            session.cloth_positions_f32().len(),
            session.cloth_colors_f32().len()
        );
        assert!(!session.cloth_indices_u32().is_empty());

        let svg = session.pattern_svg();
        assert!(svg.starts_with("<svg"));
        let obj = session.export_obj();
        assert!(obj.contains("v "));
        let glb = session.export_glb(true).unwrap();
        assert_eq!(&glb[..4], b"glTF");
        let dxf = session.export_dxf().unwrap();
        assert!(dxf.contains("SECTION"));

        let imported = import_dxf_to_template_json(&dxf).unwrap();
        let validated: Value =
            serde_json::from_str(&validate_template_json(&imported).unwrap()).unwrap();
        assert_eq!(validated["ok"], Value::Bool(true));

        let check: Value = serde_json::from_str(&session.check_garment_json()).unwrap();
        assert!(check["inside_body"].is_array());
        assert_eq!(check["pressure_measured"], true);
        assert!(check.get("comfort_error").is_none());
    }
}
