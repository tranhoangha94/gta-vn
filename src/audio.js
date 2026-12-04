// Fully synthesized audio (no asset files): engine, tyre squeal, horn, impacts, wind.
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volume = 0.6;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master && !this.muted) this.master.gain.value = v;
  }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(ctx.destination);

    // engine: two detuned saws + square sub through a low-pass
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 600;
    this.engFilter.Q.value = 3;
    this.engFilter.connect(this.engGain).connect(this.master);
    this.osc = [['sawtooth', 1], ['sawtooth', 1.007], ['square', 0.5]].map(([t, m]) => {
      const o = ctx.createOscillator();
      o.type = t;
      o.frequency.value = 40;
      const g = ctx.createGain();
      g.gain.value = t === 'square' ? 0.35 : 0.3;
      o.connect(g).connect(this.engFilter);
      o.start();
      return { o, m };
    });

    // noise source for tyres/wind/impacts
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    const mkNoise = (type, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      return { g, f };
    };
    this.tyre = mkNoise('bandpass', 1400, 6);
    this.wind = mkNoise('lowpass', 500, 0.7);
    this.city = mkNoise('lowpass', 300, 0.5);
    this.city.g.gain.value = 0.05;

    // horn
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hf = ctx.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 1800;
    hf.connect(this.hornGain).connect(this.master);
    for (const f of [392, 494]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.12;
      o.connect(g).connect(hf);
      o.start();
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  // rpm01: 0..1 within current gear, load: throttle 0..1
  updateCar(active, speed, rpm01, load, drift, boosting) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const base = 38 + rpm01 * 120 + (boosting ? 15 : 0);
    for (const { o, m } of this.osc) o.frequency.setTargetAtTime(base * m, t, 0.05);
    this.engFilter.frequency.setTargetAtTime(350 + rpm01 * 1600 + load * 900, t, 0.08);
    this.engGain.gain.setTargetAtTime(active ? 0.12 + load * 0.16 : 0, t, 0.1);
    this.tyre.g.gain.setTargetAtTime(active ? drift * 0.22 : 0, t, 0.05);
    this.wind.g.gain.setTargetAtTime(Math.min(0.25, speed / 260), t, 0.2);
  }

  horn(on) {
    if (!this.ctx) return;
    this.hornGain.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.015);
  }

  impact(strength) {
    if (!this.ctx || strength < 2) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 700 + Math.random() * 500;
    const g = ctx.createGain();
    const v = Math.min(1, strength / 15);
    g.gain.setValueAtTime(v, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35 + v * 0.3);
    src.connect(f).connect(g).connect(this.master);
    src.start();
    src.stop(ctx.currentTime + 0.8);
  }

  door() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(120, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(50, ctx.currentTime + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.4, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ctx.currentTime + 0.2);
  }
}
