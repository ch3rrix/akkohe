"""Akko 3061S HE configuration protocol (see docs/akko-3061s-he-protocol.md)."""
import json
import os
import threading
import time

from .hid_common import HidError

VENDOR_ID = 0x3151
KEYS = 128
FN_LAYERS = 2
LAYERS_PER_PROFILE = 4
MACROS = 50
MACRO_LIMIT = 248
# Codes the official app uses for this model. The keyboard may also report 0..2, whose meaning is not confirmed.
RATES = {3: 1000, 4: 500, 6: 250, 5: 125}
MODES = ["comfort", "sensitive", "gaming", "custom"]
OPTION_CODE = {"normal": 0, "dks": 2, "mt": 3, "tgl_hold": 4, "tgl_dots": 5, "gamepadKey": 6, "snap": 7}
LIGHTS = {
    0: "LightOff", 1: "LightAlwaysOn", 2: "LightBreath", 3: "LightNeon", 4: "LightWave", 5: "LightRipple",
    6: "LightRaindrop", 7: "LightSnake", 8: "LightPressAction", 9: "LightConverage", 10: "LightSineWave",
    11: "LightKaleidoscope", 12: "LightLineWave", 13: "LightUserPicture", 14: "LightLaser",
    15: "LightCircleWave", 16: "LightDazzing", 17: "LightRainDown", 18: "LightMeteor",
    19: "LightPressActionOff", 20: "LightMusicFollow3", 21: "LightScreenColor", 22: "LightMusicFollow2",
    23: "LightTrain", 24: "LightFireWorks"}
LIGHT_OPTIONS = {4: ["right", "left", "down", "up"], 7: ["z", "return"], 11: ["out", "in"],
                 12: ["right", "left"], 15: ["anti-clockwise", "clockwise"],
                 20: ["upright", "separate", "intersect"], 22: ["upright", "separate", "intersect"],
                 24: ["right", "left"]}
PALETTE = {0: 0xFF0000, 1: 0x00FF00, 2: 0x0000FF, 3: 0xFF5500, 4: 0x7700FF, 5: 0xFFFF00, 6: 0xFFFFFF}
OPTION_BITS = {"winLock": 0, "wasdSwap": 3, "ledOff": 4}
# Travel fields that are stored as one byte per key: array type -> field
TRAVEL_ARRAYS = {0: "travel", 1: "liftTravel", 2: "firePressTravel", 3: "fireLiftTravel", 6: "deadZoneTravel"}

with open(os.path.join(os.path.dirname(__file__), "models.json"), encoding="utf-8") as _f:
    MODELS = {int(k): v for k, v in json.load(_f).items()}


class ProtocolError(HidError):
    pass


def cells(raw):
    return [tuple(raw[i:i + 4]) for i in range(0, KEYS * 4, 4)]


def model_for(device_id):
    m = MODELS.get(device_id)
    if not m:
        return None
    return dict(m, id=device_id, matrix=cells(bytes.fromhex(m["matrix"])), fn=cells(bytes.fromhex(m["fn"])))


def add_checksum(packet, mode=0):
    p = bytearray(packet.ljust(64, b"\0"))
    if len(p) != 64:
        raise ValueError("packet is longer than 64 bytes")
    if mode == 0:
        p[7] = ~sum(p[:7]) & 0xFF
    elif mode == 1:
        p[8] = ~sum(p[:8]) & 0xFF
    return bytes(p)


# ---------------------------------------------------------------- macros

def encode_macro(repeat, events):
    """Events: {"type": keyboard|mouse_button|mouse_move|delay, ...} as in the official app."""
    out = bytearray(int(repeat).to_bytes(2, "little"))
    i = 0
    while i < len(events):
        e = events[i]
        i += 1
        if e["type"] == "delay":
            continue  # a delay without an action before it means nothing to the firmware
        delay = 0
        while i < len(events) and events[i]["type"] == "delay":
            delay += int(events[i]["value"])
            i += 1
        delay = max(0, min(delay, 65535))
        short = delay if 1 <= delay <= 127 else 0
        if e["type"] == "mouse_move":
            # The app writes and reads the short delay differently here, so always use the long form.
            out += bytes([0xF9, 0, int(e["dx"]) & 0xFF, int(e["dy"]) & 0xFF]) + delay.to_bytes(2, "little")
            continue
        code = int(e["value"]) if e["type"] == "keyboard" else 0xF0 + int(e["value"])
        if not 4 <= code <= 0xF8:
            raise ValueError("Unsupported macro key code %d" % code)
        out += bytes([code, (0x80 if e["action"] == "down" else 0) | short])
        if not short:
            out += delay.to_bytes(2, "little")
    if len(out) > MACRO_LIMIT:
        raise ValueError("The macro takes %d bytes, the limit is %d" % (len(out), MACRO_LIMIT))
    return bytes(out)


def decode_macro(raw):
    repeat, i, events = int.from_bytes(raw[:2], "little"), 2, []
    while i + 2 <= len(raw) and any(raw[i:i + 4]):
        code, flags = raw[i], raw[i + 1]
        if code == 0xF9:
            signed = lambda b: b - 256 if b > 127 else b
            events.append({"type": "mouse_move", "dx": signed(raw[i + 2]), "dy": signed(raw[i + 3])})
            i += 4
            delay = flags >> 1
        elif code < 4 or code > 0xF8:
            break  # not a macro
        else:
            action = "down" if flags & 0x80 else "up"
            if code >= 0xF0:
                events.append({"type": "mouse_button", "action": action, "value": code - 0xF0})
            else:
                events.append({"type": "keyboard", "action": action, "value": code})
            i += 2
            delay = flags & 0x7F
        if not delay:
            delay = int.from_bytes(raw[i:i + 2], "little")
            i += 2
        if delay:
            events.append({"type": "delay", "value": delay})
    return {"repeat": repeat, "events": events}


# ---------------------------------------------------------------- lighting

def encode_light(light):
    code = int(light["code"])
    if code not in LIGHTS:
        raise ValueError("Unknown light effect")
    option, music = int(light.get("option") or 0), code in (20, 22)
    if music:
        low = 0 if light.get("dazzle") else 4
    elif code == 13:
        low = 0
    elif code in (0, 3, 21):
        low = 7
    else:
        low = 7 if light.get("dazzle") else 8
    rgb = int(light.get("rgb", 0xFFFFFF))
    if rgb == 0xFFFFFF:
        rgb = 0xFAFFFA  # the official app avoids pure white
    if code == 13:
        rgb = 0x00C8C8
    speed, value = int(light.get("speed", 0)), 4 if code == 21 else int(light.get("value", 0))
    if not (0 <= speed <= 4 and 0 <= value <= 4 and 0 <= option <= 15):
        raise ValueError("Speed and brightness must be 0..4")
    return bytes([7, code, 4 - speed, value, option << 4 | low]) + rgb.to_bytes(3, "big")


def decode_light(r):
    low, code = r[4] & 15, r[1]
    rgb = int.from_bytes(r[5:8], "big")
    if rgb == 0xFAFFFA:
        rgb = 0xFFFFFF
    if code in (20, 22):
        dazzle = low == 0
    else:
        dazzle = low == 7
        if low not in (7, 8) and code != 13:
            rgb = PALETTE.get(low, rgb)
    return {"code": code, "type": LIGHTS.get(code), "speed": max(0, min(4, 4 - r[2])), "value": min(r[3], 4),
            "option": r[4] >> 4, "rgb": rgb, "dazzle": dazzle}


# ---------------------------------------------------------------- travel

def _byte(value, name, low=0, high=255):
    v = int(round(value))
    if not low <= v <= high:
        raise ValueError("%s is out of range: %s" % (name, value))
    return v


def encode_dead_zone(mm):
    return _byte(mm * 10 - 1, "dead zone") if mm else 0


def encode_travel(profile, index, spec):
    """Packet 1A. Field names and units are those of the official app.

    travel, liftTravel: (mm - 0.1) * 10; firePressTravel, fireLiftTravel, dynamicTravel: mm * 10;
    deadZoneTravel: mm. `index` None means all keys.
    """
    option = spec["option"]
    if option == "snap":
        raise ValueError("Snap pairs are not written with this command")
    p = bytearray(64)
    p[0], p[1], p[2] = 0x1A, profile, 1
    p[3] = OPTION_CODE[option] | (0x80 if spec.get("fire") else 0)
    p[4] = _byte(spec.get("travel", 0), "travel", 0, 39)
    p[5] = 2 if option == "gamepadKey" else 1 if index is None else 0
    p[6] = index or 0
    p[8] = _byte(spec.get("liftTravel", 0), "liftTravel", 0, 39)
    p[9] = _byte(spec.get("firePressTravel", 0), "firePressTravel", 0, 40)
    p[10] = _byte(spec.get("fireLiftTravel", 0), "fireLiftTravel", 0, 40)
    if option == "dks":
        p[11] = _byte(spec["dynamicTravel"] - 2, "dynamicTravel", 0, 38)
        p[12:16] = bytes(_byte(t, "trigger") for t in spec["triggerModes"])
    p[16] = _byte(spec.get("mt_time", 20) if option == "mt" else 0, "mt_time")
    if option == "gamepadKey":
        if len(spec["depth"]) != 4 or len(spec["analog"]) != 4 or sorted(spec["depth"]) != list(spec["depth"]):
            raise ValueError("The curve needs 4 points in order")
        for i in range(4):
            p[17 + 2 * i] = _byte(spec["depth"][i], "depth", 1, 40)
            p[18 + 2 * i] = _byte(spec["analog"][i], "analog")
    p[25] = encode_dead_zone(spec.get("deadZoneTravel", 0))
    if len(p) != 64:
        raise ValueError("DKS needs exactly 4 triggers")
    return bytes(p)


class Keyboard:
    """Synchronous protocol client. All public methods are thread safe."""

    def __init__(self, device, usb_version=0, write_delay=0.01, read_delay=0.005):
        self.dev = device
        self.usb_version = usb_version
        self.lock = threading.RLock()
        self.write_delay, self.read_delay = write_delay, read_delay
        self.pace = 1 if write_delay else 0.01  # the simulator does not need real pauses
        # While the firmware stores data it silently drops new writes. It reports this with "busy" and "free" events.
        self.has_events = False
        self.ready = threading.Event()
        self.ready.set()
        self.was_busy = threading.Event()
        self.device_id = int.from_bytes(self.query(0x8F)[1:5], "little", signed=True)
        self.version = int.from_bytes(self.query(0x80)[1:3], "little")
        self.mled_version = int.from_bytes(self.query(0xAE)[1:3], "little")
        self.model = model_for(self.device_id)
        self.has_arrays = self._supports(0xE5, 0, 1, 0)

    # ---- transport

    def on_busy(self, busy):
        """Called by the owner of the event reader."""
        if busy:
            self.ready.clear()
            self.was_busy.set()
        else:
            self.ready.set()

    def _wait_ready(self):
        if not self.ready.wait(5):
            self.ready.set()  # the "free" event was lost

    def write(self, packet, checksum=0, stored=True, slow=False):
        """Send one packet. `stored`: the firmware saves it to flash, so wait until it has finished."""
        with self.lock:
            self._wait_ready()
            time.sleep(self.write_delay)
            self.was_busy.clear()
            self.dev.set_feature(add_checksum(packet, checksum))
            if not stored or packet[0] & 0x80:
                return
            if self.has_events:
                if self.was_busy.wait(1.5 if slow else 0.15):
                    self._wait_ready()
            else:
                time.sleep((2.0 if slow else 0.4) * self.pace)

    def _request(self, op, *args):
        if not op & 0x80:
            raise ValueError("not a read command")
        with self.lock:
            self.write(bytes([op]) + bytes(args))
            time.sleep(self.read_delay)
            return self.dev.get_feature()

    def query(self, op, *args):
        """Read command whose answer starts with the same opcode."""
        for attempt in range(5):
            r = self._request(op, *args)
            if r[0] == op:
                return r
            time.sleep(0.1 * attempt + 0.02)
        raise ProtocolError("The keyboard did not answer command %02X" % op)

    def _supports(self, op, *args):
        """Old firmware ignores unknown reads and returns the previous answer again."""
        with self.lock:
            marker = self.query(0x8F)
            return self._request(op, *args)[:8] != marker[:8]

    def _pages(self, op, arg, pages):
        """Raw paged answers carry no header, so read until two passes agree."""
        with self.lock:
            last = None
            for _ in range(5):
                raw = b"".join(self._request(op, arg, page)[:64] for page in range(pages))
                if raw == last:
                    return raw
                last = raw
        raise ProtocolError("Unstable answers. Is another keyboard app running?")

    def _verify(self, read, expected, what):
        """Read back until the new value appears."""
        for delay in (0.03, 0.1, 0.3, 0.7, 1.0, 1.5):
            time.sleep(delay * self.pace)
            try:
                if read() == expected:
                    return
            except ProtocolError:
                pass  # still busy
        raise ProtocolError("The keyboard did not keep the new value: " + what)

    # ---- profile and layers

    @property
    def layers(self):
        return 20 if self.device_id in (1878, 2043) else 8

    def get_profile(self):
        return self.query(0x85)[1]

    def set_profile(self, layer):
        self._check(layer, range(0, self.layers, LAYERS_PER_PROFILE), "profile")
        self.write(bytes([5, layer]))
        self._verify(self.get_profile, layer, "profile")

    @staticmethod
    def _check(value, allowed, what):
        if value not in allowed:
            raise ValueError("Bad %s: %r" % (what, value))

    def get_layer(self, layer, fn=False):
        self._check(layer, range(FN_LAYERS if fn else self.layers), "layer")
        return cells(self._pages(0x90 if fn else 0x89, layer, 8))

    def set_key(self, layer, index, value, fn=False):
        self._check(layer, range(FN_LAYERS if fn else self.layers), "layer")
        self._check(index, range(KEYS), "key")
        value = tuple(value)
        if len(value) != 4:
            raise ValueError("A key value is 4 bytes")
        with self.lock:
            self.write(bytes([0x15 if fn else 0x13, layer, index, 0, 0, 0, 0, 0]) + bytes(value))
            page, pos = divmod(index * 4, 64)
            self._verify(lambda: tuple(self._request(0x90 if fn else 0x89, layer, page)[pos:pos + 4]), value, "key")

    # ---- options

    def _profile(self, profile):
        if profile is None:
            return self.get_profile()
        self._check(profile, range(0, self.layers, LAYERS_PER_PROFILE), "profile")
        return profile

    def get_rate(self, profile=None):
        code = self.query(0x84, self._profile(profile))[2]
        return {"code": code, "hz": RATES.get(code)}

    def set_rate(self, code, profile=None):
        self._check(code, range(7), "rate")
        profile = self._profile(profile)
        self.write(bytes([4, profile, code]))
        self._verify(lambda: self.query(0x84, profile)[2], code, "polling rate")

    def get_options(self, profile=None):
        r = self.query(0x86, self._profile(profile))
        out = {name: bool(r[2] >> bit & 1) for name, bit in OPTION_BITS.items()}
        out["raw"] = list(r[2:5])
        return out

    def set_option(self, name, on, profile=None):
        self._check(name, OPTION_BITS, "option")
        with self.lock:
            profile = self._profile(profile)
            r = self.query(0x86, profile)
            bit = 1 << OPTION_BITS[name]
            flags = r[2] | bit if on else r[2] & ~bit
            self.write(bytes([6, profile, flags, r[3], r[4]]))
            self._verify(lambda: self.query(0x86, profile)[2] & bit, flags & bit, name)

    # ---- lighting

    def get_light(self):
        return decode_light(self.query(0x87))

    def set_light(self, light):
        packet = encode_light(light)
        self.write(packet, 1, slow=True)
        self._verify(lambda: self.query(0x87)[1:4], packet[1:4], "lighting")

    def get_colors(self):
        raw = self._pages(0x8C, 0, 6)
        return [int.from_bytes(raw[i:i + 3], "big") for i in range(0, KEYS * 3, 3)]

    def set_colors(self, colors):
        if len(colors) != KEYS:
            raise ValueError("Expected %d colors" % KEYS)
        raw = b"".join(int(c).to_bytes(3, "big") for c in colors)
        with self.lock:
            for page in range(7):
                self.write(bytes([0x0C, 0, 0x80, 0x01, page, 0, 0, 0]) + raw[56 * page:56 * page + 56].ljust(56, b"\0"),
                           stored=page == 6, slow=True)
            self._verify(self.get_colors, [int(c) for c in colors], "key colors")

    def set_music(self, levels):
        """32 band levels for the music effects."""
        self.write(bytes([0x0D]).ljust(8, b"\0") + bytes(min(255, max(0, int(x))) for x in levels[:32]), stored=False)

    def set_screen_color(self, rgb):
        # The official app sends one RGBA pixel right after the opcode, without a checksum.
        self.write(bytes([0x0E]) + int(rgb).to_bytes(3, "big") + b"\xff", 2, stored=False)

    # ---- macros

    def get_macro(self, number):
        self._check(number, range(MACROS), "macro")
        raw = self._pages(0x8B, number, 4)
        return dict(decode_macro(raw), number=number)

    def set_macro(self, number, repeat, events):
        self._check(number, range(MACROS), "macro")
        raw = encode_macro(repeat, events).ljust(256, b"\0")
        # An empty page must not be skipped in the middle, and the end marker must be written.
        pages = min(5, max(1, len(raw.rstrip(b"\0")) + 4 + 55) // 56)
        with self.lock:
            for page in range(pages):
                self.write(bytes([0x16, number, page, 56, int(page == pages - 1), 0, 0, 0])
                           + raw[56 * page:56 * page + 56].ljust(56, b"\0"), stored=page == pages - 1, slow=True)
            want = decode_macro(raw)
            self._verify(lambda: decode_macro(self._pages(0x8B, number, 4)), want, "macro")

    # ---- Hall switches

    def get_mode(self):
        r = self.query(0x9D)
        return {"mode": MODES[r[1]] if r[1] < 4 else None, "keyboardDisable": r[2] == 1, "gamepadEnable": r[3] == 1}

    def set_mode(self, mode, keyboard_disable, gamepad_enable):
        self._check(mode, MODES, "mode")
        want = bytes([MODES.index(mode), int(bool(keyboard_disable)), int(bool(gamepad_enable))])
        self.write(bytes([0x1D]) + want)
        self._verify(lambda: bytes(self.query(0x9D)[1:4]), want, "travel mode")

    def get_fast(self):
        r = self.query(0x9F)
        return [{"on": r[8 + 2 * i] == 1, "index": r[9 + 2 * i]} for i in range(4)]

    def set_fast(self, pairs):
        if len(pairs) != 4:
            raise ValueError("Expected 4 slots")
        body = b"".join(bytes([int(bool(p["on"] and p["index"])), p["index"]]) for p in pairs)
        self.write(bytes([0x1F]).ljust(8, b"\0") + body)
        self._verify(lambda: bytes(self.query(0x9F)[8:16]), body, "light speed keys")

    def write_travel(self, profile, index, spec):
        """This firmware family cannot read these settings back (version below 200)."""
        self._check(profile, range(0, self.layers, LAYERS_PER_PROFILE), "profile")
        self.write(encode_travel(profile, index, spec))
        if index is None:
            time.sleep(0.1)

    def read_travel(self):
        """All per-key travel settings, for firmware with array commands."""
        if not self.has_arrays:
            return None
        with self.lock:
            arrays = {t: b"".join(self._request(0xE5, t, 1, page)[:64] for page in (0, 1))
                      for t in list(TRAVEL_ARRAYS) + [7]}
            names = {c: n for n, c in OPTION_CODE.items()}
            out = {}
            for k in self.model["keys"]:
                i = k[0]
                mode = arrays[7][i]
                spec = {"option": names.get(mode & 0x7F, "normal"), "fire": bool(mode & 0x80)}
                for t, field in TRAVEL_ARRAYS.items():
                    v = arrays[t][i]
                    spec[field] = (v + 1) / 10 if t == 6 and v else v
                if spec["option"] == "dks":
                    spec["dynamicTravel"] = self._request(0xE5, 4, 0, i)[0] + 2
                    spec["triggerModes"] = list(self._request(0xE5, 8, 0, i)[:4])
                elif spec["option"] == "mt":
                    spec["mt_time"] = self._request(0xE5, 5, 0, i)[0]
                elif spec["option"] == "snap":
                    spec["bind"] = self._request(0xE5, 9, 0, i)[0]
                out[i] = spec
            return out

    def set_snap(self, first, second, on=True):
        """Bind two keys as a Snap pair. Needs firmware 200 or newer."""
        if not self.has_arrays:
            raise ProtocolError("Snap keys need keyboard firmware 200 or newer")
        with self.lock:
            modes = bytearray(b"".join(self._request(0xE5, 7, 1, page)[:64] for page in (0, 1)))
            for i in (first, second):
                self._check(i, [k[0] for k in self.model["keys"]], "key")
                modes[i] = modes[i] & 0x80 | (OPTION_CODE["snap"] if on else 0)
            for page in range(first // 56, second // 56 + 1) if first < second else range(second // 56, first // 56 + 1):
                self.write(bytes([0x65, 7, 1, page, int(not on), 0, 0, 0]) + bytes(modes[56 * page:56 * page + 56]).ljust(56, b"\0"))
            if on:
                self.write(bytes([0x65, 9, 0, first, 0, 0, 0, 0, second]))
                self.write(bytes([0x65, 9, 0, second, 1, 0, 0, 0, first]))
            time.sleep(0.5 * self.pace)

    def stream_travel(self, on):
        self.write(bytes([0x1B, int(on)]), stored=False)

    def calibrate_zero(self):
        self.write(b"\x1c\x01")
        time.sleep(2 * self.pace)
        self.write(b"\x1c\x00")
        time.sleep(0.5 * self.pace)

    def calibrate_max(self, on):
        self.write(bytes([0x1E, int(on)]))

    def factory_reset(self):
        self.write(b"\x02")
        time.sleep(2 * self.pace)
