/** The keyboard cannot be reached. After this error the connection is closed. */
export class HidError extends Error {
  override name = "HidError";
}

/** The browser or the system refused to open the keyboard. On Linux: the udev rule is missing. */
export class AccessError extends HidError {
  override name = "AccessError";
}

/** Another tab of this browser is connected to the keyboard. Two at once would mix up its answers. */
export class InUseError extends HidError {
  override name = "InUseError";
}

/** The browser did not save the data. */
export class StorageError extends Error {
  override name = "StorageError";
}

/** The keyboard is connected, but it did not answer or did not keep a value. */
export class ProtocolError extends HidError {
  override name = "ProtocolError";
}

/** The request itself is wrong. Nothing was sent to the keyboard, or the rest was not sent. */
export class ValueError extends Error {
  override name = "ValueError";
}
