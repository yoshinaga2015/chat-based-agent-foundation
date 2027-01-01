/** Canvas の保存。SessionDO の SQLite に、項目ごとに1行で置く。会話の JSON には入れない。 */
import {
  CANVAS_BATCHES_KEEP,
  CANVAS_ITEMS_MAX,
  CANVAS_MAX,
  CANVAS_TITLE_MAX,
  CANVAS_UNTITLED,
  adaptCanvasEdit,
  applyCanvasOps,
  freshName,
  joinChange,
  newCanvasId,
  planCanvasEdit,
  revertChanges,
  slimChange,
  type CanvasBrief,
  type CanvasChange,
  type CanvasEdit,
  type CanvasItem,
  type CanvasOp,
  type CanvasRefusal
} from "agent";

/**
 * canvas_step は変更の1つずつで、中身は canvas_change に項目ごとに1行で持つ。1行に全部を入れると、多く動かしたときに行の上限（2MB）を超える。
 * canvas_snapshot は、写した表やグラフの中身。項目と変更には入れず、置いてから変えない。
 */
export const CANVAS_TABLES = `
  CREATE TABLE IF NOT EXISTS canvas (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS canvas_item (
    id TEXT NOT NULL,
    canvas_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (canvas_id, id)
  );
  CREATE TABLE IF NOT EXISTS canvas_snapshot (
    item_id TEXT NOT NULL,
    canvas_id TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (canvas_id, item_id)
  );
  CREATE TABLE IF NOT EXISTS canvas_step (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    canvas_id TEXT NOT NULL,
    by_agent INTEGER NOT NULL,
    undone_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS canvas_change (
    step TEXT NOT NULL,
    item_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (step, item_id)
  );
`;

export interface CanvasStep {
  id: string;
  by: "owner" | "agent";
}

export interface CanvasState {
  id: string;
  title: string;
  updatedAt: number;
  items: CanvasItem[];
  /** 次に戻す変更と、やり直す変更。無ければ null。 */
  undo: CanvasStep | null;
  redo: CanvasStep | null;
  /** チャットが行った中で、いちばん新しい、まだ戻していない変更。 */
  undoChat: string | null;
}

/** 頼みごと。どれも SessionDO の1回の呼び出しで終わる。 */
export type CanvasRequest =
  | { do: "list" }
  /** full なら、写した表やグラフの中身も付ける。 */
  | { do: "read"; id: string; full?: boolean }
  | { do: "create"; id?: string; title: string }
  | { do: "rename"; id: string; title: string }
  | { do: "remove"; id: string }
  | { do: "apply"; id: string; ops: CanvasOp[]; by: "owner" | "agent"; batch?: string }
  /** 位置を決めていない頼みごと（チャットからの配置や、返答の表を置くとき）。今の配置から、ここで空いた所を選ぶ。ids は新しくできる項目の id。 */
  | { do: "edit"; id: string; edit: CanvasEdit; by: "owner" | "agent"; batch?: string; ids?: string[] }
  /** batch を書けば、その変更だけを戻す（チャットのカードから）。 */
  | { do: "undo"; id: string; batch?: string }
  | { do: "redo"; id: string };

export type CanvasReply =
  /** ids は、頼みで実際に変わった項目。done と kept は、戻した項目と、あとから変わっていたので残した項目の数。 */
  | { ok: true; list?: CanvasBrief[]; canvas?: CanvasState; done?: number; kept?: number; ids?: string[] }
  | { ok: false; reason: "record_not_found" | CanvasRefusal; constraint: string };

const missing: CanvasReply = { ok: false, reason: "record_not_found", constraint: "この Canvas はもうありません" };

const titleOf = (raw: string): string => [...raw.trim()].slice(0, CANVAS_TITLE_MAX).join("");

export function handleCanvas(sql: SqlStorage, request: CanvasRequest, now: number): CanvasReply {
  if (request.do === "list") return { ok: true, list: listCanvases(sql) };
  if (request.do === "create") {
    if (sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM canvas").one().n >= CANVAS_MAX) return { ok: false, reason: "too_many", constraint: `Canvas は${CANVAS_MAX}枚までです。使わないものを消してください` };
    const id = request.id && /^cv-[0-9a-z]{4,16}$/.test(request.id) ? request.id : newCanvasId("cv");
    // チャットの返答から作るときは id を先に決める。二度届いても、二枚作らない。
    sql.exec("INSERT OR IGNORE INTO canvas (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)", id, titleOf(request.title) || freshName(CANVAS_UNTITLED, listCanvases(sql).map((row) => row.title)), now, now);
    return { ok: true, canvas: readCanvas(sql, id)! };
  }
  if (!sql.exec("SELECT id FROM canvas WHERE id = ?", request.id).toArray()[0]) return missing;
  const { id } = request;
  switch (request.do) {
    case "read": return { ok: true, canvas: readCanvas(sql, id, request.full === true)! };
    case "rename":
      if (!titleOf(request.title)) return { ok: false, reason: "invalid_value", constraint: "名前を書いてください" };
      sql.exec("UPDATE canvas SET title = ? WHERE id = ?", titleOf(request.title), id);
      return { ok: true, canvas: readCanvas(sql, id)! };
    case "remove":
      sql.exec("DELETE FROM canvas_change WHERE step IN (SELECT id FROM canvas_step WHERE canvas_id = ?)", id);
      for (const table of ["canvas_item", "canvas_snapshot", "canvas_step"]) sql.exec(`DELETE FROM ${table} WHERE canvas_id = ?`, id);
      sql.exec("DELETE FROM canvas WHERE id = ?", id);
      return { ok: true, list: listCanvases(sql) };
    case "apply": return apply(sql, id, itemsOf(sql, id), request.ops, request.by, request.batch, now);
    case "edit": {
      const items = itemsOf(sql, id);
      const edit = adaptCanvasEdit(items, request.edit);
      if (!edit) return { ok: false, reason: "invalid_value", constraint: "対象の項目が、もうこの Canvas にありません" };
      const ids = [...(request.ids ?? [])];
      const plan = planCanvasEdit(items, edit, request.by, () => ids.shift() ?? newCanvasId("it"));
      if (!plan.ok) return { ok: false, reason: "invalid_value", constraint: plan.constraint };
      const done = apply(sql, id, items, plan.ops, request.by, request.batch, now);
      return done.ok ? { ...done, ids: plan.ids.filter((item) => done.ids?.includes(item)) } : done;
    }
    default: return revert(sql, id, request.do === "redo", request.do === "undo" ? request.batch : undefined, now);
  }
}

function apply(sql: SqlStorage, id: string, before: CanvasItem[], ops: readonly CanvasOp[], by: "owner" | "agent", batch: string | undefined, now: number): CanvasReply {
  const out = applyCanvasOps(before, ops);
  if (!out.ok) return { ok: false, reason: out.reason, constraint: out.constraint };
  if (out.changes.length > 0) {
    // 写しの中身は別の表へ移し、項目と変更には残さない。
    for (const item of out.items) if (item.kind === "snapshot" && item.text) sql.exec("INSERT INTO canvas_snapshot (item_id, canvas_id, text) VALUES (?, ?, ?) ON CONFLICT(canvas_id, item_id) DO UPDATE SET text = excluded.text", item.id, id, item.text);
    save(sql, id, before, out.items.map(light));
    // 新しく変えたら、戻していた変更はやり直せない。
    dropSteps(sql, sql.exec<{ id: string }>("SELECT id FROM canvas_step WHERE canvas_id = ? AND undone_at IS NOT NULL", id).toArray().map((row) => row.id));
    const step = batch && /^cb-[0-9a-z]{4,16}$/.test(batch) ? batch : newCanvasId("cb");
    sql.exec("INSERT OR IGNORE INTO canvas_step (id, canvas_id, by_agent) VALUES (?, ?, ?)", step, id, by === "agent" ? 1 : 0);
    for (const raw of out.changes) {
      const change: CanvasChange = { ...raw, before: raw.before && light(raw.before), after: raw.after && light(raw.after) };
      // 続きとまとめることがあるのは、チャットの1回の返答だけ。
      const had = by === "agent" ? sql.exec<{ payload: string }>("SELECT payload FROM canvas_change WHERE step = ? AND item_id = ?", step, change.id).toArray()[0] : undefined;
      const next = had ? joinChange(JSON.parse(had.payload) as CanvasChange, change) : by === "agent" ? change : slimChange(change);
      if (next) sql.exec("INSERT INTO canvas_change (step, item_id, payload) VALUES (?, ?, ?) ON CONFLICT(step, item_id) DO UPDATE SET payload = excluded.payload", step, change.id, JSON.stringify(next));
      else sql.exec("DELETE FROM canvas_change WHERE step = ? AND item_id = ?", step, change.id);
    }
    // 続けての変更が打ち消し合い、何も残らなければ、戻すものはない。
    if (!sql.exec("SELECT item_id FROM canvas_change WHERE step = ? LIMIT 1", step).toArray()[0]) dropSteps(sql, [step]);
    trim(sql, id);
    sql.exec("UPDATE canvas SET updated_at = ? WHERE id = ?", now, id);
  }
  return { ok: true, canvas: readCanvas(sql, id)!, ids: out.changes.map((change) => change.id) };
}

function revert(sql: SqlStorage, id: string, forward: boolean, batch: string | undefined, now: number): CanvasReply {
  const row = forward
    ? sql.exec<{ id: string }>("SELECT id FROM canvas_step WHERE canvas_id = ? AND undone_at IS NOT NULL ORDER BY undone_at DESC, seq LIMIT 1", id).toArray()[0]
    : sql.exec<{ id: string }>(`SELECT id FROM canvas_step WHERE canvas_id = ? AND undone_at IS NULL ${batch ? "AND id = ?" : ""} ORDER BY seq DESC LIMIT 1`, ...(batch ? [id, batch] : [id])).toArray()[0];
  if (!row) return { ok: false, reason: "record_not_found", constraint: forward ? "やり直すものがありません" : "戻せる変更がありません" };
  const before = itemsOf(sql, id);
  const changes = sql.exec<{ payload: string }>("SELECT payload FROM canvas_change WHERE step = ? ORDER BY rowid", row.id).toArray().map((item) => JSON.parse(item.payload) as CanvasChange);
  const out = revertChanges(before, changes, forward);
  if (out.items.length > CANVAS_ITEMS_MAX && out.items.length > before.length) return { ok: false, reason: "too_many", constraint: `戻すと${CANVAS_ITEMS_MAX}件を超えます。先にいくつか外してください` };
  save(sql, id, before, out.items);
  sql.exec("UPDATE canvas_step SET undone_at = ? WHERE id = ?", forward ? null : now, row.id);
  sql.exec("UPDATE canvas SET updated_at = ? WHERE id = ?", now, id);
  return { ok: true, canvas: readCanvas(sql, id)!, done: out.done, kept: out.kept };
}

const light = (item: CanvasItem): CanvasItem => (item.kind === "snapshot" && item.text ? { ...item, text: "" } : item);

function dropSteps(sql: SqlStorage, steps: readonly string[]): void {
  for (const step of steps) {
    sql.exec("DELETE FROM canvas_change WHERE step = ?", step);
    sql.exec("DELETE FROM canvas_step WHERE id = ?", step);
  }
}

/** 古い変更を消し、もうどこからも戻せない写しの中身も消す。 */
function trim(sql: SqlStorage, id: string): void {
  const old = sql.exec<{ id: string }>("SELECT id FROM canvas_step WHERE canvas_id = ? ORDER BY seq DESC LIMIT -1 OFFSET ?", id, CANVAS_BATCHES_KEEP).toArray().map((row) => row.id);
  if (old.length === 0) return;
  dropSteps(sql, old);
  sql.exec(
    `DELETE FROM canvas_snapshot WHERE canvas_id = ?
       AND item_id NOT IN (SELECT id FROM canvas_item WHERE canvas_id = ?)
       AND item_id NOT IN (SELECT c.item_id FROM canvas_change c JOIN canvas_step s ON s.id = c.step WHERE s.canvas_id = ?)`,
    id, id, id
  );
}

function itemsOf(sql: SqlStorage, id: string): CanvasItem[] {
  return sql.exec<{ payload: string }>("SELECT payload FROM canvas_item WHERE canvas_id = ? ORDER BY rowid", id).toArray().map((row) => JSON.parse(row.payload) as CanvasItem);
}

/** 変わった行だけを書く。 */
function save(sql: SqlStorage, id: string, before: readonly CanvasItem[], after: readonly CanvasItem[]): void {
  const old = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  for (const item of after) {
    const payload = JSON.stringify(item);
    if (old.get(item.id) !== payload) sql.exec("INSERT INTO canvas_item (id, canvas_id, payload) VALUES (?, ?, ?) ON CONFLICT(canvas_id, id) DO UPDATE SET payload = excluded.payload", item.id, id, payload);
    old.delete(item.id);
  }
  for (const gone of old.keys()) sql.exec("DELETE FROM canvas_item WHERE canvas_id = ? AND id = ?", id, gone);
}

export function listCanvases(sql: SqlStorage): CanvasBrief[] {
  return sql
    .exec<{ id: string; title: string; updated_at: number; n: number }>("SELECT c.id AS id, c.title AS title, c.updated_at AS updated_at, (SELECT COUNT(*) FROM canvas_item i WHERE i.canvas_id = c.id) AS n FROM canvas c ORDER BY c.updated_at DESC, c.rowid DESC")
    .toArray()
    .map((row) => ({ id: row.id, title: row.title, updatedAt: row.updated_at, count: row.n }));
}

export function readCanvas(sql: SqlStorage, id: string, full = false): CanvasState | null {
  const row = sql.exec<{ id: string; title: string; updated_at: number }>("SELECT id, title, updated_at FROM canvas WHERE id = ?", id).toArray()[0];
  if (!row) return null;
  const step = (where: string): CanvasStep | null => {
    const found = sql.exec<{ id: string; by_agent: number }>(`SELECT id, by_agent FROM canvas_step WHERE canvas_id = ? AND ${where} LIMIT 1`, id).toArray()[0];
    return found ? { id: found.id, by: found.by_agent === 1 ? "agent" : "owner" } : null;
  };
  const texts = full ? new Map(sql.exec<{ item_id: string; text: string }>("SELECT item_id, text FROM canvas_snapshot WHERE canvas_id = ?", id).toArray().map((item) => [item.item_id, item.text])) : null;
  return {
    id: row.id,
    title: row.title,
    updatedAt: row.updated_at,
    items: itemsOf(sql, id).map((item) => (texts && item.kind === "snapshot" ? { ...item, text: texts.get(item.id) ?? "" } : item)),
    undo: step("undone_at IS NULL ORDER BY seq DESC"),
    redo: step("undone_at IS NOT NULL ORDER BY undone_at DESC, seq"),
    undoChat: step("undone_at IS NULL AND by_agent = 1 ORDER BY seq DESC")?.id ?? null
  };
}
