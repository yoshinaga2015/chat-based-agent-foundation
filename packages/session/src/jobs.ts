/**
 * パックの時間のかかる仕事を、外の走らせ先に順に頼む。
 * 走らせ先は先頭から試し、頼めなかったか、頼んでから時間切れになったら次へ回す。どこも使えなければ "browser" にし、
 * 画面が開いたときにブラウザで走らせる。結果は走らせ先が /api/pack-job/result へ返し、settlePackJob で状態に当てる。
 * どこに頼んだかは、パックの仕事の状態に書く（noteJobRun）。殻のセッションの形は変えない。
 */
import { domainPack, type DomainJob, type DomainJobRequest, type DomainJobResult } from "agent";
import type { Session } from "./session";

/** 最後の砦。画面が開いたときにブラウザで走らせる。 */
export const BROWSER_JOB_RUNNER = "browser";

export interface JobRunner {
  name: string;
  /** 頼んでから、結果が来ないと見なすまでの時間。 */
  timeoutMs: number;
  /** 頼む。頼めなければ例外にする（次の走らせ先へ回す）。 */
  dispatch(request: DomainJobRequest): Promise<void>;
}

export function packJob(kind: string): DomainJob | undefined {
  return domainPack().jobs?.find((job) => job.kind === kind);
}

function withDomain(session: Session, domain: unknown): Session {
  return domain === session.desk.domain ? session : { ...session, desk: { ...session.desk, domain } };
}

/** 待っている仕事を、走らせ先に頼むか次へ回す。変えなければ同じセッションを返す。保存は呼び出し側が行う。 */
export async function advancePackJobs(session: Session, runners: readonly JobRunner[], now: number): Promise<Session> {
  const pack = domainPack();
  if (!pack.pendingJobs || !pack.noteJobRun) return session;
  let domain = session.desk.domain;
  for (const request of pack.pendingJobs(domain)) {
    if (!packJob(request.kind)) continue;
    const current = request.run ? runners.findIndex((runner) => runner.name === request.run!.runner) : -1;
    // 頼んだ走らせ先が待ち時間の内か、ブラウザに回したあとなら、そのまま待つ。
    if (request.run && (current < 0 || now - request.run.at < runners[current]!.timeoutMs)) continue;
    let assigned = BROWSER_JOB_RUNNER;
    for (const runner of runners.slice(current + 1)) {
      try {
        await runner.dispatch(request);
        assigned = runner.name;
        break;
      } catch (error) {
        console.error("[fudo] job dispatch failed", runner.name, error instanceof Error ? error.message : "unknown");
      }
    }
    domain = pack.noteJobRun(domain, request.id, { runner: assigned, at: now });
  }
  return withDomain(session, domain);
}

/** 走らせ先が返した結果を当てる。待っていない仕事の結果なら、同じセッションを返す。 */
export function settlePackJob(session: Session, id: string, result: DomainJobResult): Session {
  const pack = domainPack();
  if (!pack.settleJob) return session;
  return withDomain(session, pack.settleJob(session.desk.domain, id, result));
}

/** 結果の形を確かめる。外から届く値なので、読めなければ null。 */
export function jobResultOf(raw: unknown): { id: string; result: DomainJobResult } | null {
  if (!raw || typeof raw !== "object") return null;
  const { id, result } = raw as { id?: unknown; result?: unknown };
  if (typeof id !== "string" || !id || !result || typeof result !== "object") return null;
  const row = result as { ok?: unknown; output?: unknown; error?: unknown };
  if (row.ok === true && row.output && typeof row.output === "object" && !Array.isArray(row.output)) {
    return { id, result: { ok: true, output: row.output as Record<string, unknown> } };
  }
  if (row.ok === false) return { id, result: { ok: false, error: typeof row.error === "string" ? row.error.slice(0, 500) : "failed" } };
  return null;
}

/** 仕事を手順の順に走らせる。外の走らせ先とブラウザが使う。 */
export async function runJobSteps(job: DomainJob, input: unknown): Promise<DomainJobResult> {
  const output: Record<string, unknown> = {};
  try {
    for (const step of job.steps(input)) {
      output[step] = await job.runStep(input, step);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { ok: true, output };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
