/** Word、Excel、PowerPoint、テキストを、区切りごとの文にする。画面が預けるときと、画面を通らずに置かれたファイルを読むときに使う。 */
import { FILE_PARTS_MAX, FILE_PART_CHARS, fileKind, isOldOffice, type FilePart, type FileReading } from "./files";
import { readOffice, readWorkbook } from "./previewWorkbook";

const SHEET_LIMITS = { rows: 5_000, cols: 80 };

/** 行の並びを、1区切りに入る長さでまとめる。1行が長すぎれば、途中で切る。 */
export function chunkLines(lines: readonly string[], max = FILE_PART_CHARS): { from: number; to: number; text: string }[] {
  const out: { from: number; to: number; text: string }[] = [];
  let held: string[] = [];
  let size = 0;
  let from = 0;
  const flush = (to: number) => {
    if (held.length > 0) out.push({ from, to, text: held.join("\n") });
    held = [];
    size = 0;
  };
  for (const [index, line] of lines.entries()) {
    const chars = [...line];
    if (size > 0 && size + chars.length + 1 > max) flush(index - 1);
    if (held.length === 0) from = index;
    if (chars.length > max) {
      for (let at = 0; at < chars.length; at += max) out.push({ from: index, to: index, text: chars.slice(at, at + max).join("") });
      continue;
    }
    held.push(line);
    size += chars.length + 1;
  }
  flush(lines.length - 1);
  return out;
}

function capped(parts: FilePart[], note = ""): FileReading {
  const notes = [note, parts.length > FILE_PARTS_MAX ? "長いので、後ろのほうは読んでいない" : ""].filter(Boolean).join("。");
  return { parts: parts.slice(0, FILE_PARTS_MAX), ...(notes ? { note: notes } : {}) };
}

const unread = (note: string): FileReading => ({ parts: [], note });

/** 文書の文。画像、PDF、動画、音声は画面が読むので、ここでは null。 */
export function documentReading(name: string, type: string, bytes: Uint8Array): FileReading | null {
  const kind = fileKind(name, type);
  if (isOldOffice(name, type)) return unread("古い形式なので読めない。Word、Excel、PowerPoint で開き、新しい形式（.docx、.xlsx、.pptx）で保存し直すと読める");
  if (kind === "text") {
    const text = decodeText(bytes);
    if (text === null) return unread("文字として読めなかった");
    const chunks = chunkLines(text.split(/\r?\n/));
    return capped(chunks.filter((chunk) => chunk.text.trim()).map((chunk) => ({ label: chunks.length > 1 ? `${chunk.from + 1}〜${chunk.to + 1}行` : "全文", text: chunk.text })));
  }
  if (kind === "sheet") {
    const sheets = readWorkbook(bytes, SHEET_LIMITS);
    if (!sheets) return unread("ブックを開けなかった。壊れているか、パスワードが付いている");
    const read = sheets.map((sheet): FilePart[] => {
      // 空の行は飛ばすが、行の番号は元のまま付ける。
      const rows = sheet.rows.flatMap((row, index) => {
        const cells = row.map((cell) => cell.text.replace(/\s*\n\s*/g, " ").replaceAll("|", "/"));
        while (cells.length > 0 && !cells.at(-1)) cells.pop();
        return cells.length > 0 ? [{ number: index + 1, line: `${index + 1}: ${cells.join(" | ")}` }] : [];
      });
      return chunkLines(rows.map((row) => row.line)).map((chunk) => ({ label: `シート「${sheet.name}」${rows[chunk.from]!.number}〜${rows[chunk.to]!.number}行`, text: chunk.text }));
    });
    // 長いシートが1枚あっても、ほかのシートを落とさない。
    const each = read.flat().length > FILE_PARTS_MAX ? Math.floor(FILE_PARTS_MAX / read.length) : FILE_PARTS_MAX;
    const kept = read.map((parts) => parts.slice(0, each));
    const sections = sheets.flatMap((sheet, index) => (kept[index]!.length > 0 ? [{ name: sheet.name, from: kept.slice(0, index).flat().length + 1 }] : []));
    const notes = [
      sheets.some((sheet) => sheet.truncated) ? `1シートにつき先頭の${SHEET_LIMITS.rows}行・${SHEET_LIMITS.cols}列まで読んだ` : "",
      read.some((parts) => parts.length > each) ? "長いシートは、後ろのほうを読んでいない" : ""
    ].filter(Boolean).join("。");
    return { ...capped(kept.flat(), notes), ...(sections.length > 1 ? { sections } : {}) };
  }
  if (kind === "word" || kind === "slides") {
    const read = readOffice(bytes);
    if (!read) return unread("文書を開けなかった。壊れているか、パスワードが付いている");
    const note = read.pictures ? "文書に貼られた画像は読んでいない" : "";
    if ("paragraphs" in read) {
      const chunks = chunkLines(read.paragraphs);
      return capped(chunks.map((chunk, index) => ({ label: chunks.length > 1 ? `${index + 1}/${chunks.length}` : "全文", text: chunk.text })), note);
    }
    return capped(read.slides.flatMap((slide, index) => chunkLines(slide).map((chunk) => ({ label: `スライド${index + 1}`, text: chunk.text }))), note);
  }
  return null;
}

/** UTF-8 で読めなければ Shift_JIS（日本語の Excel が書く CSV）で読む。 */
function decodeText(bytes: Uint8Array): string | null {
  for (const encoding of ["utf-8", "shift_jis"]) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      return text.includes("\u0000") ? null : text;
    } catch {
      // 次の文字コードで読む。
    }
  }
  return null;
}
