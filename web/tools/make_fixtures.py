"""Write the expected results for the TypeScript tests by running the Python app.

    python3 tools/make_fixtures.py     (or: npm run fixtures)

The Python code is the reference. Every result here must be the same on every run, so there are no dates
and no `random` functions other than random(), whose sequence Python guarantees.
"""
import base64
import json
import os
import random
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", ".."))
from akkohe import keycodes as K, protocol as P  # noqa: E402
from akkohe.server import tables  # noqa: E402
from akkohe.service import DEFAULT_TRAVEL, Service, parse_import  # noqa: E402
from akkohe.simulator import SimulatedDevice  # noqa: E402

OUT = os.path.join(HERE, "..", "tests", "fixtures")
rng = random.Random(3061)


def pick(n):
    return int(rng.random() * n)


def plain(x):
    """The same view of the data that the web page gets through HTTP."""
    if isinstance(x, (bytes, bytearray)):
        return bytes(x).hex()
    if isinstance(x, dict):
        return {str(k): plain(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [plain(v) for v in x]
    return x


def attempt(fn, *args):
    try:
        return {"result": plain(fn(*args))}
    except P.ProtocolError as e:
        return {"error": str(e), "kind": "ProtocolError"}
    except ValueError as e:
        return {"error": str(e), "kind": "ValueError"}
    except (KeyError, TypeError, IndexError, AttributeError):
        return {"error": "", "kind": "other"}  # must fail too, but the message is Python's own


def save(name, groups):
    """One case per line, so that a difference is readable."""
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="\n") as f:
        f.write("{\n")
        for n, (group, cases) in enumerate(groups.items()):
            f.write('%s"%s": [\n' % (",\n" if n else "", group))
            f.write(",\n".join(json.dumps(c, ensure_ascii=False, separators=(",", ":")) for c in cases))
            f.write("\n]")
        f.write("\n}\n")


# ---------------------------------------------------------------- packets

def packets():
    out = {}
    raws = [(b"\x8f", 0), (b"\x89\x04\x07", 0), (bytes([7, 1, 4, 2, 8, 0, 255, 255]), 1), (b"\x0e\x01\x02\x03\xff", 2)]
    raws += [(bytes(pick(256) for _ in range(1 + pick(64))), pick(3)) for _ in range(40)]
    out["checksum"] = [{"packet": r.hex(), "mode": m, **attempt(P.add_checksum, r, m)} for r, m in raws]

    dks = {"option": "dks", "dynamicTravel": 7, "triggerModes": [2, 0, 1, 255]}
    curve = {"option": "gamepadKey", "depth": [1, 9, 30, 40], "analog": [20, 60, 195, 255]}
    specs = [(0, None, DEFAULT_TRAVEL), (4, 14, dict(DEFAULT_TRAVEL, fire=True)), (0, 3, dks), (0, None, curve),
             (4, 3, {"option": "mt", "fire": False, "mt_time": 20}), (0, 3, {"option": "mt"}),
             (0, 5, {"option": "tgl_hold"}), (0, 5, {"option": "tgl_dots", "fire": True}),
             (0, 1, {"option": "snap"}), (0, 1, dict(dks, triggerModes=[1, 2])), (0, 1, dict(dks, dynamicTravel=1)),
             (0, 1, dict(curve, depth=[9, 1, 30, 40])), (0, 1, dict(curve, analog=[1, 2, 3])),
             (0, 1, dict(curve, depth=[0, 1, 2, 3])), (0, 1, {"option": "mt", "mt_time": 256})]
    specs += [(0, 1, dict(DEFAULT_TRAVEL, **bad)) for bad in (
        {"travel": 40}, {"travel": -1}, {"liftTravel": 40}, {"firePressTravel": 300}, {"fireLiftTravel": 41},
        {"deadZoneTravel": 99}, {"deadZoneTravel": 0})]
    specs += [(0, 1, dict(DEFAULT_TRAVEL, deadZoneTravel=n / 10)) for n in range(1, 41)]
    out["travel"] = [{"profile": p, "index": i, "spec": s, **attempt(P.encode_travel, p, i, s)} for p, i, s in specs]

    lights = [{"code": c, "speed": s, "value": v, "option": o, "rgb": rgb, "dazzle": d}
              for c in P.LIGHTS for s, v, o, rgb, d in ((3, 4, 1, 0x123456, False), (0, 0, 0, 0xFFFFFF, True))]
    lights += [{"code": 1}, {"code": 99}, {"code": 1, "speed": 5}, {"code": 1, "value": -1}, {"code": 1, "option": 16}]
    out["encodeLight"] = [{"light": x, **attempt(P.encode_light, x)} for x in lights]
    answers = [b"\x87" + bytes([c, pick(6), pick(6), low, pick(256), pick(256), pick(256)])
               for c in list(P.LIGHTS) + [30] for low in (0, 4, 7, 8, 0x17)]
    out["decodeLight"] = [{"raw": r.hex(), **attempt(P.decode_light, r)} for r in answers]

    def event():
        n = pick(5)
        if n == 0:
            return {"type": "mouse_move", "dx": pick(255) - 127, "dy": pick(255) - 127}
        if n == 1:
            return {"type": "mouse_button", "action": ["down", "up"][pick(2)], "value": pick(5)}
        if n == 2:
            return {"type": "delay", "value": [1, 127, 128, 5000, 65535, 70000][pick(6)]}
        return {"type": "keyboard", "action": ["down", "up"][pick(2)], "value": 4 + pick(0xE4)}

    macros = [(1, []), (3, [{"type": "delay", "value": 5}]), (1, [{"type": "keyboard", "action": "down", "value": 3}]),
              (1, [{"type": "keyboard", "action": "down", "value": 4}] * 70)]
    macros += [(pick(65536), [event() for _ in range(pick(30))]) for _ in range(60)]
    out["encodeMacro"] = [{"repeat": r, "events": e, **attempt(P.encode_macro, r, e)} for r, e in macros]
    raws = [bytes.fromhex(c["result"]).ljust(256, b"\0") for c in out["encodeMacro"] if "result" in c]
    raws += [bytes.fromhex("0100e3d8e3132c32").ljust(256, b"\0"), bytes(256), b"\xff" * 256]
    raws += [bytes(pick(256) for _ in range(256)) for _ in range(20)]
    out["decodeMacro"] = [{"raw": r.hex(), **attempt(P.decode_macro, r)} for r in raws]
    return out


# ---------------------------------------------------------------- key values and the official format

def key_values():
    matrix = P.model_for(1783)["matrix"]
    values = [f[1] for f in K.FUNCTIONS + K.GAMEPAD] + list(K.MOUSE.values())
    values += [(0, 0, 0, 0), (0, 0, 3, 0), (0, 0, 82, 0), (0, 224, 6, 0), (0, 225, 6, 7), (0, 5, 6, 0), (10, 24, 9, 0),
               (9, 0, 2, 0), (9, 1, 3, 0), (9, 2, 4, 0), (9, 3, 4, 0), (255, 255, 255, 255)]
    macros = {2: {"repeat": 3, "events": [{"type": "mouse_button", "action": "down", "value": n} for n in range(5)]},
              3: {"repeat": 1, "events": [{"type": "keyboard", "action": "down", "value": 4}, {"type": "delay", "value": 9}]}}
    layers = []
    for start in range(0, len(values), 50):  # every value gets a key that exists
        layer = list(matrix)
        for k, v in zip(P.MODELS[1783]["keys"], values[start:start + 50]):
            layer[k[0]] = v
        layers.append(layer)
    layers.append([(0, 0, 0, 0)] * P.KEYS)
    out = {"tables": [plain(tables())], "original": [], "index": [], "toOfficial": [], "fromOfficial": []}
    for d in P.MODELS:
        m = P.model_for(d)["matrix"]
        pairs = [K.original_of(m, i) for i in range(P.KEYS)]
        out["original"].append({"device": d, "result": plain(pairs)})
        out["index"].append({"device": d, "result": [K.index_of(m, a, b) for a, b in pairs]})
    out["index"].append({"device": 1783, "pairs": [[9999, None], [41, 5], [41, None], [0, 0]],
                         "result": [K.index_of(matrix, a, b) for a, b in ((9999, None), (41, 5), (41, None), (0, 0))]})
    lists = []
    for layer in layers:
        for base in (None, [(0, 0, 0, 0)] * P.KEYS):
            r = K.to_official(matrix, layer, macros, base)
            lists.append(plain(r))
            out["toOfficial"].append({"layer": plain(layer), "blankBase": base is not None, "macros": plain(macros), "result": plain(r)})
    lists.append([{"original": 41, "type": "nonsense"}, {"original": 9999, "type": "forbidden"}, {"type": "forbidden"},
                  {"original": 41, "type": "ConfigFunction", "key": "?"}, {"original": 30, "type": "ConfigMacro"},
                  {"original": 31, "type": "ConfigMacro", "macroIndex": 7}, {"original": 32, "type": "combo", "key": 5},
                  {"original": 33, "type": "combo", "key": 0x0A010000, "skey": "ctrl"},
                  {"original": 34, "type": "combo", "key": 4278190081, "skey": "none"}])
    for items in lists:
        keys, m, skipped = K.from_official(matrix, items)
        out["fromOfficial"].append({"items": items, "keys": plain(keys), "macros": plain(m), "skipped": plain(skipped)})
    return out


# ---------------------------------------------------------------- whole operations on the simulated keyboard

def strip(x):
    """Remove what differs between runs and between the two apps."""
    if isinstance(x, dict) and x.get("format") == "akkohe-backup":
        return {k: v for k, v in x.items() if k != "created"}
    return x


def scenario(name, steps, device=1783, version=0x100, setup=()):
    """steps: (method, args). An argument {"$step": n} means the result of step n.

    JavaScript goes through numeric keys in ascending order, so `values` and `indices` must be ascending here.
    """
    sim = SimulatedDevice(device, version)
    for field, a, b, data in setup:
        getattr(sim, field)[a][b:b + len(data) // 2] = bytes.fromhex(data)
    s = Service(sim, tempfile.mkdtemp(prefix="akkohe-fixtures-"))
    s.connect()
    done, results = [], []
    for method, args in steps:
        sim.log.clear()
        real = {k: results[v["$step"]] if isinstance(v, dict) and "$step" in v else v for k, v in args.items()}
        r = attempt(s.call, method, json.loads(json.dumps(real)))
        results.append(json.loads(json.dumps(r.get("result"))))
        done.append({"method": method, "args": args, "log": [p.hex() for p in sim.log],
                     **({"result": strip(results[-1])} if "result" in r else r)})
    snap = plain(s.snapshot())
    final = {k: snap[k] for k in ("profile", "rate", "options", "light", "mode", "fast", "foreign", "calibrating", "streaming")}
    final["device"] = {k: v for k, v in snap["device"].items() if k != "usb"}
    final["backup"] = strip(plain(s.call("export_backup", {})))
    return {"name": name, "device": device, "version": version, "setup": [list(x) for x in setup], "steps": done, "final": final}


def scenarios():
    mt = {"option": "mt", "fire": False, "mt_time": 20}
    full_mt = dict(DEFAULT_TRAVEL, **mt)
    dks = {"option": "dks", "fire": False, "dynamicTravel": 7, "triggerModes": [1, 2, 3, 4]}
    ctrl, fn, tap, none = [0, 0, 224, 0], [10, 1, 0, 0], [0, 0, 57, 0], [0, 0, 0, 0]
    macro = {"number": 2, "repeat": 2, "events": [{"type": "keyboard", "action": "down", "value": 4}, {"type": "delay", "value": 30},
                                                  {"type": "keyboard", "action": "up", "value": 4}]}
    long_macro = {"number": 49, "repeat": 1, "events": [{"type": "keyboard", "action": "down", "value": 4 + n % 20} for n in range(60)]}
    light = {"code": 4, "speed": 3, "value": 2, "option": 2, "rgb": 0x102030, "dazzle": False}
    colors = [i * 1000 for i in range(P.KEYS)]
    fill = [
        ("set_colors", {"colors": colors}), ("set_macro", macro),
        ("set_keys", {"layer": 0, "values": {"9": [0, 224, 6, 0], "14": [9, 0, 2, 0], "20": [21, 1, 2, 0], "26": [1, 0, 240, 0]}}),
        ("set_keys", {"layer": 1, "fn": True, "values": {"14": [0, 0, 82, 0], "20": none}}),
        ("set_travel", {"profile": 0, "spec": dict(DEFAULT_TRAVEL, fire=True)}),
        ("set_travel", {"profile": 0, "indices": [3], "spec": full_mt, "actions": [fn, tap]}),
        ("set_travel", {"profile": 0, "indices": [14, 20], "spec": dks, "actions": [[0, 0, i, 0] for i in range(4, 8)]}),
        ("set_travel", {"profile": 0, "indices": [32], "spec": dict(DEFAULT_TRAVEL, travel=5)}),
        ("set_travel", {"profile": 4, "indices": [7], "spec": {"option": "tgl_dots", "fire": False}, "actions": [ctrl]}),
        ("set_curve", {"profile": 0, "depth": [1, 9, 30, 40], "analog": [20, 60, 195, 255]}),
        ("set_light", {"light": light}), ("set_rate", {"code": 4}), ("set_option", {"name": "winLock", "on": True}),
        ("set_fast", {"pairs": [{"on": True, "index": 9}, {"on": True, "index": 15}] + [{"on": False, "index": 0}] * 2}),
        ("set_mode", {"mode": "gaming", "keyboardDisable": True, "gamepadEnable": True}),
    ]
    n = len(fill)
    out = [
        scenario("simple settings", [
            ("set_rate", {"code": 4}), ("set_rate", {"code": 9}), ("set_option", {"name": "winLock", "on": True}),
            ("set_option", {"name": "ledOff", "on": True}), ("set_option", {"name": "winLock", "on": False}),
            ("set_option", {"name": "nope", "on": True}), ("set_mode", {"mode": "custom", "keyboardDisable": True}),
            ("set_mode", {"mode": "nope"}), ("set_fast", {"pairs": [{"on": True, "index": 9}] + [{"on": False, "index": 0}] * 3}),
            ("set_fast", {"pairs": []}), ("set_light", {"light": light}), ("set_light", {"light": {"code": 1, "speed": 9}}),
            ("set_colors", {"colors": colors}), ("set_colors", {"colors": [1]}), ("music", {"levels": [0, 5, 300, -4] * 9}),
            ("screen_color", {"rgb": 0x102030}), ("stream", {"on": True}), ("stream", {"on": False}), ("calibrate", {"step": "start"}),
            ("calibrate", {"step": "nope"}), ("calibrate", {"step": "finish"}), ("set_profile", {"layer": 4}),
            ("set_profile", {"layer": 3}), ("refresh", {})]),
        scenario("keys and macros", [
            ("set_keys", {"layer": 0, "values": {"14": [0, 0, 82, 0], "20": [10, 1, 0, 0]}}),
            ("set_keys", {"layer": 0, "values": {"14": [0, 0, 82, 0]}}), ("set_keys", {"layer": 8, "values": {}}),
            ("set_keys", {"layer": 0, "values": {"200": none}}), ("set_keys", {"layer": 0, "values": {"1": [0, 0, 256, 0]}}),
            ("set_keys", {"layer": 1, "fn": True, "values": {"14": [0, 0, 82, 0]}}), ("set_macro", macro), ("set_macro", long_macro),
            ("set_macro", {"number": 2, "repeat": 1, "events": []}), ("set_macro", dict(macro, number=50)),
            ("set_macro", dict(macro, events=macro["events"] * 60)), ("get_macro", {"number": 49}), ("get_macro", {"number": 5}),
            ("set_keys", {"layer": 4, "values": {"14": [9, 1, 49, 0]}}), ("refresh", {})]),
        scenario("travel, firmware 100", [
            ("set_travel", {"profile": 0, "indices": [3], "spec": full_mt, "actions": [ctrl, tap]}),
            ("set_travel", {"profile": 0, "indices": [3], "spec": full_mt, "actions": [fn, tap]}),
            ("set_travel", {"profile": 0, "spec": DEFAULT_TRAVEL}), ("set_travel", {"profile": 0, "spec": dict(DEFAULT_TRAVEL, fire=True, firePressTravel=5)}),
            ("set_keys", {"layer": 0, "values": {"3": ctrl}}), ("set_keys", {"layer": 0, "values": {"3": fn}}),
            ("set_travel", {"profile": 0, "spec": mt}), ("set_travel", {"profile": 0, "indices": [3], "spec": dict(mt, mt_time=999), "actions": [ctrl, tap]}),
            ("set_travel", {"profile": 0, "indices": [3], "spec": mt, "actions": [ctrl]}), ("set_travel", {"profile": 0, "indices": [0], "spec": DEFAULT_TRAVEL}),
            ("set_travel", {"profile": 4, "indices": [9], "spec": {"option": "tgl_hold", "fire": False}, "actions": [tap]}),
            ("set_snap", {"profile": 0, "first": 9, "second": 21}), ("set_snap", {"profile": 4, "first": 9, "second": 21}),
            ("reset_travel", {"profile": 0, "indices": [3]}), ("reset_travel", {"profile": 4, "indices": [9]})]),
        scenario("keys of another app", [
            ("set_travel", {"profile": 0, "spec": dict(DEFAULT_TRAVEL, fire=True)}), ("reset_travel", {"profile": 0, "indices": [3]}),
            ("set_travel", {"profile": 0, "spec": DEFAULT_TRAVEL})], setup=[("base", 1, 12, "00e32c00"), ("arrays", 7, 3, "03")]),
        scenario("travel, firmware 200", [
            ("set_travel", {"profile": 0, "indices": [14], "spec": dks, "actions": [[0, 0, i, 0] for i in range(4, 8)]}),
            ("set_snap", {"profile": 0, "first": 9, "second": 71}), ("set_snap", {"profile": 0, "first": 71, "second": 9, "on": False}),
            ("set_snap", {"profile": 0, "first": 9, "second": 71}), ("set_travel", {"profile": 0, "spec": dict(DEFAULT_TRAVEL, fire=True)}),
            ("export_backup", {}), ("export_official", {"layer": 0}), ("factory_reset", {}), ("restore", {"data": {"$step": 5}}),
            ("factory_reset", {}), ("import_official", {"data": {"$step": 6}, "layer": 0}), ("set_profile", {"layer": 4}),
            ("restore", {"data": {"$step": 5}})], version=0x200),
    ]
    for version in (0x100, 0x200):
        out.append(scenario("restore and official files, firmware %X" % version, fill + [
            ("export_backup", {}), ("export_official", {"layer": 0}), ("export_official", {"layer": 1}),
            ("export_official", {"layer": 1, "fn": True}), ("export_official", {"layer": 9}), ("factory_reset", {}),
            ("restore", {"data": {"$step": n}}), ("restore", {"data": {"$step": n}}), ("factory_reset", {}),
            ("import_official", {"data": {"$step": n + 1}, "layer": 0}), ("import_official", {"data": {"$step": n + 3}, "layer": 0, "fn": True}),
            ("import_official", {"data": {"$step": n + 1}, "layer": 4}), ("import_official", {"data": {"value": 1}, "layer": 0}),
            ("import_official", {"data": {"value": [{"original": 9999, "type": "forbidden"}]}, "layer": 1}),
            ("restore", {"data": {"device_id": 1}}), ("restore", {"data": {"layers": []}}), ("restore", {"data": []})], version=version))
    blank = ["00000000"] * P.KEYS
    old = {"base": {str(i): blank for i in range(8)}, "fn": {str(i): [[10, 1, 0, 0]] * P.KEYS for i in range(2)}}
    out.append(scenario("backup of the first script", [("restore", {"data": old})]))
    out += [scenario("model %d" % d, [("set_keys", {"layer": 0, "values": {"14": [0, 0, 82, 0]}}), ("export_official", {"layer": 0})], device=d)
            for d in P.MODELS]
    return out


# Not compressed here: zlib and zlib-ng give different bytes for the same text.
FILES = {
    "plain": "eyJuYW1lIjogItGC0LXRgdGCIiwgInZhbHVlIjogW119",
    "with BOM": "77u/eyJuYW1lIjogItGC0LXRgdGCIiwgInZhbHVlIjogW119",
    "raw deflate": "q1bKS8xNVbJSULrYdGHrxcaLTUo6CkpliTmlIMHo2FoA",
    "zlib": "eJyrVspLzE1VslJQuth0YevFxotNSjoKSmWJOaUgwejYWgDfPwy4",
    "not JSON": "aGVsbG8=",
    "empty": "",
}


def files():
    return [{"name": n, "base64": data, **attempt(parse_import, base64.b64decode(data))} for n, data in FILES.items()]


if __name__ == "__main__":
    save("packets.json", packets())
    save("keycodes.json", key_values())
    save("scenarios.json", {"scenarios": scenarios(), "files": files()})
