import type { SimTank } from '../sim/world';
import { HP } from '../tank/damage';
import { isTurretSlot } from '../tank/turrets';
import { canFireSlot } from './hudModel';

export type Finish = 'draw' | 'surrender' | 'enemy-surrender';
export function canAttack(t: SimTank) {
  const st = t.status();
  return t.guns.some((g) => canFireSlot(st, g.slot));
}

// One arcade comeback per side. Reloading does not count as being out of action.
export class LastChance {
  private playerUsed = false;
  private enemyUsed = false;
  private elapsed = 0;
  private side = '';
  message = '';
  recovered = false;
  step(player: SimTank, enemies: SimTank[], inFlight: boolean, dt: number): Finish | undefined {
    this.recovered = false;
    const ours = canAttack(player);
    const theirs = enemies.some(canAttack);
    const side = ours ? (theirs ? '' : 'enemy') : theirs ? 'player' : 'both';
    if (this.side !== side) this.elapsed = 0;
    this.side = side;
    this.message = '';
    if (!side) return;
    if (side === 'both') {
      this.message = 'Waiting for the last shot';
      return inFlight ? undefined : 'draw';
    }
    this.elapsed += dt;
    const self = side === 'player';
    const used = self ? this.playerUsed : this.enemyUsed;
    const remaining = (used ? 4 : 3) - this.elapsed;
    if (remaining > 0 || (inFlight && used && remaining > -2)) {
      const who = self ? 'You' : 'Enemy';
      this.message =
        remaining <= 0
          ? 'Waiting for the last shot'
          : who + ' · ' + (used ? 'White flag' : 'Second chance') + ' in ' + Math.ceil(remaining) + ' s';
      return;
    }
    if (used) return self ? 'surrender' : 'enemy-surrender';
    const target = self ? player : enemies.find((t) => !t.dead);
    if (!target) return;
    if (self) this.playerUsed = true;
    else this.enemyUsed = true;
    if (target.ammo < 1) target.ammo = 8;
    if (!canAttack(target)) target.damage.guns[target.guns.some((g) => isTurretSlot(g.slot)) ? 'turret' : 'casemate'] = HP.gun;
    this.recovered = true;
    this.message = self ? 'Second chance!' : 'Enemy used a second chance';
  }
}
