import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PICKS_COLLAPSED, PicksPart, pickActionLabel, pickSelectionText } from "./parts";

const LISTING = {
  id: "https://www.rakumachi.jp/syuuekibukken/kanto/saitama/dim1004/3815250/show.html",
  title: "【楽待】埼玉県秩父市 戸建賃貸",
  url: "https://www.rakumachi.jp/syuuekibukken/kanto/saitama/dim1004/3815250/show.html",
  detail: "150万円・利回り 40.00%",
  action: { label: "検討中に追加", prompt: "「【楽待】埼玉県秩父市 戸建賃貸」を検討中の物件として台帳に追加して。https://www.rakumachi.jp/syuuekibukken/kanto/saitama/dim1004/3815250/show.html" }
};

describe("候補カード", () => {
  it("カード本体はページへのリンクで、操作はラベル付きのボタンに分ける", () => {
    const html = renderToStaticMarkup(<PicksPart part={{ kind: "picks", items: [LISTING] }} onAction={() => undefined} />);
    expect(html).toContain(`href="${LISTING.url}"`);
    expect(html).toMatch(/<button[^>]*>(?:<[^>]+>)*検討中に追加/);
    expect(html).not.toContain("を採用");
  });

  it("製品の操作があればその文を送り、無ければ汎用の文言にする", () => {
    expect(pickSelectionText(LISTING)).toBe(LISTING.action.prompt);
    expect(pickActionLabel(LISTING)).toBe("検討中に追加");
    const plain = { id: "a", title: "例", url: "https://example.com/a" };
    expect(pickActionLabel(plain)).toBe("この候補で進める");
    expect(pickSelectionText(plain)).toBe("「例」を採用します。https://example.com/a");
  });

  it("どのカードにも独立したボタンを置き、汎用の候補も含めて何件でも押せる", () => {
    const html = renderToStaticMarkup(<PicksPart part={{ kind: "picks", items: [LISTING, { id: "b", title: "例", url: "https://example.com/b" }] }} onAction={() => undefined} />);
    expect(html.match(/<button[^>]*>(?:<[^>]+>)*(検討中に追加|この候補で進める)/g)?.length).toBe(2);
    expect(html).not.toContain("opacity-40");
    expect(html).not.toMatch(/<button[^>]*\sdisabled=""/);
  });

  it("応答中はボタンを出したまま押せなくする", () => {
    const html = renderToStaticMarkup(<PicksPart part={{ kind: "picks", items: [LISTING] }} onAction={() => undefined} disabled />);
    expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*>(?:<[^>]+>)*検討中に追加/);
  });

  it("操作を受け取れないときはボタンを出さない", () => {
    const html = renderToStaticMarkup(<PicksPart part={{ kind: "picks", items: [LISTING] }} />);
    expect(html).not.toContain("<button");
  });

  it("スクロール領域にせず、最初の数件だけ並べて残りはボタンで広げる", () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `u${i}`, title: `候補${i}`, url: `https://example.com/${i}` }));
    const html = renderToStaticMarkup(<PicksPart part={{ kind: "picks", items }} />);
    expect(html).not.toContain("overflow-y-auto");
    expect(html.match(/<li[ >]/g)?.length).toBe(PICKS_COLLAPSED);
    expect(html).toContain(`残り${8 - PICKS_COLLAPSED}件を表示`);
  });

  it("台帳にある物件はボタンの代わりに「検討中に追加済み」の印を出す", () => {
    const item = { ...LISTING, action: { ...LISTING.action, doneKey: LISTING.url, doneLabel: "検討中に追加済み" } };
    const html = renderToStaticMarkup(<PicksPart part={{ kind: "picks", items: [item] }} onAction={() => undefined} done={[LISTING.url]} />);
    expect(html).toContain("検討中に追加済み");
    expect(html).not.toMatch(/<button[^>]*>(?:<[^>]+>)*検討中に追加/);
  });
});
