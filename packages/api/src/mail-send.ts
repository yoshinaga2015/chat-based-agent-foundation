/** 確認してから送るメール。パックに文面を確かめ直させ、Gmail が通ったあとだけ記録する。 */
import { domainPack, gmailSend, mailCapReached, recordSentMail, type Desk, type GmailCredentials } from "agent";

export type MailSendResult =
  | { ok: true; desk: Desk }
  | { ok: false; reason: string; detail?: string; status: number };

export async function sendConfirmedMail(input: {
  desk: Desk;
  raw: unknown;
  now: number;
  from: string;
  credentials: GmailCredentials | null;
  fetcher?: typeof fetch;
}): Promise<MailSendResult> {
  const mail = domainPack().mail;
  if (!mail) return { ok: false, reason: "unavailable", status: 404 };
  const body = input.raw && typeof input.raw === "object" ? (input.raw as Record<string, unknown>) : {};
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (!address || !body.payload || typeof body.payload !== "object") return { ok: false, reason: "missing_field", status: 400 };
  if (!input.desk.sendEnabled) return { ok: false, reason: "send_blocked", status: 400 };
  const confirmed = mail.confirm(input.desk.domain, body.payload, address);
  if (!confirmed.ok) return { ok: false, reason: confirmed.reason, ...(confirmed.detail ? { detail: confirmed.detail } : {}), status: 400 };
  if (mailCapReached(input.desk.sends, input.now)) return { ok: false, reason: "daily_cap", status: 400 };
  const from = input.from.trim();
  if (!input.credentials || !from) return { ok: false, reason: "gmail_unconfigured", status: 400 };
  const recorded = recordSentMail(input.desk.board, confirmed, input.now);
  if (!recorded.ok) return { ok: false, reason: "invalid_value", detail: recorded.reason, status: 400 };
  try {
    await gmailSend(input.credentials, { from, to: confirmed.to, subject: confirmed.subject, text: confirmed.body }, input.fetcher);
  } catch {
    return { ok: false, reason: "gmail_failed", status: 502 };
  }
  return {
    ok: true,
    desk: {
      ...input.desk,
      board: recorded.board,
      sends: [...input.desk.sends, recorded.record],
      posts: [...input.desk.posts, recorded.record.audit]
    }
  };
}
