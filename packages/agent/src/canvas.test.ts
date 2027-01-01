import { describe, expect, it } from "vitest";
import { applyCanvasOps, freshName, joinChange, revertChanges, slimChange, type CanvasItem, type CanvasOp } from "./canvas";
import { boundsOf, dropOps, outlineOf, planCanvasEdit, readingOrder, sectionAt, writeOps, type CanvasEdit } from "./canvasLayout";
import { groundCanvasLinks } from "./recordLinks";

let seq = 0;
const newId = () => `it-t${String((seq += 1)).padStart(4, "0")}`;
const item = (id: string, x: number, y: number, more: Partial<CanvasItem> = {}): CanvasItem => ({ id: `it-${id}`, kind: "card", ref: id, title: id, text: "", x, y, w: 200, h: 100, section: null, by: "owner", ...more });

function run(items: CanvasItem[], edit: CanvasEdit): CanvasItem[] {
  const plan = planCanvasEdit(items, edit, "agent", newId);
  if (!plan.ok) throw new Error(plan.constraint);
  const out = applyCanvasOps(items, plan.ops);
  if (!out.ok) throw new Error(out.constraint);
  return out.items;
}

/** グループと中身のほかは、どの2つも重なっていない。 */
function apart(items: CanvasItem[]): boolean {
  return items.every((left, at) => items.slice(at + 1).every((right) => {
    if (left.section === right.id || right.section === left.id) return true;
    if (left.section !== right.section) return true;
    return left.x >= right.x + right.w || right.x >= left.x + left.w || left.y >= right.y + right.h || right.y >= left.y + left.h;
  }));
}
const inside = (outer: CanvasItem, inner: CanvasItem) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const byId = (items: CanvasItem[], id: string) => items.find((row) => row.id === `it-${id}`)!;

describe("置いてから書く", () => {
  const apply = (items: CanvasItem[], ops: CanvasOp[]) => {
    const out = applyCanvasOps(items, ops);
    if (!out.ok) throw new Error(out.constraint);
    return out.items;
  };
  const note = (more: Partial<CanvasItem> = {}) => item("note", 0, 0, { kind: "text", ref: "", title: "", text: "", ...more });

  it("付箋は空のまま置けて、あとから書ける。書いた文を全部消しても残る", () => {
    let items = apply([], [{ op: "put", item: note() }]);
    expect(items).toMatchObject([{ text: "" }]);
    items = apply(items, writeOps(items, "it-note", "南向きを優先", ""));
    expect(items).toMatchObject([{ text: "南向きを優先", h: 100 }]);
    expect(apply(items, writeOps(items, "it-note", "", "南向きを優先"))).toMatchObject([{ text: "" }]);
  });

  it("グループの名前は空にできない", () => {
    const items = run([], { op: "section", title: "無題のグループ", ids: [] });
    expect(applyCanvasOps(items, writeOps(items, items[0]!.id, "", "無題のグループ"))).toMatchObject({ ok: false, reason: "invalid_value" });
  });

  it("入りきらない文なら付箋を下へ伸ばし、入っているグループも広げる。短い文では縮めない", () => {
    const home = item("home", 0, 0, { kind: "section", ref: "", title: "候補", w: 300, h: 180 });
    const items = [home, note({ x: 24, y: 52, section: home.id })];
    const grown = apply(items, writeOps(items, "it-note", "長い文", "", 320.4));
    expect(byId(grown, "note").h).toBe(321);
    expect(inside(byId(grown, "home"), byId(grown, "note"))).toBe(true);
    expect(byId(apply(items, writeOps(items, "it-note", "短い", "", 40)), "note").h).toBe(100);
    expect(byId(apply(items, writeOps(items, "it-note", "とても長い", "", 9000)), "note").h).toBe(600);
  });

  it("名前を決めずに作ったものは、番号で見分けられる", () => {
    expect(freshName("無題のグループ", [])).toBe("無題のグループ");
    expect(freshName("無題のグループ", ["無題のグループ", "候補", "無題のグループ 2"])).toBe("無題のグループ 3");
    expect(freshName("無題のグループ", ["無題のグループ 2"])).toBe("無題のグループ");
  });
});

describe("Canvas の並べ方", () => {
  const base = [item("aaaa", 0, 0), item("bbbb", 0, 130), item("cccc", 230, 0)];

  it("相手の下や右に置く。先に何かあれば、重ならない所までずらす", () => {
    const below = run(base, { op: "add", items: [{ kind: "note", ref: "n", title: "n" }], near: "it-aaaa", side: "below" });
    expect(apart(below)).toBe(true);
    expect(below.at(-1)).toMatchObject({ x: 0, by: "agent" });
    expect(below.at(-1)!.y).toBeGreaterThan(230);
    const right = run(base, { op: "add", items: [{ kind: "text", ref: "", title: "", text: "x" }], near: "it-aaaa", side: "right" });
    expect(right.at(-1)!.x).toBeGreaterThan(430);
    expect(apart(right)).toBe(true);
  });

  it("相手がなければ、見ている所の近くの空いた所へ、まとめて置く", () => {
    const many = run(base, { op: "add", items: Array.from({ length: 7 }, (_, index) => ({ kind: "card" as const, ref: `c${index}`, title: "" })), at: { x: 100, y: 60 } });
    expect(many).toHaveLength(10);
    expect(apart(many)).toBe(true);
  });

  it("格子、横、縦に並べる。ほかの項目には重ねない", () => {
    for (const how of ["grid", "row", "column"] as const) {
      const items = [item("aaaa", 0, 0), item("bbbb", 40, 30), item("cccc", 90, 60), item("dddd", 20, 90), item("zzzz", 0, 260)];
      const out = run(items, { op: "arrange", ids: ["it-aaaa", "it-bbbb", "it-cccc", "it-dddd"], how });
      expect(apart(out)).toBe(true);
      expect(byId(out, "zzzz")).toMatchObject({ x: 0, y: 260 });
    }
  });

  it("グループで囲む。囲めるなら動かさず、ほかを巻き込むなら並べ直す", () => {
    const kept = run([item("aaaa", 0, 0), item("bbbb", 230, 0), item("cccc", 0, 900)], { op: "section", title: "候補", ids: ["it-aaaa", "it-bbbb"] });
    const section = kept.find((row) => row.kind === "section")!;
    expect(byId(kept, "aaaa")).toMatchObject({ x: 0, y: 0, section: section.id });
    expect(kept.filter((row) => row.section === section.id).every((row) => inside(section, row))).toBe(true);

    const mixed = run([item("aaaa", 0, 0), item("cccc", 230, 0), item("bbbb", 460, 0)], { op: "section", title: "候補", ids: ["it-aaaa", "it-bbbb"] });
    const box = mixed.find((row) => row.kind === "section")!;
    expect(mixed.filter((row) => row.section === box.id).every((row) => inside(box, row))).toBe(true);
    expect(byId(mixed, "cccc")).toMatchObject({ x: 230, y: 0, section: null });
    expect(apart(mixed)).toBe(true);
  });

  it("グループに足すと、グループが広がる。グループを動かすと、中身も動く", () => {
    let items = run([item("aaaa", 0, 0), item("bbbb", 230, 0), item("ffff", 2000, 0)], { op: "section", title: "候補", ids: ["it-aaaa", "it-bbbb"] });
    const id = items.find((row) => row.kind === "section")!.id;
    items = run(items, { op: "add", items: Array.from({ length: 5 }, (_, index) => ({ kind: "card" as const, ref: `n${index}`, title: "" })), near: id });
    const section = items.find((row) => row.id === id)!;
    expect(items.filter((row) => row.section === id)).toHaveLength(7);
    expect(items.filter((row) => row.section === id).every((row) => inside(section, row))).toBe(true);
    expect(apart(items)).toBe(true);
    const moved = run(items, { op: "place", ids: [id], near: "it-ffff", side: "right" });
    const after = moved.find((row) => row.id === id)!;
    expect(byId(moved, "aaaa").x - byId(items, "aaaa").x).toBe(after.x - section.x);
  });

  it("上から左から読む順に、グループごとに並べる", () => {
    const items = [item("bbbb", 230, 10), item("aaaa", 0, 0), item("cccc", 0, 200)];
    expect(readingOrder(items).map((row) => row.ref)).toEqual(["aaaa", "bbbb", "cccc"]);
    const out = run(items, { op: "section", title: "候補", ids: ["it-cccc"] });
    expect(outlineOf(out).map((group) => [group.section?.title ?? null, group.items.map((row) => row.ref)])).toEqual([["候補", ["cccc"]], [null, ["aaaa", "bbbb"]]]);
  });

  it("離した所の真ん中で、入るグループを決める", () => {
    const section = item("ssss", 0, 0, { kind: "section", w: 400, h: 300 });
    expect(sectionAt([section], { x: 250, y: 100, w: 200, h: 100 })).toBe("it-ssss");
    expect(sectionAt([section], { x: 350, y: 100, w: 200, h: 100 })).toBeNull();
  });

  it("無い項目や、グループの中のグループは断る", () => {
    expect(planCanvasEdit(base, { op: "remove", ids: ["it-none"] }, "agent")).toMatchObject({ ok: false });
    const items = run(base, { op: "section", title: "候補", ids: ["it-aaaa"] });
    const id = items.find((row) => row.kind === "section")!.id;
    expect(planCanvasEdit(items, { op: "section", title: "中", ids: [id] }, "agent")).toMatchObject({ ok: false });
    expect(boundsOf(base)).toEqual({ x: 0, y: 0, w: 430, h: 230 });
  });
});

describe("Canvas の変更と、戻す", () => {
  const start = [item("aaaa", 0, 0), item("bbbb", 300, 0)];
  const apply = (items: CanvasItem[], ops: CanvasOp[]) => {
    const out = applyCanvasOps(items, ops);
    if (!out.ok) throw new Error(out.constraint);
    return out;
  };

  it("変更を戻すと元に戻り、もう一度当てられる", () => {
    const first = apply(start, [{ op: "move", id: "it-aaaa", x: 50 }, { op: "remove", ids: ["it-bbbb"] }, { op: "put", item: item("cccc", 9, 9) }]);
    const back = revertChanges(first.items, first.changes);
    expect(back).toMatchObject({ done: 3, kept: 0 });
    expect(back.items).toEqual(expect.arrayContaining(start));
    expect(revertChanges(back.items, first.changes, true).items).toEqual(expect.arrayContaining(first.items));
  });

  it("あとから人が動かした項目は、戻さない", () => {
    const agent = apply(start, [{ op: "move", id: "it-aaaa", x: 50 }, { op: "move", id: "it-bbbb", x: 350 }]);
    const owner = apply(agent.items, [{ op: "move", id: "it-aaaa", x: 777 }]);
    const back = revertChanges(owner.items, agent.changes);
    expect(back).toMatchObject({ done: 1, kept: 1 });
    expect(byId(back.items, "aaaa").x).toBe(777);
    expect(byId(back.items, "bbbb").x).toBe(300);
  });

  it("1回の返事の中の続けての変更は、1つにまとまる", () => {
    const one = apply(start, [{ op: "put", item: item("cccc", 0, 0) }]);
    const two = apply(one.items, [{ op: "move", id: "it-cccc", x: 90 }, { op: "move", id: "it-aaaa", y: 9 }]);
    const joined = two.changes.map((change) => {
      const first = one.changes.find((row) => row.id === change.id);
      return first ? joinChange(first, change)! : change;
    });
    expect(joined).toHaveLength(2);
    expect(revertChanges(two.items, joined).items).toEqual(start);
  });

  it("場所と文は別々に戻す。あとから書き直した文は残し、場所だけを戻す", () => {
    const note = [item("note", 0, 0, { kind: "text", ref: "", title: "", text: "初め" })];
    const agent = apply(note, [{ op: "move", id: "it-note", x: 400 }]);
    const owner = apply(agent.items, [{ op: "write", id: "it-note", text: "書き直した", was: "初め" }]);
    expect(revertChanges(owner.items, agent.changes.map(slimChange))).toMatchObject({ kept: 0, items: [{ x: 0, text: "書き直した" }] });
  });

  it("あとでグループが動いていたら、戻す項目は、今のグループの中の同じ所へ戻す", () => {
    const items = [item("sect", 0, 0, { kind: "section", title: "グループ", w: 500, h: 400 }), item("in", 24, 52, { section: "it-sect" })];
    const out = apply(items, [{ op: "move", id: "it-in", x: 900, y: 0, section: null }]);
    const moved = apply(out.items, dropOps(out.items, new Map([["it-sect", { x: 5000, y: 10 }]])));
    expect(byId(revertChanges(moved.items, out.changes).items, "in")).toMatchObject({ x: 5024, y: 62, section: "it-sect" });
    // グループごと動かした変更を戻すときは、二重にずらさない。
    const both = apply(items, dropOps(items, new Map([["it-sect", { x: 300, y: 0 }]])));
    expect(revertChanges(both.items, both.changes).items).toEqual(items);
  });

  it("グループを左上へ広げたあとで戻しても、項目はずれない。グループごと動かしたあとでも、並べ直しを戻せる", () => {
    const items = [item("sect", 0, 0, { kind: "section", title: "グループ", w: 500, h: 400 }), item("in", 40, 80, { section: "it-sect" })];
    const chat = apply(items, [{ op: "move", id: "it-in", x: 60, y: 180 }]);
    const wider = apply(chat.items, [{ op: "move", id: "it-sect", x: -200, y: -80, w: 700, h: 480 }]);
    expect(byId(revertChanges(wider.items, chat.changes).items, "in")).toMatchObject({ x: 40, y: 80, section: "it-sect" });
    const dragged = apply(chat.items, dropOps(chat.items, new Map([["it-sect", { x: 300, y: 10 }]])));
    expect(revertChanges(dragged.items, chat.changes)).toMatchObject({ done: 1, kept: 0 });
    expect(byId(revertChanges(dragged.items, chat.changes).items, "in")).toMatchObject({ x: 340, y: 90 });
  });

  it("外された項目への書き直しは、黙って捨てずに断る", () => {
    expect(applyCanvasOps(start, [{ op: "write", id: "it-none", text: "次", was: "前" }])).toMatchObject({ ok: false, reason: "gone" });
  });

  it("上限を超えていても、動かすのと外すのは通す", () => {
    const many = Array.from({ length: 505 }, (_, index) => item(`m${1000 + index}`, index, 0));
    expect(applyCanvasOps(many, [{ op: "move", id: many[0]!.id, x: 9 }]).ok).toBe(true);
    expect(applyCanvasOps(many, [{ op: "remove", ids: [many[0]!.id] }]).ok).toBe(true);
    expect(applyCanvasOps(many, [{ op: "put", item: item("extra", 0, 0) }])).toMatchObject({ ok: false, reason: "too_many" });
  });

  it("グループを外しても中身は残る。文は、見ていた文と違えば断る", () => {
    const items = run(start, { op: "section", title: "候補", ids: ["it-aaaa"] });
    const id = items.find((row) => row.kind === "section")!.id;
    expect(apply(items, [{ op: "remove", ids: [id] }]).items).toMatchObject([{ section: null }, { section: null }]);
    expect(applyCanvasOps(items, [{ op: "write", id, text: "次", was: "違う" }])).toMatchObject({ ok: false, reason: "changed" });
    expect(apply(items, [{ op: "write", id, text: "次", was: "候補" }]).items.find((row) => row.id === id)!.title).toBe("次");
  });
});

describe("手で動かす", () => {
  const items = [item("sect", 0, 0, { kind: "section", title: "グループ", w: 500, h: 400 }), item("in", 40, 80, { section: "it-sect" }), item("out", 900, 0)];

  it("グループを動かすと中身も動き、項目は離した所のグループに入る", () => {
    expect(dropOps(items, new Map([["it-sect", { x: 100, y: 10 }]]))).toEqual([{ op: "move", id: "it-sect", x: 100, y: 10 }, { op: "move", id: "it-in", x: 140, y: 90 }]);
    expect(dropOps(items, new Map([["it-out", { x: 200.4, y: 200 }]]))).toEqual([{ op: "move", id: "it-out", x: 200, y: 200, section: "it-sect" }]);
    expect(dropOps(items, new Map([["it-in", { x: 1000, y: 500 }]]))).toEqual([{ op: "move", id: "it-in", x: 1000, y: 500, section: null }]);
    expect(dropOps(items, new Map([["it-out", { x: 900, y: 0 }]]))).toEqual([]);
  });

  it("返答のリンクは、Canvas にある項目だけを押せるようにする", () => {
    expect(groundCanvasLinks("[甲](canvas:it-aaaa) と [乙](canvas:it-zzzz) と [丙](#canvas=cv-1/it-1)", (id) => (id === "it-aaaa" ? "cv-1111" : null))).toBe("[甲](#canvas=cv-1111/it-aaaa) と 乙 と 丙");
  });
});

it("グループの中に入れるか、グループの外のその側に置くかを、side で分ける", () => {
  const items = [item("sect", 0, 0, { kind: "section", title: "グループ", w: 500, h: 400 }), item("in", 24, 52, { section: "it-sect" }), item("other", 0, 900, { kind: "section", title: "ほか", w: 300, h: 200 })];
  const note = { kind: "text" as const, ref: "", title: "", text: "付箋" };
  expect(run(items, { op: "add", items: [note], near: "it-sect" }).at(-1)).toMatchObject({ section: "it-sect" });
  expect(run(items, { op: "add", items: [note], near: "it-sect", side: "right" }).at(-1)).toMatchObject({ section: null, x: 524, y: 0 });
  expect(byId(run(items, { op: "place", ids: ["it-in"], near: "it-sect", side: "below" }), "in")).toMatchObject({ section: null, x: 0, y: 424 });
  expect(byId(run(items, { op: "place", ids: ["it-other"], near: "it-sect", side: "right" }), "other")).toMatchObject({ x: 524, y: 0 });
});

it("グループからはみ出した項目の上には置かず、グループは中身ごと動かす", () => {
  const items = [item("sect", 0, 0, { kind: "section", title: "グループ", w: 300, h: 300 }), item("edge", 250, 100, { section: "it-sect" }), item("far", 900, 0)];
  expect(apart(run(items, { op: "add", items: [{ kind: "text", ref: "", title: "", text: "付箋" }], at: { x: 420, y: 150 } }).filter((row) => row.kind !== "section"))).toBe(true);
  const moved = run(items, { op: "place", ids: ["it-sect"], near: "it-far", side: "below" });
  const [sect, edge] = [moved.find((row) => row.id === "it-sect")!, moved.find((row) => row.id === "it-edge")!];
  expect([edge.x - sect.x, edge.y - sect.y]).toEqual([250, 100]);
  expect([sect.x, sect.y]).toEqual([900, 124]);
});
