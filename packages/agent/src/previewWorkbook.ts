// 書類プレビュー用の読み取り。計算はしない。xlsx は保存されている値を出し、
// 計算結果の無い数式は式のまま返す。docx / pptx は本文だけを返す。
import { strFromU8, unzipSync } from "fflate";

const MAX_ROWS = 200;
const MAX_COLS = 40;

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

function grid(points: { row: number; col: number; cell: PreviewCell }[]): Pick<PreviewSheet, "rows" | "truncated"> {
  let maxRow = -1;
  let maxCol = -1;
  for (const point of points) {
    maxRow = Math.max(maxRow, point.row);
    maxCol = Math.max(maxCol, point.col);
  }
  if (maxRow < 0) return { rows: [], truncated: false };
  const truncated = maxRow >= MAX_ROWS || maxCol >= MAX_COLS;
  const rowCount = Math.min(maxRow + 1, MAX_ROWS);
  const colCount = Math.min(maxCol + 1, MAX_COLS);
  const rows = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, (): PreviewCell => ({ text: "", formula: false }))
  );
  for (const point of points) {
    if (point.row < rowCount && point.col < colCount) rows[point.row]![point.col] = point.cell;
  }
  return { rows, truncated };
}

function cellsOf(xml: string, shared: string[]): { row: number; col: number; cell: PreviewCell }[] {
  const points: { row: number; col: number; cell: PreviewCell }[] = [];
  for (const match of xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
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
    else if (stored) text = stored;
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
    return unzipSync(bytes);
  } catch {
    return null;
  }
}

/** ブックのシートを、保存されている表示値で返す。壊れた zip は null。 */
export function readWorkbook(bytes: Uint8Array): PreviewSheet[] | null {
  const files = unzip(bytes);
  if (!files) return null;
  const workbook = textOf(files, "xl/workbook.xml");
  const rels = textOf(files, "xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) return null;
  const shared = sharedStrings(textOf(files, "xl/sharedStrings.xml") ?? "");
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
    sheets.push({ name: decodeXml(name), ...grid(cellsOf(xml, shared)) });
  }
  return sheets;
}

/** Word と PowerPoint の本文。レイアウトは戻さない。該当が無ければ null。 */
export function readOfficeText(bytes: Uint8Array): string | null {
  const files = unzip(bytes);
  if (!files) return null;
  const document = textOf(files, "word/document.xml");
  if (document) {
    const paragraphs = [...document.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((match) =>
      texts(match[0], "w:t").join("")
    );
    const body = paragraphs.filter((paragraph) => paragraph.trim()).join("\n");
    return body || null;
  }
  const slides = Object.keys(files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]));
  if (slides.length === 0) return null;
  const chunks = slides.flatMap((name, index) => {
    const bits = texts(textOf(files, name) ?? "", "a:t").filter((bit) => bit.trim());
    return bits.length > 0 ? [`${index + 1}`, ...bits] : [];
  });
  return chunks.length > 0 ? chunks.join("\n") : null;
}
