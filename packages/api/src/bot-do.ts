import { DurableObject } from "cloudflare:workers";
import {
  addBotEvent,
  emptyBotState,
  jstMonthStart,
  readBotState,
  settleBotRun,
  startBot,
  stopBot,
  type BotEventKind,
  type BotOutcome,
  type BotProposal,
  type BotRunEnd,
  type BotState,
  type BotTrigger,
  type DomainChange,
  type PageMark
} from "agent";
import type { BotRunStep } from "session";
import {
  insertReview,
  readAllStopped,
  readBot,
  releaseYen,
  setBotStatus,
  setBotSummary,
  withdrawReviews,
  type BotRow
} from "./bot-store";
import { mailOwner } from "./bot-mail";
import { STUB_USER_ID } from "./constants";
import { setBotWatch } from "./store";

/** running のほかは終わった回。lost は走らせ先が落ちた。 */
export type BotRunStatus = "running" | "finished" | "budget" | "timeout" | "failed" | "lost" | "stopped" | "no_budget";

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
  /** 試運転で、行うはずだった書き込み。 */
  preview?: DomainChange[];
  /** 試運転で考えた、やること。試運転の一覧と作業メモは残さないので、ここで見せる。 */
  plan?: string[];
  question?: string;
  /** 「知らせる条件」に当てはまった回。 */
  notified?: true;
  /** 持ち主へのメール。送る設定がない配備と、知らせることがない回には無い。 */
  mail?: "sent" | "failed";
}

/** 走らせ先（BotRunner）へ渡す、この回の頼み。 */
export interface BotRunJob {
  botId: string;
  runId: string;
  /** 走り始めたときの設定の版。 */
  version: number;
  trigger: BotTrigger;
  state: BotState;
  recent: { at: number; outcome: BotOutcome | null; summary: string }[];
  monthYen: number;
  /** これまでの回で開いたページ。 */
  knownUrls: string[];
  /** 見張っているページの、前の回の中身。 */
  pages: PageMark[];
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
/** 予約実行の1回は長くても15分。これを過ぎても走っている印があれば、走らせ先が落ちている。 */
export const BOT_RUN_STUCK_MS = 20 * 60 * 1000;
const LOST: BotRunReport = { kind: "ran", end: { outcome: null, stopped: "lost" }, summary: "途中で止まりました。", yen: 0, steps: [], sources: [], notify: false, proposal: null };
const BUSY_TEXT = "今日の費用の残りを、ほかの Bot が使っています。少し待ってから試してください。";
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
      `);
    });
  }

  private get db(): D1Database {
    return (this.env as Env).DB;
  }

  private load(): { botId: string; state: BotState; request: "trial" | "manual" | null } | null {
    const row = this.ctx.storage.sql.exec<{ bot_id: string; payload: string; request: string | null }>("SELECT bot_id, payload, request FROM state WHERE id = 1").toArray()[0];
    return row ? { botId: row.bot_id, state: readBotState(JSON.parse(row.payload)), request: row.request === "trial" || row.request === "manual" ? row.request : null } : null;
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

  private runs(limit: number): BotRunRecord[] {
    return this.ctx.storage.sql
      .exec<{ payload: string }>("SELECT payload FROM run ORDER BY at DESC, rowid DESC LIMIT ?", limit)
      .toArray()
      .map((row) => JSON.parse(row.payload) as BotRunRecord);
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

  /** 次に起きる時刻に予約する。頼まれた回があれば、すぐ起きる。走っている間は、終わったときに予約し直す。 */
  private async arm(): Promise<void> {
    const loaded = this.load();
    if (!loaded || this.running()) return;
    if (loaded.request) return this.ctx.storage.setAlarm(Date.now());
    if (loaded.state.wakeAt === null) return this.ctx.storage.deleteAlarm();
    return this.ctx.storage.setAlarm(Math.max(Date.now(), loaded.state.wakeAt));
  }

  /** 一覧に出す要約を D1 に写す。 */
  private async publish(now: number): Promise<void> {
    const loaded = this.load();
    if (!loaded) return;
    const running = this.running();
    const last = this.runs(RECENT_RUNS).find((run) => run.status !== "running" && run.trigger !== "trial") ?? null;
    await setBotSummary(this.db, STUB_USER_ID, loaded.botId, {
      wakeAt: loaded.state.wakeAt,
      runningSince: running?.at ?? null,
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
    if (request.method === "GET" && url.pathname === "/wanted") {
      return Response.json({ wanted: this.readRun(url.searchParams.get("run") ?? "")?.status === "running" });
    }
    if (request.method !== "POST") return new Response("not found", { status: 404 });
    const body = (await request.json().catch(() => ({}))) as { botId?: string; kind?: BotEventKind; text?: string; about?: string; awake?: boolean };
    if (!body.botId) return new Response("bot_required", { status: 400 });
    const state = this.ensure(body.botId);

    if (url.pathname === "/start") {
      // もう予約があるか走っている Bot は、始め直さない。
      if (state.wakeAt === null && !this.running()) this.save(startBot(state, now));
    }
    else if (url.pathname === "/stop") {
      this.save(stopBot(state));
      this.stopRunning(now);
    } else if (url.pathname === "/hold") this.stopRunning(now);
    else if (url.pathname === "/restart") {
      // 設定が変わった。走っている回は前の設定のままなので止め、新しい設定で動き直す。
      this.stopRunning(now, "設定が変わったので、新しい設定で動き直します。");
      this.save({ ...state, wakeAt: now, wakeFor: "manual" });
    }
    else if (url.pathname === "/trial" || url.pathname === "/run") {
      if (this.running()) return Response.json({ ok: false, reason: "running" });
      // 手で動かすのは、質問への返事を待たずに進めてよい、ということ。
      if (url.pathname === "/run") this.save({ ...state, question: null, idle: 0, failures: 0 });
      this.ctx.storage.sql.exec("UPDATE state SET request = ? WHERE id = 1", url.pathname === "/run" ? "manual" : "trial");
    } else if (url.pathname === "/event") {
      const event = { id: this.nextId("e"), at: now, kind: body.kind ?? ("relay" as const), text: body.text ?? "", ...(body.about ? { about: body.about } : {}) };
      this.save(addBotEvent(state, event, now, body.awake === true));
    } else if (url.pathname === "/reset") {
      // 目的が変わった。前の目的で作った一覧とメモは使わない。回の記録は残す。
      this.stopRunning(now);
      this.ctx.storage.sql.exec("DELETE FROM page");
      this.save({ ...emptyBotState(), wakeAt: state.wakeAt, wakeFor: state.wakeFor });
    } else if (url.pathname === "/destroy") {
      this.stopRunning(now);
      this.ctx.storage.sql.exec("DELETE FROM page");
      this.ctx.storage.sql.exec("DELETE FROM run");
      this.ctx.storage.sql.exec("DELETE FROM state");
      await this.ctx.storage.deleteAlarm();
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
      if (row) await this.settle(row, lost, this.readReport(lost.id) ?? { report: LOST, taken: [] }, Date.now());
    }
    const [row, stopped] = await Promise.all([readBot(this.db, STUB_USER_ID, botId), readAllStopped(this.db, STUB_USER_ID)]);
    if (!row) return;

    // ここから回の印を付けるまで、待ちを挟まない。読んでいる間に持ち主が止めたことを見落とさないため。
    const now = Date.now();
    const loaded = this.load();
    if (!loaded || this.running()) return;
    const { state, request } = loaded;
    // 止まっている Bot に、起きる時刻が残っていることがある（止めたのと行き違いで届いた出来事など）。残すと、起き続ける。
    if (row.bot.status !== "active" && state.wakeAt !== null) this.save(stopBot(state));
    const due = row.bot.status === "active" && state.wakeAt !== null && state.wakeAt <= now + 1000;
    const trigger: BotTrigger | null = request ?? (due ? state.wakeFor ?? "self" : null);
    if (trigger === null) {
      await this.arm();
      if (lost) await this.publish(now);
      return;
    }
    // 全体を止めている間は動かさない。起きる時刻は残し、再開したときに続ける。
    if (stopped) return;

    const run: BotRunRecord = { id: this.nextId("r"), at: now, endedAt: null, trigger, status: "running", outcome: null, summary: "", yen: 0, steps: [], sources: [] };
    const recent = this.runs(RECENT_RUNS).filter((item) => item.trigger !== "trial" && item.status !== "no_budget");
    this.ctx.storage.sql.exec("UPDATE state SET request = NULL, report = NULL WHERE id = 1");
    // 走っている間に付いた時刻だけを、あとで見分けられるようにする。
    if (trigger !== "trial") this.save({ ...state, wakeAt: null, wakeFor: null });
    this.writeRun(run);
    const job: BotRunJob = {
      botId,
      runId: run.id,
      version: row.bot.version,
      trigger,
      state,
      recent: recent.map((item) => ({ at: item.at, outcome: item.outcome, summary: item.summary })),
      monthYen: this.monthYen(now),
      knownUrls: [...new Set(this.runs(RUNS_SHOWN).flatMap((item) => item.sources))],
      pages: this.ctx.storage.sql.exec<{ url: string; text: string }>("SELECT url, text FROM page").toArray(),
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
    await this.settle(row, run, { report, taken }, Date.now());
    await this.arm();
    await this.publish(Date.now());
  }

  private readReport(runId: string): { report: BotRunReport; taken: string[] } | null {
    const row = this.ctx.storage.sql.exec<{ report: string | null }>("SELECT report FROM state WHERE id = 1").toArray()[0];
    const stored = row?.report ? (JSON.parse(row.report) as StoredReport) : null;
    return stored?.runId === runId ? stored : null;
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
    const trial = run.trigger === "trial";
    const { end, proposal } = report;
    if (end.stopped === "busy" && trial) {
      this.writeRun({ ...current, status: "no_budget", endedAt: now, summary: BUSY_TEXT });
      return;
    }
    if (end.stopped === "busy") {
      // ほかの Bot の回を待つ。何もしていないので、記録には残さない。
      this.ctx.storage.sql.exec("DELETE FROM run WHERE id = ?", run.id);
      const { state } = settleBotRun(this.load()!.state, config, { ...end, taken: [] }, now);
      this.save(row.bot.status === "active" ? state : stopBot(state));
      return;
    }
    const noBudget = end.stopped === "no_budget_day" || end.stopped === "no_budget_month";
    const status: BotRunStatus = noBudget ? "no_budget" : end.stopped === "budget" || end.stopped === "timeout" || end.stopped === "failed" || end.stopped === "lost" ? end.stopped : "finished";
    const settleNow = () => settleBotRun(this.load()!.state, config, { ...end, taken }, now);
    const notice = !trial && report.notify ? report.summary : null;
    // 確認待ちを先に書く。ここで落ちても、回は走っている印のまま残り、次に起きたときに当て直す。後に書くと、提案だけが消える。
    if (!trial) await this.askOwner(row.bot.id, run.id, { proposal, question: settleNow().question, notice }, now);
    const still = this.readRun(run.id);
    if (!still) return;
    // 書いている間に持ち主が止めた。
    if (still.status !== "running") return this.writeRun({ ...still, yen: report.yen });

    let question: string | null = null;
    let outcome = end.outcome;
    let finished = false;
    // 試運転の書き込みは反映されていない。一覧とメモに残すと、有効にしたあとの回が「もう済んだ」と思い込む。
    if (!trial) {
      // 待っている間に来た出来事を落とさないよう、今の状態に当て直す。
      const settled = settleNow();
      ({ question, finished } = settled);
      this.save(row.bot.status === "active" && !finished ? settled.state : stopBot(settled.state));
      if (question && outcome !== "stuck") outcome = "ask";
      for (const page of report.pages ?? []) this.ctx.storage.sql.exec("INSERT INTO page (url, text) VALUES (?, ?) ON CONFLICT(url) DO UPDATE SET text = excluded.text", page.url, page.text);
      if (report.pages) for (const { url } of this.ctx.storage.sql.exec<{ url: string }>("SELECT url FROM page").toArray()) if (!config.pages.includes(url)) this.ctx.storage.sql.exec("DELETE FROM page WHERE url = ?", url);
    }
    const settledRun: BotRunRecord = {
      ...current,
      status,
      endedAt: now,
      outcome,
      summary: noBudget ? NO_BUDGET_TEXT : report.summary,
      yen: report.yen,
      steps: report.steps,
      sources: report.sources,
      ...(notice ? { notified: true } : {}),
      ...(trial && proposal ? { preview: proposal.changes } : {}),
      ...(trial && end.tasks && end.tasks.tasks.length > 0 ? { plan: end.tasks.tasks.map((task) => task.title) } : {}),
      ...(question ?? (trial ? end.question : undefined) ? { question: question ?? end.question } : {})
    };
    this.writeRun(settledRun);
    this.ctx.storage.sql.exec("DELETE FROM run WHERE at < ? AND rowid NOT IN (SELECT rowid FROM run ORDER BY at DESC, rowid DESC LIMIT ?)", now - RUNS_KEEP_MS, RUNS_KEEP);
    if (finished) {
      await setBotStatus(this.db, STUB_USER_ID, row.bot.id, "done", now);
      await setBotWatch(this.env as Env, row.bot.id, []);
    }
    if (!trial) {
      const sent = await mailOwner(this.env as Env, { name: config.name, mail: config.mail, summary: settledRun.summary, proposal, question, notice, finished });
      if (sent) this.writeRun({ ...settledRun, mail: sent });
    }
  }

  /** 提案、質問、知らせを、持ち主の確認待ちに出す。 */
  private async askOwner(botId: string, runId: string, ask: { proposal: BotProposal | null; question: string | null; notice: string | null }, now: number): Promise<void> {
    const { proposal, question, notice } = ask;
    if (proposal) {
      const { changes } = proposal;
      await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}`, botId, title: changes.map((change) => change.title).join("、"), at: now, payload: { kind: "proposal", changes } }, proposal);
    }
    if (question) {
      // 前の質問に答えないまま動かしたときなど、古い質問は残さない。
      await withdrawReviews(this.db, STUB_USER_ID, botId, now, "question");
      await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}-q`, botId, title: question, at: now, payload: { kind: "question", question } });
    }
    if (notice) await insertReview(this.db, STUB_USER_ID, { id: `${botId}-${runId}-n`, botId, title: notice, at: now, payload: { kind: "notice" } });
  }
}
