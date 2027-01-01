/**
 * Bot の操作。画面（/api/bots）とチャット（manage_bot）が、同じ関数を通る。
 * 有効にする、承認する、全体を止める・再開する、Bot 同士の会話の決まりを変える、の4つは画面からだけ。
 */
import {
  BOT_AUTONOMIES,
  BOT_MAX,
  BOT_TELL_MAX,
  ROOM_BOTS_MAX,
  ROOM_TEXT_MAX,
  botCapabilities,
  botConfigChanges,
  botConfigInput,
  botWakeText,
  botWatches,
  isThreadRoom,
  nextBotFace,
  pickProposal,
  purposeChanged,
  roomIdOf,
  roomTurnView,
  threadRoomId,
  type BotConfig,
  type BotOp,
  type BotEventKind,
  type Schedule,
  type DomainChange,
  type RoomPerson,
  type RoomSay,
  type RoomState,
  type SessionOp
} from "agent";
import { addMention, applyBotProposal, createThread, dropMention, mentionNote, type Session } from "session";
import type { BotDetail } from "./bot-do";
import {
  closeReview,
  deleteBot,
  finishReview,
  insertBot,
  insertReview,
  readAllStopped,
  readBot,
  readBotMarks,
  readBotOverview,
  readOpenReview,
  readRoomRow,
  setAllStopped,
  setAskFirst,
  setBotStatus,
  updateBotConfig,
  withdrawReviews,
  type BotReview,
  type BotRow,
  type RoomRow
} from "./bot-store";
import { aboutItems } from "./canvas-route";
import { STUB_USER_ID } from "./constants";
import { postRoom, readRoom, tellRoom } from "./room-do";
import { commitSession, loadFullSession, setBotWatch } from "./store";

type Refused = { ok: false; status: number; reason: string; constraint: string };
type Done = { ok: true } | Refused;

const DONE: Done = { ok: true };
const fail = (status: number, reason: string, constraint: string): Refused => ({ ok: false, status, reason, constraint });
const missing = (): Refused => fail(404, "record_not_found", "この Bot はもうありません");
const invalid = (constraint: string): Refused => fail(400, "invalid_value", constraint);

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

async function runNow(env: Env, id: string): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  if (row.bot.status !== "active") return invalid("動かせるのは有効な Bot だけです");
  if (await readAllStopped(env.DB, STUB_USER_ID)) return invalid("自動実行をすべて止めています。再開してから動かしてください");
  const started = await tell(env, id, "/run");
  if (!started.ok) return invalid("いま動いています。終わってから動かしてください");
  await withdrawReviews(env.DB, STUB_USER_ID, id, Date.now(), "question");
  return DONE;
}

async function pauseBot(env: Env, id: string, now: number): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  if (row.bot.status === "active") await setBotStatus(env.DB, STUB_USER_ID, id, "paused", now);
  // 途中で失敗したときに、もう一度押せば残りを済ませられるよう、止まっている Bot でも最後まで行う。
  else if (row.bot.status !== "paused") return DONE;
  await tell(env, id, "/stop");
  await withdrawReviews(env.DB, STUB_USER_ID, id, now, "talk");
  await setBotWatch(env, id, []);
  await leaveRooms(env, id);
  return DONE;
}

/** 止めた Bot と消した Bot を、続いている会話から外す。その Bot が頼んだことも、やめる。 */
async function leaveRooms(env: Env, id: string): Promise<void> {
  const { rooms } = await readBotOverview(env.DB, STUB_USER_ID);
  await Promise.all(rooms.filter((room) => room.open).map((room) => tellRoom(env, room.id, "/drop", { bot: id })));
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

async function sendEvent(env: Env, row: BotRow, kind: BotEventKind, text: string, more: { about?: string; outside?: boolean } = {}): Promise<void> {
  await tell(env, row.bot.id, "/event", { kind, text, ...more, awake: row.bot.status === "active" });
}

/** 持ち主が画面で書いた言葉を伝える。質問が開いていれば、その返事になる。 */
async function tellBot(env: Env, id: string, text: string, now: number): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  if (!text || [...text].length > BOT_TELL_MAX) return invalid(`伝える言葉は1文字以上${BOT_TELL_MAX}文字まで`);
  const { reviews } = await readBotOverview(env.DB, STUB_USER_ID);
  const question = reviews.find((review) => review.botId === id && review.payload.kind === "question");
  if (question && (await closeReview(env.DB, STUB_USER_ID, question.id, "answered", now))) {
    await sendEvent(env, row, "answer", text, { about: question.title });
  } else await sendEvent(env, row, "owner", text);
  return DONE;
}

/** チャットのエージェントが取り次いだ言葉。読んだページの言葉が混ざることがあるので、質問への返事にも、持ち主の言葉にもしない。 */
async function relayToBot(env: Env, id: string, text: string, outside: boolean): Promise<Done> {
  const row = await readBot(env.DB, STUB_USER_ID, id);
  if (!row) return missing();
  await sendEvent(env, row, "relay", text, { outside });
  return DONE;
}

/** 聞いてよいか。だめなら、わけを返す。 */
async function checkAsk(env: Env, to: readonly string[], text: string): Promise<{ refusal: Refused } | { people: RoomPerson[] }> {
  const refusal = (constraint: string) => ({ refusal: invalid(constraint) });
  if (to.length === 0) return refusal("聞く Bot を選んでください");
  if (!text || [...text].length > ROOM_TEXT_MAX) return refusal(`Bot に聞く言葉は1文字以上${ROOM_TEXT_MAX}文字までです`);
  if (to.length > ROOM_BOTS_MAX) return refusal(`一度に聞けるのは${ROOM_BOTS_MAX}体までです`);
  const { bots, stopped } = await readBotOverview(env.DB, STUB_USER_ID);
  if (stopped) return refusal("自動実行をすべて止めています。Bot の画面で再開してから聞いてください");
  const found = to.map((id) => bots.find(({ bot }) => bot.id === id)?.bot);
  const idle = found.filter((bot) => bot?.status !== "active");
  if (idle.length > 0) return refusal(`答えられるのは有効な Bot だけです（${idle.map((bot) => bot?.config.name ?? "消した Bot").join("、")}）`);
  return { people: found.map((bot) => ({ id: bot!.id, name: bot!.config.name, face: bot!.config.face })) };
}

/** 初めに並べて書いた呼びかけを外す。文の途中の「@A は在庫、@B は価格」は、だれへの頼みか分かるように残す。 */
function withoutCalls(text: string, names: readonly string[]): string {
  const ordered = [...names].sort((left, right) => right.length - left.length);
  let rest = text.trim();
  for (;;) {
    const name = ordered.find((item) => rest.startsWith(`@${item}`) || rest.startsWith(`＠${item}`));
    if (!name) return rest;
    rest = rest.slice(name.length + 1).replace(/^[\s、,]+/, "");
  }
}

/**
 * チャットで @ を付けて、何体かに一度に聞く。それぞれが、互いの答えを見ずに答え、そろったら進行役がまとめる。
 * 発言と答えの欄は、先に会話へ書く。届けられなければ取り下げ、画面が文を入力欄に戻す。
 */
export async function mentionBots(env: Env, body: Record<string, unknown>, now: number): Promise<Refused | { session: Session }> {
  const text = typeof body["text"] === "string" ? body["text"].trim() : "";
  const to = [...new Set(Array.isArray(body["bots"]) ? body["bots"].filter((id): id is string => typeof id === "string") : [])];
  const checked = await checkAsk(env, to, text);
  if ("refusal" in checked) return checked.refusal;
  const { people } = checked;
  const asked = withoutCalls(text, people.map((person) => person.name));
  if (!asked) return invalid("Bot に聞くことを書いてください");
  const about = await aboutItems(env, body["about"]);

  const loaded = await loadFullSession(env);
  const wanted = typeof body["threadId"] === "string" && loaded.threads.some((thread) => thread.id === body["threadId"]) ? body["threadId"] : null;
  let session: Session = { ...loaded, activeThreadId: wanted };
  if (!wanted) session = createThread(session, now);
  const threadId = session.activeThreadId!;
  const note = mentionNote(session, threadId);
  const turn = `m-${crypto.randomUUID().slice(0, 8)}`;
  const saved = await commitSession(env, addMention(session, threadId, { text, asked, refs: about?.refs ?? [], people, turn }, now), loaded);
  try {
    await askInThread(env, threadId, { key: turn, from: { kind: "owner" }, to, text: asked, note: [about?.told ?? "", note.text].filter(Boolean).join("\n\n"), outside: note.outside });
  } catch (error) {
    await commitSession(env, dropMention(saved, threadId, turn), saved);
    throw error;
  }
  return { session: saved };
}

/** 会話の部屋に、聞くことを1つ置く。 */
async function askInThread(env: Env, threadId: string, say: Omit<RoomSay, "thread">): Promise<void> {
  const { note, ...rest } = say;
  await postRoom(env, threadRoomId(threadId), { op: "say", members: [...say.to], say: { ...rest, ...(note ? { note } : {}), thread: threadId } });
}

async function removeBot(env: Env, id: string): Promise<Done> {
  await deleteBot(env.DB, STUB_USER_ID, id);
  await setBotWatch(env, id, []);
  await tell(env, id, "/destroy");
  await leaveRooms(env, id);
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
  if (review.payload.kind === "talk") return permitTalk(env, row, review, review.payload, decision === "approve", note, now);
  if (review.payload.kind === "notice") {
    await closeReview(env.DB, STUB_USER_ID, id, "answered", now);
    return DONE;
  }
  if (review.payload.kind === "site") {
    if (!(await closeReview(env.DB, STUB_USER_ID, id, decision === "approve" ? "approved" : "rejected", now))) return DONE;
    if (decision === "approve") await tell(env, row.bot.id, "/permit", { sites: review.payload.hosts, awake: row.bot.status === "active" });
    else await sendEvent(env, row, "rejected", `${review.title}${note ? `（理由: ${note}）` : ""}`);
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

/** ほかの Bot に頼むことを許可するか、断る。許可したら、その Bot が頼んだこととして届ける。 */
async function permitTalk(env: Env, row: BotRow, review: BotReview, ask: Extract<BotReview["payload"], { kind: "talk" }>, permitted: boolean, note: string, now: number): Promise<Done> {
  if (permitted && row.bot.status !== "active") return invalid("この Bot は止まっています。再開してから許可してください");
  if (permitted && (await readAllStopped(env.DB, STUB_USER_ID))) return invalid("自動実行をすべて止めています。再開してから許可してください");
  if (!(await closeReview(env.DB, STUB_USER_ID, review.id, permitted ? "applying" : "rejected", now))) return DONE;
  if (!permitted) {
    await sendEvent(env, row, "rejected", `${review.title}${note ? `（理由: ${note}）` : ""}`);
    return DONE;
  }
  const { id } = row.bot;
  const members = [id, ...ask.to];
  try {
    await tell(env, id, "/asked", { asked: { id: review.id, at: now, to: ask.to, text: ask.text } });
    await postRoom(env, roomIdOf(members), { op: "say", members, say: { key: review.id, from: { kind: "bot", id }, to: ask.to, text: ask.text, texts: ask.texts, outside: ask.outside, round: ask.round - 1, urls: ask.urls } });
  } catch (error) {
    await finishReview(env.DB, STUB_USER_ID, review.id, "open");
    throw error;
  }
  await finishReview(env.DB, STUB_USER_ID, review.id, "approved");
  return DONE;
}

function titles(changes: readonly DomainChange[]): string {
  return changes.map((change) => change.title).join("、");
}

/** 自動で動くものをすべて止める、または再開する。止めている間も、設定と次の時刻は残す。 */
async function stopAll(env: Env, stopped: boolean): Promise<Done> {
  await setAllStopped(env.DB, STUB_USER_ID, stopped);
  const { bots, rooms } = await readBotOverview(env.DB, STUB_USER_ID);
  if (stopped) await Promise.all(rooms.filter((room) => room.open).map((room) => tellRoom(env, room.id, "/stop")));
  await Promise.all(bots.map(({ bot }) => tell(env, bot.id, stopped ? "/hold" : "/poke")));
  return DONE;
}

/** チャットが頼んだ Bot の操作を当てる。動いている Bot の設定の変更は、持ち主の確認待ちに出す。 */
export async function applyBotOps(env: Env, ops: readonly SessionOp[] | undefined, threadId: string | null, now: number): Promise<void> {
  for (const op of (ops ?? []).flatMap((item) => (item.kind === "bot" ? [item.op] : []))) {
    try {
      const done = await applyBotOp(env, op, threadId, now);
      if (!done.ok) console.warn("[fudo] bot op refused", op.type, done.reason);
    } catch (error) {
      console.error("[fudo] bot op failed", op.type, error instanceof Error ? error.message.slice(0, 300) : "unknown");
    }
  }
}

async function applyBotOp(env: Env, op: BotOp, threadId: string | null, now: number): Promise<Done> {
  if (op.type === "create") return createBot(env, op.id, op.config, now);
  if (op.type === "run") return runNow(env, op.id);
  if (op.type === "pause") return pauseBot(env, op.id, now);
  if (op.type === "tell") return relayToBot(env, op.id, op.text, op.outside);
  if (op.type === "ask") {
    const checked = await checkAsk(env, op.ids, op.text);
    if ("refusal" in checked) return checked.refusal;
    if (!threadId) return invalid("会話がありません");
    await askInThread(env, threadId, { key: op.turn, from: { kind: "chat" }, to: op.ids, text: op.text, outside: op.outside });
    return DONE;
  }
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
  if (payload.kind === "site") return { id, botId, kind: "site", title, at, sites: payload.hosts };
  if (payload.kind === "talk") return { id, botId, kind: "talk", title, at, talk: { names: payload.names, text: payload.text, outside: payload.outside } };
  return { id, botId, kind: "proposal", title, at, changes: payload.changes, ...(payload.via ? { via: payload.via } : {}) };
}

/** 画面に出す分。 */
function roomView(row: RoomRow, state: RoomState, waits: ReadonlySet<string>): Record<string, unknown> {
  return {
    id: row.id,
    members: row.members,
    people: state.people,
    turns: state.turns.map(roomTurnView).map((turn) => ({ ...turn, asks: turn.asks.map((ask) => (ask.state === "sent" && waits.has(ask.id) ? { ...ask, held: true } : ask)) }))
  };
}

async function overview(env: Env): Promise<Record<string, unknown>> {
  const { bots, reviews, stopped, askFirst, rooms } = await readBotOverview(env.DB, STUB_USER_ID);
  return {
    bots: bots.map(({ bot, summary }) => ({ ...bot, wakes: botWakeText(bot.config), summary })),
    reviews: reviews.map(reviewView),
    stopped,
    askFirst,
    // チャットから聞いたやり取りは、その会話に出る。
    rooms: rooms.filter((room) => !isThreadRoom(room.id)),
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
    if (url.pathname === "/api/bots/marks") return json(200, await readBotMarks(env.DB, STUB_USER_ID));
    if (url.pathname === "/api/bots/detail") {
      const id = url.searchParams.get("id") ?? "";
      if (!(await readBot(env.DB, STUB_USER_ID, id))) return json(404, { reason: "record_not_found" });
      return json(200, await botDetail(env, id));
    }
    if (url.pathname === "/api/bots/room") {
      const id = url.searchParams.get("id") ?? "";
      const row = await readRoomRow(env.DB, STUB_USER_ID, id);
      const state = row ? await readRoom(env, id) : null;
      const waits = new Set((await readBotOverview(env.DB, STUB_USER_ID)).bots.flatMap(({ summary }) => summary.held ?? []));
      return row && state ? json(200, roomView(row, state, waits)) : json(404, { reason: "record_not_found" });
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
      const { bots } = await readBotOverview(env.DB, STUB_USER_ID);
      const row = id ? bots.find(({ bot }) => bot.id === id) : undefined;
      if (id && !row) return missing();
      const checked = botConfigInput(row ? body["config"] : { face: nextBotFace(bots.map(({ bot }) => bot.config.face)), ...(body["config"] as object | undefined) }, now, row?.bot.config);
      if (!checked.ok) return invalid(checked.constraint);
      if (row) return changeConfig(env, row, checked.config, now);
      const created = `bot-${crypto.randomUUID().slice(0, 8)}`;
      const done = await createBot(env, created, checked.config, now);
      return done.ok ? { created } : done;
    }
    case "/api/bots/run":
      return runNow(env, id);
    case "/api/bots/enable":
      return enableBot(env, id, Number(body["version"]), now);
    case "/api/bots/pause":
      return pauseBot(env, id, now);
    case "/api/bots/tell":
      return tellBot(env, id, text("text"), now);
    case "/api/bots/room-stop":
      await tellRoom(env, id, "/stop", { turn: text("turn") });
      return DONE;
    case "/api/bots/room-delete":
      await tellRoom(env, id, "/destroy");
      return DONE;
    case "/api/bots/ask-first":
      if (typeof body["on"] !== "boolean") return invalid("on は true か false");
      await setAskFirst(env.DB, STUB_USER_ID, body["on"]);
      return DONE;
    case "/api/bots/forbid-site":
      if (!(await readBot(env.DB, STUB_USER_ID, id))) return missing();
      await tell(env, id, "/forbid", { sites: [text("site")] });
      return DONE;
    case "/api/bots/trust":
      if (!(await readBot(env.DB, STUB_USER_ID, id))) return missing();
      await tell(env, id, "/trust");
      return DONE;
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
