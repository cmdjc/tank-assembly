// Work in the poster's coordinates. CSS crops this layer exactly like ridge.webp.
export function titleScene(root: HTMLElement) {
  const canvas = document.createElement('canvas');
  canvas.className = 'title-scene';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = 1672;
  canvas.height = 941;
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  root.prepend(canvas);
  ctx.scale(canvas.width / 1024, canvas.height / 576);

  let request = 0;
  let start = performance.now();
  let hiddenAt = start;
  let last = -Infinity;
  const sky = new Path2D(
    'M135 0H1024V150L1012 129L985 178L922 225L839 173L790 138L734 173L685 180L612 147L563 152L520 119L482 133L404 77L358 108L319 96L262 121Z',
  );
  const dusk = ctx.createLinearGradient(0, 0, 0, 204);
  dusk.addColorStop(0, '#432b81a8');
  dusk.addColorStop(0.45, '#d6547070');
  dusk.addColorStop(1, '#ff7d3900');

  function paint(t: number) {
    const frame = titleFrame(t);
    if (!ctx) return;
    ctx.clearRect(0, 0, 1024, 576);
    // Continue the sun behind the animated pennant and retain the original pole.
    ctx.save();
    ctx.clip(new Path2D('M888 81L927 82L970 106L970 125L909 119L882 105Z'));
    ctx.fillStyle = '#ffaa22';
    ctx.fillRect(880, 80, 94, 46);
    ctx.fillStyle = '#ffe37d';
    ctx.beginPath();
    ctx.arc(831, 140, 135.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.globalAlpha = frame.dusk;
    ctx.fillStyle = dusk;
    ctx.fill(sky);
    ctx.globalAlpha = 1;
    flag(ctx, frame.wind);
    lamp(ctx, 453, 313, frame.light);
    lamp(ctx, 707, 283, frame.light);
    if (frame.effect === 'smoke') smoke(ctx, frame.progress);
    if (frame.effect === 'mud') mud(ctx, frame.progress);
    if (frame.effect === 'sparks') sparks(ctx, frame.progress);
  }

  function animate(now: number) {
    if (now - last >= 1000 / 30 - 1) {
      last = now;
      paint(Math.max(0, now - start) / 1000);
    }
    request = requestAnimationFrame(animate);
  }
  function stop() {
    cancelAnimationFrame(request);
  }
  function refresh() {
    stop();
    if (document.hidden) hiddenAt = performance.now();
    else {
      start += performance.now() - hiddenAt;
      request = requestAnimationFrame(animate);
    }
  }
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return () => {
    stop();
    canvas.remove();
    document.removeEventListener('visibilitychange', refresh);
  };
}

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;

// Each cue starts after the previous effect has settled. The sky and flag
// keep their last pose across rests and across the end of the sequence.
const cues = [
  [0, 3, 'flag'],
  [9, 1, 'dim'],
  [16, 5, 'smoke'],
  [27, 3, 'mud'],
  [36, 8, 'sky'],
  [50, 3, 'flag'],
  [59, 1, 'off'],
  [66, 5, 'sparks'],
  [77, 1, 'on'],
] as const;
const period = 84;
const ease = (p: number) => p * p * (3 - 2 * p);

export function titleFrame(seconds: number) {
  const cycle = Math.floor(seconds / period);
  const t = seconds % period;
  let wind = seconds * 0.18 + cycle * 0.8;
  let skyTime = 14 + cycle * 2.4;
  let light = 0.62;
  let effect: (typeof cues)[number][2] | 'still' = 'still';
  let progress = 0;
  let rest = period - t;
  for (const [at, duration, name] of cues) {
    if (t < at) {
      rest = at - t;
      break;
    }
    const p = Math.min(1, (t - at) / duration);
    if (name === 'flag') wind += ease(p) * 0.4;
    else if (name === 'sky') skyTime += ease(p) * 2.4;
    else if (name === 'dim' || name === 'off' || name === 'on') {
      const target = name === 'dim' ? 0.19 : name === 'off' ? 0 : 0.62;
      // A brief dip or glint, then hold the new level.
      const pulse = name === 'dim' ? 0.04 : name === 'off' ? 0.32 : 0.75;
      light = p < 0.36 ? light + (pulse - light) * ease(p / 0.36) : pulse + (target - pulse) * ease((p - 0.36) / 0.64);
      if (p === 1) light = target;
    }
    if (p < 1) {
      effect = name;
      progress = p;
      rest = 0;
      break;
    }
  }
  return { effect, progress, rest, wind, light, dusk: (1 - cos((PI * skyTime) / 54)) / 2 };
}

function sparks(c: Brush, p: number) {
  c.save();
  c.fillStyle = '#ffcd69';
  c.globalAlpha = 0.84 * sin(PI * p) ** 2;
  for (const x of [369, 899]) {
    c.fillRect(x + 24 * p + 3 * sin(6 * p + x), 449 - 90 * p + 20 * sin(x), 2, 3);
  }
  c.restore();
}

function flag(c: Brush, t: number) {
  // Project a ribbon in folds. The hoist stays pinned, and gusts travel
  // down the two tails at different speeds. Depth shortens each fold.
  const phase = 4 * t + 0.65 * sin(t * 1.7);
  const gust = sin(t * 1.8) * 3;
  function at(u: number, v: number) {
    const wave = u * 10 - phase + v * 0.85;
    const depth = sin(wave) * u * 6;
    const x = 887.4 - v * 6 + 80 * u - depth * 0.52 - u * u * 21 * (1 - Math.abs(2 * v - 1));
    const y = 81 + 32 * u + (23 - 11 * u) * v + u * (gust + 4.2 * cos(wave) + 1.4 * sin(18 * u - 6 * t + v * 3));
    return { x, y };
  }
  function strip(top: number, bottom: number, fill: string | CanvasGradient, edge = 0) {
    c.beginPath();
    for (let i = 0; i <= 44; i++) {
      const p = at(i / 44, top);
      c.lineTo(p.x, p.y);
    }
    for (let i = 44; i >= 0; i--) {
      const p = at(i / 44, bottom);
      c.lineTo(p.x, p.y);
    }
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (edge) {
      c.strokeStyle = '#471c13';
      c.lineWidth = edge;
      c.stroke();
    }
  }
  const red = c.createLinearGradient(886, 80, 959, 112);
  for (let i = 0; i <= 30; i++) {
    const light = cos(i / 3 - phase + 0.4);
    red.addColorStop(i / 30, `hsl(${7 + light * 5} 89% ${40 + 13 * light}%)`);
  }
  c.lineJoin = 'round';
  strip(0, 0.5, red, 1.3);
  strip(0.5, 1, red, 1.3);
  strip(0.42, 0.58, red);
  strip(0.06, 0.14, '#ffb12c9c');
  strip(0.68, 0.98, '#540d094d');
  strip(0.81, 0.86, '#ff602680');
}

function lamp(c: Brush, x: number, y: number, light: number) {
  // The painted headlights are already lit. Shade the lens when power drops.
  c.save();
  c.globalAlpha = 0.87 * (1 - light / 0.62);
  c.fillStyle = '#192328';
  c.beginPath();
  c.ellipse(x, y, 16, 18, 0.25, 0, 2 * PI);
  c.fill();
  c.restore();
  const glow = c.createRadialGradient(x, y, 2, x, y, 49);
  glow.addColorStop(0, '#fffad9');
  glow.addColorStop(0.29, '#ffd77ee0');
  glow.addColorStop(0.5, '#ff9c3560');
  glow.addColorStop(1, '#ff7e1800');
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.globalAlpha = light;
  c.fillStyle = glow;
  c.fillRect(x - 49, y - 49, 98, 98);
  c.restore();
}

function smoke(c: Brush, p: number) {
  const t = p * 2;
  c.save();
  c.lineCap = 'round';
  const mist = c.createLinearGradient(441, 169, 431, 63);
  mist.addColorStop(0, '#ffeccd00');
  mist.addColorStop(0.08, '#fff6e5');
  mist.addColorStop(0.46, '#d1e3debd');
  mist.addColorStop(1, '#dae7f000');
  c.strokeStyle = mist;
  for (let i = 0; i < 24; i++) {
    const offset = i / 23 - 0.5;
    c.beginPath();
    for (let j = 0; j <= 44; j++) {
      const f = j / 44;
      const age = t - f * 2.7;
      const x = 441 - 68 * f + f * f * 76 + f * (sin(3 * age) * 13 + 8 * cos(age + i * 0.15));
      const y = 169 - 44 * f - 69 * f * f + sin(age * 3.7) * f * 9 + offset * (8 + 38 * f) + f * sin(4 * age + offset * 5) * 8;
      c.lineTo(x, y);
    }
    c.lineWidth = 3.5 + 2 * sin(i * 5);
    c.globalAlpha = sin(PI * p) ** 2 * (0.12 + 0.05 * cos(t * 2 - i * 0.14)) * (1 - Math.abs(offset));
    c.stroke();
  }
  c.restore();
}

function mud(c: Brush, p: number) {
  for (let i = 0; i < 6; i++) {
    const f = (p - i * 0.028) / 0.85;
    if (f <= 0 || f >= 1) continue;
    const seed = i * 31;
    const right = i % 2;
    const x = (right ? 790 : 354) + 40 * cos(seed) + (right ? 1 : -1) * (116 + 79 * cos(seed * 3)) * f;
    const y = (right ? 462 : 507) + 13 * cos(seed * 7) - (295 + 117 * sin(seed * 4)) * f + 410 * f * f;
    const r = 1.9 + 1.2 * cos(seed * 5);
    c.save();
    c.globalAlpha = Math.min(1, f * 12, (1 - f) * 6);
    c.translate(x, y);
    c.rotate(seed + f * 7);
    c.scale(r, r);
    c.fillStyle = '#37251c';
    c.beginPath();
    c.moveTo(-1.35, 0);
    c.lineTo(-0.6, -0.73);
    c.lineTo(0.7, -0.64);
    c.lineTo(1.1, 0.3);
    c.lineTo(-0.45, 0.66);
    c.fill();
    c.fillStyle = '#e99739';
    c.fillRect(-0.6, -0.67, 1.2, 0.25);
    c.restore();
  }
}
