import { titleScene } from './titleScene';
import { regions, type Region } from '../rivalry';
import './theme.css';

const icons = {
  career: 'M4 3h16v9q0 5-8 10-8-5-8-10zM8 13l4-4 4 4',
  start: 'M14 4a6 6 0 0 0-6 8l-6 6 4 4 6-6a6 6 0 0 0 8-7l-4 4-4-4 4-4z',
  quick: 'M5 4l9 8-9 8M13 4l9 8-9 8',
  rally: 'M4 21V4q4-3 9 0t8 0v10q-4 3-8 0t-9 0M5 9q4-3 8 0t8 0M12 4v9',
  controls: 'M2 5h20v14H2zM6 10h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8',
  play: 'M6 3L20 12L6 21Z',
  pause: 'M7 4v16M17 4v16',
  sound: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 4q8 8 0 16',
  silent: 'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6',
};
function icon(key: keyof typeof icons) {
  return `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>`;
}

export function title(
  root: HTMLElement,
  day: number,
  sound: boolean,
  toggle: () => boolean,
  quick: (region?: Region) => void,
  store?: Storage,
) {
  root.className = 'title';
  root.innerHTML = `
    <div class="brand"><i></i> ALPINE DIVISION</div>
    <main>
    <h1 aria-label="Tank Assembly"><svg viewBox="0 0 404 184" fill="currentColor" aria-hidden="true">
      <path fill-rule="evenodd" d="M0 0H98V29H67V112H31V29H0Z M105 0H170L192 112H155L152 93H122L119 112H83Z M136 22L127 67H148L140 22Z M197 0H233L259 54V0H292V112H257L230 58V112H197Z M302 0H338V42L363 0H402L368 53L404 112H362L338 68V112H302Z"/>
      <text x="1" y="179" textLength="397" lengthAdjust="spacingAndGlyphs" fill="#ff8239" stroke="#ff8239" stroke-width="3.5" font-family="Arial,sans-serif" font-weight="1000" font-size="77" letter-spacing="3">ASSEMBLY</text>
    </svg></h1>
    <nav>
      <button data-testid="career">${icon('career')}${day ? 'Continue' : 'New rivalry'} <span>›</span></button>
      <button data-testid="start">${icon('start')}Workshop <span>›</span></button>
      <button data-testid="quick">${icon('quick')}Quick battle <span>›</span></button>
      <button data-testid="rally">${icon('rally')}Ridge rally <span>›</span></button>
    </nav>
    <div class="progress">${day ? 'Rivalry  /  Day ' + day : 'Single player  /  vs AI'}</div>
    </main>
    <footer><button data-testid="controls">${icon('controls')}Controls</button><button class="audio"></button><button data-testid="motion"></button></footer>
    <dialog><h2>Controls</h2>
    <p>Start a rivalry to play a continuing campaign. The workshop also offers three practice fights. In Quick battle, choose a terrain and drive the Scout.</p>
    <dl><dt>W / S</dt><dd>Drive forward or reverse</dd><dt>A / D</dt><dd>Steer left or right</dd>
    <dt>Mouse</dt><dd>Aim and left-click to fire</dd><dt>Hull gun</dt><dd>Right-click or press Space</dd>
    <dt>Z / Wheel</dt><dd>Zoom</dd><dt>1 – 4</dt><dd>Switch views</dd>
    <dt>V</dt><dd>Wipe away mud</dd><dt>H / G</dt><dd>Toggle hatches / use smoke</dd><dt>C / X</dt><dd>Sneak (quiet, slow) / drop a decoy</dd><dt>B</dt><dd>Throw the blanket over the tank (stand still)</dd><dt>Esc</dt><dd>Pause or leave</dd><dt>M</dt><dd>Toggle sound during play</dd></dl>
    <p>In Ridge Rally, drive through the gold rings in order. The clock starts when you drive. Press R to restart.</p>
    <form method="dialog"><button>Close</button></form></dialog>`;
  const audio = root.querySelector<HTMLButtonElement>('.audio')!;
  function label(on: boolean) {
    audio.innerHTML = icon(on ? 'sound' : 'silent') + (on ? 'Sound on' : 'Sound off');
  }
  label(sound);
  audio.onclick = () => label(toggle());
  root.querySelector<HTMLButtonElement>('[data-testid=controls]')!.onclick = () => root.querySelector('dialog')!.showModal();
  const picker = document.createElement('dialog');
  picker.className = 'terrain-picker';
  picker.setAttribute('aria-labelledby', 'terrain-title');
  picker.innerHTML = `<h2 id="terrain-title">Quick battle</h2>
    <p>Choose a terrain to start with the Scout.</p>
    <div class="terrain-options"></div>
    <form method="dialog"><button>Back</button></form>`;
  root.append(picker);
  const maps: Record<Region | 'Open Field', [string, string, string]> = {
    'Open Field': ['#e5c778', 'M0 40Q24 34 59 41T120 37V60H0Z', 'Flat grassland'],
    Wilderness: ['#8bc7ac', 'M0 47L36 10L61 34L87 13L120 45V60H0Z M8 38L17 18L26 38Z', 'Wooded hills'],
    Village: ['#eea078', 'M0 48H10V32L26 20L42 32V48H51V25L69 10L87 25V48H92V36L103 26L114 36V48H120V60H0Z', 'Scattered houses'],
    Desert: ['#ffba57', 'M0 35Q34 12 81 37Q104 46 120 25V60H0Z', 'Open sand'],
    'Dense urban': ['#91bddb', 'M0 24H16V39H22V12H40V21H51V44H60V27H78V6H95V35H102V18H120V60H0Z', 'City streets'],
  };
  for (const map of ['Open Field', ...regions] as const) {
    const [sky, outline, hint] = maps[map];
    const button = document.createElement('button');
    button.dataset.testid = map.toLowerCase().replace(' ', '-');
    button.innerHTML = `<svg viewBox="0 0 120 60" aria-hidden="true">
      <rect width="120" height="60" fill="${sky}"/><circle cx="50" cy="17" r="10" fill="#fff3cc"/>
      <path d="${outline}" fill="#235055"/><path d="M0 54Q38 36 80 48L120 39V60H0Z" fill="#113237"/>
      </svg><strong>${map}</strong><small>${hint}</small>`;
    button.onclick = () => {
      picker.close();
      quick(map === 'Open Field' ? undefined : map);
    };
    picker.querySelector('.terrain-options')!.append(button);
  }
  root.querySelector<HTMLButtonElement>('[data-testid=quick]')!.onclick = () => picker.showModal();
  const motion = root.querySelector<HTMLButtonElement>('[data-testid=motion]')!;
  const key = 'tank-assembly:title-motion';
  let enabled = true;
  try {
    enabled = (store ?? localStorage).getItem(key) !== 'off';
  } catch {
    // Storage can be unavailable in private browsing.
  }
  let stop: (() => void) | undefined;
  function renderMotion() {
    motion.innerHTML = icon(enabled ? 'pause' : 'play') + (enabled ? 'Motion on' : 'Motion off');
    motion.setAttribute('aria-pressed', String(enabled));
    stop?.();
    stop = enabled ? titleScene(root) : undefined;
  }
  renderMotion();
  motion.onclick = () => {
    enabled = !enabled;
    renderMotion();
    try {
      (store ?? localStorage).setItem(key, enabled ? 'on' : 'off');
    } catch {
      // The control still works for this visit.
    }
  };
  return () => stop?.();
}
