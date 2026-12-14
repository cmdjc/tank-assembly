import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

describe('smoke', () => {
  it('adds numbers', () => {
    expect(1 + 1).toBe(2);
  });
  it('three is importable and Vector3 works', () => {
    expect(new THREE.Vector3(3, 4, 0).length()).toBe(5);
  });
});

describe('main module', () => {
  it('can be imported under node without running main()', async () => {
    const mod = await import('../src/main');
    expect(typeof mod.showFatal).toBe('function');
    expect(() => mod.showFatal('x')).not.toThrow();
  });
});
