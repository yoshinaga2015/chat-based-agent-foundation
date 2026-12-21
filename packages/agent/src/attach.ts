// チャット添付。画像はマルチモーダル、PDF は画面が描いたページ画像を観察に回す。
import type { ChatContentPart } from "./chat";

export const SPEAK_ATTACH_MAX_BYTES = 3 * 1024 * 1024;
/** 1回に添付できる資料の数。同じ記録の資料を何枚か、違う記録の資料をまとめて、の両方に足りる数。 */
export const SPEAK_ATTACH_MAX_COUNT = 8;
/** 1回の添付の合計。Worker のメモリ（128MB）に Base64 とページ画像が載っても余るように抑える。 */
export const SPEAK_ATTACH_MAX_TOTAL_BYTES = 12 * 1024 * 1024;
/** PDF のうち画像にして観察へ回すページ数の上限。1 枚ものの資料は 1〜2 ページで、長い資料でも要点は冒頭にある。 */
export const SPEAK_PDF_MAX_PAGES = 4;
export const SPEAK_PAGE_MAX_BYTES = 1024 * 1024;
/** PDF のページに埋め込まれた文字の上限。図面 1 ページは多くても 3000 字ほど。 */
export const SPEAK_PAGE_TEXT_MAX_CHARS = 6000;

export type AttachMedia = "image/png" | "image/jpeg" | "application/pdf";

/** PDF の 1 ページを画面で描いた JPEG。 */
export interface SpeakPageImage {
  media: "image/jpeg";
  dataBase64: string;
  /**
   * そのページに埋め込まれた文字（PDF の文字情報から取り出したもの）。スキャンした PDF には無い。
   * 字は正確だが、並びや改行は崩れていることがある。画像の観察で字を読み違えないよう、観察に添える。
   */
  text?: string;
}

export interface SpeakAttachment {
  name: string;
  media: AttachMedia;
  /** 生バイトの Base64（data: 接頭辞なし） */
  dataBase64: string;
  /** PDF だけが持つ。先頭から SPEAK_PDF_MAX_PAGES ページまで。 */
  pages?: SpeakPageImage[];
  /** PDF の総ページ数。pages より多ければ、残りは読んでいない。 */
  pageCount?: number;
  /** この資料から新しい記録を作る。既存の記録の資料として扱わない。どう作るかはパックが決める。 */
  newRecord?: boolean;
  /** 利用者がどの記録の資料として添えたか（記録の id）。決めていなければ無い。どう使うかはパックが決める。 */
  target?: string;
}

export type AttachParse =
  | { ok: true; attachments: SpeakAttachment[] }
  | { ok: false; reason: "too_many" | "too_large" | "bad_media" | "bad_payload" | "bad_pages" };

const MEDIA = new Set<string>(["image/png", "image/jpeg", "application/pdf"]);

export function parseSpeakAttachments(raw: unknown): AttachParse {
  if (raw === undefined || raw === null) return { ok: true, attachments: [] };
  if (!Array.isArray(raw)) return { ok: false, reason: "bad_payload" };
  if (raw.length > SPEAK_ATTACH_MAX_COUNT) return { ok: false, reason: "too_many" };
  const attachments: SpeakAttachment[] = [];
  let total = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") return { ok: false, reason: "bad_payload" };
    const row = item as Record<string, unknown>;
    const name = typeof row.name === "string" ? row.name.trim() : "";
    const media = typeof row.media === "string" ? row.media : "";
    const dataBase64 = typeof row.dataBase64 === "string" ? row.dataBase64.replace(/\s/g, "") : "";
    const newRecord = row.newRecord === true ? { newRecord: true as const } : {};
    const targetText = typeof row.target === "string" ? row.target.trim() : "";
    if (targetText.length > 64) return { ok: false, reason: "bad_payload" };
    const target = targetText ? { target: targetText } : {};
    if (!name || !dataBase64 || !MEDIA.has(media)) return { ok: false, reason: "bad_media" };
    const bytes = byteLengthOfBase64(dataBase64);
    if (bytes <= 0) return { ok: false, reason: "bad_payload" };
    if (bytes > SPEAK_ATTACH_MAX_BYTES) return { ok: false, reason: "too_large" };
    total += bytes;
    if (total > SPEAK_ATTACH_MAX_TOTAL_BYTES) return { ok: false, reason: "too_large" };
    if (media !== "application/pdf") {
      if (row.pages !== undefined || row.pageCount !== undefined) return { ok: false, reason: "bad_pages" };
      attachments.push({ name, media: media as AttachMedia, dataBase64, ...newRecord, ...target });
      continue;
    }
    const pages = parsePages(row.pages, row.pageCount);
    if (!pages) return { ok: false, reason: "bad_pages" };
    attachments.push({ name, media: "application/pdf", dataBase64, ...pages, ...newRecord, ...target });
  }
  return { ok: true, attachments };
}

function parsePages(raw: unknown, rawCount: unknown): { pages: SpeakPageImage[]; pageCount: number } | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > SPEAK_PDF_MAX_PAGES) return null;
  if (typeof rawCount !== "number" || !Number.isInteger(rawCount) || rawCount < raw.length) return null;
  const pages: SpeakPageImage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    const dataBase64 = typeof row.dataBase64 === "string" ? row.dataBase64.replace(/\s/g, "") : "";
    if (row.media !== "image/jpeg" || !dataBase64) return null;
    const bytes = byteLengthOfBase64(dataBase64);
    if (bytes <= 0 || bytes > SPEAK_PAGE_MAX_BYTES) return null;
    if (row.text !== undefined && typeof row.text !== "string") return null;
    const text = typeof row.text === "string" ? [...row.text.trim()].slice(0, SPEAK_PAGE_TEXT_MAX_CHARS).join("") : "";
    pages.push({ media: "image/jpeg", dataBase64, ...(text ? { text } : {}) });
  }
  return { pages, pageCount: rawCount };
}

export function decodeAttachment(attachment: SpeakAttachment): Uint8Array {
  const binary = atob(attachment.dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * ライブターン用の user content。
 * Chat Completions は image を受け付けないため、画像は事前観察文を userText に載せる。
 * ここへ渡す attachments は、モデルの設定がなく観察できなかった PDF の注記用のみ。
 */
export function userContentWithAttachments(
  userText: string,
  attachments: readonly SpeakAttachment[] = []
): string | ChatContentPart[] {
  const pdfs = attachments.filter((item) => item.media === "application/pdf");
  if (pdfs.length === 0) return userText;
  const text = userText.trim() || "添付資料を確認し、内容に触れて短く答えてください。";
  const parts: ChatContentPart[] = [{ type: "text", text }];
  for (const attachment of pdfs) {
    parts.push({
      type: "text",
      text: `【添付PDF: ${attachment.name}】台帳に記録済み。中身は観察していないため、ファイル名だけを前提にしてください。`
    });
  }
  return parts;
}

function byteLengthOfBase64(data: string): number {
  try {
    return Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  } catch {
    return 0;
  }
}
