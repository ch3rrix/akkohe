import { describe, expect, test } from "vitest";
import { ProtocolError, ValueError } from "../src/errors";
import { cells, Keyboard, KEYS, MODEL_IDS } from "../src/protocol";
import { SimulatedDevice } from "../src/simulator";
import type { Bytes } from "../src/types";

const fast = { write: 0, read: 0 };

async function make(version = 0x100, device = 1783) {
  const sim = new SimulatedDevice(device, version);
  return { sim, kb: await Keyboard.open(sim, fast) };
}

test("all models are recognized", async () => {
  expect(MODEL_IDS).toHaveLength(5);
  for (const id of MODEL_IDS) {
    const { kb } = await make(0x100, id);
    expect(kb).toMatchObject({ deviceId: id, version: 0x100, mledVersion: 0x100, hasArrays: false });
    expect(kb.model!.keys.length).toBeGreaterThan(60);
  }
});

test("every Fn key is writable", async () => {
  const { kb, sim } = await make();
  sim.log = [];
  for (const [i] of kb.model!.keys) await kb.setKey(0, i, [0, 0, 82, 0], true);
  for (const [i] of kb.model!.keys) expect(cells(sim.fn[0]!)[i]).toEqual([0, 0, 82, 0]);
  expect(sim.log.every((p) => p.startsWith("15"))).toBe(true);
  expect(await kb.getLayer(0, true)).toEqual(cells(sim.fn[0]!));
});

test("settings are read back as they were written", async () => {
  const { kb } = await make();
  const colors = Array.from({ length: KEYS }, (_, i) => i * 1000);
  await kb.setColors(colors);
  expect(await kb.getColors()).toEqual(colors);
  await kb.setProfile(4);
  expect(await kb.getProfile()).toBe(4);
  await kb.setRate(5);
  expect([await kb.getRate(), await kb.getRate(0)]).toEqual([{ code: 5, hz: 125 }, { code: 3, hz: 1000 }]);
  await kb.setOption("wasdSwap", true, 0);
  expect([(await kb.getOptions(0)).wasdSwap, (await kb.getOptions()).wasdSwap]).toEqual([true, false]);
  const events = [{ type: "keyboard" as const, action: "down" as const, value: 4 }, { type: "delay" as const, value: 300 }];
  await kb.setMacro(7, 2, events);
  expect(await kb.getMacro(7)).toEqual({ number: 7, repeat: 2, events });
});

test("firmware 100 cannot report travel or store Snap", async () => {
  const { kb } = await make();
  expect(await kb.readTravel()).toBeNull();
  await expect(kb.setSnap(9, 21)).rejects.toThrow(ProtocolError);
});

test("firmware 200 reports travel and stores Snap", async () => {
  const { kb } = await make(0x200);
  await kb.writeTravel(0, 14, { option: "dks", dynamicTravel: 7, triggerModes: [1, 2, 3, 4] });
  await kb.setSnap(9, 71);
  const got = (await kb.readTravel())!;
  expect(got[14]).toMatchObject({ option: "dks", dynamicTravel: 7, triggerModes: [1, 2, 3, 4] });
  expect([got[9], got[71]]).toMatchObject([{ option: "snap", bind: 71 }, { option: "snap", bind: 9 }]);
  expect(got[20]).toEqual({ option: "normal", fire: false, travel: 18, liftTravel: 18, firePressTravel: 2, fireLiftTravel: 2, deadZoneTravel: 3.7 });
  await kb.setSnap(9, 71, false);
  expect((await kb.readTravel())![9]!.option).toBe("normal");
});

test("wrong requests send nothing", async () => {
  const { kb, sim } = await make();
  sim.log = [];
  for (const bad of [kb.setProfile(3), kb.setKey(0, 128, [0, 0, 0, 0]), kb.setKey(0, 1, [0, 0, 256, 0]), kb.setKey(8, 1, [0, 0, 4, 0]),
    kb.setRate(9), kb.setMacro(50, 1, []), kb.writeTravel(1, 3, { option: "normal" })]) await expect(bad).rejects.toThrow(ValueError);
  expect(sim.log).toEqual([]);
});

describe("a keyboard that misbehaves", () => {
  test("a value that was not kept is reported", async () => {
    const { kb, sim } = await make();
    const send = sim.setFeature.bind(sim);
    sim.setFeature = async (p: Bytes) => (p[0] === 4 ? undefined : send(p));
    await expect(kb.setRate(4)).rejects.toThrow("did not keep the new value: polling rate");
  });

  test("changing answers are reported", async () => {
    const { kb, sim } = await make();
    let n = 0;
    const get = sim.getFeature.bind(sim);
    sim.getFeature = async () => { const r = await get(); r[5] = n++ % 251; return r; };
    await expect(kb.getColors()).rejects.toThrow("Unstable answers");
  });

  test("writes wait until the keyboard is free", async () => {
    const { kb, sim } = await make();
    kb.hasEvents = true;
    const send = sim.setFeature.bind(sim);
    let busy = false, writes = 0;
    sim.setFeature = async (p: Bytes) => {
      expect(busy).toBe(false);
      await send(p);
      if (p[0]! & 0x80) return;
      writes++;
      busy = true;
      kb.onBusy(true);
      setTimeout(() => { busy = false; kb.onBusy(false); }, 50);
    };
    for (const i of [7, 13, 19]) await kb.setKey(0, i, [0, 0, 4, 0]);
    expect([writes, kb.ready.isSet]).toEqual([3, true]);
  });
});
