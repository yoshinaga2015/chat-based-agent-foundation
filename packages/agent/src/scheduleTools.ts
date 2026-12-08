// 定期実行の登録と再開は承認を通す。一時停止は即時。
import { saveSchedule, type Schedule } from "./clock";
import { domainPack } from "./domain";
import { unattendedCaps, type UnattendedCaps } from "./pricing";
import type { Registries } from "./registry";
import { AGENT_TURN_PROMPT_MAX, saveWorkflow, workflowEnded, type Workflow } from "./workflow";

export interface PendingWorkflow {
  op: "create" | "resume";
  workflow: Workflow;
}

export interface ScheduleState {
  planPending: boolean;
  registries: Registries;
  skillNames: ReadonlySet<string>;
  now: number;
}

export interface ScheduleDraft {
  workflows: Workflow[];
  planText: string | null;
  pendingDelete: unknown;
  pendingMcp: unknown;
  pendingWorkflow: PendingWorkflow | null;
}

const NAME_MAX = 40;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function scheduleTaskTool(state: ScheduleState, draft: ScheduleDraft, args: unknown): unknown {
  if (state.planPending || draft.planText || draft.pendingDelete || draft.pendingMcp || draft.pendingWorkflow) {
    return { ok: false, reason: "plan_pending", detail: { constraint: "承認待ちがあるあいだは登録できない" } };
  }
  const input = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const name = typeof input["name"] === "string" ? input["name"].trim() : "";
  if (!name || name.length > NAME_MAX) return invalid("name", `1文字以上${NAME_MAX}文字以内`);
  if (draft.workflows.some((workflow) => workflow.id === name)) return invalid("name", "同じ名前の定期実行がある。別の名前にする");
  const skill = typeof input["skill"] === "string" ? input["skill"].trim() : "";
  if (!state.skillNames.has(skill)) return invalid("skill", "画面状態のスキル一覧にある名前");
  const prompt = typeof input["prompt"] === "string" ? input["prompt"].trim() : "";
  if (!prompt || prompt.length > AGENT_TURN_PROMPT_MAX) return invalid("prompt", `1文字以上${AGENT_TURN_PROMPT_MAX}文字以内`);
  const schedule = saveSchedule(input["schedule"], state.now);
  if (!schedule.ok) return invalid("schedule", schedule.detail.constraint);
  const end = endOf(input, state.now);
  if (!end.ok) return end.failure;
  const saved = saveWorkflow(
    {
      id: name,
      name,
      enabled: true,
      schedule: schedule.schedule,
      steps: [{ id: "turn", type: "agent_turn", skill, prompt }],
      ...(end.value ? { end: end.value } : {})
    },
    state.registries,
    new Set(domainPack().mail?.templates ?? []),
    { sendEnabled: false },
    state.now
  );
  if (!saved.ok) return { ok: false, reason: saved.reason, detail: saved.detail };
  const pending: PendingWorkflow = { op: "create", workflow: saved.workflow };
  draft.pendingWorkflow = pending;
  draft.planText = labelPendingWorkflow(pending, unattendedCaps(envBag()));
  return { ok: true, accepted: true, plan_pending: true, note: "承認待ち。承認されるまで実行しない" };
}

export function setTaskEnabledTool(state: ScheduleState, draft: ScheduleDraft, args: unknown): unknown {
  const input = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const id = typeof input["id"] === "string" ? input["id"].trim() : "";
  const found = draft.workflows.find((workflow) => workflow.id === id);
  if (!found) return { ok: false, reason: "record_not_found", detail: { id } };
  if (typeof input["enabled"] !== "boolean") return invalid("enabled", "true か false");
  if (!input["enabled"]) {
    draft.workflows = draft.workflows.map((workflow) => workflow.id === id ? { ...workflow, enabled: false } : workflow);
    return { ok: true, accepted: true, enabled: false };
  }
  if (found.enabled) return { ok: true, accepted: true, enabled: true, note: "すでに有効" };
  if (workflowEnded(found, state.now)) return invalid("enabled", "終了条件に届いている。schedule_task で登録し直す");
  if (!found.schedule) return invalid("enabled", "周期のないワークフローは再開できない");
  if (state.planPending || draft.planText || draft.pendingDelete || draft.pendingMcp || draft.pendingWorkflow) {
    return { ok: false, reason: "plan_pending", detail: { constraint: "承認待ちがあるあいだは再開できない" } };
  }
  const schedule = saveSchedule({ ...found.schedule, nextFireAt: undefined }, state.now);
  if (!schedule.ok) return invalid("enabled", schedule.detail.constraint);
  const pending: PendingWorkflow = { op: "resume", workflow: { ...found, enabled: true, schedule: schedule.schedule } };
  draft.pendingWorkflow = pending;
  draft.planText = labelPendingWorkflow(pending, unattendedCaps(envBag()));
  return { ok: true, accepted: true, plan_pending: true, note: "承認待ち。承認されるまで再開しない" };
}

/** 承認したら、同じ id のワークフローを置き換えるか足す。 */
export function applyPendingWorkflow(workflows: readonly Workflow[], pending: PendingWorkflow): Workflow[] {
  const rest = workflows.filter((workflow) => workflow.id !== pending.workflow.id);
  return [...rest, pending.workflow];
}

export function labelPendingWorkflow(pending: PendingWorkflow, caps: UnattendedCaps): string {
  const workflow = pending.workflow;
  const step = workflow.steps[0];
  const lines = [
    `定期実行「${workflow.name}」を${pending.op === "create" ? "登録" : "再開"}`,
    `周期: ${workflow.schedule ? scheduleLabel(workflow.schedule) : "なし"}`,
    `スキル: ${step?.skill ?? ""}`,
    `頼みごと: ${step?.prompt ?? ""}`,
    `終了: ${endLabel(workflow)}`,
    `費用の上限: 1回${caps.perRunYen}円・1日${caps.perDayYen}円・1か月${caps.perMonthYen}円`
  ];
  return lines.join("\n");
}

export function scheduleLabel(schedule: Schedule): string {
  if (schedule.kind === "interval") return `${schedule.everyHours}時間ごと`;
  const time = `${schedule.hour}:${String(schedule.minute).padStart(2, "0")}`;
  if (schedule.kind === "daily") return `毎日 ${time}`;
  if (schedule.kind === "weekly") return `毎週${WEEKDAYS[schedule.weekday]}曜 ${time}`;
  return `毎月${schedule.date}日 ${time}`;
}

/** 画面状態の1行。有効か、周期、次の実行（日本時間）、今月の無人の費用。 */
export function workflowBriefLine(workflow: Workflow, now: number): string {
  const parts = [`${workflow.id}「${workflow.name}」`, workflow.enabled ? "有効" : "停止"];
  if (workflow.schedule) {
    parts.push(scheduleLabel(workflow.schedule));
    if (workflow.enabled) parts.push(`次 ${jstDateTime(workflow.schedule.nextFireAt)}`);
  }
  if (workflow.steps[0]?.type === "agent_turn") parts.push(`今月 ${Math.round(monthYen([workflow], now) * 10) / 10}円`);
  return parts.join("/");
}

/** 日本時間の今月の無人の費用の合計。 */
export function monthYen(workflows: readonly Workflow[], now: number): number {
  const month = jstDate(now).slice(0, 7);
  return sumRuns(workflows, (at) => jstDate(at).slice(0, 7) === month);
}

/** 日本時間の今日の無人の費用の合計。 */
export function dayYen(workflows: readonly Workflow[], now: number): number {
  const day = jstDate(now);
  return sumRuns(workflows, (at) => jstDate(at) === day);
}

function sumRuns(workflows: readonly Workflow[], keep: (at: number) => boolean): number {
  return workflows.reduce((total, workflow) => total + (workflow.runs ?? []).filter((run) => keep(run.at)).reduce((sum, run) => sum + run.yen, 0), 0);
}

function jstDateTime(ms: number): string {
  const iso = new Date(ms + JST_OFFSET_MS).toISOString();
  return `${iso.slice(5, 10).replace("-", "/")} ${iso.slice(11, 16)}`;
}

function endLabel(workflow: Workflow): string {
  const parts: string[] = [];
  if (workflow.end?.maxRuns !== undefined) parts.push(`${workflow.end.maxRuns}回`);
  if (workflow.end?.until !== undefined) parts.push(`${jstDate(workflow.end.until - 1)}まで`);
  return parts.length > 0 ? parts.join("、") : "なし（止めるまで）";
}

function endOf(
  input: Record<string, unknown>,
  now: number
): { ok: true; value: { maxRuns?: number; until?: number } | null } | { ok: false; failure: unknown } {
  const maxRuns = input["max_runs"];
  const untilText = input["until"];
  const value: { maxRuns?: number; until?: number } = {};
  if (maxRuns !== undefined && maxRuns !== null) {
    if (typeof maxRuns !== "number" || !Number.isInteger(maxRuns) || maxRuns < 1 || maxRuns > 1000) {
      return { ok: false, failure: invalid("max_runs", "1以上1000以下の整数") };
    }
    value.maxRuns = maxRuns;
  }
  if (untilText !== undefined && untilText !== null) {
    const match = typeof untilText === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(untilText.trim()) : null;
    if (!match) return { ok: false, failure: invalid("until", "YYYY-MM-DD（日本時間のその日の終わりまで）") };
    const until = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1) - JST_OFFSET_MS;
    if (!Number.isFinite(until) || until <= now) return { ok: false, failure: invalid("until", "今日以降の日付") };
    value.until = until;
  }
  return { ok: true, value: Object.keys(value).length > 0 ? value : null };
}

function jstDate(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

function invalid(field: string, constraint: string): unknown {
  return { ok: false, reason: "invalid_value", detail: { field, constraint } };
}

function envBag(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}
