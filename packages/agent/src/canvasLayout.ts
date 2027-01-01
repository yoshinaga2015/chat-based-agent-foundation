/**
 * Canvas の並べ方。モデルには座標を決めさせず、「この下に」「格子に」といった頼みから、重ならない位置をここで計算する。
 * 画面のメニュー（ドラッグしない置き方）も、同じ計算を使う。
 */
import { CANVAS_SIZE, CANVAS_TEXT_MAX, CANVAS_TITLE_MAX, isContainer, newCanvasId, type AssetKind, type CanvasItem, type CanvasItemKind, type CanvasOp, type CanvasRect } from "./canvas";

export const CANVAS_SIDES = ["right", "below", "left", "above"] as const;
export type CanvasSide = (typeof CANVAS_SIDES)[number];
export const CANVAS_ARRANGES = ["grid", "row", "column"] as const;
export type CanvasArrange = (typeof CANVAS_ARRANGES)[number];

const GAP = 24;
const PAD = 24;
/** グループの名前を出す所。 */
const HEAD = 52;
/** 書いた文に合わせて付箋を伸ばす高さの上限。 */
const NOTE_TALL = 600;

export interface CanvasNewItem {
  kind: Exclude<CanvasItemKind, "section">;
  ref: string;
  title: string;
  text?: string;
  /** 絵の比に合わせた大きさ。省くと種類ごとの大きさ。 */
  size?: { w: number; h: number };
}

/** 頼みごと。near は、置く相手の項目かグループ。相手がグループなら、side を省くと中に入れ、書くとグループの外のその側に置く。at は、相手がないときに置く所（見えている範囲の真ん中など）。 */
export type CanvasEdit =
  | { op: "add"; items: CanvasNewItem[]; near?: string; side?: CanvasSide; at?: { x: number; y: number } }
  | { op: "place"; ids: string[]; near: string; side?: CanvasSide }
  | { op: "arrange"; ids: string[]; how: CanvasArrange }
  | { op: "section"; title: string; ids: string[]; at?: { x: number; y: number } }
  | { op: "remove"; ids: string[] };

/** lost は、頼みにあったが Canvas に無い項目。constraint は画面にも出すので、id を書かない。 */
export type CanvasPlan = { ok: true; ops: CanvasOp[]; ids: string[] } | { ok: false; constraint: string; lost?: string[] };

function hits(left: CanvasRect, right: CanvasRect, gap = GAP / 2): boolean {
  return left.x < right.x + right.w + gap && right.x < left.x + left.w + gap && left.y < right.y + right.h + gap && right.y < left.y + left.h + gap;
}

export function boundsOf(rects: readonly CanvasRect[]): CanvasRect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return { x, y, w: Math.max(...rects.map((rect) => rect.x + rect.w)) - x, h: Math.max(...rects.map((rect) => rect.y + rect.h)) - y };
}

/** 決めた向きへ、ぶつからなくなるまでずらす。 */
function slide(rect: CanvasRect, blockers: readonly CanvasRect[], side: CanvasSide): CanvasRect {
  let next = rect;
  for (let step = 0; step <= blockers.length; step += 1) {
    const hit = blockers.find((other) => hits(next, other));
    if (!hit) return next;
    next = side === "right" ? { ...next, x: hit.x + hit.w + GAP }
      : side === "left" ? { ...next, x: hit.x - next.w - GAP }
        : side === "above" ? { ...next, y: hit.y - next.h - GAP } : { ...next, y: hit.y + hit.h + GAP };
  }
  return next;
}

/** 上から左から読む順。少しの上下のずれは、同じ行とみなす。 */
export function readingOrder<T extends CanvasRect>(items: readonly T[]): T[] {
  const rest = [...items].sort((left, right) => left.y - right.y || left.x - right.x);
  const out: T[] = [];
  while (rest.length > 0) {
    const top = rest[0]!;
    const row = rest.filter((item) => item.y < top.y + Math.min(top.h, 80) / 2);
    out.push(...row.sort((left, right) => left.x - right.x));
    for (const item of row) rest.splice(rest.indexOf(item), 1);
  }
  return out;
}

/** 大きさの並びを、原点から並べる。 */
function lay(sizes: readonly { w: number; h: number }[], how: CanvasArrange, columns = Math.ceil(Math.sqrt(sizes.length))): CanvasRect[] {
  const cols = how === "row" ? sizes.length : how === "column" ? 1 : Math.max(1, columns);
  const widths = Array.from({ length: cols }, (_, col) => Math.max(0, ...sizes.filter((_size, index) => index % cols === col).map((size) => size.w)));
  const rows = Math.ceil(sizes.length / cols);
  const heights = Array.from({ length: rows }, (_, row) => Math.max(0, ...sizes.slice(row * cols, (row + 1) * cols).map((size) => size.h)));
  const before = (list: readonly number[], count: number) => list.slice(0, count).reduce((sum, value) => sum + value + GAP, 0);
  return sizes.map((size, index) => ({ x: before(widths, index % cols), y: before(heights, Math.floor(index / cols)), w: size.w, h: size.h }));
}

/** グループの外では、グループからはみ出した項目も含めて、すべてがぶつかる相手になる。グループの中では、同じグループの項目だけ。動かすグループの中身は除く。 */
function blockersIn(items: readonly CanvasItem[], section: string | null, except: ReadonlySet<string>): CanvasItem[] {
  return items.filter((item) => !except.has(item.id) && (section === null ? item.section === null || !except.has(item.section) : item.section === section));
}

const at = (rects: readonly CanvasRect[], x: number, y: number): CanvasRect[] => rects.map((rect) => ({ ...rect, x: rect.x + x, y: rect.y + y }));

/** グループを、中の項目が入る大きさに広げる。縮めはしない。 */
function growSection(items: readonly CanvasItem[], id: string, moved: ReadonlyMap<string, CanvasRect & { section: string | null }>, added: readonly CanvasRect[] = []): CanvasOp[] {
  const section = items.find((item) => item.id === id);
  if (!section) return [];
  const inside = [
    ...items.map((item) => ({ ...item, ...moved.get(item.id) })).filter((item) => item.section === id && item.id !== id),
    ...added
  ];
  if (inside.length === 0) return [];
  const box = boundsOf(inside);
  const x = Math.min(section.x, box.x - PAD);
  const y = Math.min(section.y, box.y - HEAD);
  const w = Math.max(section.x + section.w, box.x + box.w + PAD) - x;
  const h = Math.max(section.y + section.h, box.y + box.h + PAD) - y;
  return x === section.x && y === section.y && w === section.w && h === section.h ? [] : [{ op: "move", id, x, y, w, h }];
}

/** 相手のそばか、グループの中の、空いた所。 */
function spotFor(items: readonly CanvasItem[], sizes: readonly { w: number; h: number }[], near: CanvasItem | null, asked: CanvasSide | undefined, start: { x: number; y: number }, except: ReadonlySet<string>): { rects: CanvasRect[]; section: string | null } {
  const side = asked ?? "below";
  if (near && isContainer(near) && !asked) {
    const inside = blockersIn(items, near.id, except);
    const widest = Math.max(...sizes.map((size) => size.w));
    const columns = Math.max(1, Math.min(sizes.length, Math.floor((near.w - PAD * 2 + GAP) / (widest + GAP))));
    const rects = lay(sizes, "grid", columns);
    const y = inside.length > 0 ? Math.max(...inside.map((item) => item.y + item.h)) + GAP : near.y + HEAD;
    return { rects: at(rects, near.x + PAD, y), section: near.id };
  }
  const how: CanvasArrange = sizes.length > 4 ? "grid" : side === "right" || side === "left" ? "column" : "row";
  const rects = lay(sizes, how);
  const box = boundsOf(rects);
  const section = near?.section ?? null;
  const from = !near ? { x: start.x - box.w / 2, y: start.y - box.h / 2 }
    : side === "right" ? { x: near.x + near.w + GAP, y: near.y }
      : side === "left" ? { x: near.x - box.w - GAP, y: near.y }
        : side === "above" ? { x: near.x, y: near.y - box.h - GAP } : { x: near.x, y: near.y + near.h + GAP };
  const free = slide({ ...from, w: box.w, h: box.h }, blockersIn(items, section, except), near ? side : "below");
  return { rects: at(rects, Math.round(free.x), Math.round(free.y)), section };
}

/**
 * 返答を書いている間に、利用者が外したり動かしたりした分に合わせる。外された項目は頼みから除き、相手が無くなっていれば空いた所に置く。
 * 頼みが成り立たなくなったら null。
 */
export function adaptCanvasEdit(items: readonly CanvasItem[], edit: CanvasEdit): CanvasEdit | null {
  const here = new Set(items.map((item) => item.id));
  if (edit.op === "add") {
    if (!edit.near || here.has(edit.near)) return edit;
    const { near: _near, side: _side, ...rest } = edit;
    return rest;
  }
  const ids = edit.ids.filter((id) => here.has(id));
  if (edit.ids.length > 0 && ids.length === 0) return null;
  return edit.op === "place" && !here.has(edit.near) ? null : { ...edit, ids };
}

/** 頼みごとを、項目ごとの変更に直す。 */
export function planCanvasEdit(items: readonly CanvasItem[], edit: CanvasEdit, by: CanvasItem["by"], newId: () => string = () => newCanvasId("it")): CanvasPlan {
  const byId = new Map(items.map((item) => [item.id, item]));
  const missing = (ids: readonly string[]) => ids.filter((id) => !byId.has(id));
  const lost = (ids: readonly string[]): CanvasPlan => ({ ok: false, constraint: "選んだ項目の一部が、もうこの Canvas にありません", lost: [...ids] });

  if (edit.op === "remove") return missing(edit.ids).length > 0 ? lost(missing(edit.ids)) : { ok: true, ops: [{ op: "remove", ids: edit.ids }], ids: edit.ids };

  if (edit.op === "add") {
    if (edit.items.length === 0) return { ok: false, constraint: "置くものがありません" };
    const near = edit.near ? byId.get(edit.near) ?? null : null;
    if (edit.near && !near) return lost([edit.near]);
    const { rects, section } = spotFor(items, edit.items.map((item) => item.size ?? CANVAS_SIZE[item.kind]), near, edit.side, edit.at ?? defaultSpot(items), new Set());
    const made = edit.items.map((item, index): CanvasItem => ({ id: newId(), kind: item.kind, ref: item.ref, title: item.title, text: item.text ?? "", ...rects[index]!, section, by }));
    return { ok: true, ops: [...made.map((item): CanvasOp => ({ op: "put", item })), ...(section ? growSection(items, section, new Map(), rects) : [])], ids: made.map((item) => item.id) };
  }

  const ids = [...new Set(edit.ids)];
  if (missing(ids).length > 0) return lost(missing(ids));

  if (edit.op === "section") {
    const title = [...edit.title.trim()].slice(0, CANVAS_TITLE_MAX).join("");
    if (!title) return { ok: false, constraint: "グループの名前が要ります" };
    if (ids.some((id) => isContainer(byId.get(id)!))) return { ok: false, constraint: "グループの中にグループは作れません" };
    const id = newId();
    const members = readingOrder(ids.map((item) => byId.get(item)!));
    if (members.length === 0) {
      const size = CANVAS_SIZE.section;
      const start = edit.at ?? defaultSpot(items);
      const free = slide({ x: start.x - size.w / 2, y: start.y - size.h / 2, ...size }, blockersIn(items, null, new Set()), "below");
      return { ok: true, ops: [{ op: "put", item: { id, kind: "section", ref: "", title, text: "", ...round(free), section: null, by } }], ids: [id] };
    }
    const wrap = (rects: readonly CanvasRect[]): CanvasRect => {
      const box = boundsOf(rects);
      return { x: box.x - PAD, y: box.y - HEAD, w: Math.max(box.w + PAD * 2, 240), h: box.h + HEAD + PAD };
    };
    const outside = blockersIn(items, null, new Set(ids));
    // 今の位置のまま囲めるなら動かさない。ほかの項目を巻き込むなら、格子に並べ直して空いた所へ置く。
    const kept = wrap(members);
    if (!outside.some((other) => hits(kept, other, 0))) {
      return { ok: true, ops: [{ op: "put", item: { id, kind: "section", ref: "", title, text: "", ...round(kept), section: null, by } }, ...members.map((item): CanvasOp => ({ op: "move", id: item.id, section: id }))], ids: [id] };
    }
    const rects = lay(members, "grid");
    const free = slide({ ...wrap(at(rects, kept.x + PAD, kept.y + HEAD)) }, outside, "below");
    const placed = at(rects, free.x + PAD, free.y + HEAD);
    return {
      ok: true,
      ops: [{ op: "put", item: { id, kind: "section", ref: "", title, text: "", ...round(free), section: null, by } }, ...members.map((item, index): CanvasOp => ({ op: "move", id: item.id, x: placed[index]!.x, y: placed[index]!.y, section: id }))],
      ids: [id]
    };
  }

  if (edit.op === "place") {
    const near = byId.get(edit.near);
    if (!near) return lost([edit.near]);
    if (ids.includes(near.id)) return { ok: false, constraint: "自分のそばには置けません" };
    const moving = readingOrder(ids.map((id) => byId.get(id)!));
    if (moving.length === 0) return { ok: false, constraint: "動かす項目がありません" };
    if (moving.some(isContainer) && (moving.length > 1 || near.section !== null || (isContainer(near) && !edit.side))) return { ok: false, constraint: "グループは1つずつ、グループの外の項目のそばへ動かしてください" };
    const { rects, section } = spotFor(items, moving, near, edit.side, near, new Set(ids));
    return { ok: true, ops: movesOf(items, moving, rects, section), ids };
  }

  // 並べる。グループを1つ選んだら、その中身を並べる。
  const only = ids.length === 1 ? byId.get(ids[0]!)! : null;
  const targets = readingOrder(only && isContainer(only) ? items.filter((item) => item.section === only.id) : ids.map((id) => byId.get(id)!));
  if (targets.length < 2) return { ok: false, constraint: "並べるには2件以上選んでください" };
  const homes = new Set(targets.map((item) => item.section));
  if (homes.size > 1) return { ok: false, constraint: "同じグループの中か、グループの外の項目だけを選んでください" };
  const section = targets[0]!.section;
  const box = boundsOf(targets);
  const rects = lay(targets, edit.how);
  const size = boundsOf(rects);
  const free = slide({ x: box.x, y: box.y, w: size.w, h: size.h }, blockersIn(items, section, new Set(targets.map((item) => item.id))), "below");
  return { ok: true, ops: movesOf(items, targets, at(rects, free.x, free.y), section), ids: targets.map((item) => item.id) };
}

/** 項目を動かす。グループを動かすときは中身も一緒に動かし、入ったグループは広げる。 */
function movesOf(items: readonly CanvasItem[], moving: readonly CanvasItem[], rects: readonly CanvasRect[], section: string | null): CanvasOp[] {
  const moved = new Map<string, CanvasRect & { section: string | null }>();
  const ops: CanvasOp[] = [];
  for (const [index, item] of moving.entries()) {
    const to = round({ ...rects[index]!, w: item.w, h: item.h });
    moved.set(item.id, { ...to, section: isContainer(item) ? null : section });
    ops.push(isContainer(item) ? { op: "move", id: item.id, x: to.x, y: to.y } : { op: "move", id: item.id, x: to.x, y: to.y, section });
    if (isContainer(item)) for (const child of items.filter((other) => other.section === item.id)) ops.push({ op: "move", id: child.id, x: child.x + to.x - item.x, y: child.y + to.y - item.y });
  }
  return [...ops, ...(section ? growSection(items, section, moved) : [])];
}

function round(rect: CanvasRect): CanvasRect {
  return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) };
}

/** 相手も場所も決まっていないとき。今あるものの下に置く。 */
function defaultSpot(items: readonly CanvasItem[]): { x: number; y: number } {
  if (items.length === 0) return { x: 0, y: 0 };
  const box = boundsOf(items);
  return { x: box.x + box.w / 2, y: box.y + box.h + 200 };
}

/** 大きさと場所の決まった項目を置く。グループの中なら、グループを広げる。グループがもう無ければ、外に置く。 */
export function putOps(items: readonly CanvasItem[], item: CanvasItem): CanvasOp[] {
  const section = items.some((other) => other.id === item.section) ? item.section : null;
  return [{ op: "put", item: { ...item, section } }, ...(section ? growSection(items, section, new Map(), [item]) : [])];
}

/** 手で動かして離した所が、どのグループの中か。真ん中で決める。 */
export function sectionAt(items: readonly CanvasItem[], rect: CanvasRect): string | null {
  const x = rect.x + rect.w / 2;
  const y = rect.y + rect.h / 2;
  return items.find((item) => isContainer(item) && x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h)?.id ?? null;
}

/** 手で動かして離したあとの変更。グループを動かしたら中身も一緒に動かし、項目は離した所のグループに入れる。 */
export function dropOps(items: readonly CanvasItem[], moved: ReadonlyMap<string, { x: number; y: number }>): CanvasOp[] {
  const to = new Map([...moved].map(([id, at]) => [id, { x: Math.round(at.x), y: Math.round(at.y) }]));
  for (const section of items.filter((item) => isContainer(item) && to.has(item.id))) {
    const at = to.get(section.id)!;
    for (const child of items) if (child.section === section.id && !moved.has(child.id)) to.set(child.id, { x: child.x + at.x - section.x, y: child.y + at.y - section.y });
  }
  const after = items.map((item) => ({ ...item, ...to.get(item.id) }));
  return after.flatMap((item, index): CanvasOp[] => {
    const before = items[index]!;
    const place = { id: item.id, x: item.x, y: item.y };
    // グループと一緒に動いた項目は、入っているグループを変えない。
    if (isContainer(item) || !moved.has(item.id)) return item.x === before.x && item.y === before.y ? [] : [{ op: "move", ...place }];
    const section = sectionAt(after, item);
    return item.x === before.x && item.y === before.y && section === before.section ? [] : [{ op: "move", ...place, section }];
  });
}

/** 付箋の文か、グループの名前を書き直す。tall は、書いた文が全部見える高さ。足りなければ付箋を下へ伸ばし、入っているグループも広げる。 */
export function writeOps(items: readonly CanvasItem[], id: string, text: string, was: string, tall = 0): CanvasOp[] {
  const write: CanvasOp = { op: "write", id, text, was };
  const item = items.find((row) => row.id === id);
  const h = Math.min(Math.ceil(tall), NOTE_TALL);
  if (item?.kind !== "text" || h <= item.h) return [write];
  const { x, y, w, section } = item;
  return [write, { op: "move", id, h }, ...(section ? growSection(items, section, new Map([[id, { x, y, w, h, section }]])) : [])];
}

/** 付箋。 */
export function textItem(text: string): CanvasNewItem {
  return { kind: "text", ref: "", title: "", text: [...text.trim()].slice(0, CANVAS_TEXT_MAX).join("") };
}

export function assetItem(kind: AssetKind, ref: string, title: string, text = ""): CanvasNewItem {
  return { kind, ref, title, text };
}

/** グループごとに、読む順に並べる。チャットへ、区切りごとの数を伝えるときに使う。グループの外の項目は最後。 */
export function outlineOf<T extends CanvasItem>(items: readonly T[]): { section: T | null; items: T[] }[] {
  const sections = readingOrder(items.filter(isContainer));
  const loose = readingOrder(items.filter((item) => !isContainer(item) && item.section === null));
  return [
    ...sections.map((section) => ({ section, items: readingOrder(items.filter((item) => item.section === section.id)) })),
    ...(loose.length > 0 ? [{ section: null, items: loose }] : [])
  ];
}
