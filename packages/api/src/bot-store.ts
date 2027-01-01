/**
 * Bot の一覧、設定の版、持ち主の確認待ち（D1）。やること一覧や回の記録は、Bot ごとの BotDO が持つ。
 * 一覧に出す要約（次に起きる時刻、前の回の結果、今月の費用）は、BotDO が回の終わりにここへ写す。画面を開くたびに全部の BotDO を起こさないため。
 */
import { readBotConfig, type Bot, type BotBrief, type BotConfig, type BotFace, type BotOutcome, type BotProposal, type BotStatus, type DomainChange, type RoomLast, type RoomPerson } from "agent";

const TABLES = [
  `CREATE TABLE IF NOT EXISTS bots (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL,
  config TEXT NOT NULL,
  summary TEXT NOT NULL,
  reserved_yen REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
)`,
  `CREATE TABLE IF NOT EXISTS bot_versions (
  user_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  config TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, bot_id, version)
)`,
  `CREATE TABLE IF NOT EXISTS bot_reviews (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  payload TEXT NOT NULL,
  proposal TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  PRIMARY KEY (user_id, id)
)`,
  `CREATE TABLE IF NOT EXISTS bot_settings (
  user_id TEXT NOT NULL PRIMARY KEY,
  stopped INTEGER NOT NULL DEFAULT 0,
  digest_at INTEGER
)`,
  `CREATE TABLE IF NOT EXISTS bot_rooms (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
)`,
  `CREATE TABLE IF NOT EXISTS bot_rules (
  user_id TEXT NOT NULL PRIMARY KEY,
  ask_first INTEGER NOT NULL DEFAULT 0
)`
];

let ready: Promise<void> | null = null;

export function ensureBotSchema(db: D1Database): Promise<void> {
  if (!ready) {
    ready = db.batch(TABLES.map((sql) => db.prepare(sql))).then(() => undefined, (error: unknown) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

export interface BotSummary {
  wakeAt: number | null;
  /** 走っている回が始まった時刻。走っていなければ無い。 */
  runningSince: number | null;
  /** 声をかけられたが、前の作業をしていて、まだ読んでいない依頼。 */
  held?: string[];
  last: { at: number; outcome: BotOutcome | null; text: string } | null;
  monthYen: number;
}

export const EMPTY_SUMMARY: BotSummary = { wakeAt: null, runningSince: null, last: null, monthYen: 0 };

export interface BotRow {
  bot: Bot;
  summary: BotSummary;
}

/** notice は、頼まれた知らせ。読んだら閉じるだけ。talk は、ほかの Bot に頼む許可。site は、サイトでクリックや入力、ログインをする許可。 */
export type ReviewKind = "proposal" | "question" | "config" | "notice" | "talk" | "site";
/** 一覧で見せる分だけ。提案の呼び出しと裏付けは大きいので、承認するときだけ読む（proposal の列）。 */
export type ReviewPayload =
  /** via は、ほかの Bot や会話から頼まれた書き込みのとき、その経路。 */
  | { kind: "proposal"; changes: DomainChange[]; via?: string }
  | { kind: "talk"; to: string[]; names: string[]; text: string; texts: Record<string, string>; round: number; outside: boolean; urls: string[] }
  | { kind: "question"; question: string }
  | { kind: "notice" }
  | { kind: "site"; hosts: string[] }
  | { kind: "config"; base: number; config: BotConfig; changes: DomainChange["lines"] };

export interface BotReview {
  id: string;
  botId: string;
  title: string;
  at: number;
  payload: ReviewPayload;
}

type RawBot = { id: string; version: number; status: string; config: string; summary: string; created_at: number; updated_at: number };
type RawReview = { id: string; bot_id: string; title: string; payload: string; created_at: number };

function rowOf(raw: RawBot): BotRow[] {
  const config = readBotConfig(JSON.parse(raw.config), raw.id);
  if (!config) return [];
  return [{
    bot: { id: raw.id, version: raw.version, status: raw.status as BotStatus, config, createdAt: raw.created_at, updatedAt: raw.updated_at },
    summary: { ...EMPTY_SUMMARY, ...(JSON.parse(raw.summary) as Partial<BotSummary>) }
  }];
}

function reviewOf(raw: RawReview): BotReview {
  return { id: raw.id, botId: raw.bot_id, title: raw.title, at: raw.created_at, payload: JSON.parse(raw.payload) as ReviewPayload };
}

/** 当てている途中で落ちた承認を、開いたままに戻すまでの間。 */
const APPLY_STUCK_MS = 2 * 60 * 1000;
/** 開いている確認待ち。Bot が消えたあとに書かれたものは数えない。 */
const OPEN = "(status = 'open' OR (status = 'applying' AND decided_at < ?)) AND bot_id IN (SELECT id FROM bots)";
const applyingBefore = (now: number) => now - APPLY_STUCK_MS;

const BOT_COLUMNS = "id, version, status, config, summary, created_at, updated_at";
const REVIEW_COLUMNS = "id, bot_id, title, payload, created_at";

/** 一覧に出す会話。やり取りの全文は RoomDO が持つ。 */
export interface RoomRow {
  id: string;
  members: RoomPerson[];
  /** まだ答えを待っている。 */
  open: boolean;
  last: RoomLast | null;
}

const ROOMS_SHOWN = 30;

export interface BotOverview {
  bots: BotRow[];
  reviews: BotReview[];
  stopped: boolean;
  /** ほかの Bot に頼む前に、持ち主の許可を求める。 */
  askFirst: boolean;
  /** 新しい順。 */
  rooms: RoomRow[];
}

/** 画面の一覧に要るものを、1回の往復で読む。 */
export async function readBotOverview(db: D1Database, userId: string): Promise<BotOverview> {
  await ensureBotSchema(db);
  const [bots, reviews, settings, rules, rooms] = (await db.batch([
    db.prepare(`SELECT ${BOT_COLUMNS} FROM bots WHERE user_id = ? ORDER BY created_at, rowid`).bind(userId),
    db.prepare(`SELECT ${REVIEW_COLUMNS} FROM bot_reviews WHERE user_id = ? AND ${OPEN} ORDER BY created_at`).bind(userId, applyingBefore(Date.now())),
    db.prepare("SELECT stopped FROM bot_settings WHERE user_id = ?").bind(userId),
    db.prepare("SELECT ask_first FROM bot_rules WHERE user_id = ?").bind(userId),
    db.prepare(`SELECT id, payload FROM bot_rooms WHERE user_id = ? ORDER BY updated_at DESC LIMIT ${ROOMS_SHOWN}`).bind(userId)
  ])) as [D1Result<RawBot>, D1Result<RawReview>, D1Result<{ stopped: number }>, D1Result<{ ask_first: number }>, D1Result<{ id: string; payload: string }>];
  return {
    bots: bots.results.flatMap(rowOf),
    reviews: reviews.results.map(reviewOf),
    stopped: settings.results[0]?.stopped === 1,
    askFirst: rules.results[0]?.ask_first === 1,
    rooms: rooms.results.map((row) => ({ ...(JSON.parse(row.payload) as Omit<RoomRow, "id">), id: row.id }))
  };
}

/** チャットに渡す一覧。 */
export async function readBotBriefs(db: D1Database, userId: string): Promise<BotBrief[]> {
  const { bots, reviews, rooms, stopped } = await readBotOverview(db, userId);
  return bots.map(({ bot, summary }) => ({
    bot,
    wakeAt: summary.wakeAt,
    waiting: reviews.filter((review) => review.botId === bot.id).length,
    last: summary.last?.text ?? null,
    held: stopped,
    talks: rooms.filter((room) => room.last !== null && room.members.some((member) => member.id === bot.id)).slice(0, 2).map((room) => ({ with: room.members.filter((member) => member.id !== bot.id).map((member) => member.name), open: room.open, ...room.last! })),
    ...(reviews.some((review) => review.botId === bot.id && review.payload.kind === "question") ? { question: reviews.find((review) => review.botId === bot.id && review.payload.kind === "question")!.title } : {})
  }));
}

/** サイドバーの一覧と、チャットの @ の候補に出す Bot。 */
export interface BotMark {
  id: string;
  name: string;
  face: BotFace;
  status: BotStatus;
  running: boolean;
  wakeAt: number | null;
  /** 持ち主の確認を待っている件数。 */
  waiting: number;
}

export interface BotMarks {
  bots: BotMark[];
  botsStopped: boolean;
  botAskFirst: boolean;
}

/** どの画面でも使う、Bot の一覧と様子。 */
export async function readBotMarks(db: D1Database, userId: string): Promise<BotMarks> {
  await ensureBotSchema(db);
  const [reviews, rules, bots, settings] = (await db.batch([
    db.prepare(`SELECT bot_id, COUNT(*) AS n FROM bot_reviews WHERE user_id = ? AND ${OPEN} GROUP BY bot_id`).bind(userId, applyingBefore(Date.now())),
    db.prepare("SELECT ask_first FROM bot_rules WHERE user_id = ?").bind(userId),
    db.prepare(`SELECT ${BOT_COLUMNS} FROM bots WHERE user_id = ? ORDER BY created_at, rowid`).bind(userId),
    db.prepare("SELECT stopped FROM bot_settings WHERE user_id = ?").bind(userId)
  ])) as [D1Result<{ bot_id: string; n: number }>, D1Result<{ ask_first: number }>, D1Result<RawBot>, D1Result<{ stopped: number }>];
  const waiting = new Map(reviews.results.map((row) => [row.bot_id, row.n]));
  return {
    bots: bots.results.flatMap(rowOf).map(({ bot, summary }) => ({ id: bot.id, name: bot.config.name, face: bot.config.face, status: bot.status, running: summary.runningSince !== null, wakeAt: summary.wakeAt, waiting: waiting.get(bot.id) ?? 0 })),
    botsStopped: settings.results[0]?.stopped === 1,
    botAskFirst: rules.results[0]?.ask_first === 1
  };
}

export async function readBot(db: D1Database, userId: string, id: string): Promise<BotRow | null> {
  await ensureBotSchema(db);
  const raw = await db.prepare(`SELECT ${BOT_COLUMNS} FROM bots WHERE user_id = ? AND id = ?`).bind(userId, id).first<RawBot>();
  return raw ? rowOf(raw)[0] ?? null : null;
}

/** 行があるか。設定が読めないだけの Bot も、ある。 */
export async function botExists(db: D1Database, userId: string, id: string): Promise<boolean> {
  await ensureBotSchema(db);
  return (await db.prepare("SELECT id FROM bots WHERE user_id = ? AND id = ?").bind(userId, id).first()) !== null;
}

export async function insertBot(db: D1Database, userId: string, id: string, config: BotConfig, now: number): Promise<void> {
  await ensureBotSchema(db);
  const body = JSON.stringify(config);
  await db.batch([
    db
      .prepare("INSERT INTO bots (user_id, id, version, status, config, summary, created_at, updated_at) VALUES (?, ?, 1, 'draft', ?, ?, ?, ?)")
      .bind(userId, id, body, JSON.stringify(EMPTY_SUMMARY), now, now),
    db.prepare("INSERT INTO bot_versions (user_id, bot_id, version, config, at) VALUES (?, ?, 1, ?, ?)").bind(userId, id, body, now)
  ]);
}

/** 設定を変え、版を1つ進める。from の版でなければ変えない（その間にほかで変わった）。 */
export async function updateBotConfig(db: D1Database, userId: string, id: string, from: number, config: BotConfig, now: number): Promise<boolean> {
  await ensureBotSchema(db);
  const body = JSON.stringify(config);
  const changed = await db
    .prepare("UPDATE bots SET config = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND id = ? AND version = ?")
    .bind(body, now, userId, id, from)
    .run();
  if (Number(changed.meta["changes"] ?? 0) === 0) return false;
  await db.prepare("INSERT OR REPLACE INTO bot_versions (user_id, bot_id, version, config, at) VALUES (?, ?, ?, ?, ?)").bind(userId, id, from + 1, body, now).run();
  return true;
}

export async function setBotStatus(db: D1Database, userId: string, id: string, status: BotStatus, now: number): Promise<void> {
  await ensureBotSchema(db);
  await db.prepare("UPDATE bots SET status = ?, updated_at = ? WHERE user_id = ? AND id = ?").bind(status, now, userId, id).run();
}

export async function setBotSummary(db: D1Database, userId: string, id: string, summary: BotSummary): Promise<void> {
  await ensureBotSchema(db);
  await db.prepare("UPDATE bots SET summary = ? WHERE user_id = ? AND id = ?").bind(JSON.stringify(summary), userId, id).run();
}

export async function deleteBot(db: D1Database, userId: string, id: string): Promise<void> {
  await ensureBotSchema(db);
  await db.batch([
    db.prepare("DELETE FROM bots WHERE user_id = ? AND id = ?").bind(userId, id),
    db.prepare("DELETE FROM bot_versions WHERE user_id = ? AND bot_id = ?").bind(userId, id),
    db.prepare("DELETE FROM bot_reviews WHERE user_id = ? AND bot_id = ?").bind(userId, id)
  ]);
}

/**
 * これから走る回の費用を取り置き、ほかの Bot が取り置いている額を返す。
 * 並んで走る回が、それぞれ残りの全部を使えると思わないようにする。取り置いてから読むので、同時に始めても上限を超えない。
 */
export async function reserveYen(db: D1Database, userId: string, id: string, yen: number): Promise<number> {
  await ensureBotSchema(db);
  await db.prepare("UPDATE bots SET reserved_yen = ? WHERE user_id = ? AND id = ?").bind(yen, userId, id).run();
  const row = await db.prepare("SELECT COALESCE(SUM(reserved_yen), 0) AS yen FROM bots WHERE user_id = ? AND id <> ?").bind(userId, id).first<{ yen: number }>();
  return row?.yen ?? 0;
}

export async function releaseYen(db: D1Database, userId: string, id: string): Promise<void> {
  await db.prepare("UPDATE bots SET reserved_yen = 0 WHERE user_id = ? AND id = ?").bind(userId, id).run();
}

export async function reservedYen(db: D1Database, userId: string): Promise<number> {
  await ensureBotSchema(db);
  const row = await db.prepare("SELECT COALESCE(SUM(reserved_yen), 0) AS yen FROM bots WHERE user_id = ?").bind(userId).first<{ yen: number }>();
  return row?.yen ?? 0;
}

export async function insertReview(db: D1Database, userId: string, review: BotReview, proposal?: BotProposal): Promise<void> {
  await ensureBotSchema(db);
  await db
    .prepare("INSERT OR IGNORE INTO bot_reviews (user_id, id, bot_id, kind, status, title, payload, proposal, created_at) VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?)")
    .bind(userId, review.id, review.botId, review.payload.kind, review.title, JSON.stringify(review.payload), proposal ? JSON.stringify(proposal) : null, review.at)
    .run();
}

export async function readOpenReview(db: D1Database, userId: string, id: string): Promise<{ review: BotReview; proposal: BotProposal | null } | null> {
  await ensureBotSchema(db);
  const raw = await db
    .prepare(`SELECT ${REVIEW_COLUMNS}, proposal FROM bot_reviews WHERE user_id = ? AND id = ? AND ${OPEN}`)
    .bind(userId, id, applyingBefore(Date.now()))
    .first<RawReview & { proposal: string | null }>();
  return raw ? { review: reviewOf(raw), proposal: raw.proposal ? (JSON.parse(raw.proposal) as BotProposal) : null } : null;
}

/**
 * 確認待ちを終える。もう終わっていれば false（二度押しで、同じ書き込みを二度当てない）。
 * applying は、承認した提案を当てている途中。当て終えたら finishReview で決める。途中で落ちたら、少しあとに開いたままへ戻る。
 */
export async function closeReview(db: D1Database, userId: string, id: string, status: "approved" | "rejected" | "answered" | "withdrawn" | "applying", now: number): Promise<boolean> {
  await ensureBotSchema(db);
  const changed = await db
    .prepare(`UPDATE bot_reviews SET status = ?, decided_at = ? WHERE user_id = ? AND id = ? AND ${OPEN}`)
    .bind(status, now, userId, id, applyingBefore(now))
    .run();
  return Number(changed.meta["changes"] ?? 0) > 0;
}

/** 当て終えた承認を決める。当てられなかったら rejected、保存に失敗したら open に戻す。 */
export async function finishReview(db: D1Database, userId: string, id: string, status: "approved" | "rejected" | "open"): Promise<void> {
  await db.prepare("UPDATE bot_reviews SET status = ? WHERE user_id = ? AND id = ? AND status = 'applying'").bind(status, userId, id).run();
}

/** Bot の確認待ちを取り下げる。kinds を書けば、その種類だけ。 */
export async function withdrawReviews(db: D1Database, userId: string, botId: string, now: number, kind?: ReviewKind): Promise<void> {
  await ensureBotSchema(db);
  const base = "UPDATE bot_reviews SET status = 'withdrawn', decided_at = ? WHERE user_id = ? AND bot_id = ? AND status = 'open'";
  await (kind ? db.prepare(`${base} AND kind = ?`).bind(now, userId, botId, kind) : db.prepare(base).bind(now, userId, botId)).run();
}

export async function saveRoomRow(db: D1Database, userId: string, room: RoomRow, now: number): Promise<void> {
  await ensureBotSchema(db);
  const { id, ...payload } = room;
  await db
    .prepare("INSERT INTO bot_rooms (user_id, id, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at")
    .bind(userId, id, JSON.stringify(payload), now)
    .run();
}

export async function readRoomRow(db: D1Database, userId: string, id: string): Promise<RoomRow | null> {
  await ensureBotSchema(db);
  const row = await db.prepare("SELECT payload FROM bot_rooms WHERE user_id = ? AND id = ?").bind(userId, id).first<{ payload: string }>();
  return row ? { ...(JSON.parse(row.payload) as Omit<RoomRow, "id">), id } : null;
}

export async function deleteRoomRow(db: D1Database, userId: string, id: string): Promise<void> {
  await ensureBotSchema(db);
  await db.prepare("DELETE FROM bot_rooms WHERE user_id = ? AND id = ?").bind(userId, id).run();
}

export async function readAskFirst(db: D1Database, userId: string): Promise<boolean> {
  await ensureBotSchema(db);
  const row = await db.prepare("SELECT ask_first FROM bot_rules WHERE user_id = ?").bind(userId).first<{ ask_first: number }>();
  return row?.ask_first === 1;
}

export async function setAskFirst(db: D1Database, userId: string, on: boolean): Promise<void> {
  await ensureBotSchema(db);
  await db.prepare("INSERT INTO bot_rules (user_id, ask_first) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET ask_first = excluded.ask_first").bind(userId, on ? 1 : 0).run();
}

/** 自動で動くものを、すべて止めているか。 */
export async function readAllStopped(db: D1Database, userId: string): Promise<boolean> {
  await ensureBotSchema(db);
  const row = await db.prepare("SELECT stopped FROM bot_settings WHERE user_id = ?").bind(userId).first<{ stopped: number }>();
  return row?.stopped === 1;
}

export async function setAllStopped(db: D1Database, userId: string, stopped: boolean): Promise<void> {
  await ensureBotSchema(db);
  await db
    .prepare("INSERT INTO bot_settings (user_id, stopped) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET stopped = excluded.stopped")
    .bind(userId, stopped ? 1 : 0)
    .run();
}

export async function readLastDigest(db: D1Database, userId: string): Promise<number | null> {
  await ensureBotSchema(db);
  const row = await db.prepare("SELECT digest_at FROM bot_settings WHERE user_id = ?").bind(userId).first<{ digest_at: number | null }>();
  return row?.digest_at ?? null;
}

export async function setLastDigest(db: D1Database, userId: string, at: number): Promise<void> {
  await ensureBotSchema(db);
  await db.prepare("INSERT INTO bot_settings (user_id, digest_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET digest_at = excluded.digest_at").bind(userId, at).run();
}
