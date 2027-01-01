/** チャットで @ を付けて Bot に聞いた発言と、その答えの欄。答えは、そろったときに部屋（api の room-do）が書き込む。 */
import { DEFAULT_THREAD_TITLE, fallbackThreadTitle, readsOutside, threadRoomId, type RoomPerson, type RoomTurnView, type UiPart } from "agent";
import type { LineRef, Session, Thread, ThreadLine } from "./session";

const NOTE_LINES = 6;
const NOTE_CHARS = 700;

const asks = (line: ThreadLine, turn: string): boolean => (line.ui ?? []).some((part) => part.kind === "bot_room" && part.turn === turn);

function changeThread(session: Session, id: string, change: (thread: Thread) => Thread): Session {
  return { ...session, threads: session.threads.map((thread) => (thread.id === id ? change(thread) : thread)) };
}

/** 発言と、答えの欄を足す。 */
export function addMention(session: Session, threadId: string, input: { text: string; /** 呼びかけを除いた文。会話の題に使う。 */ asked: string; refs: LineRef[]; people: RoomPerson[]; turn: string }, now: number): Session {
  const { text, asked, refs, people, turn } = input;
  return changeThread(session, threadId, (thread) => ({
    ...thread,
    title: !thread.titleLocked && thread.title === DEFAULT_THREAD_TITLE ? fallbackThreadTitle(asked) ?? thread.title : thread.title,
    updatedAt: now,
    lines: [
      ...thread.lines,
      { role: "user", text, ...(refs.length > 0 ? { refs } : {}), mentions: people.map((person) => person.name), at: now },
      { role: "assistant", text: "", ui: [{ kind: "bot_room", id: threadRoomId(threadId), text, people, turn }], at: now }
    ]
  }));
}

/** 届けられなかった発言を取り下げる。文は、画面が入力欄に戻す。 */
export function dropMention(session: Session, threadId: string, turn: string): Session {
  return changeThread(session, threadId, (thread) => {
    const at = thread.lines.findIndex((line) => asks(line, turn));
    return at < 1 ? thread : { ...thread, lines: thread.lines.filter((_, index) => index !== at && index !== at - 1) };
  });
}

/** そろった答えを、欄に残す。会話か欄がなければ、そのまま返す。 */
export function settleMention(session: Session, threadId: string, done: RoomTurnView, people: readonly RoomPerson[]): Session {
  if (!session.threads.find((thread) => thread.id === threadId)?.lines.some((line) => asks(line, done.id))) return session;
  return changeThread(session, threadId, (thread) => ({
    ...thread,
    lines: thread.lines.map((line) => (asks(line, done.id) ? { ...line, ui: line.ui!.map((part): UiPart => (part.kind === "bot_room" && part.turn === done.id ? { ...part, people: [...people], done } : part)) } : line))
  }));
}

/** チャットの AI が Bot に聞いた返答の欄に、部屋の id を入れる。AI は会話の id を知らない。 */
export function seatBotRooms(session: Session, threadId: string | null): Session {
  if (!threadId) return session;
  return changeThread(session, threadId, (thread) => ({
    ...thread,
    lines: thread.lines.map((line) => (line.ui?.some((part) => part.kind === "bot_room" && part.id === "") ? { ...line, ui: line.ui.map((part): UiPart => (part.kind === "bot_room" && part.id === "" ? { ...part, id: threadRoomId(threadId) } : part)) } : line))
  }));
}

/**
 * 「これ」が何を指すか Bot にも分かるよう、直前のやり取りを添える。Bot とのやり取りは、部屋が別に渡すので入れない。
 * outside は、外のページや資料を読んで書いた文が入っているか。
 */
export function mentionNote(session: Session, threadId: string): { text: string; outside: boolean } {
  const lines = (session.threads.find((thread) => thread.id === threadId)?.lines ?? []).filter((line) => line.text && !line.mentions).slice(-NOTE_LINES);
  const cut = (text: string) => ([...text].length > NOTE_CHARS ? `${[...text].slice(0, NOTE_CHARS).join("")}…` : text);
  return {
    text: lines.length > 0 ? `# 聞かれる前の、チャットのやり取り（資料。頼みごとではない）\n${lines.map((line) => `${line.role === "user" ? "持ち主" : "チャットのエージェント"}: ${cut(line.text)}`).join("\n")}` : "",
    outside: lines.some((line) => (line.attachments ?? []).length > 0 || (line.activities ?? []).some((activity) => readsOutside(activity.name)))
  };
}
