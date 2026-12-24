import udevRule from "../../70-akkohe.rules?raw";
import { parseImport } from "./files";
import { tables } from "./keycodes"; // functions, gamepad codes, light effects
import { OTHER_KEYS, PICKER_HEIGHT, PICKER_KEYS, PICKER_WIDTH } from "./picker-layout";

// ------------------------------------------------------------------ basics

let lang = localStorage.getItem("akkohe:lang") || (navigator.language.startsWith("ru") ? "ru" : "en");
const T = (en, ru) => (lang === "ru" ? ru : en);
const $app = document.getElementById("app");

let service = null;    // null: this browser has no WebHID
let pickKeyboard = null; // opens the browser's device dialog; works only from a click
let S = null;          // keyboard state from the service
let page = localStorage.getItem("akkohe:page") || "keys";
let sel = new Set();   // selected key indices
let busy = false;
const ui = { fnLayer: 0, pick: "key", slot: 0, macro: 0 };

function h(tag, props, ...kids) {
  const el = tag === "svg" || h.svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
function svg(tag, props, ...kids) {
  h.svg = true;
  try { return h(tag, props, ...kids); } finally { h.svg = false; }
}

function toast(text, bad) {
  const el = h("div", { class: "toast" + (bad ? " bad" : "") }, text);
  document.getElementById("toasts").append(el);
  setTimeout(() => el.remove(), bad ? 9000 : 3000);
}

const rpc = (method, args) => service.call(method, args || {});

async function load() {
  S = service ? await service.snapshot() : { connected: false, problem: "unsupported" };
  if (S.connected) {
    const known = new Set(S.keys.map((k) => k[0]));
    sel = new Set([...sel].filter((i) => known.has(i)));
  }
}

/** Run a change on the keyboard, then show the fresh state. Returns undefined on failure. */
async function run(method, args, done) {
  if (busy) return undefined;
  busy = true;
  document.querySelector("main")?.classList.add("busy");
  let result;
  try {
    result = (await rpc(method, args)) ?? true;
    if (done) toast(done);
  } catch (e) {
    toast(e.message, true);
  }
  await load();
  busy = false;
  render();
  return result;
}

function confirmButton(text, action, cls) {
  let armed = 0;
  const b = h("button", { class: "danger " + (cls || ""), onclick: () => {
    if (armed) { clearTimeout(armed); armed = 0; action(); return; }
    b.textContent = T("Press again to confirm", "Нажмите ещё раз");
    b.classList.add("armed");
    armed = setTimeout(() => { armed = 0; b.textContent = text; b.classList.remove("armed"); }, 4000);
  } }, text);
  return b;
}

function slider(label, min, max, step, value, format, onchange) {
  const out = h("output", {}, format(value));
  const input = h("input", { type: "range", min, max, step, "aria-label": label,
    oninput: (e) => { out.textContent = format(+e.target.value); },
    onchange: (e) => onchange(+e.target.value) });
  input.value = value;
  return h("div", { class: "slider" }, h("span", {}, label), out, input);
}
const mm = (v) => (Math.round(v * 10) / 10).toFixed(1) + T(" mm", " мм");

function check(label, on, onchange, hint) {
  const input = h("input", { type: "checkbox", onchange: (e) => onchange(e.target.checked) });
  input.checked = on;
  return h("label", { class: "check" }, input, h("span", {}, label, hint && h("div", { class: "small soft" }, hint)));
}

function choice(options, value, onchange, label) {
  const el = h("select", { "aria-label": label, onchange: (e) => onchange(e.target.value) },
    options.map(([v, text]) => h("option", { value: v }, text)));
  el.value = String(value);
  return el;
}

const download = (name, data) => saveFile(name, JSON.stringify(data, null, 1), "application/json");

function saveFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function filePicker(text, action) {
  const input = h("input", { type: "file", style: "display:none", onchange: async () => {
    const f = input.files[0];
    if (!f) return;
    try { await action(await parseImport(await f.arrayBuffer())); } catch (e) { toast(e.message, true); }
    input.value = "";
  } });
  return h("span", {}, input, h("button", { onclick: () => input.click() }, text));
}

// ------------------------------------------------------------------ key names

const HID = [];
const add = (group, first, names) => names.forEach(([name, code], i) => HID.push({ hid: first + i, name, code, group }));
add("letters", 4, [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => [c, "Key" + c]));
add("digits", 30, [..."1234567890"].map((c) => [c, "Digit" + c]));
add("main", 40, [["Enter", "Enter"], ["Esc", "Escape"], ["Backspace", "Backspace"], ["Tab", "Tab"], ["Space", "Space"],
  ["-", "Minus"], ["=", "Equal"], ["[", "BracketLeft"], ["]", "BracketRight"], ["\\", "Backslash"], ["# ~", "IntlHash"],
  [";", "Semicolon"], ["'", "Quote"], ["`", "Backquote"], [",", "Comma"], [".", "Period"], ["/", "Slash"], ["Caps Lock", "CapsLock"]]);
add("fkeys", 58, [...Array(12)].map((_, i) => ["F" + (i + 1), "F" + (i + 1)]));
add("nav", 70, [["PrtSc", "PrintScreen"], ["Scroll Lock", "ScrollLock"], ["Pause", "Pause"], ["Insert", "Insert"], ["Home", "Home"],
  ["PgUp", "PageUp"], ["Delete", "Delete"], ["End", "End"], ["PgDn", "PageDown"], ["→", "ArrowRight"], ["←", "ArrowLeft"],
  ["↓", "ArrowDown"], ["↑", "ArrowUp"]]);
add("numpad", 83, [["Num Lock", "NumLock"], ["Num /", "NumpadDivide"], ["Num *", "NumpadMultiply"], ["Num -", "NumpadSubtract"],
  ["Num +", "NumpadAdd"], ["Num Enter", "NumpadEnter"], ...[..."1234567890"].map((c) => ["Num " + c, "Numpad" + c]), ["Num .", "NumpadDecimal"]]);
add("intl", 100, [["ISO \\", "IntlBackslash"]]);
add("nav", 101, [["Menu", "ContextMenu"]]);
add("numpad", 103, [["Num =", "NumpadEqual"]]);
add("fkeys", 104, [...Array(12)].map((_, i) => ["F" + (i + 13), "F" + (i + 13)]));
add("intl", 135, [["Ro", "IntlRo"], ["Kana", "KanaMode"], ["¥", "IntlYen"], ["Henkan", "Convert"], ["Muhenkan", "NonConvert"]]);
add("intl", 144, [["Lang 1", "Lang1"], ["Lang 2", "Lang2"]]);
add("mods", 224, [["Ctrl", "ControlLeft"], ["Shift", "ShiftLeft"], ["Alt", "AltLeft"], ["Win", "MetaLeft"], ["R Ctrl", "ControlRight"],
  ["R Shift", "ShiftRight"], ["R Alt", "AltRight"], ["R Win", "MetaRight"]]);
const byHid = Object.fromEntries(HID.map((k) => [k.hid, k]));
const byCode = Object.fromEntries(HID.map((k) => [k.code, k.hid]));
const hidName = (n) => byHid[n]?.name || "HID " + n;

const mouse = () => [
  [[1, 0, 240, 0], T("Left button", "Левая кнопка")], [[1, 0, 241, 0], T("Right button", "Правая кнопка")],
  [[1, 0, 242, 0], T("Middle button", "Средняя кнопка")], [[1, 0, 243, 0], T("Mouse back", "Мышь назад")],
  [[1, 0, 244, 0], T("Mouse forward", "Мышь вперёд")], [[1, 0, 245, 1], T("Wheel up", "Колесо вверх")],
  [[1, 0, 245, 255], T("Wheel down", "Колесо вниз")], [[1, 0, 246, 251], T("Pointer left", "Курсор влево")],
  [[1, 0, 246, 5], T("Pointer right", "Курсор вправо")], [[1, 0, 247, 251], T("Pointer up", "Курсор вверх")],
  [[1, 0, 247, 5], T("Pointer down", "Курсор вниз")]];

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const isZero = (v) => v.every((x) => x === 0);
const hex = (v) => v.map((x) => x.toString(16).padStart(2, "0")).join(" ").toUpperCase();

function valueName(v) {
  if (isZero(v)) return "—";
  const named = [...tables.functions, ...tables.gamepad].find((f) => same(f.v, v));
  if (named) return (v[0] === 21 ? "🎮 " : "") + named[lang];
  const m = mouse().find((x) => same(x[0], v));
  if (m) return m[1];
  if (v[0] === 9) return T("Macro ", "Макрос ") + (v[2] + 1);
  if (v[0] === 10 && v[1] === 24 && v[2] < 4 && !v[3]) return T("Preset ", "Пресет ") + Object.values(presetNames())[v[2]];
  if (v[0] === 0) return v.slice(1).filter(Boolean).map(hidName).join(" + ");
  return hex(v);
}
const keyLabel = (i) => (isZero(S.matrix[i]) ? S.keys.find((k) => k[0] === i)[1] : valueName(S.matrix[i]));

// ------------------------------------------------------------------ keyboard picture

/** opts: caption(index), changed(index), mark(index), color(index), single, onselect */
function board(opts) {
  const pad = 4, x0 = Math.min(...S.keys.map((k) => k[2])), y0 = Math.min(...S.keys.map((k) => k[3]));
  const u = 1.3, w = Math.max(...S.keys.map((k) => k[2] + k[4])) - x0 + 2 * pad, ht = Math.max(...S.keys.map((k) => k[3] + k[5])) - y0 + 2 * pad;
  const pick = (i, e) => {
    if (opts.single) sel = new Set([i]);
    else if (e.ctrlKey || e.metaKey || e.shiftKey || ui.multi) sel.has(i) ? sel.delete(i) : sel.add(i);
    else sel = new Set([i]);
    opts.onselect?.();
    render();
    document.querySelector(`[data-key="${i}"]`)?.focus();
  };
  const caps = S.keys.map(([i, , x, y, kw, kh]) => {
    const color = opts.color?.(i);
    return h("button", {
      class: "cap" + (sel.has(i) ? " sel" : "") + (opts.changed?.(i) ? " changed" : "") + (opts.mark?.(i) ? " mark" : ""),
      "data-key": i, "aria-pressed": String(sel.has(i)), title: opts.title?.(i),
      style: `left:${(x - x0) * u}px;top:${(y - y0) * u}px;width:${(kw + 2 * pad + 4) * u}px;height:${(kh + 2 * pad) * u}px` +
        (color === undefined ? "" : `;border-bottom:8px solid #${color.toString(16).padStart(6, "0")}`),
      onclick: (e) => pick(i, e),
    }, h("b", {}, keyLabel(i)), h("span", {}, opts.caption(i)));
  });
  return h("div", { class: "panel" },
    h("div", { class: "board-wrap" }, h("div", { class: "board", style: `width:${(w + 4) * u}px;height:${ht * u}px` }, caps)),
    !opts.single && h("div", { class: "row", style: "margin-top:12px" },
      check(T("Select several", "Выбирать несколько"), !!ui.multi, (on) => { ui.multi = on; }),
      h("button", { onclick: () => { sel = new Set(S.keys.map((k) => k[0])); render(); } }, T("All keys", "Все клавиши")),
      h("button", { onclick: () => { sel = new Set(); render(); } }, T("Clear", "Снять выбор")),
      h("span", { class: "soft small" }, T("Selected: ", "Выбрано: ") + sel.size)));
}

const chosen = () => [...sel];
const hint = (text) => h("div", { class: "panel soft" }, text);

// ------------------------------------------------------------------ choosing an action

function picker(current, onpick) {
  const chip = (v, name) => h("button", { class: current && same(current, v) ? "on" : "", onclick: () => onpick(v) }, name);
  const group = (title, chips) => h("div", { class: "group" }, title && h("div", { class: "small soft" }, title), h("div", { class: "chips" }, chips));
  const tabs = [["key", T("Key", "Клавиша")], ["combo", T("Combination", "Сочетание")], ["fn", T("Function", "Функция")],
    ["mouse", T("Mouse", "Мышь")], ["pad", T("Gamepad", "Геймпад")], ["macro", T("Macro", "Макрос")], ["raw", T("Code", "Код")]];
  let body;
  if (ui.pick === "key") {
    body = [h("div", { class: "row group" },
      chip([0, 0, 0, 0], T("Disable the key", "Отключить клавишу")), captureButton((hid) => onpick([0, 0, hid, 0]))),
    keyboardPicker(current && current[0] === 0 && !current[1] && !current[3] ? current[2] : 0, (hid) => onpick([0, 0, hid, 0]))];
  } else if (ui.pick === "combo") {
    const start = current && current[0] === 0 ? current.slice(1).filter(Boolean) : [224];
    const parts = [start[0] || 224, start[1] || 0, start[2] || 0];
    const all = HID.map((k) => [k.hid, k.name]);
    const mods = all.filter(([n]) => n >= 224);
    const selects = [choice(mods.concat(all.filter(([n]) => n < 224)), parts[0], (v) => { parts[0] = +v; }, "1"),
      choice([[0, "—"], ...all], parts[1], (v) => { parts[1] = +v; }, "2"), choice([[0, "—"], ...all], parts[2], (v) => { parts[2] = +v; }, "3")];
    body = h("div", { class: "row" }, selects[0], "+", selects[1], "+", selects[2],
      h("button", { class: "main", onclick: () => {
        const used = parts.filter(Boolean);
        onpick(used.length === 1 ? [0, 0, used[0], 0] : [0, used[0], used[1], used[2] || 0]);
      } }, T("Assign", "Назначить")));
  } else if (ui.pick === "fn") {
    // No "launch" group: a web page cannot start programs. Keys that already have it keep it.
    const names = { media: T("Media", "Медиа"), system: T("System", "Система"), layer: T("Layers and profiles", "Слои и профили") };
    body = Object.entries(names).map(([g, title]) => group(title, tables.functions.filter((f) => f.group === g).map((f) => chip(f.v, f[lang]))));
  } else if (ui.pick === "mouse") {
    body = group(null, mouse().map(([v, name]) => chip(v, name)));
  } else if (ui.pick === "pad") {
    body = padGroups(chip, group);
  } else if (ui.pick === "macro") {
    const kinds = [[0, T("Repeat a set number of times", "Повторить заданное число раз")], [1, T("Press to start, press to stop", "Нажать для старта, нажать для остановки")],
      [2, T("Repeat while held", "Повторять, пока зажата")]];
    const st = current && current[0] === 9 ? [current[1], current[2]] : [0, ui.macro];
    body = h("div", { class: "row" },
      choice([...Array(tables.macros)].map((_, n) => [n, T("Macro ", "Макрос ") + (n + 1)]), st[1], (v) => { st[1] = +v; }, T("Macro", "Макрос")),
      choice(kinds, st[0], (v) => { st[0] = +v; }, T("Mode", "Режим")),
      h("button", { class: "main", onclick: () => onpick([9, st[0], st[1], 0]) }, T("Assign", "Назначить")));
  } else {
    const input = h("input", { type: "text", value: current ? hex(current) : "", size: 12, "aria-label": T("4 bytes in hex", "4 байта в hex") });
    body = h("div", { class: "row" }, h("span", {}, T("4 bytes in hex", "4 байта в hex")), input, h("button", { class: "main", onclick: () => {
      const v = input.value.trim().split(/[\s,]+/).map((x) => parseInt(x, 16));
      if (v.length !== 4 || v.some((x) => !(x >= 0 && x <= 255))) toast(T("Enter 4 bytes, for example 00 00 52 00", "Введите 4 байта, например 00 00 52 00"), true);
      else onpick(v);
    } }, T("Assign", "Назначить")));
  }
  return h("div", {}, h("div", { class: "tabs" }, tabs.map(([id, name]) =>
    h("button", { class: ui.pick === id ? "on" : "", onclick: () => { ui.pick = id; render(); } }, name))), body);
}

/** A full-size keyboard: press a key on it to assign that key. */
function keyboardPicker(current, onpick) {
  const u = (n) => `calc(var(--u) * ${n})`;
  const key = (hid, { text = hidName(hid), shift, mod = true } = {}, style) => h("button", {
    class: "kc" + (mod ? " mod" : "") + (text.length === 1 ? " sign" : "") + (hid === current ? " on" : ""), style,
    title: hidName(hid), "aria-label": hidName(hid), "aria-pressed": String(hid === current), onclick: () => onpick(hid),
  }, shift && h("span", {}, shift), h("span", {}, text));
  return [
    h("div", { class: "board-wrap kb-wrap" }, h("div", { class: "kb", style: `width:${u(PICKER_WIDTH)};height:${u(PICKER_HEIGHT)}` },
      PICKER_KEYS.map((k) => key(k.hid, k, `left:${u(k.x)};top:${u(k.y)};width:${u(k.w)};height:${u(k.h)}`)))),
    h("div", { class: "row kb-other" }, h("span", { class: "small soft" }, T("Keys of other layouts", "Клавиши других раскладок")), OTHER_KEYS.map((hid) => key(hid))),
  ];
}

function padGroups(chip, group) {
  const names = { axis: T("Axes (sticks)", "Оси (стики)"), dpad: "D-pad", button: T("Buttons", "Кнопки"), sim: T("Simulator axes", "Оси симуляторов") };
  return Object.entries(names).map(([g, title]) => group(title, tables.gamepad.filter((f) => f.group === g).map((f) => chip(f.v, f[lang]))));
}

function captureButton(onkey) {
  const b = h("button", { onclick: () => {
    b.textContent = T("Press a key…", "Нажмите клавишу…");
    const stop = () => { window.removeEventListener("keydown", listen, true); b.textContent = label; };
    const listen = (e) => {
      e.preventDefault(); e.stopPropagation();
      stop();
      byCode[e.code] ? onkey(byCode[e.code]) : toast(T("The browser does not know this key", "Браузер не знает эту клавишу"), true);
    };
    window.addEventListener("keydown", listen, true);
    b.addEventListener("blur", stop, { once: true });
  } });
  const label = T("Press on the keyboard", "Нажать на клавиатуре");
  b.textContent = label;
  return b;
}

// ------------------------------------------------------------------ pages: keys and Fn

function keysPage() {
  const layer = S.layers[S.profile];
  const foreign = S.foreign[S.profile];
  const special = (i) => foreign.includes(i) || (S.travel[S.profile].keys[i]?.option ?? "normal") !== "normal";
  const first = chosen()[0];
  const set = (values, done) => run("set_keys", { layer: S.profile, values }, done);
  return [
    title(T("Keys", "Клавиши"), T("What each key does in the current profile.", "Что делает каждая клавиша в текущем профиле.")),
    board({ caption: (i) => valueName(layer[i]), changed: (i) => !same(layer[i], S.matrix[i]), mark: special, title: (i) => hex(layer[i]) }),
    first === undefined ? hint(T("Select a key.", "Выберите клавишу.")) : h("div", { class: "panel" },
      h("div", { class: "row", style: "margin-bottom:12px" },
        h("b", {}, chosen().map(keyLabel).slice(0, 6).join(", ") + (sel.size > 6 ? "…" : "")),
        h("span", {}, "→ " + valueName(layer[first])),
        h("button", { onclick: () => set(Object.fromEntries(chosen().map((i) => [i, S.matrix[i]]))) }, T("Return factory action", "Вернуть заводское"))),
      chosen().some(special) && h("p", { class: "note" }, T("This key has a second action. Here you change only the first one, the rest is on the page “Two actions and more”.",
        "У этой клавиши есть второе действие. Здесь меняется только первое, остальное на странице «Несколько действий».")),
      picker(layer[first], (v) => set(Object.fromEntries(chosen().map((i) => [i, v]))))),
    confirmRow(confirmButton(T("Return all keys to factory actions", "Вернуть заводские действия всем клавишам"),
      () => set(Object.fromEntries(S.keys.map((k) => [k[0], S.matrix[k[0]]])), T("Done", "Готово")))),
  ];
}
const confirmRow = (...b) => h("div", { class: "row" }, b);
const title = (name, text, ...more) => h("div", {}, h("h2", {}, name), text && h("p", { class: "soft" }, text), ...more);

function fnPage() {
  const n = ui.fnLayer, layer = S.fn[n];
  const first = chosen()[0];
  const builtin = (i) => !isZero(S.fnDefault[i]);
  const isFactory = (i) => same(layer[i], S.fnDefault[i]);
  const set = (values, done) => run("set_keys", { layer: n, values, fn: true }, done);
  const caption = (i) => (isZero(layer[i]) ? "" : isFactory(i) && /^[0-9A-F ]+$/.test(valueName(layer[i])) ? T("built-in", "завод.") : valueName(layer[i]));
  const factoryValues = (list) => Object.fromEntries(list.map((i) => [i, S.fnDefault[i]]));
  return [
    title(T("Fn layer", "Слой Fn"), T("What each key does while Fn is held. Any key can be changed, including the ones the official app calls system keys.",
      "Что делает клавиша, пока зажата Fn. Менять можно любую клавишу, включая те, что официальное приложение считает системными.")),
    h("div", { class: "row" }, ["Fn", T("Right Fn", "Правый Fn")].map((name, i) =>
      h("button", { class: n === i ? "on" : "", onclick: () => { ui.fnLayer = i; render(); } }, name))),
    board({ caption, changed: (i) => !isFactory(i), title: (i) => hex(layer[i]) }),
    first === undefined ? hint(T("Select a key.", "Выберите клавишу.")) : h("div", { class: "panel" },
      h("div", { class: "row", style: "margin-bottom:12px" }, h("b", {}, "Fn + " + chosen().map(keyLabel).slice(0, 6).join(", ") + (sel.size > 6 ? "…" : "")),
        h("span", {}, "→ " + valueName(layer[first])),
        h("button", { disabled: chosen().every(isFactory), onclick: () => set(factoryValues(chosen())) }, T("Return factory action", "Вернуть заводское"))),
      chosen().some((i) => builtin(i) && isFactory(i)) && h("p", { class: "note" }, T("This combination has a built-in keyboard function. A new action replaces it. You can return it with the button above.",
        "У этого сочетания есть встроенная функция клавиатуры. Новое действие её заменит. Вернуть можно кнопкой выше.")),
      picker(layer[first], (v) => set(Object.fromEntries(chosen().map((i) => [i, v]))))),
    confirmRow(confirmButton(T("Return the whole Fn layer to factory state", "Вернуть весь слой Fn к заводскому"), () => set(factoryValues(S.keys.map((k) => k[0])), T("Done", "Готово")))),
  ];
}

// ------------------------------------------------------------------ page: travel

const COMMON = { option: "normal", fire: false, travel: 18, liftTravel: 18, firePressTravel: 2, fireLiftTravel: 2, deadZoneTravel: 3.7 };
const profileTravel = () => S.travel[S.profile];
const specOf = (i) => profileTravel().keys[i] || (S.foreign[S.profile].includes(i) ? null : profileTravel().all);
const travelMm = (v) => (v + 1) / 10;

// In the order of the preset numbers in the keyboard.
const presetNames = () => ({ comfort: T("Comfort", "Комфорт"), sensitive: T("Sensitive", "Чувствительный"), gaming: T("Gaming", "Игровой"), custom: T("Custom", "Свой") });

/** The firmware runs Mod-Tap only in the Custom preset, and Fn+E/R/T/Y change the preset by accident. */
function presetWarning() {
  const keys = S.keys.map((k) => k[0]).filter((i) => S.foreign[S.profile].includes(i) || (profileTravel().keys[i]?.option ?? "normal") !== "normal");
  if (S.mode.mode === "custom" || !keys.length) return null;
  const name = presetNames()[S.mode.mode] || S.mode.mode;
  return h("div", { class: "note row" }, h("span", {}, T(`The “${name}” preset is on. Mod-Tap and other double actions may not work in it: `, `Включён пресет «${name}». Mod-Tap и другие двойные действия в нём могут не работать: `)
    + keys.map(keyLabel).join(", ") + "."),
  h("button", { onclick: () => run("set_mode", { ...S.mode, mode: "custom" }) }, T("Switch to Custom", "Включить «Свой»")));
}

function presetPanel() {
  const names = presetNames();
  return h("div", { class: "panel stack" }, h("h3", {}, T("Travel preset", "Пресет хода")),
    h("div", { class: "row" }, Object.entries(names).map(([id, name]) =>
      h("button", { class: S.mode.mode === id ? "on" : "", onclick: () => run("set_mode", { ...S.mode, mode: id }) }, name))),
    S.mode.mode !== "custom" && h("p", { class: "note" }, T("The official app allows per-key travel only in the Custom preset. Switch to it before you change the values below.",
      "Официальное приложение разрешает настраивать ход по клавишам только в пресете «Свой». Включите его, прежде чем менять значения ниже.")));
}

function travelPage() {
  const list = chosen();
  if (!ui.travel) ui.travel = { ...COMMON, ...profileTravel().all };
  const d = ui.travel;
  const caption = (i) => {
    const s = specOf(i);
    if (!s) return "?";
    if (s.option !== "normal") return { dks: "DKS", mt: "Mod-Tap", tgl_hold: "Toggle", tgl_dots: "Toggle", snap: "Snap" }[s.option] + (s.fire ? " · RT" : "");
    return travelMm(s.travel).toFixed(1) + (s.fire ? " · RT" : "");
  };
  const onselect = () => { const s = sel.size && specOf(chosen()[0]); if (s && s.option === "normal") ui.travel = { ...COMMON, ...s }; };
  const apply = async (indices) => {
    const left = await run("set_travel", { profile: S.profile, spec: ui.travel, indices });
    if (left === undefined) return;
    if (left.length) toast(T("Left unchanged because they have a second action: ", "Не тронуты, потому что у них есть второе действие: ") + left.map(keyLabel).join(", "));
    else toast(T("Written", "Записано"));
  };
  const special = list.filter((i) => S.foreign[S.profile].includes(i) || (profileTravel().keys[i]?.option ?? "normal") !== "normal");
  return [
    title(T("Travel and Rapid Trigger", "Ход и Rapid Trigger"), T("How deep a key must go to press and release.", "Насколько глубоко нажимать клавишу, чтобы она сработала и отпустилась.")),
    presetPanel(),
    board({ caption, onselect, mark: (i) => !!profileTravel().keys[i] }),
    !S.device.arrays && h("p", { class: "soft small" }, T("This firmware cannot report travel settings. The picture shows what this program wrote; “?” means unknown.",
      "Эта прошивка не умеет сообщать настройки хода. На рисунке то, что записала эта программа, «?» значит «неизвестно».")),
    h("div", { class: "cols" },
      h("div", { class: "panel stack" }, h("h3", {}, T("Travel", "Ход")),
        slider(T("Actuation point", "Точка срабатывания"), 0.1, 4, 0.1, travelMm(d.travel), mm, (v) => { d.travel = Math.round(v * 10) - 1; }),
        slider(T("Release point", "Точка отпускания"), 0.1, 4, 0.1, travelMm(d.liftTravel), mm, (v) => { d.liftTravel = Math.round(v * 10) - 1; }),
        slider(T("Bottom dead zone starts at", "Нижняя мёртвая зона с"), 0.1, 4, 0.1, d.deadZoneTravel, mm, (v) => { d.deadZoneTravel = Math.round(v * 10) / 10; })),
      h("div", { class: "panel stack" }, h("h3", {}, "Rapid Trigger"),
        check(T("Enable Rapid Trigger", "Включить Rapid Trigger"), d.fire, (on) => { d.fire = on; render(); },
          T("The key releases as soon as it moves up, and presses again as soon as it moves down.", "Клавиша отпускается, как только пошла вверх, и снова нажимается, как только пошла вниз.")),
        d.fire && slider(T("Movement to press", "Движение для нажатия"), 0.1, 2.5, 0.1, Math.max(0.1, d.firePressTravel / 10), mm, (v) => { d.firePressTravel = Math.round(v * 10); }),
        d.fire && slider(T("Movement to release", "Движение для отпускания"), 0.1, 2.5, 0.1, Math.max(0.1, d.fireLiftTravel / 10), mm, (v) => { d.fireLiftTravel = Math.round(v * 10); }))),
    special.length > 0 && h("p", { class: "note" }, T("Writing to these keys removes their second action: ", "Запись в эти клавиши уберёт их второе действие: ") + special.map(keyLabel).join(", ")),
    h("div", { class: "row" },
      h("button", { class: "main", disabled: !list.length, onclick: () => apply(list) }, T("Write to selected keys", "Записать в выбранные")),
      h("button", { onclick: () => apply(null) }, T("Write to all keys", "Записать во все")),
      h("button", { disabled: !list.some((i) => profileTravel().keys[i]), onclick: () => run("reset_travel", { profile: S.profile, indices: list.filter((i) => profileTravel().keys[i]) }) },
        T("Return selected to common values", "Вернуть выбранным общие значения"))),
    h("div", { class: "cols" }, liveTravel(), calibration()),
  ];
}

function liveTravel() {
  return h("div", { class: "panel stack" }, h("h3", {}, T("Travel test", "Проверка хода")),
    h("p", { class: "soft" }, T("Shows the depth of the pressed key. The keyboard does not type during the test. It stops by itself after 2 minutes.",
      "Показывает глубину нажатой клавиши. Во время проверки клавиатура не печатает. Через 2 минуты проверка выключится сама.")),
    h("div", { class: "meter" }, h("i", { id: "depth" })), h("div", { id: "depth-text" }, mm(0)),
    h("div", {}, h("button", { class: S.streaming ? "on" : "", onclick: () => run("stream", { on: !S.streaming }) }, S.streaming ? T("Stop", "Остановить") : T("Start", "Начать"))));
}

function calibration() {
  return h("div", { class: "panel stack" }, h("h3", {}, T("Calibration", "Калибровка")),
    h("p", { class: "soft" }, S.calibrating
      ? T("Now press every key all the way down, one by one, then press Finish.", "Теперь по очереди нажмите каждую клавишу до упора, затем «Готово».")
      : T("Needed after you replace switches. Take your hands off the keyboard and press Start.", "Нужна после замены свитчей. Уберите руки с клавиатуры и нажмите «Начать».")),
    h("div", {}, S.calibrating
      ? h("button", { class: "main", onclick: () => run("calibrate", { step: "finish" }, T("Calibration finished", "Калибровка завершена")) }, T("Finish", "Готово"))
      : confirmButton(T("Start", "Начать"), () => run("calibrate", { step: "start" }))));
}

// ------------------------------------------------------------------ page: several actions on a key

const SLOT_COUNT = { dks: 4, mt: 2, tgl: 1 };

function specialPage() {
  const i = chosen()[0];
  const caption = (k) => {
    const o = profileTravel().keys[k]?.option;
    const names = { dks: "DKS", mt: "Mod-Tap", tgl_hold: "Toggle", tgl_dots: "Toggle", snap: "Snap" };
    return names[o] || (S.foreign[S.profile].includes(k) ? T("2 actions", "2 действия") : S.fast.some((f) => f.on && f.index === k) ? "⚡" : "");
  };
  const modes = [["mt", "Mod-Tap"], ["dks", "DKS"], ["tgl", "Toggle"], ["snap", "Snap"], ["fast", "Light Speed"]];
  const reset = () => { ui.special = null; ui.slot = 0; };
  if (i !== undefined && (!ui.special || ui.special.i !== i || ui.special.p !== S.profile)) ui.special = specialDraft(i);
  return [
    title(T("Two actions and more", "Несколько действий"), T("Different actions for tap and hold, for different depths, or for pairs of keys.",
      "Разные действия на нажатие и удержание, на разную глубину и для пар клавиш.")),
    board({ caption, single: true, onselect: reset, mark: (k) => !!caption(k) }),
    i === undefined ? hint(T("Select a key.", "Выберите клавишу.")) : h("div", { class: "panel" },
      h("div", { class: "tabs" }, modes.map(([id, name]) => h("button", { class: ui.special.mode === id ? "on" : "",
        onclick: () => { ui.special = specialDraft(i, id); ui.slot = 0; render(); } }, name))),
      S.foreign[S.profile].includes(i) && h("p", { class: "note" }, T("The second action was set in another app. This firmware does not report the mode, so Mod-Tap is shown as a guess.",
        "Второе действие задано в другом приложении. Прошивка не сообщает режим, поэтому Mod-Tap показан предположительно.")),
      ui.special.mode === "snap" ? snapForm(i) : ui.special.mode === "fast" ? fastForm(i) : actionForm(i)),
  ];
}

function specialDraft(i, mode) {
  const known = profileTravel().keys[i];
  const cells = [0, 1, 2, 3].map((n) => S.layers[S.profile + n][i]);
  const opt = known?.option || "normal";
  mode = mode || (opt.startsWith("tgl") ? "tgl" : ["dks", "mt", "snap"].includes(opt) ? opt : "mt");
  // For a key without a second action, start from its present action on tap.
  if (mode === "mt" && isZero(cells[1])) cells[1] = cells[0];
  const base = { ...COMMON, ...profileTravel().all, ...known };
  return { i, p: S.profile, mode, cells,
    tgl: opt === "tgl_dots" ? "tgl_dots" : "tgl_hold", time: known?.mt_time || 20, depth: known?.dynamicTravel || 7,
    triggers: known?.triggerModes ? [...known.triggerModes] : [2, 0, 0, 0], base };
}

function actionForm(i) {
  const d = ui.special, count = SLOT_COUNT[d.mode];
  const names = d.mode === "mt" ? [T("While held", "При удержании"), T("On tap", "При коротком нажатии")]
    : d.mode === "dks" ? [1, 2, 3, 4].map((n) => T("Action ", "Действие ") + n) : [T("Action", "Действие")];
  const slotButton = (n) => h("button", { class: ui.slot === n ? "on" : "", onclick: () => { ui.slot = n; render(); } }, valueName(d.cells[n]));
  const texts = {
    mt: T("A short press does one thing, holding does another. Example: Caps is Ctrl when held and Esc when tapped.", "Короткое нажатие делает одно, удержание другое. Пример: Caps при удержании работает как Ctrl, а при нажатии как Esc."),
    dks: T("Up to 4 actions at 4 points of one press.", "До 4 действий в 4 точках одного нажатия."),
    tgl: T("The first press holds the key down, the second one releases it.", "Первое нажатие зажимает клавишу, второе отпускает."),
  };
  const save = async () => {
    if (d.mode !== "dks" && d.cells.slice(0, count).some(isZero)) return toast(T("Choose every action first", "Сначала выберите все действия"), true);
    const spec = { ...d.base, option: d.mode === "tgl" ? d.tgl : d.mode };
    delete spec.bind;
    if (d.mode === "mt") spec.mt_time = d.time;
    if (d.mode === "dks") Object.assign(spec, { dynamicTravel: d.depth, triggerModes: d.triggers });
    const ok = await run("set_travel", { profile: S.profile, indices: [i], spec, actions: d.cells.slice(0, count) }, T("Written", "Записано"));
    if (ok !== undefined) { ui.special = null; render(); }
  };
  let form;
  if (d.mode === "dks") {
    const phases = [T("Pressed", "Нажата"), T("Bottom", "Внизу"), T("Going up", "Пошла вверх"), T("Released", "Отпущена")];
    const kinds = [[0, "—"], [1, T("tap", "нажать")], [2, T("hold", "удерживать")], [3, T("keep holding", "держать дальше")]];
    const get = (n, p) => (d.triggers[n] >> (2 * p)) & 3;
    const set = (n, p, v) => {
      const e = [0, 1, 2, 3].map((x) => get(n, x));
      e[p] = v;
      // "Keep holding" makes sense only right after a hold.
      for (let x = 0; x < 4; x++) if (e[x] === 3 && (x === 0 || e[x - 1] < 2)) e[x] = 0;
      d.triggers[n] = e.reduce((a, b, x) => a | (b << (2 * x)), 0);
      render();
    };
    form = [h("div", { class: "scroll" }, h("table", {}, h("tr", {}, h("th", {}, T("Action", "Действие")), phases.map((p) => h("th", {}, p))),
      names.map((name, n) => h("tr", {}, h("td", {}, slotButton(n)), phases.map((p, x) => h("td", {},
        choice(kinds.filter(([v]) => v < 3 || (x > 0 && get(n, x - 1) >= 2)), get(n, x), (v) => set(n, x, +v), name + ", " + p))))))),
    slider(T("Depth of the first point", "Глубина первой точки"), 0.2, 4, 0.1, d.depth / 10, mm, (v) => { d.depth = Math.round(v * 10); })];
  } else {
    form = [names.map((name, n) => h("div", { class: "row" }, h("span", { style: "min-width:190px" }, name), slotButton(n))),
      d.mode === "mt" && slider(T("Hold time", "Время удержания"), 10, 1000, 10, d.time * 10, (v) => v + T(" ms", " мс"), (v) => { d.time = Math.round(v / 10); }),
      d.mode === "tgl" && choice([["tgl_hold", T("Keep the key held", "Держать клавишу зажатой")], ["tgl_dots", T("Repeat presses", "Повторять нажатия")]], d.tgl, (v) => { d.tgl = v; }, T("Mode", "Режим"))];
  }
  const hasMode = S.foreign[S.profile].includes(i) || (profileTravel().keys[i]?.option ?? "normal") !== "normal";
  return h("div", { class: "stack" }, h("p", { class: "soft" }, texts[d.mode]), form,
    d.mode === "mt" && d.cells[0][0] === 10 && d.cells[0][1] === 1 && h("p", { class: "note" }, T("The firmware has a bug with Fn while held: it adds the tap action after a long hold. To avoid it, the program writes 0.1 mm actuation and release points for this key. Fn turns off only when the key is fully up.",
      "В прошивке есть ошибка с Fn на удержании: после долгого удержания она добавляет короткое действие. Чтобы её обойти, программа записывает этой клавише срабатывание и отпускание 0,1 мм. Fn выключится, только когда клавиша полностью поднимется.")),
    check("Rapid Trigger", d.base.fire, (on) => { d.base.fire = on; }),
    h("div", { class: "row" }, h("button", { class: "main", onclick: save }, T("Write to the key", "Записать в клавишу")),
      hasMode && h("button", { onclick: async () => { await run("reset_travel", { profile: S.profile, indices: [i] }); ui.special = null; render(); } },
        T("Make it an ordinary key", "Сделать обычной клавишей"))),
    h("h3", { style: "margin-top:10px" }, T("Choose: ", "Выберите: ") + names[Math.min(ui.slot, count - 1)]),
    picker(d.cells[ui.slot], (v) => { d.cells[ui.slot] = v; render(); }));
}

const keyOptions = (skip) => S.keys.filter((k) => k[0] !== skip).map((k) => [k[0], keyLabel(k[0])]);

function snapForm(i) {
  if (!S.device.arrays) {
    return h("p", { class: "note" }, T(`Snap needs keyboard firmware 200 or newer, yours is ${S.device.keyboard}. The official app has the same limit.`,
      `Для Snap нужна прошивка клавиатуры 200 или новее, у вас ${S.device.keyboard}. У официального приложения такое же ограничение.`));
  }
  const now = profileTravel().keys[i], options = keyOptions(i);
  let other = now?.bind ?? options[0][0];
  return h("div", { class: "stack" }, h("p", { class: "soft" }, T("Of the two keys, only the last pressed one works.", "Из двух клавиш работает только нажатая последней.")),
    h("div", { class: "row" }, keyLabel(i), "+", choice(options, other, (v) => { other = +v; }, T("Second key", "Вторая клавиша")),
      h("button", { class: "main", onclick: () => run("set_snap", { profile: S.profile, first: i, second: other }, T("Written", "Записано")) }, T("Bind", "Связать")),
      now?.option === "snap" && h("button", { onclick: () => run("set_snap", { profile: S.profile, first: i, second: now.bind, on: false }) }, T("Unbind", "Развязать"))));
}

function fastForm() {
  const pairs = S.fast.map((f) => ({ ...f }));
  const save = () => run("set_fast", { pairs }, T("Written", "Записано"));
  return h("div", { class: "stack" }, h("p", { class: "soft" }, T("Keys with the highest priority. Works for the whole keyboard, up to 4 keys.",
    "Клавиши с наивысшим приоритетом. Действует на всю клавиатуру, до 4 клавиш.")),
  pairs.map((p, n) => h("div", { class: "row" }, h("span", {}, n + 1),
    choice([[0, "—"], ...keyOptions()], p.on ? p.index : 0, (v) => { p.index = +v; p.on = !!+v; }, T("Key ", "Клавиша ") + (n + 1)))),
  h("div", {}, h("button", { class: "main", onclick: save }, T("Write", "Записать"))));
}

// ------------------------------------------------------------------ page: gamepad

const CURVES = {
  linear: [T("Linear", "Линейная"), [1, 9, 30, 40], [20, 60, 195, 255]], aggressive: [T("Aggressive", "Резкая"), [1, 10, 22, 40], [33, 114, 231, 255]],
  slow: [T("Slow", "Медленная"), [1, 20, 35, 40], [23, 63, 145, 255]], smooth: [T("Smooth", "Плавная"), [1, 12, 31, 40], [26, 84, 174, 255]],
  steep: [T("Steep", "Ступенчатая"), [1, 4, 30, 40], [26, 132, 135, 255]], instant: [T("Instant", "Мгновенная"), [1, 1, 30, 40], [26, 255, 255, 255]],
};
const STICK = { KeyA: [21, 1, 1, 0], KeyD: [21, 1, 0, 0], KeyW: [21, 1, 2, 0], KeyS: [21, 1, 3, 0] };

function gamepadPage() {
  const layer = S.layers[S.profile], first = chosen()[0];
  if (!ui.curve) {
    const c = profileTravel().curve;
    ui.curve = c ? { depth: [...c.depth], analog: [...c.analog] } : { depth: [...CURVES.linear[1]], analog: [...CURVES.linear[2]] };
  }
  const set = (values, done) => run("set_keys", { layer: S.profile, values }, done);
  const chip = (v, name) => h("button", { class: first !== undefined && same(layer[first], v) ? "on" : "",
    onclick: () => set(Object.fromEntries(chosen().map((i) => [i, v]))) }, name);
  const group = (name, chips) => h("div", { class: "group" }, h("div", { class: "small soft" }, name), h("div", { class: "chips" }, chips));
  const wasd = Object.entries(STICK).map(([code, v]) => [S.matrix.findIndex((m) => same(m, [0, 0, byCode[code], 0])), v]);
  return [
    title(T("Gamepad", "Геймпад"), T("The keyboard also works as a gamepad. A key can move a stick smoothly, depending on the depth.",
      "Клавиатура умеет быть и геймпадом. Клавиша может двигать стик плавно, в зависимости от глубины нажатия.")),
    board({ caption: (i) => (layer[i][0] === 21 ? valueName(layer[i]) : ""), changed: () => true, mark: (i) => layer[i][0] === 21 }),
    h("div", { class: "cols" },
      h("div", { class: "panel" }, h("h3", {}, T("Assign to selected keys", "Назначить выбранным клавишам")),
        first === undefined ? h("p", { class: "soft" }, T("Select a key.", "Выберите клавишу.")) : padGroups(chip, group),
        h("div", { class: "row" },
          h("button", { onclick: () => set(Object.fromEntries(wasd)) }, T("WASD → left stick", "WASD → левый стик")),
          h("button", { disabled: !layer.some((v) => v[0] === 21), onclick: () => set(Object.fromEntries(S.keys.filter((k) => layer[k[0]][0] === 21).map((k) => [k[0], S.matrix[k[0]]]))) },
            T("Remove all gamepad keys", "Убрать все кнопки геймпада")))),
      curvePanel(),
      h("div", { class: "panel stack" }, h("h3", {}, T("Check", "Проверка")), h("div", { id: "pad" }),
        check(T("Send only gamepad signals", "Отправлять только сигналы геймпада"), S.mode.keyboardDisable, (on) => run("set_mode", { ...S.mode, keyboardDisable: on }),
          T("Ordinary keys stop typing until you switch this off.", "Обычные клавиши перестанут печатать, пока вы это не выключите.")))),
  ];
}

function curvePanel() {
  const c = ui.curve, W = 300, H = 180, L = 30, B = 20;
  const px = (d) => L + (d / 40) * W, py = (a) => 8 + H - (a / 255) * H;
  const line = svg("polyline", {}), dots = c.depth.map((_, n) => svg("circle", { r: 7, tabindex: 0, role: "slider", "aria-label": T("Point ", "Точка ") + (n + 1) }));
  const draw = () => {
    line.setAttribute("points", c.depth.map((d, n) => px(d) + "," + py(c.analog[n])).join(" "));
    dots.forEach((dot, n) => {
      dot.setAttribute("cx", px(c.depth[n])); dot.setAttribute("cy", py(c.analog[n]));
      dot.setAttribute("aria-valuetext", mm(c.depth[n] / 10) + ", " + c.analog[n]);
    });
  };
  const move = (n, d, a) => {
    c.depth[n] = Math.min(c.depth[n + 1] ?? 40, Math.max(c.depth[n - 1] ?? 1, Math.round(d)));
    c.analog[n] = Math.min(255, Math.max(0, Math.round(a)));
    draw();
  };
  const el = svg("svg", { class: "curve", viewBox: `0 0 ${L + W + 12} ${H + B + 14}` },
    [0, 1, 2, 3, 4].map((v) => [svg("line", { class: "grid", x1: px(v * 10), x2: px(v * 10), y1: 8, y2: 8 + H }), svg("text", { x: px(v * 10) - 3, y: H + B + 6 }, v)]),
    [0, 128, 255].map((v) => [svg("line", { class: "grid", x1: L, x2: L + W, y1: py(v), y2: py(v) }), svg("text", { x: 2, y: py(v) + 4 }, Math.round(v / 2.55) + "%")]),
    line, dots);
  dots.forEach((dot, n) => {
    dot.addEventListener("pointerdown", (e) => { dot.setPointerCapture(e.pointerId); });
    dot.addEventListener("pointermove", (e) => {
      if (!dot.hasPointerCapture(e.pointerId)) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(el.getScreenCTM().inverse());
      move(n, ((p.x - L) / W) * 40, ((8 + H - p.y) / H) * 255);
    });
    dot.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
      if (step) { e.preventDefault(); move(n, c.depth[n] + step[0], c.analog[n] + step[1]); }
    });
  });
  draw();
  return h("div", { class: "panel stack" }, h("h3", {}, T("Stick response to depth, mm", "Отклонение стика от глубины, мм")), el,
    h("div", { class: "chips" }, Object.values(CURVES).map(([name, depth, analog]) =>
      h("button", { onclick: () => { ui.curve = { depth: [...depth], analog: [...analog] }; render(); } }, name))),
    h("div", {}, h("button", { class: "main", onclick: () => run("set_curve", { profile: S.profile, ...ui.curve }, T("Written", "Записано")) }, T("Write the curve", "Записать кривую"))));
}

let padText = "";
const hats = new Set(); // axes that turned out to be a D-pad
/** Chromium shows a D-pad as one axis: 8 directions from -1 to 1, and a value out of range when released. */
function hatName(pad, a, n) {
  const id = pad.id + n;
  if (Math.abs(a) > 1.01) hats.add(id);
  if (!hats.has(id)) return null;
  if (Math.abs(a) > 1.01) return T("released", "отпущен");
  return ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"][Math.round((a + 1) * 3.5)];
}
function padLoop() {
  const box = document.getElementById("pad");
  if (box) {
    const pads = [...navigator.getGamepads()].filter(Boolean);
    const pad = pads.find((p) => /3151/i.test(p.id)) || pads[0];
    const text = pad ? JSON.stringify([pad.id, pad.axes.map((a) => a.toFixed(2)), pad.buttons.map((b) => b.value)]) : "none";
    if (text !== padText || !box.childNodes.length) {
      padText = text;
      box.replaceChildren(...(pad ? [h("div", { class: "small soft" }, pad.id),
        ...pad.axes.map((a, n) => (hatName(pad, a, n) ? h("div", { class: "row small" }, "D-pad", h("b", {}, hatName(pad, a, n))) : null) || h("div", { class: "row small" }, T("Axis ", "Ось ") + n, h("div", { class: "meter", style: "flex:1" }, h("i", { style: `width:${(a + 1) * 50}%` })), a.toFixed(2))),
        h("div", { class: "chips" }, pad.buttons.map((b, n) => h("button", { class: b.pressed ? "on" : "", tabindex: -1 }, n + 1)))]
        : [h("p", { class: "soft" }, T("The browser sees a gamepad only after you press one of its keys.", "Браузер увидит геймпад, только когда вы нажмёте одну из его клавиш."))]));
    }
  }
  requestAnimationFrame(padLoop);
}

// ------------------------------------------------------------------ page: macros

let recording = null;

function macroSize(events) {
  let n = 2;
  events.forEach((e, i) => {
    if (e.type === "delay") return;
    let delay = 0;
    for (let k = i + 1; events[k]?.type === "delay"; k++) delay += +events[k].value;
    n += e.type === "mouse_move" ? 6 : delay >= 1 && delay <= 127 ? 2 : 4;
  });
  return n;
}

async function openMacro(n) {
  ui.macro = n;
  ui.events = null;
  render();
  try {
    const m = await rpc("get_macro", { number: n });
    ui.events = m.events; ui.repeat = Math.max(1, m.repeat);
  } catch (e) { toast(e.message, true); ui.events = []; ui.repeat = 1; }
  render();
}

function startRecording() {
  const began = [];
  let last = 0;
  const push = (event, e) => {
    if (e.target.closest?.("#stop-rec")) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;
    const now = performance.now();
    if (last) began.push({ type: "delay", value: Math.max(1, Math.round(now - last)) });
    last = now;
    began.push(event);
  };
  const key = (action) => (e) => (byCode[e.code] ? push({ type: "keyboard", action, value: byCode[e.code] }, e) : e.preventDefault());
  const button = (action) => (e) => push({ type: "mouse_button", action, value: [0, 2, 1, 3, 4][e.button] }, e);
  const handlers = { keydown: key("down"), keyup: key("up"), pointerdown: button("down"), pointerup: button("up"), contextmenu: (e) => e.preventDefault() };
  for (const [k, f] of Object.entries(handlers)) window.addEventListener(k, f, true);
  recording = () => {
    for (const [k, f] of Object.entries(handlers)) window.removeEventListener(k, f, true);
    recording = null;
    ui.events.push(...began);
    render();
  };
  render();
}

function macrosPage() {
  if (ui.events === undefined) { openMacro(ui.macro); }
  const ev = ui.events;
  const size = ev ? macroSize(ev) : 0;
  const names = { keyboard: T("Key", "Клавиша"), mouse_button: T("Mouse button", "Кнопка мыши"), mouse_move: T("Mouse move", "Сдвиг мыши"), delay: T("Pause, ms", "Пауза, мс") };
  const number = (e, field, min, max) => h("input", { type: "number", min, max, value: e[field], "aria-label": field, onchange: (x) => { e[field] = Math.min(max, Math.max(min, Math.round(+x.target.value) || 0)); render(); } });
  const action = (e) => choice([["down", T("press", "нажать")], ["up", T("release", "отпустить")]], e.action, (v) => { e.action = v; }, T("Action", "Действие"));
  const cells = {
    keyboard: (e) => [choice(HID.map((k) => [k.hid, k.name]), e.value, (v) => { e.value = +v; }, names.keyboard), " ", action(e)],
    mouse_button: (e) => [choice(mouse().slice(0, 5).map(([v, name]) => [v[2] - 240, name]), e.value, (v) => { e.value = +v; }, names.mouse_button), " ", action(e)],
    mouse_move: (e) => ["X ", number(e, "dx", -127, 127), " Y ", number(e, "dy", -127, 127)],
    delay: (e) => number(e, "value", 1, 65535),
  };
  const swap = (a, b) => { [ev[a], ev[b]] = [ev[b], ev[a]]; render(); };
  const adders = { keyboard: () => [{ type: "keyboard", action: "down", value: 4 }, { type: "delay", value: 20 }, { type: "keyboard", action: "up", value: 4 }],
    mouse_button: () => [{ type: "mouse_button", action: "down", value: 0 }, { type: "delay", value: 20 }, { type: "mouse_button", action: "up", value: 0 }],
    mouse_move: () => [{ type: "mouse_move", dx: 10, dy: 0 }], delay: () => [{ type: "delay", value: 50 }] };
  return [
    title(T("Macros", "Макросы"), T("Macros are stored in the keyboard. Assign one to a key on the page “Keys”, tab “Macro”.",
      "Макросы хранятся в клавиатуре. Назначить макрос на клавишу можно на странице «Клавиши», вкладка «Макрос».")),
    h("div", { class: "panel stack" },
      h("div", { class: "row" }, choice([...Array(tables.macros)].map((_, n) => [n, T("Macro ", "Макрос ") + (n + 1)]), ui.macro, (v) => openMacro(+v), T("Macro", "Макрос")),
        recording ? h("button", { id: "stop-rec", class: "armed", onclick: () => recording() }, T("Stop recording", "Остановить запись"))
          : h("button", { disabled: !ev, onclick: startRecording }, T("Record", "Записать с клавиатуры")),
        h("span", {}, T("Repeats", "Повторов")),
        h("input", { type: "number", min: 1, max: 65535, value: ui.repeat ?? 1, "aria-label": T("Repeats", "Повторов"), onchange: (e) => { ui.repeat = Math.min(65535, Math.max(1, Math.round(+e.target.value) || 1)); } })),
      recording && h("p", { class: "note" }, T("Press keys and mouse buttons. Win combinations may be taken by the system.", "Нажимайте клавиши и кнопки мыши. Сочетания с Win может перехватить система.")),
      !ev ? h("p", { class: "soft" }, T("Loading…", "Загрузка…")) : h("div", { class: "scroll" }, h("table", {}, ev.map((e, n) => h("tr", {},
        h("td", {}, names[e.type]), h("td", {}, cells[e.type](e)), h("td", {}, h("div", { class: "row" },
          h("button", { disabled: n === 0, "aria-label": T("Up", "Выше"), onclick: () => swap(n, n - 1) }, "↑"),
          h("button", { disabled: n === ev.length - 1, "aria-label": T("Down", "Ниже"), onclick: () => swap(n, n + 1) }, "↓"),
          h("button", { "aria-label": T("Delete", "Удалить"), onclick: () => { ev.splice(n, 1); render(); } }, "✕"))))))),
      ev && h("div", { class: "row" }, h("span", { class: "soft" }, T("Add:", "Добавить:")), Object.entries(names).map(([k, name]) => h("button", { onclick: () => { ev.push(...adders[k]()); render(); } }, name))),
      ev && h("div", { class: "row" },
        h("button", { class: "main", disabled: size > tables.macroLimit || !!recording, onclick: () => run("set_macro", { number: ui.macro, repeat: ui.repeat, events: ev }, T("Written", "Записано")) }, T("Write to the keyboard", "Записать в клавиатуру")),
        h("button", { onclick: () => { ui.events = []; render(); } }, T("Clear the list", "Очистить список")),
        h("button", { onclick: () => download(`macro-${ui.macro + 1}.json`, { repeat: ui.repeat, events: ev }) }, T("Save to a file", "Сохранить в файл")),
        filePicker(T("Open a file", "Открыть файл"), (m) => {
          const events = Array.isArray(m) ? m : m.events;
          if (!Array.isArray(events) || !events.every((e) => names[e?.type])) throw new Error(T("This is not a macro", "Это не макрос"));
          ui.events = events; ui.repeat = m.repeat || 1; render();
        }),
        h("span", { class: size > tables.macroLimit ? "note" : "soft small" }, T(`${size} of ${tables.macroLimit} bytes`, `${size} из ${tables.macroLimit} байт`)))),
  ];
}

// ------------------------------------------------------------------ page: lighting

const LIGHT_NAMES = {
  0: ["Off", "Выключена"], 1: ["Always on", "Постоянная"], 2: ["Breathing", "Дыхание"], 3: ["Neon", "Неон"], 4: ["Wave", "Волна"], 5: ["Ripple", "Рябь"],
  6: ["Raindrop", "Капли"], 7: ["Snake", "Змейка"], 8: ["Light on press", "По нажатию"], 9: ["Converge", "Схождение"], 10: ["Sine wave", "Синусоида"],
  11: ["Kaleidoscope", "Калейдоскоп"], 12: ["Line wave", "Линии"], 13: ["Own picture", "Свой рисунок"], 14: ["Laser", "Лазер"], 15: ["Circle wave", "Круги"],
  16: ["Dazzling", "Сияние"], 17: ["Rain", "Дождь"], 18: ["Meteor", "Метеоры"], 19: ["Dark on press", "Гаснет по нажатию"], 20: ["Music 1", "Музыка 1"],
  21: ["Screen color", "Цвет экрана"], 22: ["Music 2", "Музыка 2"], 23: ["Train", "Поезд"], 24: ["Fireworks", "Фейерверк"],
};
const OPTION_NAMES = { right: ["Right", "Вправо"], left: ["Left", "Влево"], up: ["Up", "Вверх"], down: ["Down", "Вниз"], z: ["Zigzag", "Зигзаг"], return: ["Back and forth", "Туда и обратно"],
  out: ["Outward", "Наружу"], in: ["Inward", "Внутрь"], "anti-clockwise": ["Counterclockwise", "Против часовой"], clockwise: ["Clockwise", "По часовой"],
  upright: ["Upright", "Прямо"], separate: ["Separate", "Раздельно"], intersect: ["Crossing", "Навстречу"] };
const L2 = (pair) => pair[lang === "ru" ? 1 : 0];
const toHex = (n) => "#" + n.toString(16).padStart(6, "0");

let capture = null; // running music or screen capture

async function startCapture(kind) {
  let stream;
  try {
    stream = kind === "mic" ? await navigator.mediaDevices.getUserMedia({ audio: true })
      : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: kind === "sound" });
  } catch (e) { toast(T("No access: ", "Нет доступа: ") + e.message, true); return; }
  if (kind !== "screen" && !stream.getAudioTracks().length) {
    stream.getTracks().forEach((t) => t.stop());
    toast(T("The source has no sound. Turn on “share audio” in the browser window.", "В источнике нет звука. Включите передачу звука в окне браузера."), true);
    return;
  }
  let timer, ctx, sending = false;
  const send = async (method, args) => {
    if (sending) return; // skip a frame instead of building a queue
    sending = true;
    try { await rpc(method, args); } catch (e) { toast(e.message, true); stop(); }
    sending = false;
  };
  const stop = () => {
    clearInterval(timer); ctx?.close(); stream.getTracks().forEach((t) => t.stop());
    capture = null;
    render();
  };
  stream.getTracks()[0].addEventListener("ended", stop);
  if (kind === "screen") {
    const video = h("video", { muted: true });
    video.srcObject = stream;
    await video.play();
    const c = h("canvas", { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
    c.imageSmoothingQuality = "high";
    timer = setInterval(() => {
      c.drawImage(video, 0, 0, 1, 1);
      const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
      send("screen_color", { rgb: (r << 16) | (g << 8) | b });
    }, 40);
  } else {
    ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 2048; an.smoothingTimeConstant = 0.4;
    ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(an);
    const data = new Uint8Array(an.frequencyBinCount);
    timer = setInterval(() => {
      // The same scaling as in the official app: 32 bands with levels 0..9.
      an.getByteFrequencyData(data);
      const bins = [...data.slice(0, 100)], floor = Math.min(...bins.slice(20, 40)), top = Math.max(...bins) - floor;
      send("music", { levels: bins.slice(27, 59).map((x) => (top ? Math.max(0, Math.round(((x - floor) / top) * 9)) : 0)) });
    }, 40);
  }
  capture = { kind, stop };
  render();
}

function lightPage() {
  const l = S.light;
  const set = (change) => run("set_light", { light: { ...l, ...change } });
  const options = tables.lightOptions[l.code];
  const colored = ![0, 3, 13, 21].includes(l.code);
  return [
    title(T("Lighting", "Подсветка")),
    h("div", { class: "panel" }, h("div", { class: "chips" }, Object.keys(tables.lights).map((c) =>
      h("button", { class: l.code === +c ? "on" : "", onclick: () => { if (capture) capture.stop(); set({ code: +c, option: 0 }); } }, L2(LIGHT_NAMES[c]))))),
    l.code !== 0 && h("div", { class: "cols" }, h("div", { class: "panel stack" },
      l.code !== 21 && slider(T("Brightness", "Яркость"), 0, 4, 1, l.value, String, (v) => set({ value: v })),
      ![1, 13, 20, 21, 22].includes(l.code) && slider(T("Speed", "Скорость"), 0, 4, 1, l.speed, String, (v) => set({ speed: v })),
      options && h("div", { class: "row" }, options.map((o, n) => h("button", { class: l.option === n ? "on" : "", onclick: () => set({ option: n }) }, L2(OPTION_NAMES[o])))),
      colored && check(T("Rainbow", "Радуга"), l.dazzle, (on) => set({ dazzle: on })),
      colored && !l.dazzle && h("div", { class: "row" }, T("Color", "Цвет"), h("input", { type: "color", value: toHex(l.rgb), "aria-label": T("Color", "Цвет"), onchange: (e) => set({ rgb: parseInt(e.target.value.slice(1), 16) }) })),
      [20, 22].includes(l.code) && captureRow([["sound", T("Computer sound", "Звук компьютера")], ["mic", T("Microphone", "Микрофон")]],
        T("The browser asks what to listen to. Keep this page open while the effect works.", "Браузер спросит, что слушать. Эффект работает, пока открыта эта страница.")),
      l.code === 21 && captureRow([["screen", T("Choose the screen", "Выбрать экран")]],
        T("The browser asks which screen to use. Keep this page open while the effect works.", "Браузер спросит, какой экран использовать. Эффект работает, пока открыта эта страница.")))),
    l.code === 13 && picturePanel(),
  ];
}

function captureRow(sources, text) {
  return [h("p", { class: "soft" }, text), h("div", { class: "row" }, capture
    ? h("button", { class: "armed", onclick: () => capture.stop() }, T("Stop", "Остановить"))
    : sources.map(([kind, name]) => h("button", { class: "main", onclick: () => startCapture(kind) }, name)))];
}

function picturePanel() {
  if (!ui.colors) ui.colors = [...S.colors];
  ui.brush ??= 0x00aaff;
  const dirty = !same(ui.colors, S.colors);
  const paint = (color) => { chosen().forEach((i) => { ui.colors[i] = color; }); render(); };
  return h("div", { class: "stack" }, board({ caption: () => "", color: (i) => ui.colors[i] }),
    h("div", { class: "row" },
      h("input", { type: "color", value: toHex(ui.brush), "aria-label": T("Color", "Цвет"), onchange: (e) => { ui.brush = parseInt(e.target.value.slice(1), 16); } }),
      h("button", { disabled: !sel.size, onclick: () => paint(ui.brush) }, T("Paint selected", "Закрасить выбранные")),
      h("button", { disabled: !sel.size, onclick: () => paint(0) }, T("Switch off selected", "Погасить выбранные")),
      h("button", { class: "main", disabled: !dirty, onclick: async () => { if (await run("set_colors", { colors: ui.colors }, T("Written", "Записано"))) { ui.colors = null; render(); } } }, T("Write the picture", "Записать рисунок")),
      dirty && h("button", { onclick: () => { ui.colors = null; render(); } }, T("Cancel", "Отменить"))));
}

// ------------------------------------------------------------------ page: settings and backup

function settingsPage() {
  const o = S.options;
  const rates = Object.entries(tables.rates).sort((a, b) => b[1] - a[1]);
  const option = (name, label, text) => check(label, o[name], (on) => run("set_option", { name, on }), text);
  return [
    title(T("Settings", "Настройки")),
    h("div", { class: "cols" },
      h("div", { class: "panel stack" }, h("h3", {}, T("Polling rate", "Частота опроса")),
        h("div", { class: "row" }, rates.map(([code, hz]) => h("button", { class: S.rate.code === +code ? "on" : "", onclick: () => run("set_rate", { code: +code }) }, hz + T(" Hz", " Гц")))),
        !S.rate.hz && h("p", { class: "soft small" }, T(`The keyboard now reports code ${S.rate.code}. The official app does not know what it means. After you choose a rate here, this code cannot be selected again, except by restoring a full copy.`,
          `Сейчас клавиатура сообщает код ${S.rate.code}. Официальное приложение не знает, что он значит. Если выбрать частоту здесь, вернуть этот код можно только восстановлением полной копии.`))),
      h("div", { class: "panel stack" }, h("h3", {}, T("Options", "Параметры")),
        option("winLock", T("Lock the Win key", "Заблокировать клавишу Win")),
        option("wasdSwap", T("Swap WASD and arrows", "Поменять местами WASD и стрелки")),
        option("ledOff", T("Switch off the lighting", "Выключить подсветку"))),
      h("div", { class: "panel stack" }, h("h3", {}, T("Device", "Устройство")),
        h("div", {}, `${S.device.name}, ID ${S.device.id}`), h("div", { class: "soft" }, `${T("Firmware: keyboard", "Прошивка: клавиатура")} ${S.device.keyboard}, MLED ${S.device.mled}`),
        h("div", { class: "row" }, h("button", { onclick: () => { resetDrafts(); run("refresh", {}); } }, T("Read again", "Прочитать заново")),
          confirmButton(T("Factory reset", "Сброс к заводским"), () => { resetDrafts(); run("factory_reset", {}, T("Done. The old settings are in the backups.", "Готово. Прежние настройки лежат в копиях.")); }))),
    ),
  ];
}

function backupPage() {
  if (!ui.backups) { ui.backups = []; rpc("list_backups").then((x) => { ui.backups = x; render(); }, () => {}); }
  const date = () => new Date().toISOString().slice(0, 10);
  const restore = async (method, args) => {
    resetDrafts();
    const r = await run(method, args, T("Restored", "Восстановлено"));
    if (r?.skipped) toast(T("Snap pairs that could not be written: ", "Не удалось записать пар Snap: ") + r.skipped, true);
    if (r?.rateFailed) toast(T("The keyboard did not accept the polling rate from the copy.", "Клавиатура не приняла частоту опроса из копии."), true);
  };
  const importTo = (layer, fn) => async (data) => {
    resetDrafts();
    const r = await run("import_official", { data, layer, fn });
    if (r) toast(r.skipped ? T("Imported. Not supported and skipped: ", "Загружено. Пропущено неподдерживаемых записей: ") + r.skipped : T("Imported", "Загружено"));
  };
  const exportFrom = async (layer, fn, name) => { try { download(name, await rpc("export_official", { layer, fn })); } catch (e) { toast(e.message, true); } };
  const nameOf = { auto: T("on connection", "при подключении"), "before-reset": T("before a reset", "перед сбросом"), "before-restore": T("before a restore", "перед восстановлением"), "before-import": T("before an import", "перед загрузкой") };
  return [
    title(T("Copies and files", "Копии и файлы")),
    h("div", { class: "cols" },
      h("div", { class: "panel stack" }, h("h3", {}, T("Full copy", "Полная копия")),
        h("p", { class: "soft" }, T("Everything in the keyboard: both profiles, Fn layers, macros in use, lighting. Travel is included if it was set in this program.",
          "Всё, что есть в клавиатуре: оба профиля, слои Fn, используемые макросы, подсветка. Ход попадёт в копию, если он задан в этой программе.")),
        h("div", { class: "row" }, h("button", { class: "main", onclick: async () => { try { download(`akko-${S.device.id}-${date()}.json`, await rpc("export_backup")); } catch (e) { toast(e.message, true); } } }, T("Save to a file", "Сохранить в файл")),
          filePicker(T("Restore from a file", "Восстановить из файла"), (data) => restore("restore", { data })))),
      h("div", { class: "panel stack" }, h("h3", {}, T("Akko Cloud Driver files", "Файлы Akko Cloud Driver")),
        h("p", { class: "soft" }, T("Configurations in the official app's format, for one profile or one Fn layer.", "Конфигурации в формате официального приложения, для одного профиля или одного слоя Fn.")),
        [[S.profile, false, T("Current profile", "Текущий профиль")], [0, true, "Fn"], [1, true, T("Right Fn", "Правый Fn")]].map(([layer, fn, name]) =>
          h("div", { class: "row" }, h("span", { style: "min-width:130px" }, name),
            h("button", { onclick: () => exportFrom(layer, fn, `akko-${fn ? "fn" + (layer + 1) : "profile" + (layer / 4 + 1)}-${date()}.json`) }, T("Save", "Сохранить")), filePicker(T("Open", "Открыть"), importTo(layer, fn))))),
    ),
    h("div", { class: "panel" }, h("h3", {}, T("Automatic copies", "Автоматические копии")),
      h("p", { class: "soft small" }, S.demo ? T("The demo keeps copies only until the page is reloaded.", "В демо копии хранятся только до перезагрузки страницы.")
        : T("They are kept in this browser, on this computer. They disappear if you clear the data of this site, so save the important ones to a file.",
          "Они хранятся в этом браузере на этом компьютере. Если очистить данные сайта, они пропадут, поэтому важные копии сохраните в файл.")),
      ui.backups.length ? h("div", { class: "scroll" }, h("table", {}, ui.backups.map((name) => {
        const m = name.match(/^\d+-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-([a-z-]+?)(-\d+)?\.json$/);
        return h("tr", {}, h("td", {}, m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}:${m[6]}` : name), h("td", {}, m ? nameOf[m[7]] || m[7] : ""),
          h("td", {}, h("div", { class: "row" }, h("button", { onclick: async () => { try { download(`akko-${name}`, await rpc("read_backup", { name })); } catch (e) { toast(e.message, true); } } }, T("Save to a file", "Сохранить в файл")),
            confirmButton(T("Restore", "Восстановить"), () => restore("restore_file", { name })))));
      }))) : h("p", { class: "soft" }, T("No copies yet.", "Копий пока нет."))),
  ];
}

// ------------------------------------------------------------------ frame

const PAGES = {
  keys: [() => T("Keys", "Клавиши"), keysPage], fn: [() => T("Fn layer", "Слой Fn"), fnPage], travel: [() => T("Travel", "Ход и RT"), travelPage],
  special: [() => T("Two actions and more", "Несколько действий"), specialPage], pad: [() => T("Gamepad", "Геймпад"), gamepadPage], macros: [() => T("Macros", "Макросы"), macrosPage],
  light: [() => T("Lighting", "Подсветка"), lightPage], settings: [() => T("Settings", "Настройки"), settingsPage], backup: [() => T("Copies and files", "Копии и файлы"), backupPage],
};
if (!PAGES[page]) page = "keys";

function resetDrafts() {
  Object.assign(ui, { travel: null, special: null, curve: null, colors: null, events: undefined, backups: null });
}

const DEMO = "?demo"; // part of the address, so that a reload keeps it

/** What to show instead of the settings. */
function startPage() {
  const connect = (text) => h("div", {}, h("button", { class: "main", onclick: () => pickKeyboard().catch((e) => toast(e.message, true)) }, text));
  const again = h("p", { class: "soft small" }, T("Chrome forgets this keyboard when it is unplugged, so you need to choose it again each time.",
    "Chrome забывает эту клавиатуру, когда её отключают, поэтому каждый раз её нужно выбирать заново."));
  if (S.connecting) return [h("h2", {}, T("Reading the keyboard…", "Чтение клавиатуры…")), h("p", { class: "soft" }, T("This takes a few seconds.", "Это займёт несколько секунд."))];
  if (S.problem === "unsupported") {
    return [h("h2", {}, T("This browser cannot reach the keyboard", "Этот браузер не может работать с клавиатурой")),
      h("p", {}, T("Open this page on a computer in Chrome, Edge or another browser with WebHID. Firefox and Safari do not have it.",
        "Откройте эту страницу на компьютере в Chrome, Edge или другом браузере с WebHID. В Firefox и Safari его нет."))];
  }
  if (S.problem === "in-use") {
    return [h("h2", {}, T("The keyboard is open in another tab", "Клавиатура открыта в другой вкладке")),
      h("p", {}, T("Close that tab, and this page will connect by itself.", "Закройте ту вкладку, и эта страница подключится сама."))];
  }
  if (S.problem === "access") {
    const linux = /Linux/.test(navigator.userAgent);
    return [h("h2", {}, T("The system does not let the browser open the keyboard", "Система не даёт браузеру открыть клавиатуру")),
      linux ? [h("p", {}, T("Linux needs a rule that gives your user access to this keyboard. Save the file, then run these commands in the folder with it:",
        "В Linux нужно правило, которое даёт вашему пользователю доступ к этой клавиатуре. Сохраните файл и выполните эти команды в папке с ним:")),
      h("div", {}, h("button", { class: "main", onclick: () => saveFile("70-akkohe.rules", udevRule, "text/plain") }, T("Save 70-akkohe.rules", "Сохранить 70-akkohe.rules"))),
      h("pre", { class: "code" }, "sudo cp 70-akkohe.rules /etc/udev/rules.d/\nsudo udevadm control --reload\nsudo udevadm trigger"),
      h("p", { class: "soft" }, T("Programs of your user can then read what is typed on this keyboard. If the page does not connect after that, plug the keyboard in again and choose it.",
        "После этого программы вашего пользователя смогут читать всё, что печатают на этой клавиатуре. Если страница не подключится сама, переподключите клавиатуру и выберите её."))]
        : h("p", {}, T("Close other programs that work with the keyboard. This page tries again by itself.", "Закройте другие программы, которые работают с клавиатурой. Страница сама попробует ещё раз.")),
      connect(T("Choose the keyboard again", "Выбрать клавиатуру заново"))];
  }
  return [h("h2", {}, T("Connect your Akko 3061S HE", "Подключите Akko 3061S HE")),
    S.problem === "other" && h("p", { class: "note" }, S.error),
    h("p", {}, T("Plug the keyboard in with a cable, press the button and choose “Akko Keyboard” in the browser window.", "Подключите клавиатуру кабелем, нажмите кнопку и выберите «Akko Keyboard» в окне браузера.")),
    connect(T("Connect keyboard", "Подключить клавиатуру")), again,
    h("p", { class: "soft small" }, T("Close Akko Cloud Driver first: two programs at once can mix up the answers of the keyboard.",
      "Сначала закройте Akko Cloud Driver: две программы одновременно могут перепутать ответы клавиатуры."))];
}

function render() {
  document.documentElement.lang = lang;
  const language = choice([["en", "English"], ["ru", "Русский"]], lang, (v) => { lang = v; localStorage.setItem("akkohe:lang", v); location.reload(); }, "Language");
  if (!S?.connected) {
    $app.replaceChildren(h("header", {}, h("h1", {}, "akkohe"), h("span", { class: "grow" }), language),
      h("div", { class: "panel center stack" }, startPage(),
        !S?.connecting && h("p", {}, h("a", { href: DEMO }, T("Try the demo without a keyboard", "Попробовать демо без клавиатуры")))));
    return;
  }
  const scroll = [...document.querySelectorAll(".scroll, .board-wrap")].map((e) => [e.scrollTop, e.scrollLeft]);
  const profiles = [...Array(S.device.layers / 4)].map((_, n) => [n * 4, T("Profile ", "Профиль ") + (n + 1)]);
  $app.replaceChildren(
    h("header", {}, h("h1", {}, "Akko " + S.device.name), S.demo && h("span", { class: "note" }, T("Demo, no real keyboard", "Демо, без настоящей клавиатуры"), " ", h("a", { href: location.pathname }, T("Leave", "Выйти"))), h("span", { class: "grow" }),
      choice(profiles, S.profile, (v) => { resetDrafts(); run("set_profile", { layer: +v }); }, T("Profile", "Профиль")), language),
    h("div", { class: "layout" },
      h("nav", {}, Object.entries(PAGES).map(([id, [name]]) => h("button", { class: page === id ? "on" : "", "aria-current": page === id ? "page" : undefined,
        onclick: () => { if (recording) recording(); page = id; ui.pick = "key"; localStorage.setItem("akkohe:page", id); resetDrafts(); render(); scrollTo(0, 0); } }, name()))),
      h("main", { class: busy ? "busy" : "" },
        !S.device.tested && h("p", { class: "note" }, T("This model was not tested with this program.", "Эту модель с этой программой не проверяли.")),
        presetWarning(), PAGES[page][1]())));
  document.querySelectorAll(".scroll, .board-wrap").forEach((e, n) => { if (scroll[n]) [e.scrollTop, e.scrollLeft] = scroll[n]; });
  padText = "";
}

async function onEvent(e) {
  if (e.type === "travel") {
    const bar = document.getElementById("depth");
    if (bar) { bar.style.width = Math.min(100, e.value * 2.5) + "%"; document.getElementById("depth-text").textContent = mm(e.value / 10); }
  } else if (e.type === "notice") toast(e.text, true);
  else if (!busy) {
    if (e.type !== "stream" && e.type !== "changed") resetDrafts();
    await load();
    if (!recording) render();
  }
}

export async function startApp(theService, pick) {
  service = theService;
  pickKeyboard = pick;
  service?.listen(onEvent);
  await load();
  render();
  padLoop();
}
