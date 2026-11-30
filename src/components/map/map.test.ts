import { describe, expect, it } from 'vitest';
import { pointAlong, measureKm, fmtMeasure } from './geometry';
import { viewLink } from '../../services/mapdata';

describe('map helpers', () => {
  const path = [
    { lat: 15.0, lon: 74.0 },
    { lat: 15.0, lon: 74.1 },
    { lat: 15.1, lon: 74.1 },
  ];

  it('walks a polyline by distance', () => {
    expect(pointAlong(path, 0)).toEqual(path[0]);
    expect(pointAlong(path, 1)).toEqual(path[2]);
    const mid = pointAlong(path, 0.25);
    expect(mid.lat).toBeCloseTo(15.0, 3);
    expect(mid.lon).toBeGreaterThan(74.0);
    expect(mid.lon).toBeLessThan(74.1);
  });

  it('measures and formats distances', () => {
    const km = measureKm(path);
    expect(km).toBeGreaterThan(20);
    expect(km).toBeLessThan(23);
    expect(fmtMeasure(0.42)).toBe('420 m');
    expect(fmtMeasure(km)).toMatch(/km$/);
  });

  it('builds a Google Maps view link', () => {
    expect(viewLink(15.49891, 73.82781, 13.4)).toBe('https://www.google.com/maps/@15.49891,73.82781,13z');
  });
});
