import { newCanvasId, type AssetKind, type CanvasItem, type ChatComplete, type CanvasOp } from "agent";
import { addCard, applySessionOps, draftSpeak, saveArtifact, type Session } from "session";
import { beforeEach, describe, expect, it } from "vitest";
import { aboutItems, applyCanvasOpsOf, canvasForTurn, canvasRoute, withCanvasOutcome, type CanvasAnswer } from "./canvas-route";
import { fakeD1, fakeNamespace } from "./platform-fake";
import { SessionDO } from "./session-do";
import { commitSession, loadFullSession } from "./store";

const db = fakeD1();
const NOW = Date.parse("2027-01-01T03:00:00Z");
let env: Env;

beforeEach(() => {
  db.clear();
  const base = { DB: db } as unknown as Env;
  env = Object.assign(base, { SESSION: fakeNamespace((state) => new SessionDO(state, base)) });
});

type Body = CanvasAnswer & { constraint?: string; assets?: { kind: AssetKind; ref: string; title: string }[] };

async function post(body: Record<string, unknown>): Promise<{ status: number } & Body> {
  const url = new URL("https://app/api/canvas");
  const response = await canvasRoute(new Request(url, { method: "POST", body: JSON.stringify(body) }), url, env);
  return { status: response.status, ...((await response.json()) as Body) };
}

async function get(path: string): Promise<{ status: number } & Body> {
  const url = new URL(`https://app/api/canvas${path}`);
  const response = await canvasRoute(new Request(url), url, env);
  return { status: response.status, ...((await response.json()) as Body) };
}

const put = (kind: CanvasItem["kind"], ref: string, title: string, x = 0, text = ""): CanvasOp & { op: "put" } => ({ op: "put", item: { id: newCanvasId("it"), kind, ref, title, text, x, y: 0, w: 200, h: 100, section: null, by: "owner" } });

async function save(change: (session: Session) => Session): Promise<Session> {
  const before = await loadFullSession(env);
  return commitSession(env, change(before), before);
}

const canvas = async (title = "比べる") => (await post({ do: "create", title })).canvas!.id;

describe("置く、動かす、戻す", () => {
  it("動かした項目だけを保存し、続けて戻せて、やり直せる", async () => {
    const id = await canvas();
    const note = put("text", "", "", 0, "南向きを優先");
    await post({ do: "apply", id, ops: [note] });
    const moved = await post({ do: "apply", id, ops: [{ op: "move", id: note.item.id, x: 300 }] });
    // 動かしただけなら、題や抜粋は引き直さない。
    expect(moved.views).toBeUndefined();
    expect(moved.canvas!.items[0]!.x).toBe(300);
    expect((await post({ do: "undo", id })).canvas!.items[0]!.x).toBe(0);
    expect((await post({ do: "undo", id })).canvas).toMatchObject({ items: [], undo: null });
    const back = await post({ do: "redo", id });
    expect(back.canvas!.items).toHaveLength(1);
    expect((await post({ do: "redo", id })).canvas).toMatchObject({ items: [{ x: 300 }], redo: null });
    expect((await post({ do: "redo", id })).status).toBe(404);
    expect((await get("")).list).toMatchObject([{ id, title: "比べる", count: 1 }]);
  });

  it("名前を決めずに作れて、番号で見分けられる。あとから名前を付けられ、空の名前にはできない", async () => {
    const first = (await post({ do: "create", title: "" })).canvas!;
    const second = (await post({ do: "create", title: " " })).canvas!;
    expect([first.title, second.title]).toEqual(["無題の Canvas", "無題の Canvas 2"]);
    expect((await post({ do: "rename", id: second.id, title: "内見の候補" })).canvas!.title).toBe("内見の候補");
    expect((await post({ do: "rename", id: second.id, title: "  " })).status).toBe(400);
    expect((await get("")).list!.map((row) => row.title)).toEqual(["内見の候補", "無題の Canvas"]);
  });

  it("見ていた文と今の文が違えば、書き直しを断る", async () => {
    const id = await canvas();
    const note = put("text", "", "", 0, "初め");
    await post({ do: "apply", id, ops: [note] });
    await post({ do: "apply", id, ops: [{ op: "write", id: note.item.id, text: "先の人", was: "初め" }] });
    const late = await post({ do: "apply", id, ops: [{ op: "write", id: note.item.id, text: "後の人", was: "初め" }] });
    expect(late.status).toBe(409);
    expect((await get(`?id=${id}`)).canvas!.items[0]!.text).toBe("先の人");
  });

  it("元が消えたアセットは、置いたときの題で残す。Canvas を消しても、アセットは残る", async () => {
    const made = await save((session) => addCard(session, "内見の予約", NOW));
    const card = [...made.desk.board.cards.keys()][0]!;
    const id = await canvas();
    const item = put("card", card, "内見の予約");
    expect((await post({ do: "apply", id, ops: [item, put("card", "K-999", "前のカード")] })).views![item.item.id]).toMatchObject({ title: "内見の予約", missing: false });
    const read = await get(`?id=${id}`);
    expect(Object.values(read.views!).filter((view) => view.missing)).toMatchObject([{ title: "前のカード" }]);
    expect((await post({ do: "remove", id })).list).toEqual([]);
    expect((await get(`?id=${id}`)).status).toBe(404);
    expect((await loadFullSession(env)).desk.board.cards.get(card)!.deletedAt).toBeNull();
    expect((await get("/assets")).assets).toMatchObject([{ kind: "card", ref: card }]);
  });

  it("大きな写しを何枚も動かしても保存でき、外したあとで戻しても中身が残る", async () => {
    const id = await canvas();
    const part = JSON.stringify({ kind: "table", rows: ["あ".repeat(50_000)] });
    for (let index = 0; index < 3; index += 1) await post({ do: "place", id, thread: "T-1", title: `表${index}`, part });
    const ids = (await get(`?id=${id}`)).canvas!.items.map((item) => item.id);
    await post({ do: "apply", id, ops: ids.map((item) => ({ op: "move", id: item, x: 900 })) });
    await post({ do: "apply", id, ops: [{ op: "remove", ids }] });
    expect((await post({ do: "undo", id })).canvas!.items).toHaveLength(3);
    const url = new URL(`https://app/api/canvas/snapshot?id=${id}&item=${ids[0]}`);
    expect(await (await canvasRoute(new Request(url), url, env)).text()).toBe(part);
  });

  it("表の写しは、中身を別に読む", async () => {
    const id = await canvas();
    const part = JSON.stringify({ kind: "table", title: "比較", columns: ["名"], rows: [["甲"]] });
    const placed = await post({ do: "place", id, thread: "T-1", title: "比較", part });
    expect(placed.canvas!.items).toMatchObject([{ kind: "snapshot", ref: "T-1", title: "比較", text: "" }]);
    const url = new URL(`https://app/api/canvas/snapshot?id=${id}&item=${placed.canvas!.items[0]!.id}`);
    expect(await (await canvasRoute(new Request(url), url, env)).text()).toBe(part);
  });

  it("読めない操作や、置けない項目は断る", async () => {
    const id = await canvas();
    expect((await post({ do: "apply", id, ops: [{ op: "drop" }] })).status).toBe(400);
    expect((await post({ do: "apply", id, ops: [{ op: "put", item: { id: "x", kind: "text" } }] })).status).toBe(400);
    expect((await post({ do: "apply", id: "cv-none", ops: [] })).status).toBe(404);
  });
});

describe("チャットから", () => {
  type Call = [string, Record<string, unknown>];
  /** 決めたとおりにツールを呼ぶモデル。 */
  async function chat(text: string, calls: Call[][], selection?: { id: string; selected: string[] }, during?: () => Promise<unknown>) {
    const seen: string[] = [];
    const results: string[] = [];
    const steps = [...calls];
    const before = await loadFullSession(env);
    const context = await canvasForTurn(env, selection ? { ...selection, view: { x: 0, y: 0, w: 1000, h: 800 } } : undefined);
    const model: ChatComplete = async ({ messages }) => {
      const contents = messages.map((message) => (typeof message.content === "string" ? message.content : ""));
      seen.push(contents.join("\n"));
      results.splice(0, results.length, ...contents.filter((_, index) => messages[index]!.role === "tool"));
      const step = steps.shift();
      return { content: step ? null : "しました", toolCalls: (step ?? []).map(([name, args], index) => ({ id: `c${steps.length}-${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } })), tokens: 1 };
    };
    const draft = await draftSpeak(before, text, NOW, model, [], {}, context);
    await during?.();
    const spoken = withCanvasOutcome(draft.next, draft.next.activeThreadId, await applyCanvasOpsOf(env, draft.sessionOps));
    const latest = await loadFullSession(env);
    const next = await commitSession(env, applySessionOps(spoken, draft.sessionOps, NOW), latest);
    return { next, brief: seen[0] ?? "", results, lines: next.threads.find((thread) => thread.id === next.activeThreadId)!.lines };
  }

  it("文書を作って Canvas に置くまでを、1回の返答でできる。変更は1つにまとまり、まとめて戻せる", async () => {
    const id = await canvas();
    const note = put("text", "", "", 0, "南向きを優先");
    await post({ do: "apply", id, ops: [note] });
    let made = "";
    const steps: Call[][] = [[["save_artifact", { title: "比較の表", body: "本文" }]]];
    const first = await chat("比較の表を作って", steps);
    made = first.next.desk.artifacts[0]!.id;
    expect(first.results.join("")).toContain(made);
    const out = await chat("これの右に置いて、グループにまとめて", [
      [["canvas_edit", { op: "add", assets: [{ kind: "artifact", id: made }], near: note.item.id, side: "right" }]],
      [["canvas_edit", { op: "section", title: "決め手", items: [note.item.id] }]]
    ], { id, selected: [note.item.id] });
    expect(out.brief).toContain(note.item.id);
    expect(out.lines.at(-2)).toMatchObject({ role: "user", refs: [{ canvas: id, item: note.item.id, kind: "text", title: "南向きを優先" }] });
    const card = out.lines.at(-1)!.ui!.find((part) => part.kind === "canvas_card");
    const after = await get(`?id=${id}`);
    expect(after.canvas!.items.map((item) => [item.kind, item.by])).toEqual([["text", "owner"], ["artifact", "agent"], ["section", "agent"]]);
    expect(after.canvas!.undo).toMatchObject({ by: "agent" });
    expect(card).toMatchObject({ id, title: "比べる", batch: after.canvas!.undo!.id });
    const undone = await post({ do: "undo", id, batch: after.canvas!.undo!.id });
    expect(undone.canvas!.items).toMatchObject([{ id: note.item.id, section: null }]);
    // アセットそのものは残る。
    expect((await loadFullSession(env)).desk.artifacts).toHaveLength(1);
  });

  it("新しい Canvas を作って置ける。前からある Canvas も id で開ける", async () => {
    const old = await canvas("前の");
    await save((session) => saveArtifact(session, { title: "メモ書き", body: "本文" }, NOW, "art-aaaa1111"));
    const out = await chat("新しい Canvas に置いて。前の Canvas にも付箋を", [
      [["canvas_edit", { op: "create", title: "新しい" }]],
      [["canvas_edit", { op: "add", assets: [{ kind: "artifact", id: "art-aaaa1111" }] }]],
      [["canvas_edit", { op: "text", text: "こちらも", canvas: old }]]
    ]);
    const { list } = await get("");
    expect(list!.map((row) => [row.title, row.count]).sort()).toEqual([["前の", 1], ["新しい", 1]].sort());
    expect(out.lines.at(-1)!.ui!.filter((part) => part.kind === "canvas_card")).toHaveLength(2);
  });

  it("題を変え、付箋を書き直し、直前の変更を戻せる", async () => {
    const id = await canvas();
    const note = put("text", "", "", 0, "初め");
    await post({ do: "apply", id, ops: [note] });
    await chat("書き直して", [[["canvas_edit", { op: "text", items: [note.item.id], text: "後" }], ["canvas_edit", { op: "rename", title: "新しい題" }]]], { id, selected: [note.item.id] });
    expect((await get(`?id=${id}`)).canvas).toMatchObject({ title: "新しい題", items: [{ text: "後" }] });
    const out = await chat("元に戻して", [[["canvas_edit", { op: "undo", whose: "owner" }], ["canvas_edit", { op: "undo" }], ["canvas_edit", { op: "text", text: "別の" }]]], { id, selected: [] });
    // だれの変更を戻すかを確かめ、戻すと決めたあとは、ほかの変更を受け付けない。
    expect(out.results[0]).toContain("whose: chat");
    expect(out.results[2]).toContain("次の返答");
    expect((await get(`?id=${id}`)).canvas).toMatchObject({ title: "新しい題", items: [{ text: "初め" }] });
  });

  it("利用者が置いたものを多く動かすときは、先に確かめる。無いアセットは置けない", async () => {
    const id = await canvas();
    const notes = Array.from({ length: 12 }, (_, index) => put("text", "", "", index * 10, `付箋${index}`));
    await post({ do: "apply", id, ops: notes });
    const items = notes.map((note) => note.item.id);
    const asked = await chat("並べて", [[["canvas_edit", { op: "arrange", items }], ["canvas_edit", { op: "add", assets: [{ kind: "card", id: "K-404" }] }]]], { id, selected: [] });
    expect(asked.results[0]).toContain("confirmed");
    expect(asked.results[1]).toContain("card:K-404");
    expect((await get(`?id=${id}`)).canvas!.undo!.by).toBe("owner");
    await chat("それでよい", [[["canvas_edit", { op: "arrange", items, confirmed: true }]]], { id, selected: [] });
    expect((await get(`?id=${id}`)).canvas!.undo!.by).toBe("agent");
  });

  it("返答を書いている間に利用者がグループを動かしても、付箋は今のグループに入り、グループは元の所へ戻らない", async () => {
    const id = await canvas();
    const note = put("text", "", "", 24, "中");
    const placed = await post({ do: "apply", id, ops: [note, { op: "put", item: { ...note.item, id: "it-sect0001", kind: "section", title: "候補", text: "", x: 0, y: -60, w: 400, h: 300 } }, { op: "move", id: note.item.id, section: "it-sect0001" }] });
    expect(placed.status).toBe(200);
    await chat("グループに付箋を足して", [[["canvas_edit", { op: "text", text: "足した", near: "it-sect0001" }]]], { id, selected: [] }, () => post({ do: "apply", id, ops: [{ op: "move", id: "it-sect0001", x: 3000 }, { op: "move", id: note.item.id, x: 3024 }] }));
    const items = (await get(`?id=${id}`)).canvas!.items;
    expect(items.find((item) => item.kind === "section")!.x).toBe(3000);
    expect(items.find((item) => item.text === "足した")).toMatchObject({ section: "it-sect0001", x: 3024 });
  });

  it("当てられなかった変更は、返答に書く。カードの件数は、当てた分だけにする", async () => {
    const id = await canvas();
    const note = put("text", "", "", 0, "初め");
    await post({ do: "apply", id, ops: [note] });
    const lost = await chat("書き直して", [[["canvas_edit", { op: "text", items: [note.item.id], text: "チャットの文" }], ["canvas_edit", { op: "text", text: "新しい付箋" }]]], { id, selected: [] }, () => post({ do: "apply", id, ops: [{ op: "write", id: note.item.id, text: "利用者の文", was: "初め" }] }));
    expect(lost.lines.at(-1)!.text).toContain("一部を反映できませんでした");
    expect(lost.lines.at(-1)!.ui!.find((part) => part.kind === "canvas_card")).toMatchObject({ changed: 1 });
    expect((await get(`?id=${id}`)).canvas!.items.map((item) => item.text)).toEqual(["利用者の文", "新しい付箋"]);
    const gone = await chat("付箋を足して", [[["canvas_edit", { op: "text", text: "次" }]]], { id, selected: [] }, () => post({ do: "remove", id }));
    expect(gone.lines.at(-1)!.text).toContain("反映できませんでした");
    expect(gone.lines.at(-1)!.ui ?? []).toEqual([]);
  });

  it("書き直す付箋が外されていたり、戻す項目が全部あとから変わっていたりしたら、済んだと言わせない", async () => {
    const id = await canvas();
    const note = put("text", "", "", 0, "初め");
    await post({ do: "apply", id, ops: [note] });
    const gone = await chat("書き直して", [[["canvas_edit", { op: "text", items: [note.item.id], text: "後" }]]], { id, selected: [] }, () => post({ do: "apply", id, ops: [{ op: "remove", ids: [note.item.id] }] }));
    expect(gone.lines.at(-1)!.text).toContain("もう Canvas にありません");
    expect(gone.lines.at(-1)!.ui!.find((part) => part.kind === "canvas_card")).toMatchObject({ changed: 0 });
    expect((await post({ do: "apply", id, ops: [{ op: "write", id: note.item.id, text: "x", was: "初め" }] })).status).toBe(410);

    const [a, b] = [put("text", "", "", 0, "甲"), put("text", "", "", 1000, "乙")];
    await post({ do: "apply", id, ops: [a, b] });
    await chat("動かして", [[["canvas_edit", { op: "place", items: [a.item.id], near: b.item.id }]]], { id, selected: [] });
    const late = await chat("戻して", [[["canvas_edit", { op: "undo" }]]], { id, selected: [] }, () => post({ do: "apply", id, ops: [{ op: "move", id: a.item.id, x: 7 }] }));
    expect(late.lines.at(-1)!.text).toContain("どれもあとから変わっていました");
  });

  it("保存で失敗しても、返答は止まらない", async () => {
    const id = await canvas();
    const session = env.SESSION;
    const out = await chat("付箋を足して", [[["canvas_edit", { op: "text", text: "次" }]]], { id, selected: [] }, async () => {
      Object.assign(env, { SESSION: { idFromName: session.idFromName, get: (at: DurableObjectId) => ({ fetch: async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/canvas")) throw new Error("SQLITE_TOOBIG");
        return session.get(at).fetch(url, init);
      } }) } });
    });
    Object.assign(env, { SESSION: session });
    expect(out.lines.at(-1)!.text).toContain("反映できませんでした");
  });

  it("チャットの変更を戻すとき、そのあとの利用者の変更は戻さない。戻すものが無ければ断る", async () => {
    const id = await canvas();
    const none = await chat("元に戻して", [[["canvas_edit", { op: "undo" }]]], { id, selected: [] });
    expect(none.results[0]).toContain("戻せる変更がない");
    const [a, b] = [put("text", "", "", 0, "甲"), put("text", "", "", 1000, "乙")];
    await post({ do: "apply", id, ops: [a, b] });
    await chat("甲を乙の下へ", [[["canvas_edit", { op: "place", items: [a.item.id], near: b.item.id }]]], { id, selected: [] });
    await chat("さっきの配置を戻して", [[["canvas_edit", { op: "undo" }]]], { id, selected: [] }, () => post({ do: "apply", id, ops: [{ op: "move", id: b.item.id, x: 2000 }] }));
    expect((await get(`?id=${id}`)).canvas!.items.map((item) => item.x)).toEqual([0, 2000]);
  });

  it("途中で止まった返答では、カードを出さず、反映していないと書く", async () => {
    const id = await canvas();
    const out = await chat("たくさん足して", Array.from({ length: 60 }, (_, index) => [["canvas_edit", { op: "text", text: `付箋${index}` }]] as Call[]), { id, selected: [] });
    expect((await get(`?id=${id}`)).canvas!.items).toEqual([]);
    // 何が反映されなかったかだけを言う。同じ返答で済んだ、ほかの保存は否定しない。
    expect(out.lines.at(-1)!.text).toContain("途中で止まったため、Canvas の変更は反映していません");
    expect((out.lines.at(-1)!.ui ?? []).filter((part) => part.kind === "canvas_card")).toEqual([]);
  });

  it("何回かに分けて動かしても、合わせて多ければ確かめる。ほかの Canvas を読んだあとの変更は、開いている Canvas に当たる", async () => {
    const other = await canvas("ほか");
    const id = await canvas();
    const notes = Array.from({ length: 12 }, (_, index) => put("text", "", "", index * 300, `付箋${index}`));
    await post({ do: "apply", id, ops: notes });
    const ids = notes.map((note) => note.item.id);
    const out = await chat("外して", [[["canvas_edit", { op: "remove", items: ids.slice(0, 6) }], ["canvas_edit", { op: "remove", items: ids.slice(6) }]]], { id, selected: [] });
    expect(out.results[1]).toContain("合わせて12件");
    expect((await get(`?id=${id}`)).canvas!.items).toHaveLength(6);
    await chat("足して", [[["canvas_read", { canvas: other }]], [["canvas_edit", { op: "text", text: "こちら" }]]], { id, selected: [] });
    expect((await get(`?id=${id}`)).canvas!.items).toHaveLength(7);
    expect((await get(`?id=${other}`)).canvas!.items).toHaveLength(0);
  });

  it("多く選んでいても、全部の項目を渡す", async () => {
    const id = await canvas();
    const notes = Array.from({ length: 20 }, (_, index) => put("text", "", "", index * 300, `付箋${index}`));
    await post({ do: "apply", id, ops: notes });
    const out = await chat("これは", [[["canvas_read", {}]]], { id, selected: notes.map((note) => note.item.id) });
    expect(out.brief).toContain("選んでいる項目は20件");
    expect(out.brief).toContain("ほか8件");
    expect((JSON.parse(out.results[0]!) as { selected: unknown[] }).selected).toHaveLength(20);
  });

  it("選んだものは詳しく、見えているものは短く、外側は数だけ返す", async () => {
    const id = await canvas();
    const near = put("text", "", "", 0, "あ".repeat(200));
    const far = put("text", "", "", 50_000, "遠く");
    const table = await post({ do: "place", id, thread: "T-1", title: "表", part: JSON.stringify({ kind: "table", rows: [["甲", 1]] }) });
    await post({ do: "apply", id, ops: [near, far, { op: "move", id: table.canvas!.items[0]!.id, x: 100, y: 300 }] });
    const out = await chat("これは何", [[["canvas_read", {}]]], { id, selected: [table.canvas!.items[0]!.id] });
    const read = JSON.parse(out.results[0]!) as { selected: { text: string }[]; visible: { item: string; text: string }[]; elsewhere: { more: number }[] };
    expect(read.selected[0]!.text).toContain("甲");
    expect(read.visible).toMatchObject([{ item: near.item.id }]);
    expect(read.visible[0]!.text.length).toBeLessThan(80);
    expect(read.elsewhere).toMatchObject([{ more: 1 }]);
  });
});

it("Bot に聞くときは、選んだものの題と中身を添える", async () => {
  const id = await canvas();
  const note = put("text", "", "", 0, "駅まで5分以内");
  await save((session) => saveArtifact(session, { title: "候補の一覧", body: "本文" }, NOW, "art-bbbb2222"));
  const doc = put("artifact", "art-bbbb2222", "候補の一覧", 300);
  await post({ do: "apply", id, ops: [note, doc] });
  const about = await aboutItems(env, { canvas: id, items: [note.item.id, doc.item.id] });
  expect(about!.shown).toBe("「駅まで5分以内」「候補の一覧」");
  expect(about!.told).toContain("artifact の art-bbbb2222");
  // 多く選んでも、全部を載せる。画面に残す題は、初めの5つだけ。
  const many = Array.from({ length: 30 }, (_, index) => put("text", "", "", index * 300, `${index}番目 ${"長".repeat(400)}`));
  await post({ do: "apply", id, ops: many });
  const all = await aboutItems(env, { canvas: id, items: many.map((row) => row.item.id) });
  expect(many.every((_, index) => all!.told.includes(`付箋: ${index}番目`))).toBe(true);
  expect([...all!.told].length).toBeLessThanOrEqual(6000);
  expect(all!.shown).toContain("ほか25件");
  // ファイルは、読むためのツールと id を添える。
  const file = put("document", "0f0f0f0f-0000-4000-8000-000000000000", "報告.pdf", 9_000);
  await post({ do: "apply", id, ops: [file] });
  expect((await aboutItems(env, { canvas: id, items: [file.item.id] }))!.told).toContain("「報告.pdf」（read_file の id: 0f0f0f0f-0000-4000-8000-000000000000）");

});
