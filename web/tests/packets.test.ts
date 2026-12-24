import { describe, expect, test } from "vitest";
import { bytes, fromBigEndian, fromHex, toBigEndian, toHex } from "../src/bytes";
import { ValueError } from "../src/errors";
import { addChecksum, decodeLight, decodeMacro, encodeLight, encodeMacro, encodeTravel } from "../src/protocol";
import type { LightInput, MacroEvent, TravelSpec } from "../src/types";
import fixtures from "./fixtures/packets.json";
import { expectSame, type Outcome } from "./helpers";

/** Every packet must be the same, byte for byte, as the one of the Python app. */
function compare<T>(cases: unknown[], run: (c: T) => unknown) {
  expect(cases.length).toBeGreaterThan(20);
  cases.forEach((c, n) => expectSame(() => run(c as T), c as Outcome, `case ${n}: ${JSON.stringify(c).slice(0, 200)}`));
}

describe("same results as in Python", () => {
  test("checksum", () => compare<{ packet: string; mode: number }>(fixtures.checksum, (c) => toHex(addChecksum(fromHex(c.packet), c.mode))));
  test("travel", () => compare<{ profile: number; index: number | null; spec: TravelSpec }>(
    fixtures.travel, (c) => toHex(encodeTravel(c.profile, c.index, c.spec))));
  test("light, written", () => compare<{ light: LightInput }>(fixtures.encodeLight, (c) => toHex(encodeLight(c.light))));
  test("light, read", () => compare<{ raw: string }>(fixtures.decodeLight, (c) => decodeLight(fromHex(c.raw))));
  test("macro, written", () => compare<{ repeat: number; events: MacroEvent[] }>(
    fixtures.encodeMacro, (c) => toHex(encodeMacro(c.repeat, c.events))));
  test("macro, read", () => compare<{ raw: string }>(fixtures.decodeMacro, (c) => decodeMacro(fromHex(c.raw))));
});

describe("answers of the real keyboard", () => {
  test("light", () => {
    expect(decodeLight(fromHex("870104020400ffff"))).toMatchObject({ type: "LightAlwaysOn", speed: 0, value: 2, rgb: 0x7700ff });
  });
  test("checksum of the identify command", () => expect(addChecksum(bytes(0x8f))[7]).toBe(0x70));
});

describe("values that do not fit are refused, not cut", () => {
  test("bytes", () => {
    for (const bad of [256, -1, 1.5, NaN, undefined as unknown as number]) expect(() => bytes(bad)).toThrow(ValueError);
    expect(() => toBigEndian(0x1000000, 3)).toThrow(ValueError);
    expect(toHex(toBigEndian(0xffeeddcc, 4))).toBe("ffeeddcc");
    expect(fromBigEndian([0xff, 0xee, 0xdd, 0xcc])).toBe(0xffeeddcc); // not negative
  });
  test("packets", () => {
    const points = { travel: 18, liftTravel: 18, firePressTravel: 2, fireLiftTravel: 2, deadZoneTravel: 3.7 };
    expect(() => encodeTravel(0, 1, { option: "normal", ...points, travel: NaN })).toThrow(ValueError);
    expect(() => encodeTravel(0, 300, { option: "normal", ...points })).toThrow(ValueError);
    expect(() => encodeTravel(0, 1, { option: "toString" as "normal" })).toThrow(ValueError);
    expect(() => encodeMacro(70000, [])).toThrow(ValueError);
    expect(() => encodeLight({ code: 1, rgb: 0x1000000 })).toThrow(ValueError);
    expect(() => encodeLight({ code: 1, speed: 1.5 })).toThrow(ValueError);
  });
});
