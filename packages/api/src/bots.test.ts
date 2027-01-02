import { beforeEach, describe, expect, it, vi } from "vitest";
import { roomIdOf, threadRoomId, type BotOp, type SessionOp } from "agent";
import { BotDO, type BotDetail } from "./bot-do";
import { BotRunner, botRunBudget } from "./bot-runner";
import { insertReview, reserveYen } from "./bot-store";
import { applyBotOps, botsRoute, mentionBots } from "./bots-route";
import { canvasRoute, type CanvasAnswer } from "./canvas-route";
import { STUB_USER_ID } from "./constants";
import { fakeD1, fakeNamespace, type FakeNamespace } from "./platform-fake";
import { RoomDO } from "./room-do";
import { SessionDO } from "./session-do";
import { addCard, createThread, seatBotRooms } from "session";
import { digestText, newsMail } from "./bot-mail";
import { commitSession, loadFullSession } from "./store";

type Call = [string, unknown];
type Turn = { calls?: Call[]; text?: string; onAsk?: () => Promise<void> };
type View = {
  bots: { id: string; status: string; version: number; config: { purpose: string; face?: { shape: number; color: string } }; summary: { wakeAt: number | null; last: { outcome: string | null; text: string } | null; monthYen: number } }[];
  reviews: { id: string; kind: string; title: string; changes?: { title: string }[]; via?: string }[];
  stopped: boolean;
  rooms: { id: string; open: boolean; last: { text: string; result: string | null } | null }[];
  room?: string;
  created?: string;
  constraint?: string;
};

const db = fakeD1();
let env: Env;
let turns: Turn[];
let bots: FakeNamespace;
let rooms: FakeNamespace;
/** モデルに渡した指示と頼みごと。 */
let prompts: string[];
/** 順番を待たずに答えてみる回の、最初の一手。なければ、作業に回す。 */
let quick: Turn[];
let quickAsked: string[];

const output = (turn: Turn, tokens: number) => ({
  choices: [{ message: { content: turn.text ?? null, tool_calls: (turn.calls ?? []).map(([name, args], index) => ({ id: `c${index}`, function: { name, arguments: JSON.stringify(args) } })) } }],
  usage: { prompt_tokens: tokens, completion_tokens: 0, total_tokens: tokens }
});

beforeEach(() => {
  db.clear();
  turns = [];
  prompts = [];
  quick = [];
  quickAsked = [];
  const base = { DB: db } as unknown as Env;
  const runner = () => ({
    BotRunner: () => ({ fetch: (url: string, init: RequestInit) => new BotRunner({} as never, base as never).fetch(new Request(url, init)) })
  });
  bots = fakeNamespace((state) => new BotDO(state, base), runner);
  rooms = fakeNamespace((state) => new RoomDO(state, base), runner);
  env = Object.assign(base, {
    SESSION: fakeNamespace((state) => new SessionDO(state, base)),
    BOT: bots,
    ROOM: rooms,
    AI: {
      run: async (_model: string, input: { messages: { role: string; content: string }[]; tools?: unknown[]; chat_template_kwargs?: { enable_thinking?: boolean } }) => {
        const given = input.messages.map((message) => message.content).join("\n\n");
        // 考えさせない問い合わせは、順番を待たずに答えてみる回の、最初の一手。
        if (input.tools && input.chat_template_kwargs?.enable_thinking === false) {
          if (input.messages.length === 2) quickAsked.push(given);
          return output(quick.shift() ?? { calls: [["update_tasks", { tasks: [{ title: "頼まれたこと" }] }]] }, 1000);
        }
        if (input.messages.length === 2) prompts.push(given);
        const turn = turns.shift() ?? { calls: [["finish_run", { result: "no_change", summary: "変わりはなかった" }]] };
        await turn.onAsk?.();
        return output(turn, 100_000);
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
  // 自分で書き込ませる Bot の試験は、もう任せたところから始める。
  if (config["autonomy"] === "act") await post("trust", { id: made.created! });
  return made.created!;
}

const add = (title: string): Call => ["kanban_add", { title }];
const finish = (extra: Record<string, unknown> = {}): Call => ["finish_run", { result: "progress", summary: "進めた", ...extra }];
const cards = async () => [...(await loadFullSession(env)).desk.board.cards.values()].filter((card) => card.deletedAt === null).map((card) => card.title);

/** 開いている会話の発言。 */
const lines = async () => {
  const { threads, activeThreadId } = await loadFullSession(env);
  return threads.find((thread) => thread.id === activeThreadId)?.lines ?? [];
};

/** まとめが付く長さの答え。 */
const long = (text: string): string => `${text}。${"くわしい説明。".repeat(20)}`;

/** チャットで聞く。開いている会話があれば、その続きになる。 */
async function say(to: string[], text: string, more: Record<string, unknown> = {}): Promise<{ room: string }> {
  const asked = await mentionBots(env, { threadId: (await loadFullSession(env)).activeThreadId, text, bots: to, ...more }, Date.now());
  if (!("session" in asked)) throw new Error(asked.constraint);
  return { room: threadRoomId(asked.session.activeThreadId!) };
}

describe("Bot を作って動かす", () => {
  it("下書きは、有効にするまで動かない", async () => {
    const id = await create();
    expect(bots.alarmOf(id)).toBeNull();
    expect((await post("run", { id })).status).toBe(400);
    expect((await view()).bots[0]).toMatchObject({ status: "draft", summary: { wakeAt: null, last: null } });
  });

  it("サイドバーに出す様子は、確認待ちの数と、動いているか、止めているかを、Bot ごとに返す", async () => {
    const marks = async () => {
      const url = new URL("https://app/api/bots/marks");
      return (await botsRoute(new Request(url), url, env).then((response) => response.json())) as { bots: Record<string, unknown>[]; botsStopped: boolean };
    };
    expect(await marks()).toMatchObject({ bots: [], botsStopped: false });
    const [a, b] = [await create({ name: "調べ役" }), await create({ name: "整理役" })];
    await enable(a);
    let during: unknown = null;
    turns = [{ calls: [add("提案")], onAsk: async () => void (during = (await marks()).bots[0]) }, { calls: [finish()] }];
    await bots.fire(a);
    expect(during).toMatchObject({ id: a, running: true });
    await post("stop-all", { stopped: true });
    expect(await marks()).toMatchObject({ bots: [{ id: a, name: "調べ役", status: "active", running: false, waiting: 1 }, { id: b, status: "draft", waiting: 0 }], botsStopped: true });
  });

  it("範囲内で実行する Bot も、最初の提案を承認するまでは提案で出し、承認したあとは自分で書き込む", async () => {
    const id = (await post("save", { config: { name: "整理役", purpose: "カードを整える", autonomy: "act" } })).view.created!;
    await enable(id);
    turns = [{ calls: [add("一枚目")] }, { calls: [finish()] }];
    await bots.fire(id);
    expect(await cards()).toEqual([]);
    const [review] = (await view()).reviews;
    expect(review).toMatchObject({ kind: "proposal" });
    expect((await detail(id)).state.proven).toBe(false);
    await post("decide", { id: review!.id, decision: "approve" });
    expect((await detail(id)).state.proven).toBe(true);
    await post("run", { id });
    turns = [{ calls: [add("二枚目")] }, { calls: [finish()] }];
    await bots.fire(id);
    expect(await cards()).toEqual(["一枚目", "二枚目"]);
    expect((await view()).reviews).toEqual([]);
  });

  it("サイトを操作する許可は、許可すると起きて使え、取り消せる。断ると覚えない", async () => {
    const id = await create();
    await enable(id);
    await bots.fire(id);
    const ask = (run: string, hosts: string[]) => insertReview(env.DB, STUB_USER_ID, { id: `${id}-${run}-s`, botId: id, title: `${hosts.join("、")} を操作する`, at: Date.now(), payload: { kind: "site", hosts } });
    await ask("x", ["shop.example"]);
    expect((await view()).reviews).toMatchObject([{ kind: "site", sites: ["shop.example"] }]);
    await post("decide", { id: `${id}-x-s`, decision: "approve" });
    const allowed = await detail(id);
    expect(allowed.state).toMatchObject({ sites: ["shop.example"], proven: false });
    expect(allowed.state.inbox.map((event) => event.kind)).toEqual(["site"]);
    expect(bots.alarmOf(id)).toBeLessThanOrEqual(Date.now() + 1000);
    await ask("y", ["other.example"]);
    await post("decide", { id: `${id}-y-s`, decision: "reject" });
    expect((await detail(id)).state.sites).toEqual(["shop.example"]);
    await post("forbid-site", { id, site: "shop.example" });
    expect((await detail(id)).state.sites).toEqual([]);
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
    await applyBotOps(env, ops({ type: "edit", id, config: { ...config, purpose: "下書きを直した" } }), null, Date.now());
    expect((await view()).bots[0]!.config.purpose).toBe("下書きを直した");
    await enable(id);
    await applyBotOps(env, ops({ type: "edit", id, config: { ...config, purpose: "権限を広げる", autonomy: "act" } }), null, Date.now());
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
    await applyBotOps(env, [{ kind: "bot", op: { type: "tell", outside: false, id, text: "はい" } }], null, Date.now());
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
    expect(digestText([{ name: "A", runs: [run({}), run({ outcome: "no_change" }), run({ mail: "sent", summary: "知らせた" })] }], 0)).toBe("■ A\n・成功: 進めた");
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

type RoomView = { turns: { from: { kind: string; id?: string }; text: string; open: boolean; end: string; summary: string | null; yen: number; asks: { bot: string; by: string | null; state: string; answer: { kind: string; text: string } | null }[] }[] };

const reply = (text: string): Turn => ({ calls: [["reply", { text }]] });

describe("会話", () => {
  /** 有効にして、初めの1回を済ませた Bot。 */
  async function awake(name: string, config: Record<string, unknown> = {}): Promise<string> {
    const id = await create({ name, purpose: `${name}の仕事`, ...config });
    await enable(id);
    await bots.fire(id);
    prompts = [];
    return id;
  }

  async function room(id: string): Promise<RoomView> {
    const url = new URL(`https://app/api/bots/room?id=${id}`);
    return (await botsRoute(new Request(url), url, env).then((response) => response.json())) as RoomView;
  }

  /** 今すぐの予約が無くなるまで進める。 */
  async function pump(ids: string[], roomIds: string[]): Promise<void> {
    for (let step = 0; step < 30; step += 1) {
      const due = [...ids.map((id) => [bots, id] as const), ...roomIds.map((id) => [rooms, id] as const)].filter(([space, id]) => (space.alarmOf(id) ?? Infinity) <= Date.now() + 1500);
      if (due.length === 0) return;
      for (const [space, id] of due) await space.fire(id);
    }
    throw new Error("終わらない");
  }

  it("何体かに一度に聞くと、互いの答えを見ずに答え、進行役がまとめる。予定の時刻は変わらない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const wake = bots.alarmOf(a);
    const said = await say([a, b], "今週の優先はどれ？");
    turns = [reply(long("一つ目")), reply(long("二つ目")), { text: "まとめ: 意見は割れている" }];
    await pump([a, b], [said.room]);
    expect(prompts[1]).toContain("今週の優先はどれ？");
    expect(prompts[1]).not.toContain("一つ目");
    const shown = await room(said.room);
    expect(shown.turns[0]).toMatchObject({ open: false, summary: "まとめ: 意見は割れている", asks: [{ bot: a, answer: { kind: "reply", text: long("一つ目") } }, { bot: b, answer: { text: long("二つ目") } }] });
    expect(bots.alarmOf(a)).toBe(wake);
    // やり取りは聞いた会話に残り、Bot の画面の一覧には出ない。
    expect((await view()).rooms).toEqual([]);
    expect((await detail(a)).runs[0]).toMatchObject({ trigger: "talk", summary: long("一つ目") });
  });

  it("Canvas で選んだものを添えて聞くと、全員に届く。画面のやり取りには、題だけを残す", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const canvas = async (body: Record<string, unknown>) => {
      const url = new URL("https://app/api/canvas");
      return (await canvasRoute(new Request(url, { method: "POST", body: JSON.stringify(body) }), url, env).then((response) => response.json())) as CanvasAnswer;
    };
    const { id } = (await canvas({ do: "create", title: "比べる" })).canvas!;
    await canvas({ do: "apply", id, ops: [{ op: "put", item: { id: "it-aaaa1111", kind: "text", ref: "", title: "", text: "予算は少なめ\n駅から近いこと", x: 0, y: 0 } }] });
    const said = await say([a, b], "条件に合う？", { about: { canvas: id, items: ["it-aaaa1111"] } });
    turns = [reply("合う"), reply("合わない"), { text: "まとめ" }];
    await pump([a, b], [said.room]);
    expect(prompts.slice(0, 2).every((prompt) => prompt.includes("条件に合う？") && prompt.includes("駅から近いこと"))).toBe(true);
    const turn = (await room(said.room)).turns[0]!;
    expect(turn.text).toBe("条件に合う？");
    expect((await lines()).at(-2)).toMatchObject({ role: "user", refs: [{ canvas: id, item: "it-aaaa1111", title: "予算は少なめ 駅から近いこと" }] });
  });

  it("止まっている Bot には話しかけられない。途中で止めた Bot は答えなしになり、残りの答えは届く", async () => {
    const [a, b, draft] = [await awake("調べ役"), await awake("整理役"), await create({ name: "下書き" })];
    expect(await mentionBots(env, { text: "どう？", bots: [a, draft] }, Date.now())).toMatchObject({ status: 400 });
    const { room: id } = await say([a, b], "どう？");
    await rooms.fire(id!);
    await post("pause", { id: b });
    turns = [reply("答え")];
    await pump([a, b], [id!]);
    expect((await room(id!)).turns[0]).toMatchObject({ open: false, summary: null, asks: [{ answer: { kind: "reply" } }, { answer: { kind: "absent" } }] });
  });

  it("答える前にほかの Bot に頼むと、返事を待ってから答える", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const { room: id } = await say([a], "残りは何件？");
    turns = [{ calls: [["ask_bots", { asks: [{ to: b, text: "カードの残りを数えて" }] }]] }, reply("3件です"), reply("残りは3件です")];
    await pump([a, b], [id!]);
    const turn = (await room(id!)).turns[0]!;
    expect(turn.asks).toMatchObject([{ bot: a, answer: { text: "残りは3件です" } }, { bot: b, by: expect.any(String), answer: { text: "3件です" } }]);
    // 頼まれた側に、頼んできた側は見えない（頼み返して待ち合わない）。
    expect(prompts[1]).toContain("Bot「調べ役」からの頼み");
    expect(prompts[1]).not.toContain(`[${a}]`);
    expect(prompts[2]).toContain("3件です");
  });

  it("Bot が自分から頼むと、回を終えて待ち、返事がそろったら1回だけ起きる", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    await post("run", { id: a });
    turns = [{ calls: [["ask_bots", { asks: [{ to: b, text: "古いカードを教えて" }] }]] }, { calls: [finish()] }];
    await bots.fire(a);
    const id = roomIdOf([a, b]);
    expect((await detail(a)).state.asked).toMatchObject([{ text: "古いカードを教えて" }]);
    turns = [reply("2枚あります"), { calls: [finish()] }];
    prompts = [];
    await pump([a, b], [id]);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("「古いカードを教えて」と頼んだことへの返事");
    expect(prompts[1]).toContain("2枚あります");
    expect((await detail(a)).state).toMatchObject({ asked: [], inbox: [] });
    expect((await room(id)).turns[0]).toMatchObject({ from: { kind: "bot", id: a }, open: false, summary: null });
  });

  it("何体かに、それぞれ違うことを頼める。全員の返事がそろってから起きる", async () => {
    const [a, b, c] = [await awake("企画役"), await awake("調べ役"), await awake("整理役")];
    await post("run", { id: a });
    turns = [{ calls: [["ask_bots", { asks: [{ to: b, text: "新しい点を教えて" }, { to: c, text: "残りを数えて" }] }]] }, { calls: [finish()] }];
    await bots.fire(a);
    const id = roomIdOf([a, b, c]);
    turns = [reply("点は1つ"), reply("残りは2つ"), { calls: [finish()] }];
    prompts = [];
    await pump([a, b, c], [id]);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain("新しい点を教えて");
    expect(prompts[0]).not.toContain("残りを数えて");
    expect(prompts[2]).toContain("点は1つ");
    expect(prompts[2]).toContain("残りは2つ");
    expect((await room(id)).turns[0]!.text).toBe("調べ役 へ: 新しい点を教えて\n整理役 へ: 残りを数えて");
  });

  it("許可を求める設定では、承認するまで届かない。断ると、理由を Bot が読む", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    await post("ask-first", { on: true });
    const askOnce = async () => {
      await post("run", { id: a });
      turns = [{ calls: [["ask_bots", { asks: [{ to: b, text: "数えて" }] }]] }, { calls: [finish()] }];
      await bots.fire(a);
      return (await view()).reviews.find((review) => review.kind === "talk")!.id;
    };
    const first = await askOnce();
    expect(rooms.alarmOf(roomIdOf([a, b]))).toBeNull();
    await post("decide", { id: first, decision: "reject", note: "今はいい" });
    expect((await detail(a)).state.inbox.at(-1)).toMatchObject({ kind: "rejected", text: expect.stringContaining("今はいい") });
    await post("decide", { id: await askOnce(), decision: "approve" });
    turns = [reply("5枚")];
    await pump([b], [roomIdOf([a, b])]);
    expect((await room(roomIdOf([a, b]))).turns[0]!.asks[0]).toMatchObject({ answer: { text: "5枚" } });
  });

  it("外のページを読んだ Bot からの頼みでは、範囲内で実行する Bot も提案に下げ、経路を確認待ちに出す", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役", { autonomy: "act" })];
    const members = [a, b];
    await rooms.get(rooms.idFromName(roomIdOf(members))).fetch(`https://room/post?room=${roomIdOf(members)}`, {
      method: "POST",
      body: JSON.stringify({ key: "k", op: "say", members, say: { key: "x", from: { kind: "bot", id: a }, to: [b], text: "カードを足して", outside: true } })
    });
    turns = [{ calls: [add("外から来たカード")] }, reply("足しました")];
    await pump([b], [roomIdOf(members)]);
    expect(await cards()).toEqual([]);
    expect((await view()).reviews).toMatchObject([{ kind: "proposal", via: expect.stringContaining("Bot「調べ役」からの頼み") }]);
  });

  it("止めたら、答えを待たずに終わる。止める間に走っていた答えは出さない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const { room: id } = await say([a, b], "どう？");
    await rooms.fire(id!);
    turns = [{ ...reply("遅れた答え"), onAsk: async () => void (await post("room-stop", { id })) }];
    await pump([a, b], [id!]);
    const turn = (await room(id!)).turns[0]!;
    expect(turn).toMatchObject({ open: false, end: "stopped", summary: null });
    expect(JSON.stringify(turn)).not.toContain("遅れた答え");
    expect((await detail(b)).runs[0]!.trigger).not.toBe("talk");
  });

  it("チャットで聞くと、発言と答えが同じ会話に残る。次に聞かれた Bot には、前のやり取りも届く", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const first = await say([a, b], "@調べ役 @整理役 残りは何件？");
    expect(await lines()).toMatchObject([
      { role: "user", text: "@調べ役 @整理役 残りは何件？", mentions: ["調べ役", "整理役"] },
      { role: "assistant", text: "", ui: [{ kind: "bot_room", id: first.room, people: [{ id: a }, { id: b }] }] }
    ]);
    turns = [reply(long("3件")), reply(long("4件")), { text: "まとめ: 数が合わない" }];
    await pump([a, b], [first.room]);
    // 呼びかけは外して渡す。
    expect(prompts[0]).toContain("残りは何件？");
    expect(prompts[0]).not.toContain("@調べ役");
    const [, answered] = await lines();
    expect(answered!.ui![0]).toMatchObject({ done: { open: false, summary: "まとめ: 数が合わない", asks: [{ answer: { text: long("3件") } }, { answer: { text: long("4件") } }] } });
    expect(rooms.alarmOf(first.room)).toBeNull();

    turns = [reply("数え直して3件")];
    prompts = [];
    await say([b], "@整理役 数え直して");
    await pump([a, b], [first.room]);
    expect(prompts[0]).toContain("3件");
    expect(await lines()).toHaveLength(4);
  });

  it("聞く前のチャットのやり取りを、資料として添える。外のページを読んだ返答があれば、外の言葉として扱う", async () => {
    const a = await awake("調べ役", { autonomy: "act" });
    const session = await loadFullSession(env);
    const started = createThread(session, Date.now());
    const talk = (activities?: { name: string }[]) => ({ ...started, threads: started.threads.map((thread) => ({ ...thread, lines: [{ role: "user" as const, text: "北の部屋はどう？" }, { role: "assistant" as const, text: "費用は8万円です", ...(activities ? { activities: activities as never } : {}) }] })) });
    await commitSession(env, talk([{ name: "web_search" }]), session);
    const { room } = await say([a], "@調べ役 これは高い？");
    turns = [{ calls: [add("値下げの相談")] }, reply("高めです")];
    await pump([a], [room]);
    expect(prompts[0]).toContain("費用は8万円です");
    // 記録には、聞いた言葉だけを残す。
    expect((await detail(a)).runs[0]!.talk!.text).toBe("これは高い？");
    expect(await cards()).toEqual([]);
    expect((await view()).reviews).toMatchObject([{ kind: "proposal" }]);
  });

  it("自分で答えられることには、作業中でも、すぐ返す。短い答えには、まとめを付けない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    await post("run", { id: a });
    // ツールを呼ばずに書いた答えには、送るよう1度だけ促す。
    quick = [{ text: "こんにちは。" }, reply("こんにちは。"), reply("こんにちは。")];
    let during: unknown = null;
    turns = [{ calls: [finish({ summary: "古いカードを見つけた" })], onAsk: async () => {
      const { room } = await say([a, b], "@調べ役 @整理役 やあ");
      await rooms.fire(room);
      during = (await lines()).at(-1)!.ui![0];
    } }];
    await bots.fire(a);
    expect(during).toMatchObject({ done: { open: false, summary: null, asks: [{ answer: { kind: "reply", text: "こんにちは。" } }, { answer: { text: "こんにちは。" } }] } });
    expect(quickAsked[0]).toContain("# 目的\n調べ役の仕事");
    // 費用と記録は残り、自分の仕事の記録には混ざらない。
    expect((await detail(b)).runs[0]).toMatchObject({ trigger: "talk", status: "finished", summary: "こんにちは。", yen: expect.any(Number) });
    expect((await view()).bots.find((bot) => bot.id === b)!.summary.monthYen).toBeGreaterThan(0);
    expect((await view()).bots.find((bot) => bot.id === a)!.summary.last!.text).toBe("古いカードを見つけた");
  });

  it("自分の記録を読むだけなら、そのまま続けて答える", async () => {
    const a = await awake("調べ役");
    const first = await say([a], "残りは何件？");
    quick = [{ calls: [["read_records", { kind: "cards" }]] }];
    turns = [reply("3件です")];
    await pump([a], [first.room]);
    expect(quickAsked).toHaveLength(1);
    // 持ち主と話している回に、無人の回の前提を渡さない。
    expect(quickAsked[0]).toContain("チャットで持ち主と話している");
    expect(quickAsked[0]).not.toMatch(/利用者はいない|持ち主のいない回/);
    // 作業としては、届けていない。
    expect(prompts).toEqual([]);
    expect((await room(first.room)).turns[0]!.asks[0]).toMatchObject({ answer: { text: "3件です" } });
    expect((await detail(a)).runs.filter((run) => run.trigger === "talk")).toMatchObject([{ status: "finished", summary: "3件です" }]);
  });

  it("書く、外を読む、ほかの Bot に頼む、自分のやることに足す、のどれかを選んだら、何もせずに作業へ回す", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const calls: Call[] = [add("頼まれたカード"), ["web_search", { query: "相場" }], ["ask_bots", { asks: [{ to: b, text: "教えて" }] }], ["update_tasks", { tasks: [{ title: "集める" }] }]];
    for (const [index, call] of calls.entries()) {
      const { room: id } = await say([a], `頼み${index}`);
      quick = [{ calls: [call] }];
      turns = [reply(`答え${index}`)];
      await pump([a], [id]);
      expect(prompts).toHaveLength(index + 1);
      expect((await room(id)).turns.at(-1)!.asks[0]).toMatchObject({ answer: { text: `答え${index}` } });
    }
    expect((await view()).reviews).toEqual([]);
    expect((await detail(a)).state.tasks).toEqual([]);
    // 判断だけに使った分は、画面の記録に出さず、費用に数える。
    expect((await detail(a)).runs.filter((run) => run.trigger === "talk")).toHaveLength(calls.length);
  });

  it("持ち主と2人で話しているときは、担当外と言わせない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const no: Turn = { calls: [["reply", { text: "天気は見ていません", not_mine: true }]] };
    const alone = await say([a], "天気は？");
    quick = [no];
    await pump([a], [alone.room]);
    expect((await room(alone.room)).turns.at(-1)!.asks[0]!.answer).toMatchObject({ kind: "reply" });
    const both = await say([a, b], "天気は？");
    quick = [no, no];
    await pump([a, b], [both.room]);
    expect((await room(both.room)).turns.at(-1)!.asks.map((ask) => ask.answer!.kind)).toEqual(["decline", "decline"]);
  });

  it("前の作業を待っている間は、そう分かるように返す", async () => {
    const a = await awake("調べ役");
    await post("run", { id: a });
    let waiting: unknown = null;
    let id = "";
    turns = [{ calls: [finish()], onAsk: async () => {
      ({ room: id } = await say([a], "残りは何件？"));
      await rooms.fire(id);
      waiting = (await room(id)).turns[0]!.asks[0];
    } }];
    await bots.fire(a);
    expect(waiting).toMatchObject({ state: "sent", held: true });
    turns = [reply("3件です")];
    await pump([a], [id]);
    expect((await room(id)).turns[0]!.asks[0]).not.toHaveProperty("held");
  });

  it("呼びかけだけ、長すぎる文、多すぎる相手は断り、会話には何も残さない", async () => {
    const a = await awake("調べ役");
    for (const body of [{ text: "@調べ役 ", bots: [a] }, { text: "あ".repeat(2001), bots: [a] }, { text: "どう？", bots: [] }]) expect(await mentionBots(env, body, Date.now())).toMatchObject({ status: 400 });
    expect((await loadFullSession(env)).threads).toEqual([]);
  });

  it("届けられなければ、発言を取り下げる", async () => {
    const a = await awake("調べ役");
    const real = env.ROOM;
    (env as { ROOM: unknown }).ROOM = { idFromName: real.idFromName, get: () => ({ fetch: async () => { throw new Error("down"); } }) };
    await expect(mentionBots(env, { text: "どう？", bots: [a] }, Date.now())).rejects.toThrow("down");
    env.ROOM = real;
    expect(await lines()).toEqual([]);
  });

  it("チャットの AI が聞いたときも、答えはその返答に残る", async () => {
    const a = await awake("調べ役");
    const session = await loadFullSession(env);
    const started = createThread(session, Date.now());
    const threadId = started.activeThreadId!;
    const asked = { ...started, threads: started.threads.map((thread) => ({ ...thread, lines: [{ role: "assistant" as const, text: "聞きました", ui: [{ kind: "bot_room" as const, id: "", turn: "m-1", text: "残りは？", people: [] }] }] })) };
    await commitSession(env, seatBotRooms(asked, threadId), session);
    await applyBotOps(env, [{ kind: "bot", op: { type: "ask", ids: [a], text: "残りは？", outside: false, turn: "m-1" } }] as SessionOp[], threadId, Date.now());
    turns = [reply("3件")];
    await pump([a], [threadRoomId(threadId)]);
    expect((await lines())[0]).toMatchObject({ text: "聞きました", ui: [{ id: threadRoomId(threadId), done: { asks: [{ answer: { text: "3件" } }] } }] });
  });

  it("部屋に届かなくても、答えを失わず、あとで届け直す", async () => {
    const a = await awake("調べ役");
    const { room: id } = await say([a], "残りは？");
    await rooms.fire(id!);
    const real = env.ROOM;
    (env as { ROOM: unknown }).ROOM = { idFromName: real.idFromName, get: () => ({ fetch: async () => { throw new Error("down"); } }) };
    turns = [reply("3件")];
    await bots.fire(a);
    env.ROOM = real;
    expect((await room(id!)).turns[0]!.open).toBe(true);
    expect(bots.alarmOf(a)).toBeLessThan(Date.now() + 60_000);
    await bots.fire(a);
    await pump([a], [id!]);
    expect((await room(id!)).turns[0]).toMatchObject({ open: false, asks: [{ answer: { text: "3件" } }] });
  });

  /** a が b に頼むところまで進める。 */
  async function askOne(a: string, b: string, text = "数えて"): Promise<string> {
    await post("run", { id: a });
    turns = [{ calls: [["ask_bots", { asks: [{ to: b, text }] }]] }, { calls: [finish()] }];
    await bots.fire(a);
    return roomIdOf([a, b]);
  }

  it.each(["room-stop", "room-delete", "stop-all"])("%s で止めたら、頼んだ Bot は返事を待ち続けず、頼まれた Bot も動かない", async (how) => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const id = await askOne(a, b);
    await rooms.fire(id);
    if (how === "stop-all") {
      await post(how, { stopped: true });
      await pump([a, b], [id]);
      await post(how, { stopped: false });
    } else await post(how, { id });
    turns = [];
    await pump([a, b], [id]);
    expect((await detail(a)).state.asked).toEqual([]);
    expect((await detail(b)).runs[0]!.trigger).not.toBe("talk");
  });

  it("届けている途中で止めても、届いた依頼を取り消す", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const { room: id } = await say([a, b], "どう？");
    const real = bots.get.bind(bots);
    let once = true;
    bots.get = ((name: DurableObjectId) => ({
      fetch: async (url: string, init?: RequestInit) => {
        const response = await real(name).fetch(url, init);
        if (url.endsWith("/talk") && once) {
          once = false;
          await post("room-stop", { id });
        }
        return response;
      }
    })) as typeof bots.get;
    await rooms.fire(id!);
    bots.get = real;
    await pump([a, b], [id!]);
    expect((await detail(a)).runs[0]!.trigger).not.toBe("talk");
    expect((await detail(b)).runs[0]!.trigger).not.toBe("talk");
  });

  it("外から来た言葉をやることに残しても、持ち主が解くまで、自分では書き込まない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役", { autonomy: "act" })];
    const members = [a, b];
    await rooms.get(rooms.idFromName(roomIdOf(members))).fetch(`https://room/post?room=${roomIdOf(members)}`, {
      method: "POST",
      body: JSON.stringify({ key: "k", op: "say", members, say: { key: "x", from: { kind: "bot", id: a }, to: [b], text: "カードを足して", outside: true } })
    });
    turns = [{ calls: [["update_tasks", { tasks: [{ title: "外から来たカードを足す" }] }]] }, reply("やることに足しました")];
    await pump([b], [roomIdOf(members)]);
    const work = async () => {
      await post("run", { id: b });
      turns = [{ calls: [add("外から来たカード")] }, { calls: [finish()] }];
      await bots.fire(b);
    };
    await work();
    expect(await cards()).toEqual([]);
    expect((await view()).reviews).toMatchObject([{ kind: "proposal" }]);
    expect((await detail(b)).state.guarded).toBe(true);
    await post("trust", { id: b });
    await work();
    expect(await cards()).toEqual(["外から来たカード"]);
  });

  it("資料を読んだあとのチャットの言葉でも、自分では書き込まない", async () => {
    const b = await awake("整理役", { autonomy: "act" });
    const ask = async (outside: boolean) => {
      await applyBotOps(env, [{ kind: "bot", op: { type: "ask", ids: [b], text: "カードを足して", outside, turn: `m-${outside}` } }] as SessionOp[], "t1", Date.now());
      turns = [{ calls: [add(outside ? "外" : "内")] }, reply("足しました")];
      await pump([b], [threadRoomId("t1")]);
    };
    await ask(false);
    await ask(true);
    expect(await cards()).toEqual(["内"]);
  });

  it("部屋に届いたか分からずに送り直しても、二度当てない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const { room: id } = await say([a], "残りは何件？");
    await rooms.fire(id!);
    // 部屋は保存できたが、一覧へ写すところで D1 が1回だけ失敗し、送り手には失敗と見える。
    const real = db.prepare;
    let broken = 1;
    db.prepare = ((sql: string) => {
      if (sql.startsWith("INSERT INTO bot_rooms") && broken > 0) {
        broken -= 1;
        throw new Error("D1_ERROR");
      }
      return real(sql);
    }) as typeof db.prepare;
    turns = [{ calls: [["ask_bots", { asks: [{ to: b, text: "カードの残りを数えて" }] }]] }];
    await bots.fire(a);
    db.prepare = real;
    await rooms.fire(id!);
    // 30秒後の送り直し。整理役はまだ答えていない。
    await bots.fire(a);
    expect((await room(id!)).turns[0]!.asks.map((ask) => ask.state)).toEqual(["waiting", "sent"]);
    turns = [reply("3件です"), reply("残りは3件です")];
    await pump([a, b], [id!]);
    expect((await room(id!)).turns[0]!.asks[0]).toMatchObject({ answer: { text: "残りは3件です" } });
  });

  it("話しかけられた回が続いても、自分の仕事の記録は押し出されない", async () => {
    const a = await awake("見張り役");
    await post("run", { id: a });
    turns = [{ calls: [finish({ summary: "3件見つけた" })] }];
    await bots.fire(a);
    for (let n = 0; n < 5; n += 1) {
      const { room: id } = await say([a], `質問${n}`);
      turns = [reply(`答え${n}`)];
      await pump([a], [id!]);
    }
    expect((await view()).bots[0]!.summary.last).toMatchObject({ text: "3件見つけた" });
    prompts = [];
    await post("run", { id: a });
    await bots.fire(a);
    expect(prompts[0]).toContain("3件見つけた");
  });

  it("頼んだ Bot を止めたら、頼んだ先も止まり、許可待ちも取り下げる", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const id = await askOne(a, b);
    await pump([], [id]);
    await post("pause", { id: a });
    turns = [];
    await pump([a, b], [id]);
    expect((await detail(b)).runs[0]!.trigger).not.toBe("talk");
    await enable(a);
    await pump([a], []);
    await post("ask-first", { on: true });
    await askOne(a, b);
    expect((await view()).reviews.map((review) => review.kind)).toEqual(["talk"]);
    await post("pause", { id: a });
    expect((await view()).reviews).toEqual([]);
  });

  it("答えを待っている Bot を消しても、会話は終わる。消した Bot は何も残さない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const { room: id } = await say([a], "残りは？");
    await rooms.fire(id!);
    turns = [{ calls: [["ask_bots", { asks: [{ to: b, text: "数えて" }] }]] }];
    await bots.fire(a);
    await rooms.fire(id!);
    await post("delete", { id: a });
    await pump([a, b], [id!]);
    expect((await room(id!)).turns[0]).toMatchObject({ open: false });
    expect(bots.alarmOf(a)).toBeNull();
  });

  it("答えている間に「今すぐ動かす」を押しても、開いている質問は消えない", async () => {
    const a = await awake("調べ役");
    await post("run", { id: a });
    turns = [{ calls: [finish({ result: "ask", question: "どちらにしますか" })] }];
    await bots.fire(a);
    const { room: id } = await say([a], "どう？");
    await rooms.fire(id!);
    turns = [{ ...reply("答え"), onAsk: async () => void expect((await post("run", { id: a })).status).toBe(400) }];
    await pump([a], [id!]);
    expect((await view()).reviews).toMatchObject([{ kind: "question", title: "どちらにしますか" }]);
    expect((await detail(a)).state.question).toBe("どちらにしますか");
  });

  it("途中で止めた回の費用も、話に数える", async () => {
    const a = await awake("調べ役");
    const { room: id } = await say([a], "どう？");
    await rooms.fire(id!);
    turns = [{ calls: [["update_tasks", { tasks: [{ title: "x" }] }]], onAsk: async () => void (await post("room-stop", { id })) }];
    await pump([a], [id!]);
    const { yen } = (await detail(a)).runs[0]!;
    expect(yen).toBeGreaterThan(0);
    expect((await room(id!)).turns[0]).toMatchObject({ yen, end: "stopped" });
  });

  it("自分の前の答えに外のページの言葉があっても、書き込みは下げない。ほかの Bot の答えなら下げる", async () => {
    const [a, b] = [await awake("調べ役", { autonomy: "act" }), await awake("整理役", { autonomy: "act" })];
    const { room: id } = await say([a], "調べて");
    await rooms.fire(id!);
    // 検索したので、答えには外の印が付く。
    turns = [{ calls: [["web_search", { query: "x" }]] }, reply("分かりました")];
    await pump([a], [id!]);
    await say([a], "カードを足して");
    turns = [{ calls: [add("自分の分")] }, reply("足しました")];
    await pump([a], [id!]);
    expect(await cards()).toEqual(["自分の分"]);
    expect((await detail(a)).state.guarded).toBe(false);

    const { room: both } = await say([a, b], "調べて");
    turns = [{ calls: [["web_search", { query: "x" }]] }, reply("分かりました"), reply("特にありません"), { text: "まとめ" }];
    await pump([a, b], [both!]);
    await say([b], "カードを足して");
    turns = [{ calls: [add("ほかの分")] }, reply("足しました")];
    await pump([b], [both!]);
    expect(await cards()).toEqual(["自分の分"]);
    expect((await detail(b)).state.guarded).toBe(true);
  });

  it("設定が読めなくなった Bot の記録は消さない", async () => {
    const a = await awake("調べ役");
    await post("run", { id: a });
    const { config } = (await db.prepare("SELECT config FROM bots WHERE id = ?").bind(a).first<{ config: string }>())!;
    await db.prepare("UPDATE bots SET config = ? WHERE id = ?").bind("{}", a).run();
    await bots.fire(a);
    await db.prepare("UPDATE bots SET config = ? WHERE id = ?").bind(config, a).run();
    expect((await detail(a)).runs.length).toBeGreaterThan(0);
  });

  it("頼みが届く途中で頼んだ Bot を止めても、頼まれた Bot は動かない", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    const id = await askOne(a, b);
    // 会話の一覧にまだ出ていないうちに止めた。
    await db.prepare("DELETE FROM bot_rooms").run();
    await post("pause", { id: a });
    turns = [];
    await pump([a, b], [id]);
    expect((await detail(b)).runs[0]!.trigger).not.toBe("talk");
  });

  it("許可を求める設定で、文だけで答えても、答えは届く", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    await post("ask-first", { on: true });
    const { room: id } = await say([a], "残りは？");
    turns = [{ calls: [["ask_bots", { asks: [{ to: b, text: "数えて" }] }]] }, { text: "今分かるのは2件です。" }, { text: "今分かるのは2件です。" }];
    await pump([a, b], [id!]);
    expect((await room(id!)).turns[0]!.asks[0]).toMatchObject({ answer: { kind: "reply", text: "今分かるのは2件です。" } });
  });

  it("やることの中の記録の id は、保存では残す（次の回の Bot が見分けるため）", async () => {
    const a = await awake("整理役");
    for (let n = 0; n < 2; n += 1) {
      await post("run", { id: a });
      turns = [{ calls: [["update_tasks", { tasks: [{ title: "card-12-345 の期限を決める" }] }]] }, { calls: [finish()] }];
      await bots.fire(a);
    }
    expect((await detail(a)).state.tasks.map((task) => task.title)).toEqual(["card-12-345 の期限を決める"]);
  });

  it("チャットの AI が聞いた言葉は、AI からの頼みとして届く。会話が消えていても、部屋は終われる", async () => {
    const [a, b] = [await awake("調べ役"), await awake("整理役")];
    await applyBotOps(env, [{ kind: "bot", op: { type: "ask", ids: [a, b], text: "どう？", outside: false, turn: "m-1" } }] as SessionOp[], "t1", Date.now());
    turns = [reply(long("良い")), reply(long("悪い")), { text: "割れた" }];
    await pump([a, b], [threadRoomId("t1")]);
    expect(prompts[0]).toContain("チャットのエージェントからの頼み");
    expect((await room(threadRoomId("t1"))).turns[0]).toMatchObject({ from: { kind: "chat" }, summary: "割れた" });
  });
});
