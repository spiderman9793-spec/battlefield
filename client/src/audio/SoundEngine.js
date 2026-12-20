/**
 * Multi-Layered Kinetic Web Audio Synthesizer + Adaptive Procedural Music + Pro SFX
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.muffleFilter = null;
    this.noiseBuffer = null;

    this.muted = localStorage.getItem('ra_muted') === '1';
    this.musicVol = Number(localStorage.getItem('ra_music_vol') ?? 0.35);
    this.sfxVol = Number(localStorage.getItem('ra_sfx_vol') ?? 0.75);

    this.musicMode = 'OFF'; // 'OFF' | 'MENU' | 'COMBAT' | 'BOSS'
    this._seqTimer = null;
    this._seqStep = 0;
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();

      this.muffleFilter = this.ctx.createBiquadFilter();
      this.muffleFilter.type = 'lowpass';
      this.muffleFilter.frequency.value = 18000;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVol;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVol * 0.28;

      this.sfxGain.connect(this.muffleFilter);
      this.muffleFilter.connect(this.masterGain);
      this.musicGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      // Pre-generate 1s white noise buffer
      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < sr; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = !!muted;
    localStorage.setItem('ra_muted', this.muted ? '1' : '0');
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.45, this.ctx.currentTime, 0.04);
    }
  }

  setMusicVolume(v) {
    this.musicVol = Math.max(0, Math.min(1, Number(v)));
    localStorage.setItem('ra_music_vol', String(this.musicVol));
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicVol * 0.28, this.ctx.currentTime, 0.05);
    }
  }

  setSfxVolume(v) {
    this.sfxVol = Math.max(0, Math.min(1, Number(v)));
    localStorage.setItem('ra_sfx_vol', String(this.sfxVol));
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVol, this.ctx.currentTime, 0.05);
    }
  }

  startMusic(mode = 'MENU') {
    if (this.musicMode === mode && this._seqTimer) return;
    this.musicMode = mode;
    if (this._seqTimer) {
      clearInterval(this._seqTimer);
      this._seqTimer = null;
    }
    if (mode === 'OFF') return;
    this.ensureContext();
    this._seqStep = 0;

    const tempoMs = mode === 'BOSS' ? 115 : mode === 'COMBAT' ? 132 : 220;
    this._seqTimer = setInterval(() => this._tickMusicStep(), tempoMs);
  }

  stopMusic() {
    this.musicMode = 'OFF';
    if (this._seqTimer) {
      clearInterval(this._seqTimer);
      this._seqTimer = null;
    }
  }

  _tickMusicStep() {
    if (this.muted || this.musicVol <= 0.01 || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const step = this._seqStep++ % 16;

    if (this.musicMode === 'MENU') {
      // Chill futuristic cyberpunk ambient pad + sparse bass pulse
      const bassRoots = [55.0, 55.0, 65.41, 49.0]; // A1, C2, G1
      if (step % 4 === 0) {
        const freq = bassRoots[Math.floor(step / 4) % bassRoots.length];
        this._musicNote(freq, 'triangle', 0.38, 0.45, now, 320);
      }
      const arp = [220, 261.63, 329.63, 392.0, 440.0, 392.0, 329.63, 261.63];
      if (step % 2 === 0) {
        this._musicNote(arp[(step / 2) % arp.length], 'sine', 0.16, 0.22, now, 1200);
      }
      return;
    }

    // COMBAT & BOSS: Driving cyber-action pulse
    const isBoss = this.musicMode === 'BOSS';
    const scale = isBoss ? [51.91, 51.91, 58.27, 61.74] : [55.0, 55.0, 65.41, 73.42];
    const barRoot = scale[Math.floor(this._seqStep / 16) % scale.length];

    // Driving 16th-note saw bass on offbeats + accents
    if (step % 2 === 0 || isBoss) {
      const f = step % 4 === 2 ? barRoot * 2 : barRoot;
      this._musicNote(f, 'sawtooth', step % 2 === 0 ? 0.32 : 0.18, 0.11, now, isBoss ? 680 : 480);
    }

    // Kick on 0, 4, 8, 12
    if (step % 4 === 0) {
      const k = this.ctx.createOscillator();
      const kg = this.ctx.createGain();
      k.type = 'sine';
      k.frequency.setValueAtTime(115, now);
      k.frequency.exponentialRampToValueAtTime(36, now + 0.09);
      kg.gain.setValueAtTime(0.45, now);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      k.connect(kg);
      kg.connect(this.musicGain);
      k.start(now);
      k.stop(now + 0.12);
    }

    // Snappy snare/hat groove
    if (step === 4 || step === 12) {
      this._playMusicNoise(0.09, 1800, 0.22, now);
    } else if (step % 2 === 1) {
      this._playMusicNoise(0.03, 5500, 0.09, now);
    }

    // Lead synth motif
    const leadPattern = isBoss
      ? [329.63, 0, 349.23, 0, 440, 0, 392, 349.23, 329.63, 0, 293.66, 0, 261.63, 0, 246.94, 0]
      : [440, 0, 523.25, 0, 587.33, 0, 523.25, 440, 392, 0, 440, 0, 523.25, 0, 659.25, 0];
    const leadFreq = leadPattern[step];
    if (leadFreq > 0) {
      this._musicNote(leadFreq, 'square', 0.11, 0.12, now, 1800);
    }
  }

  _musicNote(freq, type, vol, dur, now, lpFreq = 900) {
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(lpFreq, now);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.musicGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  _playMusicNoise(dur, freq, vol, now) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(freq, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicGain);
    src.start(now);
    src.stop(now + dur + 0.01);
  }

  setFlashedMuffle(durationMs) {
    const ctx = this.ensureContext();
    if (!ctx || !this.muffleFilter) return;
    const now = ctx.currentTime;
    this.muffleFilter.frequency.cancelScheduledValues(now);
    this.muffleFilter.frequency.setValueAtTime(400, now);
    this.muffleFilter.frequency.exponentialRampToValueAtTime(18000, now + durationMs / 1000);
  }

  _playNoiseBurst(durationSec, filterFreq, gainAmt, q = 1.0) {
    if (!this.ctx || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainAmt, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + durationSec + 0.01);
  }

  playUiClick() {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.035);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playFootstep() {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    this._playNoiseBurst(0.055, 290 + Math.random() * 60, 0.14, 0.9);
  }

  playReload() {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    // Mag-out click + slide lock clack
    [0, 0.22].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 340 : 520, now + offset);
      osc.frequency.exponentialRampToValueAtTime(idx === 0 ? 180 : 880, now + offset + 0.05);
      g.gain.setValueAtTime(0.18, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });
    this._playNoiseBurst(0.06, 2600, 0.16, 1.8);
  }

  playStreak(streakCount) {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    const notes = streakCount >= 4 ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.07);
      g.gain.setValueAtTime(0.24, now + idx * 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.24);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.25);
    });
  }

  playWaveHorn(isBoss = false) {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(isBoss ? 110 : 196, now);
    osc.frequency.linearRampToValueAtTime(isBoss ? 82.41 : 246.94, now + 0.45);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.58);
  }

  playBlaster(weaponId) {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;

    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'triangle';

    const crack = ctx.createOscillator();
    const crackGain = ctx.createGain();
    crack.type = 'sawtooth';

    if (weaponId === 'blaster_precision_rail') {
      this._playNoiseBurst(0.24, 1800, 0.55, 0.8);
      punch.frequency.setValueAtTime(180, now);
      punch.frequency.exponentialRampToValueAtTime(36, now + 0.22);
      punchGain.gain.setValueAtTime(0.6, now);
      punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      crack.frequency.setValueAtTime(1900, now);
      crack.frequency.exponentialRampToValueAtTime(140, now + 0.20);
      crackGain.gain.setValueAtTime(0.25, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    } else if (weaponId === 'blaster_scatter_shotgun') {
      this._playNoiseBurst(0.20, 900, 0.72, 0.6);
      punch.frequency.setValueAtTime(145, now);
      punch.frequency.exponentialRampToValueAtTime(32, now + 0.18);
      punchGain.gain.setValueAtTime(0.65, now);
      punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      crack.frequency.setValueAtTime(420, now);
      crack.frequency.exponentialRampToValueAtTime(65, now + 0.14);
      crackGain.gain.setValueAtTime(0.22, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    } else if (weaponId === 'blaster_rapid_smg') {
      this._playNoiseBurst(0.06, 2400, 0.34, 1.2);
      punch.frequency.setValueAtTime(210, now);
      punch.frequency.exponentialRampToValueAtTime(65, now + 0.055);
      punchGain.gain.setValueAtTime(0.38, now);
      punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      crack.frequency.setValueAtTime(880, now);
      crack.frequency.exponentialRampToValueAtTime(240, now + 0.05);
      crackGain.gain.setValueAtTime(0.14, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    } else {
      this._playNoiseBurst(0.095, 1950, 0.44, 0.9);
      punch.frequency.setValueAtTime(175, now);
      punch.frequency.exponentialRampToValueAtTime(48, now + 0.09);
      punchGain.gain.setValueAtTime(0.50, now);
      punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

      crack.frequency.setValueAtTime(760, now);
      crack.frequency.exponentialRampToValueAtTime(180, now + 0.08);
      crackGain.gain.setValueAtTime(0.16, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    }

    punch.connect(punchGain);
    punchGain.connect(this.sfxGain);
    punch.start(now);
    punch.stop(now + 0.25);

    crack.connect(crackGain);
    crackGain.connect(this.sfxGain);
    crack.start(now);
    crack.stop(now + 0.25);
  }

  playHit(outcome) {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';

    if (outcome === 'HIT_ELIMINATION') {
      this._playNoiseBurst(0.08, 3200, 0.25, 2.0);
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.setValueAtTime(1180, now + 0.055);
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.20);
    } else if (outcome === 'HIT_CRIT_HEAD') {
      // Iconic metallic helmet dink + crisp transient
      this._playNoiseBurst(0.04, 4600, 0.30, 3.0);
      osc.frequency.setValueAtTime(1760, now);
      osc.frequency.exponentialRampToValueAtTime(2420, now + 0.085);
      gain.gain.setValueAtTime(0.34, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    } else if (outcome === 'HIT_SHIELD') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.08);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    } else {
      this._playNoiseBurst(0.025, 3600, 0.20, 2.5);
      osc.frequency.setValueAtTime(920, now);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    }

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  playOverheat() {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    this._playNoiseBurst(0.45, 2800, 0.35, 1.5);
  }

  playExplosion() {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    this._playNoiseBurst(0.65, 320, 0.95, 0.5);
    const sub = ctx.createOscillator();
    const gain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.55);
    gain.gain.setValueAtTime(0.85, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.60);
    sub.connect(gain);
    gain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.62);
  }

  playDropClaim() {
    const ctx = this.ensureContext();
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.setValueAtTime(659.25, now + 0.07);
    osc.frequency.setValueAtTime(783.99, now + 0.14);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.34);
  }
}
