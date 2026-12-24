import { expect } from "vitest";
import { HidError, ProtocolError, ValueError } from "../src/errors";

/** What tools/make_fixtures.py recorded for one call of the Python code. */
export interface Outcome {
  result?: unknown;
  error?: string;
  kind?: "ValueError" | "ProtocolError" | "other";
}

/** The page gets data as JSON, so compare it in the same form. */
export const plain = (x: unknown): unknown => (x === undefined ? null : JSON.parse(JSON.stringify(x)));

/** Numbers that Python prints differently (989.0 and 989) are the only accepted difference in messages. */
const text = (message: string) => message.replace(/(\d)\.0\b/g, "$1");

export function expectFailure(e: unknown, want: Outcome): void {
  if (!want.kind) throw e;
  if (want.kind === "other") return;
  expect(e).toBeInstanceOf(want.kind === "ValueError" ? ValueError : ProtocolError);
  expect(e instanceof HidError).toBe(want.kind === "ProtocolError");
  expect(text((e as Error).message)).toBe(text(want.error!));
}

/** Run a function and compare the value, or the error, with the Python code. */
export function expectSame(run: () => unknown, want: Outcome, label: string): void {
  let got: unknown;
  try {
    got = plain(run());
  } catch (e) {
    expectFailure(e, want);
    return;
  }
  expect(want.error, `${label} must fail`).toBeUndefined();
  expect(got, label).toEqual(want.result);
}
