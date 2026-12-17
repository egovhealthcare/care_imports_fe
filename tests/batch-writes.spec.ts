import { expect, test } from "@playwright/test";

import {
  BATCH_LIMIT,
  runBatchedWrites,
  type BatchResponse,
  type WriteRequest,
} from "../src/Utils/runBatchedWrites";

/** Stand-in for care's /batch_requests/: only an all-2xx batch commits; a 5xx stops it early. */
function fakeCare(outcome: (id: string, batch: string[]) => number) {
  const committed: string[] = [];
  const calls: string[][] = [];
  const send = async (requests: WriteRequest[]): Promise<BatchResponse> => {
    const ids = requests.map((r) => r.body.id as string);
    calls.push(ids);
    const results: NonNullable<BatchResponse["results"]> = [];
    for (const id of ids) {
      const status = outcome(id, ids);
      if (status >= 500) {
        results.push({ status_code: status });
        return { status: 500, results };
      }
      results.push({
        status_code: status,
        data:
          status < 300
            ? { id }
            : { errors: [{ loc: ["name"], msg: `bad ${id}`, type: "x" }] },
      });
    }
    if (results.some((r) => r.status_code > 299)) {
      return { status: 400, results };
    }
    committed.push(...ids);
    return { status: 200, results };
  };
  return { send, committed, calls };
}

const writes = (n: number): WriteRequest[] =>
  Array.from({ length: n }, (_, i) => ({
    url: "/api/v1/thing/",
    method: "POST",
    body: { id: `r${i}` },
  }));

test.describe("runBatchedWrites", () => {
  test("sends nothing for no rows", async () => {
    const care = fakeCare(() => 201);
    expect(await runBatchedWrites([], care.send)).toEqual([]);
    expect(care.calls).toHaveLength(0);
  });

  test("sends BATCH_LIMIT rows per call and keeps input order", async () => {
    const care = fakeCare(() => 201);
    const results = await runBatchedWrites(writes(45), care.send);

    expect(care.calls.map((c) => c.length)).toEqual([BATCH_LIMIT, 20, 5]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(
      results.map((r) => (r.ok ? (r.data as { id: string }).id : "")),
    ).toEqual(writes(45).map((w) => w.body.id));
    expect(care.committed).toHaveLength(45);
  });

  test("drops failed rows and resends the rest once", async () => {
    const care = fakeCare((id) => (id === "r2" || id === "r5" ? 400 : 201));
    const results = await runBatchedWrites(writes(8), care.send);

    expect(care.calls).toHaveLength(2);
    expect(care.calls[1]).toEqual(["r0", "r1", "r3", "r4", "r6", "r7"]);
    expect(results.filter((r) => !r.ok)).toHaveLength(2);
    expect(results[2]).toEqual({
      ok: false,
      reason: expect.stringContaining("bad r2"),
    });
    expect(results[5]).toEqual({
      ok: false,
      reason: expect.stringContaining("bad r5"),
    });
    expect(care.committed.sort()).toEqual(
      ["r0", "r1", "r3", "r4", "r6", "r7"].sort(),
    );
  });

  test("keeps dropping until a call succeeds when a retry fails differently", async () => {
    const care = fakeCare((id, batch) =>
      id === "r1" ? 400 : id === "r3" && !batch.includes("r1") ? 409 : 201,
    );
    const results = await runBatchedWrites(writes(5), care.send);

    expect(care.calls).toHaveLength(3);
    expect(results.map((r) => r.ok)).toEqual([true, false, true, false, true]);
    expect(care.committed.sort()).toEqual(["r0", "r2", "r4"]);
  });

  test("drops the row that hit a 5xx and resends the rest", async () => {
    const care = fakeCare((id) => (id === "r3" ? 500 : 201));
    const results = await runBatchedWrites(writes(6), care.send);

    expect(care.calls).toHaveLength(2);
    expect(care.calls[1]).toEqual(["r0", "r1", "r2", "r4", "r5"]);
    expect(results[3]).toEqual({ ok: false, reason: "Request failed (500)" });
    expect(care.committed.sort()).toEqual(["r0", "r1", "r2", "r4", "r5"]);
  });

  test("fails the whole chunk when the request itself fails", async () => {
    const send = async (): Promise<BatchResponse> => {
      throw new Error("Network Error");
    };
    const results = await runBatchedWrites(writes(3), send);

    expect(results).toEqual(
      Array(3).fill({ ok: false, reason: "Network Error" }),
    );
  });

  test("fails the whole chunk when a 400 has no per-row results", async () => {
    let calls = 0;
    const send = async (): Promise<BatchResponse> => {
      calls++;
      return { status: 400 };
    };
    const results = await runBatchedWrites(writes(3), send);

    expect(calls).toBe(1);
    expect(results.every((r) => !r.ok)).toBe(true);
  });

  test("every good row commits exactly once, no bad row ever commits", async () => {
    let seed = 42;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;

    for (let round = 0; round < 200; round++) {
      const n = 1 + Math.floor(rand() * 60);
      const statusOf = new Map(
        writes(n).map((w) => {
          const x = rand();
          return [w.body.id as string, x < 0.15 ? 400 : x < 0.2 ? 500 : 201];
        }),
      );
      const care = fakeCare((id) => statusOf.get(id)!);
      const results = await runBatchedWrites(writes(n), care.send);

      const good = [...statusOf].filter(([, s]) => s < 300).map(([id]) => id);
      expect(care.committed.sort()).toEqual(good.sort());
      expect(new Set(care.committed).size).toBe(care.committed.length);
      results.forEach((r, i) => {
        expect(r.ok).toBe(statusOf.get(`r${i}`)! < 300);
      });
      expect(care.calls.every((c) => c.length <= BATCH_LIMIT)).toBe(true);
    }
  });
});
