/** Access to the keyboard through WebHID. Replaces hid_linux.py and hid_windows.py. */
import { AccessError, HidError } from "./errors";
import { VENDOR_ID } from "./protocol";
import type { Bytes, FeatureDevice } from "./types";

const VENDOR_PAGE = 0xffff;
const COMMANDS = 2; // usage of the collection with the 64 byte feature report
const EVENTS = 1; // usage of the collection with the event report
const EVENT_REPORT = 5;

/** The part of navigator.hid that is used here, so that tests can replace it. */
export type HidAccess = Pick<HID, "getDevices" | "requestDevice">;

/** Only Chrome, Edge and similar browsers have WebHID, and only on https:// and localhost. */
export const isSupported = (): boolean => typeof navigator !== "undefined" && "hid" in navigator;

const has = (device: HIDDevice, usage: number, reports: (c: HIDCollectionInfo) => boolean): boolean =>
  device.vendorId === VENDOR_ID && device.collections.some((c) => c.usagePage === VENDOR_PAGE && c.usage === usage && reports(c));

const takesCommands = (d: HIDDevice) => has(d, COMMANDS, (c) => Boolean(c.featureReports?.length));
const sendsEvents = (d: HIDDevice) => has(d, EVENTS, (c) => Boolean(c.inputReports?.some((r) => r.reportId === EVENT_REPORT)));

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Let the user pick the keyboard. Must be called from a click. Returns false if the user closed the dialog.
 *
 * This keyboard has no serial number, so Chrome forgets the permission when it is unplugged, and sends no "connect"
 * event when it comes back. A reload of the page keeps the permission. Checked on 2026-12-24, Chrome 159, Linux.
 */
export async function askForKeyboard(hid: HidAccess = navigator.hid): Promise<boolean> {
  const devices = await hid.requestDevice({
    filters: [COMMANDS, EVENTS].map((usage) => ({ vendorId: VENDOR_ID, usagePage: VENDOR_PAGE, usage })),
  });
  return devices.length > 0;
}

/**
 * Open the keyboard, if the user has already picked it. Returns null if there is none.
 *
 * The two collections may belong to one HIDDevice or to two, depending on the system, so both are looked up among all
 * devices. `onEvent` gets the 3 bytes of an event report.
 */
export async function openKeyboard(onEvent: (report: Bytes) => void, hid: HidAccess = navigator.hid): Promise<WebHidKeyboard | null> {
  const devices = await hid.getDevices();
  const commands = devices.find(takesCommands);
  if (!commands) return null;
  const events = devices.find((d) => d.productId === commands.productId && sendsEvents(d)) ?? null;
  const keyboard = new WebHidKeyboard(commands, events, onEvent);
  await keyboard.open();
  return keyboard;
}

export class WebHidKeyboard implements FeatureDevice {
  constructor(
    private readonly commands: HIDDevice,
    private readonly events: HIDDevice | null,
    private readonly onEvent: (report: Bytes) => void,
  ) {}

  /** Without events the keyboard cannot say when it is busy, and fixed pauses are used instead. */
  get hasEvents(): boolean {
    return this.events !== null;
  }

  owns(device: HIDDevice): boolean {
    return device === this.commands || device === this.events;
  }

  async open(): Promise<void> {
    try {
      for (const d of this.devices()) if (!d.opened) await d.open();
    } catch (e) {
      await this.close();
      throw new AccessError("Cannot open the keyboard: " + reason(e));
    }
    this.events?.addEventListener("inputreport", this.listen);
  }

  async setFeature(payload: Bytes): Promise<void> {
    try {
      await this.commands.sendFeatureReport(0, payload);
    } catch (e) {
      throw new HidError("Write failed: " + reason(e));
    }
  }

  async getFeature(): Promise<Bytes> {
    let view: DataView;
    try {
      view = await this.commands.receiveFeatureReport(0);
    } catch (e) {
      throw new HidError("Read failed: " + reason(e));
    }
    const data = new Uint8Array(view.byteLength);
    data.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    // Some systems put the report ID, which is 0 here, in front of the 64 bytes.
    const payload = data.length === 65 && data[0] === 0 ? data.slice(1) : data;
    if (payload.length !== 64) throw new HidError(`Read failed: ${payload.length} bytes instead of 64`);
    return payload;
  }

  async close(): Promise<void> {
    this.events?.removeEventListener("inputreport", this.listen);
    for (const d of this.devices()) {
      try {
        await d.close();
      } catch {
        // already unplugged
      }
    }
  }

  private devices(): HIDDevice[] {
    return [...new Set([this.commands, this.events])].filter((d) => d !== null);
  }

  private readonly listen = (e: HIDInputReportEvent): void => {
    // The same interface also sends media keys and gamepad reports.
    if (e.reportId !== EVENT_REPORT || e.data.byteLength < 3) return;
    this.onEvent(Uint8Array.from([0, 1, 2], (i) => e.data.getUint8(i)));
  };
}
