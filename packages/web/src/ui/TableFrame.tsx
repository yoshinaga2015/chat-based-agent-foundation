/**
 * 表の枠。上段のバーに「表をコピー」「Markdown で保存」を置き、表を LayerCard で包む（文案カードと同じ形）。
 * 表の中身は描いた DOM から読む。エージェントやツールが返す値には触らない。
 */
import { Button, LayerCard, Text } from "@cloudflare/kumo";
import { CheckIcon, CopyIcon, DownloadSimpleIcon } from "@phosphor-icons/react";
import { useRef, useState, type ReactNode } from "react";

/** 描いた表から、見出しを含む行と列の文字を読む。 */
export function tableCells(table: HTMLTableElement): string[][] {
  return [...table.rows].map((row) => [...row.cells].map((cell) => (cell.textContent ?? "").replace(/\s+/g, " ").trim()));
}

/** Markdown の表にする。1行目を見出しにする。セルの「|」は逃がす。 */
export function markdownTable(rows: readonly string[][]): string {
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((row) => row.length));
  const line = (row: readonly string[]) => `| ${Array.from({ length: width }, (_, index) => (row[index] ?? "").replace(/\|/g, "\\|")).join(" | ")} |`;
  return [line(rows[0]!), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`, ...rows.slice(1).map(line)].join("\n") + "\n";
}

/** 表計算に貼れるタブ区切り。 */
export function tsvTable(rows: readonly string[][]): string {
  return rows.map((row) => row.map((cell) => cell.replace(/[\t\n]/g, " ")).join("\t")).join("\n");
}

async function copyTable(table: HTMLTableElement): Promise<boolean> {
  const rows = tableCells(table);
  const text = tsvTable(rows);
  try {
    // 表計算や文書には表として、ほかの場所にはタブ区切りの文字として貼れるように、両方を載せる。
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([table.outerHTML], { type: "text/html" })
        })
      ]);
      return true;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function downloadMarkdown(table: HTMLTableElement, name: string): void {
  const blob = new Blob([markdownTable(tableCells(table))], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function fileName(title: string | undefined): string {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const base = (title ?? "表").replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40) || "表";
  return `${base}-${stamp}.md`;
}

export function TableFrame(props: {
  /** バーの左に出す名前。無ければ空ける。 */
  title?: string;
  /** 表の部分の高さを抑えるとき（例: "max-h-64"）。 */
  bodyClassName?: string;
  children: ReactNode;
}): ReactNode {
  const body = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const table = () => body.current?.querySelector("table") ?? null;
  return (
    <LayerCard>
      <LayerCard.Secondary className="flex items-center justify-between gap-2">
        {props.title ? (
          <Text size="sm" variant="secondary" as="span" DANGEROUS_className="min-w-0 truncate">
            {props.title}
          </Text>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            shape="square"
            icon={copied ? CheckIcon : CopyIcon}
            aria-label={copied ? "コピーした" : "表をコピー"}
            title={copied ? "コピーした" : "表をコピー"}
            onClick={() => {
              const target = table();
              if (!target) return;
              void copyTable(target).then((ok) => {
                if (!ok) return;
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              });
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            shape="square"
            icon={DownloadSimpleIcon}
            aria-label="Markdown で保存"
            title="Markdown で保存"
            onClick={() => {
              const target = table();
              if (target) downloadMarkdown(target, fileName(props.title));
            }}
          />
        </div>
      </LayerCard.Secondary>
      <LayerCard.Primary className="p-0">
        <div ref={body} tabIndex={0} role="region" aria-label={props.title ?? "表"} className={`overflow-auto p-0.5 focus-visible:ring-2 focus-visible:ring-kumo-brand focus-visible:outline-none ${props.bodyClassName ?? ""}`}>
          {props.children}
        </div>
      </LayerCard.Primary>
    </LayerCard>
  );
}
