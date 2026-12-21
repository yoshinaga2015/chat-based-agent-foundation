import { describe, expect, it } from "vitest";
import { markdownToSafeHtml, readShare, sharePage, syncArtifactShares } from "./share";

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

describe("外の画像", () => {
  it("外の画像は読まない（開いた人の IP が漏れる）。本文に埋め込んだ画像は残す", () => {
    const html = markdownToSafeHtml("![追跡](https://tracker.example/p.gif)\n\n![埋め込み](data:image/png;base64,iVBORw0KGgo=)");
    expect(html).not.toContain("tracker.example");
    expect(html).toContain("data:image/png;base64");
    const page = sharePage({ status: "ok", title: "t", body: "b", createdAt: 0, expiresAt: 1 });
    expect(page.headers.get("content-security-policy")).toContain("img-src data:;");
  });
});

describe("共有リンクと Artifact の書き直し", () => {
  function fakeDb() {
    const sql: { query: string; args: unknown[] }[] = [];
    const db = {
      prepare(query: string) {
        const statement = {
          bind: (...args: unknown[]) => ({ ...statement, args }),
          run: async () => ({ meta: { changes: 0 } }),
          all: async () => ({ results: [{ name: "mode" }] }),
          args: [] as unknown[],
          query
        };
        return statement;
      },
      batch: async (statements: { query: string; args: unknown[] }[]) => {
        sql.push(...statements.map((row) => ({ query: row.query, args: row.args })));
        return [];
      }
    } as unknown as D1Database;
    return { db, sql };
  }

  it("書き直した Artifact は「いつも最新」のリンクの写しを書き直し、消えた Artifact のリンクは消す", async () => {
    const { db, sql } = fakeDb();
    const before = [{ id: "a1", title: "t", body: "古い", updatedAt: 1 }, { id: "a2", title: "u", body: "x", updatedAt: 1 }, { id: "a3", title: "v", body: "y", updatedAt: 1 }];
    const after = [{ id: "a1", title: "t", body: "新しい", updatedAt: 2 }, { id: "a3", title: "v", body: "y", updatedAt: 1 }];
    await syncArtifactShares(db, "u1", before, after);
    expect(sql).toEqual([
      { query: "UPDATE shares SET title = ?, body = ? WHERE user_id = ? AND artifact_id = ? AND mode = 'latest'", args: ["t", "新しい", "u1", "a1"] },
      { query: "DELETE FROM shares WHERE user_id = ? AND artifact_id = ?", args: ["u1", "a2"] }
    ]);
  });

  it("変わっていなければ D1 に触れない", async () => {
    const { db, sql } = fakeDb();
    const rows = [{ id: "a1", title: "t", body: "b", updatedAt: 1 }];
    await syncArtifactShares(db, "u1", rows, rows);
    expect(sql).toEqual([]);
  });
});
