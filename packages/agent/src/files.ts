/**
 * 預けたファイル（画像、PDF、動画、音声、Word、Excel、PowerPoint、テキスト）の、種類と読み取りの形。
 * 読み取りは、預けたときに画面（ブラウザ）が1回だけ行い、区切りごとの文と画像と音声に分けて置く（web の fileReading.ts）。
 * エージェントは read_file でその区切りを順に読む。画像と音声は、頼まれたときに初めて文字に起こす。
 */

export type FileKind = "image" | "pdf" | "video" | "audio" | "sheet" | "word" | "slides" | "text" | "other";

/** 利用者と、エージェントに見せる種類の名前。 */
export const FILE_KIND_LABEL: Readonly<Record<FileKind, string>> = {
  image: "画像", pdf: "PDF", video: "動画", audio: "音声", sheet: "Excel", word: "Word", slides: "PowerPoint", text: "テキスト", other: "ファイル"
};

const MEDIA: Readonly<Record<string, string>> = {
  csv: "text/csv", tsv: "text/tab-separated-values", txt: "text/plain", md: "text/markdown", json: "application/json", html: "text/html", xml: "text/xml",
  pdf: "application/pdf",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", heic: "image/heic", heif: "image/heif", bmp: "image/bmp", svg: "image/svg+xml", tif: "image/tiff", tiff: "image/tiff",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska", avi: "video/x-msvideo",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", aac: "audio/aac", flac: "audio/flac",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsm: "application/vnd.ms-excel.sheet.macroenabled.12", xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ppt: "application/vnd.ms-powerpoint"
};

const extension = (name: string): string => (name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "");

/** ファイル名から決めた種類。分からなければ application/octet-stream。 */
export function mediaOfName(name: string): string {
  return MEDIA[extension(name)] ?? "application/octet-stream";
}

/** ブラウザが種類を付けないファイル（Markdown など）は、名前から決める。 */
export function mediaOf(name: string, type: string): string {
  const media = type.split(";")[0]!.trim().toLowerCase();
  return media && media !== "application/octet-stream" ? media : mediaOfName(name);
}

export function fileKind(name: string, type: string): FileKind {
  const media = mediaOf(name, type);
  if (media === "application/pdf") return "pdf";
  if (media.startsWith("image/")) return "image";
  if (media.startsWith("video/")) return "video";
  if (media.startsWith("audio/")) return "audio";
  if (media.includes("spreadsheetml") || media === MEDIA["xlsm"] || media === MEDIA["xls"]) return "sheet";
  if (media.includes("wordprocessingml") || media === MEDIA["doc"]) return "word";
  if (media.includes("presentationml") || media === MEDIA["ppt"]) return "slides";
  if (media.startsWith("text/") || media === "application/json" || media === "application/xml") return "text";
  return "other";
}

/** 古い形式（.doc、.xls、.ppt）。中が XML でないので読めない。 */
export function isOldOffice(name: string, type: string): boolean {
  return ["doc", "xls", "ppt"].some((ext) => mediaOf(name, type) === MEDIA[ext]);
}

/** ファイルの1区切り。ページ、スライド、表の一部、映像か音声のある時間帯。 */
export interface FilePart {
  /** 「3ページ」「シート「売上」1〜80行」など。 */
  label: string;
  text?: string;
  /** 文字に起こしていない画像（i1 など）か音声（a1 など）の名前。 */
  image?: string;
  audio?: string;
}

export interface FileReading extends FileOutline {
  parts: FilePart[];
}

/** 読み取りの全体のこと。区切りの中身は、FILE_PARTS_STEP ずつに分けて別に置く。長いファイルの1か所を読むのに、全部を開かないため。 */
export interface FileOutline {
  /** 読めていない所。「21ページから後は画像なので読んでいない」など。 */
  note?: string;
  /** 表のシートなど、まとまりの名前と、始まる区切り（1から）。 */
  sections?: { name: string; from: number }[];
}

export const FILE_MAX_BYTES = 90 * 1024 * 1024;
export const FILE_MAX_LABEL = "90MB";
/** 1区切りの文の長さ。ツールの結果（TOOL_RESULT_CHARS）に1つは必ず入る大きさ。 */
export const FILE_PART_CHARS = 5_000;
export const FILE_PARTS_MAX = 600;
export const FILE_PARTS_STEP = 10;
const SECTIONS_MAX = 100;
/** 読み取りで置くものの名前。 */
export const READING_TEXT = /^t\d{1,2}$/;
export const READING_IMAGE = /^i\d{1,3}$/;
export const READING_AUDIO = /^a\d{1,3}$/;

/** 外から来た区切りの並びを、置ける形にする。読めなければ null。 */
export function filePartsInput(raw: unknown): FilePart[] | null {
  if (!Array.isArray(raw) || raw.length > FILE_PARTS_STEP) return null;
  const parts: FilePart[] = [];
  for (const row of raw as unknown[]) {
    const part = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    const [label, text, image, audio] = [part["label"], part["text"], part["image"], part["audio"]];
    if (typeof label !== "string" || label.length > 200) return null;
    if (text !== undefined && (typeof text !== "string" || [...text].length > FILE_PART_CHARS)) return null;
    if (image !== undefined && (typeof image !== "string" || !READING_IMAGE.test(image))) return null;
    if (audio !== undefined && (typeof audio !== "string" || !READING_AUDIO.test(audio))) return null;
    parts.push({ label, ...(text ? { text } : {}), ...(image ? { image } : {}), ...(audio ? { audio } : {}) });
  }
  return parts;
}

/** 外から来た全体のことを、置ける形にする。total は区切りの数。 */
export function fileOutlineInput(raw: unknown): (FileOutline & { total: number }) | null {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const total = input["total"];
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0 || total > FILE_PARTS_MAX) return null;
  const note = typeof input["note"] === "string" ? input["note"].slice(0, 400) : "";
  const sections = (Array.isArray(input["sections"]) ? (input["sections"] as unknown[]) : []).slice(0, SECTIONS_MAX).flatMap((row) => {
    const { name, from } = (row ?? {}) as Record<string, unknown>;
    return typeof name === "string" && typeof from === "number" ? [{ name: name.slice(0, 100), from }] : [];
  });
  return { total, ...(note ? { note } : {}), ...(sections.length > 0 ? { sections } : {}) };
}

/** read_file への頼み。id を省くと一覧。 */
export interface FileAsk {
  id?: string;
  /** 何番目の区切りから読むか（1から）。 */
  from?: number;
  /** 絵や写真や映像で、特に見たいこと。 */
  look?: string;
}

/** 預けたファイルを読む口。置き場がない配備では null。api がリクエストごとに入れる。 */
export type FileReader = (ask: FileAsk) => Promise<Record<string, unknown>>;

let installed: FileReader | null = null;

export function installFiles(reader: FileReader | null): void {
  installed = reader;
}

export const READ_FILE_TOOL = "read_file";

export async function readFileTool(args: unknown): Promise<Record<string, unknown>> {
  if (!installed) return { ok: false, reason: "unavailable", detail: { constraint: "ファイルの置き場がない" } };
  const input = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const text = (key: string) => (typeof input[key] === "string" ? (input[key] as string).trim() : "");
  const from = typeof input["from"] === "number" && input["from"] >= 1 ? Math.floor(input["from"]) : undefined;
  try {
    return await installed({ ...(text("id") ? { id: text("id") } : {}), ...(from ? { from } : {}), ...(text("look") ? { look: text("look").slice(0, 300) } : {}) });
  } catch (error) {
    console.warn(`read_file failed: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
    return { ok: false, reason: "unavailable", detail: { constraint: "いまは読めない。時間を置いて試す" } };
  }
}
