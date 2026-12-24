/** Whole operations: the same calls must write the same packets as the Python app, in the same order. */
import { expect, test } from "vitest";
import { fromHex, toHex } from "../src/bytes";
import { parseImport } from "../src/files";
import { Service } from "../src/service";
import { SimulatedDevice } from "../src/simulator";
import { MemoryStore } from "../src/storage";
import fixtures from "./fixtures/scenarios.json";
import { expectFailure, plain, type Outcome } from "./helpers";

type Step = Outcome & { method: string; args: Record<string, unknown>; log: string[] };

/** Without the date of a copy, and without the order of the keys in an official file: every entry names its key. */
const comparable = (x: unknown): unknown => {
  if (typeof x !== "object" || x === null) return x;
  const { created: _, ...rest } = x as Record<string, unknown>;
  if (Array.isArray(rest.magnetismModes)) rest.magnetismModes = rest.magnetismModes.map((m) => JSON.stringify(m, Object.keys(m).sort())).sort();
  return Array.isArray(x) ? x : rest;
};

for (const s of fixtures.scenarios) {
  test(s.name, async () => {
    const sim = new SimulatedDevice(s.device, s.version);
    for (const [area, part, pos, hex] of s.setup as ["base" | "fn" | "arrays", number, number, string][]) sim.poke(area, part, pos, hex);
    const service = new Service(async () => ({ device: sim, hasEvents: false, delays: { write: 0, read: 0 } }), new MemoryStore(), true);
    await service.connect();
    const results: unknown[] = [];
    for (const [n, step] of (s.steps as Step[]).entries()) {
      const label = `step ${n}: ${step.method}`;
      const args = Object.fromEntries(Object.entries(step.args).map(([k, v]) => {
        const from = (v as { $step?: number } | null)?.$step;
        return [k, from === undefined ? v : (s.steps as Step[])[from]!.result]; // equal to ours, but in Python's order
      }));
      sim.log = [];
      try {
        results.push(plain(await service.call(step.method, args)));
        expect(step.kind, `${label} must fail`).toBeUndefined();
        expect(comparable(results[n]), label).toEqual(comparable(step.result));
      } catch (e) {
        if (results.length > n) throw e; // the comparison failed, not the call
        results.push(null);
        expectFailure(e, step);
      }
      expect(sim.log, label).toEqual(step.log);
    }
    const snapshot = plain(await service.snapshot()) as Record<string, unknown>;
    const { backup, ...final } = s.final;
    for (const [field, value] of Object.entries(final)) expect(snapshot[field], field).toEqual(value);
    expect(comparable(plain(await service.call("export_backup")))).toEqual(backup);
    await service.stop();
  });
}

test("files", async () => {
  for (const f of fixtures.files) {
    const raw = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
    if (f.ok) expect(await parseImport(raw), f.name).toEqual({ name: "тест", value: [] });
    else await expect(parseImport(raw), f.name).rejects.toThrow("The file is not a configuration");
  }
  await expect(parseImport(new Uint8Array((4 << 20) + 1))).rejects.toThrow("too large");
  expect(toHex(fromHex("00ff"))).toBe("00ff");
});
