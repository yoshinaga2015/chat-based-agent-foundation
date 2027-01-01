import { describe, expect, it } from "vitest";
import { claimsMissingSurface, numbersIn, presentRowsTool } from "./presentRows";
import { presentDraftTool } from "./presentSurfaces";
import { shownText } from "./shownText";
import { mapToolToUiParts, mergeUiParts, sanitizeUiParts } from "./uiParts";

const READ = ['{"records":[{"name":"りんご","price":9800000},{"name":"みかん","price":4960000},{"name":"ぶどう","price":21000000,"rate":0.145}]}'];
const ROWS = [{ label: "りんご", values: [9800000] }, { label: "みかん", values: [4960000] }];

describe("表とグラフ", () => {
  it("読んだ値から、表と棒グラフを作る", () => {
    const table = presentRowsTool({ title: "価格", label: "品", columns: [{ label: "価格", unit: "円" }], rows: ROWS }, READ);
    expect(mapToolToUiParts("compare_rows", {}, table)[0]).toMatchObject({
      kind: "compare_table",
      title: "価格",
      columns: [{ label: "品" }, { label: "価格" }],
      rows: [{ cells: { label: "りんご", v0: "9,800,000円" } }, { cells: { label: "みかん", v0: "4,960,000円" } }]
    });
    const bar = presentRowsTool({ view: "bar", columns: [{ label: "価格", unit: "円" }], rows: ROWS }, READ);
    const part = mapToolToUiParts("compare_rows", {}, bar)[0];
    expect(part).toMatchObject({ kind: "chart", chartType: "bar", categories: ["りんご", "みかん"], series: [{ name: "価格（円）", data: [9800000, 4960000] }] });
    expect(sanitizeUiParts([part])).toHaveLength(1);
  });

  it("万円や%に直した数は通し、読んでいない数は断る", () => {
    const ask = (value: number | string) => presentRowsTool({ columns: [{ label: "値" }], rows: [{ label: "りんご", values: [value] }, { label: "みかん", values: [496] }] }, READ);
    expect(ask(980)).toMatchObject({ ok: true });
    expect(ask(14.5)).toMatchObject({ ok: true });
    expect(ask("980万円")).toMatchObject({ ok: true });
    expect(ask(12)).toMatchObject({ ok: true });
    expect(ask(7654)).toMatchObject({ ok: false, reason: "ungrounded" });
    expect(ask("7,654円")).toMatchObject({ ok: false, reason: "ungrounded" });
    expect(ask("1億2,800万円")).toMatchObject({ ok: false });
    expect(presentRowsTool({ columns: [{ label: "値" }], rows: [{ label: "a", values: ["1億2,800万円"] }, { label: "b", values: [1] }] }, [{ price: 128000000 }])).toMatchObject({ ok: true });
    expect(numbersIn("約2,100万円、1億5000万")).toEqual([2100, 21000000, 1, 5000, 150000000]);
    expect(numbersIn("1月は12万円、3月は9万8千円、5千万円")).toEqual(expect.arrayContaining([120000, 98000, 50000000]));
    expect(numbersIn("2026-12-12 の 12.5%")).toEqual(expect.arrayContaining([2026, 12, 12.5]));
  });

  it("断った値を、断りの文を根拠にして通さない", () => {
    const args = { columns: [{ label: "料金" }], rows: [{ label: "A", values: [87654] }, { label: "B", values: [65432] }] };
    const refused = presentRowsTool(args, [{ records: [{ id: "p5" }, { id: "p6" }] }]);
    expect(refused).toMatchObject({ ok: false, reason: "ungrounded" });
    expect(presentRowsTool(args, [refused])).toMatchObject({ ok: false, reason: "ungrounded" });
    // 番号の p5 を、5万の根拠にしない。
    expect(presentRowsTool({ columns: [{ label: "料金" }], rows: [{ label: "A", values: [50000] }, { label: "B", values: [60000] }] }, [{ records: [{ id: "p5" }, { id: "p6" }] }])).toMatchObject({ ok: false });
  });

  it("数の並びの区切りを、桁区切りと読み違えない", () => {
    const yearly = { ok: true, yearly: { noi: [922000, 922000, 995840] } };
    const ask = (source: unknown) => presentRowsTool({ view: "line", columns: [{ label: "額", unit: "円" }], rows: [{ label: "1年目", values: [922000] }, { label: "3年目", values: [995840] }] }, [source]);
    expect(ask(yearly)).toMatchObject({ ok: true });
    expect(ask(JSON.stringify(yearly))).toMatchObject({ ok: true });
  });

  it("頼まれて出したグラフに、ページから拾っただけの値を重ねない", () => {
    const facts = { kind: "fact_rows" as const, rows: [{ id: "f1", label: "値", value: "$1" }, { id: "f2", label: "| 表の残り", value: "$2" }, { id: "f3", label: "月額", value: "$3" }] };
    const chart = mapToolToUiParts("compare_rows", {}, presentRowsTool({ view: "bar", columns: [{ label: "価格" }], rows: ROWS }, READ));
    expect(mergeUiParts([facts, ...chart]).map((part) => part.kind)).toEqual(["chart"]);
    const alone = mergeUiParts([facts])[0];
    expect(alone?.kind === "fact_rows" ? alone.rows.map((row) => row.label) : []).toEqual(["月額"]);
  });

  it("単位の違う列は1つのグラフに混ぜず、数のない行は外して知らせる", () => {
    expect(presentRowsTool({ view: "bar", columns: [{ label: "価格", unit: "円" }, { label: "率", unit: "%" }], rows: [{ label: "りんご", values: [9800000, 14.5] }, { label: "みかん", values: [4960000, 14.5] }] }, READ)).toMatchObject({ ok: false });
    expect(presentRowsTool({ view: "bar", columns: [{ label: "価格" }], rows: [...ROWS, { label: "なし", values: [null] }] }, READ)).toMatchObject({ ok: true, left_out: ["なし"] });
    expect(presentRowsTool({ columns: [{ label: "価格" }], rows: [{ label: "りんご", values: [1, 2] }] }, READ)).toMatchObject({ ok: false });
  });

  it("出していないグラフを出したと書いたかを見分ける", () => {
    expect(claimsMissingSurface("棒グラフにしました。", [])).toBe(true);
    expect(claimsMissingSurface("棒グラフにできる割合を、算出できた分で表示します。", [])).toBe(true);
    expect(claimsMissingSurface("価格の安い順にまとめました。表をご覧ください。", [])).toBe(true);
    expect(claimsMissingSurface("棒グラフにしました。", ["chart"])).toBe(false);
    expect(claimsMissingSurface("データが足りず、棒グラフにできませんでした。", [])).toBe(false);
    expect(claimsMissingSurface("棒グラフにしますか？", [])).toBe(false);
    for (const text of ["代表して確認しました。", "添付のグラフを確認しました。", "料金表を確認しました。", "棒グラフは量の大小を示します。", "一覧表は Excel にまとめました。", "グラフの種類を3つ調べました。"]) {
      expect([text, claimsMissingSurface(text, [])]).toEqual([text, false]);
    }
    for (const text of ["折れ線グラフを作成しました。", "結果をグラフで表示します。", "上の表をご覧ください。", "価格の安い順に表にまとめました。"]) {
      expect([text, claimsMissingSurface(text, [])]).toEqual([text, true]);
    }
  });

  it("文案の面に Markdown の表を入れさせず、記録へのリンクは題だけにする", () => {
    expect(presentDraftTool({ body: "一覧です\n| 順位 | 名前 |\n|---:|---|\n| 1 | りんご |" })).toMatchObject({ ok: false });
    expect(presentDraftTool({ body: "[りんご](record:item/p10)の件です" })).toMatchObject({ ok: true, body: "りんごの件です" });
  });

  it("画面に出した表を、次の発話で読める文にする", () => {
    const text = shownText(mapToolToUiParts("compare_rows", {}, presentRowsTool({ title: "価格", columns: [{ label: "価格", unit: "円" }], rows: ROWS }, READ)));
    expect(text).toContain("表「価格」");
    expect(text).toContain("りんご | 9,800,000円");
  });
});
