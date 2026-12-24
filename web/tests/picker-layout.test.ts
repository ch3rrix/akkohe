import { expect, test } from "vitest";
import { OTHER_KEYS, PICKER_HEIGHT, PICKER_KEYS, PICKER_WIDTH } from "../src/picker-layout";

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test("every key that can be assigned is there exactly once", () => {
  const shown = [...PICKER_KEYS.map((k) => k.hid), ...OTHER_KEYS].sort((a, b) => a - b);
  // The same list as HID in app.js
  expect(shown).toEqual([...range(4, 101), ...range(103, 115), ...range(135, 139), 144, 145, ...range(224, 231)]);
});

test("the keys do not overlap", () => {
  for (const [n, a] of PICKER_KEYS.entries()) {
    for (const b of PICKER_KEYS.slice(n + 1)) {
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      expect(apart, `${a.hid} and ${b.hid}`).toBe(true);
    }
  }
});

test("the main block is 15 keys wide in every row, and the board is a full-size one", () => {
  for (const y of [2.25, 3.25, 4.25, 5.25, 6.25]) {
    expect(Math.max(...PICKER_KEYS.filter((k) => k.y === y && k.x < 15).map((k) => k.x + k.w)), `row ${y}`).toBe(15);
  }
  expect(Math.max(...PICKER_KEYS.filter((k) => k.y === 1 && k.x < 15).map((k) => k.x + k.w))).toBe(15);
  expect([PICKER_WIDTH, PICKER_HEIGHT]).toEqual([22.5, 7.25]);
});
