/**
 * Pacific Fog Procedural Web Audio Soundscape:
 * - Deep rolling Pacific ocean swell & carve/wipeout splashes
 * - Occasional haunting distant Golden Gate foghorn echoing across the bay
 * - Sleepy 1970s San Francisco late-night jazz (warm Fender Rhodes chords, mellow upright bass,
 *   and breathy tenor saxophone melody through a smoky tape-delay bus)
 * - Independent Sound ON/OFF and Jazz ON/OFF toggles
 */
export class CoastalAudio {
  constructor() {
    this._ctx = null;
    this._masterGain = null;
    this._surfGain = null;
    this._surfFilter = null;
    this._splashGain = null;
    this._jazzGain = null;
    this._jazzDelay = null;
    this._noiseBuf = null;

    this._started = false;
    this._enabled = true;
    this._jazzEnabled = true;
    this._phase = 0.0;
    this._foghornTimer = 8.0;
    this._jazzStepTimer = 0.4;
    this._jazzBar = 0;
    this._jazzBeat = 0;
  }

  setEnabled(enabled) {
    this._enabled = Boolean(enabled);
    if (this._ctx && this._masterGain) {
      this._masterGain.gain.setTargetAtTime(this._enabled ? 1.0 : 0.0, this._ctx.currentTime, 0.05);
    }
  }

  setJazzEnabled(enabled) {
    this._jazzEnabled = Boolean(enabled);
    if (this._ctx && this._jazzGain) {
      this._jazzGain.gain.setTargetAtTime(this._jazzEnabled ? 0.52 : 0.0, this._ctx.currentTime, 0.12);
    }
  }

  start() {
    if (this._started) {
      if (this._ctx && this._ctx.state === 'suspended') this._ctx.resume();
      this.setEnabled(this._enabled);
      this.setJazzEnabled(this._jazzEnabled);
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this._ctx = new AudioCtx();
    const sr = this._ctx.sampleRate;
    const len = sr * 3;
    const buf = this._ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.12) * 0.65));
    }
    this._noiseBuf = buf;

    this._masterGain = this._ctx.createGain();
    this._masterGain.gain.value = this._enabled ? 1.0 : 0.0;
    this._masterGain.connect(this._ctx.destination);

    // 1. Deep Rolling Pacific Swell Bed
    const surfSrc = this._ctx.createBufferSource();
    surfSrc.buffer = buf;
    surfSrc.loop = true;

    this._surfFilter = this._ctx.createBiquadFilter();
    this._surfFilter.type = 'lowpass';
    this._surfFilter.frequency.value = 340;
    this._surfFilter.Q.value = 1.1;

    this._surfGain = this._ctx.createGain();
    this._surfGain.gain.value = 0.11;

    surfSrc.connect(this._surfFilter);
    this._surfFilter.connect(this._surfGain);
    this._surfGain.connect(this._masterGain);
    surfSrc.start();

    // 2. Splash / Spray Burst Bus
    const splashSrc = this._ctx.createBufferSource();
    splashSrc.buffer = buf;
    splashSrc.loop = true;
    const splashFilter = this._ctx.createBiquadFilter();
    splashFilter.type = 'bandpass';
    splashFilter.frequency.value = 1050;
    this._splashGain = this._ctx.createGain();
    this._splashGain.gain.value = 0.0;

    splashSrc.connect(splashFilter);
    splashFilter.connect(this._splashGain);
    this._splashGain.connect(this._masterGain);
    splashSrc.start();

    // 3. Sleepy 70s San Francisco Jazz Bus (warm tape lowpass + dreamy slapback delay)
    this._jazzGain = this._ctx.createGain();
    this._jazzGain.gain.value = this._jazzEnabled ? 0.52 : 0.0;

    const tapeWarm = this._ctx.createBiquadFilter();
    tapeWarm.type = 'lowpass';
    tapeWarm.frequency.value = 1650;
    tapeWarm.Q.value = 0.7;

    const delay = this._ctx.createDelay(1.0);
    delay.delayTime.value = 0.42;
    const delayFb = this._ctx.createGain();
    delayFb.gain.value = 0.34;
    const delayFilter = this._ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 950;
    const delayWet = this._ctx.createGain();
    delayWet.gain.value = 0.35;

    this._jazzBus = tapeWarm;
    tapeWarm.connect(this._jazzGain);
    tapeWarm.connect(delay);
    delay.connect(delayFilter);
    delayFilter.connect(delayFb);
    delayFb.connect(delay);
    delayFilter.connect(delayWet);
    delayWet.connect(this._jazzGain);
    this._jazzGain.connect(this._masterGain);

    this._started = true;
  }

  triggerSplash(intensity = 0.5) {
    if (!this._ctx || !this._splashGain || !this._enabled) return;
    const now = this._ctx.currentTime;
    this._splashGain.gain.cancelScheduledValues(now);
    this._splashGain.gain.setValueAtTime(Math.min(0.24, intensity * 0.22), now);
    this._splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
  }

  _triggerFoghorn() {
    if (!this._ctx || !this._masterGain || !this._enabled) return;
    const now = this._ctx.currentTime;

    // Classic distant Golden Gate two-tone low brass foghorn (E2 + A2) veiled in coastal fog
    const out = this._ctx.createGain();
    out.gain.setValueAtTime(0.0001, now);
    out.gain.linearRampToValueAtTime(0.055, now + 1.1);
    out.gain.setValueAtTime(0.052, now + 2.5);
    out.gain.exponentialRampToValueAtTime(0.0001, now + 4.8);

    const lp = this._ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 250;
    lp.Q.value = 1.6;

    for (const freq of [82.41, 110.0, 164.81]) {
      const osc = this._ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.992, now + 4.6);
      const g = this._ctx.createGain();
      g.gain.value = freq > 140 ? 0.18 : 0.42;
      osc.connect(g);
      g.connect(lp);
      osc.start(now);
      osc.stop(now + 4.9);
    }

    lp.connect(out);
    out.connect(this._masterGain);
  }

  _playRhodesChord(freqs, durSec) {
    if (!this._ctx || !this._jazzBus) return;
    const now = this._ctx.currentTime;
    freqs.forEach((f, idx) => {
      const t0 = now + idx * 0.045; // Gentle lazy roll
      const osc = this._ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);

      const tine = this._ctx.createOscillator();
      tine.type = 'triangle';
      tine.frequency.setValueAtTime(f * 2.0, t0);

      const g = this._ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.042, t0 + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + durSec);

      const tg = this._ctx.createGain();
      tg.gain.setValueAtTime(0.014, t0);
      tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);

      osc.connect(g);
      tine.connect(tg);
      tg.connect(g);
      g.connect(this._jazzBus);

      osc.start(t0);
      tine.start(t0);
      osc.stop(t0 + durSec + 0.05);
      tine.stop(t0 + 0.42);
    });
  }

  _playUprightBass(freq, durSec) {
    if (!this._ctx || !this._jazzBus) return;
    const now = this._ctx.currentTime;
    const osc = this._ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    const lp = this._ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(320, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + durSec);

    const g = this._ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + durSec);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this._jazzBus);

    osc.start(now);
    osc.stop(now + durSec + 0.04);
  }

  _playSleepySaxNote(freq, durSec, vel = 0.075) {
    if (!this._ctx || !this._jazzBus) return;
    const now = this._ctx.currentTime;

    // Warm breathy 70s tenor saxophone (detuned saw + triangle + formant filter + slow vibrato + air breath)
    const osc1 = this._ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq * 0.985, now); // Lazy bluesy scoop into pitch
    osc1.frequency.exponentialRampToValueAtTime(freq, now + 0.14);

    const osc2 = this._ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 1.003, now);

    // Gentle expressive vibrato blooming after note attack
    const vib = this._ctx.createOscillator();
    vib.type = 'sine';
    vib.frequency.value = 4.6;
    const vibGain = this._ctx.createGain();
    vibGain.gain.setValueAtTime(0.0, now);
    vibGain.gain.linearRampToValueAtTime(freq * 0.009, now + Math.min(0.45, durSec * 0.5));
    vib.connect(vibGain);
    vibGain.connect(osc1.frequency);
    vibGain.connect(osc2.frequency);

    const formant = this._ctx.createBiquadFilter();
    formant.type = 'lowpass';
    formant.frequency.setValueAtTime(520, now);
    formant.frequency.linearRampToValueAtTime(860, now + 0.22);
    formant.frequency.linearRampToValueAtTime(560, now + durSec);
    formant.Q.value = 2.4;

    const env = this._ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(vel, now + 0.16);
    env.gain.setValueAtTime(vel * 0.86, now + durSec * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, now + durSec);

    osc1.connect(formant);
    osc2.connect(formant);

    // Soft breath air layer for smoky sax realism
    if (this._noiseBuf) {
      const breath = this._ctx.createBufferSource();
      breath.buffer = this._noiseBuf;
      breath.loop = true;
      const bp = this._ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1850;
      bp.Q.value = 1.8;
      const bg = this._ctx.createGain();
      bg.gain.setValueAtTime(0.0001, now);
      bg.gain.linearRampToValueAtTime(vel * 0.18, now + 0.14);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
      breath.connect(bp);
      bp.connect(bg);
      bg.connect(this._jazzBus);
      breath.start(now);
      breath.stop(now + durSec + 0.05);
    }

    formant.connect(env);
    env.connect(this._jazzBus);

    osc1.start(now);
    osc2.start(now);
    vib.start(now);
    osc1.stop(now + durSec + 0.06);
    osc2.stop(now + durSec + 0.06);
    vib.stop(now + durSec + 0.06);
  }

  _stepJazz() {
    if (!this._jazzEnabled || !this._enabled) return;

    // 4-bar soulful 1970s San Francisco minor-9th jazz progression (Dm9 -> G13 -> Cmaj9 -> A7alt)
    const chords = [
      [146.83, 174.61, 220.00, 261.63, 329.63], // Dm9
      [196.00, 246.94, 293.66, 329.63, 349.23], // G13
      [130.81, 164.81, 196.00, 246.94, 293.66], // Cmaj9
      [110.00, 155.56, 196.00, 233.08, 261.63], // A7alt
    ];
    const bassLine = [
      [73.42, 110.00], // D2, A2
      [98.00, 73.42],  // G2, D2
      [65.41, 98.00],  // C2, G2
      [55.00, 82.41],  // A1, E2
    ];
    // Sparse, sleepy tenor sax phrases (null = rest / breathing room)
    const saxPhrases = [
      [329.63, null, 293.66, 261.63], // E4 ... D4 C4
      [246.94, null, null, 293.66],   // B3 ...... D4
      [329.63, 392.00, 349.23, null], // E4 G4 F4 ...
      [329.63, null, 261.63, null],   // E4 ... C4 ...
      [440.00, null, 392.00, 349.23], // A4 ... G4 F4
      [329.63, null, 293.66, null],   // E4 ... D4 ...
      [261.63, 293.66, 329.63, null], // C4 D4 E4 ...
      [null, null, 220.00, null],     // ...... A3 ...
    ];

    const bar = this._jazzBar % 4;
    const beat = this._jazzBeat;

    if (beat === 0) {
      this._playRhodesChord(chords[bar], 3.4);
      this._playUprightBass(bassLine[bar][0], 1.65);
    } else if (beat === 2) {
      this._playUprightBass(bassLine[bar][1], 1.65);
    }

    const phrase = saxPhrases[this._jazzBar % saxPhrases.length];
    const saxFreq = phrase[beat];
    if (saxFreq) {
      const nextNote = phrase[(beat + 1) % 4];
      const dur = nextNote ? 1.15 : 1.95;
      this._playSleepySaxNote(saxFreq, dur, 0.072);
    }

    this._jazzBeat = (this._jazzBeat + 1) % 4;
    if (this._jazzBeat === 0) {
      this._jazzBar = (this._jazzBar + 1) % 8;
    }
  }

  update(delta, speedMps, isRiding) {
    if (!this._ctx || !this._surfGain || !this._surfFilter) return;
    this._phase += delta * 0.42;
    const surfAmp = 0.10 + 0.03 * Math.sin(this._phase) + Math.min(speedMps / 14.0, 1.0) * 0.15 + (isRiding ? 0.07 : 0.0);
    const freq = 290 + speedMps * 68 + (isRiding ? 190 : 0);
    this._surfGain.gain.setTargetAtTime(surfAmp, this._ctx.currentTime, 0.08);
    this._surfFilter.frequency.setTargetAtTime(freq, this._ctx.currentTime, 0.08);

    // Distant Golden Gate foghorn every ~19-25s
    this._foghornTimer -= delta;
    if (this._foghornTimer <= 0.0) {
      this._foghornTimer = 19.0 + Math.random() * 6.5;
      this._triggerFoghorn();
    }

    // Sleepy 66 BPM late-night SF jazz step
    this._jazzStepTimer -= delta;
    if (this._jazzStepTimer <= 0.0) {
      this._jazzStepTimer = 0.91; // ~66 BPM lazy swing tempo
      this._stepJazz();
    }
  }
}
