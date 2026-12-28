import { describe, expect, it } from "vitest";
import { SEEN_MAX_KEYS, SEEN_MAX_SCOPES, createSeenStore, hashRows, mergeIntoStorage, seenHash, type SeenStorage } from "./seenStore";

function memoryStorage(): SeenStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}
const now = (save: () => void) => save();

describe("前に見た状態の置き場", () => {
  it("再読み込み（置き場の作り直し）のあとも、前に見た状態と比べられる", () => {
    const storage = memoryStorage();
    createSeenStore("k", storage, now).set("artifacts", hashRows({ a: "題A|1" }));
    const reloaded = createSeenStore("k", storage, now);
    expect(reloaded.get("artifacts")).toEqual(hashRows({ a: "題A|1" }));
  });

  it("値そのものは残さず、8文字のハッシュだけを残す", () => {
    const storage = memoryStorage();
    const long = "x".repeat(50_000);
    createSeenStore("k", storage, now).set("s", hashRows({ row: long }));
    expect(storage.data.get("k")!.length).toBeLessThan(80);
    expect(seenHash(long)).toMatch(/^[0-9a-f]{8}$/);
    expect(seenHash("a")).not.toBe(seenHash("b"));
  });

  it("一覧の数は上限まで。古く見たものから捨てる", () => {
    const store = createSeenStore("k", memoryStorage(), now);
    for (let index = 0; index < SEEN_MAX_SCOPES + 30; index += 1) store.set(`scope-${index}`, { r: "00000000" });
    expect(store.size().scopes).toBe(SEEN_MAX_SCOPES);
    expect(store.get("scope-0")).toBeUndefined();
    store.set("scope-40", { r: "11111111" }); // 見直した一覧は新しい側へ
    store.set("extra", { r: "00000000" });
    expect(store.get("scope-40")).toBeDefined();
  });

  it("行が多すぎる一覧は端末に残さない（落とした行が新しく見えて光らないように）", () => {
    const storage = memoryStorage();
    const big = Object.fromEntries(Array.from({ length: SEEN_MAX_KEYS + 1 }, (_, index) => [`row-${index}`, "00000000"]));
    const store = createSeenStore("k", storage, now);
    store.set("big", big);
    store.set("small", { a: "00000000" });
    expect(store.get("big")).toBeDefined(); // ページの中では覚える
    expect(createSeenStore("k", storage, now).get("big")).toBeUndefined();
    expect(createSeenStore("k", storage, now).get("small")).toBeDefined();
  });

  it("上限いっぱいに使っても、端末に残す量は数百KB に収まる", () => {
    const storage = memoryStorage();
    const store = createSeenStore("k", storage, now);
    // 一覧120個 × 行50（記録の一覧や会話の題を想定）
    for (let scope = 0; scope < SEEN_MAX_SCOPES; scope += 1) {
      store.set(`figures:p${scope}`, hashRows(Object.fromEntries(Array.from({ length: 50 }, (_, row) => [`m:見出し${row}`, `値${scope}-${row}`]))));
    }
    const bytes = storage.data.get("k")!.length;
    expect(bytes).toBeLessThan(300_000);
    // 会話1000件の一覧1つ
    const threads = createSeenStore("t", memoryStorage(), now);
    threads.set("threads", hashRows(Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`thread-${index.toString(36).padStart(8, "0")}`, `題${index}`]))));
    expect(threads.size().bytes).toBeLessThan(40_000);
  });

  it("書き込みはまとめる（続けて覚えても1回だけ書く）", () => {
    const storage = memoryStorage();
    let writes = 0;
    const counting: SeenStorage = { getItem: storage.getItem, setItem: (key, value) => { writes += 1; storage.setItem(key, value); } };
    const queued: (() => void)[] = [];
    const store = createSeenStore("k", counting, (save) => queued.push(save));
    for (let index = 0; index < 20; index += 1) store.set(`s${index}`, { a: "00000000" });
    expect(queued).toHaveLength(1);
    queued[0]!();
    expect(writes).toBe(1);
  });

  it("壊れた中身は読み飛ばす", () => {
    const storage = memoryStorage();
    storage.setItem("k", "{not json");
    expect(createSeenStore("k", storage, now).size().scopes).toBe(0);
  });
});

describe("ほかの端末と合わせる（試作）", () => {
  it("覚えたら知らせを出し、届いた分は新しいものだけ採って、送り返さない", () => {
    const emitted: string[] = [];
    let deliver: (detail: { key: string; scopes: Record<string, { at: number; rows: Record<string, string> }> }) => void = () => undefined;
    const events = { emit: (detail: { scope: string }) => void emitted.push(detail.scope), listen: (fn: typeof deliver) => void (deliver = fn) };
    let clock = 100;
    const store = createSeenStore("fudo-ai-seen:shell", memoryStorage(), now, events, () => clock);
    store.set("cards", { a: "11111111" });
    expect(emitted).toEqual(["cards"]);
    deliver({ key: "fudo-ai-seen:shell", scopes: { cards: { at: 50, rows: { a: "22222222" } } } });
    expect(store.get("cards")).toEqual({ a: "11111111" }); // 古いので採らない
    deliver({ key: "fudo-ai-seen:shell", scopes: { cards: { at: 200, rows: { a: "33333333" } }, artifacts: { at: 200, rows: {} } } });
    expect(store.get("cards")).toEqual({ a: "33333333" });
    expect(store.get("artifacts")).toEqual({});
    expect(emitted).toEqual(["cards"]);
    deliver({ key: "fudo-ai-seen:pack", scopes: { list: { at: 999, rows: {} } } });
    expect(store.get("list")).toBeUndefined();
    clock = 300;
  });

  it("前の形（行だけ）で残っていた分も読める", () => {
    const storage = memoryStorage();
    storage.setItem("k", JSON.stringify([["cards", { a: "11111111" }]]));
    expect(createSeenStore("k", storage, now, null).get("cards")).toEqual({ a: "11111111" });
  });

  it("まだ読み込まれていない置き場のために、端末に残した分へ併せる", () => {
    const storage = memoryStorage();
    createSeenStore("k", storage, now, null, () => 10).set("cards", { a: "11111111" });
    mergeIntoStorage(storage, "k", { cards: { at: 5, rows: { a: "22222222" } }, list: { at: 20, rows: { b: "33333333" } } });
    const reloaded = createSeenStore("k", storage, now, null);
    expect(reloaded.get("cards")).toEqual({ a: "11111111" });
    expect(reloaded.get("list")).toEqual({ b: "33333333" });
  });
});
