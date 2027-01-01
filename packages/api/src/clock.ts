// 壁時計。cron（5 分ごと）と /api/clock（試験の時刻送り）が同じ処理を通る。
import { purgeShares } from "./share";
import { UNATTENDED_MODEL, aiChat, domainPack, installedAi, mergeWorkflowBookkeeping, spentDayYen, spentMonthYen, unattendedCaps } from "agent";
import { ownerMailer, sendDigest } from "./bot-mail";
import { clockReportMail, markRunMail, mergeDesk, mergeSpeakCommit, runClock, type ClockRun, type Session } from "session";
import { STUB_USER_ID } from "./constants";
import { applyAi, applyProcessEnv } from "./env";
import { productBrowserSessionFromWorker } from "./browser-act-do";
import { domainDocumentStore } from "./documents";
import { pokeBots } from "./bot-watch";
import { readAllStopped, reservedYen } from "./bot-store";
import { activeSpeakRun, commitSession, loadFullSession } from "./store";
import { advanceJobs } from "./jobRunners";

export type ClockTick =
  | { kind: "ran"; session: Session; runs: ClockRun[] }
  | { kind: "idle"; session: Session }
  | { kind: "busy" };

/** 利用者のターンが走っている間は回さない。周期は進めず、次の刻みでやり直す。 */
export async function tickClock(env: Env, now: number): Promise<ClockTick> {
  applyProcessEnv(env);
  applyAi(env);
  // 期限の切れた共有リンクの写しを消す（返答が走っていても消してよい）。
  await purgeShares(env.DB, now).catch((error: unknown) => {
    console.warn(`share purge failed: ${error instanceof Error ? error.message : "error"}`);
  });
  // Bot は自分の予約実行で動く。ここは、予約が消えたり、途中で落ちたりした Bot を起こし直すだけ。
  await pokeBots(env, now).catch((error: unknown) => {
    console.warn(`bot watch failed: ${error instanceof Error ? error.message : "error"}`);
  });
  await sendDigest(env, now).catch((error: unknown) => {
    console.warn(`bot digest failed: ${error instanceof Error ? error.message : "error"}`);
  });
  if (await activeSpeakRun(env)) return { kind: "busy" };
  const loaded = await loadFullSession(env);
  const desk = domainPack().prepareClock?.(loaded.desk, now) ?? loaded.desk;
  // 端末を閉じていても、時間のかかる仕事の走らせ先の時間切れをここで次へ回す。
  const session = await advanceJobs(env, desk === loaded.desk ? loaded : { ...loaded, desk }, now);
  const committed = loaded;
  const due = session.desk.workflows.some((workflow) => workflow.enabled && workflow.schedule && now >= workflow.schedule.nextFireAt);
  if (!due || (await readAllStopped(env.DB, STUB_USER_ID))) {
    if (session !== committed) return { kind: "idle", session: await commitSession(env, session, loaded) };
    return { kind: "idle", session };
  }
  // 残りの費用を Bot が取り置いている間は、飛ばさずに次の刻みで動かす。飛ばすと、次の予定まで動かない。
  const reserved = await reservedYen(env.DB, STUB_USER_ID);
  const caps = unattendedCaps(process.env, session.desk.unattendedCaps);
  const left = Math.min(caps.perDayYen - spentDayYen(session.desk.unattendedSpend, now), caps.perMonthYen - spentMonthYen(session.desk.unattendedSpend, now));
  if (left > 0 && left <= reserved) return { kind: "idle", session: session === committed ? session : await commitSession(env, session, loaded) };
  const ai = installedAi();
  const out = await runClock(session, now, {
    complete: ai ? aiChat({ model: UNATTENDED_MODEL, ai }) : null,
    env: process.env,
    reservedYen: reserved,
    adapters: {
      browserSession: productBrowserSessionFromWorker(env),
      documentStore: domainDocumentStore(env)
    }
  });
  const reported = await sendReports(env, out.session, out.runs);
  const latest = await loadFullSession(env);
  // 同期の段の投稿は表示中のスレッドに、無人のターンはワークフローのスレッドに書かれる。
  // 何も開いていないときの投稿は、回している間に作った会話（out 側の今の会話）に入る。
  const threadIds = [...new Set([committed.activeThreadId, out.session.activeThreadId, ...out.runs.map((run) => run.threadId)])]
    .filter((id): id is string => id !== null && out.session.threads.some((thread) => thread.id === id));
  // 回している間にほかが保存した記録を、回し始めたときの状態で上書きしない。
  const mergedDesk = mergeDesk(committed.desk, reported.desk, latest.desk);
  const base: Session = {
    ...latest,
    desk: { ...mergedDesk, workflows: mergeWorkflowBookkeeping(mergedDesk.workflows, latest.desk.workflows) }
  };
  const merged = await commitSession(env, threadIds.reduce((acc, threadId) => mergeSpeakCommit(acc, reported, threadId, committed), base), latest);
  return { kind: "ran", session: merged, runs: out.runs };
}

/**
 * 各回の報告を、持ち主の Gmail から持ち主へ 1 通ずつ送る。宛先は FUDO_OWNER_EMAIL だけで、外の相手には使わない。
 * 送る設定がない配備では送らず、記録にも残さない（能力ペインに足りない設定が出る）。
 */
async function sendReports(env: Env, session: Session, runs: readonly ClockRun[]): Promise<Session> {
  const send = ownerMailer(env);
  if (!send) return session;
  let next = session;
  for (const run of runs) {
    const mail = clockReportMail(next, run);
    try {
      await send(mail.subject, mail.text);
      next = markRunMail(next, run.workflowId, run.at, "sent");
    } catch (error) {
      console.error("[fudo] report mail failed", error);
      next = markRunMail(next, run.workflowId, run.at, "failed");
    }
  }
  return next;
}
