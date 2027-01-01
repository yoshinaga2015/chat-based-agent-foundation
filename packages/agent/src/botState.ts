/**
 * Bot の状態と、1回分の結果の当て方。回をまたいで残るのは、やること一覧、作業メモ、出来事、次に起きる時刻だけ。
 * 起きる時刻と止まりどきはコードが決める。モデルは、回の結果と、次に起きたい時刻を言うだけ。
 */
import type { BotConfig } from "./bots";
import { advanceSchedule } from "./clock";
import { jstDate } from "./unattendedSpend";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const JST_OFFSET_MS = 9 * HOUR_MS;

export const TASK_STATES = ["todo", "doing", "done", "dropped"] as const;
export type BotTaskState = (typeof TASK_STATES)[number];
export const TASK_STATE_LABEL: Readonly<Record<BotTaskState, string>> = { todo: "未着手", doing: "進行中", done: "完了", dropped: "中止" };

export interface BotTask {
  id: string;
  title: string;
  state: BotTaskState;
  note?: string;
}

/** 回の結果。progress は、目的に向けて何かが済んだ。done は、目的そのものを達した。ask は持ち主の判断が要る、stuck は進められない。 */
export const BOT_OUTCOMES = ["no_change", "progress", "done", "stuck", "ask"] as const;
export type BotOutcome = (typeof BOT_OUTCOMES)[number];
export const BOT_OUTCOME_LABEL: Readonly<Record<BotOutcome, string>> = {
  no_change: "変化なし",
  progress: "成功",
  done: "目的達成",
  stuck: "未完了",
  ask: "質問あり"
};

/** owner と answer は、持ち主が画面で書いた言葉。relay は、チャットのエージェントが取り次いだ言葉。change は、見張っている記録が変わった。peer は、ほかの Bot に頼んだことへの返事。 */
export type BotEventKind = "owner" | "answer" | "relay" | "approved" | "rejected" | "failed" | "change" | "peer" | "site";

/** 前の回から今までにあったこと。次の回の初めに渡す。 */
export interface BotEvent {
  id: string;
  at: number;
  kind: BotEventKind;
  text: string;
  /** answer のときは答えた質問、peer のときは頼んだこと。Bot が書いた文なので、text と分けておく。 */
  about?: string;
  /** peer のとき。返事を受けて話が続いている回数、外のページを読んで書いた返事か、返事をくれた Bot が開いたページ。 */
  round?: number;
  outside?: boolean;
  urls?: string[];
}

/** ほかの Bot に頼んで、返事を待っていること。 */
/** これより古い頼みの返事は、もう来ない。話の期限は15分。 */
const ASKED_KEEP_MS = HOUR_MS;

/** 返事の来ない頼みを、いつまでも待たない。 */
export function dropStaleAsked(state: BotState, now: number): BotState {
  const asked = state.asked.filter((item) => now - item.at < ASKED_KEEP_MS);
  return asked.length === state.asked.length ? state : { ...state, asked };
}

export interface BotAsked {
  id: string;
  at: number;
  to: string[];
  text: string;
}

/** trial は、前の版にあった試運転。記録にだけ残っている。 */
export type BotTrigger = "schedule" | "self" | "event" | "manual" | "trial" | "talk";
export const BOT_TRIGGER_LABEL: Readonly<Record<BotTrigger, string>> = {
  schedule: "定期実行",
  self: "Bot の予約",
  event: "イベント",
  manual: "手動",
  trial: "試運転",
  talk: "会話"
};

export interface BotState {
  tasks: BotTask[];
  /** やること一覧の id の通し番号。消した id を使い回さない。 */
  taskSeq: number;
  memo: string;
  inbox: BotEvent[];
  /** 次に起きる時刻。持ち主の返事を待つあいだと、止めたあとは無い。 */
  wakeAt: number | null;
  wakeFor: BotTrigger | null;
  /** 持ち主の返事を待っている質問。 */
  question: string | null;
  /** 前進のない回が続いた数。 */
  idle: number;
  /** モデルの呼び出しなど、一時的な失敗が続いた数。 */
  failures: number;
  asked: BotAsked[];
  /** 作業メモややること一覧に、外のページやほかの Bot の言葉をもとに書いたことがある。 */
  outside: boolean;
  /**
   * 外のページを読んで書かれた言葉を、ほかの Bot から受け取った。記録、作業メモ、やること一覧に残るので、その回だけでなく、
   * 持ち主が解くまで、自分で書き込ませない（提案に下げる）。
   */
  guarded: boolean;
  /**
   * 提案を1度でも承認されたか、持ち主が任せると決めた。「範囲内で実行」の Bot も、それまでは書き込みを提案に下げる。
   * 目的を取り違えたまま、初めから書き込まないようにするため。
   */
  proven: boolean;
  /** 持ち主が、クリックや入力、ログインを許可したサイト。目的が変わったら消える。 */
  sites: string[];
}

export const BOT_TASK_MAX = 40;
export const BOT_TASK_TITLE_MAX = 200;
export const BOT_TASK_NOTE_MAX = 400;
export const BOT_MEMO_MAX = 4000;
export const BOT_INBOX_MAX = 50;
export const BOT_EVENT_CHARS = 2000;
/** 何体かの返事を1つにまとめて渡すので、長めにする。 */
const BOT_PEER_CHARS = 6000;
/** 前進のない回がこれだけ続いたら、持ち主に聞く。 */
export const BOT_IDLE_MAX = 3;
export const BOT_FAILURE_MAX = 3;
/** 自分で決められる次の回の範囲（時間）。 */
export const BOT_SELF_WAKE_MIN_HOURS = 1;
export const BOT_SELF_WAKE_MAX_HOURS = 24 * 14;
/** 時刻を言わずに終えた回の、次の回まで。やることが残っていれば短く、無ければ1日あける。 */
const BOT_SELF_WAKE_OPEN_HOURS = 3;
const BOT_SELF_WAKE_CLEAR_HOURS = 24;
/** ほかの Bot の回が終わるのを待つ間。1回は、手元の実測で 30秒から4分だった。 */
const BUSY_WAIT_MS = 2 * 60 * 1000;
/** 承認や却下が続けて来るとき、まとめて1回にするための間。 */
export const BOT_EVENT_DELAY_MS = 2 * 60 * 1000;
/** 記録の変化は、書いている途中に何度も来る。落ち着くまで長めに待ってから1回にする。 */
export const BOT_CHANGE_DELAY_MS = 10 * 60 * 1000;

export function emptyBotState(): BotState {
  return { tasks: [], taskSeq: 0, memo: "", inbox: [], wakeAt: null, wakeFor: null, question: null, idle: 0, failures: 0, asked: [], outside: false, guarded: false, proven: false, sites: [] };
}

export function openTasks(tasks: readonly BotTask[]): BotTask[] {
  return tasks.filter((task) => task.state === "todo" || task.state === "doing");
}

function clip(text: string, max: number): string {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

export type TaskUpdate = { ok: true; tasks: BotTask[]; taskSeq: number; changed: number } | { ok: false; constraint: string };

/** やること一覧を直す。id があればその項目を直し、無ければ足す。書かれていない項目は残す。 */
export function applyTaskUpdates(state: Pick<BotState, "tasks" | "taskSeq">, raw: unknown): TaskUpdate {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, constraint: "tasks に、足す項目か直す項目の並びを入れる" };
  let tasks = [...state.tasks];
  let seq = state.taskSeq;
  let changed = 0;
  for (const item of raw) {
    const row = typeof item === "string" ? { title: item } : item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!row) return { ok: false, constraint: "tasks の項目は { id, title, state, note }" };
    const title = typeof row["title"] === "string" ? clip(row["title"], BOT_TASK_TITLE_MAX) : "";
    const note = typeof row["note"] === "string" ? clip(row["note"], BOT_TASK_NOTE_MAX) : undefined;
    const state_ = row["state"];
    if (state_ !== undefined && !(TASK_STATES as readonly unknown[]).includes(state_)) return { ok: false, constraint: `state は ${TASK_STATES.join(" | ")}` };
    const id = typeof row["id"] === "string" ? row["id"].trim() : "";
    const current = id ? tasks.find((task) => task.id === id) : undefined;
    if (id && !current) return { ok: false, constraint: `id「${id}」のやることは無い。足すときは id を書かない` };
    if (current) {
      const next: BotTask = {
        ...current,
        ...(title ? { title } : {}),
        ...(state_ !== undefined ? { state: state_ as BotTaskState } : {}),
        ...(note !== undefined ? { note } : {})
      };
      if (next.title !== current.title || next.state !== current.state || next.note !== current.note) changed += 1;
      tasks = tasks.map((task) => (task.id === id ? next : task));
      continue;
    }
    if (!title) return { ok: false, constraint: "足す項目には title が要る" };
    // 同じ題の、まだ終えていない項目があれば足さない（毎回同じ一覧を作り直すモデルがいる）。
    if (openTasks(tasks).some((task) => task.title === title)) continue;
    seq += 1;
    changed += 1;
    tasks.push({ id: `t${seq}`, title, state: (state_ as BotTaskState | undefined) ?? "todo", ...(note ? { note } : {}) });
  }
  // 多すぎるときは、終えた項目を古い順に落とす。残りの仕事は落とさない。
  while (tasks.length > BOT_TASK_MAX) {
    const closed = tasks.findIndex((task) => task.state === "done" || task.state === "dropped");
    if (closed < 0) return { ok: false, constraint: `やることは${BOT_TASK_MAX}件まで。終えた項目を done にしてから足す` };
    tasks = tasks.filter((_, index) => index !== closed);
  }
  return { ok: true, tasks, taskSeq: seq, changed };
}

/** 出来事を足す。持ち主の言葉と返事は、すぐ起こす。承認と却下は、続けて来る分を待ってから1回だけ起こす。 */
export function addBotEvent(state: BotState, event: BotEvent, now: number, awake: boolean): BotState {
  const text = clip(event.text, event.kind === "peer" ? BOT_PEER_CHARS : BOT_EVENT_CHARS);
  // 同じ変化が続けて来たら、1つにする。
  const before = event.kind === "change" ? state.inbox.filter((item) => item.kind !== "change" || item.text !== text) : state.inbox;
  const inbox = keepOwnerWords([...before, { ...event, text }]);
  const answered = event.kind === "owner" || event.kind === "answer";
  const next: BotState = { ...state, inbox, ...(event.kind === "approved" ? { proven: true } : {}), ...(answered ? { question: null, idle: 0, failures: 0 } : {}) };
  // 質問への返事を待っているあいだは、持ち主が画面で書いた言葉のほかでは起こさない。
  if (!awake || next.question !== null) return next;
  const at = answered || event.kind === "relay" || event.kind === "peer" || event.kind === "site" ? now : now + (event.kind === "change" ? BOT_CHANGE_DELAY_MS : BOT_EVENT_DELAY_MS);
  return next.wakeAt !== null && next.wakeAt <= at ? next : { ...next, wakeAt: at, wakeFor: "event" };
}

/** 多すぎる出来事は古いものから落とす。記録の変化を先に落とし、持ち主の言葉は残す。 */
function keepOwnerWords(inbox: BotEvent[]): BotEvent[] {
  let over = inbox.length - BOT_INBOX_MAX;
  if (over <= 0) return inbox;
  const kept = inbox.filter((event) => event.kind !== "change" || over-- <= 0);
  return kept.slice(-BOT_INBOX_MAX);
}

/** 有効にした、または再開した。予定があっても、まず1回動く。 */
export function startBot(state: BotState, now: number): BotState {
  return { ...state, question: null, idle: 0, failures: 0, wakeAt: now, wakeFor: "manual" };
}

export function stopBot(state: BotState): BotState {
  return { ...state, wakeAt: null, wakeFor: null };
}

/** 回が終わった理由。outcome はモデルが言った結果で、途中で止まった回には無い。 */
export interface BotRunEnd {
  outcome: BotOutcome | null;
  /** 途中で止まった理由。no_budget は費用の残りがなく、動かさなかった。busy は、残りをほかの Bot が取り置いていて、少し待つ。 */
  stopped?: "budget" | "timeout" | "failed" | "no_budget_day" | "no_budget_month" | "busy" | "lost";
  question?: string;
  nextInHours?: number;
  tasks?: Pick<BotState, "tasks" | "taskSeq">;
  memo?: string;
  /** 外のページやほかの Bot の言葉を読んだ。 */
  outside?: boolean;
  /** 外のページを読んで書かれた言葉を、ほかの Bot から受け取った。 */
  guarded?: boolean;
  /** その回に渡した出来事。結果に反映したので消す。 */
  taken: readonly string[];
}

export type BotSettled = {
  state: BotState;
  /** 目的を終えた。 */
  finished: boolean;
  /** 持ち主に聞くこと。受信箱に出す。 */
  question: string | null;
};

/** 1回分の結果を状態に当て、次に起きる時刻を決める。 */
export function settleBotRun(state: BotState, config: BotConfig, end: BotRunEnd, now: number): BotSettled {
  const settled = settleOnce(state, config, end, now);
  // 走っている間に持ち主が何か言っていたら、聞くのをやめて、それを読みに起きる。失敗が続いたときは、起きても同じなので待つ。
  const failing = end.stopped === "failed" || end.stopped === "lost";
  const told = !failing && settled.question !== null && settled.state.inbox.some((event) => !end.taken.includes(event.id) && (event.kind === "owner" || event.kind === "answer"));
  if (!told) return settled;
  return { ...settled, question: null, state: { ...settled.state, question: null, idle: 0, failures: 0, wakeAt: now + 1000, wakeFor: "event" } };
}

function settleOnce(state: BotState, config: BotConfig, end: BotRunEnd, now: number): BotSettled {
  const taken = new Set(end.taken);
  const kept = state.inbox.filter((event) => !taken.has(event.id));
  const base: BotState = {
    ...state,
    ...(end.tasks ?? {}),
    ...(end.memo !== undefined ? { memo: clip(end.memo, BOT_MEMO_MAX) } : {}),
    outside: state.outside || end.outside === true,
    guarded: state.guarded || end.guarded === true,
    wakeAt: null,
    wakeFor: null
  };

  if (end.stopped === "failed" || end.stopped === "lost") {
    // 失敗した回に渡した出来事は、読まれていないかもしれないので残す。
    const failures = state.failures + 1;
    if (failures >= BOT_FAILURE_MAX) {
      const question = `続けて${failures}回、途中で失敗しました。しばらく待ってから動かすか、目的や使えるものを見直してください。`;
      return { state: { ...base, failures, question }, finished: false, question };
    }
    return { state: { ...base, failures, wakeAt: now + (failures === 1 ? 15 * 60 * 1000 : HOUR_MS), wakeFor: "self" }, finished: false, question: null };
  }
  if (end.stopped === "busy") return { state: { ...base, wakeAt: now + BUSY_WAIT_MS, wakeFor: state.wakeFor ?? "self" }, finished: false, question: null };
  if (end.stopped === "no_budget_day" || end.stopped === "no_budget_month") {
    const at = end.stopped === "no_budget_day" ? nextJstDay(now) : nextJstMonth(now);
    return { state: { ...base, wakeAt: later(at, scheduled(config, now)), wakeFor: "self" }, finished: false, question: null };
  }

  const settled: BotState = { ...base, inbox: kept, failures: 0 };
  // 終わりのある目的だけが完了で止まる。見張りは続ける。
  if (end.outcome === "done" && config.doneWhen) return { state: { ...settled, idle: 0, question: null }, finished: true, question: null };
  if (end.outcome === "ask") {
    const question = clip(end.question ?? "", BOT_EVENT_CHARS) || "進め方を決めてください。";
    return { state: { ...settled, question }, finished: false, question };
  }
  const moved = end.outcome === "progress" || end.outcome === "done";
  // 見張りの「変化なし」は、止まっているのではない。
  const quiet = end.outcome === "no_change" && !config.doneWhen;
  const idle = moved || quiet ? 0 : state.idle + 1;
  if (idle >= BOT_IDLE_MAX) {
    const question = clip(end.question ?? "", BOT_EVENT_CHARS) || `${idle}回続けて進みませんでした。何を足せば進められるか、教えてください。`;
    return { state: { ...settled, idle, question }, finished: false, question };
  }
  const wake = nextWake({ ...settled, idle }, config, end, now);
  return { state: { ...settled, idle, ...wake }, finished: false, question: null };
}

function nextWake(state: BotState, config: BotConfig, end: BotRunEnd, now: number): Pick<BotState, "wakeAt" | "wakeFor"> {
  // 走っている間に来た出来事は、続けてすぐ見る。
  if (state.inbox.length > 0) return { wakeAt: now + 1000, wakeFor: "event" };
  const schedule = scheduled(config, now);
  const self = config.selfWake ? now + selfHours(state, end) * HOUR_MS : null;
  if (self !== null && (schedule === null || self < schedule)) return { wakeAt: self, wakeFor: "self" };
  return schedule === null ? { wakeAt: null, wakeFor: null } : { wakeAt: schedule, wakeFor: "schedule" };
}

function selfHours(state: BotState, end: BotRunEnd): number {
  if (end.nextInHours !== undefined && Number.isFinite(end.nextInHours)) {
    return Math.min(BOT_SELF_WAKE_MAX_HOURS, Math.max(BOT_SELF_WAKE_MIN_HOURS, end.nextInHours));
  }
  return openTasks(state.tasks).length > 0 ? BOT_SELF_WAKE_OPEN_HOURS : BOT_SELF_WAKE_CLEAR_HOURS;
}

function scheduled(config: BotConfig, now: number): number | null {
  return config.schedule ? advanceSchedule(config.schedule, now).nextFireAt : null;
}

function later(at: number, other: number | null): number {
  return other !== null && other > at ? other : at;
}

function nextJstDay(now: number): number {
  return Date.parse(`${jstDate(now + DAY_MS)}T00:05:00+09:00`);
}

/** 日本時間の今月の初め。月ごとの費用を数えるときの境目。 */
export function jstMonthStart(now: number): number {
  return Date.parse(`${jstDate(now).slice(0, 7)}-01T00:00:00+09:00`);
}

function nextJstMonth(now: number): number {
  const date = new Date(now + JST_OFFSET_MS);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 0, 5) - JST_OFFSET_MS;
}

/** 話しかけられて答えた回の結果を当てる。予定、質問、失敗の数、作業メモには触れない。 */
export function settleBotTalk(state: BotState, end: Pick<BotRunEnd, "tasks" | "outside" | "guarded">): BotState {
  return { ...state, ...(end.tasks ?? {}), outside: state.outside || end.outside === true, guarded: state.guarded || end.guarded === true };
}

/** 保存から読んだ状態。無い項目は初めの値にする。 */
export function readBotState(raw: unknown): BotState {
  const input = raw && typeof raw === "object" ? (raw as Partial<BotState>) : {};
  // proven ができる前から動いている Bot は、今のまま任せる。
  return { ...emptyBotState(), proven: true, ...input };
}
