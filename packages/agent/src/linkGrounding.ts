// 返答のリンクは、そのターンのツール結果・利用者の発話・これまでの会話に出た URL だけを残す（不変条件 5）。
// モデルが書き写した URL は途中で切れたり、作られたりする。合わないリンクは外して文字だけ残す。

/** 裸の URL。URL に使える ASCII の文字だけを取り、続く日本語や括弧を含めない。 */
const URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#@!$&*+,;=%]+/g;
/** Markdown のリンク。画像（![...](...)）は対象にしない。 */
const MARKDOWN_LINK = /(?<!!)\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/gi;
/** 角括弧の自動リンク（<https://...>）。 */
const ANGLE_LINK = /<(https?:\/\/[^>\s]+)>/gi;
const TRAILING = /[.,;:!?、。，．！？]+$/u;

export interface LinkGrounding {
  text: string;
  /** 外したリンク。記録用で、利用者には出さない。 */
  removed: string[];
  /** 本文にあったリンクと、根拠があったか。ターンの記録に残す。 */
  links: { url: string; active: boolean }[];
}

/** 比べるための形。末尾の句読点とスラッシュ、フラグメントを落とし、パーセントエンコードを戻す。 */
export function normalizeUrl(url: string): string {
  let next = url.trim().replace(TRAILING, "");
  const hash = next.indexOf("#");
  if (hash >= 0) next = next.slice(0, hash);
  try {
    next = decodeURI(next);
  } catch {
    // 壊れたエンコードはそのまま比べる
  }
  return next.replace(/\/+(?=\?|$)/, "").toLowerCase();
}

/** 根拠として使える URL の集合を、文字列や JSON の中から集める。 */
export function groundedUrls(sources: readonly unknown[]): Set<string> {
  const urls = new Set<string>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > 12 || value == null) return;
    if (typeof value === "string") {
      // 値そのものが URL なら丸ごと（日本語を含む URL も切らない）。文中の URL は ASCII の範囲で拾う。
      if (/^https?:\/\/\S+$/i.test(value.trim())) urls.add(normalizeUrl(value));
      for (const match of value.matchAll(URL_PATTERN)) urls.add(normalizeUrl(match[0]));
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (typeof value === "object") {
      for (const item of Object.values(value as Record<string, unknown>)) visit(item, depth + 1);
    }
  };
  for (const source of sources) visit(source, 0);
  return urls;
}

export function groundLinks(text: string, allowed: ReadonlySet<string>): LinkGrounding {
  const removed: string[] = [];
  const links: { url: string; active: boolean }[] = [];
  const ok = (url: string) => {
    const active = allowed.has(normalizeUrl(url));
    links.push({ url, active });
    return active;
  };

  let next = text.replace(MARKDOWN_LINK, (whole, label: string, url: string) => {
    if (ok(url)) return whole;
    removed.push(url);
    return label.trim() || "";
  });
  next = next.replace(ANGLE_LINK, (whole, url: string) => {
    if (ok(url)) return whole;
    removed.push(url);
    return "";
  });
  // 残った裸の URL。Markdown のリンクの中身は上で処理済みなので、括弧の直後は飛ばす。
  next = next.replace(URL_PATTERN, (url: string, offset: number, whole: string) => {
    const before = whole.slice(Math.max(0, offset - 3), offset);
    if (before.endsWith("](") || before === "](<") return url;
    const bare = url.replace(TRAILING, "");
    if (ok(bare)) return url;
    removed.push(bare);
    return url.slice(bare.length);
  });
  return { text: removed.length > 0 ? tidy(next) : text, removed, links };
}

/** 外したあとに残る空白や空の括弧を詰める。 */
function tidy(text: string): string {
  return text
    .replace(/[（(]\s*[)）]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
