import { describe, expect, it } from 'vitest';
import {
  NORTH_POINT_CX,
  NORTH_POINT_CY,
  simplifyNorthPointTransform,
} from '../utils/northPointTransform';

/** Very small SVG-transform subset used by the North Point group. */
function applyTransform(transform: string, x: number, y: number): { x: number; y: number } {
  const tokens = [...transform.matchAll(/(translate|scale|rotate)\(\s*([^)]+)\)/g)];
  // SVG applies right-to-left
  for (let i = tokens.length - 1; i >= 0; i--) {
    const kind = tokens[i][1];
    const args = tokens[i][2].split(/[,\s]+/).map(s => parseFloat(s.trim())).filter(n => !Number.isNaN(n));
    if (kind === 'translate') {
      x += args[0];
      y += args[1] ?? 0;
    } else if (kind === 'scale') {
      const sx = args[0];
      const sy = args[1] ?? sx;
      x *= sx;
      y *= sy;
    } else if (kind === 'rotate') {
      const angle = (args[0] * Math.PI) / 180;
      const cx = args[1] ?? 0;
      const cy = args[2] ?? 0;
      const dx = x - cx;
      const dy = y - cy;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      x = cx + dx * cos - dy * sin;
      y = cy + dx * sin + dy * cos;
    }
  }
  return { x, y };
}

const almost = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe('simplifyNorthPointTransform', () => {
  const tx = 0;
  const ty = 169.24297812811295;
  const s = 0.03061621497296895;
  const withRotate =
    `translate(${tx}, ${ty}) scale(${s}) translate(-460.035, -600) rotate(180 460.035 600)`;
  const withoutRotate =
    `translate(${tx}, ${ty}) scale(${s}) translate(-460.035, -600)`;

  it('returns null for unrelated transforms', () => {
    expect(simplifyNorthPointTransform('rotate(180) scale(1)')).toBeNull();
    expect(simplifyNorthPointTransform('translate(10, 20) scale(2)')).toBeNull();
  });

  it('bakes rotate(180 ...) into a negative uniform scale (svg2pdf cannot paint rotate(cx,cy))', () => {
    const out = simplifyNorthPointTransform(withRotate);
    expect(out).toBeTruthy();
    expect(out!).not.toMatch(/rotate/);
    expect(out!).toMatch(/^translate\(/);
    expect(out!).toMatch(/scale\(-/);
  });

  it('does not invent a rotate when the original had none', () => {
    const out = simplifyNorthPointTransform(withoutRotate);
    expect(out).toBeTruthy();
    expect(out!).not.toMatch(/rotate/);
  });

  it('is geometrically equivalent to the original 4-part chain (N, S, and center)', () => {
    const out = simplifyNorthPointTransform(withRotate)!;
    const points = [
      { name: 'N', x: NORTH_POINT_CX, y: 0 },
      { name: 'S', x: NORTH_POINT_CX, y: 1200 },
      { name: 'center', x: NORTH_POINT_CX, y: NORTH_POINT_CY },
    ];
    for (const p of points) {
      const a = applyTransform(withRotate, p.x, p.y);
      const b = applyTransform(out, p.x, p.y);
      almost(a.x, b.x);
      almost(a.y, b.y);
    }
  });

  it('without the 180° bake, N and S swap sides — the old PDF bug', () => {
    const fixed = simplifyNorthPointTransform(withRotate)!;
    const buggy = simplifyNorthPointTransform(withoutRotate)!;
    const nFixed = applyTransform(fixed, NORTH_POINT_CX, 0);
    const sFixed = applyTransform(fixed, NORTH_POINT_CX, 1200);
    const nBuggy = applyTransform(buggy, NORTH_POINT_CX, 0);
    const sBuggy = applyTransform(buggy, NORTH_POINT_CX, 1200);
    expect(Math.sign(nFixed.y - sFixed.y)).toBe(-Math.sign(nBuggy.y - sBuggy.y));
    expect(nFixed.y).not.toBeCloseTo(nBuggy.y, 3);
  });

  it('matches the PNG-style simplification on a southern-hemisphere placement too', () => {
    const sh =
      'translate(0, -166.14869879381664) scale(0.030752311940032754) translate(-460.035, -600) rotate(180 460.035 600)';
    const out = simplifyNorthPointTransform(sh)!;
    expect(out).toMatch(/scale\(-/);
    expect(out).not.toMatch(/rotate/);
    const n = { x: NORTH_POINT_CX, y: 0 };
    const a = applyTransform(sh, n.x, n.y);
    const b = applyTransform(out, n.x, n.y);
    almost(a.x, b.x);
    almost(a.y, b.y);
  });
});
