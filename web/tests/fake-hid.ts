/** Stand-ins for the parts of the browser that reach the keyboard. */
import { expect } from "vitest";
import { SimulatedDevice } from "../src/simulator";
import type { HidAccess } from "../src/transport";
import type { Bytes } from "../src/types";

export const COMMANDS = { usagePage: 0xffff, usage: 2, inputReports: [], featureReports: [{ reportId: 0 }] };
// The other collections are those which the real keyboard showed in Chrome.
export const EVENTS = [
  { usagePage: 0x0c, usage: 1, inputReports: [{ reportId: 3 }], featureReports: [] },
  { usagePage: 0xffff, usage: 1, inputReports: [{ reportId: 5 }], featureReports: [] },
  { usagePage: 1, usage: 5, inputReports: [{ reportId: 7 }], featureReports: [] },
];

/** A HIDDevice in front of the simulated keyboard. */
export class FakeDevice extends EventTarget {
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

type FakeHid = HidAccess & EventTarget & { devices: FakeDevice[] };

/** navigator.hid with devices that the user has already allowed */
export function access(...devices: FakeDevice[]): FakeHid {
  const list = async function (this: FakeHid) { return this.devices as unknown as HIDDevice[]; };
  return Object.assign(new EventTarget(), { devices, getDevices: list, requestDevice: list }) as unknown as FakeHid;
}

export function unplug(hid: FakeHid, device: FakeDevice): void {
  device.gone = true;
  hid.devices = hid.devices.filter((d) => d !== device);
  hid.dispatchEvent(Object.assign(new Event("disconnect"), { device }));
}

/** navigator.locks for one lock */
export class FakeLocks {
  private held = false;
  request = (async (_name: string, _options: LockOptions, use: (lock: Lock | null) => Promise<void> | void) => {
    if (this.held) return use(null);
    this.held = true;
    try {
      await use({ name: _name, mode: "exclusive" });
    } finally {
      this.held = false;
    }
  }) as LockManager["request"];
}
