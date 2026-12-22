import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zlib

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from akkohe import keycodes, protocol as P  # noqa: E402
from akkohe.server import make_server  # noqa: E402
from akkohe.service import DEFAULT_TRAVEL, Service, parse_import  # noqa: E402
from akkohe.simulator import SimulatedDevice  # noqa: E402

MT = {"option": "mt", "fire": False, "mt_time": 20}


def make(version=0x100, device_id=1783):
    sim = SimulatedDevice(device_id, version)
    s = Service(sim, tempfile.mkdtemp())
    s.connect()
    sim.log.clear()
    return s, sim


class Packets(unittest.TestCase):
    def test_checksum(self):
        self.assertEqual(P.add_checksum(b"\x8f")[7], 0x70)
        self.assertEqual(P.add_checksum(bytes([7, 1, 4, 2, 8, 0, 255, 255]), 1)[8], ~(7 + 1 + 4 + 2 + 8 + 510) & 255)

    def test_real_light_answer(self):
        light = P.decode_light(bytes.fromhex("870104020400ffff"))
        self.assertEqual((light["type"], light["speed"], light["value"], light["rgb"]),
                         ("LightAlwaysOn", 0, 2, 0x7700FF))

    def test_light_roundtrip(self):
        for code in P.LIGHTS:
            src = {"code": code, "speed": 3, "value": 4, "option": 1, "rgb": 0x123456, "dazzle": False}
            got = P.decode_light(b"\x87" + P.encode_light(src)[1:])
            self.assertEqual((got["code"], got["speed"], got["value"], got["option"]), (code, 3, 4, 1))

    def test_travel_packet(self):
        p = P.encode_travel(4, 14, dict(DEFAULT_TRAVEL, fire=True))
        self.assertEqual(p[:11], bytes([0x1A, 4, 1, 0x80, 18, 0, 14, 0, 18, 2, 2]))
        self.assertEqual(p[25], 36)
        self.assertEqual(P.encode_travel(0, None, DEFAULT_TRAVEL)[5], 1)
        dks = {"option": "dks", "dynamicTravel": 7, "triggerModes": [2, 0, 1, 255]}
        self.assertEqual(P.encode_travel(0, 3, dks)[11:16], bytes([5, 2, 0, 1, 255]))
        curve = {"option": "gamepadKey", "depth": [1, 9, 30, 40], "analog": [20, 60, 195, 255]}
        p = P.encode_travel(0, None, curve)
        self.assertEqual((p[3], p[5], p[17:25]), (6, 2, bytes([1, 20, 9, 60, 30, 195, 40, 255])))

    def test_travel_limits(self):
        for bad in ({"travel": 40}, {"travel": -1}, {"firePressTravel": 300}, {"deadZoneTravel": 99}):
            with self.assertRaises(ValueError):
                P.encode_travel(0, 1, dict(DEFAULT_TRAVEL, **bad))
        with self.assertRaises(ValueError):
            P.encode_travel(0, 1, {"option": "dks", "dynamicTravel": 7, "triggerModes": [1, 2]})

    def test_macro_roundtrip(self):
        ev = [{"type": "keyboard", "action": "down", "value": 4}, {"type": "delay", "value": 88},
              {"type": "keyboard", "action": "up", "value": 4}, {"type": "delay", "value": 5000},
              {"type": "mouse_button", "action": "down", "value": 0},
              {"type": "mouse_button", "action": "up", "value": 0}, {"type": "delay", "value": 128},
              {"type": "mouse_move", "dx": -5, "dy": 7}, {"type": "delay", "value": 20}]
        self.assertEqual(P.decode_macro(P.encode_macro(3, ev).ljust(256, b"\0")), {"repeat": 3, "events": ev})
        with self.assertRaises(ValueError):
            P.encode_macro(1, ev * 30)

    def test_real_macro(self):
        m = P.decode_macro(bytes.fromhex("0100e3d8e3132c32").ljust(256, b"\0"))
        self.assertEqual(m["events"][0], {"type": "keyboard", "action": "down", "value": 0xE3})


class Keyboard(unittest.TestCase):
    def test_all_models_load(self):
        for i in P.MODELS:
            s, _ = make(device_id=i)
            self.assertEqual(s.snapshot()["device"]["id"], i)

    def test_every_fn_key_is_writable(self):
        s, sim = make()
        keys = [k[0] for k in s.kb.model["keys"]]
        s.call("set_keys", {"layer": 0, "fn": True, "values": {i: [0, 0, 82, 0] for i in keys}})
        self.assertTrue(all(P.cells(sim.fn[0])[i] == (0, 0, 82, 0) for i in keys))
        self.assertTrue(all(p[0] == 0x15 for p in sim.log))

    def test_old_firmware_travel_is_not_read(self):
        s, _ = make()
        self.assertFalse(s.kb.has_arrays)
        self.assertIsNone(s.kb.read_travel())
        with self.assertRaises(P.ProtocolError):
            s.call("set_snap", {"profile": 0, "first": 9, "second": 21})

    def test_new_firmware_travel_and_snap(self):
        s, _ = make(0x200)
        self.assertTrue(s.kb.has_arrays)
        s.call("set_travel", {"profile": 0, "indices": [14], "spec": {
            "option": "dks", "fire": False, "dynamicTravel": 7, "triggerModes": [1, 2, 3, 4]},
            "actions": [[0, 0, i, 0] for i in range(4, 8)]})
        got = s.kb.read_travel()[14]
        self.assertEqual((got["option"], got["dynamicTravel"], got["triggerModes"]), ("dks", 7, [1, 2, 3, 4]))
        s.call("set_snap", {"profile": 0, "first": 9, "second": 71})
        got = s.kb.read_travel()
        self.assertEqual((got[9]["option"], got[9]["bind"], got[71]["bind"], got[14]["option"]), ("snap", 71, 9, "dks"))
        s.call("set_snap", {"profile": 0, "first": 9, "second": 71, "on": False})
        self.assertEqual(s.kb.read_travel()[9]["option"], "normal")

    def test_mod_tap_uses_sublayers_and_reset_clears_them(self):
        s, _ = make()
        s.call("set_travel", {"profile": 4, "indices": [3], "spec": MT, "actions": [[0, 0, 224, 0], [0, 0, 41, 0]]})
        self.assertEqual([s.state["layers"][n][3][2] for n in range(4, 8)], [224, 41, 0, 0])
        s.call("reset_travel", {"profile": 4, "indices": [3]})
        self.assertEqual(s.state["layers"][5][3], [0, 0, 0, 0])
        self.assertEqual(s.travel["4"]["keys"], {})

    def test_mod_tap_with_fn_gets_shallow_points(self):
        s, sim = make()
        ctrl, fn, tap = [0, 0, 224, 0], [10, 1, 0, 0], [0, 0, 57, 0]
        spec = dict(DEFAULT_TRAVEL, **MT)

        def points():
            return sim.arrays[0][3], sim.arrays[1][3]

        s.call("set_travel", {"profile": 0, "indices": [3], "spec": spec, "actions": [ctrl, tap]})
        self.assertEqual(points(), (18, 18))
        for value in (fn, [10, 1, 1, 0]):
            s.call("set_travel", {"profile": 0, "indices": [3], "spec": spec, "actions": [value, tap]})
            self.assertEqual(points(), (0, 0))
        self.assertEqual(s.travel["0"]["keys"]["3"]["liftTravel"], 18)
        s.call("set_travel", {"profile": 0, "spec": DEFAULT_TRAVEL})
        self.assertEqual((points(), sim.arrays[1][14]), ((0, 0), 18))
        # The hold action can also be changed on the ordinary keymap page.
        s.call("set_keys", {"layer": 0, "values": {"3": ctrl}})
        self.assertEqual(points(), (18, 18))
        s.call("set_keys", {"layer": 0, "values": {"3": fn}})
        self.assertEqual(points(), (0, 0))
        data = json.loads(json.dumps(s.call("export_backup", {})))
        sim.arrays[0][3] = sim.arrays[1][3] = 18
        s.call("restore", {"data": data})
        self.assertEqual(points(), (0, 0))
        s.call("reset_travel", {"profile": 0, "indices": [3]})
        self.assertEqual(points(), (18, 18))

    def test_all_keys_keeps_special_ones(self):
        s, sim = make()
        s.call("set_travel", {"profile": 0, "indices": [3], "spec": MT, "actions": [[0, 0, 224, 0], [0, 0, 41, 0]]})
        self.assertEqual(s.call("set_travel", {"profile": 0, "spec": dict(DEFAULT_TRAVEL, fire=True)}), [])
        self.assertEqual((sim.arrays[7][3], sim.arrays[7][14]), (0x83, 0x80))

    def test_all_keys_keeps_mod_tap_of_another_app(self):
        s, sim = make()
        sim.base[1][12:16] = bytes([0, 227, 44, 0])
        sim.arrays[7][3] = 3
        s.call("refresh", {})
        self.assertEqual(s.call("set_travel", {"profile": 0, "spec": dict(DEFAULT_TRAVEL, fire=True)}), [3])
        self.assertEqual((sim.arrays[7][3], sim.arrays[7][14]), (3, 0x80))

    def test_bad_travel_writes_nothing(self):
        s, sim = make()
        for spec, actions in ((dict(MT, mt_time=999), [[0] * 4] * 2), (MT, [[0] * 4] * 3)):
            with self.assertRaises(ValueError):
                s.call("set_travel", {"profile": 0, "indices": [3], "spec": spec, "actions": actions})
        self.assertEqual(sim.log, [])

    def test_simple_settings(self):
        s, sim = make()
        s.call("set_rate", {"code": 4})
        s.call("set_option", {"name": "winLock", "on": True})
        s.call("set_mode", {"mode": "custom", "keyboardDisable": True})
        s.call("set_fast", {"pairs": [{"on": True, "index": 9}] + [{"on": False, "index": 0}] * 3})
        s.call("set_profile", {"layer": 4})
        self.assertEqual((sim.rate[0], sim.options[0][0], sim.mode, sim.fast[:2], sim.profile),
                         (4, 1, b"\3\1\0", b"\1\x09", 4))

    def test_backup_restore(self):
        s, _ = make()
        colors = [i * 1000 for i in range(P.KEYS)]
        s.call("set_colors", {"colors": colors})
        s.call("set_macro", {"number": 2, "repeat": 1, "events": [{"type": "keyboard", "action": "down", "value": 4}]})
        s.call("set_keys", {"layer": 0, "values": {14: [9, 0, 2, 0]}})
        s.call("set_travel", {"profile": 0, "spec": DEFAULT_TRAVEL})
        s.call("set_travel", {"profile": 0, "indices": [20], "spec": dict(DEFAULT_TRAVEL, travel=5)})
        s.call("set_travel", {"profile": 0, "indices": [3], "spec": MT, "actions": [[0, 0, 224, 0], [0, 0, 41, 0]]})
        copy = json.loads(json.dumps(s.call("export_backup", {})))
        s.call("factory_reset", {})
        self.assertNotEqual(s.state["colors"], colors)
        self.assertIsNone(s.travel["0"]["all"])
        s.call("restore", {"data": copy})
        again = json.loads(json.dumps(s.call("export_backup", {})))
        self.assertEqual({**copy, "created": 0}, {**again, "created": 0})
        with self.assertRaises(ValueError):
            s.call("restore", {"data": dict(copy, device_id=1)})
        with self.assertRaises(ValueError):
            s.call("restore", {"data": dict(copy, fn=copy["fn"][:1])})
        self.assertEqual(len(s.call("list_backups", {})), 2)

    def test_snap_survives_restore_and_import(self):
        s, _ = make(0x200)
        s.call("set_snap", {"profile": 0, "first": 9, "second": 71})
        copy = json.loads(json.dumps(s.call("export_backup", {})))
        official = json.loads(json.dumps(s.call("export_official", {"layer": 0})))
        for method, args in (("restore", {"data": copy}), ("import_official", {"data": official, "layer": 0})):
            s.call("factory_reset", {})
            self.assertEqual(s.kb.read_travel()[9]["option"], "normal")
            self.assertEqual(s.call(method, args)["skipped"], 0)
            got = s.kb.read_travel()
            self.assertEqual((got[9]["bind"], got[71]["bind"]), (71, 9))
        old, _ = make()
        self.assertEqual(old.call("restore", {"data": copy})["skipped"], 1)

    def test_restore_goes_on_when_the_rate_is_ignored(self):
        s, sim = make()
        copy = json.loads(json.dumps(s.call("export_backup", {})))
        copy["profiles"]["4"]["rate"] = 4
        copy["light"]["value"] = 1
        send = sim.set_feature
        sim.set_feature = lambda p: None if p[0] == 4 else send(p)
        self.assertTrue(s.call("restore", {"data": copy})["rateFailed"])
        self.assertEqual(s.state["light"]["value"], 1)

    def test_official_format(self):
        s, _ = make()
        values = {14: [0, 0, 82, 0], 9: [0, 224, 6, 0], 20: [21, 1, 2, 0], 26: [1, 0, 240, 0], 32: [10, 24, 9, 0],
                  7: [0, 0, 0, 0], 83: [3, 0, 205, 0], 71: [0, 0, 41, 0]}
        s.call("set_keys", {"layer": 0, "values": values})
        s.call("set_travel", {"profile": 0, "spec": DEFAULT_TRAVEL})
        s.call("set_travel", {"profile": 0, "indices": [3], "spec": MT, "actions": [[0, 0, 224, 0], [0, 227, 44, 0]]})
        s.call("set_curve", {"profile": 0, "depth": [1, 9, 30, 40], "analog": [20, 60, 195, 255]})
        data = json.loads(json.dumps(s.call("export_official", {"layer": 0})))
        self.assertIn({"original": 26, "type": "combo", "skey": "none", "key": 82, "key2": 0}, data["value"])
        packed = zlib.compressobj(wbits=-15)
        self.assertEqual(parse_import(packed.compress(json.dumps(data).encode()) + packed.flush()), data)
        other, _ = make()
        self.assertEqual(other.call("import_official", {"data": data, "layer": 0}), {"skipped": 0})
        self.assertEqual(other.state["layers"][:4], s.state["layers"][:4])
        self.assertEqual(other.travel["0"], s.travel["0"])

    def test_official_fn_layer(self):
        s, _ = make()
        s.call("set_keys", {"layer": 0, "fn": True, "values": {14: [0, 0, 82, 0], 20: [0, 0, 0, 0]}})
        data = s.call("export_official", {"layer": 0, "fn": True})
        self.assertEqual(len(data["value"]), 2)
        other, _ = make()
        other.call("import_official", {"data": data, "layer": 0, "fn": True})
        self.assertEqual(other.state["fn"][0], s.state["fn"][0])

    def test_official_macro_mouse_buttons(self):
        ev = [{"type": "mouse_button", "action": "down", "value": 1}]
        out = keycodes._macro_events(ev, True)
        self.assertEqual(out[0]["value"], -999)
        self.assertEqual(keycodes._macro_events(out, False), ev)


class Web(unittest.TestCase):
    def setUp(self):
        self.s, _ = make()
        self.srv = make_server(self.s, 0)
        self.url = "http://127.0.0.1:%d" % self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()

    def req(self, path, body=None, **headers):
        r = urllib.request.Request(self.url + path, body, {k.replace("_", "-"): v for k, v in headers.items()})
        try:
            with urllib.request.urlopen(r) as f:
                return f.status, f.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read()

    def test_token_and_host(self):
        body = json.dumps({"method": "set_profile", "args": {"layer": 4}}).encode()
        self.assertEqual(self.req("/api/call", body)[0], 403)
        self.assertEqual(self.req("/api/state", Host="evil.example")[0], 403)
        self.assertEqual(self.s.state["profile"], 0)
        token = self.srv.RequestHandlerClass.token
        self.assertEqual(self.req("/api/call", body, X_Akkohe_Token=token)[0], 200)
        self.assertEqual(self.s.state["profile"], 4)
        for bad in ({"method": "stop"}, {"method": "_load"}, {"method": "set_profile", "args": {"x": 1}}, []):
            self.assertEqual(self.req("/api/call", json.dumps(bad).encode(), X_Akkohe_Token=token)[0], 400)

    def test_pages(self):
        for path in ("/", "/app.js", "/style.css", "/api/state", "/api/tables"):
            self.assertEqual(self.req(path)[0], 200, path)
        self.assertEqual(self.req("/../service.py")[0], 404)


class Busy(unittest.TestCase):
    """The real keyboard drops writes while it stores data. Events tell when it is free again."""

    def test_write_waits_until_free(self):
        s, sim = make()
        s.kb.has_events = True
        send = sim.set_feature

        def slow(p):
            if not p[0] & 0x80:
                self.assertTrue(s.kb.ready.is_set())
                s.handle_report(b"\x0f\1\0")
                threading.Timer(0.05, s.handle_report, (b"\x0f\0\0",)).start()
            send(p)

        sim.set_feature = slow
        s.call("set_keys", {"layer": 0, "values": {i: [0, 0, 4, 0] for i in (7, 13, 19)}})
        self.assertTrue(s.kb.ready.is_set())


@unittest.skipUnless(sys.platform.startswith("linux"), "Linux only")
class Linux(unittest.TestCase):
    FEATURE = bytes.fromhex("06ffff0902a1010902150026ff0075089540b102c0")

    def test_ioctl_numbers(self):
        from akkohe import hid_linux
        self.assertEqual((hid_linux.HIDIOCSFEATURE(65), hid_linux.HIDIOCGFEATURE(65)), (0xC0414806, 0xC0414807))

    def test_enumerate(self):
        from akkohe import hid_linux
        root = tempfile.mkdtemp()
        dev = os.path.join(root, "usb", "1-2", "1-2:1.2", "0003:3151:4035.0001")
        os.makedirs(dev)
        os.makedirs(os.path.join(root, "hidraw", "hidraw3"))
        os.symlink(dev, os.path.join(root, "hidraw", "hidraw3", "device"))
        for path, data in (("uevent", b"HID_ID=0003:00003151:00004035\nHID_NAME=Akko\n"), ("report_descriptor", self.FEATURE),
                           ("../../bcdDevice", b"0103\n")):
            with open(os.path.join(dev, path), "wb") as f:
                f.write(data)
        got, = hid_linux.enumerate_devices(0x3151, os.path.join(root, "hidraw"))
        self.assertEqual((got.path, got.version, got.usage_page, got.usage, got.feature_len),
                         ("/dev/hidraw3", 0x103, 0xFFFF, 2, 65))
        self.assertEqual(hid_linux.enumerate_devices(0x1234, os.path.join(root, "hidraw")), [])

    def test_input_reader_drops_key_reports(self):
        from akkohe import hid_linux
        from akkohe.hid_common import HidInfo
        path = os.path.join(tempfile.mkdtemp(), "fifo")
        os.mkfifo(path)
        w = os.open(path, os.O_RDWR)
        r = hid_linux.InputReader(HidInfo(path, 0, 0, 0, 0xFFFF, 1, 0, 4, "", (5,)))
        os.write(w, b"\1\0\4\0")
        self.assertIsNone(r.read(100))
        os.write(w, b"\5\x0f\1\0")
        self.assertEqual(r.read(100), b"\5\x0f\1\0")
        self.assertIsNone(r.read(10))
        r.close()
        os.close(w)

    def test_parse_descriptor(self):
        from akkohe.hid_linux import parse_descriptor
        feature = self.FEATURE
        self.assertEqual(parse_descriptor(feature), [(0xFFFF, 2, 65, 0, ())])
        two = bytes.fromhex("050c0901a1018503150026ff0319012aff03751095018100c0"
                            "06ffff0901a10185050901750895038102c0")
        self.assertEqual(parse_descriptor(two), [(0x0C, 1, 0, 3, (3,)), (0xFFFF, 1, 0, 4, (5,))])


if __name__ == "__main__":
    unittest.main()
