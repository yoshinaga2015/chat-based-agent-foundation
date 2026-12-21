import { describe, expect, it } from "vitest";
import { markdownToSafeHtml, readShare, sharePage } from "./share";

describe("共有のページ", () => {
  it("Markdown の表と見出しを HTML にし、生の HTML とスクリプトは通さない", () => {
    const html = markdownToSafeHtml("## 概要\n\n| 項目 | 値 |\n| --- | --- |\n| 価格 | 1,280万円 |\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[危ない](javascript:alert(1))");
    expect(html).toContain("<h2>概要</h2>");
    expect(html).toContain("<table>");
    expect(html).toContain("<td>1,280万円</td>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");
  });

  it("期限切れ・取り消し・ないリンクは同じ「開けない」で、410 を返す。読み込みを絞る", async () => {
    const gone = sharePage({ status: "gone" });
    expect(gone.status).toBe(410);
    expect(await gone.text()).toContain("このリンクは開けません");
    const ok = sharePage({ status: "ok", title: "<b>題</b>", body: "本文", createdAt: 0, expiresAt: 86_400_000 });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(ok.headers.get("x-robots-tag")).toContain("noindex");
    const text = await ok.text();
    expect(text).toContain("&lt;b&gt;題&lt;/b&gt;");
    expect(text).not.toContain("<script");
  });

  it("形の合わないトークンは D1 を引かずに断る", async () => {
    const db = { prepare: () => { throw new Error("引かない"); } } as unknown as D1Database;
    expect(await readShare(db, "../../etc", 0)).toEqual({ status: "gone" });
  });
});
