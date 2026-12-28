import { describe, expect, it } from "vitest";
import { takeSeenHeader, type SeenUpload } from "./seenSync";

describe("前に見た状態を要求に相乗りさせる（試作）", () => {
  it("上限に収まる分だけ添え、残りは次の要求に回す", () => {
    const rows = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`行${index}`, "0123abcd"]));
    const source: SeenUpload = { "fudo-ai-seen:pack": Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`s${index}`, { at: index, rows }])) };
    const first = takeSeenHeader(source, 6000);
    expect(first).not.toBeNull();
    expect(first!.length).toBeLessThanOrEqual(6000);
    const sent = Object.keys(JSON.parse(decodeURIComponent(first!))["fudo-ai-seen:pack"]);
    const left = Object.keys(source["fudo-ai-seen:pack"] ?? {});
    expect(sent.length + left.length).toBe(10);
    expect(left.length).toBeGreaterThan(0);
    while (takeSeenHeader(source, 6000)) { /* 残りを送り切る */ }
    expect(source).toEqual({});
    expect(takeSeenHeader(source)).toBeNull();
  });
});
