import { describe, expect, it } from "vitest";
import { createSession, mergeCommit, mergeSpeakCommit, type Session } from "./session";
import { merge3 } from "./merge3";

describe("三方向の併合", () => {
  it("片方だけが変えた所は変えた側を採り、両方が変えた葉は自分を採る", () => {
    const base = { a: 1, b: { c: 1, d: 1 }, e: "x" };
    const ours = { a: 2, b: { c: 1, d: 2 }, e: "ours" };
    const theirs = { a: 1, b: { c: 3, d: 1 }, e: "theirs", f: true };
    expect(merge3(base, ours, theirs)).toEqual({ a: 2, b: { c: 3, d: 2 }, e: "ours", f: true });
  });

  it("Map はキーごとに併合し、消したキーは消す", () => {
    const base = new Map([["p1", { price: 1, rosenka: null as number | null }], ["p2", { price: 2, rosenka: null }]]);
    const ours = new Map([["p1", { price: 10, rosenka: null as number | null }]]);
    const theirs = new Map([["p1", { price: 1, rosenka: 120000 }], ["p2", { price: 2, rosenka: null }], ["p3", { price: 3, rosenka: null }]]);
    expect([...merge3(base, ours, theirs)]).toEqual([["p1", { price: 10, rosenka: 120000 }], ["p3", { price: 3, rosenka: null }]]);
  });

  it("id を持つ配列は id ごとに、追記の配列は両方の追加を残す", () => {
    const base = [{ id: "t1", title: "a", lines: [1] }];
    const ours = [{ id: "t1", title: "a", lines: [1, 2] }, { id: "t2", title: "new", lines: [] }];
    const theirs = [{ id: "t1", title: "renamed", lines: [1, 9] }];
    expect(merge3(base, ours, theirs)).toEqual([{ id: "t1", title: "renamed", lines: [1, 9, 2] }, { id: "t2", title: "new", lines: [] }]);
    expect(merge3([1], [1, 2], [1, 3])).toEqual([1, 3, 2]);
  });

  it("集合は自分の追加と削除をほかの側に当てる", () => {
    expect([...merge3(new Set(["a", "b"]), new Set(["a", "c"]), new Set(["a", "b", "d"]))].sort()).toEqual(["a", "c", "d"]);
  });
});

function withDomain(session: Session, domain: unknown): Session {
  return { ...session, desk: { ...session.desk, domain } };
}

describe("保存の併合", () => {
  it("返答の間に外から書かれたパックの記録を、ターンを始めたときの状態で上書きしない", () => {
    const start = withDomain(createSession(), { tries: [{ itemId: "i1", at: 1 }], book: { notes: "" } });
    const threadId = start.activeThreadId!;
    // ターンはメモを書いた。
    const spoken = withDomain(start, { tries: [{ itemId: "i1", at: 1 }], book: { notes: "メモ" } });
    // その間に外の走らせ先が、読めなかった理由を書いた。
    const latest = withDomain(start, { tries: [{ itemId: "i1", at: 1, reason: "読めなかった" }], book: { notes: "" } });
    const merged = mergeSpeakCommit(latest, spoken, threadId, start);
    expect(merged.desk.domain).toEqual({ tries: [{ itemId: "i1", at: 1, reason: "読めなかった" }], book: { notes: "メモ" } });
    // base を渡さない古い呼び方は、これまでどおりターンの机を採る。
    expect(mergeSpeakCommit(latest, spoken, threadId).desk.domain).toEqual(spoken.desk.domain);
  });

  it("短い操作の保存も、読んだあとにほかが保存したものを残す", () => {
    const base = withDomain(createSession(), { value: 1, other: 1 });
    const next = withDomain(base, { value: 2, other: 1 });
    const latest = { ...withDomain(base, { value: 1, other: 5 }), seq: base.seq + 3 };
    const merged = mergeCommit(base, next, latest);
    expect(merged.desk.domain).toEqual({ value: 2, other: 5 });
    expect(merged.seq).toBe(base.seq + 3);
  });
});
