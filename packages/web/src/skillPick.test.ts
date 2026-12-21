import { describe, expect, it } from "vitest";
import { livePick, skillUtterance } from "./skillPick";

describe("skillUtterance", () => {
  it("書いた文の前に、スキルを使う指示を置く", () => {
    expect(skillUtterance("週報", "  今週の分  ")).toBe("スキル「週報」を使って。\n今週の分");
  });
  it("文が無ければ指示だけ", () => {
    expect(skillUtterance("週報", " ")).toBe("スキル「週報」を使って。");
  });
});

describe("livePick", () => {
  it("消えたスキルは選んでいない扱い", () => {
    expect(livePick("週報", [{ name: "日報" }])).toBeNull();
    expect(livePick("日報", [{ name: "日報" }])).toBe("日報");
    expect(livePick(null, [{ name: "日報" }])).toBeNull();
  });
});
