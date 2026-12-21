// 壁時計。cron（5 分ごと）と /api/clock（試験の時刻送り）が同じ処理を通る。
import { purgeShares } from "./share";
import { UNATTENDED_MODEL, aiChat, domainPack, gmailCredentials, gmailSend, installedAi, mergeWorkflowBookkeeping, resolveDailyTokenCap } from "agent";
import { clockReportMail, markRunMail, merge3, mergeSpeakCommit, runClock, type ClockRun, type Session } from "session";
import { STUB_USER_ID } from "./constants";
import { applyAi, applyProcessEnv } from "./env";
import { productBrowserSessionFromWorker } from "./browser-act-do";
import { domainDocumentStore } from "./documents";
import { activeSpeakRun, commitSession, loadFullSession } from "./store";
import { advanceJobs } from "./jobRunners";
import { addTokens, loadTokensToday } from "./usage";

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
  if (await activeSpeakRun(env)) return { kind: "busy" };
  const loaded = await loadFullSession(env);
  const desk = domainPack().prepareClock?.(loaded.desk, now) ?? loaded.desk;
  // 端末を閉じていても、時間のかかる仕事の走らせ先の時間切れをここで次へ回す。
  const session = await advanceJobs(env, desk === loaded.desk ? loaded : { ...loaded, desk }, now);
  const committed = loaded;
  const due = session.desk.workflows.some((workflow) => workflow.enabled && workflow.schedule && now >= workflow.schedule.nextFireAt);
  if (!due) {
    if (session !== committed) return { kind: "idle", session: await commitSession(env, session, loaded) };
    return { kind: "idle", session };
  }
  const ai = installedAi();
  const tokensToday = await loadTokensToday(env.DB, STUB_USER_ID);
  const out = await runClock(session, now, {
    complete: ai ? aiChat({ model: UNATTENDED_MODEL, ai }) : null,
    env: process.env,
    quota: { tokensToday, tokenCap: resolveDailyTokenCap(process.env) },
    adapters: {
      browserSession: productBrowserSessionFromWorker(env),
      documentStore: domainDocumentStore(env)
    }
  });
  const reported = await sendReports(env, out.session, out.runs);
  const latest = await loadFullSession(env);
  // 同期の段の投稿は表示中のスレッドに、無人のターンはワークフローのスレッドに書かれる。
  const threadIds = [...new Set([committed.activeThreadId, ...out.runs.map((run) => run.threadId)])]
    .filter((id): id is string => id !== null && out.session.threads.some((thread) => thread.id === id));
  // 回している間にほかが保存した記録を、回し始めたときの状態で上書きしない。
  const mergedDesk = merge3(committed.desk, reported.desk, latest.desk);
  const base: Session = {
    ...latest,
    desk: { ...mergedDesk, workflows: mergeWorkflowBookkeeping(mergedDesk.workflows, latest.desk.workflows) }
  };
  const merged = await commitSession(env, threadIds.reduce((acc, threadId) => mergeSpeakCommit(acc, reported, threadId, committed), base), latest);
  if (out.tokensUsed > 0) await addTokens(env.DB, STUB_USER_ID, out.tokensUsed);
  return { kind: "ran", session: merged, runs: out.runs };
}

/**
 * 各回の報告を、持ち主の Gmail から持ち主へ 1 通ずつ送る。宛先は FUDO_OWNER_EMAIL だけで、外の相手には使わない。
 * 送る設定がない配備では送らず、記録にも残さない（能力ペインに足りない設定が出る）。
 */
async function sendReports(env: Env, session: Session, runs: readonly ClockRun[]): Promise<Session> {
  const credentials = gmailCredentials({
    FUDO_GMAIL_CLIENT_ID: env.FUDO_GMAIL_CLIENT_ID,
    FUDO_GMAIL_CLIENT_SECRET: env.FUDO_GMAIL_CLIENT_SECRET,
    FUDO_GMAIL_REFRESH_TOKEN: env.FUDO_GMAIL_REFRESH_TOKEN
  });
  const owner = env.FUDO_OWNER_EMAIL?.trim();
  if (!credentials || !owner) return session;
  let next = session;
  for (const run of runs) {
    const mail = clockReportMail(next, run);
    try {
      await gmailSend(credentials, { from: owner, to: owner, subject: mail.subject, text: mail.text });
      next = markRunMail(next, run.workflowId, run.at, "sent");
    } catch (error) {
      console.error("[fudo] report mail failed", error);
      next = markRunMail(next, run.workflowId, run.at, "failed");
    }
  }
  return next;
}
