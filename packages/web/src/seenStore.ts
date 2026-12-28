/**
 * 試作（ai-glow-trial.css）: 「前に見たときの値」を端末に残す。再読み込みしても、前に見たときからの変化を光らせるため。
 * 値そのものは残さず、行ごとに8文字のハッシュだけを残す。一覧の数と行の数に上限を置き、容量が膨らまないようにする。
 * ドメインのパックにも同じ写しがある（殻はパックを import しないため）。
 */

/** 残す一覧の数。記録ごとの一覧（1件に4つほど）もあるので、30件ほどを覚えられる数にする。古く見たものから捨てる。 */
export const SEEN_MAX_SCOPES = 120;
/** 1つの一覧で残す行の数。超える一覧は端末に残さない（行を落とすと、落とした行が「新しく現れた」と見えて光るため）。 */
export const SEEN_MAX_KEYS = 1000;
/** 書き込みをまとめる間隔。描画のたびに書かない。 */
const SAVE_DELAY_MS = 1000;

export type SeenRows = Readonly<Record<string, string>>;

export interface SeenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** FNV-1a（32ビット）。長い値（表の中身など）も8文字にする。暗号ではなく、変わったかを見るだけ。 */
export function seenHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function hashRows(values: Readonly<Record<string, string>>): SeenRows {
  const rows: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) rows[key] = seenHash(value);
  return rows;
}

/** 前に見た状態の置き場。storage が無い（サーバーでの描画、テスト）ときは、ページの中だけで覚える。 */
export function createSeenStore(storageKey: string, storage: SeenStorage | null, schedule: (save: () => void) => void = defaultSchedule) {
  const scopes = new Map<string, SeenRows>(load(storage, storageKey));
  let pending = false;

  function save() {
    pending = false;
    if (!storage) return;
    const kept = [...scopes].filter(([, rows]) => Object.keys(rows).length <= SEEN_MAX_KEYS);
    try {
      storage.setItem(storageKey, JSON.stringify(kept));
    } catch {
      // 容量が足りないときは残さない。光はページの中の記憶で続く。
    }
  }

  return {
    get(scope: string): SeenRows | undefined {
      return scopes.get(scope);
    },
    /** 見た状態を覚える。古く見た一覧から捨て、書き込みは少し待ってまとめる。 */
    set(scope: string, rows: SeenRows): void {
      scopes.delete(scope);
      scopes.set(scope, rows);
      while (scopes.size > SEEN_MAX_SCOPES) scopes.delete(scopes.keys().next().value as string);
      if (!pending) {
        pending = true;
        schedule(save);
      }
    },
    /** テストと計測用。 */
    size(): { scopes: number; bytes: number } {
      return { scopes: scopes.size, bytes: JSON.stringify([...scopes]).length };
    }
  };
}

function load(storage: SeenStorage | null, key: string): [string, SeenRows][] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row): row is [string, SeenRows] =>
      Array.isArray(row) && typeof row[0] === "string" && row[1] !== null && typeof row[1] === "object").slice(-SEEN_MAX_SCOPES);
  } catch {
    return [];
  }
}

function defaultSchedule(save: () => void): void {
  setTimeout(save, SAVE_DELAY_MS);
}

export function browserStorage(): SeenStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
