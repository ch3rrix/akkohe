import { describe, expect, test } from "vitest";
import { AccessError, HidError } from "../src/errors";
import { Keyboard } from "../src/protocol";
import { SimulatedDevice } from "../src/simulator";
import { askForKeyboard, openKeyboard, type HidAccess } from "../src/transport";
import type { Bytes } from "../src/types";

const COMMANDS = { usagePage: 0xffff, usage: 2, inputReports: [], featureReports: [{ reportId: 0 }] };
// The other collections are those which the real keyboard showed in Chrome.
const EVENTS = [
  { usagePage: 0x0c, usage: 1, inputReports: [{ reportId: 3 }], featureReports: [] },
  { usagePage: 0xffff, usage: 1, inputReports: [{ reportId: 5 }], featureReports: [] },
  { usagePage: 1, usage: 5, inputReports: [{ reportId: 7 }], featureReports: [] },
];

/** A HIDDevice in front of the simulated keyboard. */
class FakeDevice extends EventTarget {
  opened = false;
  refuse = false;
  gone = false;
  prefix = false;
  constructor(readonly collections: object[], readonly sim = new SimulatedDevice(), readonly productId = 0x4035, readonly vendorId = 0x3151) {
    super();
  }

  async open() {
    if (this.refuse) throw new DOMException("Failed to open the device.", "NotAllowedError");
    this.opened = true;
  }

  async close() { this.opened = false; }

  private check(id: number) {
    if (!this.opened || this.gone) throw new DOMException("The device must be opened first.", "InvalidStateError");
    expect(id).toBe(0);
  }

  async sendFeatureReport(id: number, data: Bytes) {
    this.check(id);
    await this.sim.setFeature(data);
  }

  async receiveFeatureReport(id: number) {
    this.check(id);
    // Not at the start of the buffer: byteOffset must be respected.
    const answer = await this.sim.getFeature(), skip = this.prefix ? 3 : 4;
    const buffer = new Uint8Array(4 + answer.length);
    buffer.set(answer, 4);
    return new DataView(buffer.buffer, skip);
  }

  report(reportId: number, ...data: number[]) {
    this.dispatchEvent(Object.assign(new Event("inputreport"), { reportId, data: new DataView(Uint8Array.from(data).buffer) }));
  }
}

const access = (...devices: FakeDevice[]): HidAccess => ({
  getDevices: async () => devices as unknown as HIDDevice[],
  requestDevice: async () => devices as unknown as HIDDevice[],
});
const ignore = () => {};

describe("finding the keyboard", () => {
  test("two devices, as on Linux", async () => {
    const events = new FakeDevice(EVENTS), commands = new FakeDevice([COMMANDS]);
    const device = (await openKeyboard(ignore, access(events, commands)))!;
    expect([device.hasEvents, events.opened, commands.opened]).toEqual([true, true, true]);
    expect((await Keyboard.open(device, { write: 0, read: 0 })).deviceId).toBe(1783);
    await device.close();
    expect([events.opened, commands.opened]).toEqual([false, false]);
  });

  test("one device with all collections", async () => {
    const all = new FakeDevice([...EVENTS, COMMANDS]);
    expect((await openKeyboard(ignore, access(all)))!.hasEvents).toBe(true);
  });

  test("no events", async () => {
    const other = new FakeDevice(EVENTS, undefined, 0x1111);
    expect((await openKeyboard(ignore, access(other, new FakeDevice([COMMANDS]))))!.hasEvents).toBe(false);
  });

  test("nothing suitable", async () => {
    const stranger = new FakeDevice([COMMANDS], undefined, 0x4035, 0x1234);
    expect(await openKeyboard(ignore, access())).toBeNull();
    expect(await openKeyboard(ignore, access(new FakeDevice(EVENTS), stranger))).toBeNull();
  });

  test("the dialog", async () => {
    expect(await askForKeyboard(access(new FakeDevice([COMMANDS])))).toBe(true);
    expect(await askForKeyboard(access())).toBe(false);
  });
});

test("events: only report 5 gets through, and only while open", async () => {
  const got: number[][] = [], device = new FakeDevice([...EVENTS, COMMANDS]);
  const keyboard = (await openKeyboard((r) => got.push([...r]), access(device)))!;
  device.report(5, 0x0f, 1, 0);
  device.report(3, 0xcd, 0);
  device.report(7, 1, 2, 3, 4);
  device.report(5, 0x0f, 0, 0);
  await keyboard.close();
  device.report(5, 0x0f, 1, 0);
  expect(got).toEqual([[0x0f, 1, 0], [0x0f, 0, 0]]);
});

test("a report ID in front of the answer is dropped", async () => {
  const device = new FakeDevice([COMMANDS]);
  device.prefix = true;
  const kb = await Keyboard.open((await openKeyboard(ignore, access(device)))!, { write: 0, read: 0 });
  expect(kb.deviceId).toBe(1783);
  // A layer may begin with a zero of its own, which must stay.
  expect(await kb.getLayer(0)).toEqual(kb.model!.matrix);
});

describe("errors", () => {
  test("opening is refused", async () => {
    const events = new FakeDevice(EVENTS), commands = new FakeDevice([COMMANDS]);
    events.refuse = true;
    await expect(openKeyboard(ignore, access(events, commands))).rejects.toThrow(AccessError);
    expect(commands.opened).toBe(false);
  });

  test("the cable is pulled out", async () => {
    const device = new FakeDevice([COMMANDS]);
    const kb = await Keyboard.open((await openKeyboard(ignore, access(device)))!, { write: 0, read: 0 });
    device.gone = true;
    const e = await kb.getProfile().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HidError);
    expect((e as Error).name).toBe("HidError"); // not a ProtocolError: the connection must be closed
  });
});
