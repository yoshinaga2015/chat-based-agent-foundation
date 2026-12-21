import { describe, expect, it } from "vitest";
import { usableEmbeddedText } from "./pdfPages";

describe("usableEmbeddedText", () => {
  it("埋め込まれた文字を、行の区切りを残して返す", () => {
    const text = usableEmbeddedText([
      { str: "住所", hasEOL: false },
      { str: " 本庄市四季の里2丁目57番80", hasEOL: true },
      { str: "請求額 19,800円 面積 165.30㎡", hasEOL: true }
    ]);
    expect(text).toBe("住所 本庄市四季の里2丁目57番80\n請求額 19,800円 面積 165.30㎡");
  });

  it("部首の字で埋め込まれた漢字を、ふつうの漢字に直す", () => {
    expect(usableEmbeddedText([{ str: "請求 ⾦額 19,800円 本庄市四季の里2丁目" }])).toContain("金額");
  });

  it("字が少ないページは添えない", () => {
    expect(usableEmbeddedText([{ str: "- 1 -" }])).toBeNull();
  });

  it("対応表のないフォントで化けた文字は添えない", () => {
    expect(usableEmbeddedText([{ str: "ÃÆÇÐÑÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîï" }])).toBeNull();
    expect(usableEmbeddedText([{ str: "本庄市四季の里2丁目57番80の土地と建物です" }])).toBeNull();
  });
});

describe("旧字", () => {
  it("フォントが埋め込んだ旧字の戶・內を、ふつうの字に直す", () => {
    expect(usableEmbeddedText([{ str: "戶口 室內 住所 本庄市四季の里2丁目57番80" }])).toBe("戸口 室内 住所 本庄市四季の里2丁目57番80");
  });
});
