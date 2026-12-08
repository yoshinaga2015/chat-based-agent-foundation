import { describe, expect, it } from "vitest";
import { groundLinks, groundedUrls } from "./linkGrounding";

const SEARCH_RESULT = {
  ok: true,
  results: [
    { title: "【楽待】上尾駅の収益物件", url: "https://www.rakumachi.jp/syuuekibukken/area/prefecture/dimAll/?st%5B%5D=2160390" },
    { title: "【楽待】埼玉県川越市の収益物件", url: "https://www.rakumachi.jp/syuuekibukken/area/prefecture/dimAll/?area=11201&page=11" }
  ]
};

describe("返答のリンク", () => {
  it("ツール結果にない URL（途中で切れたもの）はリンクを外して文字を残す", () => {
    const allowed = groundedUrls([SEARCH_RESULT]);
    const text = [
      "| エリア | リンク |",
      "| --- | --- |",
      "| 上尾市 | [楽待で詳細を見る](https://www.rakumachi.jp/syuuekibukken/area/prefecture/dimAll/?st%5B%5D=2160390) |",
      "| 川越市 | [楽待で詳細を見る](https://www.rakumachi.jp/syuuekibukken/area/prefectu) |"
    ].join("\n");
    const result = groundLinks(text, allowed);
    expect(result.text).toContain("[楽待で詳細を見る](https://www.rakumachi.jp/syuuekibukken/area/prefecture/dimAll/?st%5B%5D=2160390)");
    expect(result.text).toContain("| 川越市 | 楽待で詳細を見る |");
    expect(result.removed).toEqual(["https://www.rakumachi.jp/syuuekibukken/area/prefectu"]);
  });

  it("裸の URL と角括弧のリンクも同じ基準で外す", () => {
    const allowed = groundedUrls(["https://example.com/a"]);
    const result = groundLinks("出典: https://example.com/a。別: https://example.com/made-up と <https://example.com/x>", allowed);
    expect(result.text).toBe("出典: https://example.com/a。別: と");
    expect(result.removed).toEqual(["https://example.com/x", "https://example.com/made-up"]);
  });

  it("エンコードの違い、末尾のスラッシュと句読点は同じ URL とみなす", () => {
    const allowed = groundedUrls(["https://example.com/path/?q=%E5%B7%9D%E8%B6%8A"]);
    const result = groundLinks("[川越](https://example.com/path?q=川越)。", allowed);
    expect(result.removed).toEqual([]);
  });

  it("ツール結果の日本語を含む URL も丸ごと根拠にする", () => {
    const allowed = groundedUrls([{ ok: true, page: { url: "https://example.com/search?q=川越市" } }]);
    expect(groundLinks("[一覧](https://example.com/search?q=川越市)", allowed).removed).toEqual([]);
  });

  it("画像の記法には触れない。リンクがなければ本文はそのまま", () => {
    const allowed = groundedUrls([]);
    expect(groundLinks("![図](https://example.com/a.png)", allowed).text).toBe("![図](https://example.com/a.png)");
    expect(groundLinks("候補を3件出しました。", allowed).text).toBe("候補を3件出しました。");
  });
});
