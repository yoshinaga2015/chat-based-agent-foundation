import { describe, expect, it } from "vitest";
import { speakLogSseResponse, tokenBatches } from "./speak-sse";

describe("返答の流し方", () => {
  it("小片は多くても8回に分けて流し、文はそのまま", () => {
    const tokens = Array.from({ length: 100 }, (_, index) => `${index},`);
    const batches = tokenBatches(tokens);
    expect(batches.length).toBeLessThanOrEqual(8);
    expect(batches.join("")).toBe(tokens.join(""));
    expect(tokenBatches(["a", "b"])).toEqual(["a", "b"]);
    expect(tokenBatches([])).toEqual([]);
  });

  it("何も来ない間は、読みに行く間隔を広げる", async () => {
    let calls = 0;
    const startedAt = Date.now();
    const response = speakLogSseResponse("r1", async () => {
      calls += 1;
      const done = Date.now() - startedAt > 1500;
      return { status: done ? "done" : "running", events: done ? [{ name: "done", data: {} }] : [] };
    }, {}, 10);
    await response.text();
    // 10ms 固定なら 150 回前後。間隔を広げると 10 回前後で済む。
    expect(calls).toBeLessThan(20);
  });
});
