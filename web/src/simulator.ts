/**
 * In-memory keyboard for tests and the demo. Mimics firmware v100, including its silence on unknown reads.
 * Port of akkohe/simulator.py.
 */
import { bytes, concat, fromHex, pad, toHex, toLittleEndian } from "./bytes";
import { KEYS, modelFor } from "./protocol";
import type { Bytes, FeatureDevice } from "./types";

export class SimulatedDevice implements FeatureDevice {
  base: Bytes[] = [];
  fn: Bytes[] = [];
  colors = new Uint8Array(KEYS * 3);
  macros: Record<number, Bytes> = {};
  profile = 0;
  rate: Record<number, number> = {};
  options: Record<number, Bytes> = {};
  light = new Uint8Array();
  mode = new Uint8Array();
  fast = new Uint8Array();
  /** Travel settings: one byte per key */
  arrays: Record<number, Bytes> = {};
  /** Travel settings that are stored key by key */
  single: Record<number, Record<number, Bytes>> = {};
  /** Every write as hex */
  log: string[] = [];
  private answer = new Uint8Array(64);

  constructor(readonly deviceId = 1783, readonly version = 0x100) {
    this.reset();
  }

  private reset(): void {
    const model = modelFor(this.deviceId);
    if (!model) throw new Error(`Unknown model ${this.deviceId}`);
    const matrix = Uint8Array.from(model.matrix.flat()), fn = Uint8Array.from(model.fn.flat());
    this.base = Array.from({ length: 20 }, (_, i) => (i % 4 === 0 ? matrix.slice() : new Uint8Array(KEYS * 4)));
    this.fn = [fn.slice(), fn.slice()];
    this.colors = new Uint8Array(KEYS * 3);
    this.macros = {};
    this.profile = 0;
    this.rate = {};
    this.options = {};
    this.light = bytes(1, 0, 4, 8, 0, 200, 255);
    this.mode = bytes(3, 0, 0);
    this.fast = new Uint8Array(8);
    this.arrays = Object.fromEntries(
      Object.entries({ 0: 18, 1: 18, 2: 2, 3: 2, 6: 36, 7: 0 }).map(([t, v]) => [t, new Uint8Array(KEYS).fill(v)]));
    this.single = { 4: {}, 5: {}, 8: {}, 9: {} };
    this.answer = new Uint8Array(64);
    this.log = [];
  }

  async setFeature(p: Bytes): Promise<void> {
    if (p.length !== 64) throw new Error("bad report length");
    const op = p[0]!;
    if (op !== 0x0e) {
      const pos = op === 0x07 || op === 0x08 ? 8 : 7;
      if (p[pos] !== (~p.subarray(0, pos).reduce((a, b) => a + b, 0) & 0xff)) throw new Error(`bad checksum for ${op}`);
    }
    if (op & 0x80) {
      const r = this.read(op, p);
      if (r) this.answer = pad(r, 64).slice(0, 64);
      return;
    }
    this.log.push(toHex(p));
    this.store(op, p.slice());
  }

  async getFeature(): Promise<Bytes> {
    return this.answer.slice();
  }

  async close(): Promise<void> {}

  private read(op: number, p: Bytes): Uint8Array | null {
    const answer = (...parts: Uint8Array[]) => concat(bytes(op), ...parts);
    const page = (data: Uint8Array, n = p[2]!) => data.subarray(64 * n, 64 * n + 64);
    const arg = p[1]!;
    switch (op) {
      case 0x8f: return answer(toLittleEndian(this.deviceId, 4));
      case 0x80: return answer(toLittleEndian(this.version, 2));
      case 0xae: return answer(bytes(0, 1));
      case 0x85: return answer(bytes(this.profile));
      case 0x84: return answer(bytes(arg, this.rate[arg] ?? 3));
      case 0x86: return answer(bytes(arg), this.options[arg] ?? new Uint8Array(3));
      case 0x87: return answer(this.light);
      case 0x89: return page(this.base[arg]!);
      case 0x90: return page(this.fn[arg]!);
      case 0x8c: return page(this.colors);
      case 0x8b: return page(this.macros[arg] ?? new Uint8Array(280));
      case 0x9d: return answer(this.mode);
      case 0x9f: return answer(new Uint8Array(7), this.fast);
      case 0xe5: {
        if (this.version < 0x200) return null;
        if (!p[2]) return this.single[arg]![p[3]!] ?? new Uint8Array(1);
        const data = this.arrays[arg];
        return data ? page(data, p[3]!) : null;
      }
      default: return null; // stays silent: the previous answer is returned again
    }
  }

  private store(op: number, p: Bytes): void {
    const arg = p[1]!;
    switch (op) {
      case 0x05: this.profile = arg; break;
      case 0x04: this.rate[arg] = p[2]!; break;
      case 0x06: this.options[arg] = p.slice(2, 5); break;
      case 0x07: this.light = p.slice(1, 8); break;
      case 0x13: this.base[arg]!.set(p.subarray(8, 12), p[2]! * 4); break;
      case 0x15: this.fn[arg]!.set(p.subarray(8, 12), p[2]! * 4); break;
      case 0x0c: this.colors.set(p.subarray(8, 8 + Math.max(0, Math.min(56, KEYS * 3 - 56 * p[4]!))), 56 * p[4]!); break;
      case 0x16: (this.macros[arg] ??= new Uint8Array(280)).set(p.subarray(8, 64), 56 * p[2]!); break;
      case 0x1d: this.mode = p.slice(1, 4); break;
      case 0x1f: this.fast = p.slice(8, 16); break;
      case 0x65:
        if (this.version < 0x200) break;
        if (p[2]) this.arrays[arg]!.set(p.subarray(8, 8 + Math.min(56, KEYS - 56 * p[3]!)), 56 * p[3]!);
        else this.single[arg]![p[3]!] = p.slice(8, 12);
        break;
      case 0x1a: {
        const keys = p[5] === 1 ? [...Array(KEYS).keys()] : p[5] === 2 ? [] : [p[6]!];
        for (const i of keys) {
          for (const [type, pos] of [[0, 4], [1, 8], [2, 9], [3, 10], [6, 25], [7, 3]] as const) this.arrays[type]![i] = p[pos]!;
          this.single[4]![i] = p.slice(11, 12);
          this.single[8]![i] = p.slice(12, 16);
          this.single[5]![i] = p.slice(16, 17);
        }
        break;
      }
      case 0x02: this.reset(); break;
    }
  }

  /** For tests: put bytes straight into the memory, as if another app had written them. */
  poke(area: "base" | "fn" | "arrays", part: number, pos: number, hex: string): void {
    this[area][part]!.set(fromHex(hex), pos);
  }
}
