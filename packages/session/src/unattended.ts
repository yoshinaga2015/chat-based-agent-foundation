// 時計で期限の来た定期実行を回す。無人のターンはワークフローごとのスレッドで、費用の上限の内側だけで走る。
import {
  UNATTENDED_MODEL,
  costYen,
  dayYen,
  deskFireDue,
  domainPack,
  monthYen,
  recordWorkflowRun,
  unattendedCaps,
  type ChatComplete,
  type QueuedAgentTurn,
  type Workflow,
  type WorkflowRun
} from "agent";
import { draftSpeak, withClockDesk, type Session, type SpeakAdapters, type SpeakQuota, type Thread } from "./session";

export interface ClockRun {
  workflowId: string;
  threadId: string;
  at: number;
  yen: number;
  stopped?: WorkflowRun["stopped"];
  /** その回にスレッドへ書いた最後の本文。 */
  reply: string;
}

export interface ClockDeps {
  /** UNATTENDED_MODEL を呼ぶ対話。null なら無人のターンは回さず、失敗として記録する。 */
  complete: ChatComplete | null;
  env: Readonly<Record<string, string | undefined>>;
  quota?: SpeakQuota;
  adapters?: SpeakAdapters;
}

export async function runClock(
  session: Session,
  now: number,
  deps: ClockDeps
): Promise<{ session: Session; tokensUsed: number; runs: ClockRun[] }> {
  const desk = domainPack().prepareClock?.(session.desk, now) ?? session.desk;
  const fired = deskFireDue(desk, now);
  let next = withClockDesk(session, fired.desk, now);
  const caps = unattendedCaps(deps.env);
  const runs: ClockRun[] = [];
  let tokensUsed = 0;
  for (const queued of fired.queued) {
    const workflow = next.desk.workflows.find((item) => item.id === queued.workflowId);
    if (!workflow) continue;
    const mounted = taskThread(next, workflow, now);
    next = mounted.session;
    const remaining = Math.min(
      caps.perRunYen,
      caps.perDayYen - dayYen(next.desk.workflows, now),
      caps.perMonthYen - monthYen(next.desk.workflows, now)
    );
    if (remaining <= 0 || !deps.complete) {
      const stopped = deps.complete ? "no_budget" : "failed";
      const text = stopped === "no_budget"
        ? `費用の上限に届いているため、この回は実行しませんでした（今日 ${yenText(dayYen(next.desk.workflows, now))}円／今月 ${yenText(monthYen(next.desk.workflows, now))}円）。`
        : "対話モデルに接続できないため、この回は実行しませんでした。";
      next = recordRun(appendLine(next, mounted.threadId, text, now), workflow.id, mounted.threadId, { at: now, yen: 0, stopped });
      runs.push({ workflowId: workflow.id, threadId: mounted.threadId, at: now, yen: 0, stopped, reply: text });
      continue;
    }
    const viewing = next.activeThreadId;
    const drafted = await draftSpeak(
      { ...next, activeThreadId: mounted.threadId },
      turnText(workflow, queued),
      now,
      deps.complete,
      [],
      { ...deps.quota, unattendedBudgetYen: remaining },
      deps.adapters ?? {}
    );
    tokensUsed += drafted.tokensUsed;
    const yen = drafted.usage ? costYen(UNATTENDED_MODEL, drafted.usage) ?? 0 : 0;
    const stopped: WorkflowRun["stopped"] = drafted.budgetStopped ? "budget" : drafted.timeStopped ? "timeout" : drafted.failed ? "failed" : undefined;
    next = recordRun({ ...drafted.next, activeThreadId: viewing }, workflow.id, mounted.threadId, {
      at: now,
      yen,
      ...(stopped ? { stopped } : {})
    });
    const reply = drafted.next.threads.find((thread) => thread.id === mounted.threadId)?.lines.at(-1)?.text ?? "";
    runs.push({ workflowId: workflow.id, threadId: mounted.threadId, at: now, yen, ...(stopped ? { stopped } : {}), reply });
  }
  return { session: next, tokensUsed, runs };
}

const REPORT_STATUS: Record<NonNullable<WorkflowRun["stopped"]> | "done", string> = {
  done: "終わりました",
  budget: "費用の上限で止めました",
  timeout: "時間の上限で止めました",
  no_budget: "費用の上限のため実行しませんでした",
  failed: "実行できませんでした"
};

/** 持ち主宛ての報告メール。宛先と差出人は配備のバインディングで決まる。 */
export function clockReportMail(session: Session, run: ClockRun): { subject: string; text: string } {
  const workflow = session.desk.workflows.find((item) => item.id === run.workflowId);
  const name = workflow?.name ?? run.workflowId;
  const status = REPORT_STATUS[run.stopped ?? "done"];
  const flows = session.desk.workflows;
  const next = workflow?.enabled && workflow.schedule ? `次の実行: ${jstText(workflow.schedule.nextFireAt)}` : "次の実行はありません。";
  return {
    subject: `【fudo】${name}：${status}`,
    text: [
      `定期実行「${name}」の ${jstText(run.at)} の回`,
      "",
      run.reply,
      "",
      `費用: ${yenText(run.yen)}円（今日 ${yenText(dayYen(flows, run.at))}円／今月 ${yenText(monthYen(flows, run.at))}円）`,
      next
    ].join("\n")
  };
}

/** 報告メールの結果を、その回の記録に足す。 */
export function markRunMail(session: Session, workflowId: string, at: number, mail: "sent" | "failed"): Session {
  return {
    ...session,
    desk: {
      ...session.desk,
      workflows: session.desk.workflows.map((item) =>
        item.id === workflowId ? { ...item, runs: (item.runs ?? []).map((run) => (run.at === at ? { ...run, mail } : run)) } : item
      )
    }
  };
}

function jstText(at: number): string {
  const date = new Date(at + 9 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function turnText(workflow: Workflow, queued: QueuedAgentTurn): string {
  return [
    `定期実行「${workflow.name}」の回です。スキル「${queued.skill}」を activate_skill で開き、次の頼みごとを行ってください。`,
    "利用者はいません。質問や選択肢の提示はしないでください。終えられないときは、足りないものを1行で書いて終えてください。",
    "",
    queued.prompt
  ].join("\n");
}

/** ワークフローのスレッド。なければ作り、名前を固定してモデルを無人のモデルにする。 */
function taskThread(session: Session, workflow: Workflow, now: number): { session: Session; threadId: string } {
  const existing = workflow.threadId ? session.threads.find((thread) => thread.id === workflow.threadId) : undefined;
  if (existing) return { session, threadId: existing.id };
  const id = `t${session.seq + 1}`;
  const thread: Thread = { id, title: workflow.name, titleLocked: true, updatedAt: now, lines: [], model: UNATTENDED_MODEL };
  return {
    session: {
      ...session,
      seq: session.seq + 1,
      threads: [...session.threads, thread],
      desk: { ...session.desk, workflows: session.desk.workflows.map((item) => item.id === workflow.id ? { ...item, threadId: id } : item) }
    },
    threadId: id
  };
}

function recordRun(session: Session, workflowId: string, threadId: string, run: WorkflowRun): Session {
  return {
    ...session,
    desk: {
      ...session.desk,
      workflows: session.desk.workflows.map((item) => item.id === workflowId ? recordWorkflowRun({ ...item, threadId }, run) : item)
    }
  };
}

function appendLine(session: Session, threadId: string, text: string, now: number): Session {
  return {
    ...session,
    threads: session.threads.map((thread) =>
      thread.id === threadId ? { ...thread, updatedAt: now, lines: [...thread.lines, { role: "assistant" as const, text }] } : thread
    )
  };
}

function yenText(yen: number): string {
  return String(Math.round(yen * 10) / 10);
}
