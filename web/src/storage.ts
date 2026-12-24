/** Saved data: travel settings and copies. Replaces the config folder of the Python app. */
import { StorageError } from "./errors";
import { copy } from "./json";

export interface Store {
  /** null if there is nothing, or if it cannot be read */
  get(key: string): unknown;
  /** Throws StorageError if the data was not saved */
  set(key: string, value: unknown): void;
  remove(key: string): void;
  /** All keys that begin with `prefix` */
  keys(prefix: string): string[];
}

/** All pages of one *.github.io account share one localStorage, hence the prefix. */
export const PREFIX = "akkohe:";

export class BrowserStore implements Store {
  constructor(private readonly storage: Storage = localStorage) {}

  get(key: string): unknown {
    try {
      return JSON.parse(this.storage.getItem(PREFIX + key) ?? "null");
    } catch {
      return null;
    }
  }

  set(key: string, value: unknown): void {
    try {
      this.storage.setItem(PREFIX + key, JSON.stringify(value));
    } catch (e) {
      throw new StorageError("The browser did not save the data: " + (e instanceof Error ? e.message : String(e)));
    }
  }

  remove(key: string): void {
    this.storage.removeItem(PREFIX + key);
  }

  keys(prefix: string): string[] {
    const all = Array.from({ length: this.storage.length }, (_, i) => this.storage.key(i) ?? "");
    return all.filter((k) => k.startsWith(PREFIX + prefix)).map((k) => k.slice(PREFIX.length));
  }
}

/** For the demo and the tests: gone after a reload. */
export class MemoryStore implements Store {
  private readonly data = new Map<string, unknown>();

  get(key: string): unknown {
    return copy(this.data.get(key)) ?? null;
  }

  set(key: string, value: unknown): void {
    this.data.set(key, copy(value));
  }

  remove(key: string): void {
    this.data.delete(key);
  }

  keys(prefix: string): string[] {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}
