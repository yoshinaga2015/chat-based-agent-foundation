import { Button, LayerCard, Link, Text } from "@cloudflare/kumo";
import { TableFrame } from "./TableFrame";
import { CheckCircleIcon, DownloadSimpleIcon, FileArrowDownIcon, FileXlsIcon } from "@phosphor-icons/react";
import { isArtifactHref } from "agent";
import { useState, type ReactNode } from "react";
import { DocumentPreviewDialog } from "./DocumentPreview";
import type { MediaImage, PickItem, PlaceItem, UiPart } from "../types";
import { ImageGalleryDialog } from "./ImageGallery";


const MEDIA_INLINE_MAX = 3;

function formatYen(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `¥${Math.round(value).toLocaleString("ja-JP")}`;
}

/** ボタンの文言。製品の操作があればそれを、無ければ汎用の「この候補で進める」。 */
export function pickActionLabel(item: PickItem): string {
  return item.action?.label ?? "この候補で進める";
}

export function pickSelectionText(item: PickItem): string {
  if (item.action) return item.action.prompt;
  return item.url
    ? `「${item.title}」を採用します。${item.url}`
    : `「${item.title}」を採用します。`;
}

export function placeSelectionText(item: PlaceItem): string {
  const km =
    item.distanceM >= 1000 ? `${(item.distanceM / 1000).toFixed(1)}km` : `${item.distanceM}m`;
  const coords =
    typeof item.lat === "number" && typeof item.lng === "number"
      ? ` lat=${item.lat} lng=${item.lng}`
      : "";
  const base = `「${item.title}」（${km}）を採用します。${coords}`.trim();
  return item.url ? `${base} ${item.url}` : base;
}

function formatProducedAt(ms: number | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" });
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function faviconUrl(pageUrl: string | undefined): string | null {
  const host = hostOf(pageUrl);
  if (!host) return null;
  return `https://icons.duckduckgo.com/ip3/${host}.ico`;
}

/** images[] 優先。無ければ imageUrl。favicon はサイト識別の仮。 */
export function resolvePickImages(item: PickItem): MediaImage[] {
  const seen = new Set<string>();
  const out: MediaImage[] = [];
  const push = (url: string | undefined, alt?: string) => {
    if (!url?.startsWith("https://") || seen.has(url)) return;
    seen.add(url);
    out.push(alt ? { url, alt } : { url });
  };
  for (const img of item.images ?? []) push(img.url, img.alt);
  push(item.imageUrl);
  return out;
}

function MediaTile(props: {
  src: string;
  alt?: string;
  className: string;
  fallback?: string | null;
}): ReactNode {
  const [src, setSrc] = useState(props.src);
  const [dead, setDead] = useState(false);
  if (dead) {
    return <span className={`${props.className} bg-kumo-tint`} aria-hidden />;
  }
  return (
    <img
      src={src}
      alt={props.alt ?? ""}
      className={`${props.className} object-cover`}
      onError={() => {
        if (props.fallback && src !== props.fallback) setSrc(props.fallback);
        else setDead(true);
      }}
    />
  );
}

/** 1枚または favicon。行先頭の識別用。 */
function PickThumb(props: {
  item: PickItem;
  onOpenGallery?: (index: number) => void;
}): ReactNode {
  const all = resolvePickImages(props.item);
  const fallback = faviconUrl(props.item.url);
  const hero = all[0];
  const canOpen = Boolean(props.onOpenGallery) && Boolean(hero);

  if (!hero) {
    if (!fallback) {
      return <span className="size-14 shrink-0 rounded-md bg-kumo-tint ring ring-kumo-line" aria-hidden />;
    }
    return (
      <MediaTile
        src={fallback}
        className="size-14 shrink-0 rounded-md ring ring-kumo-line"
      />
    );
  }

  const tile = (
    <MediaTile
      src={hero.url}
      alt={hero.alt}
      fallback={fallback}
      className="size-14 shrink-0 rounded-md ring ring-kumo-line"
    />
  );
  if (!canOpen) return tile;
  return (
    <button
      type="button"
      className="shrink-0 rounded-md focus-visible:ring focus-visible:ring-kumo-interact"
      aria-label="画像を拡大"
      title="画像を拡大"
      onClick={() => props.onOpenGallery?.(0)}
    >
      {tile}
    </button>
  );
}

/** 複数枚は候補テキストの下に横並び。タップでギャラリー。 */
function PickStrip(props: {
  item: PickItem;
  onOpenGallery: (index: number) => void;
}): ReactNode {
  const all = resolvePickImages(props.item);
  if (all.length < 2) return null;
  const visible = all.slice(0, MEDIA_INLINE_MAX);
  const extra = all.length - visible.length;

  return (
    <ul className="flex gap-1.5 overflow-x-auto p-0.5" aria-label={`画像${all.length}枚`}>
      {visible.map((img, index) => (
        <li key={img.url}>
          <button
            type="button"
            className="block overflow-hidden rounded-md ring ring-kumo-line focus-visible:ring focus-visible:ring-kumo-interact"
            aria-label={img.alt?.trim() || `画像 ${index + 1}を拡大`}
            title={img.alt?.trim() || `画像 ${index + 1}を拡大`}
            onClick={() => props.onOpenGallery(index)}
          >
            <MediaTile
              src={img.url}
              alt={img.alt}
              className="h-16 w-24"
            />
          </button>
        </li>
      ))}
      {extra > 0 ? (
        <li>
          <button
            type="button"
            className="flex h-16 w-16 items-center justify-center rounded-md bg-kumo-tint text-sm text-kumo-subtle ring ring-kumo-line focus-visible:ring focus-visible:ring-kumo-interact"
            aria-label={`ほか${extra}枚を見る`}
            title={`ほか${extra}枚を見る`}
            onClick={() => props.onOpenGallery(MEDIA_INLINE_MAX)}
          >
            +{extra}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function PickCopy(props: { item: PickItem }): ReactNode {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
      {props.item.badge ? (
        <Text size="sm" variant="secondary" as="span" DANGEROUS_className="truncate">
          {props.item.badge}
        </Text>
      ) : null}
      <Text size="sm" as="span" DANGEROUS_className="line-clamp-2">
        {props.item.title}
      </Text>
      {props.item.meta ? (
        <Text size="sm" as="span" DANGEROUS_className="truncate">
          {props.item.meta}
        </Text>
      ) : null}
      {props.item.detail ? (
        <Text size="sm" variant="secondary" as="span" DANGEROUS_className="line-clamp-1">
          {props.item.detail}
        </Text>
      ) : null}
    </span>
  );
}

function PickRow(props: {
  item: PickItem;
  openGallery?: (index: number) => void;
  /** 無いときはボタンを出さない。 */
  onAction?: (item: PickItem) => void;
  sent: boolean;
  /** 操作が済んでいる。 */
  done?: boolean;
  /** 応答中など、いまは押せない。 */
  disabled?: boolean;
}): ReactNode {
  const images = resolvePickImages(props.item);
  const multi = images.length >= 2;
  const host = hostOf(props.item.url);

  // カードを押すと、ページを開くだけ。操作は下のボタンを押したときだけ起こす。
  const body = (
    <div className="flex min-w-0 flex-1 items-start gap-2.5">
      {!multi ? <PickThumb item={props.item} onOpenGallery={props.openGallery} /> : null}
      {props.item.url ? (
        <Link href={props.item.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1">
          <PickCopy item={props.item} />
        </Link>
      ) : (
        <PickCopy item={props.item} />
      )}
    </div>
  );

  return (
    <LayerCard className={props.sent || props.done ? "ring-kumo-interact" : undefined}>
      {host ? (
        <LayerCard.Secondary className="flex items-center gap-2">
          <Text size="sm" variant="secondary" as="span" DANGEROUS_className="min-w-0 truncate">
            {host}
          </Text>
        </LayerCard.Secondary>
      ) : null}
      <LayerCard.Primary className="flex flex-col gap-2">
        {body}
        {multi && props.openGallery ? (
          <PickStrip item={props.item} onOpenGallery={props.openGallery} />
        ) : null}
        {props.done || props.sent ? (
          // 済んだ操作はボタンにせず、状態として示す。
          <div className="flex justify-end">
            <Text size="sm" variant="secondary" as="span" DANGEROUS_className="inline-flex items-center gap-1">
              {props.done ? (
                <CheckCircleIcon size={16} weight="fill" className="text-kumo-success" aria-hidden />
              ) : null}
              {props.done
                ? props.item.action?.doneLabel ?? `${pickActionLabel(props.item)}済み`
                : props.item.action?.request
                  ? "処理しています"
                  : "送信しました"}
            </Text>
          </div>
        ) : props.onAction ? (
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={props.disabled}
              onClick={() => props.onAction?.(props.item)}
            >
              {pickActionLabel(props.item)}
            </Button>
          </div>
        ) : null}
      </LayerCard.Primary>
    </LayerCard>
  );
}

/** 畳んだときに並べる件数。 */
export const PICKS_COLLAPSED = 5;

export function PicksPart(props: {
  part: Extract<UiPart, { kind: "picks" }>;
  /** カードの操作を送る。どの返答のカードからでも、何件でも送れる。 */
  onAction?: (item: PickItem) => void;
  disabled?: boolean;
  /** 済んだ操作の印。item.action.doneKey が含まれていれば済みにする（画面を読み込み直しても残る）。 */
  done?: readonly string[];
}): ReactNode {
  // 1件選んだら残りを閉じる作りにはしない。送ったカードだけを送信済みにする。
  const [sentIds, setSentIds] = useState<ReadonlySet<string>>(() => new Set());
  const [gallery, setGallery] = useState<{ item: PickItem; index: number } | null>(null);
  // チャット欄の中に別のスクロール領域を作らない。最初の数件だけ並べ、残りはボタンで広げる。
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? props.part.items : props.part.items.slice(0, PICKS_COLLAPSED);
  const hidden = props.part.items.length - shown.length;

  return (
    <>
      <ul className="flex flex-col gap-2">
        {shown.map((item) => {
          const images = resolvePickImages(item);
          const openGallery =
            images.length > 0
              ? (index: number) => setGallery({ item, index })
              : undefined;

          return (
            <li key={item.id}>
              <PickRow
                item={item}
                openGallery={openGallery}
                sent={sentIds.has(item.id)}
                done={Boolean(item.action?.doneKey && props.done?.includes(item.action.doneKey))}
                disabled={props.disabled}
                onAction={
                  props.onAction
                    ? (picked) => {
                        setSentIds((current) => new Set(current).add(picked.id));
                        props.onAction?.(picked);
                      }
                    : undefined
                }
              />
            </li>
          );
        })}
      </ul>
      {hidden > 0 ? (
        <Button type="button" size="sm" variant="secondary" className="self-start" onClick={() => setExpanded(true)}>
          残り{hidden}件を表示
        </Button>
      ) : null}
      {gallery ? (
        <ImageGalleryDialog
          open
          onOpenChange={(open) => {
            if (!open) setGallery(null);
          }}
          title={gallery.item.title}
          images={resolvePickImages(gallery.item)}
          initialIndex={gallery.index}
        />
      ) : null}
    </>
  );
}

export function SourcesPart(props: { part: Extract<UiPart, { kind: "sources" }> }): ReactNode {
  const fetched = formatProducedAt(props.part.producedAt);
  return (
    <ul className="flex max-h-48 flex-col gap-2 overflow-y-auto p-0.5">
      {props.part.items.map((item) => {
        const host = hostOf(item.url);
        return (
          <li key={item.url}>
            <LayerCard>
              <LayerCard.Primary className="flex min-w-0 items-start gap-2">
                <img
                  src={`https://icons.duckduckgo.com/ip3/${host ?? "example.com"}.ico`}
                  alt=""
                  width={16}
                  height={16}
                  className="mt-0.5 size-4 shrink-0 rounded-sm"
                />
                <div className="min-w-0 flex-1">
                  <Link href={item.url} target="_blank" rel="noopener noreferrer" className="text-sm break-all">
                    {item.title}
                  </Link>
                  {host || fetched ? (
                    <Text size="sm" variant="secondary" DANGEROUS_className="mt-0.5" as="p">
                      {[host, fetched].filter(Boolean).join(" · ")}
                    </Text>
                  ) : null}
                  {item.snippet ? (
                    <Text size="sm" variant="secondary" DANGEROUS_className="mt-0.5 line-clamp-2" as="p">
                      {item.snippet}
                    </Text>
                  ) : null}
                </div>
              </LayerCard.Primary>
            </LayerCard>
          </li>
        );
      })}
    </ul>
  );
}

export function JobProgressPart(props: { part: Extract<UiPart, { kind: "job_progress" }> }): ReactNode {
  // 通常は audience=internal で renderUiParts が除外。明示 user のときのみ回数を出す。
  return (
    <div className="overflow-y-auto p-0.5" role="group" aria-label="調査回数">
      <ul className="flex flex-wrap gap-3 text-sm tabular-nums text-kumo-default">
        {props.part.meters.map((meter) => (
          <li key={meter.id}>
            {meter.label} {meter.used}/{meter.max}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FactRowsPart(props: { part: Extract<UiPart, { kind: "fact_rows" }> }): ReactNode {
  const host = hostOf(props.part.sourceUrl);
  const fetched = formatProducedAt(props.part.producedAt);
  const meta = [host, fetched].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-1">
      {meta ? (
        <Text size="sm" variant="secondary" as="p">
          {meta}
        </Text>
      ) : null}
      <TableFrame bodyClassName="max-h-64">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr>
              <th className="border-b border-kumo-line px-2 py-1.5 font-medium">項目</th>
              <th className="border-b border-kumo-line px-2 py-1.5 font-medium">値</th>
              <th className="border-b border-kumo-line px-2 py-1.5 font-medium">日付</th>
            </tr>
          </thead>
          <tbody>
            {props.part.rows.map((row) => (
              <tr key={row.id} className="border-b border-kumo-line/60">
                <td className="px-2 py-1.5 text-kumo-default">{row.label}</td>
                <td className="px-2 py-1.5 text-kumo-default tabular-nums">{row.value}</td>
                <td className="px-2 py-1.5 text-kumo-default tabular-nums">{row.asOf ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableFrame>
    </div>
  );
}

export function LedgerFiguresPart(
  props: { part: Extract<UiPart, { kind: "ledger_figures" }> }
): ReactNode {
  return (
    <ul className="flex flex-col gap-2 overflow-y-auto p-0.5">
      {props.part.items.map((item) => (
        <li key={item.id}>
          <LayerCard>
            <LayerCard.Primary className="flex items-baseline justify-between gap-3">
              <Text size="sm" variant="secondary" as="span" DANGEROUS_className="min-w-0 truncate">
                {item.title}
              </Text>
              <Text size="base" as="span" DANGEROUS_className="shrink-0 font-medium tabular-nums">
                {formatYen(item.value)}
              </Text>
            </LayerCard.Primary>
          </LayerCard>
        </li>
      ))}
    </ul>
  );
}

const SPREADSHEET_MEDIA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FilePart(props: { part: Extract<UiPart, { kind: "file" }> }): ReactNode {
  const { part } = props;
  const [open, setOpen] = useState(false);
  if (!isArtifactHref(part.href)) return null;
  const Icon = part.media === SPREADSHEET_MEDIA ? FileXlsIcon : FileArrowDownIcon;
  return (
    <LayerCard>
      <div className="flex items-center gap-1 rounded-lg py-1 pr-1">
        <button
          type="button"
          aria-label={`${part.name}を開く`}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-1.5 text-left text-kumo-default transition-colors hover:bg-kumo-tint focus-visible:ring focus-visible:ring-kumo-interact focus-visible:outline-none"
          onClick={() => setOpen(true)}
        >
          <Icon size={28} weight="duotone" className="shrink-0 text-kumo-success" aria-hidden />
          <span className="min-w-0 flex-1">
            <Text size="sm" as="span" DANGEROUS_className="block truncate font-medium">
              {part.name}
            </Text>
            <Text size="sm" variant="secondary" as="span" DANGEROUS_className="block tabular-nums">
              {formatBytes(part.byteLength)}
            </Text>
          </span>
        </button>
        <a
          href={part.href}
          download={part.name}
          aria-label={`${part.name}をダウンロード`}
          title="ダウンロード"
          className="shrink-0 rounded-lg p-2 text-kumo-subtle transition-colors hover:bg-kumo-tint hover:text-kumo-default focus-visible:ring focus-visible:ring-kumo-interact focus-visible:outline-none"
        >
          <DownloadSimpleIcon size={18} aria-hidden />
        </a>
      </div>
      <DocumentPreviewDialog
        open={open}
        onOpenChange={setOpen}
        title={part.name}
        href={part.href}
        media={part.media}
      />
    </LayerCard>
  );
}

const KANBAN_STATE_TONE: Record<string, string> = {
  未着手: "bg-kumo-tint text-kumo-subtle",
  実行中: "bg-kumo-info-tint text-kumo-info",
  確認待ち: "bg-kumo-warning-tint text-kumo-warning",
  完了: "bg-kumo-success-tint text-kumo-success"
};

export function KanbanSnipPart(props: { part: Extract<UiPart, { kind: "kanban_snip" }> }): ReactNode {
  return (
    <ul className="flex flex-col gap-2 overflow-y-auto p-0.5">
      {props.part.cards.map((card) => {
        const tone = KANBAN_STATE_TONE[card.state] ?? "bg-kumo-tint text-kumo-subtle";
        return (
          <li key={card.id}>
            <LayerCard>
              <LayerCard.Primary className="flex items-center justify-between gap-3">
                <Text size="sm" as="span" DANGEROUS_className="min-w-0 truncate">
                  {card.title}
                </Text>
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${tone}`}>{card.state}</span>
              </LayerCard.Primary>
            </LayerCard>
          </li>
        );
      })}
    </ul>
  );
}
