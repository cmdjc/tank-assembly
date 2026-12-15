import { computeStats } from '../tank/design';
import {
  forecast,
  ground,
  kits,
  profile,
  regions,
  visitor,
  type Profile,
  type profiles,
  type Region,
  type Kit,
} from '../rivalry';

export function season(
  root: HTMLElement,
  book: ReturnType<typeof profiles>,
  actions: {
    menu(): void;
    edit(p: Profile): void;
    play(p: Profile): void;
  },
) {
  root.className = 'season';
  const panel = document.createElement('section');
  root.append(panel);
  function add<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
    const el = document.createElement(tag);
    el.textContent = text;
    panel.append(el);
    return el;
  }
  function button(text: string, fn: () => void, id: string) {
    const b = add('button', text);
    b.dataset.testid = id;
    b.onclick = fn;
    return b;
  }
  function select(values: readonly string[], onchange: (v: string) => void) {
    const el = add('select');
    values.forEach((v) => el.add(new Option(v, v)));
    el.onchange = () => onchange(el.value);
    return el;
  }
  function pick() {
    panel.replaceChildren();
    add('small', 'RIVALRY   /   PROFILES');
    add('h2', 'Start a rivalry');
    add(
      'p',
      'Face Fox, a rival who remembers each duel. The loser gets 450 more credits and can rebuild. The winner keeps the same tank.',
    );
    const name = add('input');
    name.placeholder = 'Profile name';
    name.maxLength = 24;
    name.setAttribute('aria-label', 'Profile name');
    let region: Region = 'Wilderness';
    select(regions, (v) => (region = v as Region)).setAttribute('aria-label', 'Terrain');
    const warning = add('div');
    button(
      'Create profile',
      () => {
        const n = name.value.trim();
        if (!n || book.list.some((x) => x.name.toLowerCase() === n.toLowerCase())) {
          warning.textContent = 'Choose a new name.';
          return;
        }
        book.select(profile(n, region));
        show();
      },
      'create',
    );
    if (book.list.length) add('h3', 'Continue');
    for (const p of book.list)
      button(
        p.name + '  /  Day ' + (1 + p.wins + p.losses + p.draws),
        () => {
          book.select(p);
          show();
        },
        'load-profile',
      );
    button('Main menu', actions.menu, 'home');
  }
  function show() {
    panel.replaceChildren();
    const p = book.list[0],
      tomorrow = forecast(p),
      event = visitor(p.date);
    add('small', p.date + '    /    DAY ' + (p.wins + p.losses + p.draws + 1) + '    /    ' + p.region.toUpperCase());
    add('h2', p.name + '   ' + p.wins + ' : ' + p.losses + '   Fox' + (p.draws ? '  ·  Draws ' + p.draws : ''));
    if (!book.saved) add('p', 'Browser storage is unavailable. This profile lasts for this session only.');
    if (event) {
      const card = add('h3', event + ' gives both crews 250 extra credits after this duel!');
      card.insertAdjacentHTML(
        'afterbegin',
        event === 'Santa'
          ? '<svg viewBox="0 0 64 64" width="55" style="float:left"><circle cx="31" cy="40" r="23" fill="white"/><ellipse cx="31" cy="35" rx="18" ry="12" fill="#ffa480"/><path fill="#f43" d="M9 25Q26 -14 57 16L45 14L53 25Z"/><path stroke="white" stroke-width="7" d="M7 26h47"/><circle cx="56" cy="16" r="5" fill="white"/><path stroke="#173540" stroke-width="5" d="M22 34h4m9 0h4"/></svg>'
          : '<svg viewBox="0 0 64 64" width="55" style="float:left"><path stroke="white" stroke-width="14" stroke-linecap="round" d="M25 36L16 9M38 36L47 9"/><path stroke="pink" stroke-width="6" d="M25 36L16 9M38 36L47 9"/><circle cx="32" cy="43" r="21" fill="white"/><path stroke="#173540" stroke-width="5" d="M22 41h4m12 0h4"/><circle cx="32" cy="48" r="4" fill="pink"/></svg>',
      );
    }
    add('h3', p.weather + '  /  ' + p.surface + ' ground');
    add('p', 'Tomorrow  /  ' + tomorrow + '  /  ' + ground(p.surface, p.weather, tomorrow) + ' ground');
    if (p.surface === 'Mud') add('p', 'Mud slows you down and can trap you briefly.');
    if (p.surface === 'Ice') add('p', 'Watch for skids on ice.');
    const trees = p.clearings.flat().length;
    if (trees)
      add(
        'p',
        trees === 1 ? 'One fallen tree left a gap in the forest.' : trees + ' fallen trees left gaps in the forest.',
      );
    const ruins = p.ruins?.flat() ?? [];
    if (ruins.length) add('p', 'Cleared terrain · ' + ['Buildings', 'Rocks', 'Bushes'].map((label,i) =>
      label + ' ' + ruins.filter(id => id.startsWith('wrb'[i])).length).join(' / '));
    add('h3', 'Last sighting of Fox');
    add('p', p.report || 'Get closer or fit better optics to learn more about Fox. Fox can learn about you too.');
    add('h3', p.tank.name + '   /   ' + computeStats(p.tank).cost + ' of ' + p.budget + ' credits');
    if (p.editable) {
      add(
        'p',
        p.lastDraw ? 'The last duel ended in a draw. You can change your tank and kit.' : p.losses
          ? 'You lost the last duel. You get 450 more credits and can change your tank and kit.'
          : 'Choose your kit and build before the first duel. After each duel, only the loser can make changes.',
      );
      const hint = add('p', p.kit + ' · ' + kits[p.kit]);
      const kit = select(Object.keys(kits), (v) => {
        p.kit = v as Kit;
        hint.textContent = p.kit + ' · ' + kits[p.kit];
        book.select(p);
      });
      kit.value = p.kit;
      kit.setAttribute('aria-label', 'Kit');
    } else add('p', 'You won with ' + p.kit + '. Fox gets 450 more credits and can rebuild. Your tank stays as it is.');
    add('p', 'After 150 seconds, the healthier tank wins. A tie goes to the tank that advanced farther.');
    button('Play day ' + (p.wins + p.losses + p.draws + 1), () => actions.play(p), 'duel').className = 'primary';
    if (p.editable) button('Modify tank', () => actions.edit(p), 'modify');
    button('Profiles', pick, 'profiles');
    button('Main menu', actions.menu, 'home');
  }
  if (book.list.length) show();
  else pick();
}
