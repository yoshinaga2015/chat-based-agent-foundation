// PDF の先頭ページを JPEG にする。スキャンした図面も表組みの概要書も、同じ画像観察で読むため。
import { SPEAK_PAGE_MAX_BYTES, SPEAK_PDF_MAX_PAGES, type SpeakPageImage } from "agent";

/** 長辺の画素数。販売図面の小さな注記（建蔽率、私道負担など）が読める大きさ。 */
const LONG_SIDE_PX = 1600;
const JPEG_QUALITIES = [0.85, 0.7, 0.55] as const;
const PDFJS_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

export type PdfPages =
  | { ok: true; pages: SpeakPageImage[]; pageCount: number }
  | { ok: false; reason: "unreadable" | "page_too_large" };

export async function renderPdfPages(bytes: Uint8Array): Promise<PdfPages> {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerSrc } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: `${PDFJS_ASSETS}cmaps/`,
    standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
    wasmUrl: `${PDFJS_ASSETS}wasm/`,
    iccUrl: `${PDFJS_ASSETS}iccs/`
  });
  try {
    const doc = await task.promise;
    const pages: SpeakPageImage[] = [];
    for (let number = 1; number <= Math.min(doc.numPages, SPEAK_PDF_MAX_PAGES); number += 1) {
      const page = await doc.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: LONG_SIDE_PX / Math.max(base.width, base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport, background: "#ffffff" }).promise;
      const jpeg = await smallEnoughJpeg(canvas);
      page.cleanup();
      if (!jpeg) return { ok: false, reason: "page_too_large" };
      pages.push({ media: "image/jpeg", dataBase64: jpeg });
    }
    return { ok: true, pages, pageCount: doc.numPages };
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    await task.destroy();
  }
}

async function smallEnoughJpeg(canvas: HTMLCanvasElement): Promise<string | null> {
  for (const quality of JPEG_QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= SPEAK_PAGE_MAX_BYTES) return base64Of(new Uint8Array(await blob.arrayBuffer()));
  }
  return null;
}

export function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}
