import { DurableObject } from "cloudflare:workers";
import { BOT_WATCH_HEADER, IF_REVISION_HEADER, REVISION_HEADER, SPEAK_REQUEST_CHUNK, SPEAK_RUN_STALE_MS, STUB_USER_ID } from "./constants";
import { loadLedger, writeLedgerSlice, type LedgerSlice } from "./d1";
import {
  createSession,
  dialogueFromSession,
  loadSession,
  SPEAK_WAITING_STATUS,
  type SessionBlob,
  type SpeakRunStatus,
  type SpeakStreamEvent
} from "session";
import { CANVAS_TABLES, handleCanvas, type CanvasRequest } from "./canvas-store";
import { cleanSeen, mergeSeen, type SeenState } from "./seen";

type DialogueBlob = ReturnType<typeof dialogueFromSession>;

/**
 * ユーザーあたり 1 基。対話・計画・メモ・undo・speak delivery log を SQLite に保持。
 * LLM 呼び出しは Worker 側。ここは begin/commit・log 保管のみ。
 */
export class SessionDO extends DurableObject {
  private ready: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS dialogue (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS turn (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          generation INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS speak_run (
          run_id TEXT PRIMARY KEY,
          thread_id TEXT,
          generation INTEGER NOT NULL,
          status TEXT NOT NULL,
          events TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS speak_active (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          run_id TEXT
        );
        CREATE TABLE IF NOT EXISTS revision (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          value INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS speak_queue (
          run_id TEXT PRIMARY KEY,
          at INTEGER NOT NULL,
          started INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS speak_request (
          run_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          chunk TEXT NOT NULL,
          PRIMARY KEY (run_id, seq)
        );
        CREATE TABLE IF NOT EXISTS ui_seen (
          store TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS bot_watch (
          bot_id TEXT PRIMARY KEY,
          kinds TEXT NOT NULL
        );
        INSERT OR IGNORE INTO turn (id, generation) VALUES (1, 0);
        INSERT OR IGNORE INTO revision (id, value) VALUES (1, 0);
      `);
      this.ctx.storage.sql.exec(CANVAS_TABLES);
      // 並んで走る返答の見出しと、利用者が止めた印（あとから足した列）。
      const columns = new Set(this.ctx.storage.sql.exec<{ name: string }>("PRAGMA table_info(speak_run)").toArray().map((row) => row.name));
      if (!columns.has("label")) this.ctx.storage.sql.exec("ALTER TABLE speak_run ADD COLUMN label TEXT");
      if (!columns.has("cancelled")) this.ctx.storage.sql.exec("ALTER TABLE speak_run ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0");
    });
  }

  /**
   * 最後に D1 から読んだか D1 へ書いた記録。記録を書くのはこの DO だけ（PUT /state）なので、覚えておけば読み直さずに済む。
   * D1 との往復は本番で1回 0.15 秒ほどかかり、画面を読み込むたびに待っていた。DO が眠ると消え、次に読むときに D1 から読み直す。
   */
  private ledgerCache: LedgerSlice | null = null;

  /** 読み書きを1つずつ通す。D1 を待つ間に別の要求が割り込み、会話と D1 の版がずれないようにする。 */
  private queue: Promise<unknown> = Promise.resolve();

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * 走っているはずの返答が、長く何も書かなくなったら止まったとみなす。
   * Worker が途中で落ちると（CPU の上限、接続が切れたあとの待ち時間の上限など）、終わりの印が書かれず、
   * 画面は「考えています…」のまま、定期実行も「返答の途中」として回らなくなるため。
   * 走っている間は、返答の側が少なくとも1分おきに状態を書く（SPEAK_HEARTBEAT_MS）。
   */
  private expireStaleRun(runId: string): void {
    const row = this.ctx.storage.sql
      .exec<{ status: string; updated_at: number }>("SELECT status, updated_at FROM speak_run WHERE run_id = ?", runId)
      .toArray()[0];
    if (!row || row.status !== "running" || Date.now() - row.updated_at < SPEAK_RUN_STALE_MS) return;
    // 同じ会話の前の返答を待っている返答は、まだ止まっていない（前の返答が止まれば、こちらが始まる）。
    const queued = this.ctx.storage.sql.exec<{ started: number }>("SELECT started FROM speak_queue WHERE run_id = ?", runId).toArray()[0];
    if (queued && queued.started === 0) return;
    console.error("[fudo] speak run lost", runId, Math.round((Date.now() - row.updated_at) / 1000));
    this.finishLost(runId);
  }

  /** 走っているはずの返答を、止まったものとして終わらせる。画面に伝え、定期実行を止めないよう active を空にする。 */
  private finishLost(runId: string): void {
    const row = this.ctx.storage.sql
      .exec<{ status: string; events: string }>("SELECT status, events FROM speak_run WHERE run_id = ?", runId)
      .toArray()[0];
    if (!row || row.status !== "running") return;
    const events = JSON.parse(row.events) as SpeakStreamEvent[];
    events.push({ name: "status", data: { text: "返答が途中で止まりました。もう一度送ってください" } });
    events.push({ name: "done", data: { interrupted: true, view: null, reason: "lost" } });
    this.ctx.storage.sql.exec("UPDATE speak_run SET status = 'failed', events = ?, updated_at = ? WHERE run_id = ?", JSON.stringify(events), Date.now(), runId);
    this.ctx.storage.sql.exec("DELETE FROM speak_queue WHERE run_id = ?", runId);
  }

  /** 返答の記録にイベントを1つ足す。 */
  private appendEvent(runId: string, event: SpeakStreamEvent): void {
    const row = this.ctx.storage.sql
      .exec<{ status: string; events: string }>("SELECT status, events FROM speak_run WHERE run_id = ?", runId)
      .toArray()[0];
    if (!row || row.status !== "running") return;
    const events = JSON.parse(row.events) as SpeakStreamEvent[];
    events.push(event);
    this.ctx.storage.sql.exec("UPDATE speak_run SET events = ?, updated_at = ? WHERE run_id = ?", JSON.stringify(events), Date.now(), runId);
  }

  /** 始まる前に止めた返答を終える。 */
  private finishQueued(runId: string): void {
    this.appendEvent(runId, { name: "done", data: { interrupted: true, view: null, reason: "cancelled" } });
    this.ctx.storage.sql.exec("UPDATE speak_run SET status = 'interrupted', updated_at = ? WHERE run_id = ?", Date.now(), runId);
    this.ctx.storage.sql.exec("DELETE FROM speak_queue WHERE run_id = ?", runId);
    this.ctx.storage.sql.exec("DELETE FROM speak_request WHERE run_id = ?", runId);
  }

  /**
   * 順番待ちの返答を始める。同じ会話の返答は1つずつ（後の指示が前の指示の結果を見てから動くように）、
   * 別の会話の返答は並べて走らせる。返答ごとに SpeakRunDO の予約実行で SpeakRunner を呼ぶ。
   */
  private async pump(): Promise<void> {
    const waiting = this.ctx.storage.sql
      .exec<{ run_id: string; thread: string }>(
        `SELECT q.run_id AS run_id, COALESCE(r.thread_id, '') AS thread FROM speak_queue q
         LEFT JOIN speak_run r ON r.run_id = q.run_id
         WHERE q.started = 0 ORDER BY q.at`
      )
      .toArray();
    const busy = new Set(
      this.ctx.storage.sql
        .exec<{ thread: string }>(
          `SELECT COALESCE(r.thread_id, '') AS thread FROM speak_queue q
           LEFT JOIN speak_run r ON r.run_id = q.run_id WHERE q.started = 1`
        )
        .toArray()
        .map((row) => row.thread)
    );
    const owners = (this.env as Env).SPEAK_RUN;
    for (const row of waiting) {
      if (busy.has(row.thread)) continue;
      busy.add(row.thread);
      // 読んでから印を付けるまでの間に await を挟まない（同じ返答を二度始めない）。
      this.ctx.storage.sql.exec("UPDATE speak_queue SET started = 1 WHERE run_id = ?", row.run_id);
      try {
        if (!owners) throw new Error("speak_run_binding_missing");
        await owners.get(owners.idFromName(row.run_id)).fetch("https://speak-run/start", { method: "POST", body: row.run_id });
      } catch (error) {
        console.error("[fudo] speak run start failed", row.run_id, error instanceof Error ? error.message.slice(0, 300) : "unknown");
        this.finishLost(row.run_id);
      }
    }
  }

  /** 走っている返答のすべて（止まったものは終わらせてから）。始めた順。 */
  private runningRuns(): { runId: string; threadId: string | null; label?: unknown }[] {
    const rows = this.ctx.storage.sql
      .exec<{ run_id: string }>("SELECT run_id FROM speak_run WHERE status = 'running' ORDER BY rowid")
      .toArray();
    for (const row of rows) this.expireStaleRun(row.run_id);
    return this.ctx.storage.sql
      .exec<{ run_id: string; thread_id: string | null; label: string | null }>(
        "SELECT run_id, thread_id, label FROM speak_run WHERE status = 'running' ORDER BY rowid"
      )
      .toArray()
      .map((row) => ({ runId: row.run_id, threadId: row.thread_id, ...(row.label ? { label: JSON.parse(row.label) as unknown } : {}) }));
  }

  /** 以前の版が予約した実行が残っていたら、順番待ちを進める。 */
  async alarm(): Promise<void> {
    await this.ready;
    await this.pump();
  }

  /** 会話の保存の版。保存するたびに1つ進む。 */
  private revision(): number {
    return this.ctx.storage.sql.exec<{ value: number }>("SELECT value FROM revision WHERE id = 1").one()?.value ?? 0;
  }

  private botWatches(): { id: string; kinds: string[] }[] {
    return this.ctx.storage.sql
      .exec<{ bot_id: string; kinds: string }>("SELECT bot_id, kinds FROM bot_watch")
      .toArray()
      .map((row) => ({ id: row.bot_id, kinds: JSON.parse(row.kinds) as string[] }));
  }

  private readSeen(): SeenState {
    const state: SeenState = {};
    for (const row of this.ctx.storage.sql.exec<{ store: string; data: string }>("SELECT store, data FROM ui_seen").toArray()) {
      try {
        state[row.store] = JSON.parse(row.data) as SeenState[string];
      } catch {
        // 壊れた行は読み飛ばす。次に見たときに書き直される。
      }
    }
    return state;
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/begin") {
      const row = this.ctx.storage.sql.exec<{ generation: number }>("SELECT generation FROM turn WHERE id = 1").one();
      const generation = (row?.generation ?? 0) + 1;
      this.ctx.storage.sql.exec("UPDATE turn SET generation = ? WHERE id = 1", generation);
      return Response.json({ generation });
    }
    if (request.method === "GET" && url.pathname === "/generation") {
      const row = this.ctx.storage.sql.exec<{ generation: number }>("SELECT generation FROM turn WHERE id = 1").one();
      return Response.json({ generation: row?.generation ?? 0 });
    }
    if (request.method === "GET" && url.pathname === "/state") {
      // 会話（ここ）と D1 の記録を、同じ版で読む。
      return this.serial(async () => {
        const ledger = this.ledgerCache ?? await loadLedger((this.env as Env).DB, STUB_USER_ID);
        this.ledgerCache = ledger;
        // 頼まれたときだけ、画面の「前に見た状態」も同じ呼び出しで返す（呼び出しを増やさない）。
        const seen = url.searchParams.get("seen") === "1" ? this.readSeen() : undefined;
        return Response.json({ dialogue: this.readDialogue(), ledger, revision: this.revision(), ...(seen ? { seen } : {}) });
      });
    }
    if (request.method === "POST" && url.pathname === "/canvas") {
      // 途中で待たないので、ほかの要求は割り込まない。
      const body = (await request.json()) as CanvasRequest;
      return Response.json(handleCanvas(this.ctx.storage.sql, body, Date.now()));
    }
    if (request.method === "POST" && url.pathname === "/seen") {
      // 見た時刻が後のものだけ採り、変わった置き場の行だけ書く。
      const incoming = cleanSeen(await request.json().catch(() => null));
      if (!incoming) return Response.json({ ok: true, written: 0 });
      // 試していたときの置き場（殻とパックで分けていた）は消す。1度消せば、以後は行が無い。
      this.ctx.storage.sql.exec("DELETE FROM ui_seen WHERE store IN ('fudo-ai-seen:shell', 'fudo-ai-seen:pack')");
      const { state, changed } = mergeSeen(this.readSeen(), incoming);
      for (const store of changed) {
        this.ctx.storage.sql.exec("INSERT INTO ui_seen (store, data) VALUES (?, ?) ON CONFLICT(store) DO UPDATE SET data = excluded.data", store, JSON.stringify(state[store]));
      }
      return Response.json({ ok: true, written: changed.length });
    }
    if (request.method === "PUT" && url.pathname === "/state") {
      // 読んだときの版（if-revision）が今の版と違えば書かない。呼び手は読み直して併合し、やり直す。
      return this.serial(async () => {
        const expected = request.headers.get(IF_REVISION_HEADER);
        const current = this.revision();
        if (expected !== null && Number(expected) !== current) {
          return Response.json({ ok: false, revision: current }, { status: 409 });
        }
        const body = (await request.json()) as { dialogue: DialogueBlob; ledger: LedgerSlice };
        // D1 を先に書く。失敗したら会話も版も進めない。
        this.ledgerCache = null;
        await writeLedgerSlice((this.env as Env).DB, STUB_USER_ID, body.ledger);
        this.ledgerCache = body.ledger;
        this.ctx.storage.sql.exec(
          "INSERT INTO dialogue (id, payload) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
          JSON.stringify(body.dialogue)
        );
        this.ctx.storage.sql.exec("UPDATE revision SET value = ? WHERE id = 1", current + 1);
        const watch = this.botWatches();
        return Response.json({ ok: true, revision: current + 1 }, { headers: { [REVISION_HEADER]: String(current + 1), ...(watch.length > 0 ? { [BOT_WATCH_HEADER]: JSON.stringify(watch) } : {}) } });
      });
    }
    if (request.method === "POST" && url.pathname === "/bot-watch") {
      // 記録の変化で起きる Bot。保存の返事で呼び手に渡し、変化があれば呼び手が Bot に伝える（保存のたびに D1 を引かない）。
      const body = (await request.json()) as { botId: string; kinds: string[] };
      if (body.kinds.length === 0) this.ctx.storage.sql.exec("DELETE FROM bot_watch WHERE bot_id = ?", body.botId);
      else this.ctx.storage.sql.exec("INSERT INTO bot_watch (bot_id, kinds) VALUES (?, ?) ON CONFLICT(bot_id) DO UPDATE SET kinds = excluded.kinds", body.botId, JSON.stringify(body.kinds));
      return Response.json({ ok: true });
    }
    if (request.method === "POST" && url.pathname === "/ledger/forget") {
      // この DO を通さずに D1 の記録を書いたとき（古い保存の移行）。次に読むときに D1 から読み直す。
      return this.serial(async () => {
        this.ledgerCache = null;
        return Response.json({ ok: true });
      });
    }
    if (request.method === "POST" && url.pathname === "/import") {
      const blob = (await request.json()) as SessionBlob;
      const existing = this.readDialogue();
      if (existing.threads.length > 0) return Response.json({ imported: false });
      const session = loadSession(blob);
      const dialogue = dialogueFromSession(session);
      this.ctx.storage.sql.exec(
        "INSERT INTO dialogue (id, payload) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
        JSON.stringify(dialogue)
      );
      this.ctx.storage.sql.exec("UPDATE revision SET value = ? WHERE id = 1", this.revision() + 1);
      return Response.json({ imported: true });
    }
    if (request.method === "POST" && url.pathname === "/speak-run/start") {
      const body = (await request.json()) as {
        runId: string;
        threadId: string | null;
        generation: number;
        label?: unknown;
      };
      const now = Date.now();
      this.ctx.storage.sql.exec(
        `INSERT INTO speak_run (run_id, thread_id, generation, status, events, updated_at, label, cancelled)
         VALUES (?, ?, ?, 'running', '[]', ?, ?, 0)
         ON CONFLICT(run_id) DO UPDATE SET
           thread_id = excluded.thread_id,
           generation = excluded.generation,
           status = 'running',
           events = '[]',
           updated_at = excluded.updated_at,
           label = excluded.label,
           cancelled = 0`,
        body.runId,
        body.threadId,
        body.generation,
        now,
        body.label === undefined ? null : JSON.stringify(body.label)
      );
      return Response.json({ ok: true });
    }
    if (request.method === "POST" && url.pathname === "/speak-run/cancel") {
      // 利用者が止めた返答に印を付ける。返答は次の区切り（stillWanted）で止まる。
      const body = (await request.json()) as { runIds?: unknown };
      const ids = Array.isArray(body.runIds) ? body.runIds.filter((id): id is string => typeof id === "string") : [];
      for (const id of ids) {
        this.ctx.storage.sql.exec("UPDATE speak_run SET cancelled = 1 WHERE run_id = ? AND status = 'running'", id);
        // まだ始まっていない（同じ会話の前の返答を待っている）返答は、その場で終える。
        const queued = this.ctx.storage.sql.exec<{ started: number }>("SELECT started FROM speak_queue WHERE run_id = ?", id).toArray()[0];
        if (queued && queued.started === 0) this.finishQueued(id);
      }
      await this.pump();
      return Response.json({ ok: true });
    }
    if (request.method === "GET" && url.pathname === "/speak-run/wanted") {
      // 返答を続けてよいか。止める操作（全部を止める・この返答を止める）がなければ続ける。
      const runId = url.searchParams.get("runId") ?? "";
      const generation = Number(url.searchParams.get("generation"));
      const row = this.ctx.storage.sql.exec<{ cancelled: number }>("SELECT cancelled FROM speak_run WHERE run_id = ?", runId).toArray()[0];
      const current = this.ctx.storage.sql.exec<{ generation: number }>("SELECT generation FROM turn WHERE id = 1").one()?.generation ?? 0;
      return Response.json({ wanted: Boolean(row) && row!.cancelled === 0 && current === generation });
    }
    if (request.method === "POST" && url.pathname === "/speak-run/lost") {
      // 走らせ先が落ちた返答を、止まったものとして終わらせる（SpeakRunDO から）。
      this.finishLost(url.searchParams.get("runId") ?? "");
      await this.pump();
      return Response.json({ ok: true });
    }
    if (request.method === "DELETE" && url.pathname === "/speak-run/request") {
      this.ctx.storage.sql.exec("DELETE FROM speak_request WHERE run_id = ?", url.searchParams.get("runId") ?? "");
      return Response.json({ ok: true });
    }
    if (request.method === "POST" && url.pathname === "/speak-run/enqueue") {
      // 走らせ先の入口がない環境では受けない。呼び手がその場で走らせる。
      if (!this.ctx.exports?.SpeakRunner || !(this.env as Env).SPEAK_RUN) return Response.json({ ok: false });
      const runId = url.searchParams.get("runId") ?? "";
      const text = await request.text();
      if (!runId || !text) return Response.json({ ok: false }, { status: 400 });
      // SQLite の1行は 2MB まで。添付を含む依頼は 1M 文字ずつに分けて置く。
      for (let seq = 0, at = 0; at < text.length; seq += 1, at += SPEAK_REQUEST_CHUNK) {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO speak_request (run_id, seq, chunk) VALUES (?, ?, ?)",
          runId,
          seq,
          text.slice(at, at + SPEAK_REQUEST_CHUNK)
        );
      }
      this.ctx.storage.sql.exec("INSERT OR REPLACE INTO speak_queue (run_id, at, started) VALUES (?, ?, 0)", runId, Date.now());
      await this.pump();
      // 同じ会話の前の返答がまだ走っていれば、終わるまで待つ。画面には待っていることを出す。
      const queued = this.ctx.storage.sql.exec<{ started: number }>("SELECT started FROM speak_queue WHERE run_id = ?", runId).toArray()[0];
      if (queued && queued.started === 0) this.appendEvent(runId, { name: "status", data: { text: SPEAK_WAITING_STATUS } });
      return Response.json({ ok: true });
    }
    if (request.method === "GET" && url.pathname === "/speak-run/request") {
      const runId = url.searchParams.get("runId") ?? "";
      const rows = this.ctx.storage.sql
        .exec<{ chunk: string }>("SELECT chunk FROM speak_request WHERE run_id = ? ORDER BY seq", runId)
        .toArray();
      if (rows.length === 0) return new Response("not found", { status: 404 });
      return new Response(rows.map((row) => row.chunk).join(""), { headers: { "content-type": "application/json" } });
    }
    if (request.method === "POST" && url.pathname === "/speak-run/append") {
      const body = (await request.json()) as { runId: string; event: SpeakStreamEvent };
      const row = this.ctx.storage.sql
        .exec<{ status: string; events: string }>(
          "SELECT status, events FROM speak_run WHERE run_id = ?",
          body.runId
        )
        .toArray()[0];
      if (!row || row.status !== "running") return Response.json({ ok: false });
      this.appendEvent(body.runId, body.event);
      return Response.json({ ok: true });
    }
    if (request.method === "POST" && url.pathname === "/speak-run/finish") {
      const body = (await request.json()) as {
        runId: string;
        status: Exclude<SpeakRunStatus, "running">;
      };
      this.ctx.storage.sql.exec(
        "UPDATE speak_run SET status = ?, updated_at = ? WHERE run_id = ?",
        body.status,
        Date.now(),
        body.runId
      );
      // 同じ会話で次に待っている返答を始める。
      this.ctx.storage.sql.exec("DELETE FROM speak_queue WHERE run_id = ?", body.runId);
      await this.pump();
      return Response.json({ ok: true });
    }
    if (request.method === "GET" && url.pathname === "/speak-run/read") {
      const runId = url.searchParams.get("runId") ?? "";
      this.expireStaleRun(runId);
      // 止まったとみなした返答のあとに、同じ会話で待っている返答があれば始める。
      await this.pump();
      const after = Number(url.searchParams.get("after") ?? "0");
      const row = this.ctx.storage.sql
        .exec<{ status: string; events: string }>(
          "SELECT status, events FROM speak_run WHERE run_id = ?",
          runId
        )
        .toArray()[0];
      if (!row) return Response.json({ ok: false });
      const events = JSON.parse(row.events) as SpeakStreamEvent[];
      return Response.json({
        ok: true,
        status: row.status,
        events: events.slice(Number.isFinite(after) ? Math.max(0, after) : 0)
      });
    }
    if (request.method === "GET" && url.pathname === "/speak-run/active") {
      const running = this.runningRuns();
      await this.pump();
      return Response.json({ active: running.at(-1) ?? null, running });
    }
    return new Response("not found", { status: 404 });
  }

  private readDialogue(): DialogueBlob {
    const rows = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM dialogue WHERE id = 1").toArray();
    if (rows.length === 0) return dialogueFromSession(createSession());
    return JSON.parse(rows[0]!.payload) as DialogueBlob;
  }
}
