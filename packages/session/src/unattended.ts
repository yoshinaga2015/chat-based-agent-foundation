// 時計で期限の来た定期実行を回す。無人のターンはワークフローごとのスレッドで、費用の上限の内側だけで走る。
import {
  UNATTENDED_MODEL,
  addSpend,
  costYen,
  deskFireDue,
  domainPack,
  recordWorkflowRun,
  spentDayYen,
  spentMonthYen,
  unattendedCaps,
  type ChatComplete,
  type QueuedAgentTurn,
  type Workflow,
  type WorkflowRun
} from "agent";
import { applySessionOps, draftSpeak, withClockDesk, type Session, type SpeakAdapters, type Thread, type ThreadLine } from "./session";

export interface ClockRun {
  workflowId: string;
  threadId: string;
  at: number;
  yen: number;
  stopped?: WorkflowRun["stopped"];
  /** その回にスレッドへ書いた最後の本文。 */
  reply: string;
  /** その回の調査結果の要約。作れなかった回は無い。費用は yen に含む。 */
  summary?: string;
}

export interface ClockDeps {
  /** UNATTENDED_MODEL を呼ぶ対話。null なら無人のターンは回さず、失敗として記録する。 */
  complete: ChatComplete | null;
  env: Readonly<Record<string, string | undefined>>;
  /** 並んで走っている Bot が取り置いている費用（円）。残りから引く。 */
  reservedYen?: number;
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
  const caps = unattendedCaps(deps.env, next.desk.unattendedCaps);
  const runs: ClockRun[] = [];
  let tokensUsed = 0;
  for (const queued of fired.queued) {
    const workflow = next.desk.workflows.find((item) => item.id === queued.workflowId);
    if (!workflow) continue;
    const mounted = taskThread(next, workflow, now);
    next = mounted.session;
    const remaining = Math.min(
      caps.perRunYen,
      caps.perDayYen - spentDayYen(next.desk.unattendedSpend, now) - (deps.reservedYen ?? 0),
      caps.perMonthYen - spentMonthYen(next.desk.unattendedSpend, now) - (deps.reservedYen ?? 0)
    );
    if (remaining <= 0 || !deps.complete) {
      const stopped = deps.complete ? "no_budget" : "failed";
      const text = stopped === "no_budget"
        ? `費用の上限に届いているため、この回は実行しませんでした（今日 ${yenText(spentDayYen(next.desk.unattendedSpend, now))}円／今月 ${yenText(spentMonthYen(next.desk.unattendedSpend, now))}円）。`
        : "対話モデルに接続できないため、この回は実行しませんでした。";
      next = recordRun(appendLine(next, mounted.threadId, text, now), workflow.id, mounted.threadId, { at: now, yen: 0, stopped });
      runs.push({ workflowId: workflow.id, threadId: mounted.threadId, at: now, yen: 0, stopped, reply: text });
      continue;
    }
    const viewing = next.activeThreadId;
    const before = next.threads.find((thread) => thread.id === mounted.threadId)?.lines.length ?? 0;
    const drafted = await draftSpeak(
      { ...next, activeThreadId: mounted.threadId },
      turnText(workflow, queued),
      now,
      deps.complete,
      [],
      // 無人の回は円の上限だけで止める。利用者の会話のトークンの上限とは分ける（どちらかが使い切っても、もう一方を止めない）。
      { tokensToday: 0, tokenCap: null, unattendedBudgetYen: remaining },
      deps.adapters ?? {}
    );
    tokensUsed += drafted.tokensUsed;
    const yen = drafted.usage ? costYen(UNATTENDED_MODEL, drafted.usage) ?? 0 : 0;
    const stopped: WorkflowRun["stopped"] = drafted.budgetStopped ? "budget" : drafted.timeStopped ? "timeout" : drafted.failed ? "failed" : undefined;
    next = recordRun({ ...applySessionOps(drafted.next, drafted.sessionOps, now), activeThreadId: viewing }, workflow.id, mounted.threadId, {
      at: now,
      yen,
      ...(stopped ? { stopped } : {})
    });
    const lines = drafted.next.threads.find((thread) => thread.id === mounted.threadId)?.lines ?? [];
    const reply = lines.at(-1)?.text ?? "";
    const summarized = stopped === "budget" || stopped === "failed" ? null : await summarizeRun(deps.complete, workflow, lines.slice(before), remaining - yen);
    if (summarized) {
      next = withSummaryYen(next, workflow.id, now, summarized.yen);
      tokensUsed += summarized.tokens;
    }
    runs.push({
      workflowId: workflow.id,
      threadId: mounted.threadId,
      at: now,
      yen: yen + (summarized?.yen ?? 0),
      ...(stopped ? { stopped } : {}),
      reply,
      ...(summarized ? { summary: summarized.text } : {})
    });
  }
  return { session: next, tokensUsed, runs };
}

const SUMMARY_INPUT_MAX = 8000;
const SUMMARY_OUTPUT_MAX = 600;
const SUMMARY_SYSTEM =
  "定期実行の1回分の記録から、持ち主に届く報告メール用の要約を書く。調べて分かった中身（数値、結論、見つけたもの）を3〜5行の日本語で書く。「調べ終えました」のような経過ではなく結果を書く。記録にないことは足さない。結果が記録から読み取れなければ、その旨を1行で書く。前置き、見出し、Markdown 記号は付けない。";

/**
 * その回の記録を UNATTENDED_MODEL に渡して要約を作る。報告メールのための補助で、失敗しても回は落とさない（null）。
 * 費用は呼び出し側で回の費用に足す。残りの予算が尽きていれば呼ばない。
 */
async function summarizeRun(
  complete: ChatComplete,
  workflow: Workflow,
  lines: readonly ThreadLine[],
  remainingYen: number
): Promise<{ text: string; yen: number; tokens: number } | null> {
  if (remainingYen <= 0) return null;
  const record = lines
    .filter((line) => line.role === "assistant")
    .map((line) => [line.text, ...(line.ui ?? []).map((part) => JSON.stringify(part))].filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n");
  if (!record.trim()) return null;
  try {
    const out = await complete({
      messages: [
        { role: "system", content: SUMMARY_SYSTEM },
        { role: "user", content: `定期実行「${workflow.name}」の記録:\n\n${[...record].slice(-SUMMARY_INPUT_MAX).join("")}` }
      ],
      tools: []
    });
    const text = out.content?.trim();
    if (!text) return null;
    return {
      text: [...text].slice(0, SUMMARY_OUTPUT_MAX).join(""),
      yen: out.usage ? costYen(UNATTENDED_MODEL, out.usage) ?? 0 : 0,
      tokens: out.tokens
    };
  } catch {
    return null;
  }
}

/** 要約の費用を、その回の記録と日ごとの記録に足す。 */
function withSummaryYen(session: Session, workflowId: string, at: number, yen: number): Session {
  return {
    ...session,
    desk: {
      ...session.desk,
      unattendedSpend: addSpend(session.desk.unattendedSpend, at, yen),
      workflows: session.desk.workflows.map((item) =>
        item.id === workflowId ? { ...item, runs: (item.runs ?? []).map((run) => (run.at === at ? { ...run, yen: run.yen + yen } : run)) } : item
      )
    }
  };
}

const REPORT_STATUS: Record<NonNullable<WorkflowRun["stopped"]> | "done", string> = {
  done: "完了しました",
  budget: "費用の上限で停止しました",
  timeout: "時間切れで停止しました",
  no_budget: "費用の上限のため実行しませんでした",
  failed: "実行できませんでした"
};

/** 持ち主宛ての報告メール。宛先と差出人は配備のバインディングで決まる。 */
export function clockReportMail(session: Session, run: ClockRun): { subject: string; text: string } {
  const workflow = session.desk.workflows.find((item) => item.id === run.workflowId);
  const name = workflow?.name ?? run.workflowId;
  const status = REPORT_STATUS[run.stopped ?? "done"];
  const spend = session.desk.unattendedSpend;
  const next = workflow?.enabled && workflow.schedule ? `次の実行: ${jstText(workflow.schedule.nextFireAt)}` : "次の実行はありません。";
  return {
    subject: `【fudo】${name}：${status}`,
    text: [
      `定期実行「${name}」の ${jstText(run.at)} の回`,
      "",
      ...(run.summary ? ["調査の要約", run.summary, "", "最後の返答"] : []),
      run.reply,
      "",
      `費用: ${yenText(run.yen)}円（${run.summary ? "要約を含む。" : ""}今日 ${yenText(spentDayYen(spend, run.at))}円／今月 ${yenText(spentMonthYen(spend, run.at))}円）`,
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
      unattendedSpend: addSpend(session.desk.unattendedSpend, run.at, run.yen),
      workflows: session.desk.workflows.map((item) => item.id === workflowId ? recordWorkflowRun({ ...item, threadId }, run) : item)
    }
  };
}

function appendLine(session: Session, threadId: string, text: string, now: number): Session {
  return {
    ...session,
    threads: session.threads.map((thread) =>
      thread.id === threadId ? { ...thread, updatedAt: now, lines: [...thread.lines, { role: "assistant" as const, text, at: now }] } : thread
    )
  };
}

function yenText(yen: number): string {
  return String(Math.round(yen * 10) / 10);
}
