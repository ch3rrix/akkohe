import { ValueError } from "./errors";
import type { Bytes } from "./types";

/** Like Python's bytes([...]). A plain Uint8Array would silently turn 300 into 44. */
export function bytes(...values: number[]): Bytes {
  for (const v of values) {
    if (!Number.isInteger(v) || v < 0 || v > 255) throw new ValueError(`Not a byte: ${v}`);
  }
  return Uint8Array.from(values);
}

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

/** Copy, filled with zeros up to `size`. A longer array stays as it is. */
export function pad(data: Uint8Array, size: number): Bytes {
  const out = new Uint8Array(Math.max(size, data.length));
  out.set(data);
  return out;
}

export function same(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function fits(value: number, size: number): void {
  if (!Number.isInteger(value) || value < 0 || value >= 2 ** (8 * size)) {
    throw new ValueError(`${value} does not fit into ${size} bytes`);
  }
}

export function toBigEndian(value: number, size: number): Bytes {
  fits(value, size);
  // Not with >>: shifts work on signed 32-bit numbers.
  return Uint8Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** (size - 1 - i)) % 256);
}

export const toLittleEndian = (value: number, size: number): Bytes => toBigEndian(value, size).reverse();

export const fromBigEndian = (data: ArrayLike<number>): number => Array.from(data).reduce((n, b) => n * 256 + b, 0);

export const u16 = (data: Uint8Array, pos: number): number => (data[pos] ?? 0) | ((data[pos + 1] ?? 0) << 8);

export const toHex = (data: ArrayLike<number>): string =>
  Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");

export function fromHex(text: string): Bytes {
  if (text.length % 2 || /[^0-9a-f]/i.test(text)) throw new ValueError("Not a hexadecimal value");
  return Uint8Array.from({ length: text.length / 2 }, (_, i) => parseInt(text.slice(2 * i, 2 * i + 2), 16));
}
