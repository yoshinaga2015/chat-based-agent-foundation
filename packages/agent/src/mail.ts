// 確認してから送るメールの、殻の部分。1日の上限と、送った記録だけを持つ。
// 文面の種類、宛先の決め方、送る前の確認はパック（DomainPack.mail）が持つ。
import { applyCardChange, type Board } from "./kanban";

export const MAIL_DAILY_CAP = 5;

export interface MailRecord {
  /** パックが決めた文面の種類。 */
  kind: string;
  subject: string;
  address: string;
  sentAt: number;
  body: string;
  audit: string;
}

/** パックが送る直前に確かめた文面。殻はこれだけを送る。 */
export interface ConfirmedMail {
  to: string;
  subject: string;
  body: string;
  kind: string;
  /** カンバンの完了カードの題。 */
  recordTitle: string;
}

export function mailCapReached(prior: readonly { sentAt: number }[], now: number): boolean {
  const day = jstDate(now);
  return prior.filter((item) => jstDate(item.sentAt) === day).length >= MAIL_DAILY_CAP;
}

/** 送れたあとに残す記録。送信履歴、カンバンの完了カード、ポストの一文。 */
export function recordSentMail(
  board: Board,
  mail: ConfirmedMail,
  now: number
): { ok: true; record: MailRecord; board: Board } | { ok: false; reason: string } {
  const audit = `件名: ${mail.subject}　宛先: ${mail.to}`;
  const record: MailRecord = { kind: mail.kind, subject: mail.subject, address: mail.to, sentAt: now, body: mail.body, audit };
  const applied = applyCardChange(board, {
    create: true,
    id: `mail-${now}`,
    title: mail.recordTitle,
    state: "完了",
    body: `${audit}\n種別: ${mail.kind}\n送信日時: ${new Date(now).toISOString()}`
  }, now);
  if (!applied.ok) return { ok: false, reason: applied.reason };
  return { ok: true, record, board: applied.board };
}

function jstDate(ms: number): string {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
