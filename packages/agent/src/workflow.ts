// 閉じた段をコードが順に実行する。モデルは段を飛ばして台帳を書けない。
import { advanceSchedule, isDue, saveSchedule, type Schedule } from "./clock";
import { applyCardChange, type Board } from "./kanban";
import { commitWrites, type Ledger } from "./ledger";
import { TOKEN_CAP_MESSAGE } from "./limits";
import type { Registries } from "./registry";
import { webSearch, type SearchAdapter } from "./search";

export const STEP_TYPES = [
  "ledger_read",
  "ledger_write",
  "kanban_add",
  "kanban_update",
  "thread_post",
  "commentary",
  "web_search",
  "run_calc",
  "start_job",
  "send",
  "agent_turn"
] as const;

/** 無人のターンの頼みごとの文字数。 */
export const AGENT_TURN_PROMPT_MAX = 1000;
/** 実行の記録を残す日数。月の上限を数えるのに足りる長さ。 */
export const WORKFLOW_RUN_KEEP_MS = 62 * 24 * 60 * 60 * 1000;

export type StepType = (typeof STEP_TYPES)[number];

export interface FlowStep {
  id: string;
  type: StepType;
  onEmpty?: string;
  onMissing?: string;
  kind?: "note" | "thread_memo";
  recordId?: string;
  fields?: Readonly<Record<string, unknown>>;
  version?: number;
  title?: string;
  state?: string;
  due?: string | null;
  body?: string;
  refs?: readonly string[];
  text?: string;
  prompt?: string;
  query?: string;
  name?: string;
  input?: unknown;
  templateId?: string;
  preview?: string;
  button?: boolean;
  /** agent_turn で開くスキル。 */
  skill?: string;
}

/** 1 回の実行。yen は無人のターンの費用。 */
export interface WorkflowRun {
  at: number;
  yen: number;
  /** budget: 実行中に予算に届いた。no_budget: 残りがなく実行しなかった。timeout: 時間の上限で止めた。failed: モデルの呼び出しが失敗した。 */
  stopped?: "budget" | "no_budget" | "timeout" | "failed";
  /** 持ち主宛ての報告メール。送る設定がないときは持たない。 */
  mail?: "sent" | "failed";
}

/** 終了条件。どちらかに届いたら無効にする。 */
export interface WorkflowEnd {
  maxRuns?: number;
  until?: number;
}

/** fireDue が実行せずに積んだ無人のターン。 */
export interface QueuedAgentTurn {
  workflowId: string;
  skill: string;
  prompt: string;
}

export interface Workflow {
  id: string;
  name: string;
  enabled: boolean;
  schedule: Schedule | null;
  steps: readonly FlowStep[];
  end?: WorkflowEnd;
  runs?: readonly WorkflowRun[];
  /** 無人のターンの報告を書くスレッド。初回の実行で作る。 */
  threadId?: string;
}

export interface FlowWorld {
  ledger: Ledger;
  board: Board;
  now: number;
  posts: string[];
  search: SearchAdapter;
  commentary: (prompt: string) => string;
  calcs: ReadonlyMap<string, (input: unknown) => unknown>;
  jobs: ReadonlyMap<string, (input: unknown) => { ok: boolean; reason?: string }>;
  capHit: boolean;
}

export interface FlowLog {
  id: string;
  type: string;
  ok: boolean;
  detail?: unknown;
}

export type SaveWorkflowResult =
  | { ok: true; workflow: Workflow }
  | { ok: false; reason: "name_required" | "unregistered_calc" | "unregistered_job" | "send_blocked" | "unknown_step" | "disconnected" | "invalid_value"; detail?: unknown };

export function saveWorkflow(
  raw: unknown,
  registries: Registries,
  templates: ReadonlySet<string>,
  capabilities: { sendEnabled: boolean },
  now = Date.now()
): SaveWorkflowResult {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "disconnected" };
  const name = "name" in raw && typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return { ok: false, reason: "name_required" };
  const id = "id" in raw && typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : name;
  const enabled = "enabled" in raw && raw.enabled === true;
  let schedule: Schedule | null = null;
  if ("schedule" in raw && raw.schedule != null) {
    const parsed = saveSchedule(raw.schedule, now);
    if (!parsed.ok) return { ok: false, reason: "disconnected", detail: parsed.detail };
    schedule = parsed.schedule;
  }
  if (!("steps" in raw) || !Array.isArray(raw.steps) || raw.steps.length === 0) {
    return { ok: false, reason: "disconnected" };
  }
  const steps: FlowStep[] = [];
  for (const item of raw.steps) {
    const step = parseStep(item, registries, templates, capabilities);
    if (!step.ok) return step;
    steps.push(step.step);
  }
  const ids = new Set(steps.map((step) => step.id));
  if (ids.size !== steps.length) return { ok: false, reason: "disconnected" };
  if (steps.some((step) => step.type === "agent_turn") && steps.length !== 1) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "agent_turn は1つのワークフローに1段だけ。他の段と混ぜない" } };
  }
  const end = parseEnd("end" in raw ? raw.end : undefined);
  if (!end.ok) return end;
  for (const step of steps) {
    if ((step.onEmpty && !ids.has(step.onEmpty)) || (step.onMissing && !ids.has(step.onMissing))) {
      return { ok: false, reason: "disconnected", detail: { id: step.id } };
    }
  }
  const runs = "runs" in raw && Array.isArray(raw.runs) ? raw.runs.filter(isRun) : [];
  return {
    ok: true,
    workflow: { id, name, enabled, schedule, steps, ...(end.end ? { end: end.end } : {}), ...(runs.length > 0 ? { runs } : {}) }
  };
}

function parseEnd(raw: unknown): { ok: true; end: WorkflowEnd | null } | { ok: false; reason: "invalid_value"; detail: { constraint: string } } {
  if (raw == null) return { ok: true, end: null };
  if (typeof raw !== "object") return { ok: false, reason: "invalid_value", detail: { constraint: "終了条件は回数か期限" } };
  const maxRuns = "maxRuns" in raw ? raw.maxRuns : undefined;
  const until = "until" in raw ? raw.until : undefined;
  if (maxRuns !== undefined && (typeof maxRuns !== "number" || !Number.isInteger(maxRuns) || maxRuns < 1 || maxRuns > 1000)) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "回数は1以上1000以下の整数" } };
  }
  if (until !== undefined && (typeof until !== "number" || !Number.isFinite(until))) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "期限は時刻（ミリ秒）" } };
  }
  if (maxRuns === undefined && until === undefined) return { ok: true, end: null };
  return { ok: true, end: { ...(maxRuns !== undefined ? { maxRuns } : {}), ...(until !== undefined ? { until } : {}) } };
}

function isRun(raw: unknown): raw is WorkflowRun {
  if (!raw || typeof raw !== "object") return false;
  const run = raw as Record<string, unknown>;
  return typeof run["at"] === "number" && typeof run["yen"] === "number" &&
    (run["stopped"] === undefined || ["budget", "no_budget", "timeout", "failed"].includes(run["stopped"] as string)) &&
    (run["mail"] === undefined || run["mail"] === "sent" || run["mail"] === "failed");
}

/** 終了条件に届いたか。回数は記録の数で数える。 */
export function workflowEnded(workflow: Workflow, now: number): boolean {
  const end = workflow.end;
  if (!end) return false;
  if (end.until !== undefined && now >= end.until) return true;
  return end.maxRuns !== undefined && (workflow.runs?.length ?? 0) >= end.maxRuns;
}

/**
 * 並んで走ったターンの確定で、時計の記録を古い値に戻さない。
 * spoken の一覧を正本にし、同じ id があれば実行の記録は和集合、次の実行時刻は遅いほう、スレッドは残っているほうを使う。
 */
export function mergeWorkflowBookkeeping(spoken: readonly Workflow[], latest: readonly Workflow[]): Workflow[] {
  return spoken.map((workflow) => {
    const fresher = latest.find((item) => item.id === workflow.id);
    if (!fresher) return workflow;
    const byAt = new Map<number, WorkflowRun>();
    for (const run of [...(workflow.runs ?? []), ...(fresher.runs ?? [])]) byAt.set(run.at, { ...byAt.get(run.at), ...run });
    const runs = [...byAt.values()].sort((left, right) => left.at - right.at);
    const schedule = workflow.schedule && fresher.schedule && workflow.schedule.kind === fresher.schedule.kind
      ? { ...workflow.schedule, nextFireAt: Math.max(workflow.schedule.nextFireAt, fresher.schedule.nextFireAt) }
      : workflow.schedule;
    const threadId = workflow.threadId ?? fresher.threadId;
    const merged: Workflow = { ...workflow, schedule, ...(runs.length > 0 ? { runs } : {}), ...(threadId ? { threadId } : {}) };
    return workflowEnded(merged, runs.at(-1)?.at ?? 0) ? { ...merged, enabled: false } : merged;
  });
}

/** 実行を記録し、古い記録を捨て、終了条件に届いたら無効にする。 */
export function recordWorkflowRun(workflow: Workflow, run: WorkflowRun): Workflow {
  const runs = [...(workflow.runs ?? []).filter((item) => run.at - item.at < WORKFLOW_RUN_KEEP_MS), run];
  const next = { ...workflow, runs };
  return workflowEnded(next, run.at) ? { ...next, enabled: false } : next;
}

export function runWorkflow(workflow: Workflow, world: FlowWorld): {
  ledger: Ledger;
  board: Board;
  posts: string[];
  log: FlowLog[];
  stopped?: { reason: string };
} {
  if (world.capHit) {
    const cardId = `cap-${workflow.id}-${world.now}`;
    const applied = applyCardChange(world.board, {
      create: true,
      id: cardId,
      title: `${workflow.name} を止めた`,
      state: "確認待ち",
      body: TOKEN_CAP_MESSAGE
    }, world.now);
    return {
      ledger: world.ledger,
      board: applied.ok ? applied.board : world.board,
      posts: world.posts,
      log: [{ id: cardId, type: "stop", ok: false, detail: { reason: TOKEN_CAP_MESSAGE } }],
      stopped: { reason: TOKEN_CAP_MESSAGE }
    };
  }
  const steps = workflow.steps;
  const indexById = new Map(steps.map((step, index) => [step.id, index]));
  let ledger = world.ledger;
  let board = world.board;
  const posts = [...world.posts];
  const log: FlowLog[] = [];
  let index = 0;
  let guard = 0;
  while (index < steps.length && guard < steps.length * 4) {
    guard += 1;
    const step = steps[index];
    if (!step) break;
    const outcome = execute(step, { ...world, ledger, board, posts });
    ledger = outcome.ledger;
    board = outcome.board;
    posts.splice(0, posts.length, ...outcome.posts);
    log.push(outcome.log);
    if (outcome.jump) {
      const next = indexById.get(outcome.jump);
      if (next === undefined) break;
      index = next;
      continue;
    }
    index += 1;
  }
  return { ledger, board, posts, log };
}

export function fireDue(
  workflows: readonly Workflow[],
  world: FlowWorld,
  now: number
): FlowWorld & { workflows: Workflow[]; ran: string[]; log: FlowLog[]; queued: QueuedAgentTurn[] } {
  let current: FlowWorld = { ...world, now };
  const ran: string[] = [];
  const log: FlowLog[] = [];
  const queued: QueuedAgentTurn[] = [];
  const nextWorkflows: Workflow[] = [];
  // 無人のターンは 1 刻み 1 件。期日の古い順に回し、残りは期日のまま次の刻みに回す。
  const turnId = workflows
    .filter((workflow) => workflow.enabled && workflow.schedule && isDue(workflow.schedule, now) && !workflowEnded(workflow, now) && workflow.steps[0]?.type === "agent_turn")
    .sort((left, right) => left.schedule!.nextFireAt - right.schedule!.nextFireAt)[0]?.id;
  for (const workflow of workflows) {
    if (!workflow.enabled || !workflow.schedule) {
      nextWorkflows.push(workflow);
      continue;
    }
    if (!isDue(workflow.schedule, now)) {
      nextWorkflows.push(workflow);
      continue;
    }
    if (workflowEnded(workflow, now)) {
      nextWorkflows.push({ ...workflow, enabled: false });
      continue;
    }
    const turn = workflow.steps[0];
    if (turn?.type === "agent_turn") {
      if (workflow.id !== turnId) {
        nextWorkflows.push(workflow);
        continue;
      }
      queued.push({ workflowId: workflow.id, skill: turn.skill ?? "", prompt: turn.prompt ?? "" });
      ran.push(workflow.id);
      nextWorkflows.push({ ...workflow, schedule: advanceSchedule(workflow.schedule, now) });
      continue;
    }
    const out = runWorkflow(workflow, current);
    current = { ...current, ledger: out.ledger, board: out.board, posts: out.posts };
    ran.push(workflow.id);
    log.push(...out.log);
    nextWorkflows.push({
      ...workflow,
      schedule: advanceSchedule(workflow.schedule, now)
    });
  }
  return { ...current, workflows: nextWorkflows, ran, log, queued };
}

function parseStep(
  item: unknown,
  registries: Registries,
  templates: ReadonlySet<string>,
  capabilities: { sendEnabled: boolean }
): { ok: true; step: FlowStep } | Exclude<SaveWorkflowResult, { ok: true }> {
  if (!item || typeof item !== "object" || !("type" in item) || typeof item.type !== "string") {
    return { ok: false, reason: "unknown_step" };
  }
  if (!(STEP_TYPES as readonly string[]).includes(item.type)) return { ok: false, reason: "unknown_step", detail: { type: item.type } };
  const id = "id" in item && typeof item.id === "string" ? item.id.trim() : "";
  if (!id) return { ok: false, reason: "disconnected" };
  const type = item.type as StepType;
  const step: FlowStep = { id, type };
  if ("onEmpty" in item && typeof item.onEmpty === "string") step.onEmpty = item.onEmpty;
  if ("onMissing" in item && typeof item.onMissing === "string") step.onMissing = item.onMissing;
  if (type === "run_calc") {
    const name = "name" in item && typeof item.name === "string" ? item.name : "";
    if (!registries.calcs.has(name)) return { ok: false, reason: "unregistered_calc", detail: { name } };
    step.name = name;
    if ("input" in item) step.input = item.input;
  }
  if (type === "start_job") {
    const name = "name" in item && typeof item.name === "string" ? item.name : "";
    if (!registries.jobs.has(name)) return { ok: false, reason: "unregistered_job", detail: { name } };
    step.name = name;
    if ("input" in item) step.input = item.input;
  }
  if (type === "send") {
    const templateId = "templateId" in item && typeof item.templateId === "string" ? item.templateId : "";
    const preview = "preview" in item && typeof item.preview === "string" ? item.preview : "";
    const button = "button" in item && item.button === true;
    if (!templateId || !templates.has(templateId) || preview.trim().length === 0 || !button || !capabilities.sendEnabled) {
      return { ok: false, reason: "send_blocked", detail: { templateId } };
    }
    step.templateId = templateId;
    step.preview = preview;
    step.button = true;
  }
  if (type === "ledger_read" || type === "ledger_write") {
    const kind = "kind" in item ? item.kind : undefined;
    if (kind !== "note" && kind !== "thread_memo") return { ok: false, reason: "disconnected", detail: { id } };
    step.kind = kind;
    if ("recordId" in item && typeof item.recordId === "string") step.recordId = item.recordId;
    if (type === "ledger_write" && !step.recordId) return { ok: false, reason: "disconnected", detail: { id } };
  }
  if (type === "ledger_write" && "fields" in item && item.fields && typeof item.fields === "object") {
    step.fields = item.fields as Record<string, unknown>;
  }
  if (type === "ledger_write" && "version" in item && typeof item.version === "number") step.version = item.version;
  if (type === "kanban_add") {
    const title = "title" in item && typeof item.title === "string" ? item.title : "";
    if (!title) return { ok: false, reason: "disconnected", detail: { id } };
    step.title = title;
  }
  if (type === "kanban_update") {
    const recordId = "recordId" in item && typeof item.recordId === "string" ? item.recordId : "";
    if (!recordId) return { ok: false, reason: "disconnected", detail: { id } };
    step.recordId = recordId;
    if ("state" in item && typeof item.state === "string") step.state = item.state;
  }
  if (type === "thread_post") {
    const text = "text" in item && typeof item.text === "string" ? item.text : "";
    if (!text) return { ok: false, reason: "disconnected", detail: { id } };
    step.text = text;
  }
  if (type === "commentary") {
    const prompt = "prompt" in item && typeof item.prompt === "string" ? item.prompt : "";
    if (!prompt) return { ok: false, reason: "disconnected", detail: { id } };
    step.prompt = prompt;
  }
  if (type === "agent_turn") {
    const skill = "skill" in item && typeof item.skill === "string" ? item.skill.trim() : "";
    const prompt = "prompt" in item && typeof item.prompt === "string" ? item.prompt.trim() : "";
    if (!skill) return { ok: false, reason: "invalid_value", detail: { constraint: "開くスキルの名前が要る" } };
    if (!prompt || prompt.length > AGENT_TURN_PROMPT_MAX) {
      return { ok: false, reason: "invalid_value", detail: { constraint: `頼みごとは1文字以上${AGENT_TURN_PROMPT_MAX}文字以内` } };
    }
    step.skill = skill;
    step.prompt = prompt;
  }
  if (type === "web_search") {
    const query = "query" in item && typeof item.query === "string" ? item.query : "";
    if (!query) return { ok: false, reason: "disconnected", detail: { id } };
    step.query = query;
  }
  if ("body" in item && typeof item.body === "string") step.body = item.body;
  if ("refs" in item && Array.isArray(item.refs) && item.refs.every((ref) => typeof ref === "string")) step.refs = item.refs;
  return { ok: true, step };
}

function execute(step: FlowStep, world: FlowWorld): { ledger: Ledger; board: Board; posts: string[]; log: FlowLog; jump?: string } {
  if (step.type === "ledger_read") return readLedger(step, world);
  if (step.type === "ledger_write") return writeLedger(step, world);
  if (step.type === "kanban_add" || step.type === "kanban_update") return writeKanban(step, world);
  if (step.type === "thread_post") {
    const posts = [...world.posts, step.text ?? ""];
    return { ledger: world.ledger, board: world.board, posts, log: { id: step.id, type: step.type, ok: true } };
  }
  if (step.type === "commentary") {
    const posts = [...world.posts, world.commentary(step.prompt ?? "")];
    return { ledger: world.ledger, board: world.board, posts, log: { id: step.id, type: step.type, ok: true } };
  }
  if (step.type === "web_search") {
    const outcome = webSearch(0, step.query ?? "", (query) => {
      const raw = world.search(query);
      return raw instanceof Promise ? [] : raw;
    });
    return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: outcome.ok, detail: outcome } };
  }
  if (step.type === "run_calc") {
    const fn = step.name ? world.calcs.get(step.name) : undefined;
    if (!fn) return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: false, detail: { name: step.name } } };
    const value = fn(step.input);
    const ok = !(value && typeof value === "object" && "ok" in value && value.ok === false);
    return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok, detail: value } };
  }
  if (step.type === "agent_turn") {
    return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: false, detail: { constraint: "無人のターンは待ち行列で回す" } } };
  }
  if (step.type === "start_job") {
    const fn = step.name ? world.jobs.get(step.name) : undefined;
    if (!fn) return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: false, detail: { name: step.name } } };
    const result = fn(step.input);
    return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: result.ok, detail: result } };
  }
  return {
    ledger: world.ledger,
    board: world.board,
    posts: world.posts,
    log: { id: step.id, type: step.type, ok: false, detail: { constraint: "送信段は実行しない" } }
  };
}

function readLedger(step: FlowStep, world: FlowWorld): { ledger: Ledger; board: Board; posts: string[]; log: FlowLog; jump?: string } {
  const id = step.recordId;
  const found = step.kind === "thread_memo"
    ? (id ? world.ledger.memos.get(id) : undefined)
    : (id ? world.ledger.notes.get(id) : undefined);
  const empty = !found || (step.kind === "note" && "deletedAt" in found && found.deletedAt !== null);
  if (empty && step.onEmpty) {
    return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: true, detail: { empty: true } }, jump: step.onEmpty };
  }
  return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: !empty, detail: { empty } } };
}

function writeLedger(step: FlowStep, world: FlowWorld): { ledger: Ledger; board: Board; posts: string[]; log: FlowLog; jump?: string } {
  const fields = step.fields ?? {};
  const required = step.kind === "thread_memo" ? "memo_body" : "title";
  if (!(required in fields)) {
    return {
      ledger: world.ledger,
      board: world.board,
      posts: world.posts,
      log: { id: step.id, type: step.type, ok: false, detail: { missing: required } },
      jump: step.onMissing
    };
  }
  const committed = commitWrites(world.ledger, [{
    kind: step.kind ?? "note",
    id: step.recordId ?? "",
    fields,
    version: step.version
  }], world.now);
  if (!committed.ok) {
    return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: false, detail: committed.detail } };
  }
  return { ledger: committed.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: true } };
}

function writeKanban(step: FlowStep, world: FlowWorld): { ledger: Ledger; board: Board; posts: string[]; log: FlowLog; jump?: string } {
  const applied = applyCardChange(world.board, step.type === "kanban_add"
    ? { create: true, id: step.id, title: step.title, state: step.state, body: step.body, refs: step.refs, due: step.due }
    : { id: step.recordId ?? "", state: step.state, title: step.title, body: step.body }, world.now);
  if (!applied.ok) {
    return { ledger: world.ledger, board: world.board, posts: world.posts, log: { id: step.id, type: step.type, ok: false, detail: applied.detail } };
  }
  return { ledger: world.ledger, board: applied.board, posts: world.posts, log: { id: step.id, type: step.type, ok: true } };
}
