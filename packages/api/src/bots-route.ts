/**
 * Bot の操作。画面（/api/bots）とチャット（manage_bot）が、同じ関数を通る。
 * 有効にする、承認する、全体を止める・再開する、の3つは画面からだけ。
 */
import {
  BOT_AUTONOMIES,
  BOT_MAX,
  BOT_TELL_MAX,
  botCapabilities,
  botConfigChanges,
  botConfigInput,
  botWakeText,
  botWatches,
  pickProposal,
  purposeChanged,
  type BotConfig,
  type BotOp,
  type BotEventKind,
  type Schedule,
  type DomainChange,
  type SessionOp
} from "agent";
import { applyBotProposal } from "session";
import type { BotDetail } from "./bot-do";
import {
  closeReview,
  deleteBot,
  finishReview,
  insertBot,
  insertReview,
  readAllStopped,
  readBot,
  readBotOverview,
  readOpenReview,
  setAllStopped,
  setBotStatus,
  updateBotConfig,
  withdrawReviews,
  type BotReview,
  type BotRow
} from "./bot-store";
import { STUB_USER_ID } from "./constants";
import { commitSession, loadFullSession, setBotWatch } from "./store";

type Done = { ok: true } | { ok: false; status: number; reason: string; constraint: string };

const DONE: Done = { ok: true };
const fail = (status: number, reason: string, constraint: string): Done => ({ ok: false, status, reason, constraint });
const missing = (): Done => fail(404, "record_not_found", "この Bot はもうありません");
const invalid = (constraint: string): Done => fail(400, "invalid_value", constraint);

function botStub(env: Env, id: string): DurableObjectStub {
  return env.BOT.get(env.BOT.idFromName(id));
}

/** BotDO への頼み。DO は自分の名前を知らないので、毎回 id を添える。 */
async function tell(env: Env, id: string, path: string, body: Record<string, unknown> = {}): Promise<{ ok: boolean; reason?: string }> {
  const response = await botStub(env, id).fetch(`https://bot${path}`, { method: "POST", body: JSON.stringify({ botId: id, ...body }) });
  return (await response.json()) as { ok: boolean; reason?: string };
}

export async function botDetail(env: Env, id: string): Promise<BotDetail> {
  return (await botStub(env, id).fetch("https://bot/detail").then((response) => response.json())) as BotDetail;
}

export async function createBot(env: Env, id: string, config: BotConfig, now: number): Promise<Done> {
  const { bots } = await readBotOverview(env.DB, STUB_USER_ID);
  if (bots.length >= BOT_MAX) return invalid(`Bot は${BOT_MAX}体まで。使わない Bot を消してください`);
  await insertBot(env.DB, STUB_USER_ID, id, config, now);
  return DONE;
}

/** 予定の決まりが同じか。次の時刻は、保存のたびに計算し直されるので比べない。 */
function sameSchedule(left: Schedule | null, right: Schedule | null): boolean {
  const rule = (schedule: Schedule | null) => JSON.stringify(schedule ? { ...schedule, nextFireAt: 0 } : null);
  return rule(left) === rule(right);
}

/** 走っている回にも関わる変更か。名前、顔、メール、費用の上限だけなら、動き直さない。 */
function changesRun(before: BotConfig, after: BotConfig): boolean {
  const plain = ({ name: _name, face: _face, mail: _mail, monthYen: _yen, schedule: _schedule, ...rest }: BotConfig) => JSON.stringify(rest);
  return plain(before) !== plain(after) || !sameSchedule(before.schedule, after.schedule);
}

/** 設定を変える。目的が変わったら、前の目的で作ったやること一覧、作業メモ、確認待ちは使わない。 */
async function changeConfig(env: Env, row: BotRow, next: BotConfig, now: number): Promise<Done> {
  const { bot } = row;
  const config = sameSchedule(bot.config.schedule, next.schedule) ? { ...next, schedule: bot.config.schedule } : next;
  if (JSON.stringify(bot.config) === JSON.stringify(config)) return DONE;
  if (!(await updateBotConfig(env.DB, STUB_USER_ID, bot.id, bot.version, config, now))) return fail(409, "changed", "ほかで設定が変わりました。開き直してください");
  if (purposeChanged(bot.config, config)) {
    await tell(env, bot.id, "/reset");
    await withdrawReviews(env.DB, STUB_USER_ID, bot.id, now);
  }
  if (bot.status !== "active") return DONE;
  await setBotWatch(env, bot.id, config.wakeOn);
  if (changesRun(bot.config, config)) await tell(env, bot.id, "/restart");
  return DONE;
}

export async function startTrial(env: Env, id: string): Promise<Done> {
  return runNow(env, id, "/trial");
}

async function runNow(env: Env, id: string, path: "/trial" | "/run"): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  if (path === "/run" && row.bot.status !== "active") return invalid("動かせるのは有効な Bot だけです");
  if (await readAllStopped(env.DB, STUB_USER_ID)) return invalid("自動実行をすべて止めています。再開してから動かしてください");
  if (path === "/run") await withdrawReviews(env.DB, STUB_USER_ID, id, Date.now(), "question");
  const started = await tell(env, id, path);
  return started.ok ? DONE : invalid("いま動いています。終わってから動かしてください");
}

async function pauseBot(env: Env, id: string, now: number): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  if (row.bot.status !== "active") return DONE;
  await setBotStatus(env.DB, STUB_USER_ID, id, "paused", now);
  await tell(env, id, "/stop");
  await setBotWatch(env, id, []);
  return DONE;
}

/** 有効にする。version は、持ち主が画面で見ていた設定の版。その間に変わっていたら、見ていない設定では動かさない。 */
async function enableBot(env: Env, id: string, version: number, now: number): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  if (row.bot.version !== version) return fail(409, "changed", "設定が変わっています。中身を確かめてから、もう一度押してください");
  const before = row.bot.status;
  if (before !== "active") await setBotStatus(env.DB, STUB_USER_ID, id, "active", now);
  try {
    await withdrawReviews(env.DB, STUB_USER_ID, id, now, "question");
    await setBotWatch(env, id, row.bot.config.wakeOn);
    await tell(env, id, "/start");
  } catch (error) {
    // 起こせなかった Bot を、有効と見せない。
    if (before !== "active") await setBotStatus(env.DB, STUB_USER_ID, id, before, now);
    throw error;
  }
  return DONE;
}

async function sendEvent(env: Env, row: BotRow, kind: BotEventKind, text: string, about?: string): Promise<void> {
  await tell(env, row.bot.id, "/event", { kind, text, ...(about ? { about } : {}), awake: row.bot.status === "active" });
}

/** 持ち主が画面で書いた言葉を伝える。質問が開いていれば、その返事になる。 */
async function tellBot(env: Env, id: string, text: string, now: number): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  if (!text || [...text].length > BOT_TELL_MAX) return invalid(`伝える言葉は1文字以上${BOT_TELL_MAX}文字まで`);
  const { reviews } = await readBotOverview(env.DB, STUB_USER_ID);
  const question = reviews.find((review) => review.botId === id && review.payload.kind === "question");
  if (question && (await closeReview(env.DB, STUB_USER_ID, question.id, "answered", now))) {
    await sendEvent(env, row, "answer", text, question.title);
  } else await sendEvent(env, row, "owner", text);
  return DONE;
}

/** チャットのエージェントが取り次いだ言葉。読んだページの言葉が混ざることがあるので、質問への返事にも、持ち主の言葉にもしない。 */
async function relayToBot(env: Env, id: string, text: string): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  await sendEvent(env, row, "relay", text);
  return DONE;
}

async function removeBot(env: Env, id: string): Promise<Done> {
  await deleteBot(env.DB, STUB_USER_ID, id);
  await setBotWatch(env, id, []);
  await tell(env, id, "/destroy");
  return DONE;
}

/**
 * 確認待ちを決める。承認した提案は、今の記録に当てる。中身が変わっていたら当てず、Bot にやり直させる。
 * picked を渡したら、提案のうちその番号の書き込みだけを当て、残りは却下したことにする。
 */
async function decide(env: Env, id: string, decision: "approve" | "reject", note: string, picked: readonly number[] | null, now: number): Promise<Done> {
  const found = await readOpenReview(env.DB, STUB_USER_ID, id);
  if (!found) return fail(404, "record_not_found", "この確認はもう済んでいます");
  const { review, proposal: whole } = found;
  const row = await readBot(env.DB, STUB_USER_ID, review.botId);
  if (!row) return missing();
  if (review.payload.kind === "question") return invalid("質問には返事を書いてください");
  if (review.payload.kind === "notice") {
    await closeReview(env.DB, STUB_USER_ID, id, "answered", now);
    return DONE;
  }
  if (decision === "reject") {
    if ((await closeReview(env.DB, STUB_USER_ID, id, "rejected", now)) && whole) await sendEvent(env, row, "rejected", note ? `${review.title}（理由: ${note}）` : review.title);
    return DONE;
  }
  if (review.payload.kind === "config") {
    if (!(await closeReview(env.DB, STUB_USER_ID, id, "approved", now))) return DONE;
    if (review.payload.base !== row.bot.version) return fail(409, "changed", "この変更を頼んだあとに、設定が変わりました。もう一度頼んでください");
    // 前の版が残した確認待ちには、あとから足した項目がない。
    return changeConfig(env, row, { ...row.bot.config, ...review.payload.config }, now);
  }
  const proposal = whole && picked ? pickProposal(whole, picked) : whole;
  if (!whole || !proposal || proposal.calls.length === 0) return invalid("承認するものを選んでください");
  if (!(await closeReview(env.DB, STUB_USER_ID, id, "applying", now))) return DONE;
  let applied: Awaited<ReturnType<typeof applyBotProposal>>;
  try {
    const session = await loadFullSession(env);
    applied = await applyBotProposal(session, proposal, now);
    if (applied.ok) await commitSession(env, applied.session, session, { botId: row.bot.id });
  } catch (error) {
    // 保存できなかった承認は、済んだことにしない。
    await finishReview(env.DB, STUB_USER_ID, id, "open");
    throw error;
  }
  await finishReview(env.DB, STUB_USER_ID, id, applied.ok ? "approved" : "rejected");
  if (!applied.ok) {
    await sendEvent(env, row, "failed", `${review.title}（${applied.reason}）`);
    return fail(409, "not_applied", applied.reason);
  }
  await sendEvent(env, row, "approved", titles(proposal.changes));
  const left = whole.changes.filter((change) => !proposal.changes.includes(change));
  if (left.length > 0) await sendEvent(env, row, "rejected", titles(left));
  return DONE;
}

function titles(changes: readonly DomainChange[]): string {
  return changes.map((change) => change.title).join("、");
}

/** 自動で動くものをすべて止める、または再開する。止めている間も、設定と次の時刻は残す。 */
async function stopAll(env: Env, stopped: boolean): Promise<Done> {
  await setAllStopped(env.DB, STUB_USER_ID, stopped);
  const { bots } = await readBotOverview(env.DB, STUB_USER_ID);
  await Promise.all(bots.map(({ bot }) => tell(env, bot.id, stopped ? "/hold" : "/poke")));
  return DONE;
}

/** チャットが頼んだ Bot の操作を当てる。動いている Bot の設定の変更は、持ち主の確認待ちに出す。 */
export async function applyBotOps(env: Env, ops: readonly SessionOp[] | undefined, now: number): Promise<void> {
  for (const op of (ops ?? []).flatMap((item) => (item.kind === "bot" ? [item.op] : []))) {
    try {
      const done = await applyBotOp(env, op, now);
      if (!done.ok) console.warn("[fudo] bot op refused", op.type, done.reason);
    } catch (error) {
      console.error("[fudo] bot op failed", op.type, error instanceof Error ? error.message.slice(0, 300) : "unknown");
    }
  }
}

async function applyBotOp(env: Env, op: BotOp, now: number): Promise<Done> {
  if (op.type === "create") return createBot(env, op.id, op.config, now);
  if (op.type === "trial") return runNow(env, op.id, "/trial");
  if (op.type === "run") return runNow(env, op.id, "/run");
  if (op.type === "pause") return pauseBot(env, op.id, now);
  if (op.type === "tell") return relayToBot(env, op.id, op.text);
  const row = await readBot(env.DB, STUB_USER_ID, op.id);
  if (!row) return missing();
  if (row.bot.status === "draft") return changeConfig(env, row, op.config, now);
  const changes = botConfigChanges(row.bot.config, op.config);
  if (changes.length === 0) return DONE;
  // 前に頼んだ変更がまだ開いていれば、新しいほうに置き換える。
  await withdrawReviews(env.DB, STUB_USER_ID, op.id, now, "config");
  await insertReview(env.DB, STUB_USER_ID, {
    id: `${op.id}-c${now}`,
    botId: op.id,
    title: `「${row.bot.config.name}」の設定を変える`,
    at: now,
    payload: { kind: "config", base: row.bot.version, config: op.config, changes }
  });
  return DONE;
}

function reviewView(review: BotReview): Record<string, unknown> {
  const { id, botId, title, at, payload } = review;
  if (payload.kind === "question") return { id, botId, kind: "question", title, at };
  if (payload.kind === "config") return { id, botId, kind: "config", title, at, changes: [{ title, lines: payload.changes }] };
  if (payload.kind === "notice") return { id, botId, kind: "notice", title, at };
  return { id, botId, kind: "proposal", title, at, changes: payload.changes };
}

async function overview(env: Env): Promise<Record<string, unknown>> {
  const { bots, reviews, stopped } = await readBotOverview(env.DB, STUB_USER_ID);
  return {
    bots: bots.map(({ bot, summary }) => ({ ...bot, wakes: botWakeText(bot.config), summary })),
    reviews: reviews.map(reviewView),
    stopped,
    capabilities: botCapabilities().map(({ id, label, writes }) => ({ id, label, writes })),
    watches: botWatches(),
    autonomies: BOT_AUTONOMIES
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

export async function botsRoute(request: Request, url: URL, env: Env): Promise<Response> {
  const now = Date.now();
  if (request.method === "GET") {
    if (url.pathname === "/api/bots") return json(200, await overview(env));
    if (url.pathname === "/api/bots/detail") {
      const id = url.searchParams.get("id") ?? "";
      if (!(await readBot(env.DB, STUB_USER_ID, id))) return json(404, { reason: "record_not_found" });
      return json(200, await botDetail(env, id));
    }
    return json(404, { reason: "not_found" });
  }
  if (request.method !== "POST") return json(404, { reason: "not_found" });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string).trim() : "");
  const id = text("id");
  const done = await handle(env, url.pathname, id, text, body, now);
  if (done === null) return json(404, { reason: "not_found" });
  if ("ok" in done && !done.ok) return json(done.status, { reason: done.reason, constraint: done.constraint });
  return json(200, { ...(await overview(env)), ...("created" in done ? { created: done.created } : {}) });
}

async function handle(env: Env, path: string, id: string, text: (key: string) => string, body: Record<string, unknown>, now: number): Promise<Done | { created: string } | null> {
  switch (path) {
    case "/api/bots/save": {
      const row = id ? await readBot(env.DB, STUB_USER_ID, id) : null;
      if (id && !row) return missing();
      const checked = botConfigInput(body["config"], now, row?.bot.config);
      if (!checked.ok) return invalid(checked.constraint);
      if (row) return changeConfig(env, row, checked.config, now);
      const created = `bot-${crypto.randomUUID().slice(0, 8)}`;
      const done = await createBot(env, created, checked.config, now);
      return done.ok ? { created } : done;
    }
    case "/api/bots/trial":
      return runNow(env, id, "/trial");
    case "/api/bots/run":
      return runNow(env, id, "/run");
    case "/api/bots/enable":
      return enableBot(env, id, Number(body["version"]), now);
    case "/api/bots/pause":
      return pauseBot(env, id, now);
    case "/api/bots/tell":
      return tellBot(env, id, text("text"), now);
    case "/api/bots/delete":
      return removeBot(env, id);
    case "/api/bots/decide": {
      const decision = text("decision");
      if (decision !== "approve" && decision !== "reject") return invalid("decision は approve か reject");
      const picked = Array.isArray(body["picked"]) ? body["picked"].filter((item): item is number => typeof item === "number") : null;
      return decide(env, id, decision, text("note"), picked, now);
    }
    case "/api/bots/stop-all":
      return typeof body["stopped"] === "boolean" ? stopAll(env, body["stopped"]) : invalid("stopped は true か false");
    default:
      return null;
  }
}
