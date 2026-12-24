/** Akko 3061S HE configuration protocol (see docs/akko-3061s-he-protocol.md). Port of akkohe/protocol.py. */
import rawModels from "../../akkohe/models.json";
import { bytes, concat, fromBigEndian, fromHex, pad, same, toBigEndian, toLittleEndian, u16 } from "./bytes";
import { ProtocolError, ValueError } from "./errors";
import type {
  Bytes, FastPair, FeatureDevice, KeyTravel, KeyValue, Layer, Light, LightInput, Macro, MacroEvent, Mode, Model,
  ModelKey, OptionName, Options, Rate, TravelOption, TravelSpec,
} from "./types";

export const VENDOR_ID = 0x3151;
export const KEYS = 128;
export const FN_LAYERS = 2;
export const LAYERS_PER_PROFILE = 4;
export const MACROS = 50;
export const MACRO_LIMIT = 248;
/** Codes the official app uses for this model. The keyboard may also report 0..2, whose meaning is not confirmed. */
export const RATES: Record<number, number> = { 3: 1000, 4: 500, 6: 250, 5: 125 };
export const MODES = ["comfort", "sensitive", "gaming", "custom"];
export const OPTION_CODE: Record<TravelOption, number> =
  { normal: 0, dks: 2, mt: 3, tgl_hold: 4, tgl_dots: 5, gamepadKey: 6, snap: 7 };
export const LIGHTS: Record<number, string> = {
  0: "LightOff", 1: "LightAlwaysOn", 2: "LightBreath", 3: "LightNeon", 4: "LightWave", 5: "LightRipple",
  6: "LightRaindrop", 7: "LightSnake", 8: "LightPressAction", 9: "LightConverage", 10: "LightSineWave",
  11: "LightKaleidoscope", 12: "LightLineWave", 13: "LightUserPicture", 14: "LightLaser",
  15: "LightCircleWave", 16: "LightDazzing", 17: "LightRainDown", 18: "LightMeteor",
  19: "LightPressActionOff", 20: "LightMusicFollow3", 21: "LightScreenColor", 22: "LightMusicFollow2",
  23: "LightTrain", 24: "LightFireWorks",
};
export const LIGHT_OPTIONS: Record<number, string[]> = {
  4: ["right", "left", "down", "up"], 7: ["z", "return"], 11: ["out", "in"],
  12: ["right", "left"], 15: ["anti-clockwise", "clockwise"],
  20: ["upright", "separate", "intersect"], 22: ["upright", "separate", "intersect"], 24: ["right", "left"],
};
const PALETTE: Record<number, number> =
  { 0: 0xff0000, 1: 0x00ff00, 2: 0x0000ff, 3: 0xff5500, 4: 0x7700ff, 5: 0xffff00, 6: 0xffffff };
const OPTION_BITS: Record<OptionName, number> = { winLock: 0, wasdSwap: 3, ledOff: 4 };
/** Travel fields that are stored as one byte per key: array type -> field */
const TRAVEL_ARRAYS = {
  0: "travel", 1: "liftTravel", 2: "firePressTravel", 3: "fireLiftTravel", 6: "deadZoneTravel",
} as const;

interface RawModel { name: string; matrix: string; fn: string; keys: unknown }
const MODELS = rawModels as Record<string, RawModel>;
export const MODEL_IDS = Object.keys(MODELS).map(Number);

export function cells(raw: Uint8Array): Layer {
  return Array.from({ length: KEYS }, (_, i) => Array.from(raw.subarray(i * 4, i * 4 + 4)) as KeyValue);
}

export function modelFor(deviceId: number): Model | null {
  const m = MODELS[deviceId];
  if (!m) return null;
  return {
    id: deviceId, name: m.name, matrix: cells(fromHex(m.matrix)), fn: cells(fromHex(m.fn)), keys: m.keys as ModelKey[],
  };
}

const invertedSum = (p: Uint8Array): number => ~p.reduce((a, b) => a + b, 0) & 0xff;

export function addChecksum(packet: Uint8Array, mode = 0): Bytes {
  const p = pad(packet, 64);
  if (p.length !== 64) throw new ValueError("packet is longer than 64 bytes");
  if (mode === 0) p[7] = invertedSum(p.subarray(0, 7));
  else if (mode === 1) p[8] = invertedSum(p.subarray(0, 8));
  return p;
}

// ---------------------------------------------------------------- macros

export function encodeMacro(repeat: number, events: MacroEvent[]): Bytes {
  const out = [toLittleEndian(repeat, 2)];
  let i = 0;
  while (i < events.length) {
    const e = events[i++]!;
    if (e.type === "delay") continue; // a delay without an action before it means nothing to the firmware
    let delay = 0;
    for (let next = events[i]; next?.type === "delay"; next = events[++i]) delay += Math.trunc(next.value);
    delay = Math.max(0, Math.min(delay, 65535));
    const short = delay >= 1 && delay <= 127 ? delay : 0;
    if (e.type === "mouse_move") {
      // The app writes and reads the short delay differently here, so always use the long form.
      out.push(bytes(0xf9, 0, e.dx & 0xff, e.dy & 0xff), toLittleEndian(delay, 2));
      continue;
    }
    const code = e.type === "keyboard" ? e.value : 0xf0 + e.value;
    if (!(code >= 4 && code <= 0xf8)) throw new ValueError(`Unsupported macro key code ${code}`);
    out.push(bytes(code, (e.action === "down" ? 0x80 : 0) | short));
    if (!short) out.push(toLittleEndian(delay, 2));
  }
  const raw = concat(...out);
  if (raw.length > MACRO_LIMIT) {
    throw new ValueError(`The macro takes ${raw.length} bytes, the limit is ${MACRO_LIMIT}`);
  }
  return raw;
}

export function decodeMacro(raw: Uint8Array): Macro {
  const events: MacroEvent[] = [];
  const signed = (b: number) => (b > 127 ? b - 256 : b);
  let i = 2;
  while (i + 2 <= raw.length && raw.subarray(i, i + 4).some((b) => b)) {
    const code = raw[i]!, flags = raw[i + 1]!;
    let delay: number;
    if (code === 0xf9) {
      if (i + 4 > raw.length) break; // cut off in the middle: not a macro
      events.push({ type: "mouse_move", dx: signed(raw[i + 2]!), dy: signed(raw[i + 3]!) });
      i += 4;
      delay = flags >> 1;
    } else if (code < 4 || code > 0xf8) {
      break; // not a macro
    } else {
      const action = flags & 0x80 ? "down" : "up";
      if (code >= 0xf0) events.push({ type: "mouse_button", action, value: code - 0xf0 });
      else events.push({ type: "keyboard", action, value: code });
      i += 2;
      delay = flags & 0x7f;
    }
    if (!delay) {
      delay = u16(raw, i);
      i += 2;
    }
    if (delay) events.push({ type: "delay", value: delay });
  }
  return { repeat: u16(raw, 0), events };
}

// ---------------------------------------------------------------- lighting

export function encodeLight(light: LightInput): Bytes {
  const code = light.code;
  if (!(code in LIGHTS)) throw new ValueError("Unknown light effect");
  const option = light.option || 0;
  let low: number;
  if (code === 20 || code === 22) low = light.dazzle ? 0 : 4;
  else if (code === 13) low = 0;
  else if (code === 0 || code === 3 || code === 21) low = 7;
  else low = light.dazzle ? 7 : 8;
  let rgb = light.rgb ?? 0xffffff;
  if (rgb === 0xffffff) rgb = 0xfafffa; // the official app avoids pure white
  if (code === 13) rgb = 0x00c8c8;
  const speed = light.speed ?? 0, value = code === 21 ? 4 : light.value ?? 0;
  if (!(speed >= 0 && speed <= 4 && value >= 0 && value <= 4 && option >= 0 && option <= 15)) {
    throw new ValueError("Speed and brightness must be 0..4");
  }
  return concat(bytes(7, code, 4 - speed, value, (option << 4) | low), toBigEndian(rgb, 3));
}

export function decodeLight(r: Uint8Array): Light {
  const code = r[1]!, low = r[4]! & 15;
  let rgb = fromBigEndian(r.subarray(5, 8)), dazzle: boolean;
  if (rgb === 0xfafffa) rgb = 0xffffff;
  if (code === 20 || code === 22) {
    dazzle = low === 0;
  } else {
    dazzle = low === 7;
    if (low !== 7 && low !== 8 && code !== 13) rgb = PALETTE[low] ?? rgb;
  }
  return {
    code, type: LIGHTS[code] ?? null, speed: Math.max(0, Math.min(4, 4 - r[2]!)), value: Math.min(r[3]!, 4),
    option: r[4]! >> 4, rgb, dazzle,
  };
}

// ---------------------------------------------------------------- travel

function byte(value: number, name: string, low = 0, high = 255): number {
  const v = Math.round(value);
  if (!(v >= low && v <= high)) throw new ValueError(`${name} is out of range: ${value}`); // also catches NaN
  return v;
}

/**
 * Packet 1A. Field names and units are those of the official app.
 *
 * travel, liftTravel: (mm - 0.1) * 10; firePressTravel, fireLiftTravel, dynamicTravel: mm * 10;
 * deadZoneTravel: mm. `index` null means all keys.
 */
export function encodeTravel(profile: number, index: number | null, spec: TravelSpec): Bytes {
  if (spec.option === "snap") throw new ValueError("Snap pairs are not written with this command");
  if (!Object.hasOwn(OPTION_CODE, spec.option)) throw new ValueError(`Unknown key mode: ${spec.option}`);
  const p = new Uint8Array(64);
  p.set(bytes(0x1a, profile, 1, OPTION_CODE[spec.option] | (spec.fire ? 0x80 : 0)));
  p[4] = byte(spec.travel ?? 0, "travel", 0, 39);
  p[5] = spec.option === "gamepadKey" ? 2 : index === null ? 1 : 0;
  p[6] = byte(index ?? 0, "key");
  p[8] = byte(spec.liftTravel ?? 0, "liftTravel", 0, 39);
  p[9] = byte(spec.firePressTravel ?? 0, "firePressTravel", 0, 40);
  p[10] = byte(spec.fireLiftTravel ?? 0, "fireLiftTravel", 0, 40);
  if (spec.option === "dks") {
    p[11] = byte(spec.dynamicTravel - 2, "dynamicTravel", 0, 38);
    if (spec.triggerModes.length !== 4) throw new ValueError("DKS needs exactly 4 triggers");
    p.set(spec.triggerModes.map((t) => byte(t, "trigger")), 12);
  }
  p[16] = spec.option === "mt" ? byte(spec.mt_time ?? 20, "mt_time") : 0;
  if (spec.option === "gamepadKey") {
    const { depth, analog } = spec;
    if (depth.length !== 4 || analog.length !== 4 || depth.some((d, i) => i > 0 && d < depth[i - 1]!)) {
      throw new ValueError("The curve needs 4 points in order");
    }
    for (let i = 0; i < 4; i++) {
      p[17 + 2 * i] = byte(depth[i]!, "depth", 1, 40);
      p[18 + 2 * i] = byte(analog[i]!, "analog");
    }
  }
  p[25] = spec.deadZoneTravel ? byte(spec.deadZoneTravel * 10 - 1, "dead zone") : 0;
  return p;
}

// ---------------------------------------------------------------- the keyboard

const sleep = (seconds: number): Promise<void> | void =>
  seconds > 0 ? new Promise((done) => setTimeout(done, seconds * 1000)) : undefined;

/** Like threading.Event. */
class Flag {
  private waiting = new Set<() => void>();
  constructor(public isSet: boolean) {}

  set(): void {
    this.isSet = true;
    for (const wake of [...this.waiting]) wake();
  }

  clear(): void {
    this.isSet = false;
  }

  /** Resolves to false after the timeout. */
  wait(seconds: number): Promise<boolean> {
    if (this.isSet) return Promise.resolve(true);
    return new Promise((done) => {
      const finish = (result: boolean) => {
        clearTimeout(timer);
        this.waiting.delete(wake);
        done(result);
      };
      const wake = () => finish(true);
      const timer = setTimeout(() => finish(false), seconds * 1000);
      this.waiting.add(wake);
    });
  }
}

const range = (n: number, step = 1): number[] => Array.from({ length: Math.ceil(n / step) }, (_, i) => i * step);
const shown = (value: unknown): string => (typeof value === "string" ? `'${value}'` : String(value));

function check<T>(value: T, allowed: readonly T[], what: string): void {
  if (!allowed.includes(value)) throw new ValueError(`Bad ${what}: ${shown(value)}`);
}

export interface KeyboardDelays {
  write: number;
  read: number;
}

/**
 * Protocol client. It has no lock of its own: a command and its answer are two reports, so the owner (Service) must
 * not start an operation before the previous one has finished. Only `onBusy` may be called at any time.
 */
export class Keyboard {
  deviceId = 0;
  version = 0;
  mledVersion = 0;
  model: Model | null = null;
  hasArrays = false;
  /** While the firmware stores data it silently drops new writes. It reports this with "busy" and "free" events. */
  hasEvents = false;
  readonly ready = new Flag(true);
  private readonly wasBusy = new Flag(false);
  private readonly pace: number;

  private constructor(readonly dev: FeatureDevice, private readonly delays: KeyboardDelays) {
    this.pace = delays.write ? 1 : 0; // the simulator does not need real pauses
  }

  static async open(device: FeatureDevice, delays: KeyboardDelays = { write: 0.01, read: 0.005 }): Promise<Keyboard> {
    const kb = new Keyboard(device, delays);
    const id = await kb.query(0x8f);
    kb.deviceId = new DataView(id.buffer, id.byteOffset).getInt32(1, true);
    kb.version = u16(await kb.query(0x80), 1);
    kb.mledVersion = u16(await kb.query(0xae), 1);
    kb.model = modelFor(kb.deviceId);
    kb.hasArrays = await kb.supports(0xe5, 0, 1, 0);
    return kb;
  }

  // ---- transport

  onBusy(busy: boolean): void {
    if (busy) {
      this.ready.clear();
      this.wasBusy.set();
    } else {
      this.ready.set();
    }
  }

  private async waitReady(): Promise<void> {
    if (!(await this.ready.wait(5))) this.ready.set(); // the "free" event was lost
  }

  /** Send one packet. `stored`: the firmware saves it to flash, so wait until it has finished. */
  private async write(packet: Uint8Array, { checksum = 0, stored = true, slow = false } = {}): Promise<void> {
    const data = addChecksum(packet, checksum);
    await this.waitReady();
    await sleep(this.delays.write);
    this.wasBusy.clear();
    await this.dev.setFeature(data);
    if (!stored || data[0]! & 0x80) return;
    if (this.hasEvents) {
      if (await this.wasBusy.wait(slow ? 1.5 : 0.15)) await this.waitReady();
    } else {
      await sleep((slow ? 2 : 0.4) * this.pace);
    }
  }

  private async request(op: number, ...args: number[]): Promise<Bytes> {
    if (!(op & 0x80)) throw new ValueError("not a read command");
    await this.write(bytes(op, ...args));
    await sleep(this.delays.read);
    return this.dev.getFeature();
  }

  /** Read command whose answer starts with the same opcode. */
  private async query(op: number, ...args: number[]): Promise<Bytes> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const r = await this.request(op, ...args);
      if (r[0] === op) return r;
      await sleep(0.1 * attempt + 0.02);
    }
    throw new ProtocolError(`The keyboard did not answer command ${op.toString(16).toUpperCase()}`);
  }

  /** Old firmware ignores unknown reads and returns the previous answer again. */
  private async supports(op: number, ...args: number[]): Promise<boolean> {
    const marker = await this.query(0x8f);
    return !same((await this.request(op, ...args)).subarray(0, 8), marker.subarray(0, 8));
  }

  /** Raw paged answers carry no header, so read until two passes agree. */
  private async pages(op: number, arg: number, count: number): Promise<Bytes> {
    let last: Bytes | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const parts: Bytes[] = [];
      for (let page = 0; page < count; page++) parts.push((await this.request(op, arg, page)).slice(0, 64));
      const raw = concat(...parts);
      if (last && same(raw, last)) return raw;
      last = raw;
    }
    throw new ProtocolError("Unstable answers. Is another keyboard app running?");
  }

  /** Read back until the new value appears. */
  private async verify(matches: () => Promise<boolean>, what: string): Promise<void> {
    for (const delay of [0.03, 0.1, 0.3, 0.7, 1.0, 1.5]) {
      await sleep(delay * this.pace);
      try {
        if (await matches()) return;
      } catch (e) {
        if (!(e instanceof ProtocolError)) throw e; // a ProtocolError here means: still busy
      }
    }
    throw new ProtocolError("The keyboard did not keep the new value: " + what);
  }

  // ---- profile and layers

  get layers(): number {
    return this.deviceId === 1878 || this.deviceId === 2043 ? 20 : 8;
  }

  /** First layer of every profile. */
  get profiles(): number[] {
    return range(this.layers, LAYERS_PER_PROFILE);
  }

  async getProfile(): Promise<number> {
    return (await this.query(0x85))[1]!;
  }

  async setProfile(layer: number): Promise<void> {
    check(layer, this.profiles, "profile");
    await this.write(bytes(5, layer));
    await this.verify(async () => (await this.getProfile()) === layer, "profile");
  }

  async getLayer(layer: number, fn = false): Promise<Layer> {
    check(layer, range(fn ? FN_LAYERS : this.layers), "layer");
    return cells(await this.pages(fn ? 0x90 : 0x89, layer, 8));
  }

  async setKey(layer: number, index: number, value: ArrayLike<number>, fn = false): Promise<void> {
    check(layer, range(fn ? FN_LAYERS : this.layers), "layer");
    check(index, range(KEYS), "key");
    if (value.length !== 4) throw new ValueError("A key value is 4 bytes");
    await this.write(bytes(fn ? 0x15 : 0x13, layer, index, 0, 0, 0, 0, 0, ...Array.from(value)));
    const page = index >> 4, pos = (index * 4) % 64;
    await this.verify(
      async () => same((await this.request(fn ? 0x90 : 0x89, layer, page)).subarray(pos, pos + 4), value), "key");
  }

  // ---- options

  private async profileOrActive(profile?: number): Promise<number> {
    if (profile === undefined) return this.getProfile();
    check(profile, this.profiles, "profile");
    return profile;
  }

  async getRate(profile?: number): Promise<Rate> {
    const code = (await this.query(0x84, await this.profileOrActive(profile)))[2]!;
    return { code, hz: RATES[code] ?? null };
  }

  async setRate(code: number, profile?: number): Promise<void> {
    check(code, range(7), "rate");
    const p = await this.profileOrActive(profile);
    await this.write(bytes(4, p, code));
    await this.verify(async () => (await this.query(0x84, p))[2] === code, "polling rate");
  }

  async getOptions(profile?: number): Promise<Options> {
    const r = await this.query(0x86, await this.profileOrActive(profile));
    const on = (name: OptionName) => Boolean((r[2]! >> OPTION_BITS[name]) & 1);
    return { winLock: on("winLock"), wasdSwap: on("wasdSwap"), ledOff: on("ledOff"), raw: Array.from(r.subarray(2, 5)) };
  }

  async setOption(name: OptionName, on: boolean, profile?: number): Promise<void> {
    check(name, Object.keys(OPTION_BITS) as OptionName[], "option");
    const p = await this.profileOrActive(profile);
    const r = await this.query(0x86, p);
    const bit = 1 << OPTION_BITS[name];
    const flags = on ? r[2]! | bit : r[2]! & ~bit;
    await this.write(bytes(6, p, flags, r[3]!, r[4]!));
    await this.verify(async () => ((await this.query(0x86, p))[2]! & bit) === (flags & bit), name);
  }

  // ---- lighting

  async getLight(): Promise<Light> {
    return decodeLight(await this.query(0x87));
  }

  async setLight(light: LightInput): Promise<void> {
    const packet = encodeLight(light);
    await this.write(packet, { checksum: 1, slow: true });
    await this.verify(async () => same((await this.query(0x87)).subarray(1, 4), packet.subarray(1, 4)), "lighting");
  }

  async getColors(): Promise<number[]> {
    const raw = await this.pages(0x8c, 0, 6);
    return range(KEYS).map((i) => fromBigEndian(raw.subarray(i * 3, i * 3 + 3)));
  }

  async setColors(colors: number[]): Promise<void> {
    if (colors.length !== KEYS) throw new ValueError(`Expected ${KEYS} colors`);
    const raw = concat(...colors.map((c) => toBigEndian(c, 3)));
    for (let page = 0; page < 7; page++) {
      await this.write(concat(bytes(0x0c, 0, 0x80, 0x01, page, 0, 0, 0), pad(raw.subarray(56 * page, 56 * page + 56), 56)),
        { stored: page === 6, slow: true });
    }
    await this.verify(async () => same(await this.getColors(), colors), "key colors");
  }

  /** 32 band levels for the music effects. */
  async setMusic(levels: number[]): Promise<void> {
    const body = levels.slice(0, 32).map((x) => Math.min(255, Math.max(0, Math.trunc(x))));
    await this.write(concat(pad(bytes(0x0d), 8), bytes(...body)), { stored: false });
  }

  async setScreenColor(rgb: number): Promise<void> {
    // The official app sends one RGBA pixel right after the opcode, without a checksum.
    await this.write(concat(bytes(0x0e), toBigEndian(rgb, 3), bytes(0xff)), { checksum: 2, stored: false });
  }

  // ---- macros

  async getMacro(number: number): Promise<Macro & { number: number }> {
    check(number, range(MACROS), "macro");
    return { ...decodeMacro(await this.pages(0x8b, number, 4)), number };
  }

  async setMacro(number: number, repeat: number, events: MacroEvent[]): Promise<void> {
    check(number, range(MACROS), "macro");
    const encoded = encodeMacro(repeat, events), raw = pad(encoded, 256);
    // An empty page must not be skipped in the middle, and the end marker must be written.
    const used = raw.findLastIndex((b) => b !== 0) + 1;
    const pages = Math.min(5, Math.floor(Math.max(1, used + 4 + 55) / 56));
    for (let page = 0; page < pages; page++) {
      await this.write(concat(bytes(0x16, number, page, 56, page === pages - 1 ? 1 : 0, 0, 0, 0),
        pad(raw.subarray(56 * page, 56 * page + 56), 56)), { stored: page === pages - 1, slow: true });
    }
    const want = JSON.stringify(decodeMacro(raw));
    await this.verify(async () => JSON.stringify(decodeMacro(await this.pages(0x8b, number, 4))) === want, "macro");
  }

  // ---- Hall switches

  async getMode(): Promise<Mode> {
    const r = await this.query(0x9d);
    return { mode: MODES[r[1]!] ?? null, keyboardDisable: r[2] === 1, gamepadEnable: r[3] === 1 };
  }

  async setMode(mode: string, keyboardDisable: boolean, gamepadEnable: boolean): Promise<void> {
    check(mode, MODES, "mode");
    const want = bytes(MODES.indexOf(mode), keyboardDisable ? 1 : 0, gamepadEnable ? 1 : 0);
    await this.write(concat(bytes(0x1d), want));
    await this.verify(async () => same((await this.query(0x9d)).subarray(1, 4), want), "travel mode");
  }

  async getFast(): Promise<FastPair[]> {
    const r = await this.query(0x9f);
    return range(4).map((i) => ({ on: r[8 + 2 * i] === 1, index: r[9 + 2 * i]! }));
  }

  async setFast(pairs: FastPair[]): Promise<void> {
    if (pairs.length !== 4) throw new ValueError("Expected 4 slots");
    const body = bytes(...pairs.flatMap((p) => [p.on && p.index ? 1 : 0, p.index]));
    await this.write(concat(pad(bytes(0x1f), 8), body));
    await this.verify(async () => same((await this.query(0x9f)).subarray(8, 16), body), "light speed keys");
  }

  /** This firmware family cannot read these settings back (version below 200). */
  async writeTravel(profile: number, index: number | null, spec: TravelSpec): Promise<void> {
    check(profile, this.profiles, "profile");
    await this.write(encodeTravel(profile, index, spec));
    if (index === null) await sleep(0.1 * this.pace);
  }

  private async travelArray(type: number): Promise<Bytes> {
    return concat(await this.request(0xe5, type, 1, 0), await this.request(0xe5, type, 1, 1));
  }

  /** All per-key travel settings, for firmware with array commands. */
  async readTravel(): Promise<Record<number, KeyTravel> | null> {
    if (!this.hasArrays || !this.model) return null;
    const arrays: Record<number, Bytes> = {};
    for (const type of [0, 1, 2, 3, 6, 7]) arrays[type] = await this.travelArray(type);
    const names = Object.fromEntries(Object.entries(OPTION_CODE).map(([name, code]) => [code, name as TravelOption]));
    const out: Record<number, KeyTravel> = {};
    for (const [i] of this.model.keys) {
      const mode = arrays[7]![i]!, option = names[mode & 0x7f] ?? "normal";
      const points = { fire: Boolean(mode & 0x80) } as Record<string, number | boolean>;
      for (const [type, field] of Object.entries(TRAVEL_ARRAYS)) {
        const v = arrays[+type]![i]!;
        points[field] = field === "deadZoneTravel" && v ? (v + 1) / 10 : v;
      }
      const single = (type: number) => this.request(0xe5, type, 0, i);
      if (option === "dks") {
        const dynamicTravel = (await single(4))[0]! + 2;
        out[i] = { option, ...points, dynamicTravel, triggerModes: Array.from((await single(8)).subarray(0, 4)) };
      } else if (option === "mt") {
        out[i] = { option, ...points, mt_time: (await single(5))[0]! };
      } else if (option === "snap") {
        out[i] = { option, ...points, bind: (await single(9))[0]! };
      } else {
        out[i] = { option, ...points } as KeyTravel;
      }
    }
    return out;
  }

  /** Bind two keys as a Snap pair. Needs firmware 200 or newer. */
  async setSnap(first: number, second: number, on = true): Promise<void> {
    if (!this.hasArrays || !this.model) throw new ProtocolError("Snap keys need keyboard firmware 200 or newer");
    const modes = await this.travelArray(7);
    const known = this.model.keys.map((k) => k[0]);
    for (const i of [first, second]) {
      check(i, known, "key");
      modes[i] = (modes[i]! & 0x80) | (on ? OPTION_CODE.snap : 0);
    }
    const from = Math.floor(Math.min(first, second) / 56), to = Math.floor(Math.max(first, second) / 56);
    for (let page = from; page <= to; page++) {
      await this.write(concat(bytes(0x65, 7, 1, page, on ? 0 : 1, 0, 0, 0), pad(modes.subarray(56 * page, 56 * page + 56), 56)));
    }
    if (on) {
      await this.write(bytes(0x65, 9, 0, first, 0, 0, 0, 0, second));
      await this.write(bytes(0x65, 9, 0, second, 1, 0, 0, 0, first));
    }
    await sleep(0.5 * this.pace);
  }

  async streamTravel(on: boolean): Promise<void> {
    await this.write(bytes(0x1b, on ? 1 : 0), { stored: false });
  }

  /**
   * For a page that is being closed: timers do not run any more, so send at once and do not wait. Ends the travel
   * test, during which the keyboard does not type, and the calibration.
   */
  sendLastWords(stream: boolean, calibration: boolean): void {
    const send = (packet: Bytes) => void this.dev.setFeature(addChecksum(packet)).catch(() => {});
    if (stream) send(bytes(0x1b, 0));
    if (calibration) send(bytes(0x1e, 0));
  }

  async calibrateZero(): Promise<void> {
    await this.write(bytes(0x1c, 1));
    await sleep(2 * this.pace);
    await this.write(bytes(0x1c, 0));
    await sleep(0.5 * this.pace);
  }

  async calibrateMax(on: boolean): Promise<void> {
    await this.write(bytes(0x1e, on ? 1 : 0));
  }

  async factoryReset(): Promise<void> {
    await this.write(bytes(0x02));
    await sleep(2 * this.pace);
  }
}
