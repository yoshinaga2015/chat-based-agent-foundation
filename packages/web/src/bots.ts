/** Bot の画面が読む形と、/api/bots の呼び出し。 */
import type { Bot, BotAutonomy, BotFace, BotOutcome, BotTask, BotTrigger, BotWatch, DomainChange, RoomLast, RoomPerson, RoomTurnView } from "agent";
import { BOT_STATUS_LABEL } from "agent";
import { apiFetch } from "./api";
import { clockText, dayKey, dayLabel } from "./chatTime";
import type { MentionBot } from "./mention";
import type { BotMood } from "./ui/BotFace";

export type { RoomAskView, RoomTurnView } from "agent";

export interface BotView extends Bot {
  /** いつ動くか（予定と、自分で決めるか）。 */
  wakes: string;
  summary: {
    wakeAt: number | null;
    runningSince: number | null;
    last: { at: number; outcome: BotOutcome | null; text: string } | null;
    monthYen: number;
  };
}

export interface BotReviewView {
  id: string;
  botId: string;
  kind: "proposal" | "question" | "config" | "notice" | "talk" | "site";
  title: string;
  at: number;
  changes?: DomainChange[];
  /** ほかの Bot や会話から頼まれた書き込みのとき、その経路。 */
  via?: string;
  /** ほかの Bot に頼む許可。outside は、外のページを読んで書いた頼み。 */
  talk?: { names: string[]; text: string; outside: boolean };
  /** 操作する許可を求めているサイト。 */
  sites?: string[];
}

/** 一覧に出す会話。 */
export interface RoomRow {
  id: string;
  members: RoomPerson[];
  open: boolean;
  last: RoomLast | null;
}

export interface RoomView {
  id: string;
  members: RoomPerson[];
  people: RoomPerson[];
  turns: RoomTurnView[];
}

export interface BotsView {
  bots: BotView[];
  reviews: BotReviewView[];
  stopped: boolean;
  capabilities: { id: string; label: string; writes: boolean }[];
  /** 変わったら動けるもの。 */
  watches: { id: BotWatch; label: string }[];
  created?: string;
  rooms: RoomRow[];
}

export type BotRunStatus = "running" | "finished" | "budget" | "timeout" | "failed" | "lost" | "stopped" | "no_budget";

export interface BotRunView {
  id: string;
  at: number;
  endedAt: number | null;
  trigger: BotTrigger;
  status: BotRunStatus;
  outcome: BotOutcome | null;
  summary: string;
  yen: number;
  steps: { label: string; ok: boolean }[];
  sources: string[];
  question?: string;
  notified?: true;
  talk?: { from: string; text: string };
  asked?: { names: string[]; text: string };
}

export interface BotDetailView {
  state: { tasks: BotTask[]; memo: string; question: string | null; inbox: { id: string }[]; guarded: boolean; proven: boolean; sites: string[] };
  runs: BotRunView[];
}

/** サイドバーに出す分。 */
export interface BotMark extends MentionBot {
  running: boolean;
  wakeAt: number | null;
  /** 確認を待っている件数。 */
  waiting: number;
}

export interface BotMarks {
  bots: BotMark[];
  botsStopped: boolean;
}

/** Bot の画面で読んだ新しい様子を、サイドバーにも映す。 */
export function marksOf(view: BotsView): BotMarks {
  return {
    bots: view.bots.map((bot) => ({
      id: bot.id, name: bot.config.name, face: bot.config.face, status: bot.status,
      running: bot.summary.runningSince !== null, wakeAt: bot.summary.wakeAt, waiting: view.reviews.filter((review) => review.botId === bot.id).length
    })),
    botsStopped: view.stopped
  };
}

export async function getBotMarks(): Promise<BotMarks> {
  const response = await apiFetch("/api/bots/marks");
  if (!response.ok) throw new Error(`marks_${response.status}`);
  return (await response.json()) as BotMarks;
}

export function whenText(at: number): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return `${dayKey(at) === dayKey(tomorrow.getTime()) ? "明日" : dayLabel(at, Date.now())} ${clockText(at)}`;
}

/** Bot の様子。 */
export function wakeText(bot: Pick<BotMark, "status" | "running" | "wakeAt">, stopped: boolean): string {
  if (bot.running) return "実行中";
  if (bot.status !== "active") return BOT_STATUS_LABEL[bot.status];
  if (stopped) return "すべて停止中";
  if (bot.wakeAt === null) return "待機中";
  return bot.wakeAt <= Date.now() ? "まもなく実行" : `次回 ${whenText(bot.wakeAt)}`;
}

/** 顔の目。持ち主を待っているときは、動いていなくても目を開ける。 */
export function moodOf(bot: Pick<BotMark, "status" | "running" | "waiting">, stopped: boolean): BotMood {
  if (bot.running) return "working";
  if (bot.waiting > 0) return "asking";
  return bot.status === "active" && !stopped ? "awake" : "asleep";
}

export type BotsResult = { ok: true; view: BotsView } | { ok: false; message: string };

export async function getBots(): Promise<BotsView> {
  const response = await apiFetch("/api/bots");
  if (!response.ok) throw new Error(`bots_${response.status}`);
  return (await response.json()) as BotsView;
}

export async function getBotDetail(id: string): Promise<BotDetailView | null> {
  const response = await apiFetch(`/api/bots/detail?id=${encodeURIComponent(id)}`);
  return response.ok ? ((await response.json()) as BotDetailView) : null;
}

export async function getRoom(id: string): Promise<RoomView | null> {
  const response = await apiFetch(`/api/bots/room?id=${encodeURIComponent(id)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`room_${response.status}`);
  return (await response.json()) as RoomView;
}

async function post(path: string, body: Record<string, unknown>): Promise<BotsResult> {
  try {
    const response = await apiFetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const payload = (await response.json().catch(() => ({}))) as BotsView & { constraint?: string };
    return response.ok ? { ok: true, view: payload } : { ok: false, message: payload.constraint ?? "できませんでした。もう一度試してください" };
  } catch {
    return { ok: false, message: "通信できませんでした。もう一度試してください" };
  }
}

export const botActions = {
  save: (id: string | null, config: Record<string, unknown>) => post("/api/bots/save", { ...(id ? { id } : {}), config }),
  /** version は、画面で見ている設定の版。 */
  enable: (id: string, version: number) => post("/api/bots/enable", { id, version }),
  pause: (id: string) => post("/api/bots/pause", { id }),
  run: (id: string) => post("/api/bots/run", { id }),
  tell: (id: string, text: string) => post("/api/bots/tell", { id, text }),
  /** サイトを操作する許可を取り消す。 */
  forbidSite: (id: string, site: string) => post("/api/bots/forbid-site", { id, site }),
  /** 提案に下げていたのを解き、自分で書き込ませる。 */
  trust: (id: string) => post("/api/bots/trust", { id }),
  remove: (id: string) => post("/api/bots/delete", { id }),
  /** picked は、提案のうち承認する書き込みの番号。省くと全部。 */
  decide: (id: string, decision: "approve" | "reject", more: { note?: string; picked?: number[] } = {}) => post("/api/bots/decide", { id, decision, ...more }),
  stopAll: (stopped: boolean) => post("/api/bots/stop-all", { stopped }),
  /** turn を書けば、その話だけを止める。 */
  stopRoom: (id: string, turn?: string) => post("/api/bots/room-stop", { id, ...(turn ? { turn } : {}) }),
  removeRoom: (id: string) => post("/api/bots/room-delete", { id }),
  askFirst: (on: boolean) => post("/api/bots/ask-first", { on })
};

/** 画面の入力。数や並びも、打っている途中の文字のまま持つ。 */
export interface BotForm {
  name: string;
  face: BotFace;
  purpose: string;
  doneWhen: string;
  notifyWhen: string;
  never: string;
  autonomy: BotAutonomy;
  capabilities: string[];
  schedule: "none" | "daily" | "weekly" | "monthly" | "interval";
  time: string;
  weekday: string;
  date: string;
  everyHours: string;
  selfWake: boolean;
  wakeOn: BotWatch[];
  /** 1行に1つ。 */
  pages: string;
  mail: boolean;
  monthYen: string;
}

const rows = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
const two = (value: number) => String(value).padStart(2, "0");

/** face は、新しく作るときの初めの顔。 */
export function formOf(bot: BotView | null, face: BotFace): BotForm {
  const config = bot?.config;
  const schedule = config?.schedule ?? null;
  return {
    name: config?.name ?? "",
    face: config?.face ?? face,
    purpose: config?.purpose ?? "",
    doneWhen: config?.doneWhen ?? "",
    notifyWhen: config?.notifyWhen ?? "",
    never: config?.never.join("\n") ?? "",
    autonomy: config?.autonomy ?? "propose",
    capabilities: config?.capabilities ?? ["web", "cards", "records", "artifacts"],
    schedule: schedule?.kind ?? "none",
    time: schedule && schedule.kind !== "interval" ? `${two(schedule.hour)}:${two(schedule.minute)}` : "09:00",
    weekday: schedule?.kind === "weekly" ? String(schedule.weekday) : "1",
    date: schedule?.kind === "monthly" ? String(schedule.date) : "1",
    everyHours: schedule?.kind === "interval" ? String(schedule.everyHours) : "6",
    selfWake: config?.selfWake ?? true,
    wakeOn: config?.wakeOn ?? [],
    pages: config?.pages.join("\n") ?? "",
    mail: config?.mail ?? true,
    monthYen: String(config?.monthYen ?? 100)
  };
}

/** 送る形にする。数に読めないものは送らず、直す所を返す。 */
export function configOfForm(form: BotForm): { ok: true; config: Record<string, unknown> } | { ok: false; message: string } {
  if (!form.name.trim()) return { ok: false, message: "名前を入れてください" };
  if (!form.purpose.trim()) return { ok: false, message: "目的を入れてください" };
  if (!/^\d+$/.test(form.monthYen.trim())) return { ok: false, message: "1か月の上限は0以上の整数で入れてください" };
  const [hour, minute] = form.time.split(":").map(Number);
  if (form.schedule !== "none" && form.schedule !== "interval" && (!Number.isInteger(hour) || !Number.isInteger(minute))) return { ok: false, message: "時刻を入れてください" };
  const schedule = form.schedule === "none" ? null
    : form.schedule === "interval" ? { kind: "interval", everyHours: Number(form.everyHours) }
      : { kind: form.schedule, hour, minute, ...(form.schedule === "weekly" ? { weekday: Number(form.weekday) } : {}), ...(form.schedule === "monthly" ? { date: Number(form.date) } : {}) };
  return {
    ok: true,
    config: {
      name: form.name.trim(),
      face: form.face,
      purpose: form.purpose.trim(),
      doneWhen: form.doneWhen.trim(),
      notifyWhen: form.notifyWhen.trim(),
      never: rows(form.never),
      autonomy: form.autonomy,
      capabilities: form.capabilities,
      schedule,
      selfWake: form.selfWake,
      wakeOn: form.wakeOn,
      pages: rows(form.pages),
      mail: form.mail,
      monthYen: Number(form.monthYen)
    }
  };
}
