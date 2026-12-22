import { describe, expect, it } from "vitest";
import { createSession, type Session } from "session";
import { issueBody, issueRepo, reportDetail } from "./report";

function sessionWith(): Session {
  const base = createSession();
  return {
    ...base,
    threads: [{
      id: "t1",
      title: "会話",
      titleLocked: false,
      updatedAt: 1,
      lines: [
        { role: "user", text: "東京都台東区浅草の店の傘の値段を調べて" },
        {
          role: "assistant",
          text: "3件を保存しました。\n\n書き込みは保存されていません（同じ品の掲載違いは1件だけ書く）。",
          model: "m1",
          activities: [
            { id: "a1", name: "browser_fetch", kind: "browse", label: "ページを読む", status: "done", ok: true, summary: "https://shop.example.jp/items/u1" },
            { id: "a2", name: "write_records", kind: "write", label: "書く", status: "fail", ok: false, summary: "色・長さ・値段が同じ" }
          ]
        }
      ]
    }]
  } as Session;
}

describe("問題の報告", () => {
  it("返答と直前の依頼、ツールの記録を拾う。依頼の行は報告できない", () => {
    const detail = reportDetail(sessionWith(), "t1", 1, "保存したと言うのに残っていない", 0, "b1", "rep-1");
    expect(detail?.request).toBe("東京都台東区浅草の店の傘の値段を調べて");
    expect(detail?.tools.map((row) => [row.name, row.ok])).toEqual([["browser_fetch", true], ["write_records", false]]);
    expect(reportDetail(sessionWith(), "t1", 0, "x", 0, null, "rep-2")).toBeNull();
    expect(reportDetail(sessionWith(), "t9", 1, "x", 0, null, "rep-3")).toBeNull();
  });

  it("Issue の本文には会話の本文を載せず、失敗したツールの要約と殻の注記だけを添える", () => {
    const body = issueBody(reportDetail(sessionWith(), "t1", 1, "保存したと言うのに残っていない", 0, "b1", "rep-1")!);
    expect(body).toContain("保存したと言うのに残っていない");
    expect(body).toContain("`rep-1`");
    expect(body).toContain("版: b1");
    expect(body).toContain("書き込みは保存されていません（同じ品の掲載違いは1件だけ書く）");
    expect(body).toContain("- browser_fetch: 成功");
    expect(body).toContain("- write_records: 失敗 — 色・長さ・値段が同じ");
    expect(body).not.toContain("浅草");
    expect(body).not.toContain("shop.example.jp");
    expect(body).not.toContain("3件を保存しました");
  });

  it("起票先は owner/name の形だけを使う", () => {
    expect(issueRepo(" yoshinaga2015/fudo ")).toBe("yoshinaga2015/fudo");
    expect(issueRepo("https://github.com/a/b")).toBeNull();
    expect(issueRepo("")).toBeNull();
  });
});
