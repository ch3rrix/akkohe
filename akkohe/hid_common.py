"""Types shared by the Windows and Linux HID backends."""
from collections import namedtuple


class HidError(OSError):
    pass


# input_ids: report IDs that belong to this collection. Empty means "not filtered":
# Windows already splits collections, Linux delivers the whole interface through one node.
HidInfo = namedtuple(
    "HidInfo", "path vendor_id product_id version usage_page usage feature_len input_len name input_ids")
