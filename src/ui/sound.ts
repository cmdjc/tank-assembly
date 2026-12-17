import { mulberry32 } from '../tank/scenery';

export const audio = {
  enabled: true,
  toggle() {
    return (this.enabled = !this.enabled);
  },
};

// Render the noisy transients once per fight. Filtering in the sample loop
// keeps playback to a few buffer sources even when several events coincide.
type Clip = 'engine' | 'tracks' | 'blast' | 'metal' | 'wreck' | 'earth' | 'hiss' | 'burst';
export function samples(clip: Clip, rate: number, channel: number) {
  const duration = { engine: 2, tracks: 2, blast: 3, metal: 1, wreck: 3, earth: 1.5, hiss: 1.3, burst: 0.16 }[clip];
  const data = new Float32Array(Math.round(rate * duration));
  const random = mulberry32(429 + channel);
  const tau = Math.PI * 2;
  const sin = (hz: number, t: number) => Math.sin(tau * hz * t);
  const fall = Math.exp;
  const filter = (hz: number) => 1 - fall((-tau * hz) / rate);
  const a = filter(115),
    b = filter(680),
    c = filter(4100);
  const echoes = [
    [0.17, 0.43],
    [0.36, 0.26],
    [0.68, 0.15],
  ].map(([seconds, gain]) => ({
    offset: Math.round((seconds + channel * 0.012) * rate),
    gain,
  }));
  const release = clip === 'blast' || clip === 'wreck' ? 0.85 : 0.009;
  let low = 0,
    mid = 0,
    high = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const white = random() * 2 - 1;
    low += a * (white - low);
    mid += b * (white - mid);
    high += c * (white - high);
    const rumble = low * 8,
      rough = (mid - low) * 3,
      grit = high - mid;
    let value = 0;
    switch (clip) {
      case 'engine': {
        const beat = (t * 17) % 1;
        const pulse = fall(-5 * beat) * Math.sin(Math.PI * beat * 2);
        value =
          0.34 * sin(34, t) +
          0.15 * sin(68, t) +
          0.1 * sin(102, t) +
          0.1 * sin(51, t) +
          pulse * (0.8 + 0.31 * rough) +
          rumble * 0.2 +
          rough * 0.085;
        break;
      }
      case 'tracks': {
        const u = (t * 12 + channel * 0.09) % 1;
        const clank = fall(-u * 14) + 0.43 * fall(-Math.abs(u - 0.35) * 22);
        value =
          (0.13 + 0.5 * clank) * rough + 0.21 * grit + clank * (0.4 * sin(312, t) + 0.27 * sin(804, t) + 0.19 * sin(1812, t) + 0.75 * grit);
        break;
      }
      case 'hiss':
        value = (white - mid) * fall(-3 * t);
        break;
      case 'metal':
        value =
          2 * grit * fall(-45 * t) + rough * fall(-13 * t) + (0.38 * sin(311, t) + 0.21 * sin(747, t) + 0.12 * sin(1652, t)) * fall(-7 * t);
        break;
      case 'burst':
        // A few dry cracks in quick succession.
        value = (2.2 * grit + 0.9 * rough) * fall(-30 * ((t * 20) % 1));
        break;
      case 'earth':
        value = (rumble + 0.72 * rough) * fall(-6 * t) + grit * fall(-12 * t);
        break;
      default: {
        const wreck = clip === 'wreck';
        const phase = (wreck ? 32 : 43) * t + 8 * (1 - fall(-14 * t));
        const body = Math.sin(tau * phase) + 0.4 * Math.sin(tau * phase * 2.05);
        const crack = (2.1 * white + 2.4 * rough) * fall(-36 * t);
        const punch = body * fall(-(wreck ? 4 : 6) * t);
        const roar = (rumble * 1.12 + rough * 0.61 + grit * 0.28) * fall(-(wreck ? 1.85 : 2.9) * t);
        value = crack + punch + roar;
        // Reflections have less high-frequency energy than the initial blast.
        for (const { offset, gain } of echoes) {
          const j = i - offset;
          if (j > 1) value += gain * (data[j] + data[j - 1]) * 0.5;
        }
        break;
      }
    }
    const fade = Math.min(1, t * 1200, (duration - t) / release);
    data[i] = Math.tanh(value) * fade;
  }
  return data;
}

export function soundtrack() {
  const ctx = typeof AudioContext === 'undefined' ? null : new AudioContext();
  if (!ctx) return { resume() {}, drive() {}, boom() {}, burst() {}, impact() {}, hiss() {}, click() {}, chime() {}, dispose() {} };
  const master = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -9;
  limiter.ratio.value = 8;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.24;
  master.gain.value = audio.enabled ? 0.82 : 0;
  // A smooth ceiling catches coincident effects during the compressor attack.
  const ceiling = ctx.createWaveShaper();
  ceiling.curve = Float32Array.from({ length: 4097 }, (_, i) => 0.76 * Math.tanh((i / 2048 - 1) / 0.76));
  ceiling.oversample = '2x';
  master.connect(limiter).connect(ceiling).connect(ctx.destination);
  const buffers = new Map<Clip, AudioBuffer>();
  function bufferFor(id: Clip) {
    const context = master.context;
    let buffer = buffers.get(id);
    if (!buffer) {
      const hz = 24000;
      const left = samples(id, hz, 0);
      buffer = context.createBuffer(2, left.length, hz);
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(samples(id, hz, 1), 1);
      buffers.set(id, buffer);
    }
    return buffer;
  }
  // Do not synthesize the largest sounds in the frame that fires a shot.
  bufferFor('blast');
  bufferFor('wreck');
  function clipSource(id: Clip, volume: number, rate = 1, loop = false) {
    const buffer = bufferFor(id);
    const context = master.context;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;
    const gain = context.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(master);
    source.start();
    return { source, gain };
  }
  const engine = clipSource('engine', 0, 1, true);
  const tracks = clipSource('tracks', 0, 1, true);
  const vary = () => 0.93 + Math.random() * 0.14;
  return {
    resume() {
      if (ctx.state === 'suspended') void ctx.resume();
    },
    drive(speed: number, idle: boolean, steering: boolean) {
      const t = ctx.currentTime;
      const motion = Math.min(1, speed / 12);
      const load = Math.max(motion, steering ? 0.38 : 0);
      master.gain.setTargetAtTime(audio.enabled ? 0.82 : 0, t, 0.015);
      engine.source.playbackRate.setTargetAtTime(0.95 + load * 1.14, t, 0.16);
      engine.gain.gain.setTargetAtTime(idle ? 0 : 0.095 + 0.14 * load, t, 0.08);
      tracks.source.playbackRate.setTargetAtTime(0.57 + load * 1.27, t, 0.065);
      tracks.gain.gain.setTargetAtTime(idle ? 0 : Math.min(1, load * 6) * (0.17 + 0.14 * load + (steering ? 0.13 : 0)), t, 0.045);
    },
    boom(size: number, distant: boolean) {
      const factor = Math.min(1.48, Math.max(0.7, size / 60));
      clipSource('blast', (distant ? 0.34 : 1.05) * Math.sqrt(factor), vary() / Math.sqrt(factor));
    },
    /** A short burst of machine gun fire; the caller throttles it. */
    burst(distant: boolean) {
      clipSource('burst', distant ? 0.18 : 0.42, vary());
    },
    impact(kind: 'wreck' | 'earth' | 'metal', distance: number) {
      clipSource(kind, (kind === 'wreck' ? 1 : 0.76) / (1 + distance / 200), vary());
    },
    hiss() {
      clipSource('hiss', 0.31);
    },
    /** A short soft tick, for toggles. */
    click() {
      const wave = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      wave.frequency.value = 320;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.1, t + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      wave.connect(gain).connect(master);
      wave.start(t);
      wave.stop(t + 0.07);
    },
    chime(n: number) {
      for (let i = 0; i < n; i++) {
        const wave = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = ctx.currentTime + i * 0.085;
        wave.frequency.value = 440 * 1.26 ** i;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.15, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
        wave.connect(gain).connect(master);
        wave.start(t);
        wave.stop(t + 0.36);
      }
    },
    dispose() {
      void ctx.close();
    },
  };
}
