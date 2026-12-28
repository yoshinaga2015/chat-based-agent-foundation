import { describe, expect, it } from "vitest";
import { SEEN_MAX_SCOPES, cleanSeen, mergeSeen, parseSeenHeader } from "./seen";

const entry = (at: number, rows: Record<string, string> = { a: "0123abcd" }) => ({ at, rows });

describe("画面の「前に見た状態」（試作）", () => {
  it("見出しを読み、形の合わない部分と、決まった置き場以外を捨てる", () => {
    const raw = encodeURIComponent(JSON.stringify({
      "fudo-ai-seen:shell": { cards: entry(5), bad: { at: "x", rows: {} }, rows: { at: 1, rows: { r: "not-a-hash" } } },
      other: { x: entry(1) }
    }));
    expect(parseSeenHeader(raw)).toEqual({ "fudo-ai-seen:shell": { cards: entry(5), rows: { at: 1, rows: {} } } });
    expect(parseSeenHeader("%E0%A4%A")).toBeNull();
    expect(parseSeenHeader("x".repeat(9000))).toBeNull();
    expect(cleanSeen([])).toBeNull();
  });

  it("見た時刻が後のものだけ採り、変わった置き場だけを書く対象にする", () => {
    const current = { "fudo-ai-seen:shell": { cards: entry(10, { a: "11111111" }) }, "fudo-ai-seen:pack": { list: entry(3) } };
    const older = mergeSeen(current, { "fudo-ai-seen:shell": { cards: entry(9, { a: "22222222" }) } });
    expect(older.changed).toEqual([]);
    const newer = mergeSeen(current, { "fudo-ai-seen:shell": { cards: entry(11, { a: "33333333" }), artifacts: entry(11) } });
    expect(newer.changed).toEqual(["fudo-ai-seen:shell"]);
    expect(newer.state["fudo-ai-seen:shell"]?.cards?.rows.a).toBe("33333333");
    expect(newer.state["fudo-ai-seen:pack"]).toEqual(current["fudo-ai-seen:pack"]);
  });

  it("一覧は上限まで。古く見たものから捨てる", () => {
    const many = Object.fromEntries(Array.from({ length: SEEN_MAX_SCOPES + 10 }, (_, index) => [`s${index}`, entry(index)]));
    const { state } = mergeSeen({}, { "fudo-ai-seen:pack": many });
    const scopes = Object.keys(state["fudo-ai-seen:pack"] ?? {});
    expect(scopes).toHaveLength(SEEN_MAX_SCOPES);
    expect(scopes[0]).toBe("s10");
  });
});
