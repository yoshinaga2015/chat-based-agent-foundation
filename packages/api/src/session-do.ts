import { DurableObject } from "cloudflare:workers";
import { IF_REVISION_HEADER, REVISION_HEADER, SPEAK_RUN_STALE_MS, STUB_USER_ID } from "./constants";
import { loadLedger, writeLedgerSlice, type LedgerSlice } from "./d1";
import {
  createSession,
  dialogueFromSession,
  loadSession,
  type SessionBlob,
  type SpeakRunStatus,
  type SpeakStreamEvent
} from "session";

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
        INSERT OR IGNORE INTO turn (id, generation) VALUES (1, 0);
        INSERT OR IGNORE INTO revision (id, value) VALUES (1, 0);
      `);
    });
  }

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
      .exec<{ status: string; events: string; updated_at: number }>("SELECT status, events, updated_at FROM speak_run WHERE run_id = ?", runId)
      .toArray()[0];
    if (!row || row.status !== "running" || Date.now() - row.updated_at < SPEAK_RUN_STALE_MS) return;
    const events = JSON.parse(row.events) as SpeakStreamEvent[];
    events.push({ name: "status", data: { text: "返答が途中で止まりました。もう一度送ってください" } });
    events.push({ name: "done", data: { interrupted: true, view: null, reason: "lost" } });
    this.ctx.storage.sql.exec("UPDATE speak_run SET status = 'failed', events = ?, updated_at = ? WHERE run_id = ?", JSON.stringify(events), Date.now(), runId);
    console.error("[fudo] speak run lost", runId, Math.round((Date.now() - row.updated_at) / 1000));
    const active = this.ctx.storage.sql.exec<{ run_id: string | null }>("SELECT run_id FROM speak_active WHERE id = 1").toArray()[0];
    if (active?.run_id === runId) this.ctx.storage.sql.exec("UPDATE speak_active SET run_id = NULL WHERE id = 1");
  }

  /** 会話の保存の版。保存するたびに1つ進む。 */
  private revision(): number {
    return this.ctx.storage.sql.exec<{ value: number }>("SELECT value FROM revision WHERE id = 1").one()?.value ?? 0;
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
        const ledger = await loadLedger((this.env as Env).DB, STUB_USER_ID);
        return Response.json({ dialogue: this.readDialogue(), ledger, revision: this.revision() });
      });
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
        await writeLedgerSlice((this.env as Env).DB, STUB_USER_ID, body.ledger);
        this.ctx.storage.sql.exec(
          "INSERT INTO dialogue (id, payload) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
          JSON.stringify(body.dialogue)
        );
        this.ctx.storage.sql.exec("UPDATE revision SET value = ? WHERE id = 1", current + 1);
        return Response.json({ ok: true, revision: current + 1 }, { headers: { [REVISION_HEADER]: String(current + 1) } });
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
      };
      const now = Date.now();
      this.ctx.storage.sql.exec(
        `INSERT INTO speak_run (run_id, thread_id, generation, status, events, updated_at)
         VALUES (?, ?, ?, 'running', '[]', ?)
         ON CONFLICT(run_id) DO UPDATE SET
           thread_id = excluded.thread_id,
           generation = excluded.generation,
           status = 'running',
           events = '[]',
           updated_at = excluded.updated_at`,
        body.runId,
        body.threadId,
        body.generation,
        now
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO speak_active (id, run_id) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET run_id = excluded.run_id",
        body.runId
      );
      return Response.json({ ok: true });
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
      const events = JSON.parse(row.events) as SpeakStreamEvent[];
      events.push(body.event);
      this.ctx.storage.sql.exec(
        "UPDATE speak_run SET events = ?, updated_at = ? WHERE run_id = ?",
        JSON.stringify(events),
        Date.now(),
        body.runId
      );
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
      const active = this.ctx.storage.sql
        .exec<{ run_id: string | null }>("SELECT run_id FROM speak_active WHERE id = 1")
        .toArray()[0];
      if (active?.run_id === body.runId) {
        this.ctx.storage.sql.exec("UPDATE speak_active SET run_id = NULL WHERE id = 1");
      }
      return Response.json({ ok: true });
    }
    if (request.method === "GET" && url.pathname === "/speak-run/read") {
      const runId = url.searchParams.get("runId") ?? "";
      this.expireStaleRun(runId);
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
      const active = this.ctx.storage.sql
        .exec<{ run_id: string | null }>("SELECT run_id FROM speak_active WHERE id = 1")
        .toArray()[0];
      if (!active?.run_id) return Response.json({ active: null });
      this.expireStaleRun(active.run_id);
      const row = this.ctx.storage.sql
        .exec<{ thread_id: string | null; status: string }>(
          "SELECT thread_id, status FROM speak_run WHERE run_id = ?",
          active.run_id
        )
        .toArray()[0];
      if (!row || row.status !== "running") return Response.json({ active: null });
      return Response.json({
        active: { runId: active.run_id, threadId: row.thread_id }
      });
    }
    return new Response("not found", { status: 404 });
  }

  private readDialogue(): DialogueBlob {
    const rows = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM dialogue WHERE id = 1").toArray();
    if (rows.length === 0) return dialogueFromSession(createSession());
    return JSON.parse(rows[0]!.payload) as DialogueBlob;
  }
}
