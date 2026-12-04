// 買付、資料請求、指値の打診。本文はテンプレート。送る事実は画面のボタンだけが残す。
import { applyCardChange, type Board } from "./kanban";

export const MAIL_TEMPLATE_IDS = ["purchase-offer", "document-request", "price-inquiry"] as const;
export const MAIL_DAILY_CAP = 5;
export const MAIL_NOTE_CHARS = 400;
export const MAIL_PURPOSE_CHARS = 80;
export const MAIL_GROUNDS_CHARS = 200;
export const MAIL_SUBJECT_CHARS = 80;
export const MAIL_BODY_CHARS = 2000;

export type MailKind = (typeof MAIL_TEMPLATE_IDS)[number];

export type MailReason =
  | "send_blocked"
  | "unknown_template"
  | "no_address"
  | "address_not_candidate"
  | "note_too_long"
  | "missing_field"
  | "daily_cap"
  | "invalid_value";

export interface MailDocument {
  id: string;
  propertyId: string;
  text: string;
}

export interface AddressCandidate {
  address: string;
  documentId: string;
  propertyId: string;
  line: number;
}

export interface MailFields {
  kind: string;
  propertyId: string;
  propertyName: string;
  location: string;
  offerYen: number | null;
  purpose: string;
  senderName: string;
  senderContact: string;
  note: string;
  /** 指値の希望額。買付の提示価格とは別。 */
  askedYen: number | null;
  /** 指値の根拠。利用者が言った言葉だけ。 */
  grounds: string;
  address: string;
}

export interface MailRecord {
  kind: MailKind;
  subject: string;
  address: string;
  sentAt: number;
  body: string;
  audit: string;
}

export interface MailPreview {
  kind: MailKind;
  subject: string;
  body: string;
  address: string;
  line: number;
  documentId: string;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function mailTemplates(): ReadonlySet<string> {
  return new Set(MAIL_TEMPLATE_IDS);
}

export function extractAddresses(documents: readonly MailDocument[], propertyId: string): AddressCandidate[] {
  const seen = new Set<string>();
  const found: AddressCandidate[] = [];
  for (const document of documents) {
    if (document.propertyId !== propertyId) continue;
    const lines = document.text.split(/\r?\n/);
    lines.forEach((line, index) => {
      EMAIL.lastIndex = 0;
      for (const match of line.matchAll(EMAIL)) {
        const address = match[0];
        const key = address.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ address, documentId: document.id, propertyId, line: index + 1 });
      }
    });
  }
  return found;
}

export function previewMail(
  fields: MailFields,
  documents: readonly MailDocument[]
): { ok: true; preview: MailPreview; candidates: AddressCandidate[] } | { ok: false; reason: MailReason; detail?: string } {
  const candidates = extractAddresses(documents, fields.propertyId);
  if (!isKind(fields.kind)) return { ok: false, reason: "unknown_template" };
  if (candidates.length === 0) return { ok: false, reason: "no_address" };
  const selected = candidates.find((candidate) => candidate.address.toLowerCase() === fields.address.trim().toLowerCase());
  if (!selected) return { ok: false, reason: "address_not_candidate" };
  const rendered = render(fields);
  if (!rendered.ok) return rendered;
  return {
    ok: true,
    candidates,
    preview: {
      kind: fields.kind,
      subject: rendered.subject,
      body: rendered.body,
      address: selected.address,
      line: selected.line,
      documentId: selected.documentId
    }
  };
}

export function commitMail(
  fields: MailFields,
  documents: readonly MailDocument[],
  gate: {
    button: boolean;
    sendEnabled: boolean;
    sentAt: number;
    prior: readonly { sentAt: number }[];
    /** 確認カードに出た件名と本文。あるときは、これを送った全文として記録する。 */
    letter?: { subject: string; body: string };
  },
  board: Board
): { ok: true; record: MailRecord; board: Board; audit: string } | { ok: false; reason: MailReason; detail?: string } {
  if (!gate.button || !gate.sendEnabled) return { ok: false, reason: "send_blocked" };
  const preview = previewMail(fields, documents);
  if (!preview.ok) return preview;
  const day = jstDate(gate.sentAt);
  const sentToday = gate.prior.filter((item) => jstDate(item.sentAt) === day).length;
  if (sentToday >= MAIL_DAILY_CAP) return { ok: false, reason: "daily_cap" };
  const subject = gate.letter?.subject ?? preview.preview.subject;
  const body = gate.letter?.body ?? preview.preview.body;
  const record: MailRecord = {
    kind: preview.preview.kind,
    subject,
    address: preview.preview.address,
    sentAt: gate.sentAt,
    body,
    audit: `件名: ${subject}　宛先: ${preview.preview.address}`
  };
  const applied = applyCardChange(board, {
    create: true,
    id: `mail-${gate.sentAt}`,
    title: mailRecordTitle(preview.preview.kind),
    state: "完了",
    body: `${record.audit}\n種別: ${preview.preview.kind}\n送信日時: ${new Date(gate.sentAt).toISOString()}`
  }, gate.sentAt);
  if (!applied.ok) return { ok: false, reason: "invalid_value", detail: applied.reason };
  return { ok: true, record, board: applied.board, audit: record.audit };
}

function render(fields: MailFields): { ok: true; subject: string; body: string } | { ok: false; reason: MailReason; detail?: string } {
  const propertyName = fields.propertyName.trim();
  const location = fields.location.trim();
  const senderName = fields.senderName.trim();
  const senderContact = fields.senderContact.trim();
  const note = fields.note.trim();
  if (!propertyName || !location || !senderName || !senderContact) return { ok: false, reason: "missing_field" };
  if ([...note].length > MAIL_NOTE_CHARS) return { ok: false, reason: "note_too_long" };
  const tail = note ? `\n\n補足:\n${note}` : "";
  if (fields.kind === "purchase-offer") {
    if (fields.offerYen === null || !Number.isInteger(fields.offerYen) || fields.offerYen < 0) {
      return { ok: false, reason: "invalid_value", detail: "提示価格は0以上の整数" };
    }
    return {
      ok: true,
      subject: `買付の申込み（${propertyName}）`,
      body: `${propertyName}\n所在地: ${location}\n提示価格: ${fields.offerYen}円\n送信者: ${senderName}\n連絡先: ${senderContact}${tail}`
    };
  }
  if (fields.kind === "price-inquiry") {
    if (fields.askedYen === null || !Number.isInteger(fields.askedYen) || fields.askedYen < 0) {
      return { ok: false, reason: "invalid_value", detail: "希望額は0以上の整数" };
    }
    const grounds = fields.grounds.trim();
    if (!grounds) return { ok: false, reason: "missing_field", detail: "根拠" };
    if ([...grounds].length > MAIL_GROUNDS_CHARS) {
      return { ok: false, reason: "invalid_value", detail: "根拠は200字まで" };
    }
    return {
      ok: true,
      subject: `指値の打診（${propertyName}）`,
      body: `${propertyName}\n所在地: ${location}\n希望額: ${fields.askedYen}円\n根拠: ${grounds}\n送信者: ${senderName}\n連絡先: ${senderContact}${tail}`
    };
  }
  if (fields.kind !== "document-request") return { ok: false, reason: "unknown_template" };
  const purpose = fields.purpose.trim();
  if (!purpose) return { ok: false, reason: "missing_field" };
  if ([...purpose].length > MAIL_PURPOSE_CHARS) return { ok: false, reason: "invalid_value", detail: "請求趣旨は80字まで" };
  return {
    ok: true,
    subject: `詳細資料の請求（${propertyName}）`,
    body: `${propertyName}\n所在地: ${location}\n請求趣旨: ${purpose}\n送信者: ${senderName}\n連絡先: ${senderContact}${tail}`
  };
}

export function mailRecordTitle(kind: MailKind): string {
  if (kind === "purchase-offer") return "買付の申込みを記録した";
  if (kind === "price-inquiry") return "指値の打診を記録した";
  return "詳細資料の請求を記録した";
}

/** 確認カードを開く。送信しない。宛先は資料本文の候補だけ。省略時は先頭の候補。 */
export function openBrokerMail(
  documents: readonly MailDocument[],
  raw: unknown
):
  | {
      ok: true;
      drafted: true;
      sent: false;
      subject: string;
      body: string;
      candidates: AddressCandidate[];
      fields: MailFields;
    }
  | { ok: false; reason: MailReason; detail?: string } {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "missing_field" };
  const row = raw as Record<string, unknown>;
  const kind = typeof row.kind === "string" ? row.kind : "";
  if (!isKind(kind)) return { ok: false, reason: "unknown_template" };
  let propertyId = typeof row.propertyId === "string" ? row.propertyId.trim() : "";
  let candidates = extractAddresses(documents, propertyId);
  if (candidates.length === 0) {
    const known = [...new Set(documents.flatMap((document) => extractAddresses([document], document.propertyId).length > 0 ? [document.propertyId] : []))];
    if (known.length === 1) {
      propertyId = known[0] ?? "";
      candidates = extractAddresses(documents, propertyId);
    } else {
      return {
        ok: false,
        reason: "no_address",
        detail: known.length > 0 ? `宛先がある物件は ${known.join("、")}` : "資料本文にアドレスがない"
      };
    }
  }
  const requested = typeof row.address === "string" ? row.address.trim() : "";
  const selected = requested
    ? candidates.find((candidate) => candidate.address.toLowerCase() === requested.toLowerCase())
    : candidates[0];
  if (!selected) return { ok: false, reason: "address_not_candidate" };
  const fields: MailFields = {
    kind,
    propertyId,
    propertyName: typeof row.propertyName === "string" ? row.propertyName : "",
    location: typeof row.location === "string" ? row.location : "",
    offerYen: yenOf(row.offerYen),
    purpose: typeof row.purpose === "string" ? row.purpose : "",
    senderName: typeof row.senderName === "string" ? row.senderName : "",
    senderContact: typeof row.senderContact === "string" ? row.senderContact : "",
    note: typeof row.note === "string" ? row.note : "",
    askedYen: yenOf(row.askedYen),
    grounds: typeof row.grounds === "string" ? row.grounds : "",
    address: selected.address
  };
  const letter = readLetter(row);
  if (!letter.ok) return letter;
  const preview = previewMail(fields, documents);
  if (!preview.ok) return preview;
  return {
    ok: true,
    drafted: true,
    sent: false,
    subject: letter.subject,
    body: letter.body,
    candidates: preview.candidates,
    fields
  };
}

function readLetter(row: Record<string, unknown>): { ok: true; subject: string; body: string } | { ok: false; reason: MailReason; detail?: string } {
  const subject = typeof row.subject === "string" ? row.subject.trim() : "";
  const body = typeof row.body === "string" ? row.body.trim() : "";
  if (!subject || !body) return { ok: false, reason: "missing_field", detail: "件名と本文" };
  if (/[\r\n]/.test(subject)) return { ok: false, reason: "invalid_value", detail: "件名に改行は入れない" };
  if ([...subject].length > MAIL_SUBJECT_CHARS) return { ok: false, reason: "invalid_value", detail: "件名は80字まで" };
  if ([...body].length > MAIL_BODY_CHARS) return { ok: false, reason: "invalid_value", detail: "本文は2000字まで" };
  return { ok: true, subject, body };
}

function yenOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function isKind(kind: string): kind is MailKind {
  return (MAIL_TEMPLATE_IDS as readonly string[]).includes(kind);
}

function jstDate(ms: number): string {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
