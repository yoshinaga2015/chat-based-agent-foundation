/** 会話ごとの書きかけ。会話を移っても、画面を読み直しても残す。 */
const KEY = "fudo-drafts";
const KEEP = 30;
/** まだ作っていない会話の書きかけの鍵。 */
export const NEW_DRAFT = "new";

type Rows = [id: string, text: string][];

function readAll(): Rows {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((row): row is [string, string] => Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string") : [];
  } catch {
    return [];
  }
}

export function readDraft(id: string): string {
  return readAll().find((row) => row[0] === id)?.[1] ?? "";
}

/** 新しく触ったものを先頭に置き、古いものから捨てる。 */
export function saveDraft(id: string, text: string): void {
  const rest = readAll().filter((row) => row[0] !== id);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify((text.trim() ? [[id, text] as [string, string], ...rest] : rest).slice(0, KEEP)));
  } catch {
    // 覚えられなくても、書ける。
  }
}
