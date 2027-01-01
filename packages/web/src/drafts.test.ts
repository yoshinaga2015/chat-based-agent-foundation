import { afterEach, describe, expect, it, vi } from "vitest";
import { readDraft, saveDraft } from "./drafts";

afterEach(() => vi.unstubAllGlobals());

function memory(): void {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
}

describe("会話ごとの書きかけ", () => {
  it("会話ごとに覚え、空にしたら忘れる", () => {
    memory();
    saveDraft("t1", "続きを");
    saveDraft("t2", "別の話");
    expect([readDraft("t1"), readDraft("t2"), readDraft("t3")]).toEqual(["続きを", "別の話", ""]);
    saveDraft("t1", "");
    expect(readDraft("t1")).toBe("");
  });

  it("古いものから捨て、保存できない環境でも落ちない", () => {
    memory();
    for (let index = 0; index < 40; index += 1) saveDraft(`t${index}`, "x");
    expect(readDraft("t0")).toBe("");
    expect(readDraft("t39")).toBe("x");
    vi.stubGlobal("localStorage", { getItem: () => "{壊れた", setItem: () => { throw new Error("full"); } });
    expect(() => saveDraft("t1", "a")).not.toThrow();
    expect(readDraft("t1")).toBe("");
  });
});
