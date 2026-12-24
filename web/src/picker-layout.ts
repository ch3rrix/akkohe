/** Where the keys are drawn on the "Key" tab: a full-size US keyboard, as in VIA and Vial. */

export interface PickerKey {
  /** HID usage code */
  hid: number;
  /** Position and size, in key widths */
  x: number;
  y: number;
  w: number;
  h: number;
  /** What is printed on the key. Without it the name of the key is shown. */
  text?: string;
  /** The upper character, typed with Shift */
  shift?: string;
  /** Not a character key: drawn in the second color */
  mod: boolean;
}

type Cell = number | { gap: number } | { hid: number; w?: number; h?: number; text?: string; shift?: string; mod?: boolean };

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const letters = (text: string): Cell[] => [...text].map((c) => ({ hid: 4 + LETTERS.indexOf(c), mod: false }));
const run = (first: number, count: number): Cell[] => Array.from({ length: count }, (_, i) => first + i);
/** Character keys: HID code, lower and upper character */
const chars = (...list: [number, string, string][]): Cell[] => list.map(([hid, text, shift]) => ({ hid, text, shift, mod: false }));
const pad = (hid: number, text: string, size = {}): Cell => ({ hid, text, mod: false, ...size });
const gap = (width: number): Cell => ({ gap: width });

const NAV = 15.25, NUMPAD = 18.5;
const F_ROW = (first: number): Cell[] => [gap(2), ...run(first, 4), gap(0.5), ...run(first + 4, 4), gap(0.5), ...run(first + 8, 4)];

const ROWS: { x: number; y: number; cells: Cell[] }[] = [
  { x: 0, y: 0, cells: F_ROW(104) },
  { x: 0, y: 1, cells: [41] },
  { x: 0, y: 1, cells: F_ROW(58) },
  { x: 0, y: 2.25, cells: [
    ...chars([53, "`", "~"], ...[..."1234567890"].map((c, i): [number, string, string] => [30 + i, c, "!@#$%^&*()"[i]!]), [45, "-", "_"], [46, "=", "+"]),
    { hid: 42, w: 2 }] },
  { x: 0, y: 3.25, cells: [{ hid: 43, w: 1.5 }, ...letters("QWERTYUIOP"), ...chars([47, "[", "{"], [48, "]", "}"]), { hid: 49, w: 1.5, text: "\\", shift: "|", mod: false }] },
  { x: 0, y: 4.25, cells: [{ hid: 57, w: 1.75 }, ...letters("ASDFGHJKL"), ...chars([51, ";", ":"], [52, "'", "\""]), { hid: 40, w: 2.25 }] },
  { x: 0, y: 5.25, cells: [{ hid: 225, w: 2.25 }, ...letters("ZXCVBNM"), ...chars([54, ",", "<"], [55, ".", ">"], [56, "/", "?"]), { hid: 229, w: 2.75 }] },
  { x: 0, y: 6.25, cells: [...[224, 227, 226].map((hid) => ({ hid, w: 1.25 })), { hid: 44, w: 6.25, mod: false },
    ...[230, 231, 101, 228].map((hid) => ({ hid, w: 1.25 }))] },

  { x: NAV, y: 1, cells: [70, { hid: 71, text: "ScrLk" }, 72] },
  { x: NAV, y: 2.25, cells: [{ hid: 73, text: "Ins" }, 74, 75] },
  { x: NAV, y: 3.25, cells: [{ hid: 76, text: "Del" }, 77, 78] },
  { x: NAV + 1, y: 5.25, cells: [82] },
  { x: NAV, y: 6.25, cells: [80, 81, 79] },

  { x: NUMPAD, y: 2.25, cells: [{ hid: 83, text: "Num" }, ...[[84, "/"], [85, "*"], [86, "−"]].map(([hid, text]): Cell => ({ hid: hid as number, text: text as string }))] },
  { x: NUMPAD, y: 3.25, cells: [pad(95, "7"), pad(96, "8"), pad(97, "9"), { hid: 87, h: 2, text: "+" }] },
  { x: NUMPAD, y: 4.25, cells: [pad(92, "4"), pad(93, "5"), pad(94, "6")] },
  { x: NUMPAD, y: 5.25, cells: [pad(89, "1"), pad(90, "2"), pad(91, "3"), { hid: 88, h: 2, text: "Enter" }] },
  { x: NUMPAD, y: 6.25, cells: [pad(98, "0", { w: 2 }), pad(99, ".")] },
];

export const PICKER_KEYS: PickerKey[] = ROWS.flatMap(({ x, y, cells }) => {
  const keys: PickerKey[] = [];
  for (const cell of cells) {
    if (typeof cell === "object" && "gap" in cell) {
      x += cell.gap;
      continue;
    }
    const key = { w: 1, h: 1, mod: true, ...(typeof cell === "number" ? { hid: cell } : cell), x, y };
    keys.push(key);
    x += key.w;
  }
  return keys;
});

export const PICKER_WIDTH = Math.max(...PICKER_KEYS.map((k) => k.x + k.w));
export const PICKER_HEIGHT = Math.max(...PICKER_KEYS.map((k) => k.y + k.h));

/** Keys that a US keyboard does not have: ISO, Japanese, Korean, and = on the number pad */
export const OTHER_KEYS = [50, 100, 135, 136, 137, 138, 139, 144, 145, 103];
