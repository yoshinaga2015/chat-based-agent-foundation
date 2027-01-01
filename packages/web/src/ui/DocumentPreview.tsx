import { Button, Dialog, Loader, Text } from "@cloudflare/kumo";
import { XIcon } from "@phosphor-icons/react";
import { columnLabel, readOfficeText, readWorkbook, type PreviewSheet } from "agent/previewWorkbook";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { fetchArtifact } from "../api";
import { parseCsv, previewKind, type PreviewKind } from "../preview/kind";

const PDFJS_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

type View =
  | { status: "loading" }
  | { status: "error" }
  | { status: "none" }
  | { status: "image"; url: string }
  | { status: "media"; kind: "video" | "audio" }
  | { status: "text"; text: string; markdown: boolean; table: string[][] | null }
  | { status: "sheet"; sheets: PreviewSheet[] }
  | { status: "office"; text: string }
  | { status: "pdf"; bytes: Uint8Array };

export function DocumentPreviewDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  href: string;
  media: string;
}): ReactNode {
  const labelId = useId();
  const [view, setView] = useState<View>({ status: "loading" });
  const [sheetIndex, setSheetIndex] = useState(0);

  useEffect(() => {
    if (!props.open) return;
    let alive = true;
    let objectUrl: string | null = null;
    setView({ status: "loading" });
    setSheetIndex(0);
    // 動画と音声は、全部を取らずに、見るところから流す。
    const playing = previewKind(props.title, props.media);
    if (playing === "video" || playing === "audio") {
      setView({ status: "media", kind: playing });
      return;
    }
    void fetchArtifact(props.href)
      .then((artifact) => {
        if (!alive) return;
        if (!artifact) {
          setView({ status: "error" });
          return;
        }
        const kind = previewKind(props.title, artifact.media || props.media);
        const next = viewOf(kind, artifact.bytes, artifact.media || props.media, props.title);
        if (next.status === "image") objectUrl = next.url;
        setView(next);
      })
      .catch(() => {
        if (alive) setView({ status: "error" });
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [props.open, props.href, props.media, props.title]);

  if (!props.open) return null;
  const sheet = view.status === "sheet" ? view.sheets[sheetIndex] ?? view.sheets[0] : undefined;

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog size="xl" className="flex max-h-[85dvh] flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Dialog.Title id={labelId} className="m-0 truncate text-base font-medium text-kumo-default">
              {props.title}
            </Dialog.Title>
            {sheet?.truncated ? (
              <Dialog.Description className="m-0 mt-1 text-sm text-kumo-subtle">
                先頭の200行・40列まで
              </Dialog.Description>
            ) : (
              <Dialog.Description className="sr-only">{props.title}</Dialog.Description>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <a
              href={props.href}
              download={props.title}
              className="text-sm text-kumo-default underline decoration-kumo-line underline-offset-2"
            >
              ダウンロード
            </a>
            <Dialog.Close
              aria-label="閉じる"
              render={(closeProps) => (
                <Button {...closeProps} type="button" size="sm" variant="secondary" shape="square" aria-label="閉じる" title="閉じる">
                  <XIcon size={16} aria-hidden />
                </Button>
              )}
            />
          </div>
        </div>
        {view.status === "sheet" && view.sheets.length > 1 ? (
          <div className="flex gap-1 overflow-x-auto px-0.5 py-0.5">
            {view.sheets.map((item, index) => (
              <button
                key={item.name}
                type="button"
                aria-pressed={index === sheetIndex}
                className={
                  index === sheetIndex
                    ? "shrink-0 rounded-md bg-kumo-tint px-2 py-1 text-sm text-kumo-default outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand"
                    : "shrink-0 rounded-md px-2 py-1 text-sm text-kumo-subtle outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand"
                }
                onClick={() => setSheetIndex(index)}
              >
                {item.name}
              </button>
            ))}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-auto rounded-md bg-kumo-recessed p-0.5" aria-busy={view.status === "loading"}>
          {view.status === "loading" ? (
            <div className="flex h-40 items-center justify-center">
              <Loader />
            </div>
          ) : view.status === "error" ? (
            <Notice>読み込めませんでした</Notice>
          ) : view.status === "none" ? (
            <Notice>この形式はここでは開けません</Notice>
          ) : view.status === "image" ? (
            <img src={view.url} alt={props.title} className="mx-auto max-h-[70dvh] max-w-full" />
          ) : view.status === "media" && view.kind === "video" ? (
            <video src={props.href} controls playsInline aria-label={props.title} className="mx-auto max-h-[70dvh] max-w-full" onError={() => setView({ status: "none" })} />
          ) : view.status === "media" ? (
            <div className="flex h-40 items-center justify-center px-4">
              <audio src={props.href} controls aria-label={props.title} className="w-full max-w-lg" onError={() => setView({ status: "none" })} />
            </div>
          ) : view.status === "pdf" ? (
            <PdfPages bytes={view.bytes} />
          ) : view.status === "sheet" && sheet ? (
            <SheetGrid sheet={sheet} />
          ) : view.status === "text" && view.table ? (
            <ValueTable rows={view.table} />
          ) : view.status === "text" && view.markdown ? (
            <div className="chat-md bg-kumo-base p-4 text-sm text-kumo-default">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
                {view.text}
              </ReactMarkdown>
            </div>
          ) : view.status === "text" || view.status === "office" ? (
            <pre className="whitespace-pre-wrap break-words bg-kumo-base p-4 font-mono text-sm text-kumo-default">{view.text}</pre>
          ) : null}
        </div>
      </Dialog>
    </Dialog.Root>
  );
}

function viewOf(kind: PreviewKind, bytes: Uint8Array, media: string, name: string): View {
  if (kind === "pdf") return { status: "pdf", bytes };
  if (kind === "image") {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return { status: "image", url: URL.createObjectURL(new Blob([copy], { type: media || "application/octet-stream" })) };
  }
  if (kind === "sheet") {
    const sheets = readWorkbook(bytes);
    return sheets && sheets.length > 0 ? { status: "sheet", sheets } : { status: "error" };
  }
  if (kind === "office") {
    const text = readOfficeText(bytes);
    return text ? { status: "office", text } : { status: "error" };
  }
  if (kind === "none" || kind === "video" || kind === "audio") return { status: "none" };
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (kind === "csv") {
    const table = parseCsv(text);
    return table ? { status: "text", text, markdown: false, table } : { status: "text", text, markdown: false, table: null };
  }
  if (kind === "markdown") return { status: "text", text, markdown: true, table: null };
  const json = prettyJson(name, media, text);
  return { status: "text", text: json ?? text, markdown: false, table: null };
}

function prettyJson(name: string, media: string, text: string): string | null {
  if (!media.includes("json") && !name.toLowerCase().endsWith(".json")) return null;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

function Notice(props: { children: string }): ReactNode {
  return (
    <div className="flex h-40 items-center justify-center">
      <Text size="sm" variant="secondary">
        {props.children}
      </Text>
    </div>
  );
}

function SheetGrid(props: { sheet: PreviewSheet }): ReactNode {
  const columns = props.sheet.rows[0]?.length ?? 0;
  if (props.sheet.rows.length === 0) {
    return <Notice>このシートに値はありません</Notice>;
  }
  return (
    <table className="border-separate border-spacing-0 bg-kumo-base text-xs">
      <thead>
        <tr>
          <th className="sticky left-0 top-0 z-20 w-10 border-b border-r border-kumo-hairline bg-kumo-tint" />
          {Array.from({ length: columns }, (_, index) => (
            <th
              key={columnLabel(index)}
              className="sticky top-0 z-10 border-b border-r border-kumo-hairline bg-kumo-tint px-2 py-1 text-center font-medium text-kumo-subtle"
            >
              {columnLabel(index)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {props.sheet.rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            <th className="sticky left-0 z-10 border-b border-r border-kumo-hairline bg-kumo-tint px-2 py-1 text-right font-medium tabular-nums text-kumo-subtle">
              {rowIndex + 1}
            </th>
            {row.map((cell, colIndex) => (
              <td
                key={colIndex}
                title={cell.text || undefined}
                className={
                  cell.formula
                    ? "max-w-64 truncate border-b border-r border-kumo-hairline px-2 py-1 text-kumo-subtle"
                    : "max-w-64 truncate border-b border-r border-kumo-hairline px-2 py-1 tabular-nums text-kumo-default"
                }
              >
                {cell.text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ValueTable(props: { rows: string[][] }): ReactNode {
  const [header, ...body] = props.rows;
  return (
    <table className="w-full border-separate border-spacing-0 bg-kumo-base text-sm">
      <thead>
        <tr>
          {header!.map((cell, index) => (
            <th key={index} className="sticky top-0 border-b border-kumo-hairline bg-kumo-tint px-3 py-2 text-left font-medium">
              {cell}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, colIndex) => (
              <td key={colIndex} className="border-b border-kumo-hairline px-3 py-2 tabular-nums">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PdfPages(props: { bytes: Uint8Array }): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const target = host.current;
    if (!target) return;
    let cancelled = false;
    let destroy: (() => Promise<void>) | null = null;
    setFailed(false);
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const { default: workerSrc } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
        const task = pdfjs.getDocument({
          data: props.bytes.slice(),
          cMapUrl: `${PDFJS_ASSETS}cmaps/`,
          standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
          wasmUrl: `${PDFJS_ASSETS}wasm/`,
          iccUrl: `${PDFJS_ASSETS}iccs/`
        });
        destroy = () => task.destroy();
        const doc = await task.promise;
        if (cancelled) return;
        target.replaceChildren();
        for (let number = 1; number <= doc.numPages; number += 1) {
          if (cancelled) return;
          const page = await doc.getPage(number);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(2, 1100 / base.width) });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          canvas.className = "mx-auto block w-full max-w-full bg-white ring ring-kumo-line";
          await page.render({ canvas, viewport, background: "#ffffff" }).promise;
          page.cleanup();
          if (cancelled) return;
          const frame = document.createElement("div");
          frame.className = "p-0.5";
          frame.append(canvas);
          target.append(frame);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      void destroy?.();
    };
  }, [props.bytes]);

  if (failed) return <Notice>読み込めませんでした</Notice>;
  return <div ref={host} className="flex flex-col gap-3" />;
}
