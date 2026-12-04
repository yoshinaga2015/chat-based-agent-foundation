/** 仲介メールの送信。確認を取り直し、Gmail が通ったあとだけ記録する。 */
import {
  commitMail,
  gmailSend,
  openBrokerMail,
  type Desk,
  type GmailCredentials,
  type MailDocument
} from "agent";

export type BrokerDeliverResult =
  | { ok: true; desk: Desk }
  | { ok: false; reason: string; detail?: string; status: number };

export async function deliverBrokerMail(input: {
  desk: Desk;
  documents: readonly MailDocument[];
  raw: unknown;
  now: number;
  from: string;
  credentials: GmailCredentials | null;
  fetcher?: typeof fetch;
}): Promise<BrokerDeliverResult> {
  const opened = openBrokerMail(input.documents, input.raw);
  if (!opened.ok) return { ok: false, reason: opened.reason, detail: opened.detail, status: 400 };
  if (!input.desk.sendEnabled) return { ok: false, reason: "send_blocked", status: 400 };
  const gated = commitMail(
    opened.fields,
    input.documents,
    {
      button: true,
      sendEnabled: true,
      sentAt: input.now,
      prior: input.desk.sends,
      letter: { subject: opened.subject, body: opened.body }
    },
    input.desk.board
  );
  if (!gated.ok) return { ok: false, reason: gated.reason, detail: gated.detail, status: 400 };
  const from = input.from.trim();
  if (!input.credentials || !from) return { ok: false, reason: "gmail_unconfigured", status: 400 };
  try {
    await gmailSend(
      input.credentials,
      { from, to: opened.fields.address, subject: opened.subject, text: opened.body },
      input.fetcher
    );
  } catch {
    return { ok: false, reason: "gmail_failed", status: 502 };
  }
  return {
    ok: true,
    desk: {
      ...input.desk,
      board: gated.board,
      sends: [...input.desk.sends, gated.record],
      posts: [...input.desk.posts, gated.audit]
    }
  };
}
