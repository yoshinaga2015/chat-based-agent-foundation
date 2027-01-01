import { describe, expect, it } from "vitest";
import { botConfigInput, type BotConfig } from "./bots";
import { hideIds } from "./botRun";
import { plainAnswer, plainReport } from "./botTalk";
import {
  BOT_EVENT_DELAY_MS,
  addBotEvent,
  applyTaskUpdates,
  emptyBotState,
  settleBotRun,
  startBot,
  type BotState
} from "./botState";

const now = Date.parse("2026-12-31T03:00:00Z");
const HOUR = 60 * 60 * 1000;

function config(extra: Record<string, unknown> = {}): BotConfig {
  const checked = botConfigInput({ name: "見張り", purpose: "公式サイトの更新を見る", ...extra }, now);
  if (!checked.ok) throw new Error(checked.constraint);
  return checked.config;
}

describe("Bot の設定", () => {
  it("書かなければ、書き込みは提案までで始まる", () => {
    expect(config()).toMatchObject({ autonomy: "propose", selfWake: true, schedule: null, monthYen: 100 });
  });

  it("目的のない設定、知らないものを使う設定は断る", () => {
    expect(botConfigInput({ name: "a" }, now)).toMatchObject({ ok: false, field: "purpose" });
    expect(botConfigInput({ name: "a", purpose: "b", capabilities: ["mail"] }, now)).toMatchObject({ ok: false, field: "capabilities" });
    expect(botConfigInput({ name: "a", purpose: "b", autonomy: "free" }, now)).toMatchObject({ ok: false, field: "autonomy" });
  });

  it("直すときは、書かれていない項目を残す", () => {
    const base = config({ doneWhen: "3件そろう", never: ["申し込み"] });
    const edited = botConfigInput({ purpose: "別の目的" }, now, base);
    expect(edited).toMatchObject({ ok: true, config: { purpose: "別の目的", doneWhen: "3件そろう", never: ["申し込み"] } });
  });
});

describe("やること一覧", () => {
  it("足す、直す。書かなかった項目は残り、同じ題は重ねない", () => {
    const first = applyTaskUpdates(emptyBotState(), [{ title: "一次情報を探す" }, "表にまとめる"]);
    if (!first.ok) throw new Error(first.constraint);
    expect(first.tasks.map((task) => [task.id, task.state])).toEqual([["t1", "todo"], ["t2", "todo"]]);
    const second = applyTaskUpdates(first, [{ id: "t1", state: "done" }, { title: "表にまとめる" }]);
    if (!second.ok) throw new Error(second.constraint);
    expect(second.tasks.map((task) => [task.id, task.state])).toEqual([["t1", "done"], ["t2", "todo"]]);
    expect(second.changed).toBe(1);
  });

  it("無い id と、知らない状態は断る", () => {
    expect(applyTaskUpdates(emptyBotState(), [{ id: "t9", state: "done" }]).ok).toBe(false);
    expect(applyTaskUpdates(emptyBotState(), [{ title: "a", state: "済" }]).ok).toBe(false);
  });
});

describe("次に起きる時刻", () => {
  const start: BotState = { ...emptyBotState(), tasks: [{ id: "t1", title: "a", state: "todo" }], taskSeq: 1 };

  it("自分で言った時刻と予定の、早いほうに起きる。1時間より短くはならない", () => {
    const daily = config({ schedule: { kind: "daily", hour: 9, minute: 0 } });
    const next = Date.parse("2027-01-01T00:00:00Z");
    expect(settleBotRun(start, daily, { outcome: "progress", nextInHours: 0.1, taken: [] }, now).state).toMatchObject({ wakeAt: now + HOUR, wakeFor: "self" });
    expect(settleBotRun(start, daily, { outcome: "progress", nextInHours: 100, taken: [] }, now).state).toMatchObject({ wakeAt: next, wakeFor: "schedule" });
  });

  it("自分で決めてはいけない Bot は、言った時刻に起きない", () => {
    expect(settleBotRun(start, config({ selfWake: false }), { outcome: "progress", nextInHours: 2, taken: [] }, now).state.wakeAt).toBeNull();
  });

  it("その日の費用を使い切ったら、次の日に起きる", () => {
    const out = settleBotRun(start, config(), { outcome: null, stopped: "no_budget_day", taken: [] }, now);
    expect(out.state.wakeAt).toBe(Date.parse("2026-12-31T15:05:00Z"));
    expect(settleBotRun(start, config(), { outcome: null, stopped: "no_budget_month", taken: [] }, now).state.wakeAt).toBe(Date.parse("2026-12-31T15:05:00Z"));
    const early = Date.parse("2026-12-10T03:00:00Z");
    expect(settleBotRun(start, config(), { outcome: null, stopped: "no_budget_month", taken: [] }, early).state.wakeAt).toBe(Date.parse("2026-12-31T15:05:00Z"));
  });
});

describe("止まりどき", () => {
  it("終わりのある目的は、完了したら止まる。終わりのない目的は止まらない", () => {
    expect(settleBotRun(emptyBotState(), config({ doneWhen: "そろう" }), { outcome: "done", taken: [] }, now)).toMatchObject({ finished: true, state: { wakeAt: null } });
    expect(settleBotRun(emptyBotState(), config(), { outcome: "done", taken: [] }, now).finished).toBe(false);
  });

  it("前進のない回が3回続いたら、起きるのをやめて持ち主に聞く", () => {
    const goal = config({ doneWhen: "そろう" });
    let state = emptyBotState();
    for (let i = 0; i < 2; i += 1) state = settleBotRun(state, goal, { outcome: "no_change", taken: [] }, now).state;
    expect(state.wakeAt).not.toBeNull();
    const third = settleBotRun(state, goal, { outcome: "stuck", question: "会員のページを読んでよいですか", taken: [] }, now);
    expect(third).toMatchObject({ question: "会員のページを読んでよいですか", state: { wakeAt: null, question: "会員のページを読んでよいですか" } });
  });

  it("見張りの「変化なし」は、何回続いても聞かない", () => {
    let state = emptyBotState();
    for (let i = 0; i < 5; i += 1) state = settleBotRun(state, config(), { outcome: "no_change", taken: [] }, now).state;
    expect(state).toMatchObject({ idle: 0, question: null });
    expect(state.wakeAt).not.toBeNull();
  });

  it("途中の失敗は間をあけてやり直し、3回続いたら聞く。渡した出来事は残す", () => {
    const state = addBotEvent(emptyBotState(), { id: "e1", at: now, kind: "owner", text: "先に A を" }, now, true);
    const first = settleBotRun(state, config(), { outcome: null, stopped: "failed", taken: ["e1"] }, now);
    expect(first.state.inbox).toHaveLength(1);
    expect(first.state.wakeAt).toBe(now + 15 * 60 * 1000);
    const second = settleBotRun(first.state, config(), { outcome: null, stopped: "lost", taken: [] }, now);
    const third = settleBotRun(second.state, config(), { outcome: null, stopped: "failed", taken: [] }, now);
    expect(third.question).toContain("3回");
    expect(third.state.wakeAt).toBeNull();
  });
});

describe("出来事", () => {
  it("持ち主の言葉はすぐ起こし、承認は続けて来る分を待つ", () => {
    const told = addBotEvent(emptyBotState(), { id: "e1", at: now, kind: "owner", text: "急いで" }, now, true);
    expect(told.wakeAt).toBe(now);
    const approved = addBotEvent(emptyBotState(), { id: "e1", at: now, kind: "approved", text: "カード" }, now, true);
    expect(approved.wakeAt).toBe(now + BOT_EVENT_DELAY_MS);
  });

  it("質問への返事を待つあいだは、承認では起きない。返事で起きる", () => {
    const waiting: BotState = { ...emptyBotState(), question: "どちらにしますか", idle: 3 };
    expect(addBotEvent(waiting, { id: "e1", at: now, kind: "approved", text: "カード" }, now, true).wakeAt).toBeNull();
    expect(addBotEvent(waiting, { id: "e2", at: now, kind: "answer", text: "A" }, now, true)).toMatchObject({ wakeAt: now, question: null, idle: 0 });
  });

  it("止まっている Bot は起こさず、言葉だけ残す", () => {
    const state = addBotEvent(emptyBotState(), { id: "e1", at: now, kind: "owner", text: "次は B" }, now, false);
    expect(state).toMatchObject({ wakeAt: null });
    expect(state.inbox).toHaveLength(1);
    expect(startBot(state, now).wakeAt).toBe(now);
  });

  it("走っている間に来た出来事は、消さずに続けて見る", () => {
    const state = addBotEvent(emptyBotState(), { id: "e2", at: now, kind: "owner", text: "あとから" }, now, true);
    const out = settleBotRun(state, config(), { outcome: "progress", taken: ["e1"] }, now);
    expect(out.state.inbox.map((event) => event.id)).toEqual(["e2"]);
    expect(out.state.wakeAt).toBe(now + 1000);
  });
});

describe("質問と持ち主の言葉の行き違い", () => {
  const told = addBotEvent(emptyBotState(), { id: "e2", at: now, kind: "owner", text: "A にして" }, now, true);

  it("聞こうとした回の間に持ち主が言っていたら、聞かずにそれを読みに起きる", () => {
    const out = settleBotRun(told, config(), { outcome: "ask", question: "A と B のどちらにしますか", taken: [] }, now);
    expect(out).toMatchObject({ question: null, state: { question: null, wakeAt: now + 1000 } });
  });

  it("失敗が続いたときは、言葉が残っていても起き続けない", () => {
    const out = settleBotRun({ ...told, failures: 2 }, config(), { outcome: null, stopped: "lost", taken: [] }, now);
    expect(out.state).toMatchObject({ wakeAt: null, failures: 3 });
  });
});

describe("持ち主に見せる文", () => {
  const names = new Map([["card-15-1798032206194", "屋根の確認"], ["card-16", "外の確認"], ["card-17", "中の確認"], ["roof-workshop-note", "早見表"], ["art-7e19f4d3", "比べた表"], ["p-000123", ""]]);
  const shown = (text: string) => hideIds(text, names);

  it("文の中の記録の id を、題に置き換える", () => {
    expect(shown("card-15-1798032206194 の内容を確認し、カードを提案する")).toBe("「屋根の確認」の内容を確認し、カードを提案する");
    expect(shown("まず card-16、card-17 を読む")).toBe("まず「外の確認」、「中の確認」を読む");
    expect(shown("カード card-16 を直す")).toBe("カード「外の確認」を直す");
  });

  it("題の分からない id は呼び名にし、文に穴を空けない", () => {
    expect(shown("card-99 の内容を確認する")).toBe("カードの内容を確認する");
    expect(shown("カード card-99 を直す")).toBe("カードを直す");
    expect(shown("card-98、card-99 を直す")).toBe("カードを直す");
    expect(shown("p-000123 を消す")).toBe("を消す");
  });

  it("id だけの括弧、id だけの見出し、id が無いと開けないリンクは消す", () => {
    expect(shown("D1 関連の未着手カード（card-31,32,33）の内容を整理する")).toBe("D1 関連の未着手カードの内容を整理する");
    expect(shown("「光の確認」シリーズ（card-16,17,19,20）の優先度を検討する")).toBe("「光の確認」シリーズの優先度を検討する");
    expect(shown("「早見表」カード（roof-workshop-note）の内容を精査する")).toBe("「早見表」カードの内容を精査する");
    expect(shown("- card-16: 整理する\n[直す](record:card/card-16)（card-16）")).toBe("- 整理する\n直す");
  });

  it("題がすぐ横にあれば、id だけを消す", () => {
    expect(shown("card-15-1798032206194「屋根」の期限を決める（art-7e19f4d3）")).toBe("「屋根」の期限を決める");
    expect(shown("「外の確認」card-16 を読む")).toBe("「外の確認」を読む");
  });

  it("id に似た言葉と、別の id の一部には触らない", () => {
    expect(shown("bot-management と card-payment の記事を読む")).toBe("bot-management と card-payment の記事を読む");
    expect(shown("card-160 を読む（2027-01-01、3件）")).toBe("カードを読む（2027-01-01、3件）");
  });

  it("文の中に書かれたツールの呼び出しを、答えに出さない", () => {
    expect(plainAnswer('3件です。\n\n<reply text="3件です。"/>')).toBe("3件です。");
    expect(plainAnswer('<reply text="3件です。" />')).toBe("3件です。");
    expect(plainAnswer('reply(text="Artifact は 5 件です。")')).toBe("Artifact は 5 件です。");
    expect(plainAnswer('reply{"text": "3件です。", "not_mine": false}')).toBe("3件です。");
    expect(plainAnswer("返事は3件です。")).toBe("返事は3件です。");
    expect(plainReport('2件を確かめた。\n\nfinish_run(result="progress", summary="2件")')).toBe("2件を確かめた。");
    expect(plainReport('finish_run(result="progress", summary="2件を確かめた。")')).toBe("2件を確かめた。");
  });
});
