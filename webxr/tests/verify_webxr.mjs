import assert from 'node:assert/strict';
import { GameSettings } from '../src/gameSettings.js';
import { WaveField } from '../src/waveField.js';
import { SupBoard } from '../src/supBoard.js';

const settings = new GameSettings();
const wf = new WaveField(settings);
const board = new SupBoard(wf, null, settings);

const DT = 1.0 / 72.0;

// 1. Verify long outer-reef peel geometry (2.5x extended run to zFadeOut = 218m)
const pts0 = wf.getActivePeelPoints(22.0);
const pts1 = wf.getActivePeelPoints(24.0);
assert.ok(pts0.length > 0 && pts1.length > 0, 'Expected active outer-reef peel points');
const dxPeel = pts1[0].x - pts0[0].x;
const dzPeel = pts1[0].z - pts0[0].z;
assert.ok(dxPeel < -6.0, `Right-hander reef peel must advance toward -X (got ${dxPeel.toFixed(2)})`);
assert.ok(dzPeel > 6.0, `Swell crest must advance shoreward toward +Z (got ${dzPeel.toFixed(2)})`);
assert.ok(wf.zFadeOut >= 200.0, `Expected extended 2.5x ride length zFadeOut >= 200m (got ${wf.zFadeOut})`);
console.log(`[PASS] Long outer-reef peel geometry: dx=${dxPeel.toFixed(2)}m, dz=${dzPeel.toFixed(2)}m, zFadeOut=${wf.zFadeOut}m`);

// 2. Verify light top-down peeling foam leaves >= 2/3 of the front face clean & rideable (no barrels)
assert.equal(wf.getActiveBarrels().length, 0, 'Pacific Fog must not tube/barrel');
const pt = pts0[0];
const lowerFace = wf.evaluateRaw(pt.x - 4.0 * settings.breakDirection, pt.z + 5.0, 22.0);
assert.ok(lowerFace.foam < 0.16, `Lower 2/3 of wave face must stay clean (got foam=${lowerFace.foam.toFixed(2)})`);
assert.ok(lowerFace.faceEnergy > 0.35, `Lower 2/3 of wave face must stay rideable (got energy=${lowerFace.faceEnergy.toFixed(2)})`);
console.log(`[PASS] Clean >=2/3 open wave face verified: foam=${lowerFace.foam.toFixed(2)}, energy=${lowerFace.faceEnergy.toFixed(2)}`);

// 3. Verify automatic wave drop-in out the back of the outer reef section
wf.simTime = 13.0;
board.resetToLineup();
assert.equal(board.isWaitingOutBack, true, 'Board should start waiting out the back');
const startPos = board.position.clone();
let maxSpeed = 0.0;
let caught = false;
for (let step = 0; step < 340; step++) {
  wf.step(DT);
  board.armSpreadFactor = 0.9;
  board.armCarveInput = board.isRidingWave ? 0.36 : 0.0;
  board.step(DT);
  maxSpeed = Math.max(maxSpeed, board.velocity.length());
  if (board.isRidingWave) caught = true;
}
const travel = board.position.distanceTo(startPos);
assert.ok(caught && maxSpeed > 6.5 && travel > 16.0, `Expected auto drop-in on Pacific swell (caught=${caught}, maxSpeed=${maxSpeed.toFixed(2)}, travel=${travel.toFixed(2)})`);
console.log(`[PASS] Auto drop-in & long open-wall ride verified: maxSpeed=${maxSpeed.toFixed(2)} m/s, travel=${travel.toFixed(2)}m`);

// 4. Verify arms-vs-horizon carving & analog Left/Right trigger stall & trim
const runSpeedProbe = (stallVal, trimVal) => {
  wf.simTime = 22.0;
  board.resetToLineup();
  board.isWaitingOutBack = false;
  board.isRidingWave = true;
  board.position.set(pt.x - 4.0 * settings.breakDirection, 0.0, pt.z + 3.2);
  board.velocity.copy(board.getForwardXZ().multiplyScalar(9.0));
  for (let i = 0; i < 45; i++) {
    board.stallInput = stallVal;
    board.trimInput = trimVal;
    board.step(DT);
  }
  return board.velocity.length();
};
const neutralSpd = runSpeedProbe(0.0, 0.0);
const stallSpd = runSpeedProbe(1.0, 0.0);
const trimSpd = runSpeedProbe(0.0, 1.0);
assert.ok(stallSpd < neutralSpd - 2.0, `Tail stall must shed >2 m/s (stall=${stallSpd.toFixed(2)}, neutral=${neutralSpd.toFixed(2)})`);
assert.ok(trimSpd > neutralSpd + 1.2, `Front-foot trim must add >1.2 m/s (trim=${trimSpd.toFixed(2)}, neutral=${neutralSpd.toFixed(2)})`);
console.log(`[PASS] Trigger stall (${stallSpd.toFixed(2)} m/s) / neutral (${neutralSpd.toFixed(2)} m/s) / trim (${trimSpd.toFixed(2)} m/s) verified`);

// 5. Verify 6.0m Mavericks wave preset scales smoothly up to ~6m
settings.wavePresetIndex = 3; // Mavericks (6.0m)
assert.equal(settings.getWavePresetName(), 'Mavericks (6.0m)');
const mavHeight = wf.baseWaveHeight * wf.heightScale;
assert.ok(mavHeight >= 5.9 && mavHeight <= 6.2, `Expected Mavericks height ~6.0m (got ${mavHeight.toFixed(2)}m)`);
console.log(`[PASS] Mavericks (6.0m) swell preset verified (${mavHeight.toFixed(2)}m)`);

// 6. Verify inside Lands End rock collision triggers wipeout('rock') & returns out the back
let wipeoutReason = null;
let didResetOutBack = false;
board.coastalEnv = { rockColliders: [{ x: -8, z: 200, r: 11.0, isSeaStack: true }] };
board.onWipedOut = (reason) => { wipeoutReason = reason; };
board.onReset = () => { didResetOutBack = true; };
board.resetToLineup();
didResetOutBack = false;
board.isWaitingOutBack = false;
board.position.set(-8, 0.0, 192.0);
board.velocity.set(0.0, 0.0, 7.0);
board.step(DT);
assert.equal(board.isWipedOut, true, 'Contacting inside Lands End rocks must trigger wipeout');
assert.equal(wipeoutReason, 'rock');
for (let i = 0; i < 140; i++) {
  wf.step(DT);
  board.step(DT);
}
assert.equal(didResetOutBack, true, 'Rock wipeout must return surfer out the back');
console.log('[PASS] Inside Lands End rock collision -> out-the-back reset verified');

console.log('=== ALL PACIFIC FOG SURF VR PHYSICS TESTS PASSED ===');
