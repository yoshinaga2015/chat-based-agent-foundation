/**
 * 試作（web の ai-glow-trial.css）: 画面の「前に見た状態」を、利用者ごとに置く。別の端末やブラウザでも同じ状態と比べるため。
 * 中身は一覧ごとの、行 → 8文字のハッシュと、見た時刻だけ。値そのものは来ない。
 * 新しいほう（見た時刻が後）を採り、端末と同じ上限（一覧120個、1つの一覧1000行）で切る。
 */
export const SEEN_STORE_PREFIX = "fudo-ai-seen:";
export const SEEN_MAX_STORES = 4;
export const SEEN_MAX_SCOPES = 120;
export const SEEN_MAX_KEYS = 1000;
/** 見出しで受け取る量の上限（文字）。画面は 6000 で切って送る。 */
export const SEEN_HEADER_LIMIT = 8000;

export interface SeenEntry { at: number; rows: Record<string, string> }
/** 置き場 → 一覧 → 見た状態。一覧は見た順（古い順）に並べる。 */
export type SeenState = Record<string, Record<string, SeenEntry>>;

const HASH = /^[0-9a-f]{8}$/;

/** 見出し（x-fudo-seen）を読む。形が合わない部分は捨てる。 */
export function parseSeenHeader(raw: string | null): SeenState | null {
  if (!raw || raw.length > SEEN_HEADER_LIMIT) return null;
  try {
    return cleanSeen(JSON.parse(decodeURIComponent(raw)));
  } catch {
    return null;
  }
}

export function cleanSeen(value: unknown): SeenState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: SeenState = {};
  for (const [key, scopes] of Object.entries(value as Record<string, unknown>).slice(0, SEEN_MAX_STORES)) {
    if (!key.startsWith(SEEN_STORE_PREFIX) || key.length > 60 || !scopes || typeof scopes !== "object") continue;
    const kept: Record<string, SeenEntry> = {};
    for (const [scope, entry] of Object.entries(scopes as Record<string, unknown>).slice(-SEEN_MAX_SCOPES)) {
      if (scope.length > 200 || !entry || typeof entry !== "object") continue;
      const { at, rows } = entry as { at?: unknown; rows?: unknown };
      if (typeof at !== "number" || !Number.isFinite(at) || !rows || typeof rows !== "object") continue;
      const pairs = Object.entries(rows as Record<string, unknown>);
      if (pairs.length > SEEN_MAX_KEYS) continue;
      const clean: Record<string, string> = {};
      for (const [row, hash] of pairs) if (row.length <= 200 && typeof hash === "string" && HASH.test(hash)) clean[row] = hash;
      kept[scope] = { at, rows: clean };
    }
    if (Object.keys(kept).length > 0) out[key] = kept;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 届いた分を併せる。見た時刻が後のものだけ採る。変わった置き場の名前を返す（その分だけ書く）。 */
export function mergeSeen(current: SeenState, incoming: SeenState): { state: SeenState; changed: string[] } {
  const state: SeenState = { ...current };
  const changed: string[] = [];
  for (const [key, scopes] of Object.entries(incoming)) {
    const merged = new Map(Object.entries(state[key] ?? {}));
    let touched = false;
    for (const [scope, entry] of Object.entries(scopes)) {
      if ((merged.get(scope)?.at ?? -1) >= entry.at) continue;
      merged.delete(scope);
      merged.set(scope, entry);
      touched = true;
    }
    if (!touched) continue;
    while (merged.size > SEEN_MAX_SCOPES) merged.delete(merged.keys().next().value as string);
    state[key] = Object.fromEntries(merged);
    changed.push(key);
  }
  return { state, changed };
}
