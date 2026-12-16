import { describe, it, expect } from 'vitest';
import { gunStatusText } from '../../src/ui/hudModel';

describe('gun row text', () => {
  it('names the gun type next to the ready state', () => {
    expect(gunStatusText({ label: 'Turret gun', typeLabel: 'Howitzer', reload: 0, usable: true })).toBe('Turret gun (Howitzer): READY');
  });
  it('shows the reload time and out of action', () => {
    expect(gunStatusText({ label: 'Hull gun', typeLabel: 'Autocannon', reload: 0.84, usable: true })).toBe('Hull gun (Autocannon): 0.8 s');
    expect(gunStatusText({ label: 'Hull gun', typeLabel: 'Cannon', reload: 0, usable: false })).toBe('Hull gun (Cannon): OUT OF ACTION');
  });
  it('without a type it reads as before', () => {
    expect(gunStatusText({ label: 'Hull gun', reload: 0, usable: true })).toBe('Hull gun: READY');
  });
});
