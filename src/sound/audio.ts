export class GameAudio {
  private ctx: AudioContext | null = null;
  private busGain: GainNode | null = null;
  private busOsc: OscillatorNode | null = null;
  private chatterSrc: AudioBufferSourceNode | null = null;
  private cableOsc: OscillatorNode | null = null;
  private cableGain: GainNode | null = null;
  private city: { master: GainNode; pulse: GainNode; high: GainNode; stop: () => void } | null = null;
  private cityWanted = false;
  private tension = 0.3;
  private beat = 0;
  private beatTimer: number | null = null;
  private lastScatter = 0;
  private muted = false;
  private lastHeartbeat = 0;
  private lastHorn = 0;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.muted) {
      this.stopBusAmbience();
      this.stopCableHum();
      this.silenceCity();
    } else if (this.cityWanted) {
      this.unlock();
      this.startCity();
    }
  }

  private noise(seconds: number, shape: (t: number) => number): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * shape(i / length);
    return buffer;
  }

  private burst(buffer: AudioBuffer, type: BiquadFilterType, frequency: number, q: number, volume: number, delay = 0): void {
    const ctx = this.ctx!;
    const at = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(at);
  }

  private tone(type: OscillatorType, from: number, to: number, seconds: number, volume: number, delay = 0, out?: AudioNode): void {
    const ctx = this.ctx!;
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(gain).connect(out ?? ctx.destination);
    osc.start(at);
    osc.stop(at + seconds + 0.02);
  }

  /** Rain, far traffic, and a low score that tightens as the battery runs down. */
  public startCity(): void {
    this.cityWanted = true;
    // Each run counts time from zero, so old timestamps would silence the horn and heartbeat.
    this.lastHorn = -10;
    this.lastHeartbeat = -10;
    if (this.muted || !this.ctx || this.city) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(1, now + 1.6);
    master.connect(ctx.destination);

    const wash = this.noise(3, () => 1);
    const sources: AudioScheduledSourceNode[] = [];
    const layer = (type: BiquadFilterType, frequency: number, q: number, volume: number, rate: number) => {
      const src = ctx.createBufferSource();
      src.buffer = wash;
      src.loop = true;
      src.playbackRate.value = rate;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      src.connect(filter).connect(gain).connect(master);
      src.start(now);
      sources.push(src);
    };
    layer("highpass", 3400, 0.4, 0.016, 1);
    layer("bandpass", 900, 0.6, 0.02, 0.8);
    layer("lowpass", 150, 0.7, 0.085, 0.45);

    const high = ctx.createGain();
    high.gain.value = 0;
    high.connect(master);
    for (const [f, d] of [[146.8, 0], [174.6, 5], [220, -6]]) {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = f;
      osc.detune.value = d;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 520;
      const gain = ctx.createGain();
      gain.gain.value = 0.012;
      osc.connect(filter).connect(gain).connect(high);
      osc.start(now);
      sources.push(osc);
    }
    const pulse = ctx.createGain();
    pulse.gain.value = 0.7;
    pulse.connect(master);

    this.city = {
      master,
      pulse,
      high,
      stop: () => {
        for (const s of sources) {
          try {
            s.stop();
          } catch {
            // Already stopped.
          }
        }
        master.disconnect();
      },
    };
    this.beat = 0;
    this.scheduleBeat();
  }

  private scheduleBeat(): void {
    if (this.beatTimer !== null) window.clearTimeout(this.beatTimer);
    const tick = () => {
      if (!this.city || !this.ctx) return;
      const t = this.tension;
      const step = this.beat % 16;
      const root = [55, 55, 65.4, 49][Math.floor(this.beat / 32) % 4];
      // A muted hand-drum pattern: the low stroke carries it, the rest arrive with tension.
      if (step === 0 || step === 6 || step === 10) this.tone("sine", root * 2.1, root, 0.26, 0.11 + t * 0.06, 0, this.city.pulse);
      if (t > 0.42 && (step === 3 || step === 8 || step === 13)) this.tone("triangle", 330, 210, 0.07, 0.018 + t * 0.02, 0, this.city.pulse);
      if (t > 0.62 && step % 2 === 0) this.tone("square", root * 4, root * 4, 0.09, 0.006 + t * 0.006, 0, this.city.pulse);
      this.beat += 1;
      this.beatTimer = window.setTimeout(tick, 60000 / (96 + t * 34) / 4);
    };
    tick();
  }

  private silenceCity(): void {
    if (this.beatTimer !== null) window.clearTimeout(this.beatTimer);
    this.beatTimer = null;
    this.city?.stop();
    this.city = null;
  }

  public stopCity(): void {
    this.cityWanted = false;
    this.silenceCity();
  }

  public duck(on: boolean): void {
    if (this.city && this.ctx) this.city.master.gain.setTargetAtTime(on ? 0.12 : 1, this.ctx.currentTime, 0.12);
  }

  public setTension(value: number): void {
    this.tension += (value - this.tension) * 0.05;
    if (this.city && this.ctx) this.city.high.gain.setTargetAtTime(Math.max(0, this.tension - 0.3) * 1.3, this.ctx.currentTime, 0.4);
  }

  public playStep(weight: number): void {
    if (this.muted || !this.ctx) return;
    this.burst(this.noise(0.07, (t) => Math.exp(-t * 7)), "bandpass", 420 + Math.random() * 260, 0.9, 0.05 * weight);
    this.burst(this.noise(0.12, (t) => Math.sin(t * Math.PI) * (1 - t)), "highpass", 2600, 0.5, 0.016 * weight, 0.015);
  }

  public playImpact(weight: number): void {
    if (this.muted || !this.ctx) return;
    this.tone("sine", 130, 38, 0.38, 0.34 * weight);
    this.burst(this.noise(0.26, (t) => Math.exp(-t * 6)), "lowpass", 900, 0.6, 0.3 * weight);
  }

  public playScatter(weight: number): void {
    if (this.muted || !this.ctx || this.ctx.currentTime - this.lastScatter < 0.07) return;
    this.lastScatter = this.ctx.currentTime;
    for (let i = 0; i < 3; i += 1) this.burst(this.noise(0.09, (t) => Math.exp(-t * 9)), "bandpass", 500 + Math.random() * 1500, 2.4, 0.12 * weight, i * (0.03 + Math.random() * 0.05));
  }

  public playRefused(): void {
    if (this.muted || !this.ctx) return;
    this.tone("triangle", 196, 185, 0.16, 0.1);
    this.tone("triangle", 147, 138, 0.3, 0.1, 0.15);
  }

  public playEnding(won: boolean): void {
    if (this.muted || !this.ctx) return;
    const notes = won ? [293.7, 370, 440, 587.3] : [220, 174.6, 146.8, 110];
    notes.forEach((n, i) => this.tone("triangle", n, n, 1.3 - i * 0.1, 0.085, i * (won ? 0.13 : 0.24)));
  }

  public playTap(): void {
    if (this.muted || !this.ctx) return;
    this.tone("sine", 520, 390, 0.07, 0.05);
  }

  public playMessage(): void {
    if (this.muted || !this.ctx) return;
    this.tone("sine", 980, 980, 0.12, 0.06);
    this.tone("sine", 1320, 1320, 0.26, 0.06, 0.1);
  }

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
  }

  public startBusAmbience(): void {
    if (this.muted || !this.ctx || this.busOsc) return;
    const now = this.ctx.currentTime;
    const master = this.ctx.createGain();
    master.gain.setValueAtTime(0.06, now);
    master.connect(this.ctx.destination);

    // Low engine hum.
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(56, now);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(125, now);
    osc.connect(lp);
    lp.connect(master);
    osc.start(now);

    // Muffled crowd chatter via band-passed noise.
    const len = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      data[i] = (Math.random() * 2 - 1) * 0.35;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(420, now);
    bp.Q.setValueAtTime(2.2, now);
    const chatterGain = this.ctx.createGain();
    chatterGain.gain.setValueAtTime(0.35, now);
    src.connect(bp);
    bp.connect(chatterGain);
    chatterGain.connect(master);
    src.start(now);

    this.busGain = master;
    this.busOsc = osc;
    this.chatterSrc = src;
  }

  public stopBusAmbience(): void {
    if (this.busOsc) {
      try {
        this.busOsc.stop();
      } catch {
        // Already stopped.
      }
      this.busOsc.disconnect();
      this.busOsc = null;
    }
    if (this.chatterSrc) {
      try {
        this.chatterSrc.stop();
      } catch {
        // Already stopped.
      }
      this.chatterSrc.disconnect();
      this.chatterSrc = null;
    }
    if (this.busGain) {
      this.busGain.disconnect();
      this.busGain = null;
    }
  }

  public playSnatch(): void {
    this.stopBusAmbience();
    if (this.muted || !this.ctx) return;
    // Half a second of dead silence before the street rush hits.
    const start = this.ctx.currentTime + 0.5;
    const len = Math.floor(this.ctx.sampleRate * 0.6);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.45));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(600, start);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.6);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(start);
  }

  public playFarMessageTone(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.setValueAtTime(1320, now + 0.11);
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(750, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.58);
  }

  public playCableHum(): void {
    if (this.muted || !this.ctx) return;
    this.stopCableHum();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.linearRampToValueAtTime(220, now + 1.9);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.3);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.0);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 2.02);
    this.cableOsc = osc;
    this.cableGain = gain;
  }

  public stopCableHum(): void {
    if (this.cableOsc) {
      try {
        this.cableOsc.stop();
      } catch {
        // Already stopped.
      }
      this.cableOsc.disconnect();
      this.cableOsc = null;
    }
    if (this.cableGain) {
      this.cableGain.disconnect();
      this.cableGain = null;
    }
  }

  public playBuildingLost(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.42);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  public playBuildingSecured(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(784, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.9);
  }

  public playReceiptTick(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * 0.032);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(1400, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.055, now);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
  }

  public playLowBatteryBeat(battery: number, nowSec: number): void {
    if (this.muted || !this.ctx || battery > 8 || battery <= 0) return;
    const interval = battery < 5 ? 0.65 : 1.15;
    if (nowSec - this.lastHeartbeat < interval) return;
    this.lastHeartbeat = nowSec;

    const now = this.ctx.currentTime;
    for (const offset of [0, 0.16]) {
      const osc = this.ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(offset === 0 ? 72 : 58, now + offset);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.09, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.12);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.14);
    }
  }

  public playAutoHorn(nowSec: number): void {
    if (this.muted || !this.ctx) return;
    if (nowSec - this.lastHorn < 3.2) return;
    this.lastHorn = nowSec;
    const now = this.ctx.currentTime;
    for (const offset of [0, 0.14]) {
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(offset === 0 ? 440 : 480, now + offset);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.032, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.1);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.11);
    }
  }
}
