import { describe, expect, it } from 'vitest';
import { DiveTrace } from '../../src/game/DiveTrace.js';

describe('the course of a dive', () => {
  it('samples once a second and thins itself on a long dive without losing its place', () => {
    const trace = new DiveTrace();
    const seconds = 3000;
    for (let i = 0; i < seconds * 4; i++) trace.record(0.25, i / 4, 5000);
    expect(trace.stepS).toBe(4);
    expect(trace.count * trace.stepS).toBeGreaterThan(seconds - 5);
    expect(trace.count * trace.stepS).toBeLessThan(seconds + 5);
    for (let i = 1; i < trace.count; i++)
      expect(Math.abs(trace.depthM[i]! - i * trace.stepS)).toBeLessThan(5);
  });
});
