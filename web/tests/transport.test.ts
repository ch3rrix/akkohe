import { describe, expect, test } from "vitest";
import { AccessError, HidError, InUseError } from "../src/errors";
import { Keyboard } from "../src/protocol";
import { askForKeyboard, openKeyboard, type Callbacks } from "../src/transport";
import { access, COMMANDS, EVENTS, FakeDevice, FakeLocks, unplug } from "./fake-hid";

const open = (hid: ReturnType<typeof access>, callbacks = ignore, locks = new FakeLocks()) => openKeyboard(callbacks, hid, locks);

const ignore: Callbacks = { onEvent: () => {}, onLost: () => {} };

describe("finding the keyboard", () => {
  test("two devices, as on Linux", async () => {
    const events = new FakeDevice(EVENTS), commands = new FakeDevice([COMMANDS]);
    const device = (await open(access(events, commands)))!;
    expect([device.hasEvents, events.opened, commands.opened]).toEqual([true, true, true]);
    expect((await Keyboard.open(device, { write: 0, read: 0 })).deviceId).toBe(1783);
    await device.close();
    expect([events.opened, commands.opened]).toEqual([false, false]);
  });

  test("one device with all collections", async () => {
    const all = new FakeDevice([...EVENTS, COMMANDS]);
    expect((await open(access(all)))!.hasEvents).toBe(true);
  });

  test("no events", async () => {
    const other = new FakeDevice(EVENTS, undefined, 0x1111);
    expect((await open(access(other, new FakeDevice([COMMANDS]))))!.hasEvents).toBe(false);
  });

  test("nothing suitable", async () => {
    const stranger = new FakeDevice([COMMANDS], undefined, 0x4035, 0x1234);
    expect(await open(access())).toBeNull();
    expect(await open(access(new FakeDevice(EVENTS), stranger))).toBeNull();
  });

  test("the dialog", async () => {
    expect(await askForKeyboard(access(new FakeDevice([COMMANDS])))).toBe(true);
    expect(await askForKeyboard(access())).toBe(false);
  });
});

test("events: only report 5 gets through, and only while open", async () => {
  const got: number[][] = [], device = new FakeDevice([...EVENTS, COMMANDS]);
  const keyboard = (await open(access(device), { ...ignore, onEvent: (r) => got.push([...r]) }))!;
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
  const kb = await Keyboard.open((await open(access(device)))!, { write: 0, read: 0 });
  expect(kb.deviceId).toBe(1783);
  // A layer may begin with a zero of its own, which must stay.
  expect(await kb.getLayer(0)).toEqual(kb.model!.matrix);
});

test("only one tab at a time", async () => {
  const locks = new FakeLocks(), hid = access(new FakeDevice([COMMANDS]));
  const first = (await open(hid, ignore, locks))!;
  await expect(open(hid, ignore, locks)).rejects.toThrow(InUseError);
  await first.close();
  expect(await open(hid, ignore, locks)).not.toBeNull();
});

test("unplugging is reported once, and only for this keyboard", async () => {
  const device = new FakeDevice([...EVENTS, COMMANDS]), hid = access(device);
  let lost = 0;
  const keyboard = (await open(hid, { ...ignore, onLost: () => lost++ }))!;
  unplug(hid, new FakeDevice([]));
  expect(lost).toBe(0);
  unplug(hid, device);
  await keyboard.close();
  unplug(hid, device);
  expect(lost).toBe(1);
});

describe("errors", () => {
  test("opening is refused", async () => {
    const events = new FakeDevice(EVENTS), commands = new FakeDevice([COMMANDS]);
    events.refuse = true;
    const locks = new FakeLocks(), hid = access(events, commands);
    await expect(open(hid, ignore, locks)).rejects.toThrow(AccessError);
    expect(commands.opened).toBe(false);
    events.refuse = false; // the udev rule was installed: the lock must be free again
    expect(await open(hid, ignore, locks)).not.toBeNull();
  });

  test("the cable is pulled out", async () => {
    const device = new FakeDevice([COMMANDS]);
    const kb = await Keyboard.open((await open(access(device)))!, { write: 0, read: 0 });
    device.gone = true;
    const e = await kb.getProfile().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HidError);
    expect((e as Error).name).toBe("HidError"); // not a ProtocolError: the connection must be closed
  });
});
