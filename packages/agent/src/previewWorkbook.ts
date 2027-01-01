// 書類プレビュー用の読み取り。計算はしない。xlsx は保存されている値を出し、
// 計算結果の無い数式は式のまま返す。日付の書式のセルは、通し番号でなく日付にする。docx / pptx は本文だけを返す。
import { strFromU8, unzipSync } from "fflate";

/** 画面で見せる行と列。エージェントが読むときは、もっと広く読む（fileParts.ts）。 */
export interface SheetLimits {
  rows: number;
  cols: number;
}
const VIEW_LIMITS: SheetLimits = { rows: 200, cols: 40 };
/** 中の XML を1つ開いたときの大きさの上限。圧縮した小さなファイルが、開くと巨大になることがある。 */
const XML_MAX_BYTES = 60 * 1024 * 1024;

export type PreviewCell = { text: string; formula: boolean };

export type PreviewSheet = {
  name: string;
  rows: PreviewCell[][];
  truncated: boolean;
};

const ENTITY: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&amp;": "&"
};

function decodeXml(value: string): string {
  return value.replace(/&(?:lt|gt|quot|apos|amp);/g, (entity) => ENTITY[entity] ?? entity);
}

function textOf(files: Record<string, Uint8Array>, path: string): string | null {
  const bytes = files[path];
  return bytes ? strFromU8(bytes) : null;
}

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
}

function texts(xml: string, tag: string): string[] {
  const stripped = xml.replace(/<(?:rPh|phoneticPr)\b[\s\S]*?<\/(?:rPh|phoneticPr)>/g, "");
  return [...stripped.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((match) =>
    decodeXml(match[1] ?? "")
  );
}

function sharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => texts(match[1] ?? "", "t").join(""));
}

function colIndex(letters: string): number {
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

export function columnLabel(index: number): string {
  let number = index + 1;
  let label = "";
  while (number > 0) {
    const rem = (number - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    number = Math.floor((number - 1) / 26);
  }
  return label;
}

function grid(points: { row: number; col: number; cell: PreviewCell }[], limits: SheetLimits): Pick<PreviewSheet, "rows" | "truncated"> {
  let maxRow = -1;
  let maxCol = -1;
  for (const point of points) {
    maxRow = Math.max(maxRow, point.row);
    maxCol = Math.max(maxCol, point.col);
  }
  if (maxRow < 0) return { rows: [], truncated: false };
  const truncated = maxRow >= limits.rows || maxCol >= limits.cols;
  const rowCount = Math.min(maxRow + 1, limits.rows);
  const colCount = Math.min(maxCol + 1, limits.cols);
  const rows = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, (): PreviewCell => ({ text: "", formula: false }))
  );
  for (const point of points) {
    if (point.row < rowCount && point.col < colCount) rows[point.row]![point.col] = point.cell;
  }
  return { rows, truncated };
}

/** 組み込みの書式のうち、日付と時刻のもの。27〜36 と 50〜58 は日本語などの日付。 */
const isBuiltinDate = (id: number) => (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);

/** 書式の番号（セルの s）ごとに、日付の書式かどうか。 */
function dateStyles(xml: string): boolean[] {
  const custom = new Map([...xml.matchAll(/<numFmt\b[^>]*>/g)].map((match) => [Number(attr(match[0], "numFmtId")), decodeXml(attr(match[0], "formatCode") ?? "")]));
  const formats = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? "";
  return [...formats.matchAll(/<xf\b[^>]*>/g)].map((match) => {
    const id = Number(attr(match[0], "numFmtId"));
    const code = custom.get(id);
    // 引用の文字と、色や条件の [ ] を除いてから見る。「0"年"」は日付ではない。
    return code === undefined ? isBuiltinDate(id) : /[ymdhsge]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\.|General/gi, ""));
  });
}

/** 通し番号を日付にする。1900年3月1日より前は、Excel の暦がずれているので数のまま返す。 */
function dateText(serial: number, from1904: boolean): string | null {
  const days = serial + (from1904 ? 1462 : 0);
  if (!Number.isFinite(days) || days >= 2_958_466 || days < 0) return null;
  const clock = new Date(Math.round(days * 86_400) * 1000 + Date.UTC(1899, 11, 30)).toISOString();
  const time = clock.slice(11, 19).replace(/:00$/, "");
  if (days < 1) return time;
  if (days < 61) return null;
  return Number.isInteger(days) ? clock.slice(0, 10) : `${clock.slice(0, 10)} ${time}`;
}

function cellsOf(xml: string, shared: string[], dates: readonly boolean[], from1904: boolean): { row: number; col: number; cell: PreviewCell }[] {
  const points: { row: number; col: number; cell: PreviewCell }[] = [];
  // 書式だけのセル（<c r="A1" s="3"/>）は閉じるタグがない。次のセルの値を、そのセルのものとして読まない。
  for (const match of xml.matchAll(/<c\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const addr = /\br="([A-Z]+)(\d+)"/.exec(attrs);
    if (!addr) continue;
    const type = attr(attrs, "t") ?? "";
    const formula = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(body)?.[1];
    const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
    const stored = raw?.trim() ? decodeXml(raw) : "";
    let text = "";
    let formulaCell = false;
    if (type === "s" && stored) text = shared[Number(stored)] ?? "";
    else if (type === "inlineStr") text = texts(body, "t").join("");
    else if (type === "b") text = stored === "1" ? "TRUE" : "FALSE";
    else if (stored) text = (type === "" || type === "n") && dates[Number(attr(attrs, "s") ?? -1)] ? dateText(Number(stored), from1904) ?? stored : stored;
    else if (formula) {
      text = `=${decodeXml(formula)}`;
      formulaCell = true;
    }
    if (!text) continue;
    points.push({
      row: Number(addr[2]) - 1,
      col: colIndex(addr[1]!),
      cell: { text, formula: formulaCell }
    });
  }
  return points;
}

function unzip(bytes: Uint8Array): Record<string, Uint8Array> | null {
  try {
    // 埋め込まれた画像や動画は開かない。
    return unzipSync(bytes, { filter: (file) => /\.(?:xml|rels)$/.test(file.name) && file.originalSize <= XML_MAX_BYTES });
  } catch {
    return null;
  }
}

/** ブックのシートを、保存されている表示値で返す。壊れた zip は null。 */
export function readWorkbook(bytes: Uint8Array, limits: SheetLimits = VIEW_LIMITS): PreviewSheet[] | null {
  const files = unzip(bytes);
  if (!files) return null;
  const workbook = textOf(files, "xl/workbook.xml");
  const rels = textOf(files, "xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) return null;
  const shared = sharedStrings(textOf(files, "xl/sharedStrings.xml") ?? "");
  const dates = dateStyles(textOf(files, "xl/styles.xml") ?? "");
  const from1904 = /<workbookPr\b[^>]*\bdate1904="(?:1|true)"/.test(workbook);
  const relTarget: Record<string, string> = {};
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(match[0], "Id");
    const target = attr(match[0], "Target");
    if (id && target) relTarget[id] = target.replace(/^\/?(xl\/)?/, "xl/");
  }
  const sheets: PreviewSheet[] = [];
  for (const match of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(match[0], "name");
    const rid = attr(match[0], "r:id");
    const path = rid ? relTarget[rid] : undefined;
    if (!name || !path) continue;
    const xml = textOf(files, path);
    if (!xml) continue;
    sheets.push({ name: decodeXml(name), ...grid(cellsOf(xml, shared, dates, from1904), limits) });
  }
  return sheets;
}

/** 段落ごとの文。1つの段落の中で分かれた文字は、つなげる。 */
function paragraphsOf(xml: string, prefix: "w" | "a"): string[] {
  return [...xml.matchAll(new RegExp(`<${prefix}:p(?:\\s[^>]*)?>[\\s\\S]*?</${prefix}:p>`, "g"))]
    .map((match) => texts(match[0], `${prefix}:t`).join(""))
    .filter((paragraph) => paragraph.trim());
}

/** PowerPoint のスライドごとの文。並びは、見せる順（ファイルの番号は、並べ替えても変わらない）。 */
function slidesOf(files: Record<string, Uint8Array>): string[][] {
  const named = Object.keys(files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]));
  const targets = new Map([...(textOf(files, "ppt/_rels/presentation.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)].map((match) => [attr(match[0], "Id"), `ppt/${(attr(match[0], "Target") ?? "").replace(/^\/?(ppt\/)?/, "")}`]));
  const shown = [...(textOf(files, "ppt/presentation.xml") ?? "").matchAll(/<p:sldId\b[^>]*>/g)].flatMap((match) => targets.get(attr(match[0], "r:id")) ?? []).filter((name) => named.includes(name));
  return (shown.length > 0 ? shown : named).map((name) => paragraphsOf(textOf(files, name) ?? "", "a"));
}

/** Word の段落か、PowerPoint のスライド。どちらでもないか、壊れていれば null。pictures は、画像が貼られているか。 */
export function readOffice(bytes: Uint8Array): ({ paragraphs: string[] } | { slides: string[][] }) & { pictures: boolean } | null {
  const files = unzip(bytes);
  if (!files) return null;
  const pictures = Object.keys(files).some((name) => /^(?:word\/document|ppt\/slides\/slide\d+)\.xml$/.test(name) && /<(?:a:blip|v:imagedata)\b/.test(textOf(files, name) ?? ""));
  const document = textOf(files, "word/document.xml");
  if (document !== null) return { paragraphs: paragraphsOf(document, "w"), pictures };
  const slides = slidesOf(files);
  return slides.length > 0 ? { slides, pictures } : null;
}

/** Word と PowerPoint の本文。レイアウトは戻さない。該当が無ければ null。 */
export function readOfficeText(bytes: Uint8Array): string | null {
  const read = readOffice(bytes);
  if (!read) return null;
  const lines = "paragraphs" in read ? read.paragraphs : read.slides.flatMap((slide, index) => (slide.length > 0 ? [`${index + 1}`, ...slide] : []));
  return lines.join("\n") || null;
}
