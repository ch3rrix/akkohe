/** Ported from tests/test_akkohe.py, and what is new in the browser: connection, storage, tab. */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { StorageError } from "../src/errors";
import { keepData, watchPage } from "../src/lifecycle";
import { DEFAULT_TRAVEL, Service, type Backup, type ServiceEvent, type Snapshot } from "../src/service";
import { SimulatedDevice } from "../src/simulator";
import { BrowserStore, MemoryStore, type Store } from "../src/storage";
import { openKeyboard } from "../src/transport";
import type { Bytes } from "../src/types";
import { access, COMMANDS, EVENTS, FakeDevice, FakeLocks, unplug } from "./fake-hid";

const NO_DELAYS = { write: 0, read: 0 };
const MT = { option: "mt", fire: false, mt_time: 20 };
const CTRL = [0, 0, 224, 0], FN = [10, 1, 0, 0], ESC = [0, 0, 41, 0];
type Connected = Extract<Snapshot, { connected: true }>;

const open: Service[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.stop();
  vi.useRealTimers();
});

async function make({ version = 0x100, store = new MemoryStore() as Store, demo = false, sim = new SimulatedDevice(1783, version) } = {}) {
  const service = new Service(async () => ({ device: sim, hasEvents: false, delays: NO_DELAYS }), store, demo);
  open.push(service);
  const events: ServiceEvent[] = [];
  service.listen((e) => events.push(e));
  await service.connect();
  sim.log = [];
  const state = async () => (await service.snapshot()) as Connected;
  return { service, sim, store, events, state };
}

const copies = async (s: Service) => (await s.call("list_backups")) as string[];

describe("ported from Python", () => {
  test("Mod-Tap uses the sublayers, and a reset clears them", async () => {
    const { service, state } = await make();
    await service.call("set_travel", { profile: 4, indices: [3], spec: MT, actions: [CTRL, ESC] });
    expect((await state()).layers.slice(4).map((l) => l[3]![2])).toEqual([224, 41, 0, 0]);
    await service.call("reset_travel", { profile: 4, indices: [3] });
    expect((await state()).layers[5]![3]).toEqual([0, 0, 0, 0]);
    expect((await state()).travel[4]!.keys).toEqual({});
  });

  test("Mod-Tap with Fn gets shallow points", async () => {
    const { service, sim, state } = await make();
    const spec = { ...DEFAULT_TRAVEL, ...MT }, tap = [0, 0, 57, 0];
    const points = () => [sim.arrays[0]![3], sim.arrays[1]![3]];
    await service.call("set_travel", { profile: 0, indices: [3], spec, actions: [CTRL, tap] });
    expect(points()).toEqual([18, 18]);
    for (const value of [FN, [10, 1, 1, 0]]) {
      await service.call("set_travel", { profile: 0, indices: [3], spec, actions: [value, tap] });
      expect(points()).toEqual([0, 0]);
    }
    expect((await state()).travel[0]!.keys[3]!.liftTravel).toBe(18); // the user's value is kept
    await service.call("set_travel", { profile: 0, spec: DEFAULT_TRAVEL });
    expect([...points(), sim.arrays[1]![14]]).toEqual([0, 0, 18]);
    // The hold action can also be changed on the ordinary keymap page.
    await service.call("set_keys", { layer: 0, values: { 3: CTRL } });
    expect(points()).toEqual([18, 18]);
    await service.call("set_keys", { layer: 0, values: { 3: FN } });
    expect(points()).toEqual([0, 0]);
    const data = await service.call("export_backup");
    sim.arrays[0]![3] = sim.arrays[1]![3] = 18;
    await service.call("restore", { data });
    expect(points()).toEqual([0, 0]);
    await service.call("reset_travel", { profile: 0, indices: [3] });
    expect(points()).toEqual([18, 18]);
  });

  test("settings for all keys keep the Mod-Tap of another app", async () => {
    const sim = new SimulatedDevice();
    sim.poke("base", 1, 12, "00e32c00");
    sim.poke("arrays", 7, 3, "03");
    const { service } = await make({ sim });
    expect(await service.call("set_travel", { profile: 0, spec: { ...DEFAULT_TRAVEL, fire: true } })).toEqual([3]);
    expect([sim.arrays[7]![3], sim.arrays[7]![14]]).toEqual([3, 0x80]);
  });

  test("a wrong travel request writes nothing", async () => {
    const { service, sim } = await make();
    const zero = [0, 0, 0, 0];
    for (const [spec, actions] of [[{ ...MT, mt_time: 999 }, [zero, zero]], [MT, [zero, zero, zero]]]) {
      await expect(service.call("set_travel", { profile: 0, indices: [3], spec, actions })).rejects.toThrow();
    }
    expect(sim.log).toEqual([]);
  });

  test("copy, reset, restore", async () => {
    const { service, state } = await make();
    const colors = Array.from({ length: 128 }, (_, i) => i * 1000);
    await service.call("set_colors", { colors });
    await service.call("set_macro", { number: 2, repeat: 1, events: [{ type: "keyboard", action: "down", value: 4 }] });
    await service.call("set_keys", { layer: 0, values: { 14: [9, 0, 2, 0] } });
    await service.call("set_travel", { profile: 0, spec: DEFAULT_TRAVEL });
    await service.call("set_travel", { profile: 0, indices: [20], spec: { ...DEFAULT_TRAVEL, travel: 5 } });
    await service.call("set_travel", { profile: 0, indices: [3], spec: MT, actions: [CTRL, ESC] });
    const saved = (await service.call("export_backup")) as Backup;
    await service.call("factory_reset");
    expect((await state()).colors).not.toEqual(colors);
    expect((await state()).travel[0]!.all).toBeNull();
    await service.call("restore", { data: saved });
    expect({ ...((await service.call("export_backup")) as Backup), created: "" }).toEqual({ ...saved, created: "" });
    const before = await copies(service);
    for (const bad of [{ ...saved, device_id: 1 }, { ...saved, fn: saved.fn.slice(1) }, { ...saved, layers: undefined },
      { ...saved, fn: [saved.fn[0], saved.fn[1]!.with(5, "zz000000")] }]) {
      await expect(service.call("restore", { data: bad })).rejects.toThrow(/another keyboard model|damaged/);
    }
    expect(await copies(service)).toEqual(before);
    expect(before.map((n) => n.replace(/^1783-\d{8}-\d{6}-/, "")).sort()).toEqual(["auto.json", "before-reset.json", "before-restore.json"]);
  });

  test("restore goes on when the polling rate is ignored", async () => {
    const { service, sim, state } = await make();
    const data = (await service.call("export_backup")) as Backup;
    data.profiles[4]!.rate = 4;
    data.light.value = 1;
    const send = sim.setFeature.bind(sim);
    sim.setFeature = async (p: Bytes) => (p[0] === 4 ? undefined : send(p));
    expect(await service.call("restore", { data })).toEqual({ skipped: 0, rateFailed: true });
    expect((await state()).light.value).toBe(1);
  });

  test("Snap from firmware 200 is counted as skipped on firmware 100", async () => {
    const { service } = await make({ version: 0x200 });
    await service.call("set_snap", { profile: 0, first: 9, second: 71 });
    const data = await service.call("export_backup");
    expect(await (await make()).service.call("restore", { data })).toEqual({ skipped: 1, rateFailed: false });
  });

  test("unknown operations are refused", async () => {
    const { service } = await make();
    for (const name of ["stop", "constructor", "toString", "load"]) await expect(service.call(name)).rejects.toThrow("Unknown method");
  });
});

test("the page cannot change the data of the service by accident", async () => {
  const { service, state } = await make();
  const first = await state();
  first.layers[0]![14]![2] = 99;
  first.travel[0]!.keys[1] = { option: "normal" };
  const spec = { ...DEFAULT_TRAVEL };
  await service.call("set_travel", { profile: 0, spec });
  (spec as { travel: number }).travel = 1;
  const again = await state();
  expect([again.layers[0]![14]![2], again.travel[0]!.keys, again.travel[0]!.all!.travel]).toEqual([26, {}, 18]);
});

test("operations started together run one after another", async () => {
  const { service, sim, state } = await make();
  await Promise.all([14, 20, 26].map((i) => service.call("set_keys", { layer: 0, values: { [i]: [0, 0, i, 0] } })));
  expect(sim.log).toHaveLength(3);
  const { layers } = await state();
  expect([14, 20, 26].map((i) => layers[0]![i]![2])).toEqual([14, 20, 26]);
});

describe("copies", () => {
  const text = new Map<string, string>();
  let full = false;
  const storage = {
    get length() { return text.size; },
    key: (i: number) => [...text.keys()][i] ?? null,
    getItem: (k: string) => text.get(k) ?? null,
    removeItem: (k: string) => void text.delete(k),
    setItem: (k: string, v: string) => {
      if (full && k.includes("backups/")) throw new DOMException("exceeded the quota", "QuotaExceededError");
      text.set(k, v);
    },
  } as unknown as Storage;
  beforeEach(() => { text.clear(); full = false; });

  test("one automatic copy for every distinct state, in localStorage under a prefix", async () => {
    text.set("other-project", "x");
    text.set("akkohe:travel-1783", "{broken");
    const sim = new SimulatedDevice(), store = new BrowserStore(storage);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 0, 2, 3, 4, 5) }); // copies are named by the second
    const a = await make({ sim, store });
    vi.setSystemTime(new Date(2026, 0, 2, 3, 5));
    await a.service.call("set_travel", { profile: 0, indices: [20], spec: { ...DEFAULT_TRAVEL, travel: 5 } });
    await make({ sim, store });
    vi.setSystemTime(new Date(2026, 0, 2, 3, 6));
    const last = await make({ sim, store });
    expect(await copies(last.service)).toEqual(["1783-20260102-030500-auto.json", "1783-20260102-030405-auto.json"]); // before and after the change
    expect((await last.state()).travel[0]!.keys[20]!.travel).toBe(5);
    expect([...text.keys()].filter((k) => !k.startsWith("akkohe:"))).toEqual(["other-project"]);
    const [name] = await copies(last.service);
    expect(await last.service.call("read_backup", { name })).toMatchObject({ format: "akkohe-backup", device_id: 1783 });
    await expect(last.service.call("read_backup", { name: "../travel-1783" })).rejects.toThrow("No such backup");
  });

  test("the oldest automatic copies are removed, the others stay", async () => {
    const store = new MemoryStore(), day = (n: number) => `202601${String(n).padStart(2, "0")}`;
    for (let n = 1; n <= 31; n++) store.set(`backups/1783-${day(n)}-000000-auto.json`, {});
    store.set("backups/1783-20250101-000000-before-reset.json", {});
    store.set("backups/1791-20250101-000000-auto.json", {});
    const names = await copies((await make({ store })).service);
    expect(names.filter((n) => /^1783.*auto/.test(n))).toHaveLength(30);
    expect(names).toContain(`1783-${day(3)}-000000-auto.json`);
    expect(names).not.toContain(`1783-${day(2)}-000000-auto.json`);
    expect(names.slice(-2)).toEqual([`1783-${day(3)}-000000-auto.json`, "1783-20250101-000000-before-reset.json"]);
    expect(names).toContain("1791-20250101-000000-auto.json"); // another keyboard has its own 30
  });

  test("no reset, restore or import without a copy", async () => {
    const { service, sim } = await make({ store: new BrowserStore(storage) });
    const data = await service.call("export_backup"), official = await service.call("export_official", { layer: 0 });
    await service.call("set_keys", { layer: 0, values: { 14: CTRL } });
    sim.log = [];
    full = true;
    await expect(service.call("factory_reset")).rejects.toThrow(StorageError);
    await expect(service.call("restore", { data })).rejects.toThrow(StorageError);
    await expect(service.call("import_official", { data: official, layer: 0 })).rejects.toThrow(StorageError);
    expect(sim.log).toEqual([]);
    expect((await service.snapshot()).connected).toBe(true);
  });

  test("a failed automatic copy does not prevent the connection", async () => {
    full = true;
    const { events, state } = await make({ store: new BrowserStore(storage) });
    expect((await state()).connected).toBe(true);
    expect(events.map((e) => e.type)).toEqual(["connecting", "notice", "connected"]);
  });

  test("the demo makes no automatic copies", async () => expect(await copies((await make({ demo: true })).service)).toEqual([]));
});

describe("connection through WebHID", () => {
  function real(...devices: FakeDevice[]) {
    const hid = access(...devices), locks = new FakeLocks(), events: string[] = [];
    const service = new Service(async (callbacks) => {
      const device = await openKeyboard(callbacks, hid, locks);
      return device && { device, hasEvents: device.hasEvents, delays: NO_DELAYS };
    }, new MemoryStore());
    open.push(service);
    service.listen((e) => events.push(e.type));
    return { hid, locks, service, events };
  }
  const until = (service: Service, type: string) => new Promise<void>((done) => {
    const stop = service.listen((e) => { if (e.type === type) { stop(); done(); } });
  });

  test("no permission yet, then the user picks the keyboard", async () => {
    const { hid, service } = real();
    service.start();
    await new Promise((done) => setTimeout(done, 10));
    expect(await service.snapshot()).toMatchObject({ connected: false, connecting: false, problem: "missing" });
    await expect(service.call("refresh")).rejects.toThrow("Keyboard not found");
    hid.devices = [new FakeDevice([...EVENTS, COMMANDS])];
    const connected = until(service, "connected");
    service.retry(); // much sooner than the next regular attempt
    await connected;
    expect((await service.snapshot()).connected).toBe(true);
  });

  test("the reason for a failure is known", async () => {
    const refused = new FakeDevice([COMMANDS]);
    refused.refuse = true;
    const a = real(refused);
    await expect(a.service.connect()).rejects.toThrow();
    expect(await a.service.snapshot()).toMatchObject({ problem: "access" });
    const b = real(new FakeDevice([COMMANDS]));
    void b.locks.request("akkohe-keyboard", {}, () => new Promise(() => {}));
    await expect(b.service.connect()).rejects.toThrow();
    expect(await b.service.snapshot()).toMatchObject({ problem: "in-use" });
  });

  test("the page can show that the keyboard is being read", async () => {
    const { service } = real(new FakeDevice([COMMANDS]));
    const connecting = until(service, "connecting"), done = service.connect();
    await connecting;
    expect(await service.snapshot()).toMatchObject({ connected: false, connecting: true });
    await done;
  });

  test("unplugged, and back again", async () => {
    const device = new FakeDevice([...EVENTS, COMMANDS]), { hid, service, events } = real(device);
    await service.connect();
    const gone = until(service, "disconnected");
    unplug(hid, device);
    await gone;
    expect(await service.snapshot()).toMatchObject({ connected: false, problem: "missing" });
    hid.devices = [new FakeDevice([...EVENTS, COMMANDS])];
    await service.connect();
    expect(events).toEqual(["connecting", "connected", "disconnected", "connecting", "connected"]);
  });

  test("unplugged during an operation that waits for the keyboard", async () => {
    const device = new FakeDevice([...EVENTS, COMMANDS]), { hid, service } = real(device);
    await service.connect();
    const send = device.sendFeatureReport.bind(device);
    device.sendFeatureReport = async (id, data) => {
      await send(id, data);
      if (data[0] === 0x13) { device.report(5, 0x0f, 1, 0); setTimeout(() => unplug(hid, device), 5); }
    };
    const start = performance.now();
    await expect(service.call("set_keys", { layer: 0, values: { 14: CTRL, 20: CTRL } })).rejects.toThrow("failed");
    expect(performance.now() - start).toBeLessThan(1000); // not the 5 seconds of the lost "free" event
    expect((await service.snapshot()).connected).toBe(false);
  });

  test("a change on the keyboard itself is noticed", async () => {
    const device = new FakeDevice([...EVENTS, COMMANDS]), { service, events } = real(device);
    await service.connect();
    await service.call("set_travel", { profile: 0, spec: DEFAULT_TRAVEL });
    vi.useFakeTimers();
    device.sim.profile = 4;
    for (let n = 0; n < 5; n++) device.report(5, 0x01, 4, 0);
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    const s = (await service.snapshot()) as Connected;
    expect([s.profile, s.travel[0]!.all !== null, events.filter((e) => e === "changed").length]).toEqual([4, true, 1]);
    vi.useFakeTimers();
    device.report(5, 0x0d, 0, 0);
    device.report(5, 0x01, 0, 0);
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    expect(((await service.snapshot()) as Connected).travel[0]!.all).toBeNull(); // factory reset by a key combination
  });

  test("writes wait for the end of the busy state", async () => {
    const device = new FakeDevice([...EVENTS, COMMANDS]), { service } = real(device);
    await service.connect();
    const send = device.sendFeatureReport.bind(device);
    let busy = false, writes = 0;
    device.sendFeatureReport = async (id, data) => {
      expect(busy).toBe(false);
      await send(id, data);
      if (data[0]! & 0x80) return;
      writes++;
      busy = true;
      device.report(5, 0x0f, 1, 0);
      setTimeout(() => { busy = false; device.report(5, 0x0f, 0, 0); }, 30);
    };
    await service.call("set_keys", { layer: 0, values: { 7: CTRL, 13: CTRL, 19: CTRL } });
    expect(writes).toBe(3);
  });
});

describe("the travel test must not outlive the page", () => {
  const STOP = "1b00", STOP_CALIBRATION = "1e00";
  function page(service: Service) {
    const document = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState }), window = new EventTarget();
    watchPage(service, { document, window });
    return { document, window };
  }
  const heads = (sim: SimulatedDevice) => sim.log.map((p) => p.slice(0, 4));

  test("every connection ends it", async () => {
    const sim = new SimulatedDevice(), service = new Service(async () => ({ device: sim, hasEvents: false, delays: NO_DELAYS }), new MemoryStore());
    open.push(service);
    await service.connect();
    expect(heads(sim)).toEqual([STOP]);
  });

  test("hiding the tab ends it at once", async () => {
    const { service, sim, state } = await make(), { document } = page(service);
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sim.log).toEqual([]); // nothing to stop
    await service.call("stream", { on: true });
    sim.log = [];
    document.dispatchEvent(new Event("visibilitychange"));
    expect(heads(sim)).toEqual([STOP]); // already sent, without waiting for a timer
    expect((await state()).streaming).toBe(false);
  });

  test("closing the tab ends the travel test and the calibration", async () => {
    const { service, sim } = await make(), { window } = page(service);
    await service.call("calibrate", { step: "start" });
    await service.call("stream", { on: true });
    sim.log = [];
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(heads(sim)).toEqual([STOP, STOP_CALIBRATION]);
    await service.call("calibrate", { step: "finish" });
    const free = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(free);
    expect(free.defaultPrevented).toBe(false);
  });

  test("it ends by itself after 2 minutes", async () => {
    const { service, state, events } = await make();
    vi.useFakeTimers();
    await service.call("stream", { on: true });
    await vi.advanceTimersByTimeAsync(119_000);
    expect((await state()).streaming).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await state()).streaming).toBe(false);
    expect(events.at(-1)).toEqual({ type: "stream", on: false });
  });
});

test("the browser is asked once to keep the data", async () => {
  const sim = new SimulatedDevice(), service = new Service(async () => ({ device: sim, hasEvents: false, delays: NO_DELAYS }), new MemoryStore());
  let asked = 0;
  keepData(service, { persist: async () => { asked++; return true; } });
  expect(asked).toBe(0);
  await service.connect();
  await service.stop();
  expect(asked).toBe(1);
});
