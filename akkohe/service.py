"""Connection management, saved settings and the operations exposed to the web page."""
import inspect
import json
import os
import queue
import re
import socket
import subprocess
import sys
import threading
import time
import zlib

from . import keycodes, protocol
from .hid_common import HidError
from .protocol import FN_LAYERS, KEYS, LAYERS_PER_PROFILE, Keyboard

if sys.platform == "win32":
    from . import hid_windows as hid
elif sys.platform.startswith("linux"):
    from . import hid_linux as hid
else:
    hid = None

DEFAULT_TRAVEL = {"option": "normal", "fire": False, "travel": 18, "liftTravel": 18, "firePressTravel": 2,
                  "fireLiftTravel": 2, "deadZoneTravel": 3.7}
SLOTS = {"dks": 4, "mt": 2, "tgl_hold": 1, "tgl_dots": 1}
TRAVEL_FIELDS = ("option", "fire", "travel", "liftTravel", "firePressTravel", "fireLiftTravel", "deadZoneTravel",
                 "dynamicTravel", "triggerModes", "mt_time")
STREAM_LIMIT = 120  # seconds; the keyboard does not type while streaming


def config_dir():
    if os.environ.get("AKKOHE_HOME"):
        return os.environ["AKKOHE_HOME"]
    if sys.platform == "win32":
        return os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "akkohe")
    return os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "akkohe")


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def is_fn_key(value):
    return list(value[:2]) == [0x0A, 1]


def api(fn):
    fn.is_api = True
    return fn


class Service:
    def __init__(self, simulator=None, home=None):
        self.home = home or config_dir()
        self.simulator = simulator
        self.kb = self.reader = self.state = None
        self.travel = {}
        self.error = "Keyboard not found"
        self.lock = threading.RLock()
        self.listeners = []
        self.stop_event = threading.Event()
        self.stream_until = 0
        self.calibrating = False
        self.settings = load_json(self._path("settings.json"), {"launch": ["", "", ""]})

    def _path(self, *parts):
        return os.path.join(self.home, *parts)

    # ---- connection

    def start(self):
        threading.Thread(target=self._watch, daemon=True).start()

    def stop(self):
        self.stop_event.set()
        with self.lock:
            try:
                if self.kb and self.stream_until:
                    self.kb.stream_travel(False)
                if self.kb and self.calibrating:
                    self.kb.calibrate_max(False)
            except HidError:
                pass
            self._disconnect("Stopped")

    def _watch(self):
        while not self.stop_event.is_set():
            try:
                if not self.kb:
                    self.connect()
                elif self.reader:
                    self._read_events()
                    continue
            except Exception as e:  # this thread must survive: it is the only one that reconnects
                self._disconnect(str(e) or type(e).__name__)
            self.stop_event.wait(1.5)

    def connect(self):
        with self.lock:
            if self.stop_event.is_set():
                return
            if self.simulator:
                device, usb, inputs = self.simulator, 0x0103, None
            else:
                if not hid:
                    raise HidError("This system is not supported")
                infos = hid.enumerate_devices(protocol.VENDOR_ID)
                found = [i for i in infos if i.usage_page == 0xFFFF and i.usage == 2 and i.feature_len == 65]
                if not found:
                    raise HidError("Keyboard not found")
                device, usb = hid.FeatureDevice(found[0]), found[0].version
                inputs = next((i for i in infos if i.usage_page == 0xFFFF and i.usage == 1
                               and i.product_id == found[0].product_id), None)
            try:
                kb = Keyboard(device, usb, *((0, 0) if self.simulator else ()))
                if not kb.model:
                    raise HidError("Unsupported keyboard model, ID %d" % kb.device_id)
                self.kb = kb
                self.state = self._load()
                self._auto_backup()
                self.reader = hid.InputReader(inputs) if inputs else None
                kb.has_events = self.reader is not None
            except Exception:
                self.kb = self.state = None
                device.close()
                raise
            self.error = None
        self.emit("connected")

    def _disconnect(self, reason):
        with self.lock:
            changed = self.kb is not None or self.error != reason
            for x in (self.reader, self.kb and self.kb.dev):
                if x:
                    x.close()
            self.kb = self.reader = self.state = None
            self.stream_until, self.calibrating, self.error = 0, False, reason
        if changed:
            self.emit("disconnected", reason=reason)

    def _load(self):
        kb = self.kb
        s = {
            "profile": kb.get_profile(),
            "layers": [list(map(list, kb.get_layer(i))) for i in range(kb.layers)],
            "fn": [list(map(list, kb.get_layer(i, True))) for i in range(FN_LAYERS)],
            "colors": kb.get_colors(), "mode": kb.get_mode(), "fast": kb.get_fast(),
            "macros": {},
        }
        for layer in s["layers"] + s["fn"]:
            for v in layer:
                if v[0] == 9 and v[2] < protocol.MACROS and v[2] not in s["macros"]:
                    s["macros"][v[2]] = kb.get_macro(v[2])
        s.update(self._load_small())
        self.travel = load_json(self._path("travel-%d.json" % kb.device_id), {})
        for p in range(0, kb.layers, LAYERS_PER_PROFILE):
            self.travel.setdefault(str(p), {"all": None, "keys": {}, "curve": None})
        self._sync_travel(s["profile"])
        return s

    def _load_small(self):
        kb = self.kb
        return {"rate": kb.get_rate(), "options": kb.get_options(), "light": kb.get_light()}

    def _sync_travel(self, profile):
        real = self.kb.read_travel()
        if real:
            self.travel[str(profile)]["keys"] = {str(k): v for k, v in real.items()}

    # ---- events

    def emit(self, kind, **data):
        for q in list(self.listeners):
            q.put(dict(data, type=kind))

    def subscribe(self):
        q = queue.Queue()
        self.listeners.append(q)
        return q

    def unsubscribe(self, q):
        self.listeners.remove(q)
        if not self.listeners:
            self._stop_stream()

    def _stop_stream(self):
        with self.lock:
            if self.stream_until and self.kb:
                self.stream_until = 0
                self.kb.stream_travel(False)
                self.emit("stream", on=False)

    def _read_events(self):
        data = self.reader.read(300)
        if self.stream_until and time.time() > self.stream_until:
            self._stop_stream()
        if data and len(data) >= 4:
            self.handle_report(data[1:4])

    def handle_report(self, r):
        if r[0] == 0x0F:
            if self.kb:
                self.kb.on_busy(bool(r[1]))
        elif r[0] == 0x1B:
            self.emit("travel", value=r[1])
        elif r[0] == 0x80 and r[2] in (1, 2, 3):
            self._launch(self.settings["launch"][r[2] - 1])
        elif r[0] in (0x01, 0x0D, 0x1D) or 0x02 <= r[0] <= 0x07:
            threading.Thread(target=self._refresh_after_event, args=(r[0],), daemon=True).start()

    def _refresh_after_event(self, code):
        time.sleep(0.5)
        try:
            with self.lock:
                if not self.kb:
                    return
                if code == 0x0D:
                    self._forget_travel()
                    self.state = self._load()
                else:
                    self.state.update(self._load_small(), profile=self.kb.get_profile(), mode=self.kb.get_mode())
            self.emit("changed")
        except HidError as e:
            self._disconnect(str(e))

    def _launch(self, target):
        if not target:
            return
        try:
            if sys.platform == "win32":
                os.startfile(target)
            else:
                program = "://" not in target and os.access(target, os.X_OK)
                subprocess.Popen([target] if program else ["xdg-open", target], start_new_session=True)
        except OSError as e:
            self.emit("notice", text=str(e))

    # ---- API

    def call(self, method, args):
        fn = getattr(self, method, None)
        if not getattr(fn, "is_api", False):
            raise ValueError("Unknown method")
        try:
            inspect.signature(fn).bind(**args)
        except TypeError as e:
            raise ValueError(str(e))
        with self.lock:
            if not self.kb:
                raise HidError(self.error or "Keyboard not found")
            try:
                return fn(**args)
            except protocol.ProtocolError:
                raise
            except HidError as e:
                self._disconnect(str(e))
                raise

    def snapshot(self):
        with self.lock:
            base = {"connected": bool(self.kb), "error": self.error, "demo": bool(self.simulator),
                    "officialApp": official_app_running(), "settings": self.settings, "home": self.home}
            if self.kb:
                kb = self.kb
                base.update(self.state, travel=self.travel, streaming=bool(self.stream_until),
                            calibrating=self.calibrating, device={
                                "id": kb.device_id, "name": kb.model["name"], "usb": "%X" % kb.usb_version,
                                "keyboard": "%X" % kb.version, "mled": "%X" % kb.mled_version,
                                "arrays": kb.has_arrays, "layers": kb.layers, "tested": kb.device_id == 1783},
                            keys=kb.model["keys"], matrix=kb.model["matrix"], fnDefault=kb.model["fn"],
                            foreign={p: self.foreign_keys(int(p)) for p in self.travel})
            return base

    @api
    def refresh(self):
        self.state = self._load()

    @api
    def set_profile(self, layer):
        self.kb.set_profile(layer)
        self.state["profile"] = layer
        self._sync_travel(layer)
        self.state.update(self._load_small())

    @api
    def set_keys(self, layer, values, fn=False):
        """values: {index: [4 bytes]}"""
        target = self.state["fn" if fn else "layers"]
        if layer not in range(len(target)):
            raise ValueError("Bad layer")
        clean = {int(i): [int(x) for x in v] for i, v in values.items()}
        if any(i not in range(KEYS) or len(v) != 4 or not all(0 <= x <= 255 for x in v) for i, v in clean.items()):
            raise ValueError("Bad key value")
        for index, v in clean.items():
            old = target[layer][index]
            if v != old:
                self.kb.set_key(layer, index, v, fn)
                target[layer][index] = v
                known = None if fn else self.travel.get(str(layer), {}).get("keys", {}).get(str(index))
                if known and known["option"] == "mt" and is_fn_key(v) != is_fn_key(old):
                    self._write_key_travel(layer, index, known)

    @api
    def set_rate(self, code):
        self.kb.set_rate(code)
        self.state["rate"] = self.kb.get_rate()

    @api
    def set_option(self, name, on):
        self.kb.set_option(name, on)
        self.state["options"] = self.kb.get_options()

    @api
    def set_light(self, light):
        self.kb.set_light(light)
        self.state["light"] = self.kb.get_light()

    @api
    def set_colors(self, colors):
        self.kb.set_colors(colors)
        self.state["colors"] = colors

    @api
    def music(self, levels):
        self.kb.set_music(levels)

    @api
    def screen_color(self, rgb):
        self.kb.set_screen_color(rgb)

    @api
    def get_macro(self, number):
        return self.kb.get_macro(number)

    @api
    def set_macro(self, number, repeat, events):
        self.kb.set_macro(number, repeat, events)
        self.state["macros"][number] = self.kb.get_macro(number)

    # ---- travel

    def _save_travel(self):
        save_json(self._path("travel-%d.json" % self.kb.device_id), self.travel)

    def _write_key_travel(self, profile, index, spec):
        """Write the settings of one key, with a workaround for a firmware bug.

        While Fn is on, the firmware handles every key as an ordinary one and forgets its Mod-Tap state, even for the
        key that holds Fn. If that key releases Fn before it is fully up, the rest of the way counts as a new tap.
        With both points at 0.1 mm Fn stays on until the key is fully up. Mod-Tap itself does not use these points.
        The saved settings keep the user's values. Details: section 14 of the protocol document.
        """
        if spec["option"] == "mt" and is_fn_key(self.state["layers"][profile][index]):
            spec = dict(spec, travel=0, liftTravel=0)
        self.kb.write_travel(profile, index, spec)

    def _forget_travel(self):
        for t in self.travel.values():
            t.update(all=None, keys={}, curve=None)
        self._save_travel()

    def foreign_keys(self, profile):
        """Keys with a second action that was set outside of this app (old firmware cannot tell which mode)."""
        known, layers = self.travel[str(profile)]["keys"], self.state["layers"]
        return [k[0] for k in self.kb.model["keys"] if str(k[0]) not in known
                and any(any(layers[profile + n][k[0]]) for n in range(1, LAYERS_PER_PROFILE))]

    @api
    def set_travel(self, profile, spec, indices=None, actions=None):
        """Travel settings for some keys, or for all of them when indices is None.

        actions: key values for DKS (4), Mod-Tap (hold, tap) and Toggle (1). Slot i lives in
        layer profile + i at the same key index. Returns the keys that were left untouched.
        """
        t, option = self.travel[str(profile)], spec["option"]
        numbers = [k[0] for k in self.kb.model["keys"]]
        if indices is None:
            if option != "normal":
                raise ValueError("Only the normal mode can be applied to all keys")
            foreign = self.foreign_keys(profile)
            special = {k: dict(v, fire=spec["fire"]) for k, v in t["keys"].items() if v["option"] != "normal"}
            if foreign:
                # A write to all keys would silently cancel their Mod-Tap or DKS mode.
                for i in numbers:
                    if i not in foreign and str(i) not in special:
                        self.kb.write_travel(profile, i, spec)
            else:
                self.kb.write_travel(profile, None, spec)
            for k, v in special.items():
                if spec["fire"]:
                    v.update(firePressTravel=spec["firePressTravel"], fireLiftTravel=spec["fireLiftTravel"])
                if v["option"] != "snap":
                    self._write_key_travel(profile, int(k), v)
            t.update(all=spec, keys=special)
            self._save_travel()
            return foreign
        slots = SLOTS.get(option, 0)
        if any(i not in numbers for i in indices):
            raise ValueError("Unknown key")
        if actions is not None and len(actions) != slots:
            raise ValueError("This mode needs %d actions" % slots)
        protocol.encode_travel(profile, 0, spec)  # check the values before the first write
        for i in indices:
            for slot in range(LAYERS_PER_PROFILE):
                if slot < slots and actions is not None:
                    self.set_keys(profile + slot, {i: actions[slot]})
                elif slot >= max(slots, 1):
                    self.set_keys(profile + slot, {i: [0, 0, 0, 0]})
            self._write_key_travel(profile, i, spec)
            t["keys"][str(i)] = dict(spec)
        self._save_travel()
        return []

    @api
    def reset_travel(self, profile, indices):
        """Return keys to the common settings."""
        common = self.travel[str(profile)]["all"] or DEFAULT_TRAVEL
        self.set_travel(profile, common, indices)
        for i in indices:
            self.travel[str(profile)]["keys"].pop(str(i), None)
        self._save_travel()

    @api
    def set_curve(self, profile, depth, analog):
        spec = {"option": "gamepadKey", "depth": depth, "analog": analog}
        self.kb.write_travel(profile, None, spec)
        self.travel[str(profile)]["curve"] = spec
        self._save_travel()

    @api
    def set_mode(self, mode, keyboardDisable=False, gamepadEnable=False):
        self.kb.set_mode(mode, keyboardDisable, gamepadEnable)
        self.state["mode"] = self.kb.get_mode()

    @api
    def set_fast(self, pairs):
        self.kb.set_fast(pairs)
        self.state["fast"] = self.kb.get_fast()

    @api
    def set_snap(self, profile, first, second, on=True):
        if profile != self.state["profile"]:
            raise ValueError("Switch to this profile first")
        self.kb.set_snap(first, second, on)
        self._sync_travel(profile)

    @api
    def stream(self, on):
        self.kb.stream_travel(on)
        self.stream_until = time.time() + STREAM_LIMIT if on else 0
        self.emit("stream", on=bool(on))

    @api
    def calibrate(self, step):
        if step == "start":
            self.kb.calibrate_zero()
            self.kb.calibrate_max(True)
            self.calibrating = True
        elif step == "finish":
            self.kb.calibrate_max(False)
            self.calibrating = False
        else:
            raise ValueError("Unknown step")

    @api
    def factory_reset(self):
        self.backup_now("before-reset")
        self.kb.factory_reset()
        self._forget_travel()
        self.state = self._load()

    @api
    def set_launch(self, targets):
        clean = [str(t).strip() for t in targets][:3]
        for t in clean:
            if t and not t.startswith(("http://", "https://")) and not os.path.isfile(t):
                raise ValueError("Not a file and not a web address: " + t)
        self.settings["launch"] = clean + [""] * (3 - len(clean))
        save_json(self._path("settings.json"), self.settings)

    # ---- backups

    @api
    def export_backup(self):
        s, kb = self.state, self.kb
        for layer in s["layers"] + s["fn"]:
            for v in layer:
                if v[0] == 9 and v[2] < protocol.MACROS and v[2] not in s["macros"]:
                    s["macros"][v[2]] = kb.get_macro(v[2])

        def packed(layer):
            return [bytes(v).hex() for v in layer]

        return {"format": "akkohe-backup", "version": 1, "device_id": kb.device_id,
                "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "layers": [packed(x) for x in s["layers"]], "fn": [packed(x) for x in s["fn"]],
                "colors": s["colors"], "light": s["light"], "mode": s["mode"], "fast": s["fast"],
                "profile": s["profile"],
                "profiles": {str(p): {"rate": kb.get_rate(p)["code"],
                                      "options": {k: v for k, v in kb.get_options(p).items() if k != "raw"}}
                             for p in range(0, kb.layers, LAYERS_PER_PROFILE)},
                "macros": {str(n): {"repeat": m["repeat"], "events": m["events"]}
                           for n, m in sorted(s["macros"].items())},
                "travel": self.travel}

    def backup_now(self, tag):
        name = "%d-%s-%s" % (self.kb.device_id, time.strftime("%Y%m%d-%H%M%S"), tag)
        path, n = self._path("backups", name + ".json"), 1
        while os.path.exists(path):
            n += 1
            path = self._path("backups", "%s-%d.json" % (name, n))
        save_json(path, self.export_backup())
        return path

    def _auto_backup(self):
        """Keep one automatic copy for every distinct keyboard state seen at connection."""
        if self.simulator:
            return
        names = [n for n in self.list_backups() if n.startswith("%d-" % self.kb.device_id)]
        old = load_json(self._path("backups", names[0]), {}) if names else {}
        new = json.loads(json.dumps(self.export_backup()))
        if {**old, "created": 0} != {**new, "created": 0}:
            self.backup_now("auto")

    @api
    def list_backups(self):
        try:
            names = os.listdir(self._path("backups"))
        except OSError:
            return []
        return sorted((n for n in names if re.fullmatch(r"\d+-\d{8}-\d{6}-[\w-]+\.json", n)), reverse=True)

    @api
    def restore_file(self, name):
        if name not in self.list_backups():
            raise ValueError("No such backup")
        return self.restore(load_json(self._path("backups", name), {}))

    @api
    def restore(self, data):
        """Write only what differs from the keyboard."""
        if not isinstance(data, dict) or data.get("device_id", self.kb.device_id) != self.kb.device_id:
            raise ValueError("This backup is for another keyboard model")
        layers, fn = data.get("layers"), data.get("fn")
        if isinstance(data.get("base"), dict):  # format of the first backup script
            layers = [data["base"][str(i)] for i in range(len(data["base"]))]
            fn = [data["fn"][str(i)] for i in range(len(data["fn"]))]

        def unpack(v):
            return list(bytes.fromhex(v)) if isinstance(v, str) else list(v)

        layers, fn = [[[unpack(v) for v in x] for x in group] for group in (layers or [], fn or [])]
        if len(layers) != self.kb.layers or len(fn) != FN_LAYERS or \
                any(len(x) != KEYS or any(len(v) != 4 for v in x) for x in layers + fn):
            raise ValueError("The backup file is damaged")
        self.backup_now("before-restore")
        for n, m in data.get("macros", {}).items():
            now = self.kb.get_macro(int(n))
            if (now["repeat"], now["events"]) != (m["repeat"], m["events"]):
                self.set_macro(int(n), m["repeat"], m["events"])
        for group, is_fn in ((layers, False), (fn, True)):
            for i, layer in enumerate(group):
                self.set_keys(i, dict(enumerate(layer)), is_fn)
        if "colors" in data and data["colors"] != self.state["colors"]:
            self.set_colors(data["colors"])
        if "fast" in data and data["fast"] != self.state["fast"]:
            self.set_fast(data["fast"])
        rate_failed = False
        for p, x in data.get("profiles", {}).items():
            if x["rate"] != self.kb.get_rate(int(p))["code"]:
                try:
                    self.kb.set_rate(x["rate"], int(p))
                except protocol.ProtocolError:
                    rate_failed = True  # firmware 100 ignores the rate of an inactive profile
            now = self.kb.get_options(int(p))
            for name, on in x["options"].items():
                if now[name] != on:
                    self.kb.set_option(name, on, int(p))
        for p, t in data.get("travel", {}).items():
            # These settings cannot be compared with the keyboard, so they are always written.
            self.travel[p].update(keys={i: s for i, s in t["keys"].items() if s["option"] != "snap"})
            if t["all"]:
                normal = {i: s for i, s in self.travel[p]["keys"].items() if s["option"] == "normal"}
                self.set_travel(int(p), t["all"])
                self.travel[p]["keys"].update(normal)
            for i, spec in t["keys"].items():
                if spec["option"] != "snap":
                    self._write_key_travel(int(p), int(i), spec)
                    self.travel[p]["keys"][i] = spec
            if t["curve"]:
                self.set_curve(int(p), t["curve"]["depth"], t["curve"]["analog"])
        self._save_travel()
        if data.get("mode", {}).get("mode"):
            self.set_mode(**data["mode"])
        if "light" in data and data["light"] != self.state["light"]:
            self.set_light(data["light"])
        if "profile" in data and data["profile"] != self.state["profile"]:
            self.set_profile(data["profile"])
        active = str(self.state["profile"])
        skipped = 0
        for p, t in data.get("travel", {}).items():
            pairs = {tuple(sorted((int(i), s["bind"]))) for i, s in t["keys"].items() if s["option"] == "snap"}
            skipped += self._write_snaps(pairs if p == active else ()) + (len(pairs) if p != active else 0)
        self.state = self._load()
        return {"skipped": skipped, "rateFailed": rate_failed}

    def _write_snaps(self, pairs):
        """Bind Snap pairs in the active profile. Returns how many this firmware cannot store."""
        if not self.kb.has_arrays:
            return len(pairs)
        for first, second in pairs:
            self.kb.set_snap(first, second)
        return 0

    # ---- configuration files of the official app

    def _official_base(self, layer, fn):
        if layer not in range(FN_LAYERS if fn else self.kb.layers):
            raise ValueError("Bad layer")
        if fn:
            return self.kb.model["fn"]
        return self.kb.model["matrix"] if layer % LAYERS_PER_PROFILE == 0 else [(0, 0, 0, 0)] * KEYS

    @api
    def export_official(self, layer, fn=False):
        matrix = self.kb.model["matrix"]

        def values(n):
            return keycodes.to_official(matrix, self.state["fn" if fn else "layers"][n], self.state["macros"],
                                        self._official_base(n, fn))

        out = {"name": self.kb.model["name"], "value": values(layer)}
        if fn or layer % LAYERS_PER_PROFILE:
            return out
        # The official app ignores this field; it keeps DKS and Mod-Tap actions together with the profile.
        out["subLayers"] = [values(layer + n) for n in range(1, LAYERS_PER_PROFILE)]
        t = self.travel[str(layer)]
        modes = [dict(t["all"], mode="normal", all=True, original=0)] if t["all"] else []
        for i, spec in t["keys"].items():
            original, dup = keycodes.original_of(matrix, int(i))
            spec = dict(spec, mode="normal", original=original)
            if dup:
                spec["index"] = dup
            if "bind" in spec:
                spec["bindKeyOriginal"] = keycodes.original_of(matrix, spec.pop("bind"))[0]
            modes.append(spec)
        if t["curve"]:
            modes.append(dict(t["curve"], mode="normal"))
        out["magnetismModes"] = modes
        return out

    @api
    def import_official(self, data, layer, fn=False):
        """Apply a configuration object of the official app. Keys it does not mention become default."""
        matrix = self.kb.model["matrix"]
        if not isinstance(data, dict) or not isinstance(data.get("value"), list):
            raise ValueError("This is not an Akko Cloud Driver configuration")
        parts = {layer: data["value"]}
        whole_profile = not fn and layer % LAYERS_PER_PROFILE == 0
        if whole_profile:
            parts.update({layer + 1 + n: v for n, v in enumerate((data.get("subLayers") or [])[:3])})
        parsed = {n: keycodes.from_official(matrix, items) for n, items in parts.items()}
        skipped = sum(len(p[2]) for p in parsed.values())
        self.backup_now("before-import")
        for _, macros, _ in parsed.values():
            for n, m in macros.items():
                self.set_macro(n, m["repeat"], m["events"])
        for n, (keys, _, _) in parsed.items():
            base = self._official_base(n, fn)
            self.set_keys(n, {i: keys.get(i, base[i]) for i in range(KEYS)}, fn)
        modes = data.get("magnetismModes") or [] if whole_profile else []
        snaps = set()
        for m in sorted(modes, key=lambda m: not m.get("all")):
            spec = {k: m[k] for k in TRAVEL_FIELDS if m.get(k) is not None}
            if m.get("option") == "gamepadKey":
                self.set_curve(layer, m["depth"], m["analog"])
            elif m.get("all"):
                self.set_travel(layer, dict(DEFAULT_TRAVEL, **spec))
            else:
                i = keycodes.index_of(matrix, m.get("original") or 0, m.get("index"))
                if m.get("option") == "snap" and i is not None:
                    other = keycodes.index_of(matrix, m.get("bindKeyOriginal") or 0)
                    if other is not None:
                        snaps.add(tuple(sorted((i, other))))
                        continue
                if i is None or m.get("option") == "snap" or m.get("mode", "normal") != "normal":
                    skipped += 1
                    continue
                self._write_key_travel(layer, i, spec)
                self.travel[str(layer)]["keys"][str(i)] = spec
        skipped += self._write_snaps(snaps) if layer == self.state["profile"] else len(snaps)
        self._sync_travel(self.state["profile"])
        self._save_travel()
        return {"skipped": skipped}


def parse_import(raw):
    """JSON text, or the raw-deflate JSON which the official app stores and shares."""
    for wbits in (None, -15, 15):
        try:
            text = raw if wbits is None else zlib.decompressobj(wbits).decompress(raw, 4 << 20)
            return json.loads(text.decode("utf-8-sig"))
        except (ValueError, zlib.error):
            continue
    raise ValueError("The file is not a configuration")


def official_app_running():
    """iot_driver from the official app listens on this port and talks to the same interface."""
    with socket.socket() as s:
        s.settimeout(0.15)
        return s.connect_ex(("127.0.0.1", 3814)) == 0
