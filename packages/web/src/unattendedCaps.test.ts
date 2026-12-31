import { describe, expect, it } from "vitest";
import { capsFromText } from "./unattendedCaps";

describe("自動実行の費用の上限の入力", () => {
  it("全角の数字とカンマを読む", () => {
    expect(capsFromText({ perMonthYen: "１,０００", perDayYen: "50円", perRunYen: " 10 " })).toEqual({
      ok: true,
      caps: { perMonthYen: 1000, perDayYen: 50, perRunYen: 10 }
    });
  });

  it("数でない値と、大きすぎる値は、その欄の誤りにする", () => {
    expect(capsFromText({ perMonthYen: "300", perDayYen: "", perRunYen: "10" })).toMatchObject({ ok: false, field: "perDayYen" });
    expect(capsFromText({ perMonthYen: "1000000", perDayYen: "20", perRunYen: "10" })).toMatchObject({ ok: false, field: "perMonthYen" });
    expect(capsFromText({ perMonthYen: "300", perDayYen: "20", perRunYen: "1.5" })).toMatchObject({ ok: false, field: "perRunYen" });
  });

  it("1回は1日以下、1日は1か月以下", () => {
    expect(capsFromText({ perMonthYen: "300", perDayYen: "301", perRunYen: "10" })).toMatchObject({ ok: false, field: "perDayYen" });
    expect(capsFromText({ perMonthYen: "300", perDayYen: "20", perRunYen: "21" })).toMatchObject({ ok: false, field: "perRunYen" });
  });
});
