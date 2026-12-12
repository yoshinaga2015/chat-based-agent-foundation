import { describe, expect, it } from "vitest";
import { clip, commentMessage } from "./elementComment";

describe("右クリックのコメント", () => {
  it("コメントのあとに、指した場所と部品を添える", () => {
    const text = commentMessage("  この記録を調べて  ", { place: ["記録「青い傘の店」（s1）", "概要"], kind: "見出し", text: "青い傘の店" });
    expect(text).toBe("この記録を調べて\n\n（画面で指した場所）\n- 場所: 記録「青い傘の店」（s1） › 概要\n- 部品: 見出し「青い傘の店」");
  });

  it("場所も文字もない部品は、種類だけ書く", () => {
    expect(commentMessage("これは何", { place: [], kind: "図", text: "" })).toBe("これは何\n\n（画面で指した場所）\n- 部品: 図");
  });

  it("長い文字は空白をまとめて切る", () => {
    expect(clip("あ\n\n  い", 10)).toBe("あ い");
    expect(clip("あ".repeat(12), 10)).toBe(`${"あ".repeat(10)}…`);
  });
});
