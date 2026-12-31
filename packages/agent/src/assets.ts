/** アセットの参照。種類と id から、題と抜粋を返す。Canvas は中身を写さず、見せるたびにここで引く。 */
import type { AssetKind } from "./canvas";
import { domainPack } from "./domain";
import type { Board } from "./kanban";
import type { Ledger } from "./ledger";

export interface AssetWorld {
  artifacts: readonly { id: string; title: string; body: string }[];
  board: Board;
  ledger: Ledger;
  threads: readonly { id: string; title: string }[];
  domain: unknown;
  documents: readonly { docId: string; name: string; media: string }[];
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
      return doc ? { title: doc.name, detail: "", excerpt: "", media: doc.media } : null;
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
    return view ? [{ kind, ref, title: view.title, detail: view.detail || view.excerpt.slice(0, 60) }] : [];
  });
}
