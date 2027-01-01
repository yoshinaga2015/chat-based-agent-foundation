import { describe, expect, it } from "vitest";
import type { RoomTurnView } from "agent";
import { addMention, dropMention, settleMention } from "./mention";
import { createSession, createThread, mergeSpeakCommit, searchThreads, type Session } from "./session";

const people = [{ id: "bot-1", name: "整理役", face: { shape: 1, color: "blue" as const } }];
const done: RoomTurnView = { id: "m-1", at: 1, from: { kind: "owner" }, text: "残りは？", open: false, closing: false, end: "done", summary: null, yen: 1, asks: [{ id: "m-1.1", bot: "bot-1", by: null, text: "残りは？", state: "done", answer: { kind: "reply", text: "未着手は三枚です", sources: [] } }] };
const started = (): Session => createThread(createSession(), 1);
const ask = (session: Session, turn = "m-1") => addMention(session, session.activeThreadId!, { text: "@整理役 残りは？", asked: "残りは？", refs: [], people, turn }, 2);
const linesOf = (session: Session) => session.threads[0]!.lines;

describe("チャットで Bot に聞く", () => {
  it("発言から題を付け、そろった答えを欄に残す。答えの言葉でも会話を探せる", () => {
    const asked = ask(started());
    expect(asked.threads[0]!.title).toBe("残りは");
    const settled = settleMention(asked, asked.activeThreadId!, done, people);
    expect(linesOf(settled)[1]!.ui![0]).toMatchObject({ kind: "bot_room", done: { id: "m-1" } });
    expect(searchThreads(settled, "三枚")).toMatchObject([{ snippet: expect.stringContaining("未着手は三枚です") }]);
  });

  it("消えた会話には書かず、取り下げた発言は跡を残さない", () => {
    const asked = ask(started());
    expect(settleMention(asked, "t9", done, people)).toBe(asked);
    expect(linesOf(dropMention(asked, asked.activeThreadId!, "m-1"))).toEqual([]);
  });

  it("答えを待つ間に並んで走った返答と、互いに消し合わない", () => {
    const base = ask(started());
    const id = base.activeThreadId!;
    const spoken: Session = { ...base, threads: base.threads.map((thread) => ({ ...thread, lines: [...thread.lines, { role: "user" as const, text: "別の話", at: 3 }, { role: "assistant" as const, text: "はい", at: 4 }] })) };
    const merged = mergeSpeakCommit(settleMention(base, id, done, people), spoken, id, base);
    expect(linesOf(merged)).toHaveLength(4);
    expect(linesOf(merged)[1]!.ui![0]).toMatchObject({ done: { id: "m-1" } });
    expect(linesOf(merged)[3]!.text).toBe("はい");
  });
});
