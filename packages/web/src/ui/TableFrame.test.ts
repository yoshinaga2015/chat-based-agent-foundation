import { describe, expect, it } from "vitest";
import { markdownTable, tsvTable } from "./TableFrame";

describe("表の書き出し", () => {
  const rows = [["項目", "値", "日付"], ["金額", "¥6,000", "2026-01-20"], ["a|b", "", "—"]];

  it("1行目を見出しにした Markdown の表にし、セルの | を逃がす", () => {
    expect(markdownTable(rows)).toBe(
      "| 項目 | 値 | 日付 |\n| --- | --- | --- |\n| 金額 | ¥6,000 | 2026-01-20 |\n| a\\|b |  | — |\n"
    );
    expect(markdownTable([])).toBe("");
    expect(markdownTable([["a", "b"], ["c"]])).toBe("| a | b |\n| --- | --- |\n| c |  |\n");
  });

  it("表計算に貼れるタブ区切りにする", () => {
    expect(tsvTable([["a", "b\tc"], ["d", "e\nf"]])).toBe("a\tb c\nd\te f");
  });
});
