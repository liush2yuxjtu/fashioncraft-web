//! WebAssembly (`wasm-bindgen`) entry points for FashionCraft.
//!
//! Exposes stateless pattern drafting/conversion helpers alongside [`DrapeSession`],
//! an interactive CPU VBD+OGC cloth simulation session with typed-array geometry accessors
//! and in-memory SVG, DXF, OBJ and glTF 2.0 (`.glb`) exporters.

pub mod session;

use wasm_bindgen::prelude::*;

fn js_err(err: String) -> JsValue {
    JsValue::from_str(&err)
}

#[cfg(target_arch = "wasm32")]
fn js_perf_now_ms() -> f64 {
    let global = js_sys::global();
    let Ok(perf) = js_sys::Reflect::get(&global, &JsValue::from_str("performance")) else {
        return js_sys::Date::now();
    };
    if perf.is_undefined() || perf.is_null() {
        return js_sys::Date::now();
    }
    let Ok(now_fn) = js_sys::Reflect::get(&perf, &JsValue::from_str("now")) else {
        return js_sys::Date::now();
    };
    if let Some(func) = now_fn.dyn_ref::<js_sys::Function>()
        && let Ok(val) = func.call0(&perf)
        && let Some(ms) = val.as_f64()
        && ms.is_finite()
    {
        return ms;
    }
    js_sys::Date::now()
}

/// Initializes panic hooks and registers JavaScript clock callbacks for `wasm32`.
#[wasm_bindgen(start)]
pub fn init() {
    console_error_panic_hook::set_once();
    #[cfg(target_arch = "wasm32")]
    {
        fashioncraft::platform::set_wall_clock_ms(js_sys::Date::now);
        fashioncraft::platform::set_monotonic_ms(js_perf_now_ms);
    }
}

/// FashionCraft package version.
#[wasm_bindgen(js_name = "version")]
pub fn version() -> String {
    session::version()
}

/// JSON schema properties for `GarmentSpec`.
#[wasm_bindgen(js_name = "specSchemaJson")]
pub fn spec_schema_json() -> String {
    session::spec_schema_json()
}

/// Built-in ready-to-drape garment spec presets as JSON.
#[wasm_bindgen(js_name = "listPresetsJson")]
pub fn list_presets_json() -> String {
    session::list_presets_json()
}

/// Validates and compiles a `GarmentTemplate` JSON v1/v2, returning a JSON summary.
#[wasm_bindgen(js_name = "validateTemplateJson")]
pub fn validate_template_json(template_json: &str) -> Result<String, JsValue> {
    session::validate_template_json(template_json).map_err(js_err)
}

/// Compiles a `GarmentSpec` JSON for a parametric body into a `GarmentTemplate` JSON.
#[wasm_bindgen(js_name = "compileSpecToTemplateJson")]
pub fn compile_spec_to_template_json(
    spec_json: &str,
    body_json: Option<String>,
) -> Result<String, JsValue> {
    session::compile_spec_to_template_json(spec_json, body_json.as_deref()).map_err(js_err)
}

/// Measures the selected reference mannequin. Girths are in cm and landmarks are in metres.
#[wasm_bindgen(js_name = "measureBody")]
pub fn measure_body(body_json: Option<String>) -> Result<String, JsValue> {
    session::measure_body(body_json.as_deref()).map_err(js_err)
}

/// Renders a 2D pattern layout SVG for a `GarmentTemplate` JSON.
#[wasm_bindgen(js_name = "templateToSvg")]
pub fn template_to_svg(template_json: &str) -> Result<String, JsValue> {
    session::template_to_svg(template_json).map_err(js_err)
}

/// Renders a print-scale 2D pattern SVG for a `GarmentTemplate` JSON.
#[wasm_bindgen(js_name = "templateToPrintSvg")]
pub fn template_to_print_svg(template_json: &str) -> Result<String, JsValue> {
    session::template_to_print_svg(template_json).map_err(js_err)
}

/// Exports a `GarmentTemplate` JSON to ASCII DXF-AAMA (millimetres).
#[wasm_bindgen(js_name = "templateToDxf")]
pub fn template_to_dxf(template_json: &str) -> Result<String, JsValue> {
    session::template_to_dxf(template_json).map_err(js_err)
}

/// Imports an ASCII DXF-AAMA/ASTM pattern string into a `GarmentTemplate` JSON.
#[wasm_bindgen(js_name = "importDxfToTemplateJson")]
pub fn import_dxf_to_template_json(dxf_text: &str) -> Result<String, JsValue> {
    session::import_dxf_to_template_json(dxf_text).map_err(js_err)
}

/// Imports DXF geometry and reports unsupported entities and the absence of sewing.
#[wasm_bindgen(js_name = "importDxfWithReportJson")]
pub fn import_dxf_with_report_json(dxf_text: &str) -> Result<String, JsValue> {
    session::import_dxf_with_report_json(dxf_text).map_err(js_err)
}

/// Stateful 2D/3D garment compilation and CPU VBD+OGC draping session.
#[wasm_bindgen]
pub struct DrapeSession {
    inner: session::Session,
}

#[wasm_bindgen]
impl DrapeSession {
    /// Drafts a garment from a `GarmentSpec` JSON onto a parametric MakeHuman body.
    #[wasm_bindgen(js_name = "fromSpec")]
    pub fn from_spec(
        spec_json: &str,
        body_json: Option<String>,
        sim_options_json: Option<String>,
    ) -> Result<DrapeSession, JsValue> {
        let inner = session::Session::from_spec(
            spec_json,
            body_json.as_deref(),
            sim_options_json.as_deref(),
        )
        .map_err(js_err)?;
        Ok(Self { inner })
    }

    /// Loads a `GarmentTemplate` JSON v1/v2 onto a parametric body (or `{"mode":"none"}`).
    #[wasm_bindgen(js_name = "fromTemplate")]
    pub fn from_template(
        template_json: &str,
        body_json: Option<String>,
        sim_options_json: Option<String>,
    ) -> Result<DrapeSession, JsValue> {
        let inner = session::Session::from_template(
            template_json,
            body_json.as_deref(),
            sim_options_json.as_deref(),
        )
        .map_err(js_err)?;
        Ok(Self { inner })
    }

    /// Advances the CPU VBD+OGC solver by an integer count from 0 to 240.
    /// Zero reports the current state without advancing it.
    #[wasm_bindgen]
    pub fn step(&mut self, count: f64) -> Result<String, JsValue> {
        self.inner.step(count).map_err(js_err)
    }

    /// Resets the cloth state and solver to the initial pre-drape arrangement.
    #[wasm_bindgen]
    pub fn reset(&mut self) -> Result<(), JsValue> {
        self.inner.reset().map_err(js_err)
    }

    /// Cloth vertex positions `[x0, y0, z0, ...]` in metres, Y-up.
    #[wasm_bindgen(js_name = "clothPositions")]
    pub fn cloth_positions(&self) -> Vec<f32> {
        self.inner.cloth_positions_f32()
    }

    /// Smooth cloth vertex normals `[nx0, ny0, nz0, ...]`.
    #[wasm_bindgen(js_name = "clothNormals")]
    pub fn cloth_normals(&self) -> Vec<f32> {
        self.inner.cloth_normals_f32()
    }

    /// Per-vertex fabric display sRGB colors `[r0, g0, b0, ...]` in `[0, 1]`.
    #[wasm_bindgen(js_name = "clothColors")]
    pub fn cloth_colors(&self) -> Vec<f32> {
        self.inner.cloth_colors_f32()
    }

    /// Cloth texture coordinates `[u0, v0, ...]`.
    #[wasm_bindgen(js_name = "clothUvs")]
    pub fn cloth_uvs(&self) -> Vec<f32> {
        self.inner.cloth_uvs_f32()
    }

    /// Front-wound cloth triangle indices `[i0, i1, i2, ...]`.
    #[wasm_bindgen(js_name = "clothIndices")]
    pub fn cloth_indices(&self) -> Vec<u32> {
        self.inner.cloth_indices_u32()
    }

    /// Avatar vertex positions `[x0, y0, z0, ...]` in metres, Y-up (empty when `mode: "none"`).
    #[wasm_bindgen(js_name = "avatarPositions")]
    pub fn avatar_positions(&self) -> Vec<f32> {
        self.inner.avatar_positions_f32()
    }

    /// Smooth avatar vertex normals `[nx0, ny0, nz0, ...]`.
    #[wasm_bindgen(js_name = "avatarNormals")]
    pub fn avatar_normals(&self) -> Vec<f32> {
        self.inner.avatar_normals_f32()
    }

    /// Avatar triangle indices `[i0, i1, i2, ...]`.
    #[wasm_bindgen(js_name = "avatarIndices")]
    pub fn avatar_indices(&self) -> Vec<u32> {
        self.inner.avatar_indices_u32()
    }

    /// Serializes the authored `GarmentTemplate` with its editable grading rules.
    #[wasm_bindgen(js_name = "templateJson")]
    pub fn template_json(&self) -> Result<String, JsValue> {
        self.inner.template_json().map_err(js_err)
    }

    /// Renders the 2D pattern layout as an SVG string.
    #[wasm_bindgen(js_name = "patternSvg")]
    pub fn pattern_svg(&self) -> String {
        self.inner.pattern_svg()
    }

    /// Renders a print-scale 2D pattern SVG string.
    #[wasm_bindgen(js_name = "printPatternSvg")]
    pub fn print_pattern_svg(&self) -> Result<String, JsValue> {
        self.inner.print_pattern_svg().map_err(js_err)
    }

    /// Exports the 2D pattern as ASCII DXF-AAMA.
    #[wasm_bindgen(js_name = "exportDxf")]
    pub fn export_dxf(&self) -> Result<String, JsValue> {
        self.inner.export_dxf().map_err(js_err)
    }

    /// Exports the current 3D draped cloth as Wavefront OBJ text.
    #[wasm_bindgen(js_name = "exportObj")]
    pub fn export_obj(&self) -> String {
        self.inner.export_obj()
    }

    /// Exports the current 3D garment (and optionally the avatar) as binary glTF 2.0 (`.glb`).
    #[wasm_bindgen(js_name = "exportGlb")]
    pub fn export_glb(&self, include_avatar: bool) -> Result<Vec<u8>, JsValue> {
        self.inner.export_glb(include_avatar).map_err(js_err)
    }

    /// Returns a JSON summary of panels, seams, avatar measurements and simulation state.
    #[wasm_bindgen(js_name = "summaryJson")]
    pub fn summary_json(&self) -> String {
        self.inner.summary_json()
    }

    /// Runs FashionCraft's garment inspection checks and returns the JSON report.
    #[wasm_bindgen(js_name = "checkGarmentJson")]
    pub fn check_garment_json(&self) -> String {
        self.inner.check_garment_json()
    }

    /// Runs static body-pressure comfort evaluation against the active avatar.
    #[wasm_bindgen(js_name = "comfortJson")]
    pub fn comfort_json(&self) -> Result<String, JsValue> {
        self.inner.comfort_json().map_err(js_err)
    }
}
