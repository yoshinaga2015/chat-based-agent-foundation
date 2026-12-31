/** Canvas で開いた項目の中身。盤面のカードは題と抜粋だけにし、読むのはここ。 */
import { Button, Dialog, Loader, Text } from "@cloudflare/kumo";
import { ArrowSquareOutIcon, XIcon } from "@phosphor-icons/react";
import { CANVAS_KIND_LABEL, type CanvasItem } from "agent";
import { useEffect, useState, type ReactNode } from "react";
import { documentHref } from "./api";
import { canvasCalls, itemTitle, type ItemViews } from "./canvas";
import { ChatMarkdown } from "./ChatMarkdown";
import type { Pane, ProductView, UiPart } from "./types";
import { CanvasKindIcon } from "./ui/CanvasKindIcon";
import { DocumentPreviewDialog } from "./ui/DocumentPreview";
import { renderUiParts } from "./ui/registry";
import { openWorkspace } from "./ui/WorkspaceLinkPart";

interface Props {
  canvasId: string;
  item: CanvasItem;
  views: ItemViews;
  product: ProductView;
  onClose: () => void;
  onPane: (pane: Pane) => void;
  onThread: (id: string) => void;
  onArtifact: (id: string) => void;
}

/** 中身を元の画面で見るもの（パックの記録と会話）は、開くとすぐそこへ移る。 */
export const opensAtSource = (item: CanvasItem): boolean => item.kind === "record" || item.kind === "thread";

/** 元の画面を開くボタンの、名前と行き先。 */
export function sourceOf(props: Omit<Props, "canvasId" | "onClose">): { label: string; open: () => void } | null {
  const { item, views } = props;
  if (views[item.id]?.missing) return null;
  if (item.kind === "artifact") return { label: "Artifact の画面で開く", open: () => props.onArtifact(item.ref) };
  if (item.kind === "card") return { label: "カンバンで開く", open: () => props.onPane("kanban") };
  if (item.kind === "note" || item.kind === "memo") return { label: "カスタマイズで開く", open: () => props.onPane("ability") };
  if (item.kind === "thread") return { label: "会話を開く", open: () => props.onThread(item.ref) };
  if (item.kind === "snapshot" && props.product.threads.some((thread) => thread.id === item.ref)) return { label: "元の会話を開く", open: () => props.onThread(item.ref) };
  const target = views[item.id]?.target;
  return item.kind === "record" && target ? { label: "開く", open: () => openWorkspace(target) } : null;
}

function Body(props: Props): ReactNode {
  const { item, product, canvasId } = props;
  const [part, setPart] = useState<UiPart | null | undefined>(undefined);
  useEffect(() => {
    if (item.kind !== "snapshot") return;
    let stale = false;
    setPart(undefined);
    void canvasCalls.snapshot(canvasId, item.id).then((found) => {
      if (!stale) setPart(found as UiPart | null);
    });
    return () => {
      stale = true;
    };
  }, [canvasId, item.id, item.kind]);
  if (props.views[item.id]?.missing) return <Text size="sm" as="p">元のアセットは消えています。</Text>;
  switch (item.kind) {
    case "artifact": return <ChatMarkdown text={product.artifacts?.find((row) => row.id === item.ref)?.body ?? ""} />;
    case "note": return <ChatMarkdown text={product.notes.find((row) => row.id === item.ref)?.body ?? ""} />;
    case "memo": return <ChatMarkdown text={product.memos.find((row) => row.id === item.ref)?.body ?? ""} />;
    case "card": return <ChatMarkdown text={[props.views[item.id]?.detail ?? "", product.cards.find((row) => row.id === item.ref)?.body ?? ""].filter(Boolean).join("\n\n")} />;
    case "snapshot":
      if (part === undefined) return <div role="status"><Loader /><span className="sr-only">読み込み中</span></div>;
      return part ? renderUiParts([part], { pickDisabled: true, actionDisabled: true }) : <Text size="sm" as="p">読み込めませんでした。開き直してください。</Text>;
    default: {
      const detail = props.views[item.id]?.detail;
      return detail ? <Text size="sm" as="p">{detail}</Text> : null;
    }
  }
}

function Head(props: Props & { heading: ReactNode; close: ReactNode }) {
  const source = sourceOf(props);
  return (
    <div className="flex items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-xs text-kumo-subtle"><CanvasKindIcon kind={props.item.kind} media={props.views[props.item.id]?.media} />{CANVAS_KIND_LABEL[props.item.kind]}</span>
        {props.heading}
      </div>
      {source ? <Button size="sm" shape="square" variant="ghost" type="button" aria-label={source.label} title={source.label} onClick={source.open}><ArrowSquareOutIcon size={16} aria-hidden /></Button> : null}
      {props.close}
    </div>
  );
}

/** wide なら Canvas の横の列に、狭ければ下から出る面に出す。書類はどちらでも、書類の画面と同じ面で開く。 */
export function CanvasItemPanel(props: Props & { wide: boolean }) {
  const { item, views } = props;
  const title = itemTitle(item, views);
  if (item.kind === "document" && !views[item.id]?.missing) {
    return <DocumentPreviewDialog open onOpenChange={(open) => { if (!open) props.onClose(); }} title={title} href={documentHref(item.ref)} media={views[item.id]?.media ?? ""} />;
  }
  if (props.wide) {
    return (
      <section aria-label={title} className="flex min-h-0 flex-1 flex-col gap-4 p-4">
        <Head {...props} heading={<Text variant="heading" as="h2" DANGEROUS_className="break-words">{title}</Text>} close={<Button size="sm" shape="square" variant="ghost" type="button" aria-label="閉じる" title="閉じる" onClick={props.onClose}><XIcon size={16} aria-hidden /></Button>} />
        <div className="min-h-0 flex-1 overflow-y-auto p-0.5 text-sm"><Body {...props} /></div>
      </section>
    );
  }
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <Dialog size="lg" className="flex max-h-[85dvh] flex-col gap-4 p-5">
        <Head {...props} heading={<Dialog.Title className="m-0 text-base font-medium break-words text-kumo-default">{title}</Dialog.Title>} close={<Dialog.Close render={<Button size="sm" shape="square" variant="ghost" type="button" aria-label="閉じる" title="閉じる"><XIcon size={16} aria-hidden /></Button>} />} />
        <div className="min-h-0 flex-1 overflow-y-auto p-0.5 text-sm"><Body {...props} /></div>
      </Dialog>
    </Dialog.Root>
  );
}
