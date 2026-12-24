import { ValueError } from "./errors";

const LIMIT = 4 << 20;

async function inflate(raw: Uint8Array<ArrayBuffer>, format: CompressionFormat): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Uint8Array(await new Blob(parts).arrayBuffer());
    parts.push(value);
    size += value.length;
    if (size > LIMIT) {
      await reader.cancel();
      throw new Error("too large"); // a small file that unpacks to this much is not a configuration
    }
  }
}

/** JSON text, or the raw-deflate JSON which the official app stores and shares. */
export async function parseImport(file: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<unknown> {
  const raw = new Uint8Array(file);
  if (raw.length > LIMIT) throw new ValueError("The file is too large");
  for (const format of [null, "deflate-raw", "deflate"] as const) {
    try {
      const text = format ? await inflate(raw, format) : raw;
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(text)); // also drops a byte order mark
    } catch {
      continue;
    }
  }
  throw new ValueError("The file is not a configuration");
}
