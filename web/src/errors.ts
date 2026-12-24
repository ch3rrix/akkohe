/** The keyboard cannot be reached. After this error the connection is closed. */
export class HidError extends Error {
  override name = "HidError";
}

/** The keyboard is connected, but it did not answer or did not keep a value. */
export class ProtocolError extends HidError {
  override name = "ProtocolError";
}

/** The request itself is wrong. Nothing was sent to the keyboard, or the rest was not sent. */
export class ValueError extends Error {
  override name = "ValueError";
}
