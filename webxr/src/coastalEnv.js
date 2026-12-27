import * as THREE from 'three';
import { createInkMaterial, inkSharedUniforms } from './inkMaterial.js';

/**
 * Helper: Builds a sculpted, tapered aerodynamic wing panel BufferGeometry (no boxy rectangles!)
 */
function createWingSectionGeo(span, chordRoot, chordTip, sweepZ, thick = 0.022) {
  // Smooth cambered airfoil-like tapered wing blade along +X
  const verts = new Float32Array([
    // Top surface (root LE, root TE, tip TE, tip LE)
    0, thick * 0.6, -chordRoot * 0.45,
    0, thick * 0.2, chordRoot * 0.55,
    span, thick * 0.1, sweepZ + chordTip * 0.55,
    span, thick * 0.35, sweepZ - chordTip * 0.45,
    // Bottom surface
    0, -thick * 0.4, -chordRoot * 0.45,
    0, -thick * 0.2, chordRoot * 0.55,
    span, -thick * 0.1, sweepZ + chordTip * 0.55,
    span, -thick * 0.25, sweepZ - chordTip * 0.45,
  ]);
  const indices = [
    0, 1, 2, 0, 2, 3, // top
    4, 6, 5, 4, 7, 6, // bottom
    0, 3, 7, 0, 7, 4, // leading edge
    1, 5, 6, 1, 6, 2, // trailing edge
    3, 2, 6, 3, 6, 7, // tip
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Pacific Fog — Pure "Player & The Sea" Layered 1970s San Francisco Horizon:
 * - Soft foggy morning Pacific sky dome (subtle diffused golden glow, no harsh sun disc)
 * - 3-layer parallax horizon backdrop:
 *   1. Far 1970s smoggy San Francisco skyline, Golden Gate & Sutro Tower matte panorama (r = 395m)
 *   2. Mid-far atmospheric parallax Marin & Lands End coastal headland silhouettes (r = 315m)
 *   3. Slow-drifting translucent 3D coastal marine-layer fog ribbons (r = 242m)
 * - Classic weathered red-and-white offshore channel buoy bobbing out the back
 * - Realistic sculpted Pacific coastal gulls with tapered swept wings & natural soaring flight
 */
export class CoastalEnvironment {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.worldRoot = new THREE.Group();
    this.group.add(this.worldRoot);

    this.rockColliders = [];
    this.lineupBuoy = null;
    this._birds = [];
    this._sfMatteTex = null;

    this._buildSkyAndLights();
    this.rebuildGeometry();

    if (this.settings) {
      this.settings.onChange(() => this.rebuildGeometry());
    }
  }

  _buildSkyAndLights() {
    const skyGeo = new THREE.SphereGeometry(460, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        u_time: inkSharedUniforms.u_time,
        u_sun_dir: inkSharedUniforms.u_sun_dir,
      },
      vertexShader: /* glsl */ `
        varying vec3 v_dir;
        void main() {
          v_dir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float u_time;
        uniform vec3 u_sun_dir;
        varying vec3 v_dir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          vec3 d = normalize(v_dir);
          float up = clamp(d.y, 0.0, 1.0);

          // Soft foggy 1970s San Francisco morning marine-layer sky
          vec3 sf_zenith = vec3(0.49, 0.59, 0.69);
          vec3 sf_mid = vec3(0.84, 0.79, 0.72);
          vec3 sf_horiz = vec3(0.89, 0.79, 0.67);
          vec3 col = mix(sf_horiz, sf_mid, smoothstep(0.0, 0.25, up));
          col = mix(col, sf_zenith, smoothstep(0.22, 0.84, up));

          // Soft hazy Pacific marine clouds drifting high overhead
          vec2 cloud_uv = d.xz / (max(d.y, 0.07) + 0.16) * 1.25 + vec2(u_time * 0.008, 0.0);
          float c1 = vnoise(cloud_uv);
          float c2 = vnoise(cloud_uv * 2.4 + vec2(4.1, 1.7));
          float c_val = c1 * 0.65 + c2 * 0.35;
          float cloud_body = smoothstep(0.48, 0.76, c_val) * smoothstep(0.05, 0.24, d.y);
          col = mix(col, vec3(0.96, 0.90, 0.82), cloud_body * 0.38);

          // Subtle diffused morning warmth behind the coastal fog (no harsh sun disc!)
          float sun_dot = max(dot(d, normalize(u_sun_dir)), 0.0);
          float misty_glow = pow(sun_dot, 5.0) * 0.24;
          col = mix(col, vec3(0.98, 0.86, 0.70), clamp(misty_glow, 0.0, 0.45));

          gl_FragColor = vec4(clamp(col, 0.04, 1.0), 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    this.group.add(new THREE.HemisphereLight(0xf6e8d4, 0x1e353d, 1.12));
    const sun = new THREE.DirectionalLight(0xffe1b8, 1.38);
    sun.position.set(-8, 18, 98);
    this.group.add(sun);
  }

  rebuildGeometry() {
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.rockColliders = [];
    this.lineupBuoy = null;
    this._birds = [];

    const bdir = this.settings ? this.settings.breakDirection : 1.0;

    // Diffused eastern morning light over San Francisco for glistening Pacific water
    inkSharedUniforms.u_sun_dir.value.set(-0.08, 0.145, 0.986).normalize();
    inkSharedUniforms.u_sunset_mix.value = 0.28;
    inkSharedUniforms.u_haze_color.value.set(0xdecab0);

    this._buildLayeredMatteHorizon();
    this._buildOffshoreBuoy(bdir);
    this._buildSeabirds(bdir);
  }

  _buildLayeredMatteHorizon() {
    if (!this._sfMatteTex) {
      const loader = new THREE.TextureLoader();
      this._sfMatteTex = loader.load('./sf-matte.jpg');
      this._sfMatteTex.colorSpace = THREE.SRGBColorSpace;
      this._sfMatteTex.wrapS = THREE.ClampToEdgeWrapping;
      this._sfMatteTex.wrapT = THREE.ClampToEdgeWrapping;
      this._sfMatteTex.minFilter = THREE.LinearFilter;
      this._sfMatteTex.magFilter = THREE.LinearFilter;
    }

    // --- LAYER 1 (Far, r = 395m): Distant 1970s smoggy San Francisco skyline matte panorama ---
    const thetaLength = Math.PI * 1.02;
    const thetaStart = -thetaLength * 0.5;
    const farGeo = new THREE.CylinderGeometry(395, 395, 178, 64, 1, true, thetaStart, thetaLength);
    const farMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        u_map: { value: this._sfMatteTex },
        u_haze_color: { value: new THREE.Color(0xdecab0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 v_uv;
        void main() {
          v_uv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D u_map;
        uniform vec3 u_haze_color;
        varying vec2 v_uv;

        void main() {
          vec2 uv = vec2(1.0 - v_uv.x, v_uv.y);
          vec3 tex = texture2D(u_map, uv).rgb;
          vec3 col = mix(tex, u_haze_color, 0.14);

          // Very soft, diffused morning warmth behind the SF hills (part of the matte fog, no prominent disc)
          vec2 sun_pos = vec2(0.54, 0.42);
          vec2 d_sun = (uv - sun_pos) * vec2(1.65, 1.0);
          float soft_glow = exp(-length(d_sun) * 2.8) * 0.22;
          col = mix(col, vec3(0.99, 0.88, 0.72), soft_glow);

          float edge_x = smoothstep(0.0, 0.13, v_uv.x) * (1.0 - smoothstep(0.87, 1.0, v_uv.x));
          float edge_bot = smoothstep(0.05, 0.22, v_uv.y);
          float edge_top = 1.0 - smoothstep(0.68, 0.96, v_uv.y);
          float alpha = edge_x * edge_bot * edge_top;

          if (alpha < 0.005) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const farMesh = new THREE.Mesh(farGeo, farMat);
    farMesh.position.set(0, 44, 0);
    farMesh.frustumCulled = false;
    farMesh.renderOrder = -3;
    this.worldRoot.add(farMesh);

    // --- LAYER 2 (Mid-Far Parallax, r = 315m): Atmospheric Marin & Lands End headland silhouettes ---
    const midGeo = new THREE.CylinderGeometry(315, 315, 92, 64, 1, true, -Math.PI * 0.56, Math.PI * 1.12);
    const midMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        u_haze_color: { value: new THREE.Color(0xdecab0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 v_uv;
        void main() {
          v_uv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 u_haze_color;
        varying vec2 v_uv;

        void main() {
          float u = v_uv.x;
          float north_ridge = smoothstep(0.64, 0.88, u) * (0.28 + 0.14 * sin(u * 26.0) + 0.08 * sin(u * 53.0));
          float south_ridge = (1.0 - smoothstep(0.12, 0.36, u)) * (0.24 + 0.11 * sin(u * 29.0 + 1.2) + 0.06 * sin(u * 61.0));
          float ridge_h = max(north_ridge, south_ridge);

          float mask = (1.0 - smoothstep(ridge_h - 0.03, ridge_h + 0.025, v_uv.y)) * smoothstep(0.02, 0.14, v_uv.y);
          float side_fade = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.92, 1.0, u));
          float alpha = mask * side_fade * 0.62;

          if (alpha < 0.008) discard;
          vec3 headland_col = mix(vec3(0.46, 0.45, 0.42), u_haze_color, smoothstep(0.05, 0.38, v_uv.y) * 0.55 + 0.30);
          gl_FragColor = vec4(headland_col, alpha);
        }
      `,
    });
    const midMesh = new THREE.Mesh(midGeo, midMat);
    midMesh.position.set(0, 19, 0);
    midMesh.frustumCulled = false;
    midMesh.renderOrder = -2;
    this.worldRoot.add(midMesh);

    // --- LAYER 3 (Atmospheric Fog Ribbons, r = 242m): Slow-drifting 3D marine-layer fog banks ---
    const fogGeo = new THREE.CylinderGeometry(242, 242, 68, 56, 1, true, -Math.PI * 0.62, Math.PI * 1.24);
    const fogMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        u_time: inkSharedUniforms.u_time,
        u_fog_color: { value: new THREE.Color(0xe6dccb) },
      },
      vertexShader: /* glsl */ `
        varying vec2 v_uv;
        void main() {
          v_uv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float u_time;
        uniform vec3 u_fog_color;
        varying vec2 v_uv;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          float n1 = vnoise(vec2(v_uv.x * 7.0 + u_time * 0.016, v_uv.y * 5.0));
          float n2 = vnoise(vec2(v_uv.x * 15.0 - u_time * 0.010, v_uv.y * 11.0 + 3.2));
          float bank = smoothstep(0.38, 0.78, n1 * 0.65 + n2 * 0.35);

          float band_y = smoothstep(0.05, 0.30, v_uv.y) * (1.0 - smoothstep(0.50, 0.92, v_uv.y));
          float band_x = smoothstep(0.0, 0.14, v_uv.x) * (1.0 - smoothstep(0.86, 1.0, v_uv.x));
          float alpha = bank * band_y * band_x * 0.34;

          if (alpha < 0.006) discard;
          gl_FragColor = vec4(u_fog_color, alpha);
        }
      `,
    });
    const fogMesh = new THREE.Mesh(fogGeo, fogMat);
    fogMesh.position.set(0, 16, 0);
    fogMesh.frustumCulled = false;
    fogMesh.renderOrder = -1;
    this.worldRoot.add(fogMesh);
  }

  _buildOffshoreBuoy(bdir) {
    // Classic weathered red-and-white striped offshore Pacific channel buoy out the back
    const buoyRed = createInkMaterial({ washColor: 0xc4362c, lightColor: 0xf06b5c, inkColor: 0x4f120d, washOpacity: 0.90, tone: 0.68 });
    const buoyWhite = createInkMaterial({ washColor: 0xf0ece0, lightColor: 0xffffff, inkColor: 0x3b3830, washOpacity: 0.88, tone: 0.92 });
    const buoyIron = createInkMaterial({ washColor: 0x3a434a, lightColor: 0x677580, inkColor: 0x101417, washOpacity: 0.88, tone: 0.40 });
    const buoyAmber = createInkMaterial({ washColor: 0xe8b238, lightColor: 0xffe07a, inkColor: 0x5c420e, washOpacity: 0.92, tone: 0.86 });

    const buoy = new THREE.Group();
    const hullBottom = new THREE.Mesh(new THREE.CylinderGeometry(1.16, 0.96, 0.72, 14), buoyRed);
    hullBottom.position.y = 0.08;
    const hullStripe = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.16, 0.46, 14), buoyWhite);
    hullStripe.position.y = 0.67;
    const hullTop = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.18, 0.30, 14), buoyRed);
    hullTop.position.y = 1.05;
    const towerLower = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.56, 1.25, 8), buoyWhite);
    towerLower.position.y = 1.80;
    const towerUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.38, 1.05, 8), buoyRed);
    towerUpper.position.y = 2.90;
    const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.42, 8), buoyIron);
    cage.position.y = 3.55;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), buoyAmber);
    beacon.position.y = 3.92;

    buoy.add(hullBottom, hullStripe, hullTop, towerLower, towerUpper, cage, beacon);
    buoy.position.set(26.0 * bdir, 0.0, -16.0);
    this.worldRoot.add(buoy);
    this.lineupBuoy = buoy;
  }

  _buildSeabirds(bdir) {
    // Realistic, naturally lit Pacific Western Gulls with sculpted tapered aerodynamic wings
    const gullWhite = new THREE.MeshLambertMaterial({ color: 0xf7f4eb });
    const gullMantle = new THREE.MeshLambertMaterial({ color: 0x4b545e });
    const gullTip = new THREE.MeshLambertMaterial({ color: 0x1e2329 });
    const gullBeak = new THREE.MeshLambertMaterial({ color: 0xe6b032 });

    const bodyGeo = new THREE.SphereGeometry(0.22, 14, 10);
    const neckGeo = new THREE.SphereGeometry(0.11, 10, 8);
    const headGeo = new THREE.SphereGeometry(0.095, 10, 8);
    const beakGeo = new THREE.ConeGeometry(0.026, 0.16, 8);
    const tailGeo = new THREE.CylinderGeometry(0.03, 0.15, 0.32, 6);

    // Tapered, swept aerodynamic wing sections (inner arm, mid wing, swept primary tip)
    const wingInGeo = createWingSectionGeo(0.46, 0.28, 0.23, 0.05, 0.032);
    const wingMidGeo = createWingSectionGeo(0.44, 0.23, 0.16, 0.10, 0.022);
    const wingTipGeo = createWingSectionGeo(0.34, 0.16, 0.04, 0.14, 0.014);

    for (let b = 0; b < 12; b++) {
      const bird = new THREE.Group();

      const body = new THREE.Mesh(bodyGeo, gullWhite);
      body.scale.set(0.62, 0.48, 1.75);
      const neck = new THREE.Mesh(neckGeo, gullWhite);
      neck.scale.set(0.75, 0.72, 1.25);
      neck.position.set(0, 0.04, -0.32);
      const head = new THREE.Mesh(headGeo, gullWhite);
      head.scale.set(0.88, 0.85, 1.15);
      head.position.set(0, 0.075, -0.43);
      const beak = new THREE.Mesh(beakGeo, gullBeak);
      beak.rotation.x = -Math.PI * 0.5;
      beak.position.set(0, 0.062, -0.57);

      const tail = new THREE.Mesh(tailGeo, gullWhite);
      tail.rotation.x = Math.PI * 0.5;
      tail.scale.set(1.25, 1.0, 0.14);
      tail.position.set(0, 0.015, 0.44);

      bird.add(body, neck, head, beak, tail);

      const buildWing = (sign) => {
        const root = new THREE.Group();
        root.position.set(sign * 0.09, 0.04, -0.04);
        if (sign < 0) root.scale.x = -1; // Clean mirror for left wing!

        const innerPivot = new THREE.Group();
        const inner = new THREE.Mesh(wingInGeo, gullMantle);
        innerPivot.add(inner);

        const midPivot = new THREE.Group();
        midPivot.position.set(0.45, 0, 0.05);
        const mid = new THREE.Mesh(wingMidGeo, gullMantle);
        midPivot.add(mid);

        const outerPivot = new THREE.Group();
        outerPivot.position.set(0.43, 0, 0.10);
        const outer = new THREE.Mesh(wingTipGeo, gullTip);
        outerPivot.add(outer);

        midPivot.add(outerPivot);
        innerPivot.add(midPivot);
        root.add(innerPivot);
        bird.add(root);
        return { innerPivot, midPivot, outerPivot };
      };

      const leftW = buildWing(-1);
      const rightW = buildWing(1);

      bird.scale.setScalar(0.95 + (b % 3) * 0.18);
      this.worldRoot.add(bird);

      this._birds.push({
        group: bird,
        leftW,
        rightW,
        centerX: (-12 + (b - 6) * 15) * bdir,
        centerZ: 22 + b * 17,
        radius: 24 + (b % 4) * 8.5,
        altitude: 14.5 + (b % 4) * 4.8,
        speed: 0.21 + (b % 3) * 0.045,
        phase: b * 0.92,
        clockwise: b % 2 === 0 ? 1 : -1,
      });
    }
  }

  update(timeSec = 0) {
    if (this.lineupBuoy && this.waveField) {
      const sample = this.waveField.sampleFull(this.lineupBuoy.position.x, this.lineupBuoy.position.z);
      this.lineupBuoy.position.y = sample.height;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), sample.normal);
      this.lineupBuoy.quaternion.copy(q);
    }

    for (const b of this._birds) {
      const ang = timeSec * b.speed * b.clockwise + b.phase;
      const x = b.centerX + Math.cos(ang) * b.radius;
      const z = b.centerZ + Math.sin(ang) * b.radius;
      const y = b.altitude + Math.sin(timeSec * 0.85 + b.phase) * 1.45;
      b.group.position.set(x, y, z);

      const dx = -Math.sin(ang) * b.clockwise;
      const dz = Math.cos(ang) * b.clockwise;
      b.group.rotation.order = 'YXZ';
      b.group.rotation.y = Math.atan2(-dx, -dz);
      b.group.rotation.z = -0.26 * b.clockwise;

      // Natural ocean-soaring rhythm: long graceful dihedral glides punctuated by slow wingbeats
      const glideWave = Math.sin(timeSec * 0.38 + b.phase);
      const flapBlend = Math.max(0.0, Math.min(1.0, (glideWave - 0.15) * 2.2));
      const beat = Math.sin(timeSec * 3.8 + b.phase * 2.0);
      const beatMid = Math.sin(timeSec * 3.8 + b.phase * 2.0 - 0.65);
      const beatOut = Math.sin(timeSec * 3.8 + b.phase * 2.0 - 1.25);

      const innerA = 0.08 + beat * 0.30 * flapBlend;
      const midA = -0.10 + beatMid * 0.34 * flapBlend;
      const outerA = -0.12 + beatOut * 0.38 * flapBlend;

      // Both wings use local +X with mirrored root scale, so identical rotation.z is perfectly symmetric!
      b.leftW.innerPivot.rotation.z = innerA;
      b.rightW.innerPivot.rotation.z = innerA;
      b.leftW.midPivot.rotation.z = midA;
      b.rightW.midPivot.rotation.z = midA;
      b.leftW.outerPivot.rotation.z = outerA;
      b.rightW.outerPivot.rotation.z = outerA;
    }
  }
}
