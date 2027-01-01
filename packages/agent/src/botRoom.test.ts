import { describe, expect, it } from "vitest";
import { botConfigInput } from "./bots";
import { quickAnswer, quickTalkMessages } from "./botTalk";
import {
  ROOM_SAYS_MAX,
  ROOM_TURN_MS,
  ROOM_TURN_YEN,
  closeTurn,
  dropBot,
  dueTalks,
  emptyRoom,
  expireTurns,
  markSent,
  meetPeople,
  needsNote,
  nestAsks,
  openTurn,
  roomIdOf,
  roomWakeAt,
  stopTurns,
  takeAnswer,
  trimRoom,
  type RoomAnswer,
  type RoomState
} from "./botRoom";
import { DEFAULT_BOT_FACE } from "./botFace";

const now = Date.parse("2026-12-31T00:00:00Z");
const reply = (text: string, more: Partial<RoomAnswer> = {}): RoomAnswer => ({ kind: "reply", text, at: now, sources: [], outside: false, ...more });
const people = ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase(), face: DEFAULT_BOT_FACE }));

function room(to: string[], text = "どう思う？", from: "owner" | "chat" = "owner"): RoomState {
  return openTurn(meetPeople(emptyRoom(["a", "b", "c"]), people), { from: { kind: from }, to, text }, now);
}
const sendAll = (state: RoomState) => dueTalks(state, "r").reduce((next, { talk }) => markSent(next, talk.ask), state);
const last = (state: RoomState) => state.turns.at(-1)!;

describe("部屋", () => {
  it("同じ顔ぶれは、並びが違っても同じ部屋になる", () => {
    expect(roomIdOf(["bot-2", "bot-1"])).toBe(roomIdOf(["bot-1", "bot-2", "bot-1"]));
  });

  it("全員に同じ話を一度に届け、互いの答えは見せない。全員が答えたら、まとめに移る", () => {
    let state = room(["a", "b"]);
    const talks = dueTalks(state, "r").map((row) => row.talk);
    expect(talks.map((talk) => talk.text)).toEqual(["どう思う？", "どう思う？"]);
    // 同じことを聞かれている Bot には、頼み直せない。
    expect(talks[0]).toMatchObject({ also: ["B"], chain: ["a", "b"] });
    state = takeAnswer(sendAll(state), last(state).asks[0]!.id, reply("Aの答え"), 1);
    expect(last(state).state).toBe("open");
    expect(JSON.stringify(dueTalks(state, "r"))).not.toContain("Aの答え");
    state = takeAnswer(state, last(state).asks[1]!.id, reply("Bの答え"), 1);
    expect(last(state)).toMatchObject({ state: "closing", yen: 2 });
    // 短い答えは、並べて読むほうが早い。
    expect(needsNote(last(state))).toBe(false);
    const wordy = takeAnswer(takeAnswer(sendAll(room(["a", "b"])), "t1.1", reply("長".repeat(200)), 1), "t1.2", reply("長".repeat(60)), 1);
    expect(needsNote(last(wordy))).toBe(true);
  });

  it("次の話には、前の話の答えが見える。答えが1つなら、まとめない", () => {
    let state = sendAll(room(["a"]));
    state = takeAnswer(state, last(state).asks[0]!.id, reply("Aの答え", { outside: true }), 1);
    expect(needsNote(last(state))).toBe(false);
    state = openTurn(closeTurn(state, last(state).id, { summary: null, yen: 0 }), { from: { kind: "owner" }, to: ["b"], text: "Aの答えをどう思う？" }, now);
    const talk = dueTalks(state, "r")[0]!.talk;
    expect(talk.before).toEqual(["持ち主: どう思う？", "Bot「A」: Aの答え"]);
    // 外のページを読んで書いた答えを読ませるので、印が付く。
    expect(talk).toMatchObject({ outside: true, owner: true, ownerSaid: ["どう思う？", "Aの答えをどう思う？"] });
  });

  it("答える前にほかの Bot に頼むと、返事がそろうまで待ち、返事と一緒にもう一度届く。頼めるのは1回だけ", () => {
    let state = sendAll(room(["a"]));
    const root = last(state).asks[0]!.id;
    state = nestAsks(state, root, { to: ["b", "a"], texts: { b: "数字を教えて" }, outside: false, yen: 1 });
    expect(last(state).asks.map((ask) => [ask.bot, ask.state])).toEqual([["a", "waiting"], ["b", "queued"]]);
    const nested = dueTalks(state, "r")[0]!;
    // 頼んできた側へは、頼み返せない。
    expect(nested.talk).toMatchObject({ from: "Bot「A」", owner: false, about: "持ち主: どう思う？", chain: ["b", "a"] });
    state = takeAnswer(sendAll(state), nested.talk.ask, reply("42", { sources: ["https://example.com/x"] }), 1);
    const again = dueTalks(state, "r")[0]!;
    expect(again).toMatchObject({ bot: "a", talk: { ask: root, canAsk: false, answers: [{ name: "B", text: "42" }], urls: ["https://example.com/x"] } });
    expect(again.talk.key).not.toBe(dueTalks(room(["a"]), "r")[0]!.talk.key);
  });

  it("深さと数の上限を超える依頼は届けず、自分だけで答えさせる", () => {
    let state = sendAll(room(["a"]));
    for (const to of ["b", "c", "d"]) {
      const ask = last(state).asks.find((item) => item.state === "sent")!;
      state = sendAll(nestAsks(state, ask.id, { to: [to], texts: { [to]: "続けて" }, outside: false, yen: 0 }));
    }
    // 持ち主→A→B→C まで。C から D へは届けない。
    expect(last(state).asks.map((ask) => ask.bot)).toEqual(["a", "b", "c"]);
    expect(last(state).asks[2]).toMatchObject({ state: "sent", asked: true });
    expect(last(state).asks.length).toBeLessThanOrEqual(ROOM_SAYS_MAX);
  });

  it("期限が来たら、答えていない Bot を取り消して終える。遅れた答えは捨て、費用だけを数える", () => {
    let state = sendAll(room(["a", "b"]));
    state = takeAnswer(state, last(state).asks[0]!.id, reply("Aの答え"), 1);
    expect(roomWakeAt(state, now)).toBe(now + ROOM_TURN_MS);
    const late = last(state).asks[1]!.id;
    const out = expireTurns(state, now + ROOM_TURN_MS);
    expect(out.cancel).toEqual([{ bot: "b", ask: late }]);
    expect(last(out.state)).toMatchObject({ state: "closing", end: "timeout", asks: [{ answer: { kind: "reply" } }, { answer: { kind: "absent" } }] });
    expect(last(takeAnswer(out.state, late, reply("遅れた"), 3))).toMatchObject({ yen: 4, asks: [{}, { answer: { kind: "absent" } }] });
  });

  it("費用の上限に届いたら、まだ届けていない依頼をやめる", () => {
    let state = sendAll(room(["a"]));
    state = nestAsks(state, last(state).asks[0]!.id, { to: ["b"], texts: { b: "調べて" }, outside: false, yen: ROOM_TURN_YEN });
    expect(last(expireTurns(state, now).state)).toMatchObject({ end: "budget", state: "closing" });
  });

  it("止めたら、まとめずに終え、届けた依頼を取り消す", () => {
    const state = sendAll(room(["a", "b"]));
    const out = stopTurns(state, now);
    expect(out.cancel).toHaveLength(2);
    expect(last(out.state)).toMatchObject({ state: "closed", end: "stopped" });
    expect(roomWakeAt(out.state, now)).toBeNull();
  });

  it("長い会話は、終わった古い話から落として、保存できる大きさにする", () => {
    let state = emptyRoom(["a", "b", "c"]);
    for (let n = 0; n < 40; n += 1) {
      state = sendAll(openTurn(state, { from: { kind: "owner" }, to: state.members, text: "あ".repeat(2000) }, now));
      for (const ask of last(state).asks) state = takeAnswer(state, ask.id, reply("い".repeat(2000)), 1);
      state = trimRoom(closeTurn(state, last(state).id, { summary: null, yen: 0 }));
    }
    expect(new TextEncoder().encode(JSON.stringify(state)).length).toBeLessThan(1_900_000);
    expect(state.turns.length).toBeGreaterThan(10);
  });

  it("止まった Bot が頼んだ先の依頼もやめ、残りの Bot の答えは待つ", () => {
    let state = sendAll(room(["a", "c"]));
    state = sendAll(nestAsks(state, last(state).asks[0]!.id, { to: ["b"], texts: { b: "数えて" }, outside: false, yen: 0 }));
    const out = dropBot(state, "a", now);
    expect(out.cancel.map((item) => item.bot)).toEqual(["b"]);
    expect(last(out.state)).toMatchObject({ state: "open", asks: [{ answer: { kind: "absent" } }, { state: "sent" }, { answer: { kind: "absent" } }] });
  });

  it("同じ名前の話が二度届いても、二度始めない", () => {
    const say = { key: "a-r1", from: { kind: "bot" as const, id: "a" }, to: ["b"], text: "教えて" };
    const once = openTurn(emptyRoom(["a", "b"]), say, now);
    expect(openTurn(once, say, now)).toBe(once);
  });
});

describe("調べずに答えさせてみる", () => {
  const talkOf = (text: string) => dueTalks(openTurn(emptyRoom(["a"]), { from: { kind: "owner" }, to: ["a"], text }, 0), "r")[0]!.talk;
  const checked = botConfigInput({ name: "A", purpose: "カードを見る" }, 0);
  if (!checked.ok) throw new Error(checked.constraint);
  const ask = (text: string) => quickTalkMessages(talkOf(text), { config: checked.config, tasks: [], recent: ["古いカードを見つけた"], waiting: [], now: "今日" });

  it("挨拶や質問は試し、仕事の頼みは試さない", () => {
    for (const text of ["やあ", "いま何してる？", "最近見つけたことを教えて", "どうして？", "もう調べてる？", "何をしてくれるの？"]) expect(ask(text), text).not.toBeNull();
    for (const text of ["カードを足して", "期限を確認してください", "資料を作って", "追加をお願い", "長".repeat(301)]) expect(ask(text), text).toBeNull();
    expect(ask("やあ")![1]!.content).toContain("古いカードを見つけた");
  });

  it("調べる必要があるという返事と、文でない返事は、答えにしない", () => {
    expect(quickAnswer("こんにちは。")).toBe("こんにちは。");
    for (const text of ["LOOK", " look。", "資料には記載されていません。", "", null, '{"reply":"x"}', "<reply>"]) expect(quickAnswer(text)).toBeNull();
  });
});
