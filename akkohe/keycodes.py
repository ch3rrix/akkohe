"""Key values: built-in functions, gamepad codes and the official app's JSON format.

A key value is 4 bytes, see docs/akko-3061s-he-protocol.md section 5.
"""

# (name in the official app, bytes, group, English, Russian)
FUNCTIONS = [
    ("播放/暂停", (3, 0, 205, 0), "media", "Play / pause", "Пуск / пауза"),
    ("上一曲", (3, 0, 182, 0), "media", "Previous track", "Предыдущий трек"),
    ("下一曲", (3, 0, 181, 0), "media", "Next track", "Следующий трек"),
    ("停止", (3, 0, 183, 0), "media", "Stop", "Стоп"),
    ("静音", (3, 0, 226, 0), "media", "Mute", "Без звука"),
    ("音量减", (3, 0, 234, 0), "media", "Volume down", "Тише"),
    ("音量加", (3, 0, 233, 0), "media", "Volume up", "Громче"),
    ("播放器", (3, 0, 131, 1), "media", "Media player", "Плеер"),
    ("亮度减", (3, 0, 112, 0), "system", "Screen brightness down", "Экран темнее"),
    ("亮度加", (3, 0, 111, 0), "system", "Screen brightness up", "Экран ярче"),
    ("计算器", (3, 0, 146, 1), "system", "Calculator", "Калькулятор"),
    ("邮件", (3, 0, 138, 1), "system", "Mail", "Почта"),
    ("我的电脑", (3, 0, 148, 1), "system", "My computer", "Мой компьютер"),
    ("搜索", (3, 0, 33, 2), "system", "Search", "Поиск"),
    ("主页", (3, 0, 35, 2), "system", "Browser home", "Домашняя страница"),
    ("返回", (3, 0, 36, 2), "system", "Browser back", "Назад"),
    ("刷新", (3, 0, 39, 2), "system", "Refresh", "Обновить"),
    ("锁屏", (0, 0, 227, 15), "system", "Lock screen (Win+L)", "Блокировка экрана (Win+L)"),
    ("win_E", (0, 0, 227, 8), "system", "Explorer (Win+E)", "Проводник (Win+E)"),
    ("win_tab", (0, 0, 227, 43), "system", "Task view (Win+Tab)", "Представление задач (Win+Tab)"),
    ("win_D", (0, 0, 227, 7), "system", "Desktop (Win+D)", "Рабочий стол (Win+D)"),
    ("切换输入法", (0, 224, 44, 0), "system", "Input method (Ctrl+Space)", "Метод ввода (Ctrl+Пробел)"),
    ("放大", (0, 0, 227, 46), "system", "Zoom in (Win+=)", "Увеличить (Win+=)"),
    ("缩小", (0, 0, 227, 45), "system", "Zoom out (Win+-)", "Уменьшить (Win+-)"),
    ("系统电源", (2, 129, 0, 0), "system", "Power", "Питание"),
    ("系统睡眠", (2, 130, 0, 0), "system", "Sleep", "Сон"),
    ("电脑唤醒", (2, 131, 0, 0), "system", "Wake", "Пробуждение"),
    ("fn", (10, 1, 0, 0), "layer", "Fn", "Fn"),
    ("r_FN", (10, 1, 1, 0), "layer", "Right Fn", "Правый Fn"),
    ("profile+", (8, 0, 1, 0), "layer", "Next profile", "Следующий профиль"),
    ("profile-", (8, 0, 2, 0), "layer", "Previous profile", "Предыдущий профиль"),
    ("profile_loop", (8, 0, 3, 0), "layer", "Cycle profiles", "Профили по кругу"),
    ("程序打开1", (6, 128, 0, 1), "launch", "Launch 1", "Запуск 1"),
    ("程序打开2", (6, 128, 0, 2), "launch", "Launch 2", "Запуск 2"),
    ("程序打开3", (6, 128, 0, 3), "launch", "Launch 3", "Запуск 3"),
]

GAMEPAD = [
    ("XLEFT", (21, 1, 1, 0), "axis", "X axis left", "Ось X влево"),
    ("XRIGHT", (21, 1, 0, 0), "axis", "X axis right", "Ось X вправо"),
    ("YUP", (21, 1, 2, 0), "axis", "Y axis up", "Ось Y вверх"),
    ("YDOWN", (21, 1, 3, 0), "axis", "Y axis down", "Ось Y вниз"),
    ("ZFORWARD", (21, 1, 4, 0), "axis", "Z axis forward", "Ось Z вперёд"),
    ("ZBACKWARD", (21, 1, 5, 0), "axis", "Z axis backward", "Ось Z назад"),
    ("XRP", (21, 1, 7, 0), "axis", "X rotation left", "Вращение X влево"),
    ("XRN", (21, 1, 6, 0), "axis", "X rotation right", "Вращение X вправо"),
    ("YRP", (21, 1, 8, 0), "axis", "Y rotation up", "Вращение Y вверх"),
    ("YRN", (21, 1, 9, 0), "axis", "Y rotation down", "Вращение Y вниз"),
    ("ZRP", (21, 1, 10, 0), "axis", "Z rotation forward", "Вращение Z вперёд"),
    ("ZRN", (21, 1, 11, 0), "axis", "Z rotation backward", "Вращение Z назад"),
    ("TH", (21, 2, 0, 0), "sim", "Throttle", "Газ (Throttle)"),
    ("Elevator", (21, 2, 1, 0), "sim", "Elevator", "Руль высоты"),
    ("Accelerator", (21, 2, 2, 0), "sim", "Accelerator", "Акселератор"),
    ("Rudder", (21, 2, 3, 0), "sim", "Rudder", "Руль направления"),
    ("Trigger", (21, 2, 4, 0), "sim", "Trigger", "Триггер"),
    ("UP", (21, 3, 0, 0), "dpad", "D-pad up", "D-pad вверх"),
    ("DOWN", (21, 3, 1, 0), "dpad", "D-pad down", "D-pad вниз"),
    ("LEFT", (21, 3, 2, 0), "dpad", "D-pad left", "D-pad влево"),
    ("RIGHT", (21, 3, 3, 0), "dpad", "D-pad right", "D-pad вправо"),
] + [("Dirbut%d" % (i + 1), (21, 0, i, 0), "button", "Button %d" % (i + 1), "Кнопка %d" % (i + 1))
     for i in range(12)]

# Mouse key number in the official app -> bytes
MOUSE = {-1000: (1, 0, 240, 0), -999: (1, 0, 241, 0), -998: (1, 0, 242, 0), -997: (1, 0, 244, 0),
         -996: (1, 0, 243, 0), -988: (1, 0, 245, 1), -987: (1, 0, 245, 255), -986: (1, 0, 246, 251),
         -985: (1, 0, 246, 5), -984: (1, 0, 247, 251), -983: (1, 0, 247, 5)}
MODIFIERS = {"none": 0, "alt": 226, "ctrl": 224, "shift": 225, "win": 227}

_FN_BY_NAME = {f[0]: f[1] for f in FUNCTIONS}
_FN_BY_BYTES = {f[1]: f[0] for f in FUNCTIONS}
_PAD_BY_NAME = {f[0]: f[1] for f in GAMEPAD}
_PAD_BY_BYTES = {f[1]: f[0] for f in GAMEPAD}
_MACRO_KINDS = ["repeat_times", "on_off", "touch_repeat"]


def _macro_events(events, to_app):
    """Our mouse button numbers are 0..4 (code - 0xF0), the official app uses its enum."""
    out = []
    for e in events:
        if e["type"] == "mouse_button":
            value = next((n for n, c in MOUSE.items() if c == (1, 0, 0xF0 + e["value"], 0)), None) if to_app \
                else MOUSE.get(int(e["value"]), (0, 0, 0xF0))[2] - 0xF0
            e = dict(e, value=value)
        out.append(e)
    return out


def original_of(matrix, index):
    """(original, index) pair which the official app uses to name a physical key."""
    cell = matrix[index]
    dup = sum(1 for c in matrix[:index] if c == cell)
    plain = cell[0] == 0 and cell[1] == 0 and cell[3] == 0
    original = cell[2] if plain else int.from_bytes(bytes(cell), "big")
    return original, dup


def index_of(matrix, original, dup=None):
    cell = tuple(int(original).to_bytes(4, "big")) if original > 255 else (0, 0, original, 0)
    hits = [i for i, c in enumerate(matrix) if tuple(c) == cell]
    dup = dup or 0
    return hits[dup] if dup < len(hits) else None


def to_official(matrix, layer, macros=None, base=None):
    """Key values of a layer -> the official app's `value` list (only keys that differ from `base`)."""
    out = []
    for i, v in enumerate(layer):
        v = tuple(v)
        if v == tuple((base or matrix)[i]):
            continue
        original, dup = original_of(matrix, i)
        item = {"original": original}
        if dup:
            item["index"] = dup
        if v in ((0, 0, 0, 0), (0, 0, 3, 0)):
            item["type"] = "forbidden"
        elif v in _FN_BY_BYTES:
            item.update(type="ConfigFunction", key=_FN_BY_BYTES[v])
        elif v[0] == 0 and v[1] in MODIFIERS.values():
            item.update(type="combo", key=v[2], key2=v[3],
                        skey=next(n for n, c in MODIFIERS.items() if c == v[1]))
        elif v in MOUSE.values():
            item.update(type="ConfigMouse", key=next(n for n, c in MOUSE.items() if c == v))
        elif v in _PAD_BY_BYTES:
            item.update(type="ConfigGamepad", key=_PAD_BY_BYTES[v])
        elif v[0] == 9 and v[1] < 3:
            macro = (macros or {}).get(v[2], {"repeat": 1, "events": []})
            item.update(type="ConfigMacro", macroType=_MACRO_KINDS[v[1]], macroIndex=v[2],
                        macro=_macro_events(macro["events"], True), repeatCount=macro["repeat"])
        else:
            item.update(type="ConfigUnknown", value=list(v))
        out.append(item)
    return out


def from_official(matrix, items):
    """Official `value` list -> ({index: bytes}, {macro number: macro}, [skipped items])."""
    keys, macros, skipped = {}, {}, []
    for item in items:
        i = index_of(matrix, item.get("original", 0), item.get("index"))
        kind, v = item.get("type"), None
        if kind == "forbidden":
            v = (0, 0, 0, 0)
        elif kind == "combo":
            k = item["key"]
            v = (0, MODIFIERS.get(item.get("skey", "none"), 0), k, item.get("key2") or 0) if k < 256 \
                else tuple(int(k).to_bytes(4, "big"))
        elif kind == "ConfigFunction":
            v = _FN_BY_NAME.get(item.get("key"))
        elif kind == "ConfigMouse":
            v = MOUSE.get(int(item.get("key", 0)))
        elif kind == "ConfigGamepad":
            v = _PAD_BY_NAME.get(item.get("key"))
        elif kind == "ConfigUnknown":
            v = tuple(item["value"])
        elif kind == "ConfigMacro" and item.get("macroIndex") is not None:
            n = item["macroIndex"]
            v = (9, _MACRO_KINDS.index(item.get("macroType", "repeat_times")), n, 0)
            macros[n] = {"repeat": item.get("repeatCount", 1), "events": _macro_events(item.get("macro", []), False)}
        if i is None or v is None:
            skipped.append(item)
        else:
            keys[i] = v
    return keys, macros, skipped
