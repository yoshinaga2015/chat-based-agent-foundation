import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BotOp, SessionOp } from "agent";
import { BotDO, type BotDetail } from "./bot-do";
import { BotRunner, botRunBudget } from "./bot-runner";
import { reserveYen } from "./bot-store";
import { applyBotOps, botsRoute } from "./bots-route";
import { fakeD1, fakeNamespace, type FakeNamespace } from "./platform-fake";
import { SessionDO } from "./session-do";
import { addCard } from "session";
import { digestText, newsMail } from "./bot-mail";
import { commitSession, loadFullSession } from "./store";

type Call = [string, unknown];
type Turn = { calls?: Call[]; text?: string; onAsk?: () => Promise<void> };
type View = {
  bots: { id: string; status: string; version: number; config: { purpose: string; face?: { shape: number; color: string } }; summary: { wakeAt: number | null; last: { outcome: string | null; text: string } | null; monthYen: number } }[];
  reviews: { id: string; kind: string; title: string; changes?: { title: string }[] }[];
  stopped: boolean;
  created?: string;
  constraint?: string;
};

const db = fakeD1();
let env: Env;
let turns: Turn[];
let bots: FakeNamespace;
/** モデルに渡した頼みごと（利用者の側の文）。 */
let prompts: string[];

beforeEach(() => {
  db.clear();
  turns = [];
  prompts = [];
  const base = { DB: db } as unknown as Env;
  bots = fakeNamespace((state) => new BotDO(state, base), () => ({
    BotRunner: () => ({ fetch: (url: string, init: RequestInit) => new BotRunner({} as never, base as never).fetch(new Request(url, init)) })
  }));
  env = Object.assign(base, {
    SESSION: fakeNamespace((state) => new SessionDO(state, base)),
    BOT: bots,
    AI: {
      run: async (_model: string, input: { messages: { role: string; content: string }[] }) => {
        const asked = input.messages.find((message) => message.role === "user");
        if (input.messages.length === 2 && asked) prompts.push(asked.content);
        const turn = turns.shift() ?? { calls: [["finish_run", { result: "no_change", summary: "変わりはなかった" }]] };
        await turn.onAsk?.();
        return {
          choices: [{ message: { content: turn.text ?? null, tool_calls: (turn.calls ?? []).map(([name, args], index) => ({ id: `c${index}`, function: { name, arguments: JSON.stringify(args) } })) } }],
          usage: { prompt_tokens: 100_000, completion_tokens: 0, total_tokens: 100_000 }
        };
      },
      websearch: async () => new Response("{}")
    }
  });
});

async function post(path: string, body: Record<string, unknown> = {}): Promise<{ status: number; view: View }> {
  const url = new URL(`https://app/api/bots/${path}`);
  const response = await botsRoute(new Request(url, { method: "POST", body: JSON.stringify(body) }), url, env);
  return { status: response.status, view: (await response.json()) as View };
}

async function view(): Promise<View> {
  const url = new URL("https://app/api/bots");
  return (await botsRoute(new Request(url), url, env).then((response) => response.json())) as View;
}

async function detail(id: string): Promise<BotDetail> {
  const url = new URL(`https://app/api/bots/detail?id=${id}`);
  return (await botsRoute(new Request(url), url, env).then((response) => response.json())) as BotDetail;
}

async function enable(id: string): Promise<void> {
  const version = (await view()).bots.find((bot) => bot.id === id)!.version;
  expect((await post("enable", { id, version })).status).toBe(200);
}

async function create(config: Record<string, unknown> = {}): Promise<string> {
  const { view: made } = await post("save", { config: { name: "整理役", purpose: "カードを整える", ...config } });
  return made.created!;
}

const add = (title: string): Call => ["kanban_add", { title }];
const finish = (extra: Record<string, unknown> = {}): Call => ["finish_run", { result: "progress", summary: "進めた", ...extra }];
const cards = async () => [...(await loadFullSession(env)).desk.board.cards.values()].filter((card) => card.deletedAt === null).map((card) => card.title);

describe("Bot を作って動かす", () => {
  it("下書きは自分では動かない。試運転は結果だけを見せ、記録も確認待ちも作らない", async () => {
    const id = await create();
    expect(bots.alarmOf(id)).toBeNull();
    await post("trial", { id });
    turns = [{ calls: [["update_tasks", { tasks: [{ title: "見積もり" }] }], add("見積もりを取る")] }, { calls: [finish({ memo: "カードを足した" })] }];
    await bots.fire(id);
    expect(await cards()).toEqual([]);
    const now = await view();
    expect(now.reviews).toEqual([]);
    expect(now.bots[0]).toMatchObject({ status: "draft", summary: { wakeAt: null, last: null } });
    const shown = await detail(id);
    expect(shown.runs[0]).toMatchObject({ trigger: "trial", status: "finished", preview: [{ title: "カード「見積もりを取る」を足す" }], plan: ["見積もり"] });
    // 反映していない書き込みを、有効にしたあとの回が「済んだ」と思わないように、一覧とメモは残さない。
    expect(shown.state).toMatchObject({ tasks: [], memo: "" });
  });

  it("有効にすると起き、提案を確認待ちに出し、承認すると反映して、Bot がその結果を次の回に読む", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [add("見積もりを取る")] }, { calls: [finish({ next_in_hours: 6 })] }];
    await bots.fire(id);
    expect(await cards()).toEqual([]);
    const waiting = await view();
    expect(waiting.reviews).toMatchObject([{ kind: "proposal", changes: [{ title: "カード「見積もりを取る」を足す" }] }]);
    expect(waiting.bots[0]!.summary.wakeAt).toBeGreaterThan(Date.now() + 5 * 60 * 60 * 1000);
    expect(waiting.bots[0]!.summary.monthYen).toBeGreaterThan(0);

    const decided = await post("decide", { id: waiting.reviews[0]!.id, decision: "approve" });
    expect(decided.status).toBe(200);
    expect(decided.view.reviews).toEqual([]);
    expect(await cards()).toEqual(["見積もりを取る"]);
    // 承認は、続けて来る分を待ってから1回だけ起こす。
    expect(bots.alarmOf(id)).toBeLessThan(Date.now() + 3 * 60 * 1000);
    expect((await detail(id)).state.inbox.map((event) => event.kind)).toEqual(["approved"]);
  });

  it("同じ確認を二度承認しても、二度は当てない", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [add("一枚だけ")] }, { calls: [finish()] }];
    await bots.fire(id);
    const review = (await view()).reviews[0]!.id;
    await post("decide", { id: review, decision: "approve" });
    expect((await post("decide", { id: review, decision: "approve" })).status).toBe(404);
    expect(await cards()).toEqual(["一枚だけ"]);
  });

  it("提案の一部だけを承認すると、残りは却下したことになる", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [add("要る"), add("要らない")] }, { calls: [finish()] }];
    await bots.fire(id);
    const review = (await view()).reviews[0]!.id;
    expect((await post("decide", { id: review, decision: "approve", picked: [] })).status).toBe(400);
    await post("decide", { id: review, decision: "approve", picked: [0] });
    expect(await cards()).toEqual(["要る"]);
    expect((await detail(id)).state.inbox.map((event) => [event.kind, event.text])).toEqual([["approved", "カード「要る」を足す"], ["rejected", "カード「要らない」を足す"]]);
  });

  it("却下の理由は、次の回に Bot が読む", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [add("要らないカード")] }, { calls: [finish()] }];
    await bots.fire(id);
    await post("decide", { id: (await view()).reviews[0]!.id, decision: "reject", note: "もうある" });
    expect(await cards()).toEqual([]);
    await post("run", { id });
    await bots.fire(id);
    expect(prompts.at(-1)).toContain("却下した: カード「要らないカード」を足す（理由: もうある）");
    // 読んだ出来事は、次の回には出さない。
    expect((await detail(id)).state.inbox).toEqual([]);
  });

  it("範囲内で実行する Bot は、確認なしで反映する", async () => {
    const id = await create({ autonomy: "act" });
    await enable(id);
    turns = [{ calls: [add("自分で足した")] }, { calls: [finish()] }];
    await bots.fire(id);
    expect(await cards()).toEqual(["自分で足した"]);
    expect((await view()).reviews).toEqual([]);
    expect(Object.values((await loadFullSession(env)).desk.unattendedSpend)[0]).toBeGreaterThan(0);
  });

  it("判断が要るときは聞いて止まり、返事で続ける", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [finish({ result: "ask", summary: "候補が2つある", question: "A と B のどちらにしますか" })] }];
    await bots.fire(id);
    const asked = await view();
    expect(asked.reviews).toMatchObject([{ kind: "question", title: "A と B のどちらにしますか" }]);
    expect(bots.alarmOf(id)).toBeNull();
    await post("tell", { id, text: "A で" });
    expect((await view()).reviews).toEqual([]);
    await bots.fire(id);
    expect(prompts.at(-1)).toContain("質問「A と B のどちらにしますか」への持ち主の返事: A で");
  });

  it("完了の条件を満たしたら、完了にして止まる", async () => {
    const id = await create({ doneWhen: "カードが1枚ある", autonomy: "act" });
    await enable(id);
    turns = [{ calls: [add("最後の1枚"), finish({ result: "done", summary: "そろった" })] }, { text: '{"met": true, "reason": "1枚ある"}' }];
    await bots.fire(id);
    expect((await view()).bots[0]).toMatchObject({ status: "done", summary: { wakeAt: null } });
    expect(bots.alarmOf(id)).toBeNull();
  });
});

describe("止める", () => {
  it("走っている途中で止めたら、書き込みは当てず、使った費用だけを残す", async () => {
    const id = await create({ autonomy: "act" });
    await enable(id);
    turns = [{ calls: [add("止めたあとの書き込み")] }, { calls: [finish()], onAsk: async () => void (await post("pause", { id })) }];
    await bots.fire(id);
    expect(await cards()).toEqual([]);
    const shown = await detail(id);
    expect(shown.runs[0]).toMatchObject({ status: "stopped" });
    expect(shown.runs[0]!.yen).toBeGreaterThan(0);
    expect((await view()).bots[0]).toMatchObject({ status: "paused", summary: { wakeAt: null } });
    expect(bots.alarmOf(id)).toBeNull();
  });

  it("すべて止めている間は動かず、再開すると続きから動く", async () => {
    const id = await create();
    await enable(id);
    expect((await post("stop-all", { stopped: true })).view.stopped).toBe(true);
    await bots.fire(id);
    expect((await detail(id)).runs).toEqual([]);
    expect((await post("run", { id })).status).toBe(400);
    await post("stop-all", { stopped: false });
    expect(bots.alarmOf(id)).not.toBeNull();
    await bots.fire(id);
    expect((await detail(id)).runs).toHaveLength(1);
  });

  it("消すと、記録も予約も残らない", async () => {
    const id = await create();
    await enable(id);
    await post("delete", { id });
    expect((await view()).bots).toEqual([]);
    expect(bots.alarmOf(id)).toBeNull();
  });

  it("走らせ先が落ちた回は、途中で止まったと記録し、間をあけてやり直す", async () => {
    const id = await create();
    await enable(id);
    turns = [{ onAsk: async () => { throw new Error("network"); } }];
    await bots.fire(id);
    expect((await detail(id)).runs[0]).toMatchObject({ status: "failed" });
    expect(bots.alarmOf(id)).toBeGreaterThan(Date.now() + 10 * 60 * 1000);
  });
});

describe("設定を変える", () => {
  it("目的を変えたら、前の目的のやること一覧と確認待ちは使わない", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [["update_tasks", { tasks: [{ title: "前のやること" }] }], add("前の提案")] }, { calls: [finish()] }];
    await bots.fire(id);
    await post("save", { id, config: { purpose: "別の目的" } });
    const changed = await view();
    expect(changed.bots[0]).toMatchObject({ version: 2, config: { purpose: "別の目的" } });
    expect(changed.reviews).toEqual([]);
    expect((await detail(id)).state.tasks).toEqual([]);
  });

  it("チャットからは、下書きはすぐ直せるが、動いている Bot は確認を待つ。有効にはできない", async () => {
    const ops = (op: BotOp): SessionOp[] => [{ kind: "bot", op }];
    const id = await create();
    const config = { ...(await view()).bots[0]!.config } as unknown as Extract<BotOp, { type: "edit" }>["config"];
    await applyBotOps(env, ops({ type: "edit", id, config: { ...config, purpose: "下書きを直した" } }), Date.now());
    expect((await view()).bots[0]!.config.purpose).toBe("下書きを直した");
    await enable(id);
    await applyBotOps(env, ops({ type: "edit", id, config: { ...config, purpose: "権限を広げる", autonomy: "act" } }), Date.now());
    const waiting = await view();
    expect(waiting.bots[0]!.config.purpose).toBe("下書きを直した");
    expect(waiting.reviews).toMatchObject([{ kind: "config" }]);
    await post("decide", { id: waiting.reviews[0]!.id, decision: "approve" });
    expect((await view()).bots[0]).toMatchObject({ version: 3, config: { purpose: "権限を広げる", autonomy: "act" } });
  });
});

describe("行き違い", () => {
  it("止めた Bot に起きる時刻が残っていても、起き続けない", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [add("提案")] }, { calls: [finish()] }];
    await bots.fire(id);
    await post("pause", { id });
    // 止めるのと行き違いで届いた出来事。
    await env.BOT.get(env.BOT.idFromName(id)).fetch("https://bot/event", { method: "POST", body: JSON.stringify({ botId: id, kind: "approved", text: "x", awake: true }) });
    expect(bots.alarmOf(id)).not.toBeNull();
    await bots.fire(id);
    expect(bots.alarmOf(id)).toBeNull();
    expect((await detail(id)).runs).toHaveLength(1);
  });

  it("走っている間に設定を変えたら、その回の書き込みは当てず、新しい設定ですぐ動き直す", async () => {
    const id = await create({ autonomy: "act", selfWake: false });
    await enable(id);
    turns = [
      { calls: [add("前の設定の書き込み")], onAsk: async () => void (await post("save", { id, config: { autonomy: "observe", schedule: { kind: "daily", hour: 8, minute: 0 } } })) },
      { calls: [finish()] }
    ];
    await bots.fire(id);
    expect(await cards()).toEqual([]);
    expect((await detail(id)).runs[0]).toMatchObject({ status: "stopped" });
    expect(bots.alarmOf(id)).toBeLessThanOrEqual(Date.now());
    turns = [];
    await bots.fire(id);
    expect(bots.alarmOf(id)).toBeGreaterThan(Date.now());
  });

  it("名前と顔だけを変えても動き直さない", async () => {
    const id = await create({ schedule: { kind: "interval", everyHours: 6 } });
    await enable(id);
    await bots.fire(id);
    const before = bots.alarmOf(id);
    await post("save", { id, config: { name: "別の名前", face: { shape: 3, color: "teal" }, schedule: { kind: "interval", everyHours: 6 } } });
    expect(bots.alarmOf(id)).toBe(before);
    expect((await view()).bots[0]!.config).toMatchObject({ name: "別の名前", face: { shape: 3, color: "teal" } });
  });

  it("始める間際に止めたら、動かない", async () => {
    const id = await create({ autonomy: "act" });
    await enable(id);
    turns = [{ calls: [add("書かない")] }, { calls: [finish()] }];
    const original = db.prepare.bind(db);
    let done = false;
    db.prepare = ((sql: string) => {
      const statement = original(sql);
      if (!sql.startsWith("SELECT stopped") || done) return statement;
      done = true;
      const bound = statement.bind("local");
      return { bind: () => ({ first: async () => { await post("pause", { id }); return bound.first(); } }) } as unknown as D1PreparedStatement;
    }) as typeof db.prepare;
    try {
      await bots.fire(id);
    } finally {
      db.prepare = original;
    }
    expect(await cards()).toEqual([]);
    expect((await detail(id)).runs).toEqual([]);
  });

  it("回のあとで D1 に書けなくても、やり直しで結果を失わない", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [["update_tasks", { tasks: [{ title: "続き" }] }], add("失わない提案")] }, { calls: [finish({ memo: "控え" })] }];
    const original = db.prepare.bind(db);
    let broken = true;
    db.prepare = ((sql: string) => {
      if (broken && sql.includes("INSERT OR IGNORE INTO bot_reviews")) throw new Error("D1 down");
      return original(sql);
    }) as typeof db.prepare;
    try {
      await expect(bots.fire(id)).rejects.toThrow("D1 down");
      broken = false;
      await bots.fire(id);
    } finally {
      db.prepare = original;
    }
    const shown = await detail(id);
    expect(shown.runs).toHaveLength(1);
    expect(shown.runs[0]).toMatchObject({ status: "finished", outcome: "progress" });
    expect(shown.runs[0]!.yen).toBeGreaterThan(0);
    expect(shown.state).toMatchObject({ memo: "控え", tasks: [{ title: "続き" }] });
    expect((await view()).reviews).toHaveLength(1);
  });

  it("見ていない設定のままでは有効にできない", async () => {
    const id = await create();
    await post("save", { id, config: { autonomy: "act" } });
    expect((await post("enable", { id, version: 1 })).status).toBe(409);
    expect((await view()).bots[0]!.status).toBe("draft");
  });

  it("起こせなかった Bot は、有効のままにしない", async () => {
    const id = await create();
    const get = env.BOT.get;
    env.BOT.get = () => ({ fetch: async () => { throw new Error("DO down"); } }) as unknown as DurableObjectStub;
    try {
      const url = new URL("https://app/api/bots/enable");
      await expect(botsRoute(new Request(url, { method: "POST", body: JSON.stringify({ id, version: 1 }) }), url, env)).rejects.toThrow();
    } finally {
      env.BOT.get = get;
    }
    expect((await view()).bots[0]!.status).toBe("draft");
  });

  it("チャットから伝えた言葉は、質問への返事にならない", async () => {
    const id = await create();
    await enable(id);
    turns = [{ calls: [finish({ result: "ask", summary: "決められない", question: "消してよいですか" })] }];
    await bots.fire(id);
    await applyBotOps(env, [{ kind: "bot", op: { type: "tell", id, text: "はい" } }], Date.now());
    expect((await view()).reviews).toHaveLength(1);
    expect(bots.alarmOf(id)).toBeNull();
    expect((await detail(id)).state.question).toBe("消してよいですか");
  });
});

describe("見張り", () => {
  it("記録が変わったら、落ち着くのを待ってから1回だけ起きる。自分の書き込みでは起きない", async () => {
    const id = await create({ autonomy: "act", selfWake: false, wakeOn: ["cards"] });
    await enable(id);
    turns = [{ calls: [add("自分で足した")] }, { calls: [finish()] }];
    await bots.fire(id);
    expect(bots.alarmOf(id)).toBeNull();
    const session = await loadFullSession(env);
    await commitSession(env, addCard(session, "持ち主が足した", Date.now()), session);
    expect(bots.alarmOf(id)).toBeGreaterThan(Date.now() + 5 * 60 * 1000);
    expect((await detail(id)).state.inbox.map((event) => event.text)).toEqual(["カード「持ち主が足した」が足された（未着手）"]);
    // 見張っていないものが変わっても起きない。
    await post("pause", { id });
    const again = await loadFullSession(env);
    await commitSession(env, addCard(again, "止めたあと", Date.now()), again);
    expect((await detail(id)).state.inbox).toHaveLength(1);
  });

  it("見張るページが前と同じなら、モデルを呼ばずに終える。変わったら、増えた行を渡して動く", async () => {
    let rows = "<p>12月の変更: 上限を直しました。くわしくは本文を読んでください。</p>";
    vi.stubEnv("FUDO_BROWSER_FETCH", "http");
    vi.stubGlobal("fetch", async () => new Response(`<html><head><title>変更の一覧</title></head><body><h1>変更の一覧</h1><p>この一覧には、公開したすべての変更を新しい順に載せています。</p>${rows}</body></html>`, { headers: { "content-type": "text/html" } }));
    try {
      const id = await create({ pages: ["https://example.com/changelog"], schedule: { kind: "daily", hour: 8, minute: 0 }, selfWake: false });
      await enable(id);
      await bots.fire(id);
      expect(prompts.at(-1)).toContain("初めて見る");
      const asked = prompts.length;
      const due = () => env.BOT.get(env.BOT.idFromName(id)).fetch("https://bot/restart", { method: "POST", body: JSON.stringify({ botId: id }) });
      await due();
      await bots.fire(id);
      // 手で動かしたときは、変わっていなくてもモデルが答える。
      expect(prompts.length).toBe(asked + 1);
      vi.useFakeTimers({ now: bots.alarmOf(id)! + 1000, toFake: ["Date"] });
      await bots.fire(id);
      expect(prompts.length).toBe(asked + 1);
      expect((await detail(id)).runs[0]).toMatchObject({ outcome: "no_change", yen: 0, trigger: "schedule" });
      rows = `<p>1月の変更: 新しい機能を足しました。</p>${rows}`;
      vi.setSystemTime(bots.alarmOf(id)! + 1000);
      await bots.fire(id);
      expect(prompts.at(-1)).toContain("増えた行:");
      expect(prompts.at(-1)).toContain("1月の変更");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("知らせる条件に当てはまったら、確認待ちに知らせを出し、読んだら消える", async () => {
    const id = await create({ notifyWhen: "期限が過ぎたカードがあるとき" });
    await enable(id);
    turns = [{ calls: [finish({ notify: true, summary: "期限が過ぎたカードが1枚ある" })] }];
    await bots.fire(id);
    const shown = await view();
    expect(shown.reviews).toMatchObject([{ kind: "notice", title: "期限が過ぎたカードが1枚ある" }]);
    expect((await post("decide", { id: shown.reviews[0]!.id, decision: "approve" })).view.reviews).toEqual([]);
  });
});

describe("メールの文面", () => {
  const base = { name: "見張り", mail: true, summary: "調べた", proposal: null, question: null, notice: null, finished: false };

  it("判断が要ること、頼まれた知らせ、完了だけをすぐ送る", () => {
    expect(newsMail(base, null)).toBeNull();
    expect(newsMail({ ...base, question: "A か B か" }, "https://app.example")).toEqual({ subject: "【fudo】見張り：判断が必要です", text: "調べた\n\n質問\nA か B か\n\nhttps://app.example/?pane=bots" });
    expect(newsMail({ ...base, proposal: { changes: [{ title: "カードを足す", lines: [] }] } }, null)?.text).toContain("・カードを足す");
    expect(newsMail({ ...base, finished: true }, null)?.subject).toContain("完了しました");
  });

  it("まとめには、すぐ知らせた回と、変化のなかった回を書かない", () => {
    const run = (extra: object) => ({ id: "r", at: 10, endedAt: 11, trigger: "self", status: "finished", outcome: "progress", summary: "進めた", yen: 1, steps: [], sources: [], ...extra }) as BotDetail["runs"][number];
    expect(digestText([{ name: "A", runs: [run({}), run({ outcome: "no_change" }), run({ mail: "sent", summary: "知らせた" })] }], 0)).toBe("■ A\n・前進: 進めた");
    expect(digestText([{ name: "A", runs: [run({ at: 1 })] }], 5)).toBeNull();
  });
});

describe("費用", () => {
  const caps = { perRunYen: 10, perDayYen: 20, perMonthYen: 300 };
  const now = Date.parse("2026-12-31T03:00:00Z");

  it("ほかの Bot の取り置きで足りないだけなら、使い切ったことにせず、少し待つ", async () => {
    expect(botRunBudget(caps, {}, { monthYen: 0, capYen: 100 }, 20, now)).toEqual({ ok: false, until: "busy" });
    expect(botRunBudget(caps, { "2026-12-01": 295 }, { monthYen: 0, capYen: 100 }, 10, now)).toEqual({ ok: false, until: "busy" });
    const [other, waiting] = [await create(), await create()];
    await reserveYen(env.DB, "local", other, 20);
    await enable(waiting);
    await bots.fire(waiting);
    expect((await detail(waiting)).runs).toEqual([]);
    expect(bots.alarmOf(waiting)).toBeLessThan(Date.now() + 10 * 60 * 1000);
  });

  it("1回、1日、1か月、その Bot、ほかの Bot の取り置きの、いちばん少ない残りまで使える", () => {
    expect(botRunBudget(caps, {}, { monthYen: 0, capYen: 100 }, 0, now)).toEqual({ ok: true, yen: 10 });
    expect(botRunBudget(caps, { "2026-12-31": 14 }, { monthYen: 0, capYen: 100 }, 0, now)).toEqual({ ok: true, yen: 6 });
    expect(botRunBudget(caps, { "2026-12-31": 5 }, { monthYen: 0, capYen: 100 }, 10, now)).toEqual({ ok: true, yen: 5 });
    expect(botRunBudget(caps, {}, { monthYen: 97, capYen: 100 }, 0, now)).toEqual({ ok: true, yen: 3 });
  });

  it("残りがなければ、いつまで待つかを返す", () => {
    expect(botRunBudget(caps, { "2026-12-31": 20 }, { monthYen: 0, capYen: 100 }, 0, now)).toEqual({ ok: false, until: "no_budget_day" });
    expect(botRunBudget(caps, { "2026-12-01": 300 }, { monthYen: 0, capYen: 100 }, 0, now)).toEqual({ ok: false, until: "no_budget_month" });
    expect(botRunBudget(caps, {}, { monthYen: 100, capYen: 100 }, 0, now)).toEqual({ ok: false, until: "no_budget_month" });
  });

  it("同時に始めた Bot は、互いの取り置きを見る", async () => {
    const [first, second] = [await create(), await create()];
    expect(await reserveYen(env.DB, "local", first, 10)).toBe(0);
    expect(await reserveYen(env.DB, "local", second, 10)).toBe(10);
  });

  it("上限に届いていたら動かず、次の日に起きる", async () => {
    const id = await create({ monthYen: 0 });
    await enable(id);
    await bots.fire(id);
    expect((await detail(id)).runs[0]).toMatchObject({ status: "no_budget", yen: 0 });
    expect(bots.alarmOf(id)).toBeGreaterThan(Date.now());
    expect(prompts).toEqual([]);
  });
});
