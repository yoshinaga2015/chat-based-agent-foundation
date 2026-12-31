/** 無人の回に使った費用（円）。日本時間の日ごとに積む。定期実行を消しても、使った分は残る。 */
import type { Workflow } from "./workflow";

export type UnattendedSpend = Readonly<Record<string, number>>;

/** 残す日数。月の上限を数えるのに足りる長さ。 */
const KEEP_DAYS = 62;
const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function jstDate(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addSpend(spend: UnattendedSpend, at: number, yen: number): UnattendedSpend {
  if (yen === 0) return spend;
  const day = jstDate(at);
  const oldest = jstDate(at - KEEP_DAYS * DAY_MS);
  const kept = Object.fromEntries(Object.entries(spend).filter(([date]) => date >= oldest));
  return { ...kept, [day]: (kept[day] ?? 0) + yen };
}

/**
 * 並んで走った回の費用を合わせる。同じ日の額を両方が増やしていたら、片方を採らずに両方の増えた分を足す。
 * base は読んだときの記録、ours は自分が足したもの、theirs はその間にほかが保存したもの。
 */
export function mergeSpend(base: UnattendedSpend, ours: UnattendedSpend, theirs: UnattendedSpend): UnattendedSpend {
  const out: Record<string, number> = { ...theirs };
  for (const [day, yen] of Object.entries(ours)) {
    const added = yen - (base[day] ?? 0);
    if (added > 0) out[day] = (theirs[day] ?? 0) + added;
  }
  return out;
}

export function spentDayYen(spend: UnattendedSpend, now: number): number {
  return spend[jstDate(now)] ?? 0;
}

export function spentMonthYen(spend: UnattendedSpend, now: number): number {
  const month = jstDate(now).slice(0, 7);
  return Object.entries(spend).reduce((total, [date, yen]) => (date.startsWith(month) ? total + yen : total), 0);
}

/** 日ごとの記録がない古い保存から、定期実行ごとの記録を足して作る。 */
export function spendOfWorkflows(workflows: readonly Workflow[]): UnattendedSpend {
  const out: Record<string, number> = {};
  for (const workflow of workflows) {
    for (const run of workflow.runs ?? []) {
      if (run.yen > 0) out[jstDate(run.at)] = (out[jstDate(run.at)] ?? 0) + run.yen;
    }
  }
  return out;
}

/** 保存から読んだ値を確かめる。読めなければ null。 */
export function readSpend(raw: unknown): UnattendedSpend | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return Object.fromEntries(
    Object.entries(raw).filter(([date, yen]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof yen === "number" && Number.isFinite(yen) && yen >= 0)
  );
}
