import {
  deskChanges,
  dialogueFromSession,
  mergeCommit,
  mergeStores,
  type ActiveSpeak,
  type Session,
  type SessionBlob,
  type SpeakRunLabel,
  type SpeakRunStatus,
  type SpeakStreamEvent
} from "session";
import type { CanvasReply, CanvasRequest } from "./canvas-store";
import { BOT_WATCH_HEADER, IF_REVISION_HEADER, REVISION_HEADER, STUB_USER_ID } from "./constants";
import { importLedgerIfEmpty, ledgerSliceOf, type LedgerSlice } from "./d1";

export function sessionStub(env: Env): DurableObjectStub {
  const id = env.SESSION.idFromName(STUB_USER_ID);
  return env.SESSION.get(id);
}

/** 読んだセッションと、そのときの保存の版。保存のときに、間にほかが保存したかを見分ける。 */
const revisions = new WeakMap<Session, number>();

export async function loadFullSession(env: Env, options: { seen?: boolean } = {}): Promise<Session> {
  const stub = sessionStub(env);
  // 会話（DO）と記録（D1）は、DO が同じ版で読んで返す。
  const body = (await stub.fetch(options.seen ? "https://do/state?seen=1" : "https://do/state").then((r) => r.json())) as {
    dialogue: ReturnType<typeof dialogueFromSession>;
    ledger: LedgerSlice;
    revision: number;
    seen?: unknown;
  };
  const session = mergeStores(body.dialogue, body.ledger);
  revisions.set(session, body.revision);
  if (body.seen !== undefined) seenStates.set(session, body.seen);
  return session;
}

/** 読み込みと一緒に受け取った、画面の「前に見た状態」。 */
const seenStates = new WeakMap<Session, unknown>();
export function seenOf(session: Session): unknown {
  return seenStates.get(session);
}

/** 画面の「前に見た状態」を DO に渡す。変化があるときだけ呼ばれる。 */
export async function saveSeen(env: Env, state: unknown): Promise<void> {
  await sessionStub(env).fetch("https://do/seen", { method: "POST", body: JSON.stringify(state) });
}

function revisionOf(response: Response): number {
  const raw = response.headers.get(REVISION_HEADER);
  return raw === null ? Number.NaN : Number(raw);
}

/** 1回の保存の変化を、Bot に伝えるときの件数。 */
const WATCH_TEXTS_MAX = 10;

/** 版が合わなかったときに読み直して併合する回数の上限。 */
const COMMIT_RETRIES = 8;

/**
 * 保存する。base（このセッションを作る元にした、読んだときのセッション）を渡すと、読んでから今までの間に
 * ほかが保存していたら、読み直して三方向に併合してから保存する（外の走らせ先の書き込みを上書きしない）。
 * 実際に保存したセッションを返す。by は、この保存をした Bot。自分の書き込みでは、自分を起こさない。
 */
import { syncArtifactShares } from "./share";

export async function commitSession(env: Env, session: Session, base?: Session, by?: { botId: string }): Promise<Session> {
  const stub = sessionStub(env);
  let next = session;
  let from = base;
  for (let attempt = 0; ; attempt += 1) {
    const revision = from ? revisions.get(from) : undefined;
    const headers: Record<string, string> = revision === undefined ? {} : { [IF_REVISION_HEADER]: String(revision) };
    const response = await stub.fetch("https://do/state", {
      method: "PUT",
      headers,
      body: JSON.stringify({ dialogue: dialogueFromSession(next), ledger: ledgerSliceOf(next) })
    });
    if (response.status === 409 && from && attempt < COMMIT_RETRIES) {
      // 同時に保存した相手と、読み直しの頃合いをずらす。
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * (attempt + 1)));
      const latest = await loadFullSession(env);
      next = mergeCommit(from, next, latest);
      from = latest;
      continue;
    }
    if (!response.ok) throw new Error(`session_commit_${response.status}`);
    const saved = revisionOf(response);
    if (Number.isFinite(saved)) revisions.set(next, saved);
    if (from) await wakeWatchers(env, response.headers.get(BOT_WATCH_HEADER), from, next, by?.botId);
    break;
  }
  // Artifact の書き直しと削除を、共有リンクに当てる（チャットからの変更も、ここを通る）。共有の写しが遅れても保存は済んでいる。
  if (base && base.desk.artifacts !== next.desk.artifacts) {
    await syncArtifactShares(env.DB, STUB_USER_ID, base.desk.artifacts, next.desk.artifacts).catch((error: unknown) => {
      console.warn(`share sync failed: ${error instanceof Error ? error.message : "error"}`);
    });
  }
  return next;
}

/** 記録の変化で起きる Bot に、この保存で変わったことを伝える。伝えられなくても、保存は済んでいる。 */
async function wakeWatchers(env: Env, header: string | null, before: Session, after: Session, by: string | undefined): Promise<void> {
  if (!header) return;
  try {
    const watchers = (JSON.parse(header) as { id: string; kinds: string[] }[]).filter((row) => row.id !== by);
    if (watchers.length === 0) return;
    const changes = deskChanges(before.desk, after.desk);
    await Promise.all(watchers.map(async (row) => {
      const texts = changes.filter((change) => row.kinds.includes(change.kind)).map((change) => change.text);
      if (texts.length === 0) return;
      const shown = texts.slice(0, WATCH_TEXTS_MAX).join("、");
      const text = texts.length > WATCH_TEXTS_MAX ? `${shown} ほか${texts.length - WATCH_TEXTS_MAX}件` : shown;
      await env.BOT.get(env.BOT.idFromName(row.id)).fetch("https://bot/event", { method: "POST", body: JSON.stringify({ botId: row.id, kind: "change", text, awake: true }) });
    }));
  } catch (error) {
    console.warn(`bot watch failed: ${error instanceof Error ? error.message : "error"}`);
  }
}

/** Canvas を読むか直す。会話の保存とは別の表なので、版は照らさない。 */
export async function canvasCall(env: Env, request: CanvasRequest): Promise<CanvasReply> {
  return (await sessionStub(env).fetch("https://do/canvas", { method: "POST", body: JSON.stringify(request) }).then((r) => r.json())) as CanvasReply;
}

export async function setBotWatch(env: Env, botId: string, kinds: readonly string[]): Promise<void> {
  await sessionStub(env).fetch("https://do/bot-watch", { method: "POST", body: JSON.stringify({ botId, kinds }) });
}

export async function beginTurn(env: Env): Promise<number> {
  const stub = sessionStub(env);
  const body = (await stub.fetch("https://do/begin", { method: "POST" }).then((r) => r.json())) as { generation: number };
  return body.generation;
}

export async function currentGeneration(env: Env): Promise<number> {
  const stub = sessionStub(env);
  const body = (await stub.fetch("https://do/generation").then((r) => r.json())) as { generation: number };
  return body.generation;
}

export async function tryImportBlob(env: Env, blob: SessionBlob): Promise<void> {
  const stub = sessionStub(env);
  await stub.fetch("https://do/import", { method: "POST", body: JSON.stringify(blob) });
  if (await importLedgerIfEmpty(env.DB, STUB_USER_ID, blob)) {
    await stub.fetch("https://do/ledger/forget", { method: "POST" });
  }
}

export async function startSpeakRun(
  env: Env,
  input: { runId: string; threadId: string | null; generation: number; label?: SpeakRunLabel }
): Promise<void> {
  const stub = sessionStub(env);
  await stub.fetch("https://do/speak-run/start", {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export async function appendSpeakEvent(env: Env, runId: string, event: SpeakStreamEvent): Promise<void> {
  const stub = sessionStub(env);
  await stub.fetch("https://do/speak-run/append", {
    method: "POST",
    body: JSON.stringify({ runId, event })
  });
}

export async function finishSpeakRun(
  env: Env,
  runId: string,
  status: Exclude<SpeakRunStatus, "running">
): Promise<void> {
  const stub = sessionStub(env);
  await stub.fetch("https://do/speak-run/finish", {
    method: "POST",
    body: JSON.stringify({ runId, status })
  });
}

export async function readSpeakRun(
  env: Env,
  runId: string,
  after: number
): Promise<{ events: SpeakStreamEvent[]; status: SpeakRunStatus } | null> {
  const stub = sessionStub(env);
  const body = (await stub
    .fetch(`https://do/speak-run/read?runId=${encodeURIComponent(runId)}&after=${after}`)
    .then((r) => r.json())) as {
    ok?: boolean;
    events?: SpeakStreamEvent[];
    status?: SpeakRunStatus;
  };
  if (!body.ok || !body.events || !body.status) return null;
  return { events: body.events, status: body.status };
}

/**
 * 返答を預ける。預けられなければ false（走らせ先の入口がない環境）。
 * 依頼（発話と添付）は JSON にして SessionDO に置き、走らせ先が loadSpeakRequest で読む。
 * SessionDO が、同じ会話の返答は1つずつ、別の会話の返答は並べて、返答ごとの SpeakRunDO で走らせる。
 */
export async function enqueueSpeakRun(env: Env, input: { runId: string }): Promise<boolean> {
  const stub = sessionStub(env);
  const runId = encodeURIComponent(input.runId);
  const response = await stub.fetch(`https://do/speak-run/enqueue?runId=${runId}`, {
    method: "POST",
    body: JSON.stringify(input)
  });
  if (!response.ok) return false;
  const body = (await response.json()) as { ok?: boolean };
  return body.ok === true;
}

/** 返答を続けてよいか。利用者が全部を止めたか、この返答を止めたら false。 */
export async function speakRunWanted(env: Env, runId: string, generation: number): Promise<boolean> {
  const stub = sessionStub(env);
  const body = (await stub
    .fetch(`https://do/speak-run/wanted?runId=${encodeURIComponent(runId)}&generation=${generation}`)
    .then((r) => r.json())) as { wanted?: boolean };
  return body.wanted === true;
}

/** 返答を止める印を付ける。返答は次の区切りで止まる。 */
export async function cancelSpeakRuns(env: Env, runIds: readonly string[]): Promise<void> {
  if (runIds.length === 0) return;
  const stub = sessionStub(env);
  await stub.fetch("https://do/speak-run/cancel", { method: "POST", body: JSON.stringify({ runIds }) });
}

/** 預けた依頼を読む。なければ null。 */
export async function loadSpeakRequest<T>(env: Env, runId: string): Promise<T | null> {
  const stub = sessionStub(env);
  const response = await stub.fetch(`https://do/speak-run/request?runId=${encodeURIComponent(runId)}`);
  if (!response.ok) return null;
  return (await response.json()) as T;
}

/** 走っている返答のうち、いちばん新しいもの。 */
export async function activeSpeakRun(env: Env): Promise<ActiveSpeak | null> {
  return (await runningSpeakRuns(env)).at(-1) ?? null;
}

/** 走っている返答のすべて。始めた順。 */
export async function runningSpeakRuns(env: Env): Promise<ActiveSpeak[]> {
  const stub = sessionStub(env);
  const body = (await stub.fetch("https://do/speak-run/active").then((r) => r.json())) as {
    running?: ActiveSpeak[];
  };
  return body.running ?? [];
}
