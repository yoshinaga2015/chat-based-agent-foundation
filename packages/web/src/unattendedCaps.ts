/** 自動実行の費用の上限の入力を読む。サーバー（agent の capsInput）も同じ決まりで確かめる。 */
import { UNATTENDED_CAP_MAX_YEN } from "agent";
import type { UnattendedCaps } from "./types";

export type CapsText = Record<keyof UnattendedCaps, string>;

/** 全角の数字と桁区切りのカンマも読む。整数の円でなければ null。 */
function yenOf(raw: string): number | null {
  const text = raw.normalize("NFKC").replace(/[,\s]/g, "").replace(/円$/, "");
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value <= UNATTENDED_CAP_MAX_YEN ? value : null;
}

export function capsFromText(text: CapsText): { ok: true; caps: UnattendedCaps } | { ok: false; field: keyof UnattendedCaps; message: string } {
  const caps: UnattendedCaps = { perRunYen: 0, perDayYen: 0, perMonthYen: 0 };
  for (const field of ["perMonthYen", "perDayYen", "perRunYen"] as const) {
    const value = yenOf(text[field]);
    if (value === null) return { ok: false, field, message: `0〜${UNATTENDED_CAP_MAX_YEN.toLocaleString("ja-JP")}の整数` };
    caps[field] = value;
  }
  if (caps.perDayYen > caps.perMonthYen) return { ok: false, field: "perDayYen", message: "1か月の上限以下にする" };
  if (caps.perRunYen > caps.perDayYen) return { ok: false, field: "perRunYen", message: "1日の上限以下にする" };
  return { ok: true, caps };
}
