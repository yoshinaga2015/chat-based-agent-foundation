import { DurableObject } from "cloudflare:workers";
import {
  ROOM_ROUND_MAX,
  addBotEvent,
  dropStaleAsked,
  emptyBotState,
  jstDate,
  jstMonthStart,
  readBotState,
  roomIdOf,
  settleBotRun,
  settleBotTalk,
  startBot,
  stopBot,
  type BotAsked,
  type BotEventKind,
  type BotOutcome,
  type BotProposal,
  type BotRunEnd,
  type BotRunNote,
  type BotState,
  type BotTalk,
  type BotTrigger,
  type DomainChange,
  type PageMark,
  type RoomAnswer
} from "agent";
import type { BotAsk, BotRunStep } from "session";
import {
  botExists,
  insertReview,
  readAllStopped,
  readAskFirst,
  readBot,
  readBotOverview,
  releaseYen,
  setBotStatus,
  setBotSummary,
  withdrawReviews,
  type BotRow
} from "./bot-store";
import { mailOwner } from "./bot-mail";
import { STUB_USER_ID } from "./constants";
import { postRoom, type RoomPost, type RoomPosted } from "./room-do";
import { setBotWatch } from "./store";

/** running のほかは終わった回。lost は走らせ先が落ちた。looked は、すぐ答えられるかを見て、作業に回した（費用だけを数え、画面には出さない）。 */
export type BotRunStatus = "running" | "finished" | "budget" | "timeout" | "failed" | "lost" | "stopped" | "no_budget" | "looked";

export interface BotRunRecord {
  id: string;
  at: number;
  endedAt: number | null;
  trigger: BotTrigger;
  status: BotRunStatus;
  outcome: BotOutcome | null;
  summary: string;
  yen: number;
  steps: BotRunStep[];
  sources: string[];
  question?: string;
  /** 「知らせる条件」に当てはまった回。 */
  notified?: true;
  /** 持ち主へのメール。送る設定がない配備と、知らせることがない回には無い。 */
  mail?: "sent" | "failed";
  /** 話しかけられた回の、相手と言葉。 */
  talk?: { ask: string; room: string; from: string; text: string };
  /** ほかの Bot に頼んだこと。 */
  asked?: { names: string[]; text: string };
  /** ほかの Bot の返事を受けて動いた回が、続いている回数。 */
  round?: number;
}

/** 次の回に見せる、これまでの回。 */
export interface BotPast {
  recent: BotRunNote[];
  monthYen: number;
  /** これまでの回で開いたページ。 */
  knownUrls: string[];
}

/** 走らせ先（BotRunner）へ渡す、この回の頼み。 */
export interface BotRunJob extends BotPast {
  botId: string;
  runId: string;
  /** 走り始めたときの設定の版。 */
  version: number;
  trigger: BotTrigger;
  state: BotState;
  /** 見張っているページの、前の回の中身。 */
  pages: PageMark[];
  talk?: BotTalk;
  /** この回に、ほかの Bot へ頼んでよいか。 */
  canAsk: boolean;
  at: number;
}

/** 走らせ先が返す結果。 */
export type BotRunReport =
  | { kind: "stopped"; yen: number }
  | {
      kind: "ran";
      end: Omit<BotRunEnd, "taken">;
      summary: string;
      yen: number;
      steps: BotRunStep[];
      sources: string[];
      notify: boolean;
      proposal: BotProposal | null;
      ask: BotAsk | null;
      /** 操作してよいか、持ち主に聞くサイト。 */
      sites: string[];
      answer: Pick<RoomAnswer, "kind" | "text"> | null;
      /** 見張っているページの今の中身。次に比べる元にする。 */
      pages?: PageMark[];
    };

/** 受け取った結果の控え。当て終わる前に落ちたとき、次の予約実行で当て直す。 */
interface StoredReport {
  runId: string;
  report: BotRunReport;
  taken: string[];
}

export interface BotDetail {
  state: BotState;
  runs: BotRunRecord[];
}

/** 残す回の数。これより古くても、月の費用を数えるのに要る日数の分は残す。 */
const RUNS_KEEP = 300;
const RUNS_KEEP_MS = 40 * 24 * 60 * 60 * 1000;
const RUNS_SHOWN = 30;
const RECENT_RUNS = 5;
const RECENT_TALKS = 3;
/** 予約実行の1回は長くても15分。これを過ぎても走っている印があれば、走らせ先が落ちている。 */
export const BOT_RUN_STUCK_MS = 20 * 60 * 1000;
const LOST: BotRunReport = { kind: "ran", end: { outcome: null, stopped: "lost" }, summary: "途中で止まりました。", yen: 0, steps: [], sources: [], notify: false, proposal: null, ask: null, sites: [], answer: null };
/** Bot が自分から始められる話の、1日の数。返事を待つだけの回が続いても、費用と確認待ちが膨らまないようにする。 */
const ASKS_PER_DAY = 10;
/** 部屋に届けられなかったときと、費用の残りを待つとき、もう一度試すまでの間。 */
const TALK_RETRY_MS = 30 * 1000;
/**
 * 費用の枠をほかの Bot が取り置いている間、試し直すまでの間。長さをばらつかせる。
 * 残りが少ないときに2体が同時に始めると、互いの取り置きを見て、どちらも待ち続けるため。
 */
const TALK_BUSY_MS = 3 * 1000;
const spread = (ms: number): number => Math.round(ms * (0.5 + Math.random()));
/** 許可を待っている頼みを「頼んだ」と書くモデルがいるので、コードで書き足す。 */
const PERMIT_TEXT = "ほかの Bot への頼みは、許可を待っています。";
const SITE_TEXT = "サイトの操作は、許可を待っています。";
const NO_BUDGET_TEXT = "費用の上限に届いているため、動きませんでした。";

/**
 * Bot 1体の置き場。やること一覧、作業メモ、出来事、回の記録、次に起きる時刻を持つ。
 * 起きるのは予約実行（alarm）。1体の回は1つずつ走り、ほかの Bot や会話を待たせない。
 * モデルの呼び出しは BotRunner が行う。ここは、始めることと、結果を当てて次の時刻を決めることだけをする。
 */
export class BotDO extends DurableObject {
  private ready: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          bot_id TEXT NOT NULL,
          payload TEXT NOT NULL,
          request TEXT,
          seq INTEGER NOT NULL DEFAULT 0,
          report TEXT
        );
        CREATE TABLE IF NOT EXISTS run (
          id TEXT PRIMARY KEY,
          at INTEGER NOT NULL,
          yen REAL NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS page (
          url TEXT PRIMARY KEY,
          text TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS talk (
          key TEXT PRIMARY KEY,
          ask TEXT NOT NULL,
          payload TEXT NOT NULL,
          after INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS outbox (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          room TEXT NOT NULL,
          payload TEXT NOT NULL,
          after INTEGER NOT NULL
        );
      `);
    });
  }

  private get db(): D1Database {
    return (this.env as Env).DB;
  }

  private load(): { botId: string; state: BotState; request: "manual" | null } | null {
    const row = this.ctx.storage.sql.exec<{ bot_id: string; payload: string; request: string | null }>("SELECT bot_id, payload, request FROM state WHERE id = 1").toArray()[0];
    return row ? { botId: row.bot_id, state: readBotState(JSON.parse(row.payload)), request: row.request === "manual" ? row.request : null } : null;
  }

  private save(state: BotState): void {
    this.ctx.storage.sql.exec("UPDATE state SET payload = ? WHERE id = 1", JSON.stringify(state));
  }

  private ensure(botId: string): BotState {
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO state (id, bot_id, payload) VALUES (1, ?, ?)", botId, JSON.stringify(emptyBotState()));
    return this.load()!.state;
  }

  private nextId(prefix: string): string {
    this.ctx.storage.sql.exec("UPDATE state SET seq = seq + 1 WHERE id = 1");
    const seq = this.ctx.storage.sql.exec<{ seq: number }>("SELECT seq FROM state WHERE id = 1").one().seq;
    return `${prefix}${seq}`;
  }

  /** 新しい順。own は、自分の仕事の回だけ。前の版の試運転は、反映していない書き込みを「済んだ」と書いているので除く。 */
  private runs(limit: number, only: "all" | "own" | "talk" = "all"): BotRunRecord[] {
    const where = `WHERE status <> 'looked'${only === "own" ? " AND json_extract(payload, '$.trigger') NOT IN ('talk', 'trial')" : only === "talk" ? " AND json_extract(payload, '$.trigger') = 'talk'" : ""}`;
    return this.ctx.storage.sql
      .exec<{ payload: string }>(`SELECT payload FROM run ${where} ORDER BY at DESC, rowid DESC LIMIT ?`, limit)
      .toArray()
      .map((row) => JSON.parse(row.payload) as BotRunRecord);
  }

  /** 次の回に見せる、これまでの回。 */
  private past(now: number): BotPast {
    // 話しかけられた回が続いても、自分の仕事の記録が押し出されないよう、分けて読む。
    const recent = [...this.runs(RECENT_RUNS, "own").filter((item) => item.status !== "no_budget"), ...this.runs(RECENT_TALKS, "talk")].sort((left, right) => right.at - left.at);
    return {
      recent: recent.map((item) => ({ at: item.at, outcome: item.outcome, ...(item.talk ? { talk: true as const } : {}), summary: item.talk ? `${item.talk.from}から「${item.talk.text.slice(0, 80)}」と聞かれた。${item.summary}` : item.summary })),
      monthYen: this.monthYen(now),
      knownUrls: [...new Set(this.runs(RUNS_SHOWN).flatMap((item) => item.sources))]
    };
  }

  private writeRun(run: BotRunRecord): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO run (id, at, yen, status, payload) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET yen = excluded.yen, status = excluded.status, payload = excluded.payload",
      run.id,
      run.at,
      run.yen,
      run.status,
      JSON.stringify(run)
    );
  }

  private readRun(id: string): BotRunRecord | null {
    const row = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM run WHERE id = ?", id).toArray()[0];
    return row ? (JSON.parse(row.payload) as BotRunRecord) : null;
  }

  private running(): BotRunRecord | null {
    const row = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM run WHERE status = 'running' ORDER BY rowid DESC LIMIT 1").toArray()[0];
    return row ? (JSON.parse(row.payload) as BotRunRecord) : null;
  }

  private monthYen(now: number): number {
    return this.ctx.storage.sql.exec<{ yen: number }>("SELECT COALESCE(SUM(yen), 0) AS yen FROM run WHERE at >= ?", jstMonthStart(now)).one().yen;
  }

  /** 次に起きる時刻に予約する。頼まれた回と、話しかけられた言葉があれば、すぐ起きる。走っている間は、終わったときに予約し直す。 */
  private async arm(): Promise<void> {
    const loaded = this.load();
    if (!loaded || this.running()) return;
    const first = (table: "talk" | "outbox") => this.ctx.storage.sql.exec<{ at: number | null }>(`SELECT MIN(after) AS at FROM ${table}`).one().at;
    const times = [loaded.request ? 0 : null, first("talk"), first("outbox"), loaded.state.wakeAt].filter((at) => at !== null);
    if (times.length === 0) return this.ctx.storage.deleteAlarm();
    return this.ctx.storage.setAlarm(Math.max(Date.now(), Math.min(...times)));
  }

  private nextTalk(now: number): BotTalk | null {
    const row = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM talk WHERE after <= ? ORDER BY rowid LIMIT 1", now).toArray()[0];
    return row ? (JSON.parse(row.payload) as BotTalk) : null;
  }

  /** 部屋へ送るものを控える。送るのは flush。送れなくても消えない。 */
  private post(room: string, body: RoomPosted): void {
    this.ctx.storage.sql.exec("INSERT INTO outbox (room, payload, after) VALUES (?, ?, 0)", room, JSON.stringify({ key: crypto.randomUUID(), ...body } satisfies RoomPost));
  }

  private async flush(): Promise<void> {
    for (const row of this.ctx.storage.sql.exec<{ id: number; room: string; payload: string }>("SELECT id, room, payload FROM outbox ORDER BY id").toArray()) {
      try {
        await postRoom(this.env as Env, row.room, JSON.parse(row.payload) as RoomPost);
        this.ctx.storage.sql.exec("DELETE FROM outbox WHERE id = ?", row.id);
      } catch (error) {
        console.warn("[fudo] bot reply not delivered", error instanceof Error ? error.message.slice(0, 200) : "unknown");
        this.ctx.storage.sql.exec("UPDATE outbox SET after = ? WHERE id = ?", Date.now() + TALK_RETRY_MS, row.id);
      }
    }
  }

  /** 話しかけられた言葉に答えを返し、受け取った印を消す。取り消された言葉には返さない。 */
  private answerTalk(talk: BotTalk, answer: Pick<RoomAnswer, "kind" | "text">, more: { yen: number; sources?: string[]; outside?: boolean }, now: number): void {
    const waiting = this.ctx.storage.sql.exec("SELECT key FROM talk WHERE key = ?", talk.key).toArray().length > 0;
    this.ctx.storage.sql.exec("DELETE FROM talk WHERE key = ?", talk.key);
    if (waiting || more.yen > 0) this.post(talk.room, { op: "answer", ask: talk.ask, answer: { ...answer, at: now, sources: more.sources ?? [], outside: more.outside === true }, yen: more.yen });
  }

  /** 止まっている間に届いた言葉には、答えられないと返す。 */
  private refuseTalks(now: number): void {
    for (const row of this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM talk").toArray()) this.answerTalk(JSON.parse(row.payload) as BotTalk, { kind: "absent", text: "止まっているため、答えられません。" }, { yen: 0 }, now);
  }

  /** 一覧に出す要約を D1 に写す。 */
  private async publish(now: number): Promise<void> {
    const loaded = this.load();
    if (!loaded) return;
    const running = this.running();
    const last = this.runs(2, "own").find((run) => run.status !== "running") ?? null;
    await setBotSummary(this.db, STUB_USER_ID, loaded.botId, {
      wakeAt: loaded.state.wakeAt,
      runningSince: running?.at ?? null,
      held: this.ctx.storage.sql.exec<{ ask: string }>("SELECT ask FROM talk").toArray().map((row) => row.ask).filter((ask) => ask !== running?.talk?.ask),
      last: last ? { at: last.at, outcome: last.outcome, text: last.summary } : null,
      monthYen: this.monthYen(now)
    });
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);
    const now = Date.now();
    if (request.method === "GET" && url.pathname === "/detail") {
      return Response.json({ state: this.load()?.state ?? emptyBotState(), runs: this.runs(RUNS_SHOWN) } satisfies BotDetail);
    }
    if (request.method === "GET" && url.pathname === "/brief") {
      return Response.json({ state: this.load()?.state ?? emptyBotState(), ...this.past(Date.now()) } satisfies BotPast & { state: BotState });
    }
    if (request.method === "GET" && url.pathname === "/wanted") {
      return Response.json({ wanted: this.readRun(url.searchParams.get("run") ?? "")?.status === "running" });
    }
    if (request.method !== "POST") return new Response("not found", { status: 404 });
    const body = (await request.json().catch(() => ({}))) as { botId?: string; kind?: BotEventKind; text?: string; about?: string; awake?: boolean; key?: string; round?: number; outside?: boolean; urls?: string[]; talk?: BotTalk; ask?: string; asked?: BotAsked; sites?: string[]; yen?: number };
    if (!body.botId) return new Response("bot_required", { status: 400 });
    const state = this.ensure(body.botId);

    if (url.pathname === "/start") {
      // もう予約があるか走っている Bot は、始め直さない。
      if (state.wakeAt === null && !this.running()) this.save(startBot(state, now));
    }
    else if (url.pathname === "/stop") {
      // まだ送っていない頼みは、送らない。
      this.ctx.storage.sql.exec("DELETE FROM outbox WHERE json_extract(payload, '$.op') = 'say'");
      this.save(stopBot({ ...state, asked: [] }));
      this.stopRunning(now);
    } else if (url.pathname === "/trust") this.save({ ...state, guarded: false, proven: true });
    else if (url.pathname === "/permit") {
      const hosts = (body.sites ?? []).filter((host) => !state.sites.includes(host));
      this.save(addBotEvent({ ...state, sites: [...state.sites, ...hosts] }, { id: this.nextId("e"), at: now, kind: "site", text: (body.sites ?? []).join("、") }, now, body.awake === true));
    } else if (url.pathname === "/forbid") this.save({ ...state, sites: state.sites.filter((host) => !(body.sites ?? []).includes(host)) });
    else if (url.pathname === "/hold") this.stopRunning(now);
    else if (url.pathname === "/restart") {
      // 設定が変わった。走っている回は前の設定のままなので止め、新しい設定で動き直す。
      this.stopRunning(now, "設定が変わったので、新しい設定で動き直します。");
      this.save({ ...state, wakeAt: now, wakeFor: "manual" });
    }
    else if (url.pathname === "/run") {
      if (this.running()) return Response.json({ ok: false, reason: "running" });
      // 手で動かすのは、質問への返事を待たずに進めてよい、ということ。
      this.save({ ...state, question: null, idle: 0, failures: 0 });
      this.ctx.storage.sql.exec("UPDATE state SET request = 'manual' WHERE id = 1");
    } else if (url.pathname === "/event") {
      if (body.kind === "peer") {
        // 返事を待っていない話の返事は、二度目に届いたもの。
        if (!state.asked.some((item) => item.id === body.key)) return Response.json({ ok: true });
        this.save({ ...state, asked: state.asked.filter((item) => item.id !== body.key) });
      }
      const event = {
        id: this.nextId("e"), at: now, kind: body.kind ?? ("relay" as const), text: body.text ?? "",
        ...(body.about ? { about: body.about } : {}),
        ...(body.kind === "peer" ? { round: body.round ?? 1, urls: body.urls ?? [] } : {}),
        ...(body.outside ? { outside: true } : {})
      };
      this.save(addBotEvent(this.load()!.state, event, now, body.awake === true));
    } else if (url.pathname === "/talk") {
      if (!body.talk) return new Response("talk_required", { status: 400 });
      this.ctx.storage.sql.exec("INSERT OR IGNORE INTO talk (key, ask, payload, after) VALUES (?, ?, ?, 0)", body.talk.key, body.talk.ask, JSON.stringify(body.talk));
    } else if (url.pathname === "/said") {
      // 作業の順番を待たずに、すぐ答えた。答えなかったときは、判断に使った費用だけを、このあとの回の前に残す。
      if (!body.talk) return new Response("talk_required", { status: 400 });
      const { ask, room, from } = body.talk;
      const text = body.talk.said ?? body.talk.text;
      this.writeRun({ id: this.nextId("r"), at: now, endedAt: now, trigger: "talk", status: body.text ? "finished" : "looked", outcome: null, summary: body.text ?? "", yen: body.yen ?? 0, steps: [], sources: [], talk: { ask, room, from, text } });
    } else if (url.pathname === "/untalk") {
      this.ctx.storage.sql.exec("DELETE FROM talk WHERE ask = ?", body.ask ?? "");
      if (this.running()?.talk?.ask === body.ask) this.stopRunning(now, "会話が終わったので、途中で止めました。");
    } else if (url.pathname === "/asked") {
      // 持ち主が、ほかの Bot に頼むことを許可した。
      if (body.asked && !state.asked.some((item) => item.id === body.asked!.id)) this.save({ ...state, asked: [...state.asked, body.asked] });
    } else if (url.pathname === "/reset") {
      // 目的が変わった。前の目的で作った一覧とメモは使わない。回の記録は残す。
      this.stopRunning(now);
      this.ctx.storage.sql.exec("DELETE FROM page");
      this.save({ ...emptyBotState(), wakeAt: state.wakeAt, wakeFor: state.wakeFor });
    } else if (url.pathname === "/destroy") {
      this.stopRunning(now);
      this.refuseTalks(now);
      await this.flush();
      await this.wipe();
      return Response.json({ ok: true });
    } else if (url.pathname === "/poke") {
      const running = this.running();
      // 予約実行の初めに、落ちた回として片付ける。
      if (running && now - running.at > BOT_RUN_STUCK_MS) await this.ctx.storage.setAlarm(now);
    } else return new Response("not found", { status: 404 });
    await this.arm();
    await this.publish(now);
    return Response.json({ ok: true });
  }

  private async wipe(): Promise<void> {
    for (const table of ["talk", "outbox", "page", "run", "state"]) this.ctx.storage.sql.exec(`DELETE FROM ${table}`);
    await this.ctx.storage.deleteAlarm();
  }

  /** 走っている回に、止まった印を付ける。走らせ先は、次にモデルを呼ぶ前と、保存する前にこれを見る。 */
  private stopRunning(now: number, summary = "持ち主が止めました。"): void {
    this.ctx.storage.sql.exec("UPDATE state SET request = NULL WHERE id = 1");
    const running = this.running();
    if (running) this.writeRun({ ...running, status: "stopped", endedAt: now, summary });
  }

  async alarm(): Promise<void> {
    await this.ready;
    const botId = this.load()?.botId;
    if (!botId) return;
    // 走っている印が残ったまま予約実行が始まるのは、前の回の途中でここが落ちたとき。結果を受け取ったあとなら、その結果を当て直す。
    const lost = this.running();
    if (lost) {
      const row = await readBot(this.db, STUB_USER_ID, botId);
      if (row) await this.settleAny(row, lost, this.readReport(lost.id) ?? { report: LOST, taken: [] }, Date.now());
    }
    await this.flush();
    const [row, stopped] = await Promise.all([readBot(this.db, STUB_USER_ID, botId), readAllStopped(this.db, STUB_USER_ID)]);
    if (!row) {
      // 消した Bot に、行き違いで言葉が届いたか、設定が読めない。どちらも答えられないと返す。
      this.refuseTalks(Date.now());
      await this.flush();
      // 設定が読めないだけの Bot は、直れば続けられるよう、記録を残す。
      if (!(await botExists(this.db, STUB_USER_ID, botId))) await this.wipe();
      return;
    }

    // ここから回の印を付けるまで、待ちを挟まない。読んでいる間に持ち主が止めたことを見落とさないため。
    const now = Date.now();
    const loaded = this.load();
    if (!loaded || this.running()) return;
    const { request } = loaded;
    const state = dropStaleAsked(loaded.state, now);
    if (state !== loaded.state) this.save(state);
    // 止まっている Bot に、起きる時刻が残っていることがある（止めたのと行き違いで届いた出来事など）。残すと、起き続ける。
    if (row.bot.status !== "active" && state.wakeAt !== null) this.save(stopBot(state));
    const due = row.bot.status === "active" && state.wakeAt !== null && state.wakeAt <= now + 1000;
    if (row.bot.status !== "active" || stopped) this.refuseTalks(now);
    const talk = this.nextTalk(now);
    // 話しかけた相手が待っているので、予定の回より先に答える。
    const trigger: BotTrigger | null = request ?? (talk ? "talk" : due ? state.wakeFor ?? "self" : null);
    if (trigger === null) {
      await this.arm();
      if (lost) await this.publish(now);
      return;
    }
    // 全体を止めている間は動かさない。起きる時刻は残し、再開したときに続ける。
    if (stopped) return this.flush();

    const round = trigger === "talk" ? 0 : Math.max(0, ...state.inbox.map((event) => event.round ?? 0));
    const run: BotRunRecord = {
      id: this.nextId("r"), at: now, endedAt: null, trigger, status: "running", outcome: null, summary: "", yen: 0, steps: [], sources: [],
      ...(trigger === "talk" ? { talk: { ask: talk!.ask, room: talk!.room, from: talk!.from, text: talk!.said ?? talk!.text } } : {}),
      ...(round > 0 ? { round } : {})
    };
    const past = this.past(now);
    this.ctx.storage.sql.exec("UPDATE state SET request = NULL, report = NULL WHERE id = 1");
    // 走っている間に付いた時刻だけを、あとで見分けられるようにする。
    if (trigger !== "talk") this.save({ ...state, wakeAt: null, wakeFor: null });
    this.writeRun(run);
    const job: BotRunJob = {
      botId,
      runId: run.id,
      version: row.bot.version,
      trigger,
      state,
      ...past,
      pages: this.ctx.storage.sql.exec<{ url: string; text: string }>("SELECT url, text FROM page").toArray(),
      ...(trigger === "talk" ? { talk: talk! } : {}),
      canAsk: trigger === "talk" ? talk!.canAsk : round < ROOM_ROUND_MAX && this.asksToday(now) < ASKS_PER_DAY,
      at: now
    };
    await this.publish(now).catch(() => undefined);

    let report: BotRunReport;
    try {
      const runner = this.ctx.exports.BotRunner!({ props: {} });
      const response = await runner.fetch("https://bot-runner/run", { method: "POST", body: JSON.stringify(job) });
      if (!response.ok) throw new Error(`runner_${response.status}`);
      report = (await response.json()) as BotRunReport;
    } catch (error) {
      console.error("[fudo] bot runner failed", run.id, error instanceof Error ? error.message.slice(0, 300) : "unknown");
      report = LOST;
    }
    const taken = state.inbox.map((event) => event.id);
    // 結果を先に手元へ置く。このあと D1 に書けずにやり直しても、もう済んだ回を「落ちた」とみなさない。
    this.ctx.storage.sql.exec("UPDATE state SET report = ? WHERE id = 1", JSON.stringify({ runId: run.id, report, taken } satisfies StoredReport));
    await this.settleAny(row, run, { report, taken }, Date.now());
    await this.flush();
    await this.arm();
    await this.publish(Date.now());
  }

  private readReport(runId: string): { report: BotRunReport; taken: string[] } | null {
    const row = this.ctx.storage.sql.exec<{ report: string | null }>("SELECT report FROM state WHERE id = 1").toArray()[0];
    const stored = row?.report ? (JSON.parse(row.report) as StoredReport) : null;
    return stored?.runId === runId ? stored : null;
  }

  private asksToday(now: number): number {
    return this.runs(RUNS_KEEP, "own").filter((run) => run.asked && jstDate(run.at) === jstDate(now)).length;
  }

  private settleAny(row: BotRow, run: BotRunRecord, result: { report: BotRunReport; taken: readonly string[] }, now: number): Promise<void> {
    return run.talk ? this.settleTalk(row, run, result.report, now) : this.settle(row, run, result, now);
  }

  /** 話しかけられた回を終える。答えるか、ほかの Bot に頼んで待つ。予定と、やりかけの質問には触れない。 */
  private async settleTalk(row: BotRow, run: BotRunRecord, report: BotRunReport, now: number): Promise<void> {
    const botId = row.bot.id;
    await releaseYen(this.db, STUB_USER_ID, botId);
    const stored = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM talk WHERE ask = ?", run.talk!.ask).toArray()[0];
    const talk = stored ? (JSON.parse(stored.payload) as BotTalk) : null;
    const current = this.readRun(run.id);
    if (!current) return;
    if (current.status !== "running" || report.kind === "stopped") {
      this.writeRun({ ...current, status: "stopped", endedAt: current.endedAt ?? now, yen: report.yen });
      const text = "途中で止まったため、答えられませんでした。";
      if (talk) this.answerTalk(talk, { kind: "absent", text }, { yen: report.yen }, now);
      // 取り消された依頼には答えないが、使った額は話に数える。
      else if (report.yen > 0) this.post(run.talk!.room, { op: "answer", ask: run.talk!.ask, answer: { kind: "absent", text, at: now, sources: [], outside: false }, yen: report.yen });
      return;
    }
    const { end, ask, answer, proposal } = report;
    if (end.stopped === "busy") {
      this.ctx.storage.sql.exec("DELETE FROM run WHERE id = ?", run.id);
      if (talk) this.ctx.storage.sql.exec("UPDATE talk SET after = ? WHERE key = ?", now + spread(TALK_BUSY_MS), talk.key);
      return;
    }
    const askFirst = ask !== null && (await readAskFirst(this.db, STUB_USER_ID));
    const via = `${run.talk!.from}からの頼み「${run.talk!.text.slice(0, 100)}」${talk?.outside ? "（外のページを読んだ Bot の言葉を含む）" : ""}`;
    await this.askOwner(botId, run.id, { proposal, question: null, notice: null, via, talk: ask && askFirst ? { ...ask, round: 1, outside: end.outside === true, urls: report.sources } : null, sites: report.sites ?? [] }, now);
    const still = this.readRun(run.id);
    if (!still) return;
    const outside = end.outside === true;
    const waits = ask !== null && !askFirst && talk !== null && answer === null;
    const noBudget = end.stopped === "no_budget_day" || end.stopped === "no_budget_month";
    const said: Pick<RoomAnswer, "kind" | "text"> = answer ?? {
      kind: "absent",
      text: askFirst ? `${ask!.names.join("、")} に頼む許可を、持ち主に求めています。` : noBudget ? "費用の上限に届いているため、答えられませんでした。" : "途中で止まったため、答えられませんでした。"
    };
    if (waits) {
      this.ctx.storage.sql.exec("DELETE FROM talk WHERE key = ?", talk.key);
      this.post(talk.room, { op: "nest", ask: talk.ask, to: ask.to, texts: ask.texts, outside, yen: report.yen });
    } else if (talk) this.answerTalk(talk, said, { yen: report.yen, sources: report.sources, outside }, now);
    this.save(settleBotTalk(this.load()!.state, end));
    const settled: BotRunRecord = {
      ...still,
      status: noBudget ? "no_budget" : end.stopped === undefined ? "finished" : (end.stopped as BotRunStatus),
      endedAt: now,
      summary: waits ? `${ask.names.join("、")} に頼み、返事を待っています。` : said.text,
      yen: report.yen,
      steps: report.steps,
      sources: report.sources,
      ...(ask ? { asked: { names: ask.names, text: ask.text } } : {})
    };
    this.writeRun(settled);
    const sent = await mailOwner(this.env as Env, { name: row.bot.config.name, mail: row.bot.config.mail, summary: settled.summary, proposal, question: null, notice: null, finished: false, permit: ask && askFirst ? ask : null, sites: report.sites ?? [] });
    if (sent) this.writeRun({ ...settled, mail: sent });
  }

  /** 回の結果を記録し、状態に当て、持ち主に確かめることを確認待ちに出す。 */
  private async settle(row: BotRow, run: BotRunRecord, result: { report: BotRunReport; taken: readonly string[] }, now: number): Promise<void> {
    const { report, taken } = result;
    await releaseYen(this.db, STUB_USER_ID, row.bot.id);
    const current = this.readRun(run.id);
    // 消された Bot には、何も書かない。
    if (!current) return;
    if (current.status !== "running" || report.kind === "stopped") {
      // 途中で止めた回は、使った費用だけを数える。
      this.writeRun({ ...current, status: "stopped", endedAt: current.endedAt ?? now, yen: report.yen });
      return;
    }
    const { config } = row.bot;
    const { end, proposal } = report;
    if (end.stopped === "busy") {
      // ほかの Bot の回を待つ。何もしていないので、記録には残さない。
      this.ctx.storage.sql.exec("DELETE FROM run WHERE id = ?", run.id);
      const settled = settleBotRun(this.load()!.state, config, { ...end, taken: [] }, now).state;
      const state = settled.wakeAt === null ? settled : { ...settled, wakeAt: now + spread(settled.wakeAt - now) };
      this.save(row.bot.status === "active" ? state : stopBot(state));
      return;
    }
    const noBudget = end.stopped === "no_budget_day" || end.stopped === "no_budget_month";
    const status: BotRunStatus = noBudget ? "no_budget" : end.stopped === "budget" || end.stopped === "timeout" || end.stopped === "failed" || end.stopped === "lost" ? end.stopped : "finished";
    const settleNow = () => settleBotRun(this.load()!.state, config, { ...end, taken }, now);
    const notice = report.notify ? report.summary : null;
    // 確認待ちを先に書く。ここで落ちても、回は走っている印のまま残り、次に起きたときに当て直す。後に書くと、提案だけが消える。
    const { ask } = report;
    const askFirst = ask !== null && (await readAskFirst(this.db, STUB_USER_ID));
    const round = (run.round ?? 0) + 1;
    const outside = end.outside === true;
    await this.askOwner(row.bot.id, run.id, { proposal, question: settleNow().question, notice, talk: ask && askFirst ? { ...ask, round, outside, urls: report.sources } : null, sites: report.sites ?? [] }, now);
    const still = this.readRun(run.id);
    if (!still) return;
    // 書いている間に持ち主が止めた。
    if (still.status !== "running") return this.writeRun({ ...still, yen: report.yen });

    let outcome = end.outcome;
    // 待っている間に来た出来事を落とさないよう、今の状態に当て直す。
    const settled = settleNow();
    const { question, finished } = settled;
    this.save(row.bot.status === "active" && !finished ? settled.state : stopBot(settled.state));
    if (question && outcome !== "stuck") outcome = "ask";
    if (ask && !askFirst) {
      const key = `${row.bot.id}-${run.id}`;
      const members = [row.bot.id, ...ask.to];
      this.post(roomIdOf(members), { op: "say", members, say: { key, from: { kind: "bot", id: row.bot.id }, to: ask.to, text: ask.text, texts: ask.texts, outside, round: round - 1, urls: report.sources } });
      const latest = this.load()!.state;
      this.save({ ...latest, asked: [...latest.asked, { id: key, at: now, to: ask.to, text: ask.text }] });
    }
    for (const page of report.pages ?? []) this.ctx.storage.sql.exec("INSERT INTO page (url, text) VALUES (?, ?) ON CONFLICT(url) DO UPDATE SET text = excluded.text", page.url, page.text);
    if (report.pages) for (const { url } of this.ctx.storage.sql.exec<{ url: string }>("SELECT url FROM page").toArray()) if (!config.pages.includes(url)) this.ctx.storage.sql.exec("DELETE FROM page WHERE url = ?", url);
    const settledRun: BotRunRecord = {
      ...current,
      status,
      endedAt: now,
      outcome,
      summary: noBudget ? NO_BUDGET_TEXT : [report.summary, ...(askFirst ? [PERMIT_TEXT] : []), ...((report.sites ?? []).length > 0 ? [SITE_TEXT] : [])].join("\n"),
      yen: report.yen,
      steps: report.steps,
      sources: report.sources,
      ...(notice ? { notified: true } : {}),
      ...(ask ? { asked: { names: ask.names, text: ask.text } } : {}),
      ...(question ? { question } : {})
    };
    this.writeRun(settledRun);
    this.ctx.storage.sql.exec("DELETE FROM run WHERE at < ? AND rowid NOT IN (SELECT rowid FROM run ORDER BY at DESC, rowid DESC LIMIT ?)", now - RUNS_KEEP_MS, RUNS_KEEP);
    if (finished) {
      await setBotStatus(this.db, STUB_USER_ID, row.bot.id, "done", now);
      await setBotWatch(this.env as Env, row.bot.id, []);
    }
    const sent = await mailOwner(this.env as Env, { name: config.name, mail: config.mail, summary: settledRun.summary, proposal, question, notice, finished, permit: ask && askFirst ? ask : null, sites: report.sites ?? [] });
    if (sent) this.writeRun({ ...settledRun, mail: sent });
  }

  /** 提案、質問、知らせ、ほかの Bot に頼む許可を、持ち主の確認待ちに出す。 */
  private async askOwner(botId: string, runId: string, ask: { proposal: BotProposal | null; question: string | null; notice: string | null; via?: string; talk: (BotAsk & { round: number; outside: boolean; urls: string[] }) | null; sites: string[] }, now: number): Promise<void> {
    const { proposal, question, notice, via, talk, sites } = ask;
    if (proposal) {
      const { changes } = proposal;
      await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}`, botId, title: changes.map((change) => change.title).join("、"), at: now, payload: { kind: "proposal", changes, ...(via ? { via } : {}) } }, proposal);
    }
    if (question) {
      // 前の質問に答えないまま動かしたときなど、古い質問は残さない。
      await withdrawReviews(this.db, STUB_USER_ID, botId, now, "question");
      await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}-q`, botId, title: question, at: now, payload: { kind: "question", question } });
    }
    if (talk) await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}-t`, botId, title: `${talk.names.join("、")} に頼む: ${talk.text}`, at: now, payload: { kind: "talk", ...talk } });
    if (sites.length > 0) {
      // 前に頼んだ分がまだ開いていれば、1つにまとめる。
      const open = (await readBotOverview(this.db, STUB_USER_ID)).reviews.flatMap((review) => (review.botId === botId && review.payload.kind === "site" ? review.payload.hosts : []));
      const hosts = [...new Set([...open, ...sites])];
      if (hosts.length > open.length) {
        await withdrawReviews(this.db, STUB_USER_ID, botId, now, "site");
        await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}-s`, botId, title: `${hosts.join("、")} を操作する`, at: now, payload: { kind: "site", hosts } });
      }
    }
    if (notice) await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}-n`, botId, title: notice, at: now, payload: { kind: "notice" } });
  }
}
