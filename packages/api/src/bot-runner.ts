import { WorkerEntrypoint } from "cloudflare:workers";
import { type BotState, type BotTalk, type RoomAnswer, UNATTENDED_MODEL, addSpend, costYen, roomNote, type BotPeer, type TokenUsage, aiChat, checkPages, installedAi, openTasks, productBrowserFetch, spentDayYen, spentMonthYen, unattendedCaps, type UnattendedCaps, type UnattendedSpend } from "agent";
import { mergeCommit, runBot, settleDeskHitl, type Session } from "session";
import type { BotPast, BotRunJob, BotRunReport } from "./bot-do";
import { readBotOverview, reservedYen, reserveYen, type BotRow, type BotReview } from "./bot-store";
import { botBrowserSession } from "./browser-act-do";
import { STUB_USER_ID } from "./constants";
import { applyAi, applyProcessEnv } from "./env";
import { commitSession, loadFullSession } from "./store";

/** これより少ない残りでは、1手も進まずに費用だけを使うので、動かさない（円）。 */
export const BOT_MIN_RUN_YEN = 1;

/** この回に使える額。足りなければ、いつまで待つかを返す。others はほかの Bot が取り置いている額。 */
export function botRunBudget(
  caps: UnattendedCaps,
  spend: UnattendedSpend,
  own: { monthYen: number; capYen: number },
  others: number,
  now: number
): { ok: true; yen: number } | { ok: false; until: "no_budget_day" | "no_budget_month" | "busy" } {
  const month = caps.perMonthYen - spentMonthYen(spend, now);
  const mine = own.capYen - own.monthYen;
  if (Math.min(month, mine) < BOT_MIN_RUN_YEN) return { ok: false, until: "no_budget_month" };
  const day = caps.perDayYen - spentDayYen(spend, now);
  if (Math.min(day, caps.perRunYen) < BOT_MIN_RUN_YEN) return { ok: false, until: "no_budget_day" };
  // 取り置きは、その回が終われば戻る。使い切ったのとは分け、少し待つだけにする。
  const free = Math.min(day, month) - others;
  if (free < BOT_MIN_RUN_YEN) return { ok: false, until: "busy" };
  return { ok: true, yen: Math.min(caps.perRunYen, free, mine) };
}

/**
 * Bot の1回分の走らせ先。BotDO の予約実行が呼ぶ。外からは呼べない（index の公開の入口ではなく、BotDO の ctx.exports からだけ呼ばれる）。
 * 記録を読み、1手進め、ほかの保存と併合して保存し、結果を返す。
 */
export class BotRunner extends WorkerEntrypoint {
  async fetch(request: Request): Promise<Response> {
    const env = this.env as Env;
    applyProcessEnv(env);
    applyAi(env);
    if (new URL(request.url).pathname === "/note") return Response.json(await runRoomNote(env, (await request.json()) as RoomNoteJob));
    if (new URL(request.url).pathname === "/quick") return Response.json(await runQuickTalk(env, (await request.json()) as QuickJob));
    const job = (await request.json()) as BotRunJob;
    return Response.json(await runBotJob(env, job));
  }
}

type RanReport = Extract<BotRunReport, { kind: "ran" }>;

function report(end: RanReport["end"], summary: string): RanReport {
  return { kind: "ran", end, summary, yen: 0, steps: [], sources: [], notify: false, proposal: null, ask: null, sites: [], answer: null };
}

/** 頼めるのは、動いている Bot だけ。話しかけられた回では、頼んできた側には頼み返せない。 */
function peersOf(bots: readonly BotRow[], botId: string, talk: BotTalk | undefined): BotPeer[] {
  return bots.filter(({ bot }) => bot.status === "active" && bot.id !== botId && !talk?.chain.includes(bot.id)).map(({ bot }) => ({ id: bot.id, name: bot.config.name, purpose: bot.config.purpose }));
}

const waitingTitles = (reviews: readonly BotReview[], botId: string): string[] =>
  reviews.filter((review) => review.botId === botId && (review.payload.kind === "proposal" || review.payload.kind === "talk")).map((review) => review.title);

export async function runBotJob(env: Env, job: BotRunJob): Promise<BotRunReport> {
  const { bots, reviews, askFirst } = await readBotOverview(env.DB, STUB_USER_ID);
  const row = bots.find((item) => item.bot.id === job.botId);
  // 始める間際に、設定が変わったか止められた。
  if (!row || row.bot.version !== job.version || row.bot.status !== "active") return { kind: "stopped", yen: 0 };
  const ai = installedAi();
  if (!ai) return report({ outcome: null, stopped: "failed" }, "対話モデルに接続できないため、動きませんでした。");
  const { config } = row.bot;
  const { talk } = job;
  const pages = config.pages.length > 0 && !talk ? await checkPages(config.pages, job.pages, productBrowserFetch(process.env), process.env) : null;
  // 時刻が来ただけで、新しい出来事も残りの仕事もなく、見張っているページも同じなら、モデルを呼ばない。
  const idle = (job.trigger === "schedule" || job.trigger === "self") && job.state.inbox.length === 0 && openTasks(job.state.tasks).length === 0;
  if (pages && idle && pages.failed.length === config.pages.length) return report({ outcome: null, stopped: "failed" }, `見張っているページを読めませんでした（${pages.failed.join("、")}）。`);
  if (pages && idle && pages.notes.length === 0) return { ...report({ outcome: "no_change" }, "見張っているページは変わっていませんでした。"), pages: pages.marks };

  // 上限を読み、取り置いてから、使った額を読み直す。取り置く前に終わった回の費用を見落とさないため。
  const caps = unattendedCaps(process.env, (await loadFullSession(env)).desk.unattendedCaps);
  const perRunYen = Math.min(caps.perRunYen, talk?.capYen ?? caps.perRunYen);
  const others = await reserveYen(env.DB, STUB_USER_ID, job.botId, perRunYen);
  const base = settleDeskHitl(await loadFullSession(env), job.at);
  const budget = botRunBudget({ ...caps, perRunYen }, base.desk.unattendedSpend, { monthYen: job.monthYen, capYen: config.monthYen }, others, job.at);
  if (!budget.ok) return report({ outcome: null, stopped: budget.until }, "");

  const stub = env.BOT.get(env.BOT.idFromName(job.botId));
  const wanted = async () => ((await stub.fetch(`https://bot/wanted?run=${encodeURIComponent(job.runId)}`).then((response) => response.json())) as { wanted?: boolean }).wanted === true;
  const browserSession = botBrowserSession(env, job.botId);
  const out = await runBot(
    base,
    {
      bot: row.bot,
      state: job.state,
      recent: job.recent,
      waiting: waitingTitles(reviews, job.botId),
      peers: job.canAsk ? peersOf(bots, job.botId, talk) : [],
      askFirst,
      ...(talk ? { talk } : {}),
      knownUrls: job.knownUrls,
      ...(pages ? { pageNotes: pages.notes } : {}),
      now: job.at
    },
    budget.yen,
    { complete: aiChat({ model: UNATTENDED_MODEL, ai }), wanted, ...(browserSession ? { adapters: { browserSession } } : {}) }
  );
  let keep = false;
  try {
    // 走っている間に持ち主が止めたか設定を変えたら、書き込みは当てない。使った費用だけを残す。
    keep = out.kind === "ran" && (await wanted());
    await saveRun(env, job.botId, base, keep && out.kind === "ran" ? out.session : base, out.yen, job.at);
  } catch (error) {
    console.error("[fudo] bot run save failed", job.botId, error instanceof Error ? error.message.slice(0, 300) : "unknown");
    return { ...report({ outcome: null, stopped: "failed" }, "結果を保存できませんでした。"), yen: out.yen };
  }
  if (out.kind === "stopped" || !keep) return { kind: "stopped", yen: out.yen };
  const { kind, end, summary, yen, steps, sources, notify, proposal, ask, sites, answer } = out;
  // 失敗した回では、ページの変化を読めていないかもしれないので、比べる元を進めない。
  return { kind, end, summary, yen, steps, sources, notify, proposal, ask, sites, answer, ...(pages && end.stopped === undefined ? { pages: pages.marks } : {}) };
}

const NOTE_TOKENS = 700;
/** 最初の一手が、これより長くかかるなら、作業に回す。 */
const QUICK_WAIT_MS = 12_000;

export interface QuickJob {
  bot: string;
  talk: BotTalk;
  at: number;
}

/** answer が null なら、作業として答える。 */
export interface QuickReport {
  answer: Pick<RoomAnswer, "kind" | "text"> | null;
  outside: boolean;
  yen: number;
}

/**
 * 声をかけられた Bot に、作業の順番を待たずに答えさせてみる。指示とツールは、ふつうの回と同じ。
 * 速いのは、最初の一手を考え込ませずに決めさせるから。記録を読んだあとは、数え間違えないよう考えさせる。
 * 書く、外を読む、ほかの Bot に頼む、のどれかを Bot が選んだら、何もせずに作業へ回す。何も変えないので、作業中の回と並んで動いてもぶつからない。
 */
export async function runQuickTalk(env: Env, job: QuickJob): Promise<QuickReport> {
  const none = { answer: null, outside: false, yen: 0 };
  const ai = installedAi();
  if (!ai) return none;
  const [{ bots, reviews, askFirst }, past, loaded] = await Promise.all([
    readBotOverview(env.DB, STUB_USER_ID),
    env.BOT.get(env.BOT.idFromName(job.bot)).fetch("https://bot/brief").then(async (response) => (await response.json()) as BotPast & { state: BotState }),
    loadFullSession(env)
  ]);
  const bot = bots.find((row) => row.bot.id === job.bot)?.bot;
  if (!bot || bot.status !== "active") return none;
  const caps = unattendedCaps(process.env, loaded.desk.unattendedCaps);
  const perRunYen = Math.min(caps.perRunYen, job.talk.capYen);
  // 残りがなければ、ふつうの回が、そのことを答える。
  const budget = botRunBudget({ ...caps, perRunYen }, loaded.desk.unattendedSpend, { monthYen: past.monthYen, capYen: bot.config.monthYen }, await reservedYen(env.DB, STUB_USER_ID), job.at);
  if (!budget.ok) return none;
  const base = settleDeskHitl(loaded, job.at);
  const fast = aiChat({ model: UNATTENDED_MODEL, ai, think: false });
  const out = await runBot(
    base,
    {
      bot,
      state: past.state,
      recent: past.recent,
      waiting: waitingTitles(reviews, job.bot),
      peers: job.talk.canAsk ? peersOf(bots, job.bot, job.talk) : [],
      askFirst,
      talk: job.talk,
      knownUrls: past.knownUrls,
      now: job.at
    },
    budget.yen,
    {
      complete: aiChat({ model: UNATTENDED_MODEL, ai }),
      quick: (request) => Promise.race([fast(request), new Promise<null>((resolve) => setTimeout(() => resolve(null), QUICK_WAIT_MS))])
    }
  );
  await saveRun(env, job.bot, base, base, out.yen, job.at);
  return out.kind === "ran" ? { answer: out.answer, outside: out.end.outside === true, yen: out.yen } : { ...none, yen: out.yen };
}

export interface RoomNoteJob {
  messages: { role: "system" | "user"; content: string }[];
  at: number;
}

export interface RoomNoteReport {
  summary: string | null;
  yen: number;
}

/** 進行役のまとめ。費用は、Bot の回と同じ上限から引く。残りがなければ、まとめない。 */
export async function runRoomNote(env: Env, job: RoomNoteJob): Promise<RoomNoteReport> {
  const none = { summary: null, yen: 0 };
  const ai = installedAi();
  if (!ai) return none;
  const base = await loadFullSession(env);
  const caps = unattendedCaps(process.env, base.desk.unattendedCaps);
  const budget = botRunBudget(caps, base.desk.unattendedSpend, { monthYen: 0, capYen: Number.POSITIVE_INFINITY }, await reservedYen(env.DB, STUB_USER_ID), job.at);
  if (!budget.ok) return none;
  const chat = aiChat({ model: UNATTENDED_MODEL, ai, brief: NOTE_TOKENS, think: false });
  let usage: TokenUsage = { input: 0, output: 0 };
  const summary = await roomNote(async (request) => {
    const out = await chat(request);
    usage = out.usage ?? { input: 0, output: Math.max(0, out.tokens ?? 0) };
    return out;
  }, job.messages);
  const yen = costYen(UNATTENDED_MODEL, usage) ?? 0;
  const latest = await loadFullSession(env);
  await commitSession(env, { ...latest, desk: { ...latest.desk, unattendedSpend: addSpend(latest.desk.unattendedSpend, job.at, yen) } }, latest);
  return { summary, yen };
}

/** 回の間にほかが保存した記録と併合して保存する。費用は、日ごとの記録に足す。 */
async function saveRun(env: Env, botId: string, base: Session, ran: Session, yen: number, at: number): Promise<void> {
  if (ran === base && yen === 0) return;
  const spent: Session = { ...ran, desk: { ...ran.desk, unattendedSpend: addSpend(ran.desk.unattendedSpend, at, yen) } };
  const latest = await loadFullSession(env);
  await commitSession(env, mergeCommit(base, spent, latest), latest, { botId });
}
