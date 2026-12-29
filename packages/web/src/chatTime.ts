/**
 * 会話の発言の時刻。バブルの下に時刻（14:32）だけを出し、日付は日が変わるところの区切りで1回だけ出す。
 * 触れると、秒までの日時を出す（title）。時刻は端末の時間帯で出す。
 */

/** 発言の下に出す時刻。 */
export function clockText(at: number): string {
  return new Date(at).toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit" });
}

/** 触れたときに出す、秒までの日時。 */
export function fullTimeText(at: number): string {
  return new Date(at).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
}

/** 同じ日かを比べる鍵（端末の時間帯の年月日、YYYY-MM-DD）。time 要素の dateTime にも使う。 */
export function dayKey(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 日の区切りの見出し。今日・昨日、今年は月日、それより前は年から。 */
export function dayLabel(at: number, now: number): string {
  if (dayKey(at) === dayKey(now)) return "今日";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dayKey(at) === dayKey(yesterday.getTime())) return "昨日";
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString("ja-JP", sameYear ? { month: "long", day: "numeric" } : { year: "numeric", month: "long", day: "numeric" });
}

/**
 * 区切りを置く行。時刻のある行のうち、前の時刻のある行と日が違うもの（最初の行を含む）。
 * 時刻の無い古い行は飛ばす。
 */
export function dayBreaks(lines: readonly { at?: number }[]): Set<number> {
  const out = new Set<number>();
  let last: string | null = null;
  lines.forEach((line, index) => {
    if (typeof line.at !== "number") return;
    const key = dayKey(line.at);
    if (key !== last) out.add(index);
    last = key;
  });
  return out;
}
