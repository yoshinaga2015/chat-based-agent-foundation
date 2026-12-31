/**
 * 会話の一覧とメール送信の設定を、チャットから変えるツール（manage_thread、set_mail_sending）。
 * ターンの中では変えず、やりたい操作（SessionOp）を結果に残す。殻がターンの返答を会話に書いたあとで当てる
 * （返答は頼まれた会話に残り、そのあとで新しい会話へ移ったり名前が変わったりする）。
 */
import { CHAT_MODEL_CHOICES, isSelectableChatModel } from "./config";
import { botBriefLines, type BotBrief, type BotOp } from "./botTools";
import type { CanvasSessionOp } from "./canvasTools";
import type { UnattendedCost } from "./pricing";

export interface ThreadBrief {
  id: string;
  title: string;
  model: string | null;
  active: boolean;
}

export type SessionOp =
  | { kind: "thread_create"; title?: string }
  | { kind: "thread_select"; id: string }
  | { kind: "thread_rename"; id: string; title: string }
  | { kind: "thread_model"; id: string; model: string }
  | { kind: "mail_sending"; enabled: boolean }
  /** newId は、新しく作るときの id。同じ返答の中で、作ったものを Canvas に置けるようにする。 */
  | { kind: "artifact_save"; id?: string; newId?: string; title: string; body: string; source?: string }
  | { kind: "artifact_delete"; id: string }
  | { kind: "bot"; op: BotOp }
  | ({ kind: "canvas" } & CanvasSessionOp);

export const THREAD_TITLE_MAX = 80;

type Refusal = { ok: false; reason: "invalid_value" | "record_not_found" | "unavailable"; detail: { constraint: string; id?: string } };

export function manageThreadTool(
  input: { threads?: readonly ThreadBrief[]; env: Readonly<Record<string, string | undefined>> },
  ops: SessionOp[],
  args: unknown
): Record<string, unknown> | Refusal {
  const threads = input.threads;
  if (!threads) return { ok: false, reason: "unavailable", detail: { constraint: "この対話では会話の一覧を扱えない" } };
  const record = args && typeof args === "object" ? args as Record<string, unknown> : {};
  const op = record.op;
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string).trim() : "");
  const active = threads.find((thread) => thread.active)?.id ?? null;
  const target = text("id") || active;
  const known = (id: string | null) => id !== null && threads.some((thread) => thread.id === id);

  if (op === "list") {
    return {
      ok: true,
      threads: threads.map((thread) => ({ id: thread.id, title: thread.title, model: thread.model, active: thread.active })),
      models: CHAT_MODEL_CHOICES.map((choice) => ({ id: choice.id, label: choice.label }))
    };
  }
  if (op === "create") {
    const title = text("title").slice(0, THREAD_TITLE_MAX);
    ops.push({ kind: "thread_create", ...(title ? { title } : {}) });
    return { ok: true, accepted: true, note: "この返答のあとで新しい会話を作って開く" };
  }
  if (op === "select") {
    if (!known(target) || !text("id")) return { ok: false, reason: "record_not_found", detail: { constraint: "id は会話の一覧（op: list）の id", id: text("id") } };
    ops.push({ kind: "thread_select", id: target! });
    return { ok: true, accepted: true, note: "この返答のあとでその会話を開く" };
  }
  if (op === "rename") {
    const title = text("title");
    if (!title) return { ok: false, reason: "invalid_value", detail: { constraint: "title に新しい名前を入れる" } };
    if (!known(target)) return { ok: false, reason: "record_not_found", detail: { constraint: "id は会話の一覧（op: list）の id。省くと今の会話", id: target ?? "" } };
    ops.push({ kind: "thread_rename", id: target!, title: title.slice(0, THREAD_TITLE_MAX) });
    return { ok: true, accepted: true };
  }
  if (op === "model") {
    const model = text("model");
    if (!isSelectableChatModel(input.env, model)) {
      return { ok: false, reason: "invalid_value", detail: { constraint: `model は ${CHAT_MODEL_CHOICES.map((choice) => choice.id).join(" | ")} のどれか` } };
    }
    if (!known(target)) return { ok: false, reason: "record_not_found", detail: { constraint: "id は会話の一覧（op: list）の id。省くと今の会話", id: target ?? "" } };
    ops.push({ kind: "thread_model", id: target!, model });
    return { ok: true, accepted: true, note: "次の発話からそのモデルで答える" };
  }
  return { ok: false, reason: "invalid_value", detail: { constraint: "op は list | create | select | rename | model" } };
}

export function setMailSendingTool(input: { mailSending?: boolean }, ops: SessionOp[], args: unknown): Record<string, unknown> | Refusal {
  if (input.mailSending === undefined) return { ok: false, reason: "unavailable", detail: { constraint: "この対話ではメール送信の設定を扱えない" } };
  const enabled = args && typeof args === "object" ? (args as Record<string, unknown>).enabled : undefined;
  if (typeof enabled !== "boolean") return { ok: false, reason: "invalid_value", detail: { constraint: "enabled は true か false" } };
  ops.push({ kind: "mail_sending", enabled });
  return {
    ok: true,
    accepted: true,
    enabled,
    note: enabled ? "メールの送信を有効にする。送るのは、利用者が文面と宛先を確かめて押したときだけ" : "メールの送信を止める"
  };
}

/** 画面状態に載せる行。 */
export function sessionBriefLines(input: { threads?: readonly ThreadBrief[]; mailSending?: boolean; unattendedCost?: UnattendedCost; bots?: readonly BotBrief[] }): string[] {
  const lines: string[] = [];
  if (input.threads) {
    const rows = input.threads.map((thread) => `${thread.id}「${thread.title}」${thread.active ? "（今の会話）" : ""}`);
    lines.push(`会話: ${rows.length > 0 ? rows.join("、") : "なし"}`);
  }
  lines.push(...botBriefLines(input.bots));
  if (input.mailSending !== undefined) lines.push(`メール送信: ${input.mailSending ? "有効" : "停止中"}`);
  if (input.unattendedCost) {
    const { caps, dayYen, monthYen } = input.unattendedCost;
    lines.push(`自動実行の費用: 今日 ${roundYen(dayYen)}円（上限${caps.perDayYen}円）、今月 ${roundYen(monthYen)}円（上限${caps.perMonthYen}円）。上限は利用者が設定の画面で変える`);
  }
  return lines;
}

function roundYen(yen: number): number {
  return Math.round(yen * 10) / 10;
}
