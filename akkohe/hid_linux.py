"""HID access on Linux through /dev/hidraw* (standard library only)."""
import errno
import fcntl
import glob
import os
import select
import struct

from .hid_common import HidError, HidInfo


def _ioc(direction, nr, size):
    return (direction << 30) | (size << 16) | (ord("H") << 8) | nr


HIDIOCSFEATURE = lambda size: _ioc(3, 0x06, size)
HIDIOCGFEATURE = lambda size: _ioc(3, 0x07, size)


def parse_descriptor(desc):
    """Return [(usage_page, usage, feature_len, input_len, input_ids)] for each top level collection.

    Lengths include the report ID byte, like Windows does.
    """
    out, stack = [], []
    page = usage = size = count = depth = 0
    bits = {}
    i = 0
    while i < len(desc):
        prefix = desc[i]
        if prefix == 0xFE:  # long item
            i += 3 + (desc[i + 1] if i + 1 < len(desc) else 0)
            continue
        n = (0, 1, 2, 4)[prefix & 3]
        val = int.from_bytes(desc[i + 1:i + 1 + n], "little")
        tag = prefix & 0xFC
        i += 1 + n
        if tag == 0x04:
            page = val
        elif tag == 0x74:
            size = val
        elif tag == 0x94:
            count = val
        elif tag == 0x84:
            bits["id"] = val
        elif tag == 0xA4:
            stack.append((page, size, count))
        elif tag == 0xB4 and stack:
            page, size, count = stack.pop()
        elif tag == 0x08 and not usage:
            usage = val if n < 4 else val & 0xFFFF
            if n == 4:
                page = val >> 16
        elif tag == 0xA0:
            if depth == 0:
                out.append([page, usage, {}, {}])
            depth += 1
            usage = 0
        elif tag == 0xC0:
            depth -= 1
            usage = 0
        elif tag in (0x80, 0xB0, 0x90):
            if out and tag != 0x90:
                table = out[-1][3 if tag == 0x80 else 2]
                rid = bits.get("id", 0)
                table[rid] = table.get(rid, 0) + size * count
            usage = 0
    longest = lambda t: (max(t.values()) + 7) // 8 + 1 if t else 0
    return [(p, u, longest(f), longest(inp), tuple(sorted(inp))) for p, u, f, inp in out]


def _read(path, mode="r"):
    try:
        with open(path, mode) as f:
            return f.read()
    except OSError:
        return b"" if "b" in mode else ""


def enumerate_devices(vendor_id, sysfs="/sys/class/hidraw"):
    found = []
    for node in sorted(glob.glob(os.path.join(sysfs, "hidraw*"))):
        dev = os.path.join(node, "device")
        props = dict(line.split("=", 1) for line in _read(os.path.join(dev, "uevent")).splitlines() if "=" in line)
        try:
            _, vid, pid = (int(x, 16) for x in props.get("HID_ID", "").split(":"))
        except ValueError:
            continue
        if vid != vendor_id:
            continue
        # hidraw -> HID device -> USB interface -> USB device
        usb = os.path.join(os.path.realpath(dev), "..", "..")
        bcd = _read(os.path.join(usb, "bcdDevice")).strip()
        desc = _read(os.path.join(dev, "report_descriptor"), "rb")
        for page, usage, feat, inp, ids in parse_descriptor(desc):
            found.append(HidInfo("/dev/" + os.path.basename(node), vid, pid, int(bcd or "0", 16),
                                 page, usage, feat, inp, props.get("HID_NAME", ""), ids))
    return found


def _open(path, flags):
    try:
        return os.open(path, flags)
    except OSError as e:
        if e.errno in (errno.EACCES, errno.EPERM):
            raise HidError("No permission for %s. Install the udev rule: see README, section Linux" % path)
        raise HidError("Cannot open %s: %s" % (path, e.strerror))


class FeatureDevice:
    """Feature report channel. Payloads never include the report ID."""

    def __init__(self, info):
        self._len = info.feature_len
        self._fd = _open(info.path, os.O_RDWR)

    def set_feature(self, payload):
        buf = bytearray(self._len)
        buf[1:1 + len(payload)] = payload
        try:
            fcntl.ioctl(self._fd, HIDIOCSFEATURE(self._len), buf, True)
        except OSError as e:
            raise HidError("Write failed: %s" % e.strerror)

    def get_feature(self):
        buf = bytearray(self._len)
        try:
            fcntl.ioctl(self._fd, HIDIOCGFEATURE(self._len), buf, True)
        except OSError as e:
            raise HidError("Read failed: %s" % e.strerror)
        return bytes(buf[1:])

    def close(self):
        if self._fd is not None:
            os.close(self._fd)
            self._fd = None


class InputReader:
    """Blocking input report reader with a timeout. Reports include the report ID."""

    def __init__(self, info):
        self._len = max(info.input_len, 64)
        self._ids = info.input_ids
        self._fd = _open(info.path, os.O_RDONLY | os.O_NONBLOCK)

    def read(self, timeout_ms):
        ready, _, _ = select.select([self._fd], [], [], timeout_ms / 1000)
        if not ready:
            return None
        try:
            data = os.read(self._fd, self._len)
        except OSError as e:
            raise HidError("Input read failed: %s" % e.strerror)
        # The same node also carries ordinary key reports: drop them right here.
        if any(self._ids) and (not data or data[0] not in self._ids):
            return None
        return data

    def close(self):
        if self._fd is not None:
            os.close(self._fd)
            self._fd = None
