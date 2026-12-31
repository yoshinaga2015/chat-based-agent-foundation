import { WorkerEntrypoint } from "cloudflare:workers";
import { UNATTENDED_MODEL, addSpend, aiChat, checkPages, installedAi, openTasks, productBrowserFetch, spentDayYen, spentMonthYen, unattendedCaps, type UnattendedCaps, type UnattendedSpend } from "agent";
import { mergeCommit, runBot, settleDeskHitl, type Session } from "session";
import type { BotRunJob, BotRunReport } from "./bot-do";
import { openReviewsOf, readBot, reserveYen } from "./bot-store";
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
    const job = (await request.json()) as BotRunJob;
    return Response.json(await runBotJob(env, job));
  }
}

type RanReport = Extract<BotRunReport, { kind: "ran" }>;

function report(end: RanReport["end"], summary: string): RanReport {
  return { kind: "ran", end, summary, yen: 0, steps: [], sources: [], notify: false, proposal: null };
}

export async function runBotJob(env: Env, job: BotRunJob): Promise<BotRunReport> {
  const row = await readBot(env.DB, STUB_USER_ID, job.botId);
  // 始める間際に、設定が変わったか止められた。
  if (!row || row.bot.version !== job.version || (job.trigger !== "trial" && row.bot.status !== "active")) return { kind: "stopped", yen: 0 };
  const ai = installedAi();
  if (!ai) return report({ outcome: null, stopped: "failed" }, "対話モデルに接続できないため、動きませんでした。");
  const { config } = row.bot;
  const pages = config.pages.length > 0 ? await checkPages(config.pages, job.pages, productBrowserFetch(process.env), process.env) : null;
  // 時刻が来ただけで、新しい出来事も残りの仕事もなく、見張っているページも同じなら、モデルを呼ばない。
  const idle = (job.trigger === "schedule" || job.trigger === "self") && job.state.inbox.length === 0 && openTasks(job.state.tasks).length === 0;
  if (pages && idle && pages.failed.length === config.pages.length) return report({ outcome: null, stopped: "failed" }, `見張っているページを読めませんでした（${pages.failed.join("、")}）。`);
  if (pages && idle && pages.notes.length === 0) return { ...report({ outcome: "no_change" }, "見張っているページは変わっていませんでした。"), pages: pages.marks };

  // 上限を読み、取り置いてから、使った額を読み直す。取り置く前に終わった回の費用を見落とさないため。
  const caps = unattendedCaps(process.env, (await loadFullSession(env)).desk.unattendedCaps);
  const others = await reserveYen(env.DB, STUB_USER_ID, job.botId, caps.perRunYen);
  const base = settleDeskHitl(await loadFullSession(env), job.at);
  const budget = botRunBudget(caps, base.desk.unattendedSpend, { monthYen: job.monthYen, capYen: config.monthYen }, others, job.at);
  if (!budget.ok) return report({ outcome: null, stopped: budget.until }, "");

  const waiting = await openReviewsOf(env.DB, STUB_USER_ID, job.botId);
  const stub = env.BOT.get(env.BOT.idFromName(job.botId));
  const wanted = async () => ((await stub.fetch(`https://bot/wanted?run=${encodeURIComponent(job.runId)}`).then((response) => response.json())) as { wanted?: boolean }).wanted === true;
  const browserSession = botBrowserSession(env, job.botId);
  const out = await runBot(
    base,
    {
      bot: row.bot,
      state: job.state,
      recent: job.recent,
      waiting: waiting.filter((review) => review.payload.kind === "proposal").map((review) => review.title),
      trial: job.trigger === "trial",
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
  const { kind, end, summary, yen, steps, sources, notify, proposal } = out;
  // 失敗した回では、ページの変化を読めていないかもしれないので、比べる元を進めない。
  return { kind, end, summary, yen, steps, sources, notify, proposal, ...(pages && end.stopped === undefined ? { pages: pages.marks } : {}) };
}

/** 回の間にほかが保存した記録と併合して保存する。費用は、日ごとの記録に足す。 */
async function saveRun(env: Env, botId: string, base: Session, ran: Session, yen: number, at: number): Promise<void> {
  if (ran === base && yen === 0) return;
  const spent: Session = { ...ran, desk: { ...ran.desk, unattendedSpend: addSpend(ran.desk.unattendedSpend, at, yen) } };
  const latest = await loadFullSession(env);
  await commitSession(env, mergeCommit(base, spent, latest), latest, { botId });
}
