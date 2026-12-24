import { expect, test } from "vitest";
import { fromOfficial, indexOf, macroEvents, originalOf, tables, toOfficial, type OfficialItem } from "../src/keycodes";
import { KEYS, modelFor } from "../src/protocol";
import type { Layer, Macro, MacroEvent } from "../src/types";
import fixtures from "./fixtures/keycodes.json";
import { plain } from "./helpers";

const matrixOf = (device: number) => modelFor(device)!.matrix;
const blank: Layer = Array.from({ length: KEYS }, () => [0, 0, 0, 0]);

test("tables for the page", () => expect(plain(tables)).toEqual(fixtures.tables[0]));

test("names of physical keys, all models", () => {
  for (const { device, result } of fixtures.original) {
    expect(blank.map((_, i) => originalOf(matrixOf(device), i))).toEqual(result);
  }
  for (const c of fixtures.index) {
    const pairs = c.pairs ?? fixtures.original.find((o) => o.device === c.device)!.result;
    expect(pairs.map(([original, dup]) => indexOf(matrixOf(c.device), original!, dup))).toEqual(c.result);
  }
});

test("layer to the official format", () => {
  for (const c of fixtures.toOfficial) {
    const macros = c.macros as unknown as Record<number, Macro>;
    expect(plain(toOfficial(matrixOf(1783), c.layer as Layer, macros, c.blankBase ? blank : undefined))).toEqual(c.result);
  }
});

test("official format to a layer", () => {
  for (const c of fixtures.fromOfficial) {
    const got = fromOfficial(matrixOf(1783), c.items as OfficialItem[]);
    expect(plain(Object.fromEntries(got.keys))).toEqual(c.keys);
    expect(plain(Object.fromEntries(got.macros))).toEqual(c.macros);
    expect(got.skipped).toEqual(c.skipped);
  }
});

test("mouse buttons in macros", () => {
  const events: MacroEvent[] = [{ type: "mouse_button", action: "down", value: 1 }];
  const official = macroEvents(events, true);
  expect(official[0]).toMatchObject({ value: -999 });
  expect(macroEvents(official, false)).toEqual(events);
});
