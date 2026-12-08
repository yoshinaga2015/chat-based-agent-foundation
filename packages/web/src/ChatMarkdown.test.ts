import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { ChatMarkdown, enrichChatMarkdown, extractMarkdownImages } from "./ChatMarkdown";

describe("enrichChatMarkdown", () => {
  it("サイト内のパスはリンクにしない", () => {
    expect(enrichChatMarkdown("開く /items/abc です")).toBe("開く /items/abc です");
  });

  it("既存の Markdown は壊さない", () => {
    const src = "見る [Example](https://www.example.com/)";
    expect(enrichChatMarkdown(src)).toBe(src);
  });

  it("全角括弧・日本語の直前で URL を切る", () => {
    const src =
      "地図サイト（https://maps.example.jp/portal）を開いてください。「凡例」";
    expect(enrichChatMarkdown(src)).toBe(
      "地図サイト（[https://maps.example.jp/portal](https://maps.example.jp/portal)）を開いてください。「凡例」"
    );
  });
});

describe("ChatMarkdown URL CJK", () => {
  it("全角）以降をリンクに含めない", () => {
    const html = renderToStaticMarkup(
      createElement(ChatMarkdown, {
        text: "地図サイト（https://maps.example.jp/portal）を開いてください。「凡例の一覧」"
      })
    );
    expect(html).toContain('href="https://maps.example.jp/portal"');
    expect(html).not.toContain("%EF%BC%89");
    expect(html).toContain("）を開いてください。");
    expect(html).toContain("「凡例の一覧」");
  });
});

describe("extractMarkdownImages", () => {
  it("表内のリンク付き画像も集める", () => {
    const text = `| A | B |
| --- | --- |
| [![外観](https://cdn.example/a.jpg)](https://hotel.example/a) | ![客室](https://cdn.example/b.png) |`;
    expect(extractMarkdownImages(text).map((i) => i.url)).toEqual([
      "https://cdn.example/a.jpg",
      "https://cdn.example/b.png"
    ]);
  });
});

describe("ChatMarkdown CJK", () => {
  it("かぎ括弧に接する ** を太字にする", () => {
    const html = renderToStaticMarkup(
      createElement(ChatMarkdown, {
        text: "最新は**「月例速報 2026年3月度」**です。"
      })
    );
    expect(html).toContain("<strong");
    expect(html).not.toContain("**「");
  });

  it("リンク付き画像はページ a を外し拡大用 img だけ残す", () => {
    const html = renderToStaticMarkup(
      createElement(ChatMarkdown, {
        text: "[![外観](https://cdn.example/a.jpg)](https://hotel.example/a)"
      })
    );
    expect(html).toContain('aria-label="外観を拡大"');
    expect(html).toContain("cursor-zoom-in");
    expect(html).toContain("https://cdn.example/a.jpg");
    expect(html).not.toContain("https://hotel.example/a");
  });
});
