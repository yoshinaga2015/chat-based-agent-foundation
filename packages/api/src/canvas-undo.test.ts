import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { dropOps, type CanvasEdit, type CanvasItem, type CanvasItemKind, type CanvasOp } from "agent";
import { expect, it } from "vitest";
import { CANVAS_TABLES, handleCanvas, type CanvasRequest, type CanvasState } from "./canvas-store";

function memory(): SqlStorage {
  const db = new DatabaseSync(":memory:");
  db.exec(CANVAS_TABLES);
  return {
    exec(sql: string, ...values: SQLInputValue[]) {
      const statement = db.prepare(sql);
      if (!/^\s*SELECT/i.test(sql)) statement.run(...values);
      const rows = /^\s*SELECT/i.test(sql) ? statement.all(...values).map((row) => ({ ...row })) : [];
      return { toArray: () => rows, one: () => rows[0] };
    }
  } as unknown as SqlStorage;
}

const shape = (state: CanvasState) => JSON.stringify([...state.items].sort((left, right) => (left.id < right.id ? -1 : 1)));

/** 利用者とチャットの操作を、決まった乱数で並べる。 */
function script(seed: number) {
  let state = seed * 7919;
  let made = 0;
  const random = (below: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state % below;
  };
  return (now: readonly CanvasItem[]): { ops: CanvasOp[] } | { edit: CanvasEdit } => {
    const pick = () => now[random(now.length)]!;
    const choice = now.length === 0 ? 0 : random(8);
    if (choice <= 1) {
      made += 1;
      const kind: CanvasItemKind = (["section", "snapshot", "text", "text"] as const)[random(4)]!;
      return { ops: [{ op: "put", item: { id: `it-f${String(made).padStart(5, "0")}`, kind, ref: "T", title: "題", text: `文${made}`, x: random(900), y: random(900), w: 200, h: 120, section: null, by: "owner" } }] };
    }
    if (choice === 2) return { ops: dropOps(now, new Map([[pick().id, { x: random(900), y: random(900) }]])) };
    if (choice === 3) {
      const item = pick();
      return { ops: item.kind === "snapshot" ? [] : [{ op: "write", id: item.id, text: `新${random(99)}`, was: item.kind === "section" ? item.title : item.text }] };
    }
    if (choice === 4) return { ops: [{ op: "remove", ids: [pick().id] }] };
    if (choice === 5) return { edit: { op: "place", ids: [pick().id], near: pick().id, side: "right" } };
    if (choice === 6) return { edit: { op: "section", title: "グループ", ids: [pick().id] } };
    return { edit: { op: "arrange", ids: now.filter((item) => item.section === null && item.kind !== "section").map((item) => item.id), how: "grid" } };
  };
}

it("どんな順で変えても、全部戻せば初めに戻り、全部やり直せば同じ形になる", () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const sql = memory();
    const call = (request: CanvasRequest, now = 1) => handleCanvas(sql, request, now);
    const created = call({ do: "create", title: "t" });
    if (!created.ok) throw new Error("create");
    const { id } = created.canvas!;
    const read = (): CanvasState => {
      const reply = call({ do: "read", id, full: true });
      if (!reply.ok) throw new Error("read");
      return reply.canvas!;
    };
    const next = script(seed);
    let steps = 0;
    for (let turn = 0; turn < 14; turn += 1) {
      const before = shape(read());
      // 偶数回はチャットの返答で、3つの変更が1つにまとまる。
      const by = turn % 2 === 0 ? "agent" as const : "owner" as const;
      for (let part = 0; part < (by === "agent" ? 3 : 1); part += 1) {
        const change = next(read().items);
        const batch = by === "agent" ? { batch: `cb-a${String(turn).padStart(5, "0")}` } : {};
        call("ops" in change ? { do: "apply", id, by, ops: change.ops, ...batch } : { do: "edit", id, by, edit: change.edit, ...batch });
      }
      if (shape(read()) !== before) steps += 1;
    }
    const final = shape(read());
    let undone = 0;
    while (read().undo) {
      undone += 1;
      expect(call({ do: "undo", id }, 100 + undone), `seed ${seed}`).toMatchObject({ ok: true, kept: 0 });
    }
    expect([shape(read()), undone], `seed ${seed}`).toEqual(["[]", steps]);
    while (read().redo) expect(call({ do: "redo", id }), `seed ${seed}`).toMatchObject({ ok: true, kept: 0 });
    expect(shape(read()), `seed ${seed}`).toBe(final);
  }
}, 30_000);
