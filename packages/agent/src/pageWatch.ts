/** 見張るページを、モデルを使わずに前と比べる。変わっていなければ、回を動かさずに済む。 */
import { browserFetch, browserHostAllowFromEnv, type BrowserFetchAdapter } from "./browser";

export interface PageMark {
  url: string;
  text: string;
}

/** 覚えておく本文の長さ。長い一覧のページでも、初めのほうの変化は拾える。 */
export const PAGE_TEXT_MAX = 60_000;
const ADDED_CHARS = 3000;
const REMOVED_CHARS = 1000;

export interface PageCheck {
  /** 読めたページの、今の中身。回が終わったら、次に比べる相手になる。 */
  marks: PageMark[];
  /** 変わったページ、初めて見るページ、読めなかったページについて、モデルに渡す文。 */
  notes: string[];
  /** 読めなかったページ。 */
  failed: string[];
}

function lines(text: string): string[] {
  return text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** 前に無かった行と、無くなった行。並び替えだけなら空になる。 */
export function pageDiff(before: string, after: string): { added: string[]; removed: string[] } {
  const old = new Set(lines(before));
  const now = new Set(lines(after));
  return { added: [...now].filter((line) => !old.has(line)), removed: [...old].filter((line) => !now.has(line)) };
}

export async function checkPages(
  urls: readonly string[],
  before: readonly PageMark[],
  adapter: BrowserFetchAdapter | undefined,
  env: Readonly<Record<string, string | undefined>>
): Promise<PageCheck> {
  const check: PageCheck = { marks: [], notes: [], failed: [] };
  for (const url of urls) {
    const text = await readPage(url, adapter, env);
    if (text === null) {
      check.failed.push(url);
      check.notes.push(`${url} を読めなかった`);
      continue;
    }
    check.marks.push({ url, text });
    const old = before.find((mark) => mark.url === url);
    if (!old) {
      check.notes.push(`${url} を初めて見る。今の中身を読んで、次から比べる元にする`);
      continue;
    }
    const { added, removed } = pageDiff(old.text, text);
    if (added.length === 0 && removed.length === 0) continue;
    check.notes.push([
      `${url} が前の回から変わった`,
      added.length > 0 ? `増えた行:\n${added.join("\n").slice(0, ADDED_CHARS)}` : "",
      removed.length > 0 ? `無くなった行:\n${removed.join("\n").slice(0, REMOVED_CHARS)}` : ""
    ].filter(Boolean).join("\n"));
  }
  return check;
}

async function readPage(url: string, adapter: BrowserFetchAdapter | undefined, env: Readonly<Record<string, string | undefined>>): Promise<string | null> {
  if (!adapter) return null;
  let full = "";
  // 開いてよい URL かと、中身が使えるかの確かめは、ふだんの読み取りと同じものを通す。返る本文は短く切られるので、切る前の本文を取っておく。
  const outcome = await browserFetch(0, url, async (target) => {
    const result = await adapter(target);
    full = result.markdown;
    return result;
  }, browserHostAllowFromEnv(env));
  return outcome.ok ? full.slice(0, PAGE_TEXT_MAX) : null;
}
