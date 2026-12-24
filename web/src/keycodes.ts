/**
 * Key values: built-in functions, gamepad codes and the official app's JSON format. Port of akkohe/keycodes.py.
 *
 * A key value is 4 bytes, see docs/akko-3061s-he-protocol.md section 5.
 */
import { bytes, fromBigEndian, same, toBigEndian } from "./bytes";
import { ValueError } from "./errors";
import { LIGHT_OPTIONS, LIGHTS, MACRO_LIMIT, MACROS, RATES } from "./protocol";
import type { KeyValue, Layer, Macro, MacroEvent } from "./types";

/** name in the official app, bytes, group, English, Russian */
type Row = [name: string, value: KeyValue, group: string, en: string, ru: string];

const FUNCTIONS: Row[] = [
  ["播放/暂停", [3, 0, 205, 0], "media", "Play / pause", "Пуск / пауза"],
  ["上一曲", [3, 0, 182, 0], "media", "Previous track", "Предыдущий трек"],
  ["下一曲", [3, 0, 181, 0], "media", "Next track", "Следующий трек"],
  ["停止", [3, 0, 183, 0], "media", "Stop", "Стоп"],
  ["静音", [3, 0, 226, 0], "media", "Mute", "Без звука"],
  ["音量减", [3, 0, 234, 0], "media", "Volume down", "Тише"],
  ["音量加", [3, 0, 233, 0], "media", "Volume up", "Громче"],
  ["播放器", [3, 0, 131, 1], "media", "Media player", "Плеер"],
  ["亮度减", [3, 0, 112, 0], "system", "Screen brightness down", "Экран темнее"],
  ["亮度加", [3, 0, 111, 0], "system", "Screen brightness up", "Экран ярче"],
  ["计算器", [3, 0, 146, 1], "system", "Calculator", "Калькулятор"],
  ["邮件", [3, 0, 138, 1], "system", "Mail", "Почта"],
  ["我的电脑", [3, 0, 148, 1], "system", "My computer", "Мой компьютер"],
  ["搜索", [3, 0, 33, 2], "system", "Search", "Поиск"],
  ["主页", [3, 0, 35, 2], "system", "Browser home", "Домашняя страница"],
  ["返回", [3, 0, 36, 2], "system", "Browser back", "Назад"],
  ["刷新", [3, 0, 39, 2], "system", "Refresh", "Обновить"],
  ["锁屏", [0, 0, 227, 15], "system", "Lock screen (Win+L)", "Блокировка экрана (Win+L)"],
  ["win_E", [0, 0, 227, 8], "system", "Explorer (Win+E)", "Проводник (Win+E)"],
  ["win_tab", [0, 0, 227, 43], "system", "Task view (Win+Tab)", "Представление задач (Win+Tab)"],
  ["win_D", [0, 0, 227, 7], "system", "Desktop (Win+D)", "Рабочий стол (Win+D)"],
  ["切换输入法", [0, 224, 44, 0], "system", "Input method (Ctrl+Space)", "Метод ввода (Ctrl+Пробел)"],
  ["放大", [0, 0, 227, 46], "system", "Zoom in (Win+=)", "Увеличить (Win+=)"],
  ["缩小", [0, 0, 227, 45], "system", "Zoom out (Win+-)", "Уменьшить (Win+-)"],
  ["系统电源", [2, 129, 0, 0], "system", "Power", "Питание"],
  ["系统睡眠", [2, 130, 0, 0], "system", "Sleep", "Сон"],
  ["电脑唤醒", [2, 131, 0, 0], "system", "Wake", "Пробуждение"],
  ["fn", [10, 1, 0, 0], "layer", "Fn", "Fn"],
  ["r_FN", [10, 1, 1, 0], "layer", "Right Fn", "Правый Fn"],
  ["profile+", [8, 0, 1, 0], "layer", "Next profile", "Следующий профиль"],
  ["profile-", [8, 0, 2, 0], "layer", "Previous profile", "Предыдущий профиль"],
  ["profile_loop", [8, 0, 3, 0], "layer", "Cycle profiles", "Профили по кругу"],
  ["程序打开1", [6, 128, 0, 1], "launch", "Launch 1", "Запуск 1"],
  ["程序打开2", [6, 128, 0, 2], "launch", "Launch 2", "Запуск 2"],
  ["程序打开3", [6, 128, 0, 3], "launch", "Launch 3", "Запуск 3"],
];

const GAMEPAD: Row[] = [
  ["XLEFT", [21, 1, 1, 0], "axis", "X axis left", "Ось X влево"],
  ["XRIGHT", [21, 1, 0, 0], "axis", "X axis right", "Ось X вправо"],
  ["YUP", [21, 1, 2, 0], "axis", "Y axis up", "Ось Y вверх"],
  ["YDOWN", [21, 1, 3, 0], "axis", "Y axis down", "Ось Y вниз"],
  ["ZFORWARD", [21, 1, 4, 0], "axis", "Z axis forward", "Ось Z вперёд"],
  ["ZBACKWARD", [21, 1, 5, 0], "axis", "Z axis backward", "Ось Z назад"],
  ["XRP", [21, 1, 7, 0], "axis", "X rotation left", "Вращение X влево"],
  ["XRN", [21, 1, 6, 0], "axis", "X rotation right", "Вращение X вправо"],
  ["YRP", [21, 1, 8, 0], "axis", "Y rotation up", "Вращение Y вверх"],
  ["YRN", [21, 1, 9, 0], "axis", "Y rotation down", "Вращение Y вниз"],
  ["ZRP", [21, 1, 10, 0], "axis", "Z rotation forward", "Вращение Z вперёд"],
  ["ZRN", [21, 1, 11, 0], "axis", "Z rotation backward", "Вращение Z назад"],
  ["TH", [21, 2, 0, 0], "sim", "Throttle", "Газ (Throttle)"],
  ["Elevator", [21, 2, 1, 0], "sim", "Elevator", "Руль высоты"],
  ["Accelerator", [21, 2, 2, 0], "sim", "Accelerator", "Акселератор"],
  ["Rudder", [21, 2, 3, 0], "sim", "Rudder", "Руль направления"],
  ["Trigger", [21, 2, 4, 0], "sim", "Trigger", "Триггер"],
  ["UP", [21, 3, 0, 0], "dpad", "D-pad up", "D-pad вверх"],
  ["DOWN", [21, 3, 1, 0], "dpad", "D-pad down", "D-pad вниз"],
  ["LEFT", [21, 3, 2, 0], "dpad", "D-pad left", "D-pad влево"],
  ["RIGHT", [21, 3, 3, 0], "dpad", "D-pad right", "D-pad вправо"],
  ...Array.from({ length: 12 }, (_, i): Row => [`Dirbut${i + 1}`, [21, 0, i, 0], "button", `Button ${i + 1}`, `Кнопка ${i + 1}`]),
];

/** Mouse key number in the official app, bytes */
const MOUSE: [number, KeyValue][] = [
  [-1000, [1, 0, 240, 0]],
  [-999, [1, 0, 241, 0]],
  [-998, [1, 0, 242, 0]],
  [-997, [1, 0, 244, 0]],
  [-996, [1, 0, 243, 0]],
  [-988, [1, 0, 245, 1]],
  [-987, [1, 0, 245, 255]],
  [-986, [1, 0, 246, 251]],
  [-985, [1, 0, 246, 5]],
  [-984, [1, 0, 247, 251]],
  [-983, [1, 0, 247, 5]],
];
const MODIFIERS: Record<string, number> = { none: 0, alt: 226, ctrl: 224, shift: 225, win: 227 };
const MACRO_KINDS = ["repeat_times", "on_off", "touch_repeat"];

const row = ([id, v, group, en, ru]: Row) => ({ id, v, group, en, ru });

/** Constants for the page. */
export const tables = {
  functions: FUNCTIONS.map(row), gamepad: GAMEPAD.map(row),
  lights: LIGHTS, lightOptions: LIGHT_OPTIONS, rates: RATES, macros: MACROS, macroLimit: MACRO_LIMIT,
};

/** One entry of the `value` list in a file of the official app. */
export interface OfficialItem {
  original?: number;
  index?: number;
  type?: string;
  key?: number | string;
  key2?: number;
  skey?: string;
  macroType?: string;
  macroIndex?: number;
  macro?: MacroEvent[];
  repeatCount?: number;
  value?: number[];
}

const nameOf = (table: Row[], v: KeyValue) => table.find((f) => same(f[1], v))?.[0];
const valueOf = (table: Row[], name: unknown) => table.find((f) => f[0] === name)?.[1];
const mouseNumber = (v: KeyValue) => MOUSE.find((m) => same(m[1], v))?.[0];
const mouseValue = (n: number) => MOUSE.find((m) => m[0] === n)?.[1];

/** Our mouse button numbers are 0..4 (code - 0xF0), the official app uses its enum. */
export function macroEvents(events: MacroEvent[], toApp: boolean): MacroEvent[] {
  return events.map((e) => {
    if (e.type !== "mouse_button") return e;
    const value = toApp ? mouseNumber([1, 0, 0xf0 + e.value, 0]) : (mouseValue(e.value)?.[2] ?? 0xf0) - 0xf0;
    if (value === undefined) throw new ValueError(`Unknown mouse button ${e.value}`);
    return { ...e, value };
  });
}

/** (original, index) pair which the official app uses to name a physical key. */
export function originalOf(matrix: Layer, index: number): [original: number, dup: number] {
  const cell = matrix[index]!;
  const dup = matrix.slice(0, index).filter((c) => same(c, cell)).length;
  const plain = cell[0] === 0 && cell[1] === 0 && cell[3] === 0;
  return [plain ? cell[2] : fromBigEndian(cell), dup];
}

export function indexOf(matrix: Layer, original: number, dup?: number | null): number | null {
  const cell = original > 255 ? toBigEndian(original, 4) : [0, 0, original, 0];
  const hits = matrix.flatMap((c, i) => (same(c, cell) ? [i] : []));
  return hits[dup || 0] ?? null;
}

/** Key values of a layer -> the official app's `value` list (only keys that differ from `base`). */
export function toOfficial(matrix: Layer, layer: Layer, macros: Record<number, Macro> = {}, base = matrix): OfficialItem[] {
  const out: OfficialItem[] = [];
  layer.forEach((v, i) => {
    if (same(v, base[i]!)) return;
    const [original, dup] = originalOf(matrix, i);
    const item: OfficialItem = dup ? { original, index: dup } : { original };
    const modifier = Object.entries(MODIFIERS).find(([, code]) => code === v[1])?.[0];
    const fn = nameOf(FUNCTIONS, v), mouse = mouseNumber(v), gamepad = nameOf(GAMEPAD, v);
    if (same(v, [0, 0, 0, 0]) || same(v, [0, 0, 3, 0])) {
      item.type = "forbidden";
    } else if (fn !== undefined) {
      Object.assign(item, { type: "ConfigFunction", key: fn });
    } else if (v[0] === 0 && modifier !== undefined) {
      Object.assign(item, { type: "combo", key: v[2], key2: v[3], skey: modifier });
    } else if (mouse !== undefined) {
      Object.assign(item, { type: "ConfigMouse", key: mouse });
    } else if (gamepad !== undefined) {
      Object.assign(item, { type: "ConfigGamepad", key: gamepad });
    } else if (v[0] === 9 && v[1] < 3) {
      const macro = macros[v[2]] ?? { repeat: 1, events: [] };
      Object.assign(item, {
        type: "ConfigMacro", macroType: MACRO_KINDS[v[1]], macroIndex: v[2],
        macro: macroEvents(macro.events, true), repeatCount: macro.repeat,
      });
    } else {
      Object.assign(item, { type: "ConfigUnknown", value: [...v] });
    }
    out.push(item);
  });
  return out;
}

export interface OfficialLayer {
  keys: Map<number, KeyValue>;
  macros: Map<number, Macro>;
  skipped: OfficialItem[];
}

function comboValue(item: OfficialItem): KeyValue {
  const k = Number(item.key);
  if (!(k >= 0)) throw new ValueError("This is not an Akko Cloud Driver configuration");
  if (k >= 256) return Array.from(toBigEndian(k, 4)) as KeyValue;
  return Array.from(bytes(0, MODIFIERS[item.skey ?? "none"] ?? 0, k, item.key2 || 0)) as KeyValue;
}

/** Official `value` list -> key values by index, macros by number and the items that are not supported. */
export function fromOfficial(matrix: Layer, items: OfficialItem[]): OfficialLayer {
  const keys = new Map<number, KeyValue>(), macros = new Map<number, Macro>(), skipped: OfficialItem[] = [];
  for (const item of items) {
    const i = indexOf(matrix, item.original ?? 0, item.index);
    let v: KeyValue | undefined;
    if (item.type === "forbidden") {
      v = [0, 0, 0, 0];
    } else if (item.type === "combo") {
      v = comboValue(item);
    } else if (item.type === "ConfigFunction") {
      v = valueOf(FUNCTIONS, item.key);
    } else if (item.type === "ConfigMouse") {
      v = mouseValue(Number(item.key ?? 0));
    } else if (item.type === "ConfigGamepad") {
      v = valueOf(GAMEPAD, item.key);
    } else if (item.type === "ConfigUnknown") {
      if (item.value?.length !== 4) throw new ValueError("Bad key value");
      v = Array.from(bytes(...item.value)) as KeyValue;
    } else if (item.type === "ConfigMacro" && item.macroIndex != null) {
      const kind = MACRO_KINDS.indexOf(item.macroType ?? "repeat_times");
      if (kind < 0) throw new ValueError(`Unknown macro type: ${item.macroType}`);
      v = [9, kind, item.macroIndex, 0];
      macros.set(item.macroIndex, { repeat: item.repeatCount ?? 1, events: macroEvents(item.macro ?? [], false) });
    }
    if (i === null || v === undefined) skipped.push(item);
    else keys.set(i, [...v]);
  }
  return { keys, macros, skipped };
}
