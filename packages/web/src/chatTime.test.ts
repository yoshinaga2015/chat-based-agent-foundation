import { describe, expect, it } from "vitest";
import { clockText, dayBreaks, dayLabel } from "./chatTime";

const local = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();

describe("会話の時刻", () => {
  it("時刻は時と分だけ", () => {
    expect(clockText(local(2026, 12, 30, 9, 5))).toBe("9:05");
    expect(clockText(local(2026, 12, 30, 14, 32))).toBe("14:32");
  });

  it("日の見出しは今日・昨日・月日・年月日", () => {
    const now = local(2026, 12, 30, 9);
    expect(dayLabel(local(2026, 12, 30, 0, 1), now)).toBe("今日");
    expect(dayLabel(local(2026, 12, 29, 23, 59), now)).toBe("昨日");
    expect(dayLabel(local(2026, 12, 1), now)).toBe("12月1日");
    expect(dayLabel(local(2025, 12, 29), now)).toBe("2025年12月29日");
  });

  it("区切りは日が変わる行に置き、時刻の無い古い行は飛ばす", () => {
    const lines = [{}, {}, { at: local(2026, 12, 29, 14) }, { at: local(2026, 12, 29, 15) }, {}, { at: local(2026, 12, 30, 9) }];
    expect([...dayBreaks(lines)]).toEqual([2, 5]);
  });
});
