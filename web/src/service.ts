/**
 * Connection management, saved settings and the operations for the page. Port of akkohe/service.py.
 *
 * Everything that talks to the keyboard goes through one queue. `call` and `snapshot` enter it; the private methods
 * run inside it and call each other directly. Entering the queue from inside would wait forever.
 */
import { bytes, fromHex, toHex } from "./bytes";
import { AccessError, HidError, InUseError, ProtocolError, StorageError, ValueError } from "./errors";
import { copy, equal } from "./json";
import { fromOfficial, indexOf, originalOf, toOfficial, type OfficialItem } from "./keycodes";
import { encodeTravel, FN_LAYERS, Keyboard, KEYS, LAYERS_PER_PROFILE, MACROS, type KeyboardDelays } from "./protocol";
import type { Store } from "./storage";
import type { Callbacks } from "./transport";
import type {
  Bytes, Curve, FastPair, FeatureDevice, KeyTravel, KeyValue, Layer, Light, LightInput, Macro, MacroEvent, Mode, ModelKey,
  OptionName, Options, Rate,
} from "./types";

export const DEFAULT_TRAVEL = {
  option: "normal", fire: false, travel: 18, liftTravel: 18, firePressTravel: 2, fireLiftTravel: 2, deadZoneTravel: 3.7,
} as const satisfies KeyTravel;
/** How many actions a mode has. Action i lives in layer profile + i. */
const SLOTS: Record<string, number> = { dks: 4, mt: 2, tgl_hold: 1, tgl_dots: 1 };
const TRAVEL_FIELDS = ["option", "fire", "travel", "liftTravel", "firePressTravel", "fireLiftTravel", "deadZoneTravel",
  "dynamicTravel", "triggerModes", "mt_time"];
const STREAM_LIMIT = 120; // seconds; the keyboard does not type while streaming
const RETRY = 1.5; // seconds
const AUTO_COPIES = 30;
const COPY_NAME = /^\d+-\d{8}-\d{6}-[\w-]+\.json$/;
const NOT_FOUND = "Keyboard not found";

export interface Link {
  device: FeatureDevice;
  hasEvents: boolean;
  delays?: KeyboardDelays;
}

/** Opens the keyboard. Returns null if there is none, or if the user has not picked it yet. */
export type Connector = (callbacks: Callbacks) => Promise<Link | null>;

/** Travel settings of one profile. Old firmware cannot report them, so this is what the program wrote itself. */
interface ProfileTravel {
  all: KeyTravel | null;
  keys: Record<string, KeyTravel>;
  curve: Curve | null;
}

interface State {
  profile: number;
  layers: Layer[];
  fn: Layer[];
  colors: number[];
  mode: Mode;
  fast: FastPair[];
  macros: Record<number, Macro>;
  rate: Rate;
  options: Options;
  light: Light;
}

export interface Backup {
  format: "akkohe-backup";
  version: 1;
  device_id: number;
  created: string;
  layers: string[][];
  fn: string[][];
  colors: number[];
  light: Light;
  mode: Mode;
  fast: FastPair[];
  profile: number;
  profiles: Record<string, { rate: number; options: Record<OptionName, boolean> }>;
  macros: Record<string, Macro>;
  travel: Record<string, ProfileTravel>;
}

type OfficialMode = Record<string, unknown> & {
  option?: string; all?: boolean; original?: number; index?: number; mode?: string; bindKeyOriginal?: number;
  depth?: number[]; analog?: number[];
};

interface OfficialFile {
  name?: string;
  value: OfficialItem[];
  subLayers?: OfficialItem[][];
  magnetismModes?: OfficialMode[];
}

/** Why there is no connection. The page explains each case in the user's language. */
export type Problem = "missing" | "access" | "in-use" | "other";

export type Snapshot = { connected: false; connecting: boolean; demo: boolean; error: string | null; problem: Problem | null }
  | (State & {
    connected: true; connecting: false; demo: boolean; error: null; problem: null; streaming: boolean; calibrating: boolean;
    travel: Record<string, ProfileTravel>; foreign: Record<string, number[]>; keys: ModelKey[]; matrix: Layer; fnDefault: Layer;
    device: { id: number; name: string; keyboard: string; mled: string; arrays: boolean; layers: number; tested: boolean };
  });

export type ServiceEvent = { type: "connecting" | "connected" | "disconnected" | "changed" }
  | { type: "stream"; on: boolean } | { type: "travel"; value: number } | { type: "notice"; text: string };

const isFnKey = (v: KeyValue) => v[0] === 0x0a && v[1] === 1;
const isZero = (v: KeyValue) => v.every((b) => b === 0);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Key values from a copy. Throws if anything is missing, so that a damaged file does not get written in part. */
function unpack(layers: unknown, count: number): number[][][] {
  const damaged = new ValueError("The backup file is damaged");
  if (!Array.isArray(layers) || layers.length !== count) throw damaged;
  return layers.map((layer) => {
    if (!Array.isArray(layer) || layer.length !== KEYS) throw damaged;
    return layer.map((v) => {
      let raw: Bytes;
      try {
        raw = typeof v === "string" ? fromHex(v) : bytes(...(v as number[]));
      } catch {
        throw damaged;
      }
      if (raw.length !== 4) throw damaged;
      return Array.from(raw);
    });
  });
}

/** Local time: 2026-12-24T04:39:00 */
function now(): string {
  const d = new Date(), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export class Service {
  private kb: Keyboard | null = null;
  private link: Link | null = null;
  private state: State | null = null;
  private travel: Record<string, ProfileTravel> = {};
  private error: string | null = NOT_FOUND;
  private problem: Problem | null = "missing";
  private connecting = false;
  private streaming = false;
  private calibrating = false;
  private stopped = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(e: ServiceEvent) => void>();
  private streamTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private wasReset = false;
  private wake: () => void = () => {};

  constructor(private readonly connector: Connector, private readonly store: Store, private readonly demo = false) {}

  // ---- connection

  /** Connect as soon as there is a keyboard, and again after it was lost. */
  start(): void {
    void this.watch();
  }

  /** Try to connect now, for example because the user has just picked the keyboard. */
  retry(): void {
    this.wake();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wake();
    await this.enqueue(async () => {
      try {
        if (this.streaming) await this.kb?.streamTravel(false);
        if (this.calibrating) await this.kb?.calibrateMax(false);
      } catch (e) {
        if (!(e instanceof HidError)) throw e;
      }
      await this.disconnect("Stopped");
    });
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job);
    this.queue = result.catch(() => {});
    return result;
  }

  private async watch(): Promise<void> {
    while (!this.stopped) {
      if (!this.kb) await this.connect().catch(() => {}); // the reason is in the snapshot
      await new Promise<void>((done) => {
        const timer = setTimeout(done, RETRY * 1000);
        this.wake = () => {
          clearTimeout(timer);
          done();
        };
      });
    }
  }

  /** One attempt. Throws if there is no usable keyboard. */
  connect(): Promise<void> {
    return this.enqueue(async () => {
      if (this.kb || this.stopped) return;
      let link: Link | null = null;
      try {
        link = await this.connector({
          onEvent: (report) => this.handleReport(report),
          onLost: () => this.lost(link),
        });
        if (!link) throw new HidError(NOT_FOUND);
        this.link = link;
        this.connecting = true;
        this.emit({ type: "connecting" });
        const kb = await Keyboard.open(link.device, link.delays);
        if (!kb.model) throw new HidError(`Unsupported keyboard model, ID ${kb.deviceId}`);
        this.kb = kb;
        await kb.streamTravel(false); // a closed tab may have left the travel test on
        this.state = await this.load();
        this.autoBackup(await this.exportBackup());
        kb.hasEvents = link.hasEvents;
      } catch (e) {
        await this.disconnect(messageOf(e), !link && e instanceof HidError && e.message === NOT_FOUND ? "missing"
          : e instanceof AccessError ? "access" : e instanceof InUseError ? "in-use" : "other");
        throw e;
      }
      this.connecting = false;
      this.error = this.problem = null;
      this.emit({ type: "connected" });
    });
  }

  private async disconnect(reason: string, problem: Problem = "other"): Promise<void> {
    const changed = this.link !== null || this.error !== reason;
    const device = this.link?.device;
    clearTimeout(this.streamTimer);
    clearTimeout(this.refreshTimer);
    this.kb = this.link = this.state = null;
    this.connecting = this.streaming = this.calibrating = this.wasReset = false;
    this.error = reason;
    this.problem = problem;
    await device?.close();
    if (changed) this.emit({ type: "disconnected" });
  }

  /** The cable was pulled out. A running operation fails by itself, so wait for it. */
  private lost(link: Link | null): void {
    this.kb?.onBusy(false); // nobody will send "free" any more
    void this.enqueue(async () => {
      if (link && this.link === link) await this.disconnect(NOT_FOUND, "missing");
    });
  }

  private get keyboard(): Keyboard {
    if (!this.kb) throw new HidError(this.error ?? NOT_FOUND);
    return this.kb;
  }

  private get current(): State {
    if (!this.state) throw new HidError(this.error ?? NOT_FOUND);
    return this.state;
  }

  private get matrix(): Layer {
    return this.keyboard.model!.matrix;
  }

  private get keyNumbers(): number[] {
    return this.keyboard.model!.keys.map((k) => k[0]);
  }

  private async load(): Promise<State> {
    const kb = this.keyboard;
    const layers: Layer[] = [], fn: Layer[] = [];
    const profile = await kb.getProfile();
    for (let i = 0; i < kb.layers; i++) layers.push(await kb.getLayer(i));
    for (let i = 0; i < FN_LAYERS; i++) fn.push(await kb.getLayer(i, true));
    const state: State = {
      profile, layers, fn, colors: await kb.getColors(), mode: await kb.getMode(), fast: await kb.getFast(), macros: {},
      ...(await this.loadSmall()),
    };
    await this.loadMacros(state);
    const saved = this.store.get(`travel-${kb.deviceId}`);
    this.travel = isObject(saved) ? (saved as Record<string, ProfileTravel>) : {};
    for (const p of kb.profiles) this.travel[p] ??= { all: null, keys: {}, curve: null };
    await this.syncTravel(profile);
    return state;
  }

  /** Read the macros that are used by some key and are not known yet. */
  private async loadMacros(state: State): Promise<void> {
    for (const v of [...state.layers, ...state.fn].flat()) {
      if (v[0] === 9 && v[2] < MACROS && !(v[2] in state.macros)) state.macros[v[2]] = await this.keyboard.getMacro(v[2]);
    }
  }

  private async loadSmall(): Promise<Pick<State, "rate" | "options" | "light">> {
    const kb = this.keyboard;
    return { rate: await kb.getRate(), options: await kb.getOptions(), light: await kb.getLight() };
  }

  private async syncTravel(profile: number): Promise<void> {
    const real = await this.keyboard.readTravel();
    if (real) this.travelOf(profile).keys = real;
  }

  private travelOf(profile: number | string): ProfileTravel {
    const t = this.travel[profile];
    if (!t) throw new ValueError(`Bad profile: ${profile}`);
    return t;
  }

  // ---- events

  listen(listener: (e: ServiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private emit(event: ServiceEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  /** Runs outside the queue: a write inside it waits for the "free" event. */
  handleReport(r: Bytes): void {
    const code = r[0]!;
    if (code === 0x0f) this.kb?.onBusy(Boolean(r[1]));
    else if (code === 0x1b) this.emit({ type: "travel", value: r[1]! });
    else if (code === 0x01 || code === 0x0d || code === 0x1d || (code >= 0x02 && code <= 0x07)) this.refreshSoon(code);
  }

  /** Something was changed on the keyboard itself. Several events in a row cause one refresh. */
  private refreshSoon(code: number): void {
    this.wasReset ||= code === 0x0d;
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.enqueue(async () => {
      if (!this.kb || !this.state) return;
      const reset = this.wasReset;
      this.wasReset = false;
      try {
        if (reset) {
          this.forgetTravel();
          this.state = await this.load();
        } else {
          Object.assign(this.state, await this.loadSmall(), { profile: await this.kb.getProfile(), mode: await this.kb.getMode() });
        }
        this.emit({ type: "changed" });
      } catch (e) {
        if (e instanceof HidError) await this.disconnect(e.message);
        else this.emit({ type: "notice", text: messageOf(e) });
      }
    }), 500);
  }

  private async endStream(): Promise<void> {
    clearTimeout(this.streamTimer);
    if (!this.streaming || !this.kb) return;
    this.streaming = false;
    await this.kb.streamTravel(false);
    this.emit({ type: "stream", on: false });
  }

  // ---- the tab

  get isCalibrating(): boolean {
    return this.calibrating;
  }

  pageHidden(): void {
    if (!this.streaming) return;
    this.kb?.sendLastWords(true, false); // the tab may be closing right now
    void this.enqueue(() => this.endStream()).catch(() => {});
  }

  pageClosing(): void {
    this.kb?.sendLastWords(this.streaming, this.calibrating);
  }

  // ---- operations for the page

  /** Run one operation. Arguments and results are copied, as they were when they went through HTTP. */
  async call(method: string, args: object = {}): Promise<unknown> {
    if (!Object.hasOwn(this.operations, method)) throw new ValueError("Unknown method");
    const run = this.operations[method as keyof typeof this.operations] as (args: unknown) => Promise<unknown>;
    const input = copy(args);
    return this.enqueue(async () => {
      void this.keyboard; // throws if there is no connection
      try {
        return copy(await run(input));
      } catch (e) {
        if (e instanceof HidError && !(e instanceof ProtocolError)) await this.disconnect(e.message);
        throw e;
      }
    });
  }

  /** While the keyboard is being read this answers at once, so that the page has something to show. */
  async snapshot(): Promise<Snapshot> {
    return this.kb && !this.connecting ? this.enqueue(async () => copy(this.describe())) : this.describe();
  }

  private describe(): Snapshot {
    const { kb, state, demo, connecting, streaming, calibrating, travel } = this;
    if (!kb?.model || !state || connecting) return { connected: false, connecting, demo, error: this.error, problem: this.problem };
    return {
      ...state, connected: true, connecting: false, demo, error: null, problem: null, streaming, calibrating, travel,
      foreign: Object.fromEntries(Object.keys(travel).map((p) => [p, this.foreignKeys(+p)])),
      keys: kb.model.keys, matrix: kb.model.matrix, fnDefault: kb.model.fn,
      device: {
        id: kb.deviceId, name: kb.model.name, keyboard: kb.version.toString(16).toUpperCase(),
        mled: kb.mledVersion.toString(16).toUpperCase(), arrays: kb.hasArrays, layers: kb.layers, tested: kb.deviceId === 1783,
      },
    };
  }

  /** The names are the same as in the Python app. */
  private readonly operations = {
    refresh: async () => { this.state = await this.load(); },
    set_profile: (a: { layer: number }) => this.setProfile(a.layer),
    set_keys: (a: { layer: number; values: Record<string, number[]>; fn?: boolean }) =>
      this.setKeys(a.layer, Object.entries(a.values).map(([i, v]) => [Number(i), v]), a.fn),
    set_rate: async (a: { code: number }) => {
      await this.keyboard.setRate(a.code);
      this.current.rate = await this.keyboard.getRate();
    },
    set_option: async (a: { name: OptionName; on: boolean }) => {
      await this.keyboard.setOption(a.name, a.on);
      this.current.options = await this.keyboard.getOptions();
    },
    set_light: (a: { light: LightInput }) => this.setLight(a.light),
    set_colors: (a: { colors: number[] }) => this.setColors(a.colors),
    music: (a: { levels: number[] }) => this.keyboard.setMusic(a.levels),
    screen_color: (a: { rgb: number }) => this.keyboard.setScreenColor(a.rgb),
    get_macro: (a: { number: number }) => this.keyboard.getMacro(a.number),
    set_macro: (a: { number: number; repeat: number; events: MacroEvent[] }) => this.setMacro(a.number, a.repeat, a.events),
    set_travel: (a: { profile: number; spec: KeyTravel; indices?: number[] | null; actions?: number[][] | null }) =>
      a.indices ? this.setKeyTravel(a.profile, a.spec, a.indices, a.actions ?? null) : this.setCommonTravel(a.profile, a.spec),
    reset_travel: (a: { profile: number; indices: number[] }) => this.resetTravel(a.profile, a.indices),
    set_curve: (a: { profile: number; depth: number[]; analog: number[] }) => this.setCurve(a.profile, a.depth, a.analog),
    set_mode: (a: { mode: string; keyboardDisable?: boolean; gamepadEnable?: boolean }) => this.setMode(a),
    set_fast: (a: { pairs: FastPair[] }) => this.setFast(a.pairs),
    set_snap: async (a: { profile: number; first: number; second: number; on?: boolean }) => {
      if (a.profile !== this.current.profile) throw new ValueError("Switch to this profile first");
      await this.keyboard.setSnap(a.first, a.second, a.on);
      await this.syncTravel(a.profile);
    },
    stream: (a: { on: boolean }) => this.stream(a.on),
    calibrate: (a: { step: string }) => this.calibrate(a.step),
    factory_reset: async () => {
      await this.backupNow("before-reset");
      await this.keyboard.factoryReset();
      this.forgetTravel();
      this.state = await this.load();
    },
    export_backup: () => this.exportBackup(),
    list_backups: async () => this.listBackups(),
    read_backup: async (a: { name: string }) => this.readBackup(a.name),
    restore_file: async (a: { name: string }) => this.restore(this.readBackup(a.name)),
    restore: (a: { data: unknown }) => this.restore(a.data),
    export_official: async (a: { layer: number; fn?: boolean }) => this.exportOfficial(a.layer, a.fn),
    import_official: (a: { data: unknown; layer: number; fn?: boolean }) => this.importOfficial(a.data, a.layer, a.fn),
  };

  private async setProfile(layer: number): Promise<void> {
    await this.keyboard.setProfile(layer);
    this.current.profile = layer;
    await this.syncTravel(layer);
    Object.assign(this.current, await this.loadSmall());
  }

  private async setKeys(layer: number, values: [index: number, value: number[]][], fn = false): Promise<void> {
    const target = this.current[fn ? "fn" : "layers"][layer];
    if (!target) throw new ValueError("Bad layer");
    for (const [i, v] of values) {
      if (!(Number.isInteger(i) && i >= 0 && i < KEYS && v.length === 4 && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 255))) {
        throw new ValueError("Bad key value");
      }
    }
    for (const [index, value] of values) {
      const v = [...value] as KeyValue, old = target[index]!;
      if (equal(v, old)) continue;
      await this.keyboard.setKey(layer, index, v, fn);
      target[index] = v;
      const known = fn ? undefined : this.travel[layer]?.keys[index];
      if (known?.option === "mt" && isFnKey(v) !== isFnKey(old)) await this.writeKeyTravel(layer, index, known);
    }
  }

  private async setLight(light: LightInput): Promise<void> {
    await this.keyboard.setLight(light);
    this.current.light = await this.keyboard.getLight();
  }

  private async setColors(colors: number[]): Promise<void> {
    await this.keyboard.setColors(colors);
    this.current.colors = [...colors];
  }

  private async setMacro(number: number, repeat: number, events: MacroEvent[]): Promise<void> {
    await this.keyboard.setMacro(number, repeat, events);
    this.current.macros[number] = await this.keyboard.getMacro(number);
  }

  private async setMode({ mode, keyboardDisable = false, gamepadEnable = false }:
    { mode: string; keyboardDisable?: boolean; gamepadEnable?: boolean }): Promise<void> {
    await this.keyboard.setMode(mode, keyboardDisable, gamepadEnable);
    this.current.mode = await this.keyboard.getMode();
  }

  private async setFast(pairs: FastPair[]): Promise<void> {
    await this.keyboard.setFast(pairs);
    this.current.fast = await this.keyboard.getFast();
  }

  // ---- travel

  private saveTravel(): void {
    this.store.set(`travel-${this.keyboard.deviceId}`, this.travel);
  }

  /**
   * Write the settings of one key, with a workaround for a firmware bug.
   *
   * While Fn is on, the firmware handles every key as an ordinary one and forgets its Mod-Tap state, even for the key
   * that holds Fn. If that key releases Fn before it is fully up, the rest of the way counts as a new tap. With both
   * points at 0.1 mm Fn stays on until the key is fully up. Mod-Tap itself does not use these points. The saved
   * settings keep the user's values. Details: section 14 of the protocol document.
   */
  private async writeKeyTravel(profile: number, index: number, spec: KeyTravel): Promise<void> {
    const value = this.current.layers[profile]?.[index];
    const shallow = spec.option === "mt" && value && isFnKey(value);
    await this.keyboard.writeTravel(profile, index, shallow ? { ...spec, travel: 0, liftTravel: 0 } : spec);
  }

  private forgetTravel(): void {
    for (const t of Object.values(this.travel)) Object.assign(t, { all: null, keys: {}, curve: null });
    this.saveTravel();
  }

  /** Keys with a second action that was set outside of this app (old firmware cannot tell which mode). */
  private foreignKeys(profile: number): number[] {
    const known = this.travelOf(profile).keys, layers = this.current.layers;
    return this.keyNumbers.filter((i) => !(i in known) && [1, 2, 3].some((n) => !isZero(layers[profile + n]![i]!)));
  }

  /** The same settings for all keys. Returns the keys that were left untouched. */
  private async setCommonTravel(profile: number, spec: KeyTravel): Promise<number[]> {
    const t = this.travelOf(profile);
    if (spec.option !== "normal") throw new ValueError("Only the normal mode can be applied to all keys");
    const fire = Boolean(spec.fire), foreign = this.foreignKeys(profile), special: Record<string, KeyTravel> = {};
    for (const [k, v] of Object.entries(t.keys)) if (v.option !== "normal") special[k] = { ...v, fire };
    if (foreign.length) {
      // A write to all keys would silently cancel their Mod-Tap or DKS mode.
      for (const i of this.keyNumbers) {
        if (!foreign.includes(i) && !(i in special)) await this.keyboard.writeTravel(profile, i, spec);
      }
    } else {
      await this.keyboard.writeTravel(profile, null, spec);
    }
    for (const [k, v] of Object.entries(special)) {
      if (fire) Object.assign(v, { firePressTravel: spec.firePressTravel, fireLiftTravel: spec.fireLiftTravel });
      if (v.option !== "snap") await this.writeKeyTravel(profile, Number(k), v);
    }
    Object.assign(t, { all: { ...spec }, keys: special });
    this.saveTravel();
    return foreign;
  }

  /**
   * Settings for some keys. `actions`: key values for DKS (4), Mod-Tap (hold, tap) and Toggle (1). Action i lives in
   * layer profile + i at the same key index.
   */
  private async setKeyTravel(profile: number, spec: KeyTravel, indices: number[], actions: number[][] | null): Promise<number[]> {
    const t = this.travelOf(profile), slots = SLOTS[spec.option] ?? 0, numbers = this.keyNumbers;
    if (indices.some((i) => !numbers.includes(i))) throw new ValueError("Unknown key");
    if (actions && actions.length !== slots) throw new ValueError(`This mode needs ${slots} actions`);
    encodeTravel(profile, 0, spec); // check the values before the first write
    for (const i of indices) {
      for (let slot = 0; slot < LAYERS_PER_PROFILE; slot++) {
        if (slot < slots && actions) await this.setKeys(profile + slot, [[i, actions[slot]!]]);
        else if (slot >= Math.max(slots, 1)) await this.setKeys(profile + slot, [[i, [0, 0, 0, 0]]]);
      }
      await this.writeKeyTravel(profile, i, spec);
      t.keys[i] = { ...spec };
    }
    this.saveTravel();
    return [];
  }

  /** Return keys to the common settings. */
  private async resetTravel(profile: number, indices: number[]): Promise<void> {
    const t = this.travelOf(profile);
    await this.setKeyTravel(profile, t.all ?? DEFAULT_TRAVEL, indices, null);
    for (const i of indices) delete t.keys[i];
    this.saveTravel();
  }

  private async setCurve(profile: number, depth: number[], analog: number[]): Promise<void> {
    const curve: Curve = { option: "gamepadKey", depth, analog };
    await this.keyboard.writeTravel(profile, null, curve);
    this.travelOf(profile).curve = curve;
    this.saveTravel();
  }

  private async stream(on: boolean): Promise<void> {
    clearTimeout(this.streamTimer);
    await this.keyboard.streamTravel(on);
    this.streaming = Boolean(on);
    if (on) this.streamTimer = setTimeout(() => void this.enqueue(() => this.endStream()).catch(() => {}), STREAM_LIMIT * 1000);
    this.emit({ type: "stream", on: this.streaming });
  }

  private async calibrate(step: string): Promise<void> {
    if (step === "start") {
      await this.keyboard.calibrateZero();
      await this.keyboard.calibrateMax(true);
      this.calibrating = true;
    } else if (step === "finish") {
      await this.keyboard.calibrateMax(false);
      this.calibrating = false;
    } else {
      throw new ValueError("Unknown step");
    }
  }

  // ---- copies

  private async exportBackup(): Promise<Backup> {
    const s = this.current, kb = this.keyboard, profiles: Backup["profiles"] = {};
    await this.loadMacros(s);
    for (const p of kb.profiles) {
      const { raw: _, ...options } = await kb.getOptions(p);
      profiles[p] = { rate: (await kb.getRate(p)).code, options };
    }
    const packed = (layers: Layer[]) => layers.map((layer) => layer.map(toHex));
    return copy({
      format: "akkohe-backup", version: 1, device_id: kb.deviceId, created: now(), layers: packed(s.layers), fn: packed(s.fn),
      colors: s.colors, light: s.light, mode: s.mode, fast: s.fast, profile: s.profile, profiles,
      macros: Object.fromEntries(Object.entries(s.macros).map(([n, m]) => [n, { repeat: m.repeat, events: m.events }])),
      travel: this.travel,
    });
  }

  private async backupNow(tag: string): Promise<void> {
    this.saveBackup(tag, await this.exportBackup());
  }

  private saveBackup(tag: string, data: Backup): void {
    const name = `${data.device_id}-${data.created.replace(/[-:]/g, "").replace("T", "-")}-${tag}`, taken = this.listBackups();
    let file = `${name}.json`;
    for (let n = 2; taken.includes(file); n++) file = `${name}-${n}.json`;
    this.store.set("backups/" + file, data);
  }

  /** Keep one automatic copy for every distinct keyboard state seen at connection. */
  private autoBackup(data: Backup): void {
    if (this.demo) return;
    const mine = this.listBackups().filter((n) => n.startsWith(`${data.device_id}-`));
    const last = mine[0] ? this.store.get("backups/" + mine[0]) : null;
    if (isObject(last) && equal({ ...last, created: "" }, { ...data, created: "" })) return;
    try {
      this.saveBackup("auto", data);
    } catch (e) {
      // Without this copy the keyboard still works. A reset or a restore makes its own copy and stops if it cannot.
      if (!(e instanceof StorageError)) throw e;
      this.emit({ type: "notice", text: e.message });
      return;
    }
    const auto = this.listBackups().filter((n) => n.startsWith(`${data.device_id}-`) && /-auto(-\d+)?\.json$/.test(n));
    for (const old of auto.slice(AUTO_COPIES)) this.store.remove("backups/" + old);
  }

  /** Newest first */
  private listBackups(): string[] {
    return this.store.keys("backups/").map((k) => k.slice("backups/".length)).filter((n) => COPY_NAME.test(n)).sort().reverse();
  }

  private readBackup(name: string): unknown {
    if (!this.listBackups().includes(name)) throw new ValueError("No such backup");
    return this.store.get("backups/" + name) ?? {};
  }

  /** Write only what differs from the keyboard. */
  private async restore(input: unknown): Promise<{ skipped: number; rateFailed: boolean }> {
    const kb = this.keyboard;
    if (!isObject(input) || (input.device_id ?? kb.deviceId) !== kb.deviceId) {
      throw new ValueError("This backup is for another keyboard model");
    }
    const data = input as Partial<Backup>;
    const old = isObject(input.base) && isObject(input.fn); // the first backup script used objects instead of lists
    const layers = unpack(old ? Object.values(input.base as object) : data.layers, kb.layers);
    const fn = unpack(old ? Object.values(input.fn as object) : data.fn, FN_LAYERS);
    await this.backupNow("before-restore");
    for (const [n, m] of Object.entries(data.macros ?? {})) {
      const { repeat, events } = await kb.getMacro(Number(n));
      if (!equal([repeat, events], [m.repeat, m.events])) await this.setMacro(Number(n), m.repeat, m.events);
    }
    for (const [i, layer] of layers.entries()) await this.setKeys(i, [...layer.entries()]);
    for (const [i, layer] of fn.entries()) await this.setKeys(i, [...layer.entries()], true);
    if (data.colors && !equal(data.colors, this.current.colors)) await this.setColors(data.colors);
    if (data.fast && !equal(data.fast, this.current.fast)) await this.setFast(data.fast);
    const rateFailed = await this.restoreProfiles(data.profiles ?? {});
    const travel = Object.entries(data.travel ?? {});
    for (const [p, t] of travel) await this.restoreTravel(Number(p), t);
    this.saveTravel();
    if (data.mode?.mode) await this.setMode({ ...data.mode, mode: data.mode.mode });
    if (data.light && !equal(data.light, this.current.light)) await this.setLight(data.light);
    if (data.profile !== undefined && data.profile !== this.current.profile) await this.setProfile(data.profile);
    let skipped = 0;
    for (const [p, t] of travel) {
      const pairs = new Pairs();
      for (const [i, spec] of Object.entries(t.keys)) if (spec.option === "snap") pairs.add(Number(i), spec.bind);
      skipped += await this.writeSnaps(Number(p), pairs);
    }
    this.state = await this.load();
    return { skipped, rateFailed };
  }

  /** Returns true if the keyboard did not accept a polling rate. */
  private async restoreProfiles(profiles: Backup["profiles"]): Promise<boolean> {
    const kb = this.keyboard;
    let rateFailed = false;
    for (const [key, x] of Object.entries(profiles)) {
      const p = Number(key);
      if (x.rate !== (await kb.getRate(p)).code) {
        try {
          await kb.setRate(x.rate, p);
        } catch (e) {
          if (!(e instanceof ProtocolError)) throw e;
          rateFailed = true; // firmware 100 ignores the rate of an inactive profile
        }
      }
      const options = await kb.getOptions(p);
      for (const [name, on] of Object.entries(x.options) as [OptionName, boolean][]) {
        if (options[name] !== on) await kb.setOption(name, on, p);
      }
    }
    return rateFailed;
  }

  /** These settings cannot be compared with the keyboard, so they are always written. */
  private async restoreTravel(p: number, saved: ProfileTravel): Promise<void> {
    const t = this.travelOf(p), keys = Object.entries(saved.keys).filter(([, spec]) => spec.option !== "snap");
    t.keys = Object.fromEntries(keys);
    if (saved.all) {
      await this.setCommonTravel(p, saved.all);
      for (const [i, spec] of keys) if (spec.option === "normal") t.keys[i] = spec;
    }
    for (const [i, spec] of keys) {
      await this.writeKeyTravel(p, Number(i), spec);
      t.keys[i] = spec;
    }
    if (saved.curve) await this.setCurve(p, saved.curve.depth, saved.curve.analog);
  }

  /** Bind Snap pairs, which is only possible in the active profile. Returns how many could not be stored. */
  private async writeSnaps(profile: number, pairs: Pairs): Promise<number> {
    if (!this.keyboard.hasArrays || profile !== this.current.profile) return pairs.size;
    for (const [first, second] of pairs) await this.keyboard.setSnap(first, second);
    return 0;
  }

  // ---- configuration files of the official app

  private officialBase(layer: number, fn: boolean): Layer {
    const model = this.keyboard.model!;
    if (!this.current[fn ? "fn" : "layers"][layer]) throw new ValueError("Bad layer");
    if (fn) return model.fn;
    return layer % LAYERS_PER_PROFILE === 0 ? model.matrix : model.matrix.map((): KeyValue => [0, 0, 0, 0]);
  }

  private exportOfficial(layer: number, fn = false): OfficialFile {
    const matrix = this.matrix, s = this.current;
    const values = (n: number) => {
      const base = this.officialBase(n, fn);
      return toOfficial(matrix, s[fn ? "fn" : "layers"][n]!, s.macros, base);
    };
    const out: OfficialFile = { name: this.keyboard.model!.name, value: values(layer) };
    if (fn || layer % LAYERS_PER_PROFILE) return out;
    // The official app ignores this field; it keeps DKS and Mod-Tap actions together with the profile.
    out.subLayers = [1, 2, 3].map((n) => values(layer + n));
    const t = this.travelOf(layer), modes: OfficialMode[] = [];
    if (t.all) modes.push({ ...t.all, mode: "normal", all: true, original: 0 });
    for (const [i, spec] of Object.entries(t.keys)) {
      const [original, dup] = originalOf(matrix, Number(i));
      const item: OfficialMode = { ...spec, mode: "normal", original, ...(dup && { index: dup }) };
      if (spec.option === "snap") {
        delete item.bind;
        item.bindKeyOriginal = originalOf(matrix, spec.bind)[0];
      }
      modes.push(item);
    }
    if (t.curve) modes.push({ ...t.curve, mode: "normal" });
    out.magnetismModes = modes;
    return out;
  }

  /** Apply a configuration object of the official app. Keys it does not mention become default. */
  private async importOfficial(input: unknown, layer: number, fn = false): Promise<{ skipped: number }> {
    if (!isObject(input) || !Array.isArray(input.value)) throw new ValueError("This is not an Akko Cloud Driver configuration");
    const data = input as unknown as OfficialFile, matrix = this.matrix;
    const wholeProfile = !fn && layer % LAYERS_PER_PROFILE === 0;
    const lists = [data.value, ...(wholeProfile ? (data.subLayers ?? []).slice(0, 3) : [])];
    const parts = lists.map((items, n) => ({ n: layer + n, base: this.officialBase(layer + n, fn), ...fromOfficial(matrix, items) }));
    let skipped = parts.reduce((sum, p) => sum + p.skipped.length, 0);
    await this.backupNow("before-import");
    for (const { macros } of parts) for (const [n, m] of macros) await this.setMacro(n, m.repeat, m.events);
    for (const { n, base, keys } of parts) await this.setKeys(n, base.map((v, i) => [i, keys.get(i) ?? v]), fn);
    const modes = wholeProfile ? data.magnetismModes ?? [] : [], snaps = new Pairs();
    for (const m of [...modes.filter((x) => x.all), ...modes.filter((x) => !x.all)]) {
      const spec = Object.fromEntries(TRAVEL_FIELDS.filter((k) => m[k] != null).map((k) => [k, m[k]])) as unknown as KeyTravel;
      if (m.option === "gamepadKey") {
        await this.setCurve(layer, m.depth ?? [], m.analog ?? []);
        continue;
      }
      if (m.all) {
        await this.setCommonTravel(layer, { ...DEFAULT_TRAVEL, ...spec });
        continue;
      }
      const i = indexOf(matrix, m.original || 0, m.index);
      if (m.option === "snap" && i !== null) {
        const other = indexOf(matrix, m.bindKeyOriginal || 0);
        if (other !== null) {
          snaps.add(i, other);
          continue;
        }
      }
      if (i === null || m.option === "snap" || (m.mode ?? "normal") !== "normal") {
        skipped++;
        continue;
      }
      await this.writeKeyTravel(layer, i, spec);
      this.travelOf(layer).keys[i] = spec;
    }
    skipped += await this.writeSnaps(layer, snaps);
    await this.syncTravel(this.current.profile);
    this.saveTravel();
    return { skipped };
  }
}

/** Unordered pairs of keys without repetitions */
class Pairs {
  private readonly pairs = new Map<string, [number, number]>();

  add(a: number, b: number): void {
    const pair: [number, number] = a < b ? [a, b] : [b, a];
    this.pairs.set(pair.join(), pair);
  }

  get size(): number {
    return this.pairs.size;
  }

  [Symbol.iterator]() {
    return this.pairs.values();
  }
}
