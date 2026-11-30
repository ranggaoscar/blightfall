// BLIGHTFALL — procedural Web Audio sound.
//
// No audio files: every effect is synthesised on demand from oscillators and a shared noise buffer.
// The context only starts after the player's first click (browser autoplay rules), and a muted flag
// keeps the whole engine silent without touching the mixer graph.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.hum = null;
    this.lastMine = 0;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);
    const len = Math.floor(this.ctx.sampleRate * 0.6);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;
    return this.ctx;
  }

  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.55, this.now, 0.05);
  }

  tone({ freq = 220, freqEnd = freq, type = 'sine', dur = 0.18, gain = 0.2, delay = 0, attack = 0.008, filter = 0 }) {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = osc;
    if (filter > 0) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      osc.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  noise({ dur = 0.16, gain = 0.18, freq = 800, q = 1, type = 'lowpass', delay = 0, sweep = 0 }) {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuffer) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (sweep !== 0) f.frequency.exponentialRampToValueAtTime(Math.max(60, freq + sweep), t0 + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  click() {
    this.tone({ freq: 620, freqEnd: 880, type: 'triangle', dur: 0.09, gain: 0.12 });
  }

  mineTick(hard = 0.6) {
    if (this.now - this.lastMine < 0.16) return;
    this.lastMine = this.now;
    this.noise({ dur: 0.07, gain: 0.1 + hard * 0.05, freq: 500 + hard * 400, type: 'bandpass', q: 1.4 });
  }

  breakBlock(kind) {
    const stone = kind === 'stone' || kind === 'cobble' || kind === 'crystal' || kind === 'ward';
    if (stone) {
      this.noise({ dur: 0.2, gain: 0.22, freq: 1400, sweep: -1000, type: 'lowpass', q: 0.8 });
      this.tone({ freq: 180, freqEnd: 90, type: 'square', dur: 0.12, gain: 0.08 });
    } else {
      this.noise({ dur: 0.15, gain: 0.18, freq: 900, sweep: -600, type: 'bandpass', q: 1.1 });
    }
  }

  placeBlock() {
    this.noise({ dur: 0.08, gain: 0.16, freq: 420, type: 'lowpass' });
    this.tone({ freq: 150, freqEnd: 110, type: 'sine', dur: 0.1, gain: 0.1 });
  }

  jump() {
    this.tone({ freq: 260, freqEnd: 380, type: 'sine', dur: 0.12, gain: 0.06 });
  }

  land(force) {
    this.noise({ dur: 0.12, gain: Math.min(0.2, 0.05 + force * 0.012), freq: 300, type: 'lowpass' });
  }

  hurt() {
    this.tone({ freq: 170, freqEnd: 70, type: 'sawtooth', dur: 0.3, gain: 0.12, filter: 900 });
    this.noise({ dur: 0.2, gain: 0.08, freq: 350, type: 'lowpass' });
  }

  craft() {
    [523, 659, 784].forEach((f, i) => this.tone({ freq: f, type: 'triangle', dur: 0.24, gain: 0.09, delay: i * 0.07 }));
  }

  purify() {
    this.tone({ freq: 880, freqEnd: 1320, type: 'sine', dur: 0.3, gain: 0.07 });
    this.tone({ freq: 1320, type: 'triangle', dur: 0.4, gain: 0.045, delay: 0.05 });
  }

  riftClear() {
    [392, 523, 659, 784, 1046].forEach((f, i) => this.tone({ freq: f, type: 'triangle', dur: 0.6, gain: 0.11, delay: i * 0.1 }));
    this.noise({ dur: 0.9, gain: 0.1, freq: 2400, sweep: -1800, type: 'bandpass' });
  }

  spread() {
    this.noise({ dur: 0.35, gain: 0.025, freq: 220, type: 'bandpass', q: 2 });
  }

  win() {
    [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone({ freq: f, type: 'triangle', dur: 1.2, gain: 0.1, delay: i * 0.16 }));
    [261, 329, 392].forEach((f, i) => this.tone({ freq: f, type: 'sine', dur: 2.4, gain: 0.05, delay: 0.5 + i * 0.1 }));
  }

  lose() {
    [330, 262, 196, 147].forEach((f, i) => this.tone({ freq: f, type: 'sawtooth', dur: 0.9, gain: 0.07, delay: i * 0.2, filter: 700 }));
  }

  /** A low continuous hum while a purifier dome is active. */
  setHum(on) {
    if (!this.ctx) {
      if (on) this.ensure();
      if (!this.ctx) return;
    }
    if (on && !this.hum) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 92;
      g.gain.value = 0.0001;
      g.gain.setTargetAtTime(0.016, this.now, 0.4);
      osc.connect(g);
      g.connect(this.master);
      osc.start();
      this.hum = { osc, g };
    } else if (!on && this.hum) {
      const { osc, g } = this.hum;
      g.gain.setTargetAtTime(0.0001, this.now, 0.25);
      setTimeout(() => {
        try {
          osc.stop();
        } catch {
          /* already stopped */
        }
      }, 900);
      this.hum = null;
    }
  }
}
