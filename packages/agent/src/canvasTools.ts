/**
 * チャットから Canvas を読む・直すツール（canvas_read、canvas_edit）。
 * ターンの中では手元の写しに当て、返答のあとで本物に当てる（SessionOp）。1回の返答の変更は1つにまとまり、まとめて戻せる。
 * 座標は渡さず、モデルにも書かせない。位置は canvasLayout.ts が決める。
 */
import { assetOf, assetSize, type AssetView, type AssetWorld } from "./assets";
import { ASSET_KINDS, CANVAS_MAX, CANVAS_UNTITLED, applyCanvasOps, freshName, isContainer, newCanvasId, type AssetKind, type CanvasBrief, type CanvasItem, type CanvasOp, type CanvasRect } from "./canvas";
import { CANVAS_ARRANGES, CANVAS_SIDES, outlineOf, planCanvasEdit, textItem, type CanvasArrange, type CanvasEdit, type CanvasSide } from "./canvasLayout";

/** 開いている Canvas。画面で開いていなければ、最後に使ったもの。 */
export interface CanvasOpen {
  id: string;
  title: string;
  items: readonly CanvasItem[];
  /** 利用者が選んでいる項目。 */
  selected: readonly string[];
  /** 利用者に見えている範囲。画面で開いていなければ無い。 */
  view: CanvasRect | null;
  /** 戻せる変更。last はいちばん新しいもの、chat はチャットが行った中でいちばん新しいもの。 */
  undo: { last: { id: string; by: "owner" | "agent" } | null; chat: string | null };
}

export interface CanvasInput {
  list: readonly CanvasBrief[];
  open: CanvasOpen | null;
  /** 開いていない Canvas を読む。 */
  load?: (id: string) => Promise<CanvasOpen | null>;
}

/** ターンの間の、手元の写し。batch は、この返答の変更の名前（戻すときに使う）で、Canvas ごとに1つ。 */
interface CanvasDraftBoard {
  open: CanvasOpen;
  batch: string;
  /** この返答で置いたり動かしたりした項目。 */
  changed: Set<string>;
  /** 直前の変更を戻すと決めた。戻したあとの配置は、この返答の中では分からない。 */
  undone: boolean;
  /** この返答で動かすか外すことにした、利用者が置いた項目。何回かに分けても、合わせて数える。 */
  theirs: Set<string>;
  confirmed: boolean;
}

export interface CanvasDraft {
  boards: Map<string, CanvasDraftBoard>;
  /** 引数で選ばなければ、これに当てる。開いていた Canvas か、この返答で作ったもの。 */
  home: string | null;
  /** 今の呼び出しが当たる Canvas。 */
  at: string | null;
}

/**
 * 返答のあとで当てる変更。create と rename は題。undo は、戻す変更の名前。
 * edit は頼みごとのまま渡し、当てるときの配置から位置を決め直す（返答を書いている間に、利用者が動かしていることがある）。
 * ids は、その頼みで新しくできる項目の id。
 */
export type CanvasSessionOp = { canvas: string; batch: string; create?: string; rename?: string; undo?: string; edit?: CanvasEdit; ids?: string[]; ops?: CanvasOp[] };

export const CANVAS_READ_TOOL = "canvas_read";
export const CANVAS_EDIT_TOOL = "canvas_edit";

/** 人が置いたものを、これより多く動かすなら、先に確かめる。 */
const CANVAS_MOVE_ASK = 10;
const DETAIL_MAX = 12;
const NEAR_MAX = 40;
const DETAIL_CHARS = 240;
const SNAPSHOT_CHARS = 4000;
/** 種類の呼び名。画面とエージェントが同じ言葉を使う。 */
export const CANVAS_KIND_LABEL: Readonly<Record<CanvasItem["kind"], string>> = {
  artifact: "Artifact", document: "書類", card: "カード", note: "ノート", memo: "メモ", thread: "会話", record: "記録", snapshot: "表・グラフ", text: "付箋", section: "グループ"
};

type Refusal = { ok: false; reason: "invalid_value" | "record_not_found" | "unavailable"; detail: { constraint: string } };
const refuse = (reason: Refusal["reason"], constraint: string): Refusal => ({ ok: false, reason, detail: { constraint } });

export function canvasDraft(input: CanvasInput | undefined): CanvasDraft {
  const draft: CanvasDraft = { boards: new Map(), home: null, at: null };
  if (input?.open) draft.home = openBoard(draft, input.open).open.id;
  return draft;
}

function openBoard(draft: CanvasDraft, open: CanvasOpen): CanvasDraftBoard {
  const board = draft.boards.get(open.id) ?? { open, batch: newCanvasId("cb"), changed: new Set<string>(), undone: false, theirs: new Set<string>(), confirmed: false };
  draft.boards.set(open.id, board);
  draft.at = open.id;
  return board;
}

/** 引数に別の Canvas があれば、読んでから手を付ける。無い Canvas なら断る。 */
export async function openCanvasFor(draft: CanvasDraft, input: CanvasInput | undefined, args: unknown): Promise<Refusal | null> {
  const id = args && typeof args === "object" ? (args as Record<string, unknown>)["canvas"] : undefined;
  if (typeof id !== "string" || !id.trim()) draft.at = draft.home;
  if (!input || typeof id !== "string" || !id.trim() || id === draft.at) return null;
  const known = draft.boards.get(id);
  const open = known?.open ?? (input.list.some((row) => row.id === id) ? await input.load?.(id) : null);
  if (!open) return refuse("record_not_found", "その id の Canvas は無い。canvas_read が返す canvases の id を使う");
  openBoard(draft, open);
  return null;
}

/** 項目の題と中身。元が消えていれば missing。 */
export function canvasItemView(item: CanvasItem, world: AssetWorld): AssetView & { missing: boolean } {
  if (item.kind === "text") return { title: "", detail: "", excerpt: item.text, missing: false };
  if (item.kind === "section") return { title: item.title, detail: "", excerpt: "", missing: false };
  // 写しは中身を Canvas が持つので、元の会話が消えても消えない。
  if (item.kind === "snapshot") return { title: item.title, detail: world.threads.find((thread) => thread.id === item.ref)?.title ?? "", excerpt: "", missing: false };
  const asset = assetOf(world, item.kind, item.ref);
  return asset ? { ...asset, missing: false } : { title: item.title, detail: "", excerpt: "", missing: true };
}

function line(item: CanvasItem, world: AssetWorld, chars: number): Record<string, unknown> {
  const view = canvasItemView(item, world);
  // 表やグラフの写しは、Canvas だけが中身を持つ。詳しく返すときだけ付ける。
  const excerpt = item.kind === "snapshot" ? (chars >= DETAIL_CHARS ? item.text.slice(0, SNAPSHOT_CHARS) : "") : [...view.excerpt].slice(0, chars).join("");
  return {
    item: item.id,
    kind: CANVAS_KIND_LABEL[item.kind],
    ...(item.ref && item.kind !== "snapshot" ? { asset: { kind: item.kind, id: item.ref } } : {}),
    ...(view.title ? { title: view.title } : {}),
    ...(view.detail ? { detail: view.detail } : {}),
    ...(excerpt ? { text: excerpt } : {}),
    ...(view.missing ? { missing: "元のアセットは消えている" } : {})
  };
}

/** 見えている範囲。盤面がまだ出ていないときは、範囲がない。 */
const areaOf = (open: CanvasOpen): CanvasRect | null => (open.view && open.view.w > 0 && open.view.h > 0 ? open.view : null);

const overlap = (item: CanvasRect, view: CanvasRect) => item.x < view.x + view.w && view.x < item.x + item.w && item.y < view.y + view.h && view.y < item.y + item.h;

/** 選んでいるものは詳しく、見えている範囲は短く、外側はグループごとの数だけ返す。 */
export function canvasReadTool(draft: CanvasDraft, input: CanvasInput | undefined, world: AssetWorld, args: unknown): Record<string, unknown> | Refusal {
  if (!input) return refuse("unavailable", "この対話では Canvas を扱えない");
  const list = input.list.map((row) => ({ id: row.id, title: row.title, items: row.count }));
  const open = draft.at === null ? null : draft.boards.get(draft.at)!.open;
  if (!open) return { ok: true, canvases: list, note: "Canvas はまだ無い。canvas_edit の op: create で作れる" };
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const from = typeof record["from"] === "number" && record["from"] > 0 ? Math.floor(record["from"]) : 0;
  const wanted = Array.isArray(record["items"]) ? record["items"].filter((id): id is string => typeof id === "string") : [];
  const section = typeof record["section"] === "string" ? record["section"] : "";
  if (wanted.length > 0 || section) {
    const rows = open.items.filter((item) => (section ? item.section === section : wanted.includes(item.id)));
    if (rows.length === 0) return refuse("record_not_found", "その項目かグループは、この Canvas に無い");
    return { ok: true, canvas: { id: open.id, title: open.title }, items: rows.slice(from, from + NEAR_MAX).map((item) => line(item, world, DETAIL_CHARS)), ...(rows.length > from + NEAR_MAX ? { more: rows.length - from - NEAR_MAX, note: `続きは from: ${from + NEAR_MAX} で読む` } : {}) };
  }
  const selected = open.items.filter((item) => open.selected.includes(item.id));
  const rest = open.items.filter((item) => !open.selected.includes(item.id));
  const area = areaOf(open);
  const near = area ? rest.filter((item) => overlap(item, area)) : rest;
  const shown = new Set([...near.slice(0, NEAR_MAX), ...selected].map((item) => item.id));
  const far = outlineOf(open.items).map((group) => ({ section: group.section?.title ?? "グループの外", ...(group.section ? { item: group.section.id } : {}), more: group.items.filter((item) => !shown.has(item.id)).length })).filter((row) => row.more > 0);
  return {
    ok: true,
    canvas: { id: open.id, title: open.title },
    // 多く選んでいるときも、全部を返す。詳しく返すのは初めのほうだけ。
    selected: selected.map((item, index) => line(item, world, index < DETAIL_MAX ? DETAIL_CHARS : 60)),
    [area ? "visible" : "items"]: near.slice(0, NEAR_MAX).map((item) => ({ ...line(item, world, 60), ...(item.section ? { in: open.items.find((other) => other.id === item.section)?.title } : {}) })),
    ...(far.length > 0 ? { elsewhere: far } : {}),
    canvases: list,
    ...(open.undo.last ? { last_change: open.undo.last.by === "agent" ? "チャット" : "利用者" } : {})
  };
}

export function canvasEditTool(
  draft: CanvasDraft,
  input: CanvasInput | undefined,
  world: AssetWorld,
  push: (op: CanvasSessionOp) => void,
  args: unknown
): Record<string, unknown> | Refusal {
  if (!input) return refuse("unavailable", "この対話では Canvas を扱えない");
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string).trim() : "");
  const op = text("op");
  if (op === "create") {
    if (input.list.length + [...draft.boards.values()].filter((board) => !input.list.some((row) => row.id === board.open.id)).length >= CANVAS_MAX) return refuse("unavailable", `Canvas は${CANVAS_MAX}枚まで。使わないものを画面で消してもらう`);
    const title = text("title") || freshName(CANVAS_UNTITLED, [...input.list.map((row) => row.title), ...[...draft.boards.values()].map((board) => board.open.title)]);
    const made = openBoard(draft, { id: newCanvasId("cv"), title, items: [], selected: [], view: null, undo: { last: null, chat: null } });
    draft.home = made.open.id;
    push({ canvas: made.open.id, batch: made.batch, create: title });
    return done(made, "新しい Canvas を作った。続けて add で置ける", []);
  }
  const board = draft.at === null ? null : draft.boards.get(draft.at)!;
  const open = board?.open;
  if (!board || !open) return refuse("record_not_found", "Canvas がまだ無い。先に op: create で作る");
  if (board.undone) return refuse("unavailable", "この返答では、直前の変更を戻すと決めている。ほかの変更は、次の返答で行う");
  if (op === "undo") {
    if (board.changed.size > 0) return refuse("unavailable", "この返答の変更は、まだ反映していない。戻すのではなく、変更を呼ばずに終える");
    const { last, chat } = open.undo;
    const whose = text("whose");
    if (!last) return refuse("unavailable", "戻せる変更がない");
    if (whose === "chat" && !chat) return refuse("unavailable", "チャットが行った変更で、戻せるものがない");
    if (whose === "owner" && last.by !== "owner") return refuse("unavailable", "最後の変更はチャットが行った。戻すなら whose: chat");
    if (!whose && last.by === "owner") return refuse("invalid_value", `最後の変更は、利用者が画面で行ったもの。それを戻すなら whose: owner${chat ? "、チャットが最後に行った変更を戻すなら whose: chat" : ""}。利用者の言葉から分からなければ聞く`);
    board.undone = true;
    push({ canvas: open.id, batch: board.batch, undo: whose === "chat" ? chat! : last.id });
    return pending(board, `この返答のあとで、${whose === "chat" || last.by === "agent" ? "チャットが最後に行った変更" : "利用者が最後に行った変更"}を戻す。何件戻ったかはまだ分からないので、件数や結果を言い切らず、戻すことだけを伝える`);
  }
  if (op === "rename") {
    const title = text("title");
    if (!title) return refuse("invalid_value", "title に新しい題を書く");
    board.open = { ...open, title };
    push({ canvas: open.id, batch: board.batch, rename: title });
    return pending(board, "この返答のあとで、Canvas の題を変える");
  }
  const ids = Array.isArray(record["items"]) ? record["items"].filter((id): id is string => typeof id === "string") : [];
  const near = text("near");
  const side = text("side") as CanvasSide | "";
  if (side && !CANVAS_SIDES.includes(side)) return refuse("invalid_value", `side は ${CANVAS_SIDES.join(" | ")}`);
  const area = areaOf(open);
  const at = area ? { x: area.x + area.w / 2, y: area.y + area.h / 2 } : undefined;
  const place = { ...(near ? { near } : {}), ...(side ? { side } : {}), ...(at ? { at } : {}) };

  let edit: CanvasEdit;
  if (op === "add") {
    const rows = Array.isArray(record["assets"]) ? record["assets"] : [];
    const assets = rows.map((row: unknown) => {
      const asset = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
      const kind = asset["kind"] as AssetKind;
      const id = typeof asset["id"] === "string" ? asset["id"].trim() : "";
      const view = ASSET_KINDS.includes(kind) && kind !== "snapshot" ? assetOf(world, kind, id) : null;
      return { kind, id, view };
    });
    const unknown = assets.filter((row) => row.view === null).map((row) => `${row.kind}:${row.id}`);
    if (assets.length === 0 || unknown.length > 0) return refuse("record_not_found", assets.length === 0 ? "assets に、置くアセットの kind と id を並べる" : `見つからないアセット: ${unknown.join("、")}。id は画面状態か read_records で確かめる。record の id は「種類/id」`);
    const placed = new Set(open.items.map((item) => `${item.kind}:${item.ref}`));
    const fresh = assets.filter((row) => !placed.has(`${row.kind}:${row.id}`));
    if (fresh.length === 0) return refuse("invalid_value", "どれも、もうこの Canvas に置いてある。動かすなら place");
    edit = { op: "add", items: fresh.map((row) => ({ kind: row.kind, ref: row.id, title: row.view!.title, size: assetSize(row.view!) })), ...place };
  } else if (op === "text") {
    if (!text("text")) return refuse("invalid_value", "text に付箋の文を書く");
    const [target] = ids;
    if (target) {
      // items に付箋かグループがあれば、その文や名前を書き直す。
      const item = open.items.find((row) => row.id === target);
      if (!item || (item.kind !== "text" && !isContainer(item))) return refuse("invalid_value", "書き直せるのは付箋とグループの名前だけ。items に付箋かグループの id を1つ書く");
      const ops: CanvasOp[] = [{ op: "write", id: item.id, text: text("text"), was: isContainer(item) ? item.title : item.text }];
      const out = applyCanvasOps(open.items, ops);
      if (!out.ok) return refuse("invalid_value", out.constraint);
      board.open = { ...open, items: out.items };
      push({ canvas: open.id, batch: board.batch, ops });
      return done(board, "この返答のあとで Canvas に反映する（書き直した）。利用者は1回で元に戻せる", [{ item: item.id, title: text("text").slice(0, 40) }], [item.id]);
    }
    edit = { op: "add", items: [textItem(text("text"))], ...place };
  } else if (op === "place") {
    if (!near) return refuse("invalid_value", "near に、そばに置く相手の項目か、入れるグループを書く。グループの外に置くなら side も書く");
    edit = { op: "place", ids, near, ...(side ? { side } : {}) };
  } else if (op === "arrange") {
    const how = (text("how") || "grid") as CanvasArrange;
    if (!CANVAS_ARRANGES.includes(how)) return refuse("invalid_value", `how は ${CANVAS_ARRANGES.join(" | ")}`);
    edit = { op: "arrange", ids, how };
  } else if (op === "section") edit = { op: "section", title: text("title"), ids, ...(at ? { at } : {}) };
  else if (op === "remove") edit = { op: "remove", ids };
  else return refuse("invalid_value", "op は create | add | text | place | arrange | section | remove | rename | undo");

  const made: string[] = [];
  const plan = planCanvasEdit(open.items, edit, "agent", () => {
    const id = newCanvasId("it");
    made.push(id);
    return id;
  });
  if (!plan.ok) return refuse("invalid_value", `${plan.constraint}${plan.lost ? `（${plan.lost.join("、")}）` : ""}。項目の id は canvas_read で確かめる`);
  const moved = plan.ops.flatMap((row) => (row.op === "move" ? [row.id] : row.op === "remove" ? row.ids : []));
  const theirs = new Set([...board.theirs, ...open.items.filter((item) => item.by === "owner" && moved.includes(item.id) && !isContainer(item)).map((item) => item.id)]);
  if (record["confirmed"] === true) board.confirmed = true;
  if (theirs.size > CANVAS_MOVE_ASK && !board.confirmed) {
    return refuse("invalid_value", `この返答で、利用者が置いた項目を合わせて${theirs.size}件、動かすか外すことになる。先に、何をどう変えるかを伝えて確かめる。了承を得たら confirmed: true で呼ぶ`);
  }
  const out = applyCanvasOps(open.items, plan.ops);
  if (!out.ok) return refuse("invalid_value", out.constraint);
  board.open = { ...open, items: out.items };
  board.theirs = theirs;
  push({ canvas: open.id, batch: board.batch, edit, ids: made });
  const word = op === "remove" ? "配置を外した。元のアセットは残っている" : op === "add" || op === "text" ? "置いた" : "並べた";
  return done(board, `この返答のあとで Canvas に反映する（${word}）。利用者は1回で元に戻せる`, op === "remove" ? [] : out.items.filter((item) => plan.ids.includes(item.id)).map((item) => ({ item: item.id, title: canvasItemView(item, world).title || item.text.slice(0, 40) })), plan.ids);
}

/** 項目を動かさない操作の返事。0件と読まれないよう、件数を付けない。 */
function pending(board: CanvasDraftBoard, note: string): Record<string, unknown> {
  return { ok: true, accepted: true, canvas: { id: board.open.id, title: board.open.title, batch: board.batch }, note };
}

function done(board: CanvasDraftBoard, note: string, items: { item: string; title: string }[], changed: readonly string[] = []): Record<string, unknown> {
  for (const id of changed) board.changed.add(id);
  return { ok: true, accepted: true, canvas: { id: board.open.id, title: board.open.title, batch: board.batch, changed: board.changed.size }, items, note };
}

export function canvasBriefLines(input: CanvasInput | undefined, world: AssetWorld): string[] {
  if (!input) return [];
  const lines = [`Canvas: ${input.list.length > 0 ? input.list.slice(0, 12).map((row) => `${row.id}「${row.title}」（${row.count}件）`).join("、") : "なし"}`];
  const { open } = input;
  if (!open?.view) return lines;
  const selected = open.items.filter((item) => open.selected.includes(item.id));
  lines.push(`利用者は Canvas「${open.title}」を開いている。${selected.length > 0 ? `選んでいる項目は${selected.length}件（「これ」「この2つ」などはこれを指す）: ${selected.slice(0, DETAIL_MAX).map((item) => selectedLine(item, world)).join("、")}${selected.length > DETAIL_MAX ? `、ほか${selected.length - DETAIL_MAX}件（canvas_read で全部読める）` : ""}` : "項目は選んでいない。"}`);
  return lines;
}

/** 選んだ項目を1つ、短く書く。本文は、エージェントがツールで読む。 */
export function selectedLine(item: CanvasItem, world: AssetWorld): string {
  const view = canvasItemView(item, world);
  const name = view.title || view.excerpt.slice(0, 40);
  return `[${item.id}] ${CANVAS_KIND_LABEL[item.kind]}${name ? `「${name}」` : "（空）"}${item.ref && item.kind !== "snapshot" ? `（${item.kind}/${item.ref}）` : ""}`;
}
