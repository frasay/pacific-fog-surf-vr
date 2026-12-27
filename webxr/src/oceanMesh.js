import * as THREE from 'three';
import { createInkMaterial } from './inkMaterial.js';

const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform float u_wave_speed;
uniform float u_set_period;
uniform float u_wave_spacing;
uniform float u_z_spawn;
uniform float u_z_fade_out;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform vec2 u_swell_amps;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

struct OceanEval {
  vec3 pos;
  float foam;
  float face_energy;
};

OceanEval evaluate_ocean_3d(float world_x, float world_z, float t) {
  float bx = world_x * u_break_dir;
  float size_stretch = clamp(u_base_height / 3.2, 0.82, 1.55);

  float ph1 = world_z * 0.095 + bx * 0.022 - t * 0.88;
  float ph2 = world_z * 0.175 - bx * 0.078 - t * 1.28;
  float h = sin(ph1) * u_swell_amps.x + sin(ph2) * u_swell_amps.y;

  float dz_total = 0.0;
  float foam = 0.0;
  float face_energy = 0.0;

  for (int i = 0; i < 4; i++) {
    float age = mod(t - float(i) * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float wrap_offset = clamp((bx - (u_reef_origin.x - 12.0)) * 0.038, -4.0, 4.0);
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    if (u < -48.0 || u > 38.0) {
      continue;
    }

    float entry_env = smoothstep(u_z_spawn + 6.0, u_z_spawn + 28.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 28.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) {
      continue;
    }

    float bx_peel = (u_reef_origin.x - 6.0) - (z_crest - u_reef_origin.y) / u_reef_slope;
    float shoal = smoothstep(-40.0, 14.0, z_crest - u_reef_origin.y);

    float p = bx - bx_peel;
    float crest_spill = smoothstep(-3.5, 9.0, p) * shoal;
    float pocket = exp(-pow((p + 5.0) / (16.5 * size_stretch), 2.0)) * shoal;
    float shoulder_env = smoothstep(-135.0, -22.0, p);

    float line_amp = mix(0.56, 1.0, shoulder_env);
    line_amp += 0.14 * pocket;
    line_amp = mix(line_amp, 0.85, crest_spill * 0.62);
    float wave_amp = u_base_height * mix(0.56, 1.0, shoal) * line_amp * life_env;

    float w_front = mix(10.4, 7.5, shoal) * size_stretch;
    w_front = mix(w_front, 7.0 * size_stretch, pocket * 0.50);
    float w_back = 16.0 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.8, 3.8, u));

    float crest_bell = exp(-pow(u / width, 2.0));
    float trough = -0.18 * shoal * exp(-pow((u - 1.55 * w_front) / (1.0 * w_front), 2.0));
    float peak_lift = 0.08 * pocket * exp(-pow((u - 0.30 * size_stretch) / (2.8 * size_stretch), 2.0));

    h += wave_amp * (crest_bell + trough + peak_lift);
    // Gentle open-ocean rolling swell forward pitch (no tubing/barrelling)
    dz_total += crest_bell * shoal * life_env * 0.58 * (wave_amp / 3.0);

    float top_third_band = exp(-pow((u - 0.45 * size_stretch) / (1.55 * size_stretch), 2.0));
    float spill_foam = smoothstep(-6.0, 2.5, p) * (1.0 - smoothstep(14.0, 40.0, p)) * top_third_band * shoal * 0.82;
    float trail_lace = crest_spill * exp(-pow((u - 1.15 * size_stretch) / (2.05 * size_stretch), 2.0)) * 0.44;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.2, 2.0, u) * (1.0 - smoothstep(w_front * 1.15, w_front * 1.95, u));
    float clean_face = (1.0 - crest_spill * 0.14) * on_front_face * shoal * life_env * line_amp;
    face_energy = max(face_energy, clean_face);
  }

  float rock_shore = smoothstep(176.0, 198.0, world_z);
  if (rock_shore > 0.01) {
    float surge = 0.55 + 0.45 * sin(t * 1.8 + world_x * 0.08);
    foam = max(foam, rock_shore * surge * 0.85);
  }

  OceanEval out_eval;
  out_eval.pos = vec3(world_x, h, world_z + dz_total);
  out_eval.foam = clamp(foam, 0.0, 1.0);
  out_eval.face_energy = clamp(face_energy, 0.0, 1.0);
  return out_eval;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  OceanEval center = evaluate_ocean_3d(wp.x, wp.z, u_time);

  const float eps = 0.30;
  vec3 p_xp = evaluate_ocean_3d(wp.x + eps, wp.z, u_time).pos;
  vec3 p_xm = evaluate_ocean_3d(wp.x - eps, wp.z, u_time).pos;
  vec3 p_zp = evaluate_ocean_3d(wp.x, wp.z + eps, u_time).pos;
  vec3 p_zm = evaluate_ocean_3d(wp.x, wp.z - eps, u_time).pos;

  vec3 dPdx = p_xp - p_xm;
  vec3 dPdz = p_zp - p_zm;
  v_world_normal = normalize(cross(dPdz, dPdx));

  v_world_pos = center.pos;
  v_foam = center.foam;
  v_face_energy = center.face_energy;
  v_wave_height = center.pos.y;

  gl_Position = projectionMatrix * viewMatrix * vec4(center.pos, 1.0);
}
`;

// 1970s San Francisco Pacific Ocean Shader (moody Northern California kelp-teal + warm 35mm golden smog sheen)
const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float u_time;
uniform float u_break_dir;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_color;
uniform vec3 u_deep_color;
uniform vec3 u_mid_color;
uniform vec3 u_jade_color;
uniform vec3 u_sky_reflect_color;
uniform vec3 u_haze_color;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float value_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  vec3 N = gl_FrontFacing ? normalize(v_world_normal) : -normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  vec2 uv1 = v_world_pos.xz * 0.22 + vec2(0.0, -u_time * 0.52);
  vec2 uv2 = v_world_pos.xz * 0.72 + vec2(u_time * 0.26 * u_break_dir, -u_time * 0.42);
  vec2 uv3 = v_world_pos.xz * 2.05 + vec2(-u_time * 0.22, -u_time * 0.90);
  vec2 uv_draw = vec2(v_world_pos.x * 0.75, v_world_pos.z * 0.20 - u_time * 1.05);

  float n1 = value_noise(uv1);
  float n2 = value_noise(uv2);
  float n3 = value_noise(uv3);
  float n_draw = value_noise(uv_draw);
  float ripple = n1 * 0.42 + n2 * 0.34 + n3 * 0.24;

  vec3 N_rip = normalize(N + vec3((n2 - 0.5) * 0.20 + (n_draw - 0.5) * 0.10, 0.0, (n3 - 0.5) * 0.20));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float fresnel = pow(1.0 - clamp(dot(N_rip, V), 0.0, 1.0), 3.2);
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 22.0);
  float spec_sharp = pow(clamp(dot(N_rip, H), 0.0, 1.0), 96.0);
  float height_grad = clamp((v_wave_height + 0.65) / 4.2, 0.0, 1.0);

  vec3 water_col = mix(u_deep_color, u_mid_color, smoothstep(0.06, 0.72, height_grad));

  // Sunlit Pacific jade-amber subsurface translucency on the upper open wall
  float sss = clamp(v_face_energy * smoothstep(0.18, 0.95, height_grad), 0.0, 1.0);
  water_col = mix(water_col, u_jade_color, sss * 0.72);
  water_col *= (0.76 + 0.38 * ndotl + (ripple - 0.5) * 0.16);

  // Warm 70s golden-smog sky sheen
  water_col = mix(water_col, u_sky_reflect_color, fresnel * 0.48);

  // Subtle drawn-up face lines & painterly ink contours
  float draw_lines = smoothstep(0.58, 0.78, n_draw) * v_face_energy * 0.18;
  float contour_phase = v_wave_height * 4.2 + (n1 - 0.5) * 0.45;
  float contour_f = abs(fract(contour_phase) - 0.5);
  float slope_mag = length(N.xz);
  float contour_line = (1.0 - smoothstep(0.02, 0.06, contour_f)) * smoothstep(0.08, 0.28, slope_mag) * 0.28;

  vec3 deep_ink = u_deep_color * 0.36;
  vec3 col = mix(water_col, deep_ink, clamp(max(contour_line, draw_lines), 0.0, 0.52));

  // Warm late-afternoon Pacific sun glitter
  col += u_sun_color * (spec_broad * 0.24 + spec_sharp * 0.85);

  // Light top-down peeling foam & lacy whitewater
  float foam_pat = n1 * 0.42 + n2 * 0.34 + n3 * 0.24;
  float foam_val = v_foam + (foam_pat - 0.5) * 0.42;

  float aerated = smoothstep(0.18, 0.44, foam_val);
  vec3 aerated_col = vec3(0.76, 0.87, 0.84);
  col = mix(col, aerated_col, aerated * 0.56);

  float foam_edge = smoothstep(0.32, 0.40, foam_val) * (1.0 - smoothstep(0.40, 0.48, foam_val)) * 0.36;
  col = mix(col, deep_ink, foam_edge);

  float foam_fill = smoothstep(0.40, 0.58, foam_val);
  float lace = smoothstep(0.68, 0.84, foam_pat) * smoothstep(0.14, 0.42, v_foam) * 0.72;
  float total_foam = clamp(max(foam_fill, lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.92, 0.93, 0.90), vec3(0.99, 0.95, 0.89), 0.45 + 0.55 * ndotl);
  col = mix(col, foam_lit, total_foam);

  // Warm smoggy Pacific horizon haze melting seamlessly into the layered SF matte painting
  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float haze = smoothstep(130.0, 275.0, dist);
  col = mix(col, u_haze_color, haze * 0.88);

  gl_FragColor = vec4(clamp(col, 0.02, 1.0), 1.0);
}
`;

export class OceanMesh {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.gridSegments = 152;
    this.halfExtent = 280.0;
    this.snapStep = 2.0;

    this.uniforms = {
      u_time: { value: 0.0 },
      u_break_dir: { value: 1.0 },
      u_base_height: { value: 3.42 },
      u_wave_speed: { value: 5.6 },
      u_set_period: { value: 64.0 },
      u_wave_spacing: { value: 12.8 },
      u_z_spawn: { value: -92.0 },
      u_z_fade_out: { value: 218.0 },
      u_reef_origin: { value: new THREE.Vector2(22.0, -14.0) },
      u_reef_slope: { value: 0.74 },
      u_swell_amps: { value: new THREE.Vector2(0.34, 0.18) },
      // 1970s San Francisco Pacific Ocean palette (warm 35mm amber-smog + deep kelp-teal)
      u_sun_dir: { value: new THREE.Vector3(0.55, 0.34, 0.76).normalize() },
      u_sun_color: { value: new THREE.Color(0xffe6c2) },
      u_deep_color: { value: new THREE.Color(0x0c2c3e) },
      u_mid_color: { value: new THREE.Color(0x1b5661) },
      u_jade_color: { value: new THREE.Color(0x36948a) },
      u_sky_reflect_color: { value: new THREE.Color(0xdec7ae) },
      u_haze_color: { value: new THREE.Color(0xd9cab4) },
    };

    this._buildMesh();
    this._buildLipSpray();
    this.waveField.bindUniforms(this.uniforms);
  }

  _buildMesh() {
    const n = this.gridSegments;
    const count = (n + 1) * (n + 1);
    const positions = new Float32Array(count * 3);
    const indices = [];

    let ptr = 0;
    for (let iz = 0; iz <= n; iz++) {
      const tz = (iz / n) * 2.0 - 1.0;
      const z = Math.sign(tz) * Math.pow(Math.abs(tz), 1.85) * this.halfExtent;
      for (let ix = 0; ix <= n; ix++) {
        const tx = (ix / n) * 2.0 - 1.0;
        const x = Math.sign(tx) * Math.pow(Math.abs(tx), 1.85) * this.halfExtent;
        positions[ptr++] = x;
        positions[ptr++] = 0.0;
        positions[ptr++] = z;
      }
    }

    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const i00 = iz * (n + 1) + ix;
        const i10 = i00 + 1;
        const i01 = i00 + (n + 1);
        const i11 = i01 + 1;
        indices.push(i00, i01, i11);
        indices.push(i00, i11, i10);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), this.halfExtent * 1.5);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  _buildLipSpray() {
    this._sprayCount = 96;
    const geo = new THREE.IcosahedronGeometry(0.18, 0);
    const mat = createInkMaterial({
      washColor: 0xf4f2e8,
      lightColor: 0xfffcf5,
      inkColor: 0x1c5259,
      washOpacity: 0.68,
      tone: 0.96,
      outline: 0.35,
      hatch: 0.0,
    });
    this._sprayMesh = new THREE.InstancedMesh(geo, mat, this._sprayCount);
    this._sprayMesh.frustumCulled = false;
    this._sprayData = [];
    for (let i = 0; i < this._sprayCount; i++) {
      this._sprayData.push({
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        life: Math.random(),
      });
    }
    this._dummy = new THREE.Object3D();
    this.group.add(this._sprayMesh);
  }

  update(delta, followPos) {
    if (followPos) {
      const gx = Math.round(followPos.x / this.snapStep) * this.snapStep;
      const gz = Math.round(followPos.z / this.snapStep) * this.snapStep;
      this.mesh.position.set(gx, 0.0, gz);
    }

    const peelPts = this.waveField.getActivePeelPoints();
    for (let i = 0; i < this._sprayCount; i++) {
      const s = this._sprayData[i];
      s.life += delta * 1.15;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        // Light offshore wind feathering mist off the peeling crest
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 5.2,
          pt.y + 0.25 + Math.random() * 0.55,
          pt.z + 0.6 + (Math.random() - 0.5) * 1.8
        );
        s.vel.set((Math.random() - 0.5) * 2.2, 1.5 + Math.random() * 2.4, -0.8 + Math.random() * 2.0);
        s.life = 0.0;
      } else {
        s.vel.y -= 6.5 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.15 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
