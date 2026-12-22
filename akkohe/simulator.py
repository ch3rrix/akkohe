"""In-memory keyboard for tests and `--demo`. Mimics firmware v100, including its silence on unknown reads."""
from .protocol import KEYS, MODELS


class SimulatedDevice:
    def __init__(self, device_id=1783, version=0x100):
        m = MODELS[device_id]
        self.device_id, self.version = device_id, version
        blank = bytearray(KEYS * 4)
        self.base = [bytearray(bytes.fromhex(m["matrix"])) if i % 4 == 0 else bytearray(blank) for i in range(20)]
        self.fn = [bytearray(bytes.fromhex(m["fn"])) for _ in range(2)]
        self.colors, self.macros = bytearray(KEYS * 3), {}
        self.profile, self.rate, self.options = 0, {}, {}
        self.light = bytes([1, 0, 4, 8, 0, 200, 255])
        self.mode, self.fast = bytes([3, 0, 0]), bytes(8)
        self.arrays = {t: bytearray([v] * KEYS) for t, v in {0: 18, 1: 18, 2: 2, 3: 2, 6: 36, 7: 0}.items()}
        self.single = {t: {} for t in (4, 5, 8, 9)}
        self.answer = bytes(64)
        self.log = []

    def set_feature(self, p):
        p = bytes(p)
        if len(p) != 64:
            raise ValueError("bad report length")
        op = p[0]
        if op not in (0x0E,):
            pos, n = (8, 8) if op in (0x07, 0x08) else (7, 7)
            if p[pos] != ~sum(p[:n]) & 0xFF:
                raise ValueError("bad checksum for %02X" % op)
        if op & 0x80:
            r = self._read(op, p)
            if r is not None:
                self.answer = bytes(r).ljust(64, b"\0")[:64]
            return
        self.log.append(p)
        self._write(op, p)

    def get_feature(self):
        return self.answer

    def close(self):
        pass

    def _read(self, op, p):
        head = bytes([op])
        page = slice(64 * p[2], 64 * p[2] + 64)
        if op == 0x8F:
            return head + self.device_id.to_bytes(4, "little")
        if op == 0x80:
            return head + self.version.to_bytes(2, "little")
        if op == 0xAE:
            return head + b"\x00\x01"
        if op == 0x85:
            return head + bytes([self.profile])
        if op == 0x84:
            return head + bytes([p[1], self.rate.get(p[1], 3)])
        if op == 0x86:
            return head + bytes([p[1]]) + self.options.get(p[1], b"\0\0\0")
        if op == 0x87:
            return head + self.light
        if op == 0x89:
            return self.base[p[1]][page]
        if op == 0x90:
            return self.fn[p[1]][page]
        if op == 0x8C:
            return self.colors[page]
        if op == 0x8B:
            return self.macros.get(p[1], bytearray(280))[page]
        if op == 0x9D:
            return head + self.mode
        if op == 0x9F:
            return head + bytes(7) + self.fast
        if op == 0xE5 and self.version >= 0x200:
            if p[2]:
                return self.arrays[p[1]][64 * p[3]:64 * p[3] + 64] if p[1] in self.arrays else None
            return self.single[p[1]].get(p[3], b"\0")
        return None  # stays silent: the previous answer is returned again

    def _write(self, op, p):
        if op == 0x05:
            self.profile = p[1]
        elif op == 0x04:
            self.rate[p[1]] = p[2]
        elif op == 0x06:
            self.options[p[1]] = p[2:5]
        elif op == 0x07:
            self.light = p[1:8]
        elif op in (0x13, 0x15):
            (self.fn if op == 0x15 else self.base)[p[1]][p[2] * 4:p[2] * 4 + 4] = p[8:12]
        elif op == 0x0C:
            data = p[8:64][:max(0, KEYS * 3 - 56 * p[4])]
            self.colors[56 * p[4]:56 * p[4] + len(data)] = data
        elif op == 0x16:
            self.macros.setdefault(p[1], bytearray(280))[56 * p[2]:56 * p[2] + 56] = p[8:64]
        elif op == 0x1D:
            self.mode = p[1:4]
        elif op == 0x1F:
            self.fast = p[8:16]
        elif op == 0x65 and self.version >= 0x200:
            if p[2]:
                data = p[8:64][:KEYS - 56 * p[3]]
                self.arrays[p[1]][56 * p[3]:56 * p[3] + len(data)] = data
            else:
                self.single[p[1]][p[3]] = p[8:12]
        elif op == 0x1A:
            for i in range(KEYS) if p[5] == 1 else [] if p[5] == 2 else [p[6]]:
                for t, b in ((0, 4), (1, 8), (2, 9), (3, 10), (6, 25), (7, 3)):
                    self.arrays[t][i] = p[b]
                self.single[4][i], self.single[8][i], self.single[5][i] = p[11:12], p[12:16], p[16:17]
        elif op == 0x02:
            self.__init__(self.device_id, self.version)
