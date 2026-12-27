import * as THREE from 'three';
import { createInkMaterial, inkSharedUniforms } from './inkMaterial.js';

/**
 * Pacific Fog — Pure "Player & The Sea" Layered 1970s San Francisco Horizon:
 * - Warm 1970s Kodak 35mm golden-smog Pacific sky dome
 * - 3-layer parallax horizon backdrop:
 *   1. Far 1970s smoggy San Francisco skyline, Golden Gate & Sutro Tower matte panorama (r = 395m)
 *   2. Mid-far atmospheric parallax Marin & Lands End coastal headland silhouettes (r = 315m)
 *   3. Slow-drifting translucent 3D coastal marine-layer fog ribbons (r = 242m)
 * - Clean open sea (no rocks, boats, or planes) + wide-gliding Pacific coastal gulls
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

          // 1970s San Francisco golden-peach sunrise over the smoggy eastern city skyline
          vec3 sf_zenith = vec3(0.46, 0.57, 0.68);
          vec3 sf_mid = vec3(0.86, 0.78, 0.69);
          vec3 sf_horiz = vec3(0.94, 0.78, 0.60);
          vec3 col = mix(sf_horiz, sf_mid, smoothstep(0.0, 0.25, up));
          col = mix(col, sf_zenith, smoothstep(0.22, 0.82, up));

          // Soft hazy Pacific marine clouds drifting high overhead
          vec2 cloud_uv = d.xz / (max(d.y, 0.07) + 0.16) * 1.25 + vec2(u_time * 0.009, 0.0);
          float c1 = vnoise(cloud_uv);
          float c2 = vnoise(cloud_uv * 2.4 + vec2(4.1, 1.7));
          float c_val = c1 * 0.65 + c2 * 0.35;
          float cloud_body = smoothstep(0.48, 0.75, c_val) * smoothstep(0.05, 0.24, d.y);
          col = mix(col, vec3(0.99, 0.90, 0.78), cloud_body * 0.40);

          // Glowing golden sunrise disc + warm atmospheric corona right over San Francisco!
          float sun_dot = max(dot(d, normalize(u_sun_dir)), 0.0);
          float sun_halo = pow(sun_dot, 7.0) * 0.45 + pow(sun_dot, 36.0) * 0.42;
          float sun_disc = smoothstep(0.9972, 0.9990, sun_dot);
          col = mix(col, vec3(1.0, 0.86, 0.62), clamp(sun_halo, 0.0, 1.0));
          col = mix(col, vec3(1.0, 0.97, 0.86), sun_disc * 0.96);

          gl_FragColor = vec4(clamp(col, 0.04, 1.0), 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    this.group.add(new THREE.HemisphereLight(0xfbe8cf, 0x1e353d, 1.05));
    const sun = new THREE.DirectionalLight(0xffdca8, 1.45);
    sun.position.set(-8, 15, 98);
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

    // Sunrise directly over the eastern San Francisco skyline (+Z)
    inkSharedUniforms.u_sun_dir.value.set(-0.08, 0.145, 0.986).normalize();
    inkSharedUniforms.u_sunset_mix.value = 0.32;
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

    // --- LAYER 1 (Far, r = 395m): Distant 1970s smoggy San Francisco skyline & sunrise glow ---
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
          vec3 col = mix(tex, u_haze_color, 0.12);

          // Warm sunrise disc & golden bloom peeking right above the San Francisco city skyline!
          vec2 sun_pos = vec2(0.54, 0.45);
          vec2 d_sun = (uv - sun_pos) * vec2(1.78, 1.0);
          float r_sun = length(d_sun);
          float sunrise_halo = exp(-r_sun * 3.8) * 0.52;
          float sunrise_disc = 1.0 - smoothstep(0.022, 0.042, r_sun);
          col = mix(col, vec3(1.0, 0.85, 0.56), clamp(sunrise_halo, 0.0, 0.72));
          col = mix(col, vec3(1.0, 0.97, 0.85), sunrise_disc * 0.92);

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
        u_haze_color: { value: new THREE.Color(0xd9cab4) },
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
    const gullWhite = createInkMaterial({ washColor: 0xf4f0e4, lightColor: 0xffffff, inkColor: 0x3b3830, washOpacity: 0.78, tone: 0.96 });
    const gullSlate = createInkMaterial({ washColor: 0x3c434a, lightColor: 0x626c75, inkColor: 0x101417, washOpacity: 0.90, tone: 0.38 });
    const gullBlack = createInkMaterial({ washColor: 0x1a1e22, lightColor: 0x383f47, inkColor: 0x050708, washOpacity: 0.94, tone: 0.16 });
    const gullBeak = createInkMaterial({ washColor: 0xe6b532, lightColor: 0xffe070, inkColor: 0x5c4208, washOpacity: 0.90, tone: 0.84 });

    const g = {
      body: new THREE.SphereGeometry(0.24, 10, 8),
      head: new THREE.SphereGeometry(0.115, 8, 8),
      beak: new THREE.ConeGeometry(0.032, 0.16, 6),
      tail: new THREE.BoxGeometry(0.16, 0.018, 0.24),
      wingIn: new THREE.BoxGeometry(0.46, 0.036, 0.24),
      wingMid: new THREE.BoxGeometry(0.40, 0.026, 0.18),
      wingTip: new THREE.BoxGeometry(0.30, 0.018, 0.12),
    };

    for (let b = 0; b < 10; b++) {
      const bird = new THREE.Group();
      const body = new THREE.Mesh(g.body, gullWhite);
      body.scale.set(0.68, 0.56, 1.55);
      const head = new THREE.Mesh(g.head, gullWhite);
      head.position.set(0, 0.095, -0.34);
      const beak = new THREE.Mesh(g.beak, gullBeak);
      beak.rotation.x = -Math.PI * 0.5;
      beak.position.set(0, 0.08, -0.49);
      const tail = new THREE.Mesh(g.tail, gullWhite);
      tail.position.set(0, 0.03, 0.40);
      bird.add(body, head, beak, tail);

      const buildWing = (sign) => {
        const innerPivot = new THREE.Group();
        innerPivot.position.set(sign * 0.12, 0.05, -0.05);
        const inner = new THREE.Mesh(g.wingIn, gullSlate);
        inner.position.set(sign * 0.23, 0, 0);
        innerPivot.add(inner);

        const midPivot = new THREE.Group();
        midPivot.position.set(sign * 0.45, 0, 0.02);
        const mid = new THREE.Mesh(g.wingMid, gullSlate);
        mid.position.set(sign * 0.20, 0, 0.02);
        midPivot.add(mid);

        const outerPivot = new THREE.Group();
        outerPivot.position.set(sign * 0.39, 0, 0.03);
        const outer = new THREE.Mesh(g.wingTip, gullBlack);
        outer.position.set(sign * 0.15, 0, 0.04);
        outerPivot.add(outer);

        midPivot.add(outerPivot);
        innerPivot.add(midPivot);
        return { innerPivot, midPivot, outerPivot };
      };

      const leftW = buildWing(-1);
      const rightW = buildWing(1);
      bird.add(leftW.innerPivot, rightW.innerPivot);

      bird.scale.setScalar(0.92 + (b % 3) * 0.18);
      this.worldRoot.add(bird);

      this._birds.push({
        group: bird,
        leftW,
        rightW,
        centerX: (-10 + (b - 5) * 14) * bdir,
        centerZ: 25 + b * 18,
        radius: 22 + (b % 4) * 8.0,
        altitude: 16.0 + (b % 4) * 4.5,
        speed: 0.22 + (b % 3) * 0.05,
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
      const y = b.altitude + Math.sin(timeSec * 1.1 + b.phase) * 1.25;
      b.group.position.set(x, y, z);

      const dx = -Math.sin(ang) * b.clockwise;
      const dz = Math.cos(ang) * b.clockwise;
      b.group.rotation.order = 'YXZ';
      b.group.rotation.y = Math.atan2(-dx, -dz);
      b.group.rotation.z = -0.22 * b.clockwise;

      const glideCycle = Math.sin(timeSec * 0.48 + b.phase);
      const flapAmp = glideCycle > -0.12 ? 0.36 : 0.05;
      const innerF = Math.sin(timeSec * 4.4 + b.phase * 2.0) * flapAmp;
      const midF = Math.sin(timeSec * 4.4 + b.phase * 2.0 - 0.65) * flapAmp * 1.1 - 0.08;
      const outerF = Math.sin(timeSec * 4.4 + b.phase * 2.0 - 1.25) * flapAmp * 1.25 - 0.12;

      b.leftW.innerPivot.rotation.z = innerF;
      b.rightW.innerPivot.rotation.z = -innerF;
      b.leftW.midPivot.rotation.z = midF;
      b.rightW.midPivot.rotation.z = -midF;
      b.leftW.outerPivot.rotation.z = outerF;
      b.rightW.outerPivot.rotation.z = -outerF;
    }
  }
}
