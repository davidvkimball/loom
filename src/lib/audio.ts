// Every sound is synthesized with Web Audio. No audio files.

export interface Bus { gain: GainNode; send: GainNode; tone: BiquadFilterNode }

/** Optional recorded sounds (for example made with ElevenLabs Sound Effects), listed in public/samples/manifest.json. */
export interface Samples {
  pluck?: { buf: AudioBuffer; midi: number };
  kick?: AudioBuffer;
  shaker?: AudioBuffer;
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class Synth {
  ctx: AudioContext;
  out: GainNode;
  private noise: AudioBuffer;
  private verb: ConvolverNode;
  /** Where instruments play: the current run's bus. */
  dest: AudioNode;
  send: AudioNode;
  /** The chords play through this filter, so the band can brighten and dull at once. */
  padIn: AudioNode;
  samples: Samples = {};

  /** Pass a context to render offline (the self-test); otherwise a live one is made. */
  constructor(ctx?: BaseAudioContext) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = (ctx as AudioContext) ?? new AC({ latencyHint: "interactive" });
    this.out = this.ctx.createGain();
    this.out.gain.value = 0.8;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    this.out.connect(comp).connect(this.ctx.destination);

    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let k = 0; k < len; k++) d[k] = Math.random() * 2 - 1;

    // A short wooden room, made from decaying noise.
    this.verb = this.ctx.createConvolver();
    const ir = this.ctx.createBuffer(2, Math.floor(this.ctx.sampleRate * 1.6), this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let k = 0; k < data.length; k++) data[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / data.length, 3.2);
    }
    this.verb.buffer = ir;
    const wet = this.ctx.createGain();
    wet.gain.value = 0.22;
    this.verb.connect(wet).connect(this.out);
    this.dest = this.out;
    this.send = this.verb;
    this.padIn = this.out;
  }

  /** Opens a fresh bus for one run, so leaving can silence everything it scheduled. */
  openBus(): Bus {
    const gain = this.ctx.createGain();
    const send = this.ctx.createGain();
    const tone = this.ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 1100;
    tone.connect(gain);
    gain.connect(this.out);
    send.connect(this.verb);
    this.dest = gain;
    this.send = send;
    this.padIn = tone;
    return { gain, send, tone };
  }

  closeBus(bus: Bus): void {
    const t = this.ctx.currentTime;
    for (const node of [bus.gain, bus.send]) {
      node.gain.cancelScheduledValues(t);
      node.gain.setValueAtTime(node.gain.value, t);
      node.gain.linearRampToValueAtTime(0, t + 0.08);
      setTimeout(() => node.disconnect(), 200);
    }
    if (this.dest === bus.gain) { this.dest = this.out; this.send = this.verb; this.padIn = this.out; }
  }


  /**
   * Loads samples/manifest.json if it exists, for example
   * {"pluck": {"file": "pluck.mp3", "midi": 69}, "kick": "kick.mp3", "shaker": "shaker.mp3"}.
   * Anything missing or broken falls back to the synth.
   */
  async loadSamples(base = "samples/"): Promise<string[]> {
    const loaded: string[] = [];
    let manifest: Record<string, string | { file: string; midi?: number }>;
    try {
      const res = await fetch(`${base}manifest.json`);
      if (!res.ok) return loaded;
      manifest = await res.json();
    } catch { return loaded; }
    const decode = async (file: string) => {
      const res = await fetch(base + file);
      if (!res.ok) throw new Error(file);
      return this.ctx.decodeAudioData(await res.arrayBuffer());
    };
    for (const key of ["pluck", "kick", "shaker"] as const) {
      const entry = manifest[key];
      if (!entry) continue;
      const file = typeof entry === "string" ? entry : entry.file;
      try {
        const buf = await decode(file);
        if (key === "pluck") this.samples.pluck = { buf, midi: typeof entry === "string" ? 69 : entry.midi ?? 69 };
        else this.samples[key] = buf;
        loaded.push(key);
      } catch { /* keep the synth for this one */ }
    }
    return loaded;
  }

  private play(buf: AudioBuffer, t: number, level: number, rate = 1, toSend = false): void {
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = level;
    src.connect(g).connect(this.dest);
    if (toSend) g.connect(this.send);
    src.start(t);
  }

  resume(): Promise<void> {
    return this.ctx.state === "running" ? Promise.resolve() : this.ctx.resume();
  }

  private env(t: number, peak: number, attack: number, decay: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  /** The player's pick: a plucked, kalimba-like tone. Bright when perfect. */
  pluck(midi: number, t: number, bright = true, level = 1): void {
    const sp = this.samples.pluck;
    if (sp) { this.play(sp.buf, t, (bright ? 0.9 : 0.6) * level, Math.pow(2, (midi - sp.midi) / 12), true); return; }
    const f = mtof(midi);
    const g = this.env(t, (bright ? 0.32 : 0.22) * level, 0.004, 1.1);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(bright ? 5200 : 2600, t);
    lp.frequency.exponentialRampToValueAtTime(900, t + 0.5);
    const a = this.ctx.createOscillator();
    a.type = "triangle";
    a.frequency.value = f;
    const b = this.ctx.createOscillator();
    b.type = "sine";
    b.frequency.value = f * 2.01;
    const bg = this.ctx.createGain();
    bg.gain.value = 0.25;
    a.connect(lp);
    b.connect(bg).connect(lp);
    lp.connect(g);
    g.connect(this.dest);
    g.connect(this.send);
    a.start(t); b.start(t);
    a.stop(t + 1.3); b.stop(t + 1.3);
  }

  /** A dull wooden knock for a tap with no pick to meet. */
  knock(t: number): void {
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(240, t);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.06);
    const g = this.env(t, 0.12, 0.002, 0.08);
    o.connect(g).connect(this.dest);
    o.start(t); o.stop(t + 0.12);
  }

  /** The beater hitting the fell: a soft low thump, used as the kick. */
  beater(t: number, level = 0.5): void {
    if (this.samples.kick) { this.play(this.samples.kick, t, level * 1.6); return; }
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const g = this.env(t, level, 0.003, 0.28);
    o.connect(g).connect(this.dest);
    o.start(t); o.stop(t + 0.35);
    // A short wooden click on top, so the kick reads on small speakers.
    const c = this.ctx.createBufferSource();
    c.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1500;
    bp.Q.value = 1.4;
    const cg = this.env(t, level * 0.35, 0.001, 0.025);
    c.connect(bp).connect(cg).connect(this.dest);
    c.start(t, Math.random() * 0.5, 0.05);
  }

  /** A thread snapping: a missed pick. */
  snap(t: number): void {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(2400, t);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.12);
    bp.Q.value = 6;
    const g = this.env(t, 0.2, 0.002, 0.13);
    s.connect(bp).connect(g).connect(this.dest);
    s.start(t, Math.random() * 0.5, 0.16);
  }

  /** The shuttle sliding through the shed: a short brushed noise. */
  shuttle(t: number, level = 0.06): void {
    if (this.samples.shaker) { this.play(this.samples.shaker, t, level * 6); return; }
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 5200;
    bp.Q.value = 0.9;
    const g = this.env(t, level, 0.012, 0.07);
    s.connect(bp).connect(g).connect(this.dest);
    s.start(t, Math.random() * 0.5, 0.12);
  }

  bass(midi: number, t: number, dur: number, level = 1): void {
    // A filtered triangle, so the bass keeps some harmonics on laptop speakers.
    const o = this.ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = mtof(midi);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 700;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22 * level, t + 0.02);
    g.gain.setTargetAtTime(0.0001, t + dur * 0.7, dur * 0.12);
    o.connect(lp).connect(g).connect(this.dest);
    o.start(t); o.stop(t + dur + 0.2);
  }

  /** How bright the band plays, 0 (bare) to 1 (open). A drop is quick, a rise is slow. */
  warmth(bus: Bus | null, w: number): void {
    if (!bus) return;
    const t = this.ctx.currentTime;
    const f = bus.tone.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t);
    f.setTargetAtTime(1100 + Math.max(0, Math.min(1, w)) * 1900, t, w <= 0 ? 0.03 : 0.4);
  }

  /** A soft reed-organ chord under each bar. */
  pad(midis: number[], t: number, dur: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3200;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.25);
    g.gain.setTargetAtTime(0.0001, t + dur - 0.1, 0.12);
    lp.connect(g);
    g.connect(this.padIn);
    g.connect(this.send);
    for (const m of midis) {
      for (const det of [-6, 6]) {
        const o = this.ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(m);
        o.detune.value = det;
        o.connect(lp);
        o.start(t); o.stop(t + dur + 0.6);
      }
    }
  }
}

/**
 * Renders every instrument offline and returns the peak level. Used by the
 * headless check (?audiotest), since a headless browser never runs a live context.
 */
export async function selfTest(): Promise<{ peak: number; rms: number; ok: boolean }> {
  const rate = 44100;
  const off = new OfflineAudioContext(2, rate * 4, rate);
  const s = new Synth(off);
  const bus = s.openBus();
  s.warmth(bus, 1);
  s.pad([57, 61, 64], 0.05, 1.5);
  s.bass(45, 0.05, 1);
  s.beater(0.05, 0.5);
  s.shuttle(0.3, 0.07);
  s.pluck(69, 0.5, true);
  s.pluck(72, 0.9, false);
  s.knock(1.2);
  s.snap(1.4);
  s.warmth(bus, 0);
  const buf = await off.startRendering();
  const d = buf.getChannelData(0);
  let peak = 0, sum = 0;
  for (let k = 0; k < d.length; k++) { const v = Math.abs(d[k]); if (v > peak) peak = v; sum += v * v; }
  const rms = Math.sqrt(sum / d.length);
  return { peak: Math.round(peak * 1000) / 1000, rms: Math.round(rms * 1000) / 1000, ok: peak > 0.05 && peak <= 1 && Number.isFinite(rms) };
}
