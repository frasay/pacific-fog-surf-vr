# VR Surfing Game Build Playbook

A field-tested engineering and design instruction book distilled from building **Surf Aotearoa VR**, **Breakwater SUP VR**, and **Pacific Fog — SURF VR** in Three.js + WebXR (tested on Meta Quest, tablet, and desktop).

---

## 1. Core Controls & Comfort (What Actually Feels Great)

- **Pure Arms-vs-Horizon Carving (Zero Head-Lean Steering):**
  - Measure vertical hand height difference divided by horizontal arm span (`rawTilt = (lPos.y - rPos.y) / max(horizSpan, 0.55)`).
  - Add a smooth deadzone (`0.08`) so holding arms level glides cleanly straight.
  - Lowering the right hand carves **right**; lowering the left hand carves **left**.
  - **Never bind head tilt to steering**—players need full freedom to look around at the wave face, horizon, gulls, and landmarks.
- **Universal Analog Trigger Stall & Trim (`buttons[0]`):**
  - In the WebXR `xr-standard` gamepad profile, **both index triggers (`buttons[0]`) are universal** across Quest, Pico, Index, Vive, and PSVR2, and almost always analog (`0.0–1.0`).
  - **Left Trigger = Tail Stall:** Raises forward hydrodynamic drag (`+1.45` linear, `+0.072` quadratic), softens automatic slope/planing boost (`×0.58`), increases lateral fin grip (`×1.35`), lifts board nose pitch slightly (`+0.16 rad`), amplifies rooster-tail wake spray, and adds gentle left-hand haptic drag rumble (`pulse(0.26, 45)` every `85ms`).
  - **Right Trigger = Front-Foot Trim:** Lowers drag slightly, flattens nose (`-0.07 rad`), adds clean down-the-line drive (`+4.6 m/s²` scaled by wave energy).
  - Always provide desktop fallbacks (`A/D` carve, `S/W` stall/trim, `1` wave size, `J` song toggle, `N` sound toggle, `R` reset out back, `M` menu).
- **Horizon-Locked Comfort Camera:**
  - Keep `horizonTiltFactor = 0.0` by default (optional comfort slider `0% / 15% / 30%` in Settings). The board itself pitches and rolls naturally underneath the surfer.
- **Zero-Paddle Auto Drop-In:**
  - Hold the surfer cleanly out the back until a set wave lifts the tail (`faceEnergy > 0.14 && pitchSlope > 0.03`), then launch smoothly down the face.
  - After a wipeout or riding out into calm water, automatically reset out the back ready for the next set.

---

## 2. Wave Physics & CPU/GPU Parity

- **Single Analytical Wave Equation (Mirrored Bit-for-Bit):**
  - Write `evaluateRaw()` in `waveField.js` (CPU physics) and mirror it line-for-line in `OCEAN_VERTEX_SHADER` (`oceanMesh.js`).
  - Any mismatch makes the board float above or clip through the rendered water.
- **Two Distinct, Proven Wave Archetypes:**
  1. **Point-Break / Hollow Barrel (`Surf Aotearoa`):**
     - **Never** try to bend the flat XZ ocean heightfield 180° downward to form a barrel—it stretches triangles, cramps headroom, and causes camera clipping.
     - Keep the main ocean grid clean (just a subtle concave lower bowl scoop + soft barrel shadow).
     - Attach a **dedicated parametric 3D curved ribbon mesh** locked to each active barrel's peel curve (`u_along`, `v_arc` up to `~145°`), shaded with backlit emerald-jade translucency and upward-drawn water streaks.
     - Emit a **fine, separated spray particle curtain** (`0.11m` translucent droplets, no dark outlines) strictly from the *outer leading edge* of the parametric lip so headroom stays cathedral-wide and open.
     - Barrels work best on `3.0m` (**Green Room**) and `3.8m` (**Pipeline**) presets.
  2. **Big Open-Ocean Outer-Reef Swell (`Pacific Fog`):**
     - Broad, long-period swells (`wFront` scaling with `sizeStretch`) with **light top-down spilling foam strictly on the upper ~1/3** of the crest, leaving **≥ 2/3 of the open face glassy and rideable** (no tubing).
     - Extended **2.5× ride length** (`zFadeOut = 218m`) so players can carve long, athletic S-turns before the wave gently dies out into calm open sea.
     - **Sweet spot for mega waves:** `10.0m` (`scale: 3.51`, `steepness: 1.24`) with forward crest lean (`dz_total`) capped cleanly (`clamp(wave_amp / 3.2, 0.5, 1.85)`) feels colossal and steep without clipping into a standing surfer's head. At `15m+` with high steepness, a standing VR camera pokes straight through the wave face.
- **Wave Speed vs. Board Speed:**
  - Compute the pocket speed (`hypot(waveSpeed, waveSpeed / reefSlope)` ≈ `8.1 m/s`). Keep `maxSurfSpeed` around `14.2–14.8 m/s` (scaling gently up for 6–10m mega waves) so riders feel fast *and* rely on Left Trigger stalling to sit in the pocket.

---

## 3. Water Shading & Avoiding Grid Artifacts

- **Do NOT differentiate axis-aligned procedural `value_noise` in the fragment shader**—at low viewing angles on a rolling swell it reads as a faint grid.
- **DO use a seamless 512×512 multi-directional ocean wave normal map (`ocean-normal.png`)** generated from ~40 integer-frequency periodic waves (analytic derivatives, exact `0..2π` periodicity = zero seams).
- Sample **3 rotated, non-axis-aligned scrolling layers** (`0°`, `+37°`, `-29°`) with GPU mipmaps (`LinearMipmapLinearFilter`) and `anisotropy = 4`.
- Pair with:
  - Physical **Schlick Fresnel** (`F0 = 0.02`, exponent `4.6`) for sky reflection
  - **Beer-Lambert subsurface scattering** on backlit thin wave crests
  - **Liquid-gold sun glitter path** (broad `pow(26)` + tight sparkling `pow(220)`)
  - **Organic frothy foam bubbles** driven by the rotated normal channels (zero dark ink outlines in realistic modes)
- **Snap the ocean mesh XZ** to a coarse grid step (`2.0m`) around `followPos` so high-detail triangles stay concentrated near the rider without shimmering.

---

## 4. Horizons, Scale & Classic Matte-Painting Parallax

- **Pure "Player & The Sea" Beats Cluttered Mid-Ground 3D Props:**
  - Low-poly 3D rocks, fishing boats, cargo ships, and airliners near the riding lane can break immersion in VR if they don't match the fidelity of the water.
  - What *does* work brilliantly: a **minimalist weathered red-and-white channel buoy** out the back (gives instant 3D swell-height scale) and **sculpted coastal gulls** soaring high overhead.
- **Infinity-Lock Your Horizon Group:**
  - If a matte-painting cylinder (`r = 425m`) stays fixed at world origin while the surfer rides `180m` forward, the Golden Gate Bridge suddenly doubles in apparent size and screams "2D billboard!"
  - Always put the sky dome, matte panorama, and drifting fog ribbons inside a **`_horizonGroup`** whose XZ follows `supBoard.position` every frame.
- **Aerial-Perspective Contrast & Subtle Motion:**
  - Keep distant matte panoramas **smaller vertically** (`~108m` tall at `r = 425m`) so landmarks sit low and genuinely miles away.
  - Mix the matte texture strongly into the sky's haze color (`0.32` base + extra mist near the waterline) so it sits *inside* the coastal fog.
  - Avoid putting a harsh bright sun disc in the sky shader on foggy scenes—blend warm diffused morning glow directly into the fog/sky while keeping a low directional `u_sun_dir` for glistening water reflections.
  - Add **tiny pulsing red aviation beacons** on bridge towers / radio masts and **two translucent drifting fog cylinders** (`r = 345m`, `r = 285m`) for subtle living parallax.

---

## 5. Realistic Birds & Surfboards in VR

- **Sculpted Coastal Gulls (Avoid Boxy Rectangles):**
  - Build tapered, cambered aerodynamic wing sections (`BufferGeometry` trapezoid airfoil blades) across 3 pivot segments (inner arm, mid wing, swept dark primary tip).
  - Mirror the left wing cleanly with `root.scale.x = -1` so identical `rotation.z` angles animate symmetrically.
  - Use a natural soaring rhythm: long dihedral glides punctuated by slow wingbeats, lit softly with `MeshLambertMaterial` (no cartoon ink outlines in realistic scenes).
- **Match the Board to the Wave + Use a PBR Procedural Wrap:**
  - Big open swells (2.2m–10m) call for a **9'0" (`2.76m`) California Big-Wave Gun** with a wide point slightly forward of center and a pulled-in pintail.
  - **Loft smoothly** (14+ length stations × 24 radial ring points) with clean planar top/bottom UVs (`u` length, `v` width).
  - Paint a **1024×512 procedural `CanvasTexture` albedo wrap** (warm fiberglass resin tint, laminated wooden redwood stringer, diagonal retro tail dip, racing stripes, shaper logo medallion) paired with a **roughness map** (`0.18` glossy resin rails/nose vs. `0.80` matte bumped surf wax across the stance zone) on `MeshPhysicalMaterial` with `clearcoat: 0.72`.
  - Extrude **curved, swept, beveled foil fins** (`ExtrudeGeometry`) with subtle cant & toe-in—never flat `BoxGeometry` rectangles.
  - Always guard `document.createElement('canvas')` with `if (typeof document === 'undefined')` so headless Node physics tests run cleanly without DOM mocks.

---

## 6. Audio for WebXR (Especially Meta Quest Speakers)

- **Avoid Thin High-Pitched Procedural Synths:**
  - Small Quest strap speakers emphasize upper mids and sound tinny with raw oscillators or bright Karplus-Strong plucks.
  - Pre-render warm, **44.1 kHz stereo MP3** music tracks with **heavy string damping + two-stage low-pass rolloff (~1.5 kHz)** and rich **low-mid bass warmth (120–260 Hz)**.
- **Custom Audio Upload & Direct Link UX:**
  - Always support local file upload (`<input type="file" accept="audio/*">`) via `URL.createObjectURL(file)`.
  - SoundCloud / Spotify / YouTube share URLs are HTML web pages, **not** streamable audio files—detect those domains immediately and show a friendly inline note explaining that direct `.mp3`/`.wav`/`.ogg` links or local uploads are required (and tip players they can play SoundCloud in another browser tab with `Song: OFF`).
  - Remember to ignore global game keydown shortcuts when focus is inside `<input>`, `<textarea>`, or `<select>`!

---

## 7. Reliability, Deployment & Analytics Checklist

- **Guard against silent startup crashes:** Always run a headless Node constructor smoke test covering `OceanMesh`, `CoastalEnvironment`, `SupBoard`, `BoardHud`, and `CoastalAudio` before pushing—any uncaught throw before `checkWebXR()` freezes the start buttons on "Checking WebXR headset support…".
- **Automated Physics Verification (`npm test`):** Assert peel direction/speed, clean-face ratio (`foam < 0.16`, `faceEnergy > 0.35`), auto drop-in, trigger stall vs. neutral vs. trim speed deltas, wave height & slope ordering, and wipeout reset.
- **GitHub Pages + GA4:** Build with Vite (`base: './'`), pass `VITE_GA_MEASUREMENT_ID: ${{ vars.GA_MEASUREMENT_ID }}` in `.github/workflows/deploy-webxr.yml`, set `page_title` per game in `analytics.js`, and track `vr_session_start`, `vr_session_end`, `wave_caught`, `tube_ride`, and `wipeout`.


## 8. Exemplar Horizon Matte-Painting Formula (Offshore & Glass Off Standard)
- **Asymmetric Open-Ocean Composition:** Leave the entire left third/half completely open ocean & sky; place distant headlands, islands, or bridges gracefully across the center-right and right third so the panorama never reads like a flat wall-to-wall billboard in stereo VR.
- **Cylinder & Shoreline Alignment:** Use an infinity-locked `CylinderGeometry(435, 435, 114, 72, 1, true, -thetaLength * 0.5, thetaLength)` (`thetaLength = Math.PI * 1.06`) positioned at `y = 12–14`. Compose 16:9 35mm Kodak Ektachrome imagery with a flat level ocean horizon ~37–39% up from the bottom (`v_uv.y`), crop cleanly at the waterline (`edge_bot = smoothstep(0.355, 0.39, v_uv.y)`), and apply gentle aerial-perspective haze (`0.15–0.17 + low_mist * 0.13`) with zero harsh sun disc.
