export type PreviewKind = "pdf" | "image" | "markdown" | "csv" | "text" | "sheet" | "office" | "video" | "audio" | "none";

function extension(name: string): string {
  const index = name.lastIndexOf(".");
  return index < 0 ? "" : name.slice(index + 1).toLowerCase();
}

/** ファイル名と Content-Type から、製品内で開ける種類を決める。 */
export function previewKind(name: string, media: string): PreviewKind {
  const type = media.split(";")[0]!.trim().toLowerCase();
  const ext = extension(name);
  if (type === "application/pdf" || ext === "pdf") return "pdf";
  if (type.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type.includes("spreadsheetml") || ext === "xlsx") return "sheet";
  if (type.includes("wordprocessingml") || ext === "docx") return "office";
  if (type.includes("presentationml") || ext === "pptx") return "office";
  if (type === "text/markdown" || ext === "md") return "markdown";
  if (type === "text/csv" || ext === "csv") return "csv";
  if (type.startsWith("text/") || type === "application/json" || ["txt", "json", "html"].includes(ext)) return "text";
  return "none";
}

/** 列数が揃った CSV だけ表にする。崩れているときは null。 */
export function parseCsv(source: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const text = source.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"' && cell === "") {
      quoted = true;
      continue;
    }
    if (char === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      continue;
    }
    cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value !== "")) rows.push(row);
  }
  if (rows.length < 2) return null;
  const width = rows[0]!.length;
  if (width < 2 || rows.some((line) => line.length !== width)) return null;
  return rows;
}
