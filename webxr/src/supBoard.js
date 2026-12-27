import { buildQuiverBoardMeshGroup } from './boardBuilder.js';
import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Pure Drop-In Surfboard (7'4" stylized coastal thruster):
 * - Waits smoothly out the back beside the breakwater tip until a clean set wave arrives.
 * - Automatically drops into the wave face (no paddling needed).
 * - Steers & carves purely via arms-vs-horizon hand tilt (lower right hand to carve right,
 *   lower left hand to carve left).
 * - Wiping out returns the surfer smoothly out the back waiting for the next ride.
 */
export class SupBoard {
  constructor(waveField, coastalEnv, settings) {
    this.waveField = waveField;
    this.coastalEnv = coastalEnv;
    this.settings = settings;

    this.boardLength = 2.76; // 9'0" 1970s California big-wave gun
    this.boardWidth = 0.56;

    this.gravitySlopeGain = 21.5;
    this.planingBoostGain = 14.5;
    this.forwardDragCoeff = 0.20;
    this.finLateralGrip = 6.8;
    this.carveTurnGain = 0.48;
    this.yawDamping = 3.1;
    this.maxSurfSpeed = 14.8;

    this.group = new THREE.Group();
    this.visualRoot = new THREE.Group();
    this.group.add(this.visualRoot);

    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI - 0.28;
    this.yawRate = 0.0;
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.deckHeightY = 0.0;

    // Pure arms-vs-horizon steering input (-1 = carve left, +1 = carve right)
    this.armCarveInput = 0.0;
    // Arm spread factor (0 = tucked in, 1 = wide surfer balance stance)
    this.armSpreadFactor = 0.8;
    this.assistYawInput = 0.0;
    // Analog trigger speed control: stallInput (0..1 tail brake), trimInput (0..1 front-foot drive)
    this.stallInput = 0.0;
    this.trimInput = 0.0;

    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isInBarrel = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos = new THREE.Vector3();

    this.onWaveCaught = null;
    this.onBarrelEntered = null;
    this.onBarrelExited = null;
    this.onFoamCurtainHit = null;
    this.onWipedOut = null;
    this.onReset = null;
    this.onBuoyBounce = null;
    this._buoyCooldown = 0.0;

    this._buildVisual();
    this._activeBoardId = this.settings ? this.settings.selectedBoardId : null;
    this._isFinlessDrift = this._activeBoardId === 'alaia-54';
    if (this.settings && this.settings.onChange) {
      this.settings.onChange(() => {
        if (this.settings.selectedBoardId && this.settings.selectedBoardId !== this._activeBoardId) {
          this.applyBoardSpec(this.settings.getBoardSpec());
        }
      });
    }
    this._buildWakeSpray();
    this.resetToLineup();

    if (this.settings) {
      this.settings.onChange(() => this.resetToLineup());
    }
  }

  get position() {
    return this.group.position;
  }

  getForwardXZ() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0.0, -Math.cos(this.yaw)).normalize();
  }

  getRightXZ() {
    return new THREE.Vector3(Math.cos(this.yaw), 0.0, -Math.sin(this.yaw)).normalize();
  }

  resetToLineup() {
    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    if (this.waveField) {
      const spawn = this.waveField.getLineupSpawnPosition();
      this.group.position.copy(spawn);
      this.deckHeightY = spawn.y;
    } else {
      this.group.position.set(13.0 * bdir, 0.0, -9.5);
      this.deckHeightY = 0.0;
    }

    this.yaw = Math.PI - 0.28 * bdir;
    this.yawRate = 0.0;
    this.velocity.set(0, 0, 0);
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;
    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos.copy(this.group.position);
    this._applyVisualTransform();

    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'OUT BACK';
      this.settings.balanceStability = 1.0;
    }
    if (this.onReset) this.onReset();
  }

  triggerWipeout(reason = 'wave') {
    if (this.isWipedOut) return;
    this.isWipedOut = true;
    this._wipeoutTimer = 1.65;
    this.isRidingWave = false;
    this.isWaitingOutBack = false;
    this.velocity.multiplyScalar(reason === 'rock' ? -0.18 : 0.28);
    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'WIPEOUT';
    }
    if (this.onWipedOut) this.onWipedOut(reason);
  }

  step(delta) {
    if (!this.waveField) return;
    const fwd = this.getForwardXZ();
    const right = this.getRightXZ();

    const pos = this.group.position;
    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;

    const sCenter = this.waveField.sampleFull(pos.x, pos.z);
    const hNose = this.waveField.sampleHeight(pos.x + fwd.x * halfL, pos.z + fwd.z * halfL);
    const hTail = this.waveField.sampleHeight(pos.x - fwd.x * halfL, pos.z - fwd.z * halfL);
    const hRight = this.waveField.sampleHeight(pos.x + right.x * halfW, pos.z + right.z * halfW);
    const hLeft = this.waveField.sampleHeight(pos.x - right.x * halfW, pos.z - right.z * halfW);

    const waveH = sCenter.height;
    const waterVel = sCenter.waterVelocity;
    const foam = sCenter.foam;
    const faceEnergy = sCenter.faceEnergy;

    // 1. Wipeout -> short splash pause -> automatically return Out the Back waiting for next ride!
    if (this.isWipedOut) {
      this._wipeoutTimer -= delta;
      this.velocity.lerp(waterVel.clone().multiplyScalar(0.25), clamp(delta * 4.0, 0, 1));
      this.yawRate = lerp(this.yawRate, 0.0, clamp(delta * 4.0, 0, 1));
      this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
      if (this._wipeoutTimer <= 0.0) {
        this.resetToLineup();
      }
      return;
    }

    const pitchSlope = (hTail - hNose) / (2.0 * halfL);
    const rollSlope = (hLeft - hRight) / (2.0 * halfW);

    // 2. Waiting Out the Back: hold clean lineup station until a set wave lifts our tail for auto drop-in!
    if (this.isWaitingOutBack) {
      const lineupPos = this.waveField.getLineupSpawnPosition();
      const bdir = this.settings ? this.settings.breakDirection : 1.0;
      const targetYaw = Math.PI - 0.28 * bdir;

      if ((faceEnergy > 0.14 && pitchSlope > 0.03) || (waveH > 0.72 && pitchSlope > 0.06)) {
        // Automatic clean drop-in onto the wave face!
        this.isWaitingOutBack = false;
        this.velocity.copy(fwd.clone().multiplyScalar(5.2));
      } else {
        // Gently bob in the takeoff pocket waiting for the incoming set
        pos.x = lerp(pos.x, lineupPos.x, clamp(delta * 1.8, 0, 1));
        pos.z = lerp(pos.z, lineupPos.z, clamp(delta * 1.8, 0, 1));
        this.yaw = lerp(this.yaw, targetYaw, clamp(delta * 2.5, 0, 1));
        this.velocity.multiplyScalar(Math.exp(-3.0 * delta));
        this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
        return;
      }
    }

    // 3. Active Surf Physics: Wave Drop-In + Arms-vs-Horizon Rail Carving + Trigger Stall/Trim
    const stall = clamp(this.stallInput, 0.0, 1.0);
    const trim = clamp(this.trimInput, 0.0, 1.0);

    const relVel = this.velocity.clone().addScaledVector(waterVel, -0.55);
    const vFwd = relVel.dot(fwd);
    const vLat = relVel.dot(right);
    const speedFwd = this.velocity.dot(fwd);

    const accel = new THREE.Vector3();
    // Stepping back onto the tail (stall) softens gravity/planing pull so you can match barrel speed
    const stallDriveScale = 1.0 - stall * 0.42;
    accel.addScaledVector(fwd, pitchSlope * this.gravitySlopeGain * stallDriveScale);
    accel.addScaledVector(right, rollSlope * this.gravitySlopeGain * 0.36);

    if (faceEnergy > 0.14 && pitchSlope > 0.02) {
      const catchBoost = faceEnergy * clamp(pitchSlope * 2.9, 0.22, 1.4) * this.planingBoostGain * stallDriveScale;
      accel.addScaledVector(fwd, catchBoost);
      // Down-the-line pocket energy keeps the surfboard flying smoothly along the clean wall
      accel.z += faceEnergy * 3.1 * stallDriveScale;
    }

    // Front-foot trim / tuck (Right Trigger): clean down-the-line drive to shoot out a closing barrel
    if (trim > 0.02 && (faceEnergy > 0.08 || this.isRidingWave)) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, trim * 4.6 * waveSupport);
    }

    if (foam > 0.55) {
      accel.z += foam * 2.4;
    }

    // Hydrodynamic drag & thruster fin directional grip
    // Tail stall sinks the tail into the wave face (higher forward drag + extra fin bite)
    // Front-foot trim flattens rocker slightly for lower drag
    const effForwardDrag = this.forwardDragCoeff * (1.0 - trim * 0.26) + stall * 1.45;
    const effQuadDrag = 0.020 * (1.0 - trim * 0.20) + stall * 0.072;
    const effFinGrip = this.finLateralGrip * (1.0 + stall * 0.35);
    accel.addScaledVector(fwd, -(vFwd * effForwardDrag + vFwd * Math.abs(vFwd) * effQuadDrag));
    accel.addScaledVector(right, -(vLat * effFinGrip));

    // Pure Arms-vs-Horizon Carving (NO head lean!)
    const carveSens = this.settings ? this.settings.carveSensitivity : 1.0;
    const effCarve = clamp(this.armCarveInput * carveSens, -1.4, 1.4);

    const speedForCarve = clamp(Math.abs(speedFwd), 0.0, 12.0);
    // Positive effCarve (right hand lowered) -> negative yawRate -> carves RIGHT down the line!
    const carveYawAccel = -effCarve * (0.72 + speedForCarve * this.carveTurnGain);
    const assistYawAccel = -this.assistYawInput * 1.45;

    this.yawRate += (carveYawAccel + assistYawAccel) * delta;
    this.yawRate *= Math.exp(-this.yawDamping * delta);
    this.yawRate = clamp(this.yawRate, -2.6, 2.6);
    this.yaw = wrapAngle(this.yaw + this.yawRate * delta);

    this.velocity.addScaledVector(accel, delta);
    this.velocity.y = 0.0;
    const horizSpeed = this.velocity.length();
    const effMaxSpeed = this.maxSurfSpeed + trim * 1.6;
    if (horizSpeed > effMaxSpeed) {
      this.velocity.multiplyScalar(effMaxSpeed / horizSpeed);
    }

    // Breakwater & sea stack rock collision -> physical knock, haptic wipeout & return out the back
    this._buoyCooldown = Math.max(0.0, this._buoyCooldown - delta);
    if (this.coastalEnv && this.coastalEnv.lineupBuoy) {
      const buoyPos = this.coastalEnv.lineupBuoy.position;
      const dx = pos.x - buoyPos.x;
      const dz = pos.z - buoyPos.z;
      const hullR = this.coastalEnv.lineupBuoyRadius || 1.18;
      const buoyRad = hullR + Math.max(this.boardWidth * 0.95, 0.55);
      const dist = Math.hypot(dx, dz);
      if (dist < buoyRad) {
        const nx = dist > 0.001 ? dx / dist : 0.0;
        const nz = dist > 0.001 ? dz / dist : -1.0;
        pos.x = buoyPos.x + nx * (buoyRad + 0.06);
        pos.z = buoyPos.z + nz * (buoyRad + 0.06);
        const vn = this.velocity.x * nx + this.velocity.z * nz;
        const impactSpeed = Math.max(Math.abs(vn), this.velocity.length() * 0.5, 2.2);
        if (vn < 0.0) {
          const bounceImpulse = -1.65 * vn;
          this.velocity.x += nx * bounceImpulse;
          this.velocity.z += nz * bounceImpulse;
        }
        const newVn = this.velocity.x * nx + this.velocity.z * nz;
        if (newVn < 3.4) {
          this.velocity.x += nx * (3.4 - newVn);
          this.velocity.z += nz * (3.4 - newVn);
        }
        const crossSpin = fwd.x * nz - fwd.z * nx;
        this.yawRate = clamp(this.yawRate + Math.sign(crossSpin || 1) * 1.15, -3.2, 3.2);
        this.visualRoll = clamp(this.visualRoll + Math.sign(crossSpin || 1) * 0.22, -0.7, 0.7);
        if (this._buoyCooldown <= 0.0) {
          this._buoyCooldown = 0.45;
          if (this.coastalEnv.triggerBuoyBump) {
            this.coastalEnv.triggerBuoyBump(nx, nz, clamp(impactSpeed / 5.5, 0.5, 1.35));
          }
          if (this.onBuoyBounce) {
            this.onBuoyBounce(impactSpeed);
          }
        }
      }
    }

    if (this.coastalEnv && this.coastalEnv.rockColliders) {
      for (const rock of this.coastalEnv.rockColliders) {
        const dx = pos.x - rock.x;
        const dz = pos.z - rock.z;
        const rad = rock.r + 1.55;
        const dist = Math.hypot(dx, dz);
        if (dist < rad) {
          const nx = dist > 0.001 ? dx / dist : 0.0;
          const nz = dist > 0.001 ? dz / dist : -1.0;
          pos.x = rock.x + nx * rad;
          pos.z = rock.z + nz * rad;
          this.triggerWipeout('rock');
          break;
        }
      }
    }

    // Surfer balance & wipeout detection:
    // Spreading arms wide keeps you balanced; over-tilting inside heavy whitewater drains balance
    let drain = 0.0;
    const spreadBonus = 1.0 - clamp(this.armSpreadFactor, 0.0, 1.0) * 0.45;
    if (foam > 0.80 && Math.abs(effCarve) > 0.85) {
      drain += 0.72 * spreadBonus;
    }
    if (foam > 0.92 && speedFwd < 2.2) {
      drain += 0.55; // Caught in heavy whitewater lip
    }

    if (drain > 0.0) this._balance = Math.max(0.0, this._balance - drain * delta);
    else this._balance = Math.min(1.0, this._balance + 0.45 * delta);

    if (this._balance <= 0.02) {
      this.triggerWipeout();
    }

    // Ride & Barrel Tube tracking
    const ridingNow =
      (faceEnergy > 0.20 && speedFwd > 3.8) ||
      (this.isRidingWave && speedFwd > 2.8 && (faceEnergy > 0.10 || foam > 0.25));
    if (ridingNow && !this.isRidingWave) {
      this.isRidingWave = true;
      if (this.settings) this.settings.wavesCaught += 1;
      if (this.onWaveCaught) this.onWaveCaught();
    } else if (!ridingNow && this.isRidingWave) {
      this.isRidingWave = false;
      this.isInBarrel = false;
      if (this.settings) this.settings.recordRideFinished();
    }

    // Check if surfer is tucked cleanly inside the hollow 3D curling barrel (or punching through its foam curtain)!
    const barrelInfo = this.isRidingWave && this.waveField.sampleBarrelState
      ? this.waveField.sampleBarrelState(pos.x, pos.z)
      : { inBarrel: false, barrelDepth: 0.0, inCurtain: false };

    if (barrelInfo.inBarrel && !this.isInBarrel) {
      this.isInBarrel = true;
      if (this.settings) this.settings.isInBarrel = true;
      if (this.onBarrelEntered) this.onBarrelEntered();
    } else if (!barrelInfo.inBarrel && this.isInBarrel) {
      this.isInBarrel = false;
      const tubeDur = this.settings ? this.settings.currentTubeTime : 0.0;
      if (this.settings) this.settings.recordTubeFinished();
      if (tubeDur > 0.35 && this.onBarrelExited) this.onBarrelExited(tubeDur);
    }

    this._curtainCooldown = Math.max(0.0, this._curtainCooldown - delta);
    if (barrelInfo.inCurtain && this._curtainCooldown <= 0.0) {
      this._curtainCooldown = 0.45;
      if (this.onFoamCurtainHit) this.onFoamCurtainHit();
    }

    if (this.isInBarrel && this.settings) {
      this.settings.currentTubeTime += delta;
    }

    // After finishing a long ride all the way into the inside rocks/bay, smoothly cycle back out the back
    if (!this.isRidingWave && !this.isWaitingOutBack && (pos.z > 175.0 || speedFwd < 1.6)) {
      this._bayIdleTimer += delta;
      if (this._bayIdleTimer > 2.8) {
        this.resetToLineup();
        return;
      }
    } else {
      this._bayIdleTimer = 0.0;
    }

    this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
  }

  _finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy) {
    const pos = this.group.position;
    pos.x = clamp(pos.x + this.velocity.x * delta, -240.0, 240.0);
    pos.z = clamp(pos.z + this.velocity.z * delta, -95.0, 212.0);
    this.deckHeightY = lerp(this.deckHeightY, waveH + 0.05, clamp(delta * 14.0, 0, 1));
    pos.y = this.deckHeightY;

    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;
    const speedFactor = clamp(this.velocity.length() / 7.5, 0.15, 1.0);
    // Tail stall lifts the nose cleanly; front-foot trim flattens it down onto the face
    const weightShiftPitch = (this.stallInput * 0.16 - this.trimInput * 0.07) * speedFactor;
    const targetPitch = clamp(Math.atan2(hNose - hTail, 2.0 * halfL) + weightShiftPitch, -0.78, 0.72);
    const targetRollWave = Math.atan2(hLeft - hRight, 2.0 * halfW);
    const carveBank = -this.armCarveInput * speedFactor * 0.36;
    const targetRoll = clamp(targetRollWave + carveBank, -0.62, 0.62);

    this.visualPitch = lerp(this.visualPitch, targetPitch, clamp(delta * 10.0, 0, 1));
    this.visualRoll = lerp(this.visualRoll, targetRoll, clamp(delta * 10.0, 0, 1));
    this._applyVisualTransform();
    this._updateWakeSpray(delta);

    const speed = this.velocity.length();
    if (this.settings) {
      this.settings.boardSpeedMps = speed;
      this.settings.balanceStability = this._balance;
      if (speed > this.settings.topSpeedMps) this.settings.topSpeedMps = speed;
      if (this.isWipedOut) {
        this.settings.rideState = 'WIPEOUT';
      } else if (this.isInBarrel) {
        this.settings.rideState = 'BARREL!!';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isRidingWave) {
        this.settings.rideState = 'RIDING';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isWaitingOutBack) {
        this.settings.rideState = 'OUT BACK';
      } else if (faceEnergy > 0.14 && this.velocity.dot(fwd) > 2.0) {
        this.settings.rideState = 'DROP-IN';
      } else {
        this.settings.rideState = 'GLIDING';
      }
    }
    this._lastFramePos.copy(pos);
  }

  _applyVisualTransform() {
    this.group.rotation.set(0, this.yaw, 0);
    this.visualRoot.rotation.set(this.visualPitch, 0, this.visualRoll);
  }

  applyBoardSpec(spec) {
    if (!spec) return;
    this._activeBoardId = spec.id;
    this.boardLength = spec.length;
    this.boardWidth = spec.width;
    if (spec.physics) {
      this.gravitySlopeGain = spec.physics.gravitySlopeGain;
      this.planingBoostGain = spec.physics.planingBoostGain;
      this.forwardDragCoeff = spec.physics.forwardDragCoeff;
      this.finLateralGrip = spec.physics.finLateralGrip;
      this.carveTurnGain = spec.physics.carveTurnGain;
      this.yawDamping = spec.physics.yawDamping;
      this.maxSurfSpeed = spec.physics.maxSurfSpeed;
      this._isFinlessDrift = Boolean(spec.physics.finlessDrift);
    }
    for (let i = this.visualRoot.children.length - 1; i >= 0; i--) {
      const child = this.visualRoot.children[i];
      if (child !== this._wakeMesh) {
        this.visualRoot.remove(child);
      }
    }
    this.visualRoot.add(buildQuiverBoardMeshGroup(spec));
  }

  _buildVisual() {
    // 9'0" 1970s California Big-Wave Gun with UV-wrapped procedural fiberglass PBR texture,
    // laminated redwood stringer, retro racing bands, wax roughness map & sculpted foil fins.
    const hullGeo = this._createSurfboardGeometry();
    const { albedoTex, roughTex } = this._createBoardTextures();

    const hullMat = new THREE.MeshPhysicalMaterial({
      color: albedoTex ? 0xffffff : 0xf0e5c8,
      map: albedoTex || null,
      roughnessMap: roughTex || null,
      roughness: roughTex ? 1.0 : 0.24,
      metalness: 0.04,
      clearcoat: 0.72,
      clearcoatRoughness: 0.16,
    });
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    this.visualRoot.add(hullMesh);

    // Subtle 3D tail leash plug & sculpted deck kick-tail ridge
    const plugMat = new THREE.MeshStandardMaterial({ color: 0x241d17, roughness: 0.55 });
    const leashPlug = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 12), plugMat);
    leashPlug.position.set(0, 0.056, 1.19);
    this.visualRoot.add(leashPlug);

    // Sculpted glassed-on big-wave amber-resin foil fins (swept & raked, no flat boxes!)
    const finMat = new THREE.MeshPhysicalMaterial({
      color: 0x6a3c19,
      roughness: 0.20,
      metalness: 0.05,
      transparent: true,
      opacity: 0.86,
      clearcoat: 0.8,
    });

    const centerFinGeo = this._createFoilFinGeometry(0.24, 0.23, 0.014);
    const centerFin = new THREE.Mesh(centerFinGeo, finMat);
    centerFin.position.set(0, -0.005, 1.04);
    this.visualRoot.add(centerFin);

    const sideFinGeo = this._createFoilFinGeometry(0.18, 0.145, 0.011);
    const sideFinL = new THREE.Mesh(sideFinGeo, finMat);
    sideFinL.position.set(-0.145, 0.002, 0.84);
    sideFinL.rotation.z = 0.09; // Subtle cant
    sideFinL.rotation.y = 0.05; // Slight toe-in

    const sideFinR = new THREE.Mesh(sideFinGeo, finMat);
    sideFinR.position.set(0.145, 0.002, 0.84);
    sideFinR.rotation.z = -0.09;
    sideFinR.rotation.y = -0.05;
    this.visualRoot.add(sideFinL, sideFinR);
  }

  _createBoardTextures() {
    if (typeof document === 'undefined') return { albedoTex: null, roughTex: null };

    const W = 1024;
    const H = 512;

    // --- 1. Albedo Canvas: 1970s California cream resin-tint, redwood stringer, retro stripes & logo ---
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    // Warm aged 70s fiberglass resin base with gentle amber tint toward rails
    const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
    baseGrad.addColorStop(0.0, '#dfd0ad');
    baseGrad.addColorStop(0.14, '#f2e8cd');
    baseGrad.addColorStop(0.50, '#f8f2e0');
    baseGrad.addColorStop(0.86, '#f2e8cd');
    baseGrad.addColorStop(1.0, '#dfd0ad');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle horizontal fiberglass cloth weave texture
    ctx.fillStyle = 'rgba(130, 105, 70, 0.032)';
    for (let x = 0; x < W; x += 6) ctx.fillRect(x, 0, 1, H);
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 1);

    // Classic 1970s diagonal resin-tint tail dip (warm burnt orange & mustard)
    ctx.save();
    ctx.fillStyle = '#c84b26';
    ctx.beginPath();
    ctx.moveTo(W * 0.72, 0);
    ctx.lineTo(W, 0);
    ctx.lineTo(W, H);
    ctx.lineTo(W * 0.76, H);
    ctx.closePath();
    ctx.fill();

    // Crisp off-white divider pinstripe
    ctx.strokeStyle = '#faf3e3';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(W * 0.72, 0);
    ctx.lineTo(W * 0.76, H);
    ctx.stroke();

    // Mustard gold accent band ahead of tail dip
    ctx.fillStyle = '#dfa02a';
    ctx.beginPath();
    ctx.moveTo(W * 0.675, 0);
    ctx.lineTo(W * 0.708, 0);
    ctx.lineTo(W * 0.748, H);
    ctx.lineTo(W * 0.715, H);
    ctx.closePath();
    ctx.fill();

    // Deep Pacific kelp-teal nose pin band
    ctx.fillStyle = '#236666';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(W * 0.145, 0);
    ctx.lineTo(W * 0.115, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Subtle hand-painted racing stripes flanking the center stringer
    const cy = H * 0.5;
    ctx.fillStyle = '#d45a29';
    ctx.fillRect(W * 0.14, cy - 34, W * 0.55, 16);
    ctx.fillRect(W * 0.14, cy + 18, W * 0.55, 16);

    ctx.fillStyle = '#dfa02a';
    ctx.fillRect(W * 0.16, cy - 46, W * 0.52, 8);
    ctx.fillRect(W * 0.16, cy + 38, W * 0.52, 8);

    // Laminated redwood / cedar center stringer with fine wood grain
    const strGrad = ctx.createLinearGradient(0, cy - 11, 0, cy + 11);
    strGrad.addColorStop(0.0, '#4f2912');
    strGrad.addColorStop(0.45, '#7c4321');
    strGrad.addColorStop(0.55, '#6e3a1c');
    strGrad.addColorStop(1.0, '#4a2611');
    ctx.fillStyle = strGrad;
    ctx.fillRect(0, cy - 11, W, 22);

    ctx.fillStyle = 'rgba(35, 16, 6, 0.25)';
    for (let g = -8; g <= 8; g += 4) ctx.fillRect(0, cy + g, W, 1);

    // Vintage 1974 San Francisco shaper logo medallion on upper deck (readable when looking down in VR!)
    ctx.save();
    ctx.translate(W * 0.28, cy);
    // Rotate so text faces the rider standing behind it looking forward
    ctx.rotate(Math.PI * 0.5);
    ctx.fillStyle = '#261b12';
    ctx.beginPath();
    ctx.ellipse(0, 0, 62, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f2c36b';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#faf1dc';
    ctx.font = 'bold 17px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('PACIFIC FOG', 0, -7);
    ctx.fillStyle = '#f2c36b';
    ctx.font = 'bold 11px monospace';
    ctx.fillText("9'0\" GUN · SF '74", 0, 11);
    ctx.restore();

    // Soft subtle hand-rubbed surf wax speckles across the stance deck (u in 0.34..0.78)
    for (let i = 0; i < 650; i++) {
      const wx = W * (0.34 + ((i * 73) % 440) / 1000.0);
      const wy = H * (0.14 + ((i * 197) % 720) / 1000.0);
      const r = 1.5 + (i % 4) * 1.4;
      ctx.fillStyle = `rgba(255, 252, 244, ${(0.12 + (i % 5) * 0.03).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- 2. Roughness Map Canvas: glossy resin rails/nose (dark) vs matte waxed stance deck (light) ---
    const rc = document.createElement('canvas');
    rc.width = 512;
    rc.height = 256;
    const rctx = rc.getContext('2d');
    // Glossy fiberglass baseline (~0.18 roughness)
    rctx.fillStyle = '#2e2e2e';
    rctx.fillRect(0, 0, 512, 256);

    // Matte textured surf wax zone over the stance area (~0.80 roughness)
    for (let i = 0; i < 1200; i++) {
      const wx = 512 * (0.34 + ((i * 79) % 440) / 1000.0);
      const wy = 256 * (0.15 + ((i * 193) % 700) / 1000.0);
      const r = 2.0 + (i % 5) * 1.8;
      rctx.fillStyle = `rgba(215, 215, 215, ${(0.35 + (i % 4) * 0.12).toFixed(2)})`;
      rctx.beginPath();
      rctx.arc(wx, wy, r, 0, Math.PI * 2);
      rctx.fill();
    }

    const albedoTex = new THREE.CanvasTexture(c);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.anisotropy = 4;

    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.anisotropy = 4;

    return { albedoTex, roughTex };
  }

  _createFoilFinGeometry(baseLen, depth, thick) {
    // Classic swept, raked 1970s big-wave gun fin profile extruded smoothly in XY then rotated onto Z
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(baseLen * 0.35, -depth * 0.45, baseLen * 0.72, -depth * 0.92, baseLen * 1.05, -depth);
    shape.bezierCurveTo(baseLen * 0.96, -depth * 0.62, baseLen * 0.85, -depth * 0.25, baseLen * 0.76, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thick,
      bevelEnabled: true,
      bevelThickness: thick * 0.28,
      bevelSize: thick * 0.22,
      bevelSegments: 2,
    });
    geo.translate(-baseLen * 0.38, 0, -thick * 0.5);
    geo.rotateY(-Math.PI * 0.5); // Align sweep backward along +Z
    geo.computeVertexNormals();
    return geo;
  }

  _createSurfboardGeometry() {
    // Smooth 20-station x 24-ring lofted 9'0" big-wave gun with pulled-in pintail & clean deck/hull UVs
    const stations = [
      { z: -1.42, hw: 0.025, rk: 0.145, th: 0.020 },
      { z: -1.30, hw: 0.095, rk: 0.098, th: 0.042 },
      { z: -1.14, hw: 0.165, rk: 0.062, th: 0.058 },
      { z: -0.94, hw: 0.222, rk: 0.032, th: 0.074 },
      { z: -0.70, hw: 0.258, rk: 0.012, th: 0.088 },
      { z: -0.44, hw: 0.276, rk: 0.002, th: 0.096 },
      { z: -0.18, hw: 0.280, rk: 0.000, th: 0.098 }, // Wide point slightly forward for early drop-in glide
      { z:  0.10, hw: 0.274, rk: 0.001, th: 0.094 },
      { z:  0.38, hw: 0.258, rk: 0.006, th: 0.088 },
      { z:  0.64, hw: 0.228, rk: 0.014, th: 0.078 },
      { z:  0.88, hw: 0.182, rk: 0.024, th: 0.064 },
      { z:  1.08, hw: 0.122, rk: 0.036, th: 0.048 },
      { z:  1.24, hw: 0.064, rk: 0.048, th: 0.034 },
      { z:  1.34, hw: 0.020, rk: 0.056, th: 0.020 },
    ];
    const ringPts = 24;
    const zMin = stations[0].z;
    const zMax = stations[stations.length - 1].z;

    const verts = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const u = (st.z - zMin) / (zMax - zMin);
      const ht = st.th * 0.5;
      for (let j = 0; j < ringPts; j++) {
        const ang = (j / ringPts) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const x = ca * st.hw;
        // Slightly flatter high-performance deck with tucked rounded bottom rails
        let y = sa * ht + st.rk;
        if (sa > 0) y = lerp(y, st.rk + ht * 0.88, 0.38);
        else y = lerp(y, st.rk - ht * 0.82, 0.22);

        verts.push(x, y, st.z);
        // Planar top/bottom UV so the deck stringer, racing bands & logo align crisply with zero seam!
        const v = (x / Math.max(st.hw, 0.04)) * 0.46 + 0.5;
        uvs.push(clamp(u, 0, 1), clamp(v, 0, 1));
      }
    }

    for (let i = 0; i < stations.length - 1; i++) {
      for (let j = 0; j < ringPts; j++) {
        const jn = (j + 1) % ringPts;
        const a = i * ringPts + j;
        const b = (i + 1) * ringPts + j;
        const c = (i + 1) * ringPts + jn;
        const d = i * ringPts + jn;
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
    }

    const noseIdx = verts.length / 3;
    verts.push(0, stations[0].rk + 0.008, zMin - 0.025);
    uvs.push(0.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(noseIdx, j, jn);
    }

    const tailIdx = verts.length / 3;
    const last = stations.length - 1;
    verts.push(0, stations[last].rk + 0.004, zMax + 0.020);
    uvs.push(1.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(tailIdx, last * ringPts + jn, last * ringPts + j);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  _buildWakeSpray() {
    // Soft translucent sea-mist rooster tail & outside-rail carve fan spray matching the Pacific ocean shader
    this._wakeCount = 56;
    const geo = new THREE.IcosahedronGeometry(0.085, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf4f2ea,
      transparent: true,
      opacity: 0.60,
      depthWrite: false,
    });
    this._wakeMesh = new THREE.InstancedMesh(geo, mat, this._wakeCount);
    this._wakeMesh.frustumCulled = false;
    this._wakeData = [];
    for (let i = 0; i < this._wakeCount; i++) {
      this._wakeData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: Math.random() });
    }
    this._dummy = new THREE.Object3D();
    this.visualRoot.add(this._wakeMesh);
  }

  _updateWakeSpray(delta) {
    const speed = this.velocity.length();
    const stall = clamp(this.stallInput, 0.0, 1.0);
    const carveMag = Math.abs(this.armCarveInput);
    const carveDir = Math.sign(this.armCarveInput || 0);
    const active = speed > 2.4 && !this.isWipedOut;
    for (let i = 0; i < this._wakeCount; i++) {
      const w = this._wakeData[i];
      w.life += delta * (2.2 + stall * 0.9 + carveMag * 0.55);
      if (w.life >= 1.0 && active) {
        const fanBias = carveMag > 0.25 ? -carveDir * (0.20 + carveMag * 0.26) : 0.0;
        w.pos.set(
          fanBias + (Math.random() - 0.5) * (0.44 + stall * 0.30),
          0.02,
          1.15 + Math.random() * 0.25
        );
        w.vel.set(
          fanBias * (2.1 + speed * 0.18) + (Math.random() - 0.5) * (1.6 + stall * 1.4),
          0.75 + Math.random() * 1.25 + carveMag * 1.05 + stall * 1.35,
          1.3 + speed * 0.30 + stall * 0.9
        );
        w.life = 0.0;
      } else {
        w.vel.y -= 6.5 * delta;
        w.pos.addScaledVector(w.vel, delta);
      }
      const sc = active
        ? Math.sin(Math.min(w.life, 1.0) * Math.PI) * (1.25 + carveMag * 0.65 + stall * 0.85)
        : 0.001;
      this._dummy.position.copy(w.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._wakeMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._wakeMesh.instanceMatrix.needsUpdate = true;
  }
}
