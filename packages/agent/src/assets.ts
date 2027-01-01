/** アセットの参照。種類と id から、題と抜粋を返す。Canvas は中身を写さず、見せるたびにここで引く。 */
import type { AssetKind } from "./canvas";
import { domainPack } from "./domain";
import type { Board } from "./kanban";
import { FILE_KIND_LABEL, fileKind } from "./files";
import type { Ledger } from "./ledger";

/** 預けたファイルの、画面に出すための情報。 */
export interface FileView {
  version: number;
  /** 中身を読み取って置いてあるか。無ければ、画面が読み取る。 */
  ready: boolean;
  /** 縮めた絵の大きさ。絵にできないファイルには無い。 */
  thumb?: { w: number; h: number };
}

export interface AssetWorld {
  artifacts: readonly { id: string; title: string; body: string }[];
  board: Board;
  ledger: Ledger;
  threads: readonly { id: string; title: string }[];
  domain: unknown;
  documents: readonly { docId: string; name: string; media: string; file?: FileView }[];
}

export interface AssetView {
  title: string;
  /** 1行の補足（カードの状態など）。 */
  detail: string;
  /** 本文の初めのほう。Markdown の記号は外す。 */
  excerpt: string;
  /** パックの記録を開く先。中身は殻が知らない。 */
  target?: string;
  media?: string;
  file?: FileView;
}

/** 絵を見せるときの、長いほうの辺。 */
const PICTURE_SIDE = 320;
const PAGE_WIDTH = 220;
/** 絵の下に名前を出す所の高さ。画像は絵だけを見せるので、付けない。 */
export const FILE_CAPTION = 32;

/** 置いたときの大きさ。絵の縦横の比に合わせる。絵がなければ、種類ごとの決まった大きさ（CANVAS_SIZE）。 */
export function assetSize(view: Pick<AssetView, "title" | "media" | "file">): { w: number; h: number } | undefined {
  const thumb = view.file?.thumb;
  if (!thumb || thumb.w <= 0 || thumb.h <= 0) return undefined;
  const kind = fileKind(view.title, view.media ?? "");
  const scale = kind === "pdf" ? PAGE_WIDTH / thumb.w : PICTURE_SIDE / Math.max(thumb.w, thumb.h);
  return { w: Math.max(80, Math.round(thumb.w * scale)), h: Math.min(640, Math.max(48, Math.round(thumb.h * scale))) + (kind === "image" ? 0 : FILE_CAPTION) };
}

const EXCERPT_CHARS = 240;

/** 表と記号を外し、読める文だけにする。 */
export function plainExcerpt(markdown: string, max = EXCERPT_CHARS): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
    .replace(/^\s*(?:#{1,6}|[-*+]|>|\d+\.)\s+/gm, "")
    .replace(/\s*\|\s*/g, " ")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

const firstLine = (text: string) => plainExcerpt(text.split("\n").find((line) => line.trim()) ?? "", 40);

/** snapshot は Canvas が中身を持つので、ここでは引けない。 */
export function assetOf(world: AssetWorld, kind: AssetKind, ref: string): AssetView | null {
  switch (kind) {
    case "artifact": {
      const row = world.artifacts.find((item) => item.id === ref);
      return row ? { title: row.title, detail: "", excerpt: plainExcerpt(row.body) } : null;
    }
    case "card": {
      const card = world.board.cards.get(ref);
      return card && card.deletedAt === null ? { title: card.title, detail: [card.state, card.due ? `期限 ${card.due}` : ""].filter(Boolean).join("・"), excerpt: plainExcerpt(card.body) } : null;
    }
    case "note": {
      const note = world.ledger.notes.get(ref);
      return note && note.deletedAt === null ? { title: note.title || "無題のノート", detail: note.value === null ? "" : String(note.value), excerpt: plainExcerpt(note.body) } : null;
    }
    case "memo": {
      const memo = world.ledger.memos.get(ref);
      return memo ? { title: firstLine(memo.body) || "メモ", detail: "", excerpt: plainExcerpt(memo.body) } : null;
    }
    case "thread": {
      const thread = world.threads.find((item) => item.id === ref);
      return thread ? { title: thread.title, detail: "", excerpt: "" } : null;
    }
    case "document": {
      const doc = world.documents.find((item) => item.docId === ref);
      return doc ? { title: doc.name, detail: FILE_KIND_LABEL[fileKind(doc.name, doc.media)], excerpt: "", media: doc.media, ...(doc.file ? { file: doc.file } : {}) } : null;
    }
    case "record": {
      const [name, ...rest] = ref.split("/");
      const link = domainPack().records?.link?.(world.domain, name ?? "", rest.join("/")) ?? null;
      return link ? { title: link.title, detail: link.detail ?? "", excerpt: "", target: link.target } : null;
    }
    default:
      return null;
  }
}

export interface AssetChoice {
  kind: AssetKind;
  ref: string;
  title: string;
  detail: string;
  size?: { w: number; h: number };
}

/** 置けるもの。新しいものほど先に出す（保存の並びが古い順のものは、逆にする）。 */
export function listAssets(world: AssetWorld): AssetChoice[] {
  const refs: [AssetKind, string][] = [
    ...(domainPack().records?.list?.(world.domain) ?? []).map((row): [AssetKind, string] => ["record", `${row.kind}/${row.id}`]),
    ...[...world.artifacts].reverse().map((row): [AssetKind, string] => ["artifact", row.id]),
    ...[...world.board.cards.keys()].reverse().map((id): [AssetKind, string] => ["card", id]),
    ...[...world.ledger.notes.keys()].reverse().map((id): [AssetKind, string] => ["note", id]),
    ...[...world.ledger.memos.keys()].reverse().map((id): [AssetKind, string] => ["memo", id]),
    ...world.documents.map((row): [AssetKind, string] => ["document", row.docId]),
    ...world.threads.map((row): [AssetKind, string] => ["thread", row.id])
  ];
  return refs.flatMap(([kind, ref]) => {
    const view = assetOf(world, kind, ref);
    const size = view ? assetSize(view) : undefined;
    return view ? [{ kind, ref, title: view.title, detail: view.detail || view.excerpt.slice(0, 60), ...(size ? { size } : {}) }] : [];
  });
}
