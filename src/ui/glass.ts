import type { ViewWindow } from './views';

// Two independent layers sit behind the view mask, so switching seats
// never paints over instruments. Only draw paths when the glass changes.
export function glass(root: HTMLElement, reduced: boolean) {
  const width = 1280,
    height = 720;
  const pane = document.createElement('div');
  pane.style.cssText =
    'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);pointer-events:none;width:100%;height:100%;overflow:hidden';
  root.append(pane);
  function layer(name: string) {
    const el = document.createElement('canvas');
    el.width = width;
    el.height = height;
    el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0';
    el.dataset.testid = name;
    pane.append(el);
    return el.getContext('2d')!;
  }
  const mud = layer('mud'),
    cracks = layer('cracks');
  const flash = document.createElement('div');
  flash.dataset.testid = 'impact-flash';
  flash.style.cssText =
    'position:absolute;inset:0;background:radial-gradient(ellipse,transparent 32%,#ff601a77 66%,#fff0b7);opacity:0';
  pane.append(flash);
  const random = Math.random;
  let splash = 0,
    fracture = 0,
    pulse = 0,
    travel = 0,
    count = 0;
  let lastW = 0,
    lastH = 0;
  function splatter() {
    if (count++ % 4 === 0) mud.clearRect(0, 0, width, height);
    const left = count % 2 === 0;
    for (let k = 0; k < 5; k++) {
      const x = left ? random() * 240 : width - random() * 240;
      const y = height * (0.45 + random() * 0.58);
      for (let i = 0; i < 34; i++) {
        const r = i === 0 ? 22 + random() * 36 : 1 + random() ** 3 * 10;
        const px = x + (random() - 0.5) * r * 0.5 + (i ? random() * 190 - 95 : 0);
        const py = y + (i ? random() * 172 - 86 : 0);
        mud.beginPath();
        for (let j = 0; j < 16; j++) {
          const a = (j * Math.PI) / 8,
            length = r * (0.72 + random() * 0.5);
          mud.lineTo(px + Math.cos(a) * length, py + Math.sin(a) * length * 1.26);
        }
        mud.closePath();
        const tint = mud.createLinearGradient(px, py - r, px, py + r);
        tint.addColorStop(0, '#a48359b0');
        tint.addColorStop(0.22, '#503823d4');
        tint.addColorStop(1, '#281b13e0');
        mud.fillStyle = tint;
        mud.fill();
      }
    }
    splash = 6;
  }
  function fractureGlass() {
    if (fracture < 1) cracks.clearRect(0, 0, width, height);
    const x = random() < 0.5 ? 174 : width - 174,
      y = 180 + random() * 360;
    cracks.beginPath();
    for (let i = 0; i < 14; i++) {
      const direction = ((i + random() * 0.58) * Math.PI) / 7;
      let px = x,
        py = y;
      cracks.moveTo(x, y);
      const length = 2 + Math.floor(random() * 9);
      for (let j = 0; j < length; j++) {
        const a = direction + random() * 0.53 - 0.265,
          step = 9 + random() * 29;
        px += Math.cos(a) * step;
        py += Math.sin(a) * step;
        if (Math.abs(px - width / 2) < width * 0.2) break;
        cracks.lineTo(px, py);
        if (random() < 0.4) {
          cracks.lineTo(px + Math.cos(a + 0.78) * step, py + Math.sin(a + 0.78) * step);
          cracks.moveTo(px, py);
        }
      }
    }
    cracks.lineWidth = 2.5;
    cracks.strokeStyle = '#101d2690';
    cracks.stroke();
    cracks.lineWidth = 1.1;
    cracks.strokeStyle = '#edffffee';
    cracks.stroke();
    fracture = 10;
  }
  return {
    impact(hard: boolean) {
      if (!reduced && pulse <= 0) pulse = hard ? 0.35 : 0.19;
      if (hard) fractureGlass();
    },
    wipe() {
      mud.clearRect(0, 0, width, height);
      splash = travel = count = 0;
      mud.canvas.style.opacity = '0';
    },
    update(dt: number, speed: number, frame?: ViewWindow) {
      const w = frame?.halfW ?? 1,
        h = frame?.halfH ?? 1;
      if (w !== lastW || h !== lastH) {
        pane.style.width = 100 * w + '%';
        pane.style.height = 100 * h + '%';
        // Soften only the mud, with less blur in smaller viewports.
        mud.canvas.style.filter = `blur(clamp(3px, ${1.2 * Math.sqrt(w * h)}vmin, 16px))`;
        lastW = w;
        lastH = h;
      }
      if (speed > 2) travel += speed * dt;
      if (travel >= 10) {
        travel %= 10;
        splatter();
      }
      splash = Math.max(0, splash - dt);
      fracture = Math.max(0, fracture - dt);
      pulse = Math.max(0, pulse - dt);
      mud.canvas.style.opacity = String(Math.min(0.88, splash * 0.48));
      cracks.canvas.style.opacity = String(Math.min(0.82, fracture * 0.26));
      flash.style.opacity = String(pulse * 1.84);
    },
    dispose() {
      pane.remove();
    },
  };
}
