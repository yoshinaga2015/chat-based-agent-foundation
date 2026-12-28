/**
 * 試作（ai-glow-trial.css）: 「前に見たときの値」を端末に残す。再読み込みしても、前に見たときからの変化を光らせるため。
 * 値そのものは残さず、行ごとに8文字のハッシュだけを残す。一覧の数と行の数に上限を置き、容量が膨らまないようにする。
 * ほかの端末と合わせるため、一覧ごとに見た時刻を持ち、新しいほうを採る（seenSync.ts がサーバーとやり取りする）。
 * ドメインのパックにも同じ写しがある（殻はパックを import しないため）。
 */

/** 残す一覧の数。記録ごとの一覧（1件に4つほど）もあるので、30件ほどを覚えられる数にする。古く見たものから捨てる。 */
export const SEEN_MAX_SCOPES = 120;
/** 1つの一覧で残す行の数。超える一覧は端末に残さない（行を落とすと、落とした行が「新しく現れた」と見えて光るため）。 */
export const SEEN_MAX_KEYS = 1000;
/** 書き込みをまとめる間隔。描画のたびに書かない。 */
const SAVE_DELAY_MS = 1000;
/** 見た状態を覚えたときに出す知らせ（サーバーへ送る分を集める）。 */
export const SEEN_SAVED_EVENT = "fudo-seen-saved";
/** ほかの端末で見た状態が届いたときの知らせ。 */
export const SEEN_SYNC_EVENT = "fudo-seen-sync";

export type SeenRows = Readonly<Record<string, string>>;
export interface SeenEntry { at: number; rows: SeenRows }
export type SeenScopes = Readonly<Record<string, SeenEntry>>;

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

interface SeenEvents {
  emit(detail: { key: string; scope: string; entry: SeenEntry }): void;
  listen(onSync: (detail: { key: string; scopes: SeenScopes }) => void): void;
}

/** 前に見た状態の置き場。storage が無い（サーバーでの描画、テスト）ときは、ページの中だけで覚える。 */
export function createSeenStore(
  storageKey: string,
  storage: SeenStorage | null,
  schedule: (save: () => void) => void = defaultSchedule,
  events: SeenEvents | null = windowEvents(),
  clock: () => number = Date.now
) {
  const scopes = new Map<string, SeenEntry>(readStored(storage, storageKey));
  let pending = false;

  function save() {
    pending = false;
    writeStored(storage, storageKey, scopes);
  }

  function queueSave() {
    if (pending) return;
    pending = true;
    schedule(save);
  }

  function trim() {
    while (scopes.size > SEEN_MAX_SCOPES) scopes.delete(scopes.keys().next().value as string);
  }

  // ほかの端末で見た状態は、こちらより新しいものだけ採る。届いた分は送り返さない。
  events?.listen((detail) => {
    if (detail.key !== storageKey) return;
    let changed = false;
    for (const [scope, entry] of Object.entries(detail.scopes)) {
      if ((scopes.get(scope)?.at ?? -1) >= entry.at) continue;
      scopes.delete(scope);
      scopes.set(scope, entry);
      changed = true;
    }
    if (!changed) return;
    trim();
    queueSave();
  });

  return {
    get(scope: string): SeenRows | undefined {
      return scopes.get(scope)?.rows;
    },
    /** 見た状態を覚える。古く見た一覧から捨て、書き込みは少し待ってまとめる。 */
    set(scope: string, rows: SeenRows): void {
      const entry = { at: clock(), rows };
      scopes.delete(scope);
      scopes.set(scope, entry);
      trim();
      queueSave();
      if (Object.keys(rows).length <= SEEN_MAX_KEYS) events?.emit({ key: storageKey, scope, entry });
    },
    /** テストと計測用。 */
    size(): { scopes: number; bytes: number } {
      return { scopes: scopes.size, bytes: JSON.stringify([...scopes]).length };
    }
  };
}

/** 端末に残した分へ、ほかの端末の分を併せる（パックの置き場がまだ読み込まれていないときのため）。 */
export function mergeIntoStorage(storage: SeenStorage | null, storageKey: string, incoming: SeenScopes): void {
  if (!storage) return;
  const scopes = new Map<string, SeenEntry>(readStored(storage, storageKey));
  for (const [scope, entry] of Object.entries(incoming)) {
    if ((scopes.get(scope)?.at ?? -1) >= entry.at) continue;
    scopes.delete(scope);
    scopes.set(scope, entry);
  }
  while (scopes.size > SEEN_MAX_SCOPES) scopes.delete(scopes.keys().next().value as string);
  writeStored(storage, storageKey, scopes);
}

function writeStored(storage: SeenStorage | null, key: string, scopes: ReadonlyMap<string, SeenEntry>): void {
  if (!storage) return;
  const kept = [...scopes].filter(([, entry]) => Object.keys(entry.rows).length <= SEEN_MAX_KEYS);
  try {
    storage.setItem(key, JSON.stringify(kept));
  } catch {
    // 容量が足りないときは残さない。光はページの中の記憶で続く。
  }
}

function readStored(storage: SeenStorage | null, key: string): [string, SeenEntry][] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((row): [string, SeenEntry][] => {
      if (!Array.isArray(row) || typeof row[0] !== "string" || !row[1] || typeof row[1] !== "object") return [];
      const value = row[1] as Record<string, unknown>;
      // 前の形（行だけ）は、見た時刻を 0 として読む。
      if (value.rows && typeof value.rows === "object" && typeof value.at === "number") return [[row[0], { at: value.at, rows: value.rows as SeenRows }]];
      return [[row[0], { at: 0, rows: value as SeenRows }]];
    }).slice(-SEEN_MAX_SCOPES);
  } catch {
    return [];
  }
}

function defaultSchedule(save: () => void): void {
  setTimeout(save, SAVE_DELAY_MS);
}

function windowEvents(): SeenEvents | null {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return null;
  return {
    emit: (detail) => window.dispatchEvent(new CustomEvent(SEEN_SAVED_EVENT, { detail })),
    listen: (onSync) => window.addEventListener(SEEN_SYNC_EVENT, (event) => onSync((event as CustomEvent).detail))
  };
}

export function browserStorage(): SeenStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
