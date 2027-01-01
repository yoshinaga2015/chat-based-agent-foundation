// PDF の先頭ページを JPEG にする。スキャンした図面も表組みの概要書も、同じ画像観察で読むため。
import { SPEAK_PAGE_MAX_BYTES, SPEAK_PAGE_TEXT_MAX_CHARS, SPEAK_PDF_MAX_PAGES, type SpeakPageImage } from "agent";

/** 長辺の画素数。図面の小さな注記が読める大きさ。 */
export const LONG_SIDE_PX = 1600;
const JPEG_QUALITIES = [0.85, 0.7, 0.55] as const;
const PDFJS_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

export type PdfPages =
  | { ok: true; pages: SpeakPageImage[]; pageCount: number }
  | { ok: false; reason: "unreadable" | "page_too_large" };

/** PDF を開く。使い終えたら task.destroy() で片付ける。 */
export async function openPdf(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerSrc } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  return pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: `${PDFJS_ASSETS}cmaps/`,
    standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
    wasmUrl: `${PDFJS_ASSETS}wasm/`,
    iccUrl: `${PDFJS_ASSETS}iccs/`
  });
}

type PdfPage = Awaited<ReturnType<Awaited<Awaited<ReturnType<typeof openPdf>>["promise"]>["getPage"]>>;

/** ページを、長いほうの辺が side になる大きさで描く。 */
export async function drawPdfPage(page: PdfPage, side: number): Promise<HTMLCanvasElement> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: side / Math.max(base.width, base.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport, background: "#ffffff" }).promise;
  return canvas;
}

export async function renderPdfPages(bytes: Uint8Array): Promise<PdfPages> {
  const task = await openPdf(bytes);
  try {
    const doc = await task.promise;
    const pages: SpeakPageImage[] = [];
    for (let number = 1; number <= Math.min(doc.numPages, SPEAK_PDF_MAX_PAGES); number += 1) {
      const page = await doc.getPage(number);
      const canvas = await drawPdfPage(page, LONG_SIDE_PX);
      const jpeg = await smallEnoughJpeg(canvas);
      const text = await embeddedText(page).catch(() => null);
      page.cleanup();
      if (!jpeg) return { ok: false, reason: "page_too_large" };
      pages.push({ media: "image/jpeg", dataBase64: jpeg, ...(text ? { text } : {}) });
    }
    return { ok: true, pages, pageCount: doc.numPages };
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    await task.destroy();
  }
}

type TextItem = { str?: string; hasEOL?: boolean };

/** 埋め込まれた文字に紛れる旧字のうち、資料の見出しや値で照らすもの。 */
const VARIANTS: Record<string, string> = { 戶: "戸", 內: "内" };

/** ページに埋め込まれた文字を、行の区切りを残して取り出す。使えない文字なら null。 */
export async function embeddedText(page: { getTextContent: () => Promise<{ items: unknown[] }> }, max = SPEAK_PAGE_TEXT_MAX_CHARS): Promise<string | null> {
  const content = await page.getTextContent();
  return usableEmbeddedText(content.items as TextItem[], max);
}

/**
 * 取り出した文字が、観察に添えてよいものか。
 * 字の対応表を持たない PDF は、文字化けした記号や私用領域の字になる。そうした字が多いページは添えない（添えると、正しい画像の読みを崩す）。
 * 字が少なすぎるページ（スキャンにページ番号だけ載っているなど）も添えない。
 */
export function usableEmbeddedText(items: readonly TextItem[], max = SPEAK_PAGE_TEXT_MAX_CHARS): string | null {
  const text = items
    .map((item) => `${item.str ?? ""}${item.hasEOL ? "\n" : ""}`)
    .join("")
    // 部首の字（⾦ など）で埋め込む PDF がある。見た目は同じでも別の字なので、ふつうの漢字に直す。
    .replace(/[\u2E80-\u2EFF\u2F00-\u2FDF]/gu, (char) => char.normalize("NFKC"))
    // フォントによっては、戸や内を旧字（戶・內）で埋め込む。見た目はほぼ同じでも別の字で、見出しや値と照らせなくなる。
    .replace(/[戶內]/gu, (char) => VARIANTS[char] ?? char)
    .replace(/[ \t\u3000]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const chars = [...text.replace(/\s/g, "")];
  if (chars.length < 20) return null;
  const broken = chars.filter((char) => /[\uFFFD\uE000-\uF8FF\u0000-\u001F]/u.test(char)).length;
  const readable = chars.filter((char) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{L}\p{N}\p{P}\p{S}ー]/u.test(char)).length;
  // 対応表のない日本語のフォントは、Ã や Æ のような欧文の飾り字に化ける。
  const latinExtended = chars.filter((char) => /[\u00C0-\u024F]/u.test(char)).length;
  if (broken / chars.length > 0.02 || readable / chars.length < 0.9 || latinExtended / chars.length > 0.05) return null;
  return [...text].slice(0, max).join("");
}

async function smallEnoughJpeg(canvas: HTMLCanvasElement): Promise<string | null> {
  const blob = await jpegWithin(canvas, SPEAK_PAGE_MAX_BYTES);
  return blob ? base64Of(new Uint8Array(await blob.arrayBuffer())) : null;
}

/** 決めた大きさに収まるまで、画質を下げて JPEG にする。 */
export async function jpegWithin(canvas: HTMLCanvasElement, max: number): Promise<Blob | null> {
  for (const quality of JPEG_QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= max) return blob;
  }
  return null;
}

export function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}
