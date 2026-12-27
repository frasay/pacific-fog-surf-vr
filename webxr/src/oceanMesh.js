import * as THREE from 'three';

const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform float u_steepness;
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
  float steep = max(u_steepness, 0.8);
  float size_stretch = clamp(u_base_height / 3.2, 0.82, 2.35);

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

    if (u < -72.0 || u > 62.0) {
      continue;
    }

    float entry_env = smoothstep(u_z_spawn + 6.0, u_z_spawn + 28.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 34.0, u_z_fade_out, z_crest);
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

    float w_front = (mix(10.4, 7.5, shoal) * size_stretch) / steep;
    w_front = mix(w_front, (7.0 * size_stretch) / steep, pocket * 0.50);
    float w_back = 16.0 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.8, 3.8, u));

    float crest_bell = exp(-pow(u / width, 2.0));
    float trough_depth = 0.18 * clamp(steep, 1.0, 1.45);
    float trough = -trough_depth * shoal * exp(-pow((u - 1.50 * w_front) / (0.98 * w_front), 2.0));
    float peak_lift = (0.08 * steep) * pocket * exp(-pow((u - 0.28 * size_stretch) / (2.5 * size_stretch / steep), 2.0));

    h += wave_amp * (crest_bell + trough + peak_lift);
    // Gentle rolling forward pitch capped cleanly so standing surfer head never clips the wave face
    dz_total += crest_bell * shoal * life_env * 0.42 * clamp(wave_amp / 3.2, 0.5, 1.85);

    float foam_width = (1.55 * size_stretch) / sqrt(steep);
    float top_third_band = exp(-pow((u - 0.45 * size_stretch / steep) / foam_width, 2.0));
    float spill_foam = smoothstep(-6.0, 2.5, p) * (1.0 - smoothstep(14.0, 40.0, p)) * top_third_band * shoal * 0.82;
    float trail_lace = crest_spill * exp(-pow((u - 1.15 * size_stretch / steep) / (foam_width * 1.3), 2.0)) * 0.44;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.2, 2.0, u) * (1.0 - smoothstep(w_front * 1.15, w_front * 1.95, u));
    float clean_face = (1.0 - crest_spill * 0.14) * on_front_face * shoal * life_env * line_amp;
    face_energy = max(face_energy, clean_face);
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

  const float eps = 0.28;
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

// Realistic Pacific Ocean Water Shader:
// Multi-octave capillary wind-chop bump normals, shimmering golden sun glitter facets,
// Beer-Lambert emerald-jade subsurface scattering, Schlick Fresnel sky reflection, & organic frothy sea foam.
const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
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

// 4-octave directional ocean capillary wave height for realistic micro-facet normals
float ocean_chop(vec2 p, float t) {
  float h = 0.0;
  h += value_noise(p * 0.38 + vec2(t * 0.22, -t * 0.56)) * 0.44;
  h += value_noise(p * 0.96 + vec2(-t * 0.34, -t * 0.72)) * 0.28;
  h += value_noise(p * 2.35 + vec2(t * 0.45, -t * 1.15)) * 0.17;
  h += value_noise(p * 5.40 + vec2(-t * 0.62, -t * 1.65)) * 0.11;
  return h;
}

void main() {
  vec3 N = gl_FrontFacing ? normalize(v_world_normal) : -normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  float dist = length(v_world_pos.xz - cameraPosition.xz);
  // Distance-attenuated finite-difference capillary normal map (zero distant aliasing!)
  float chop_fade = 1.0 - smoothstep(45.0, 195.0, dist);
  float e = 0.14;
  float c0 = ocean_chop(v_world_pos.xz, u_time);
  float cx = ocean_chop(v_world_pos.xz + vec2(e, 0.0), u_time);
  float cz = ocean_chop(v_world_pos.xz + vec2(0.0, e), u_time);
  vec2 d_chop = vec2(cx - c0, cz - c0) / e;

  // Fine wind-driven glassy streaks drawn up the steep wave face
  float face_draw = value_noise(vec2(v_world_pos.x * 0.85, v_world_pos.z * 0.18 - u_time * 1.10));
  vec3 N_rip = normalize(N + vec3(-d_chop.x * 0.36 * chop_fade, 0.0, -d_chop.y * 0.36 * chop_fade));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  // Physical Schlick Fresnel for water (F0 = 0.02)
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndotv, 4.6);

  // Deep Pacific water absorption & backlit Beer-Lambert emerald-jade subsurface scattering
  float height_grad = clamp((v_wave_height + 0.65) / max(u_base_height * 1.05, 3.2), 0.0, 1.0);
  vec3 water_col = mix(u_deep_color, u_mid_color, smoothstep(0.05, 0.72, height_grad));

  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.45), 0.0, 1.0), 2.5);
  float thin_crest = smoothstep(0.24, 0.96, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.62 + 0.55 * back_scatter), 0.0, 1.0);
  water_col = mix(water_col, u_jade_color, sss * 0.78);

  // Subtle surface shading from chop + drawn-up glassy face texture
  water_col *= (0.74 + 0.34 * ndotl + (c0 - 0.5) * 0.14 + (face_draw - 0.5) * 0.06 * v_face_energy);

  // Realistic foggy morning sky reflection via Fresnel
  vec3 col = mix(water_col, u_sky_reflect_color, clamp(fresnel * 0.88, 0.0, 0.86));

  // Glistening liquid-gold morning sun path broken into sparkling capillary micro-facets!
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 28.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 240.0);
  col += u_sun_color * (spec_broad * 0.30 + spec_sparkle * 1.35 * (0.45 + 0.55 * chop_fade));

  // --- Realistic Organic Pacific Whitewater & Lacy Foam Streaks (zero cartoon ink outlines!) ---
  float foam_fine = value_noise(v_world_pos.xz * 3.1 + vec2(u_time * 0.18, -u_time * 0.62));
  float foam_med = value_noise(v_world_pos.xz * 1.15 + vec2(-u_time * 0.14, -u_time * 0.38));
  float foam_pat = c0 * 0.35 + foam_med * 0.35 + foam_fine * 0.30;

  float foam_val = v_foam + (foam_pat - 0.48) * 0.46;
  // Subsurface aerated turquoise-mint water right beneath breaking whitewater
  float aerated = smoothstep(0.16, 0.46, foam_val);
  col = mix(col, vec3(0.56, 0.78, 0.77), aerated * 0.52);

  // Crisp frothy whitewater core + delicate wind-stretched sea-foam lace
  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.64, 0.82, foam_pat) * smoothstep(0.12, 0.44, v_foam) * 0.76;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.86, 0.88, 0.86), vec3(0.99, 0.96, 0.91), 0.45 + 0.55 * ndotl);
  col = mix(col, foam_lit, total_foam);

  // Warm foggy Pacific horizon haze melting seamlessly into the layered SF matte painting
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
    this.gridSegments = 176;
    this.halfExtent = 280.0;
    this.snapStep = 2.0;

    this.uniforms = {
      u_time: { value: 0.0 },
      u_break_dir: { value: 1.0 },
      u_base_height: { value: 3.42 },
      u_steepness: { value: 1.0 },
      u_wave_speed: { value: 5.6 },
      u_set_period: { value: 64.0 },
      u_wave_spacing: { value: 12.8 },
      u_z_spawn: { value: -92.0 },
      u_z_fade_out: { value: 218.0 },
      u_reef_origin: { value: new THREE.Vector2(22.0, -14.0) },
      u_reef_slope: { value: 0.74 },
      u_swell_amps: { value: new THREE.Vector2(0.34, 0.18) },
      u_sun_dir: { value: new THREE.Vector3(-0.08, 0.145, 0.986).normalize() },
      u_sun_color: { value: new THREE.Color(0xffdfa6) },
      u_deep_color: { value: new THREE.Color(0x0b293b) },
      u_mid_color: { value: new THREE.Color(0x18525e) },
      u_jade_color: { value: new THREE.Color(0x329188) },
      u_sky_reflect_color: { value: new THREE.Color(0xe6ccb0) },
      u_haze_color: { value: new THREE.Color(0xdecab0) },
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
    // Soft translucent sea-mist spray feathering off the peeling Pacific crest
    this._sprayCount = 120;
    const geo = new THREE.IcosahedronGeometry(0.14, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf7f4ea,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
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
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 5.8,
          pt.y + 0.20 + Math.random() * 0.55,
          pt.z + 0.5 + (Math.random() - 0.5) * 1.8
        );
        s.vel.set((Math.random() - 0.5) * 2.0, 1.4 + Math.random() * 2.2, -1.0 + Math.random() * 1.8);
        s.life = 0.0;
      } else {
        s.vel.y -= 6.0 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.25 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
