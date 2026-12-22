"""HID access on Windows through hid.dll / setupapi.dll (standard library only)."""
import ctypes as C
import threading
from ctypes import wintypes as W

from .hid_common import HidError, HidInfo

_hid = C.WinDLL("hid", use_last_error=True)
_setup = C.WinDLL("setupapi", use_last_error=True)
_k32 = C.WinDLL("kernel32", use_last_error=True)

INVALID = C.c_void_p(-1).value
GENERIC_RW = 0xC0000000
SHARE_RW = 3
OPEN_EXISTING = 3
FILE_FLAG_OVERLAPPED = 0x40000000
ERROR_IO_PENDING = 997
WAIT_OBJECT_0 = 0


class GUID(C.Structure):
    _fields_ = [("a", W.DWORD), ("b", W.WORD), ("c", W.WORD), ("d", C.c_ubyte * 8)]


class _InterfaceData(C.Structure):
    _fields_ = [("cbSize", W.DWORD), ("guid", GUID), ("flags", W.DWORD), ("reserved", C.c_void_p)]


class _Attributes(C.Structure):
    _fields_ = [("Size", W.ULONG), ("VendorID", W.USHORT), ("ProductID", W.USHORT), ("VersionNumber", W.USHORT)]


class _Caps(C.Structure):
    _fields_ = [("Usage", W.USHORT), ("UsagePage", W.USHORT), ("InputLen", W.USHORT),
                ("OutputLen", W.USHORT), ("FeatureLen", W.USHORT), ("rest", W.USHORT * 27)]


class _Overlapped(C.Structure):
    _fields_ = [("Internal", C.c_void_p), ("InternalHigh", C.c_void_p), ("Offset", W.DWORD),
                ("OffsetHigh", W.DWORD), ("hEvent", C.c_void_p)]


def _sig(fn, res, *args):
    fn.restype, fn.argtypes = res, list(args)


P = C.c_void_p
_sig(_hid.HidD_GetHidGuid, None, P)
_sig(_hid.HidD_GetAttributes, W.BOOLEAN, P, P)
_sig(_hid.HidD_GetPreparsedData, W.BOOLEAN, P, P)
_sig(_hid.HidD_FreePreparsedData, W.BOOLEAN, P)
_sig(_hid.HidP_GetCaps, C.c_long, P, P)
_sig(_hid.HidD_SetFeature, W.BOOLEAN, P, P, W.ULONG)
_sig(_hid.HidD_GetFeature, W.BOOLEAN, P, P, W.ULONG)
_sig(_hid.HidD_GetProductString, W.BOOLEAN, P, P, W.ULONG)
_sig(_setup.SetupDiGetClassDevsW, P, P, P, P, W.DWORD)
_sig(_setup.SetupDiEnumDeviceInterfaces, W.BOOL, P, P, P, W.DWORD, P)
_sig(_setup.SetupDiGetDeviceInterfaceDetailW, W.BOOL, P, P, P, W.DWORD, P, P)
_sig(_setup.SetupDiDestroyDeviceInfoList, W.BOOL, P)
_sig(_k32.CreateFileW, P, W.LPCWSTR, W.DWORD, W.DWORD, P, W.DWORD, W.DWORD, P)
_sig(_k32.CloseHandle, W.BOOL, P)
_sig(_k32.CreateEventW, P, P, W.BOOL, W.BOOL, W.LPCWSTR)
_sig(_k32.ResetEvent, W.BOOL, P)
_sig(_k32.ReadFile, W.BOOL, P, P, W.DWORD, P, P)
_sig(_k32.WaitForSingleObject, W.DWORD, P, W.DWORD)
_sig(_k32.GetOverlappedResult, W.BOOL, P, P, P, W.BOOL)
_sig(_k32.CancelIoEx, W.BOOL, P, P)


def _open(path, access, flags=0):
    handle = _k32.CreateFileW(path, access, SHARE_RW, None, OPEN_EXISTING, flags, None)
    return None if handle in (None, INVALID) else handle


def enumerate_devices(vendor_id):
    guid = GUID()
    _hid.HidD_GetHidGuid(C.byref(guid))
    devs = _setup.SetupDiGetClassDevsW(C.byref(guid), None, None, 0x12)
    if devs in (None, INVALID):
        return []
    found, i = [], 0
    try:
        while True:
            data = _InterfaceData()
            data.cbSize = C.sizeof(data)
            if not _setup.SetupDiEnumDeviceInterfaces(devs, None, C.byref(guid), i, C.byref(data)):
                break
            i += 1
            buf = C.create_string_buffer(4096)
            C.cast(buf, C.POINTER(W.DWORD))[0] = 8 if C.sizeof(P) == 8 else 6
            if not _setup.SetupDiGetDeviceInterfaceDetailW(devs, C.byref(data), buf, 4096, None, None):
                continue
            path = C.wstring_at(C.addressof(buf) + 4)
            info = _inspect(path, vendor_id)
            if info:
                found.append(info)
    finally:
        _setup.SetupDiDestroyDeviceInfoList(devs)
    return found


def _inspect(path, vendor_id):
    handle = _open(path, 0)
    if not handle:
        return None
    try:
        attr = _Attributes()
        attr.Size = C.sizeof(attr)
        if not _hid.HidD_GetAttributes(handle, C.byref(attr)) or attr.VendorID != vendor_id:
            return None
        caps, parsed = _Caps(), P()
        if _hid.HidD_GetPreparsedData(handle, C.byref(parsed)):
            _hid.HidP_GetCaps(parsed, C.byref(caps))
            _hid.HidD_FreePreparsedData(parsed)
        name = C.create_unicode_buffer(128)
        _hid.HidD_GetProductString(handle, name, C.sizeof(name))
        return HidInfo(path, attr.VendorID, attr.ProductID, attr.VersionNumber, caps.UsagePage,
                       caps.Usage, caps.FeatureLen, caps.InputLen, name.value, ())
    finally:
        _k32.CloseHandle(handle)


class FeatureDevice:
    """Feature report channel. Payloads never include the report ID."""

    def __init__(self, info):
        self._len = info.feature_len
        self._h = _open(info.path, GENERIC_RW)
        if not self._h:
            raise HidError("Cannot open the keyboard (Windows error %d)" % C.get_last_error())

    def set_feature(self, payload):
        buf = C.create_string_buffer(b"\0" + bytes(payload), self._len)
        if not _hid.HidD_SetFeature(self._h, buf, self._len):
            raise HidError("Write failed (Windows error %d)" % C.get_last_error())

    def get_feature(self):
        buf = C.create_string_buffer(self._len)
        if not _hid.HidD_GetFeature(self._h, buf, self._len):
            raise HidError("Read failed (Windows error %d)" % C.get_last_error())
        return buf.raw[1:]

    def close(self):
        if self._h:
            _k32.CloseHandle(self._h)
            self._h = None


class InputReader:
    """Blocking input report reader with a timeout. Reports include the report ID."""

    def __init__(self, info):
        self._len = info.input_len
        self._h = _open(info.path, GENERIC_RW, FILE_FLAG_OVERLAPPED)
        if not self._h:
            raise HidError("Cannot open the input interface")
        self._event = _k32.CreateEventW(None, True, False, None)
        self._ov = _Overlapped()
        self._ov.hEvent = self._event
        self._buf = C.create_string_buffer(self._len)
        self._pending = False
        self._lock = threading.Lock()

    def read(self, timeout_ms):
        with self._lock:
            if not self._h:
                raise HidError("Closed")
            if not self._pending:
                _k32.ResetEvent(self._event)
                ok = _k32.ReadFile(self._h, self._buf, self._len, None, C.byref(self._ov))
                if not ok and C.get_last_error() != ERROR_IO_PENDING:
                    raise HidError("Input read failed (%d)" % C.get_last_error())
                self._pending = True
            if _k32.WaitForSingleObject(self._event, timeout_ms) != WAIT_OBJECT_0:
                return None
            self._pending = False
            n = W.DWORD()
            if not _k32.GetOverlappedResult(self._h, C.byref(self._ov), C.byref(n), False):
                raise HidError("Input read failed (%d)" % C.get_last_error())
            return self._buf.raw[:n.value]

    def close(self):
        with self._lock:
            if self._h:
                if self._pending:
                    n = W.DWORD()
                    _k32.CancelIoEx(self._h, C.byref(self._ov))
                    _k32.GetOverlappedResult(self._h, C.byref(self._ov), C.byref(n), True)
                _k32.CloseHandle(self._h)
                _k32.CloseHandle(self._event)
                self._h = None
