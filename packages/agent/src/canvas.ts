/**
 * Canvas。アセットを自由に置く面。持つのは配置だけで、アセットの中身は写さずに参照する。
 * 画面の操作も、エージェントの操作も、ここの同じ関数を通る。どの変更も前と後を残し、後から戻せる。
 */

/** 置けるアセット。record はパックの記録で、ref は「種類/id」。snapshot は、チャットに出た表やグラフの写し。 */
export const ASSET_KINDS = ["artifact", "document", "card", "note", "memo", "thread", "record", "snapshot"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
/** text は付箋、section はグループ。どちらも Canvas だけにあり、元のアセットは無い。 */
export type CanvasItemKind = AssetKind | "text" | "section";

export interface CanvasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CanvasItem extends CanvasRect {
  id: string;
  kind: CanvasItemKind;
  ref: string;
  /** 置いたときの題。元が消えたあとも、何だったかを見せる。section ではグループの名前。 */
  title: string;
  /** 付箋の文。snapshot では、写した部品の JSON。 */
  text: string;
  section: string | null;
  by: "owner" | "agent";
  /** グループを動かした分の合計。左上のつまみで広げた分は含まない。中の項目を、今のグループの同じ所へ戻すときに使う。 */
  shift?: CanvasPoint;
}

export interface CanvasBrief {
  id: string;
  title: string;
  updatedAt: number;
  count: number;
}

export const CANVAS_MAX = 50;
export const CANVAS_ITEMS_MAX = 500;
export const CANVAS_TITLE_MAX = 80;
export const CANVAS_TEXT_MAX = 4000;
export const CANVAS_SNAPSHOT_MAX = 60_000;
/** 残す変更の数。これより古い変更は戻せない。 */
export const CANVAS_BATCHES_KEEP = 100;
const CANVAS_REACH = 200_000;
/** 名前を決めずに作ったときの名前。 */
export const CANVAS_UNTITLED = "無題の Canvas";
export const SECTION_UNTITLED = "無題のグループ";

/** まだ使っていない名前。同じ名前があれば番号を付け、一覧で見分けられるようにする。 */
export function freshName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  let name = base;
  for (let count = 2; names.has(name); count += 1) name = `${base} ${count}`;
  return name;
}

/** 1つの変更。画面も並べ方の計算も、これに直してから当てる。 */
export type CanvasOp =
  | { op: "put"; item: CanvasItem }
  | { op: "move"; id: string; x?: number; y?: number; w?: number; h?: number; section?: string | null }
  /** was は、書き直す人が見ていた文。今の文と違えば、ほかで変わっているので断る。 */
  | { op: "write"; id: string; text: string; was: string }
  | { op: "remove"; ids: string[] };

export interface CanvasChange {
  id: string;
  before: CanvasItem | null;
  after: CanvasItem | null;
  /** そのとき入っていたグループの shift。あとでグループが動いても、グループの中の同じ所へ戻すため。 */
  base?: { before?: CanvasPoint; after?: CanvasPoint };
}

export interface CanvasPoint {
  x: number;
  y: number;
}

export type CanvasApplied = { ok: true; items: CanvasItem[]; changes: CanvasChange[] } | { ok: false; reason: CanvasRefusal; constraint: string };

/** changed は文が、gone は項目そのものが、ほかで変わっていた。 */
export type CanvasRefusal = "invalid_value" | "changed" | "gone" | "too_many";

const refuse = (reason: CanvasRefusal, constraint: string): CanvasApplied => ({ ok: false, reason, constraint });

export function isContainer(item: Pick<CanvasItem, "kind">): boolean {
  return item.kind === "section";
}

function whole(value: unknown, fallback: number, min = -CANVAS_REACH, max = CANVAS_REACH): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : fallback;
}

/** 外から来た項目を、保存できる形にする。読めなければ null。 */
export function canvasItemInput(raw: unknown): CanvasItem | null {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kind = input["kind"] as CanvasItemKind;
  const text = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : "");
  if (!([...ASSET_KINDS, "text", "section"] as readonly unknown[]).includes(kind) || !/^it-[0-9a-z]{4,16}$/.test(text("id"))) return null;
  if (kind !== "text" && kind !== "section" && (!text("ref") || text("ref").length > 300)) return null;
  if (text("text").length > (kind === "snapshot" ? CANVAS_SNAPSHOT_MAX : CANVAS_TEXT_MAX)) return null;
  const size = CANVAS_SIZE[kind];
  return {
    id: text("id"), kind, ref: kind === "text" || kind === "section" ? "" : text("ref"), title: [...text("title").trim()].slice(0, 200).join(""), text: text("text"),
    x: whole(input["x"], 0), y: whole(input["y"], 0), w: whole(input["w"], size.w, 80, 8000), h: whole(input["h"], size.h, 40, 8000),
    section: typeof input["section"] === "string" && kind !== "section" ? (input["section"] as string) : null,
    by: input["by"] === "agent" ? "agent" : "owner"
  };
}

/** 置いたときの大きさ。 */
export const CANVAS_SIZE: Readonly<Record<CanvasItemKind, { w: number; h: number }>> = {
  artifact: { w: 260, h: 168 },
  document: { w: 220, h: 88 },
  card: { w: 220, h: 112 },
  note: { w: 220, h: 128 },
  memo: { w: 220, h: 128 },
  thread: { w: 220, h: 88 },
  record: { w: 240, h: 88 },
  snapshot: { w: 240, h: 88 },
  text: { w: 200, h: 120 },
  section: { w: 560, h: 360 }
};

export function newCanvasId(prefix: "cv" | "it" | "cb"): string {
  return `${prefix}-${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
}

/** 変更を順に当てる。1つでも当てられなければ、どれも当てない。 */
export function applyCanvasOps(items: readonly CanvasItem[], ops: readonly CanvasOp[]): CanvasApplied {
  const opened = new Map(items.map((item) => [item.id, item]));
  const now = new Map(opened);
  const first = new Map<string, CanvasItem | null>();
  const set = (id: string, next: CanvasItem | null) => {
    if (!first.has(id)) first.set(id, now.get(id) ?? null);
    if (next) now.set(id, next);
    else now.delete(id);
  };
  for (const op of ops) {
    if (op.op === "put") {
      const item = canvasItemInput(op.item);
      if (!item) return refuse("invalid_value", "置けない項目です");
      set(item.id, item);
      continue;
    }
    if (op.op === "remove") {
      for (const id of op.ids) {
        const gone = now.get(id);
        if (!gone) continue;
        set(id, null);
        // グループを外しても、中の項目は残す。
        if (isContainer(gone)) for (const item of [...now.values()]) if (item.section === id) set(item.id, { ...item, section: null });
      }
      continue;
    }
    const item = now.get(op.id);
    // 動かしている間に外された項目は、黙って飛ばす。書いた文は失わせない。
    if (!item && op.op === "write") return refuse("gone", "書き直す項目が、もう Canvas にありません");
    if (!item) continue;
    if (op.op === "move") {
      const section = op.section === undefined || isContainer(item) ? item.section : op.section;
      const [x, y] = [whole(op.x, item.x), whole(op.y, item.y)];
      // 大きさを書いていなければ、グループを中身ごと動かしている。
      const slid = isContainer(item) && op.w === undefined && op.h === undefined && (x !== item.x || y !== item.y);
      set(item.id, { ...item, x, y, w: whole(op.w, item.w, 80, 8000), h: whole(op.h, item.h, 40, 8000), section, ...(slid ? { shift: { x: (item.shift?.x ?? 0) + x - item.x, y: (item.shift?.y ?? 0) + y - item.y } } : {}) });
      continue;
    }
    const key = isContainer(item) ? "title" : "text";
    if (item.kind !== "text" && !isContainer(item)) return refuse("invalid_value", "文を書けるのは、付箋とグループの名前だけです");
    if (item[key] !== op.was) return refuse("changed", "ほかで書き直されています。今の文を確かめてください");
    const text = op.text.trim();
    // 付箋は、置いてから書く。書く前と、書いた文を消したあとは空でよい。
    if (key === "title" && !text) return refuse("invalid_value", "グループの名前が要ります");
    const max = key === "title" ? CANVAS_TITLE_MAX : CANVAS_TEXT_MAX;
    if ([...text].length > max) return refuse("invalid_value", `文は${max}文字まで`);
    set(item.id, { ...item, [key]: text });
  }
  // 上限を超えていても、減らす操作と動かす操作は通す。
  if (now.size > CANVAS_ITEMS_MAX && now.size > items.length) return refuse("too_many", `1つの Canvas に置けるのは${CANVAS_ITEMS_MAX}件までです`);
  // グループが無くなっていれば、外に出す。
  for (const item of [...now.values()]) if (item.section !== null && !now.has(item.section)) set(item.id, { ...item, section: null });
  const changes = [...first].map(([id, before]): CanvasChange => {
    const after = now.get(id) ?? null;
    const base = { before: originOf(opened, before), after: originOf(now, after) };
    return { id, before, after, ...(base.before || base.after ? { base: { ...(base.before ? { before: base.before } : {}), ...(base.after ? { after: base.after } : {}) } } : {}) };
  }).filter((change) => !sameItem(change.before, change.after));
  return { ok: true, items: [...now.values()], changes };
}

function originOf(items: ReadonlyMap<string, CanvasItem>, item: CanvasItem | null): CanvasPoint | undefined {
  const section = item?.section ? items.get(item.section) : undefined;
  return section ? section.shift ?? { x: 0, y: 0 } : undefined;
}

const PLACE = ["x", "y", "w", "h", "section"] as const;
const WORDS = ["kind", "ref", "title", "text"] as const;
const same = (left: CanvasItem, right: CanvasItem, keys: readonly (typeof PLACE)[number][] | readonly (typeof WORDS)[number][]) => keys.every((key) => left[key] === right[key]);

export function sameItem(left: CanvasItem | null, right: CanvasItem | null): boolean {
  if (left === null || right === null) return left === right;
  return same(left, right, WORDS) && same(left, right, PLACE) && left.shift?.x === right.shift?.x && left.shift?.y === right.shift?.y;
}

/** 残すときに、変わっていない文を落とす。動かしただけの変更に、長い付箋の文を2度書かない。落とした変更は、あとで続きとまとめられない。 */
export function slimChange(change: CanvasChange): CanvasChange {
  const { before, after } = change;
  return before && after && same(before, after, WORDS) ? { ...change, before: { ...before, title: "", text: "" }, after: { ...after, title: "", text: "" } } : change;
}

/** 同じ変更に続けて当てた分を、1つにまとめる。前は最初の前、後は最後の後。どちらも、落とす前の形で渡す。 */
export function joinChange(first: CanvasChange, next: CanvasChange): CanvasChange | null {
  if (sameItem(first.before, next.after)) return null;
  const base = { ...(first.base?.before ? { before: first.base.before } : {}), ...(next.base?.after ? { after: next.base.after } : {}) };
  return { id: next.id, before: first.before, after: next.after, ...(base.before || base.after ? { base } : {}) };
}

/**
 * 変更を戻す。場所と文は別々に見て、あとから変わったほうはそのまま残す。kept は、そのまま残した項目の数。
 * forward なら、戻したものをもう一度当てる。
 */
export function revertChanges(items: readonly CanvasItem[], changes: readonly CanvasChange[], forward = false): { items: CanvasItem[]; done: number; kept: number } {
  const opened: ReadonlyMap<string, CanvasItem> = new Map(items.map((item) => [item.id, item]));
  const now = new Map(opened);
  let done = 0;
  let kept = 0;
  /** そのあとでグループが動いた分だけ、ずらす。 */
  const seat = (item: CanvasItem, base: CanvasPoint | undefined, sections: ReadonlyMap<string, CanvasItem>): CanvasItem => {
    const moved = originOf(sections, item);
    return moved && base ? { ...item, x: item.x + moved.x - base.x, y: item.y + moved.y - base.y } : item;
  };
  // グループを先に戻す。中の項目の位置は、グループの位置から決まる。
  const isSection = (change: CanvasChange) => isContainer(change.before ?? change.after!);
  for (const change of [...changes.filter(isSection), ...changes.filter((row) => !isSection(row))]) {
    const [was, goal, wasBase, base] = forward ? [change.before, change.after, change.base?.before, change.base?.after] : [change.after, change.before, change.base?.after, change.base?.before];
    const item = now.get(change.id);
    // グループごと動かされただけなら、変わっていないとみなす。
    const from = was && seat(was, wasBase, opened);
    if (!from || !goal) {
      if (from ? !item || !sameItem(item, from) : item !== undefined) {
        // もう望みの形になっていれば、残したとは数えない。
        if (from ? item : true) kept += 1;
        continue;
      }
      if (goal) now.set(change.id, seat(goal, base, now));
      else now.delete(change.id);
      done += 1;
      continue;
    }
    if (!item) continue;
    let next = item;
    let held = false;
    if (!same(was!, goal, PLACE)) {
      if (same(item, from, PLACE)) {
        const { x, y, w, h, section, shift } = seat(goal, base, now);
        next = { ...next, x, y, w, h, section, ...(isContainer(next) ? { shift } : {}) };
      } else held = true;
    }
    if (!same(was!, goal, WORDS)) {
      if (same(item, from, WORDS)) next = { ...next, kind: goal.kind, ref: goal.ref, title: goal.title, text: goal.text };
      else held = true;
    }
    now.set(change.id, next);
    if (held) kept += 1;
    else done += 1;
  }
  // 戻した結果、グループが無くなった項目は外に出す。
  const next = [...now.values()].map((item) => (item.section !== null && !now.has(item.section) ? { ...item, section: null } : item));
  return { items: next, done, kept };
}
