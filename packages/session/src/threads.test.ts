import { describe, expect, it } from "vitest";
import { addCard, createSession, createThread, deleteItem, deleteThread, editCard, mergeSpeakCommit, searchThreads, type Session } from "./session";

function withThreads(): Session {
  const lines = (text: string) => [{ role: "user" as const, text }, { role: "assistant" as const, text: `**${text}**について、[りんご](record:item/p1)を見ました。` }];
  return {
    ...createSession(),
    activeThreadId: "t2",
    threads: [
      { id: "t1", title: "屋根の相談", titleLocked: false, updatedAt: 1, lines: lines("雨もりの見積もり") },
      { id: "t2", title: "在庫", titleLocked: false, updatedAt: 3, lines: lines("ＡＢＣ商会の納期") },
      { id: "t3", title: "新しい会話", titleLocked: false, updatedAt: 2, lines: [] }
    ]
  };
}

describe("会話を消す・探す", () => {
  it("開いている会話を消したら、何も開いていない画面にする", () => {
    const next = deleteThread(withThreads(), "t2");
    expect(next.threads.map((thread) => thread.id)).toEqual(["t1", "t3"]);
    expect(next.activeThreadId).toBeNull();
    expect(createThread(next, 9).activeThreadId).not.toBeNull();
  });

  it("ほかの会話を消しても、開いている会話は変わらない。ない id では何もしない", () => {
    expect(deleteThread(withThreads(), "t1").activeThreadId).toBe("t2");
    const session = withThreads();
    expect(deleteThread(session, "t9")).toBe(session);
  });

  it("返答や定期実行の間に消した会話は、終わったあとの保存で戻らない", () => {
    const base = withThreads();
    const spoken: Session = { ...base, threads: base.threads.map((thread) => (thread.id === "t2" ? { ...thread, lines: [...thread.lines, { role: "assistant" as const, text: "報告" }] } : thread)) };
    const merged = mergeSpeakCommit(deleteThread(base, "t2"), spoken, "t2", base);
    expect(merged.threads.map((thread) => thread.id)).toEqual(["t1", "t3"]);
    expect(merged.activeThreadId).toBeNull();
    // 回している間に作った会話は残す。
    const made: Session = { ...spoken, activeThreadId: "t4", threads: [...spoken.threads, { id: "t4", title: "定期", titleLocked: false, updatedAt: 9, lines: [] }] };
    expect(mergeSpeakCommit(deleteThread(base, "t1"), made, "t4", base).threads.map((thread) => thread.id)).toEqual(["t2", "t3", "t4"]);
  });

  it("題と発言から探し、全角と半角を区別しない", () => {
    expect(searchThreads(withThreads(), "屋根").map((row) => row.id)).toEqual(["t1"]);
    const hit = searchThreads(withThreads(), "abc商会")[0];
    expect(hit?.id).toBe("t2");
    expect(hit?.snippet).toContain("ABC商会の納期");
    expect(hit?.snippet).not.toMatch(/\*\*|record:/);
    expect(searchThreads(withThreads(), "  ")).toEqual([]);
    expect(searchThreads(withThreads(), "ない語")).toEqual([]);
  });
});

describe("カードを直す・消す", () => {
  it("件名と本文を直し、空の件名は受けない", () => {
    const made = addCard(createSession(), "買い出し", 1);
    const id = [...made.desk.board.cards.keys()][0]!;
    const edited = editCard(made, id, { title: "買い出し（土曜）", body: "牛乳" }, 2);
    expect(edited.desk.board.cards.get(id)).toMatchObject({ title: "買い出し（土曜）", body: "牛乳", state: "未着手" });
    const refused = editCard(edited, id, { title: " ", body: "" }, 3);
    expect(refused.desk.board.cards.get(id)?.title).toBe("買い出し（土曜）");
    expect(refused.desk.notice).toContain("件名");
    const gone = deleteItem(edited, "card", id, 4);
    expect(gone.desk.board.cards.get(id)?.deletedAt ?? 0).not.toBeNull();
    expect(gone.desk.notice).toBeNull();
  });
});
