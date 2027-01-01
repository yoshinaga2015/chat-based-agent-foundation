import { ArticleIcon, ChartBarIcon, ChatIcon, CornersOutIcon, FileTextIcon, FileAudioIcon, FileDocIcon, FilePdfIcon, FilePptIcon, FileVideoIcon, FileXlsIcon, ImageIcon, KanbanIcon, NoteIcon, NotebookIcon, SquaresFourIcon, StickerIcon, type Icon } from "@phosphor-icons/react";
import { fileKind, type CanvasItem, type FileKind } from "agent";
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

const FILE_ICONS: Record<FileKind, Icon> = {
  image: ImageIcon,
  pdf: FilePdfIcon,
  video: FileVideoIcon,
  audio: FileAudioIcon,
  sheet: FileXlsIcon,
  word: FileDocIcon,
  slides: FilePptIcon,
  text: FileTextIcon,
  other: FileTextIcon
};

/** 置いたものの種類。パックの記録は、ワークスペースと同じ印にする。 */
export function CanvasKindIcon(props: { kind: CanvasItem["kind"]; media?: string | undefined; size?: number }) {
  const Mark = props.kind === "record" ? registeredWorkspace()?.icon ?? SquaresFourIcon : props.kind === "document" ? FILE_ICONS[fileKind("", props.media ?? "")] : ICONS[props.kind];
  return <Mark size={props.size ?? 14} className="shrink-0" aria-hidden />;
}
