import { ArticleIcon, ChartBarIcon, ChatIcon, CornersOutIcon, FileTextIcon, ImageIcon, KanbanIcon, NoteIcon, NotebookIcon, SquaresFourIcon, StickerIcon, type Icon } from "@phosphor-icons/react";
import type { CanvasItem } from "agent";
import { registeredWorkspace } from "../workspace";

const ICONS: Record<Exclude<CanvasItem["kind"], "record">, Icon> = {
  artifact: ArticleIcon,
  document: FileTextIcon,
  card: KanbanIcon,
  note: NotebookIcon,
  memo: NoteIcon,
  thread: ChatIcon,
  snapshot: ChartBarIcon,
  text: StickerIcon,
  section: CornersOutIcon
};

/** 置いたものの種類。パックの記録は、ワークスペースと同じ印にする。 */
export function CanvasKindIcon(props: { kind: CanvasItem["kind"]; media?: string | undefined; size?: number }) {
  const Mark = props.kind === "record" ? registeredWorkspace()?.icon ?? SquaresFourIcon : props.media?.startsWith("image/") ? ImageIcon : ICONS[props.kind];
  return <Mark size={props.size ?? 14} className="shrink-0" aria-hidden />;
}
