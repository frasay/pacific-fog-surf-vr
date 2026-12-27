import * as THREE from 'three';
import { createInkMaterial, inkSharedUniforms } from './inkMaterial.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pacific Fog (1970s San Francisco Offshore VR World):
 * - 4-layer parallax horizon:
 *   1. Far 1970s smoggy San Francisco skyline matte panorama (r = 395m)
 *   2. Mid-far parallax headland & Golden Gate silhouette plane (r = 315m)
 *   3. Slow-drifting translucent 3D coastal marine-layer fog ribbons (r = 240m)
 *   4. Real 3D rocky side cliffs (Point Bonita / Lands End) & inside shoreline rocks (z ~ 195m)
 * - 3 weathered 1970s Pacific fishing/crab boats bobbing on the live ocean swell
 * - Distant cargo ship gliding silently across the far horizon
 * - Distant 70s SFO/OAK airliners banking through the golden coastal smog with nav lights & contrails
 * - Offshore channel buoy & 12 wide-gliding Pacific coastal gulls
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
    this._boats = [];
    this._planes = [];
    this._cargoShip = null;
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

          // 1970s San Francisco Kodak 35mm golden-amber smoggy Pacific sky
          vec3 sf_zenith = vec3(0.50, 0.60, 0.69);
          vec3 sf_mid = vec3(0.84, 0.80, 0.73);
          vec3 sf_horiz = vec3(0.88, 0.79, 0.68);
          vec3 col = mix(sf_horiz, sf_mid, smoothstep(0.0, 0.26, up));
          col = mix(col, sf_zenith, smoothstep(0.24, 0.84, up));

          // Soft hazy Pacific marine clouds drifting high overhead
          vec2 cloud_uv = d.xz / (max(d.y, 0.07) + 0.16) * 1.25 + vec2(u_time * 0.009, 0.0);
          float c1 = vnoise(cloud_uv);
          float c2 = vnoise(cloud_uv * 2.4 + vec2(4.1, 1.7));
          float c_val = c1 * 0.65 + c2 * 0.35;
          float cloud_body = smoothstep(0.48, 0.75, c_val) * smoothstep(0.05, 0.24, d.y);
          col = mix(col, vec3(0.96, 0.90, 0.81), cloud_body * 0.42);

          // Warm late-afternoon 70s sun bloom through coastal smog
          float sun_dot = max(dot(d, normalize(u_sun_dir)), 0.0);
          float sun_bloom = pow(sun_dot, 8.0) * 0.34 + pow(sun_dot, 110.0) * 0.85;
          col = mix(col, vec3(1.0, 0.91, 0.76), clamp(sun_bloom, 0.0, 1.0));

          gl_FragColor = vec4(clamp(col, 0.04, 1.0), 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    this.group.add(new THREE.HemisphereLight(0xf6e8d2, 0x1e353d, 1.05));
    const sun = new THREE.DirectionalLight(0xffe6c4, 1.35);
    sun.position.set(55, 34, 76);
    this.group.add(sun);
  }

  rebuildGeometry() {
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.rockColliders = [];
    this.lineupBuoy = null;
    this._boats = [];
    this._planes = [];
    this._cargoShip = null;
    this._birds = [];

    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    const rng = mulberry32(1974);

    // 1970s San Francisco warm golden-smog atmospheric uniforms
    inkSharedUniforms.u_sun_dir.value.set(0.55, 0.34, 0.76).normalize();
    inkSharedUniforms.u_sunset_mix.value = 0.28;
    inkSharedUniforms.u_haze_color.value.set(0xd9cab4);

    this._buildLayeredMatteHorizon();
    this._buildCoastalCliffsAndInsideRocks(bdir, rng);
    this._buildOffshoreBuoy(bdir);
    this._buildFishingBoats(bdir);
    this._buildDistantCargoShip();
    this._buildDistantAirliners();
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

    // --- LAYER 1 (Far, r = 395m): Distant 1970s smoggy San Francisco skyline & Sutro Tower matte ---
    const thetaLength = Math.PI * 1.02;
    const thetaStart = -thetaLength * 0.5;
    const farGeo = new THREE.CylinderGeometry(395, 395, 178, 64, 1, true, thetaStart, thetaLength);
    const farMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        u_map: { value: this._sfMatteTex },
        u_time: inkSharedUniforms.u_time,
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
        uniform sampler2D u_map;
        uniform float u_time;
        uniform vec3 u_haze_color;
        varying vec2 v_uv;

        void main() {
          vec2 uv = vec2(1.0 - v_uv.x, v_uv.y);
          vec3 tex = texture2D(u_map, uv).rgb;
          // Warm 70s film smog grade pushed further into atmospheric distance
          vec3 col = mix(tex, u_haze_color, 0.14);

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

    // --- LAYER 2 (Mid-Far Parallax, r = 315m): Atmospheric Marin & Lands End coastal headland silhouettes ---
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
          // u = 0 is south/right (Lands End), u = 1 is north/left (Marin Headlands)
          // Center bay mouth (u in 0.34..0.66) stays open so Golden Gate & SF skyline shine cleanly behind!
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

  _buildCoastalCliffsAndInsideRocks(bdir, rng) {
    const cliffRock = createInkMaterial({ washColor: 0x4d4a44, lightColor: 0x8a8274, inkColor: 0x1c1a17, washOpacity: 0.86, tone: 0.54, detailMode: 'cliff_strata' });
    const sandstone = createInkMaterial({ washColor: 0x997c5c, lightColor: 0xcfb48e, inkColor: 0x3b2c1d, washOpacity: 0.84, tone: 0.68, detailMode: 'cliff_strata' });
    const cypressMat = createInkMaterial({ washColor: 0x2c4a35, lightColor: 0x527355, inkColor: 0x0f1f14, washOpacity: 0.88, tone: 0.48, detailMode: 'foliage' });
    const basaltMat = createInkMaterial({ washColor: 0x353b40, lightColor: 0x626c73, inkColor: 0x111518, washOpacity: 0.88, tone: 0.44, detailMode: 'coastal_rock' });

    const rockGeo = new THREE.DodecahedronGeometry(1.0, 1);
    const cragGeo = new THREE.DodecahedronGeometry(1.0, 0);

    // --- Far-Side Coastal Headland Cliffs (framing Point Bonita / Marin on +X and Lands End on -X) ---
    const sideCliffs = [
      // North / Left framing headland (Point Bonita style)
      { x: 168 * bdir, z: 95, sx: 28, sy: 22, sz: 34, mat: cliffRock },
      { x: 192 * bdir, z: 145, sx: 34, sy: 30, sz: 42, mat: sandstone },
      { x: 174 * bdir, z: 192, sx: 36, sy: 26, sz: 32, mat: cliffRock },
      // South / Right framing headland (Lands End / Sutro Heights style)
      { x: -185 * bdir, z: 112, sx: 30, sy: 24, sz: 38, mat: sandstone },
      { x: -206 * bdir, z: 162, sx: 36, sy: 34, sz: 44, mat: cliffRock },
      { x: -178 * bdir, z: 204, sx: 40, sy: 26, sz: 34, mat: sandstone },
    ];
    for (const c of sideCliffs) {
      const m = new THREE.Mesh(rockGeo, c.mat);
      m.scale.set(c.sx, c.sy, c.sz);
      m.position.set(c.x, c.sy * 0.32, c.z);
      m.rotation.set(0.06, rng() * Math.PI * 2, 0.05);
      this.worldRoot.add(m);

      // Monterey cypress silhouettes perched atop the coastal cliffs
      for (let t = 0; t < 3; t++) {
        const crown = new THREE.Mesh(cragGeo, cypressMat);
        crown.scale.set(5.5 + rng() * 3.5, 3.8 + rng() * 2.5, 5.5 + rng() * 3.5);
        crown.position.set(
          c.x + (rng() - 0.5) * c.sx * 0.8,
          c.sy * 0.92 + rng() * 2.2,
          c.z + (rng() - 0.5) * c.sz * 0.7
        );
        this.worldRoot.add(crown);
      }
    }

    // --- Inside Lands End Rocky Reef / Shoreline Boulders (end of the 2.5x longer ride at z ~ 192-212m) ---
    const insideRocks = [
      { x: -145 * bdir, z: 196, sx: 11.5, sy: 9.2, sz: 9.5 },
      { x: -112 * bdir, z: 202, sx: 9.0, sy: 7.4, sz: 8.5 },
      { x: -78 * bdir, z: 198, sx: 10.5, sy: 8.2, sz: 9.0 },
      { x: -42 * bdir, z: 204, sx: 8.8, sy: 6.8, sz: 8.2 },
      { x: -8 * bdir, z: 200, sx: 12.0, sy: 9.8, sz: 10.0 },
      { x: 28 * bdir, z: 205, sx: 9.4, sy: 7.2, sz: 8.8 },
      { x: 64 * bdir, z: 198, sx: 11.0, sy: 8.6, sz: 9.4 },
      { x: 102 * bdir, z: 203, sx: 10.2, sy: 7.8, sz: 9.0 },
      { x: 138 * bdir, z: 195, sx: 12.5, sy: 10.4, sz: 10.5 },
    ];
    for (const r of insideRocks) {
      const rock = new THREE.Mesh(rockGeo, basaltMat);
      rock.scale.set(r.sx, r.sy, r.sz);
      rock.position.set(r.x, r.sy * 0.34 - 0.6, r.z);
      rock.rotation.set((rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
      this.worldRoot.add(rock);

      // Physical rock collider at the inside end of the ride
      this.rockColliders.push({ x: r.x, z: r.z, r: Math.max(r.sx, r.sz) * 0.92, isSeaStack: true });
    }
  }

  _buildOffshoreBuoy(bdir) {
    const buoyRed = createInkMaterial({ washColor: 0xb8382e, lightColor: 0xe66a5c, inkColor: 0x4a120d, washOpacity: 0.88, tone: 0.65 });
    const buoyIron = createInkMaterial({ washColor: 0x3a434a, lightColor: 0x677580, inkColor: 0x101417, washOpacity: 0.88, tone: 0.40 });
    const buoyYellow = createInkMaterial({ washColor: 0xdca432, lightColor: 0xf9d872, inkColor: 0x5c420e, washOpacity: 0.90, tone: 0.84 });

    const buoy = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.95, 1.25, 12), buoyRed);
    hull.position.y = 0.25;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.58, 2.35, 8), buoyIron);
    tower.position.y = 1.85;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), buoyYellow);
    beacon.position.y = 3.15;
    buoy.add(hull, tower, beacon);
    buoy.position.set(28.0 * bdir, 0.0, -18.0);
    this.worldRoot.add(buoy);
    this.lineupBuoy = buoy;
  }

  _buildFishingBoats(bdir) {
    // 3 weathered 1970s San Francisco Dungeness crab / salmon trawlers bobbing in the outer channel
    const hullWhite = createInkMaterial({ washColor: 0xdfd8c6, lightColor: 0xf7f2e4, inkColor: 0x3b352c, washOpacity: 0.88, tone: 0.82 });
    const hullRust = createInkMaterial({ washColor: 0x9e3b2b, lightColor: 0xc95e49, inkColor: 0x3d120b, washOpacity: 0.88, tone: 0.58 });
    const hullTeal = createInkMaterial({ washColor: 0x2d5e63, lightColor: 0x528d91, inkColor: 0x102729, washOpacity: 0.88, tone: 0.56 });
    const timber = createInkMaterial({ washColor: 0x6b4e34, lightColor: 0x9e7855, inkColor: 0x261a0e, washOpacity: 0.88, tone: 0.52 });
    const cabinGlow = new THREE.MeshBasicMaterial({ color: 0xffd27d });

    const specs = [
      { x: 66 * bdir, z: 22, yaw: 2.35, scale: 1.15, trimMat: hullRust },
      { x: -96 * bdir, z: 54, yaw: 0.85, scale: 1.05, trimMat: hullTeal },
      { x: 92 * bdir, z: 112, yaw: 2.85, scale: 1.25, trimMat: hullRust },
    ];

    for (const s of specs) {
      const boat = new THREE.Group();

      // Main trawler hull
      const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.35, 9.4), s.trimMat);
      lowerHull.position.y = 0.15;
      const upperHull = new THREE.Mesh(new THREE.BoxGeometry(3.35, 0.72, 9.6), hullWhite);
      upperHull.position.y = 1.02;
      const bow = new THREE.Mesh(new THREE.ConeGeometry(1.68, 2.8, 4), hullWhite);
      bow.rotation.x = -Math.PI * 0.5;
      bow.rotation.y = Math.PI * 0.25;
      bow.position.set(0, 0.72, -5.9);

      // 70s wheelhouse cabin with warm glowing amber windows
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.35, 2.1, 3.2), hullWhite);
      cabin.position.set(0, 2.35, -1.1);
      const cabinRoof = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.22, 3.5), s.trimMat);
      cabinRoof.position.set(0, 3.48, -1.1);
      const winFront = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 0.65), cabinGlow);
      winFront.position.set(0, 2.68, -2.72);
      winFront.rotation.y = Math.PI;
      const winSideL = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.55), cabinGlow);
      winSideL.position.set(-1.19, 2.68, -1.1);
      winSideL.rotation.y = -Math.PI * 0.5;
      const winSideR = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.55), cabinGlow);
      winSideR.position.set(1.19, 2.68, -1.1);
      winSideR.rotation.y = Math.PI * 0.5;

      // Mast & fishing boom
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 6.2, 6), timber);
      mast.position.set(0, 5.2, 0.35);
      const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.6, 6), timber);
      boom.position.set(0, 4.6, 2.2);
      boom.rotation.x = 1.15;

      boat.add(lowerHull, upperHull, bow, cabin, cabinRoof, winFront, winSideL, winSideR, mast, boom);
      boat.position.set(s.x, 0.0, s.z);
      boat.scale.setScalar(s.scale);
      this.worldRoot.add(boat);
      this._boats.push({ group: boat, baseYaw: s.yaw, phase: s.z * 0.07 });
    }
  }

  _buildDistantCargoShip() {
    // Distant 1970s freighter / container ship crawling slowly along the far Golden Gate shipping lane
    const ship = new THREE.Group();
    const hullMat = new THREE.MeshBasicMaterial({ color: 0x4a4542, transparent: true, opacity: 0.68 });
    const stackMat = new THREE.MeshBasicMaterial({ color: 0x826c5c, transparent: true, opacity: 0.65 });
    const bridgeMat = new THREE.MeshBasicMaterial({ color: 0xbfb3a1, transparent: true, opacity: 0.72 });

    const hull = new THREE.Mesh(new THREE.BoxGeometry(32.0, 4.2, 6.4), hullMat);
    hull.position.y = 1.2;
    const containers = new THREE.Mesh(new THREE.BoxGeometry(20.0, 3.6, 5.2), stackMat);
    containers.position.set(-2.5, 4.8, 0);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(5.5, 7.2, 5.0), bridgeMat);
    bridge.position.set(11.0, 6.2, 0);

    ship.add(hull, containers, bridge);
    ship.position.set(-90, 0.0, 295);
    this.worldRoot.add(ship);
    this._cargoShip = ship;
  }

  _buildDistantAirliners() {
    // 3 distant 1970s SFO/OAK jetliners banking slowly through the golden coastal smog
    const bodyMat = new THREE.MeshBasicMaterial({ color: 0xe6d9c5, transparent: true, opacity: 0.80 });
    const trailMat = new THREE.MeshBasicMaterial({ color: 0xf7ebd6, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false });
    const redLightMat = new THREE.MeshBasicMaterial({ color: 0xff5a45 });
    const whiteLightMat = new THREE.MeshBasicMaterial({ color: 0xfff8e6 });

    const configs = [
      { cx: -35, cz: 215, radius: 140, alt: 88, speed: 0.055, phase: 0.4, dir: 1 },
      { cx: 55, cz: 185, radius: 165, alt: 118, speed: 0.042, phase: 2.6, dir: -1 },
      { cx: -10, cz: 250, radius: 185, alt: 142, speed: 0.036, phase: 4.5, dir: 1 },
    ];

    for (const c of configs) {
      const plane = new THREE.Group();
      const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 8.2, 6), bodyMat);
      fuselage.rotation.x = Math.PI * 0.5;
      const wings = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.14, 1.55), bodyMat);
      wings.position.set(0, 0, 0.4);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.1, 1.4), bodyMat);
      tail.position.set(0, 0.95, 3.4);
      const trail = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 44.0), trailMat);
      trail.rotation.x = -Math.PI * 0.5;
      trail.position.set(0, -0.1, 26.0);

      const navRed = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 6), redLightMat);
      navRed.position.set(-4.8, 0, 0.4);
      const navStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.38, 6, 6), whiteLightMat);
      navStrobe.position.set(4.8, 0, 0.4);

      plane.add(fuselage, wings, tail, trail, navRed, navStrobe);
      this.worldRoot.add(plane);
      this._planes.push({ group: plane, strobe: navStrobe, ...c });
    }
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

    for (let b = 0; b < 12; b++) {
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

      const closeGull = b < 4;
      this._birds.push({
        group: bird,
        leftW,
        rightW,
        centerX: closeGull ? (-12 + b * 14) * bdir : (18 + (b - 6) * 14) * bdir,
        centerZ: closeGull ? (15 + b * 32) : (35 + b * 14),
        radius: closeGull ? (18 + b * 4.5) : (26 + (b % 4) * 7.5),
        altitude: closeGull ? (8.5 + b * 1.8) : (15.5 + (b % 4) * 4.2),
        speed: closeGull ? (0.30 + b * 0.04) : (0.20 + (b % 3) * 0.06),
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

    // Bob and pitch weathered 70s fishing boats naturally on the live Pacific swell
    if (this.waveField) {
      const upVec = new THREE.Vector3(0, 1, 0);
      for (const b of this._boats) {
        const sample = this.waveField.sampleFull(b.group.position.x, b.group.position.z);
        b.group.position.y = sample.height - 0.15;
        const qWave = new THREE.Quaternion().setFromUnitVectors(upVec, sample.normal);
        const qYaw = new THREE.Quaternion().setFromAxisAngle(upVec, b.baseYaw + Math.sin(timeSec * 0.18 + b.phase) * 0.06);
        b.group.quaternion.copy(qWave).multiply(qYaw);
      }
    }

    // Slowly crawl distant cargo ship across the far horizon
    if (this._cargoShip) {
      this._cargoShip.position.x = -120 + ((timeSec * 0.9) % 240);
    }

    // Distant 70s SFO/OAK airliners banking smoothly through the golden smog
    for (const p of this._planes) {
      const ang = timeSec * p.speed * p.dir + p.phase;
      const x = p.cx + Math.cos(ang) * p.radius;
      const z = p.cz + Math.sin(ang) * p.radius * 0.55;
      const y = p.alt + Math.sin(ang * 1.5) * 8.0;
      p.group.position.set(x, y, z);

      const dx = -Math.sin(ang) * p.dir * p.radius;
      const dz = Math.cos(ang) * p.dir * p.radius * 0.55;
      p.group.rotation.order = 'YXZ';
      p.group.rotation.y = Math.atan2(-dx, -dz);
      p.group.rotation.z = -0.18 * p.dir;

      // Soft pulsing white navigation strobe
      p.strobe.visible = ((timeSec * 1.4 + p.phase) % 1.0) < 0.18;
    }

    // Wide-gliding Pacific coastal gulls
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
