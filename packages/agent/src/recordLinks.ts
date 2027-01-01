// 返答の本文で、台帳の記録を指すリンク。モデルは [名前](record:種類/id) と書き、殻がターンの終わりに
// パックの records.link で確かめる。在る記録だけを画面の中を開くリンクに変え、無ければ文字だけ残す。
import { domainPack, type DomainRecordLink } from "./domain";

/** 画面の中を開くリンクの href。画面（ChatMarkdown）はこの前置きのリンクを、ワークスペースを開く操作として扱う。 */
export const WORKSPACE_HREF_PREFIX = "#workspace=";

/** モデルが書く記録のリンク。種類と id は英数字と _ - だけ。 */
const RECORD_LINK = /(?<!!)\[([^\]\n]+)\]\(\s*record:([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+)\s*\)/g;
/** モデルが画面のリンクを直接書いたもの。確かめていないので文字に戻す。 */
const RAW_WORKSPACE_LINK = /(?<!!)\[([^\]\n]+)\]\(\s*#workspace=[^)\s]*\s*\)/g;

export function workspaceHref(target: string): string {
  return `${WORKSPACE_HREF_PREFIX}${encodeURIComponent(target)}`;
}

/**
 * 本文の記録のリンクを確かめる。resolve が開く先を返した記録はリンクにし、null の記録は名前だけにする。
 * resolve が無い配備では、記録のリンクを全部名前だけにする。
 */
export function groundRecordLinks(
  text: string,
  resolve: ((kind: string, id: string) => DomainRecordLink | null) | undefined
): { text: string; linked: number; removed: number } {
  let linked = 0;
  let removed = 0;
  const cleaned = text.replace(RAW_WORKSPACE_LINK, (_match, label: string) => {
    removed += 1;
    return label;
  });
  const next = cleaned.replace(RECORD_LINK, (_match, label: string, kind: string, id: string) => {
    const found = resolve?.(kind, id) ?? null;
    if (!found) {
      removed += 1;
      return label;
    }
    linked += 1;
    return `[${label}](${workspaceHref(found.target)})`;
  });
  return { text: next, linked, removed };
}

/** 記録の題を引く。state は、パックの記録。 */
export const recordTitles = (state: unknown) => (kind: string, id: string): string | null => {
  const records = domainPack().records;
  return records?.link && records.kinds.includes(kind) ? records.link(state, kind, id)?.title ?? null : null;
};

/**
 * 名前の代わりに id を書いたリンク（[p8](record:property/p8)）を直す。画面に id を出さないため。
 * 名前のすぐ後ろに付いていれば消し、そうでなければ記録の題にする。題が分からなければ消す。
 */
export function nameRecordLinks(text: string, titleOf: (kind: string, id: string) => string | null): string {
  return text.replace(RECORD_LINK, (match, label: string, kind: string, id: string, at: number) => {
    if (label.trim() !== id) return match;
    if (afterName(text, at)) return "";
    const title = titleOf(kind, id);
    return title ? `[${title}](record:${kind}/${id})` : "";
  });
}

/** 名前のすぐ後ろか。ひらがなは助詞のことが多いので、名前の終わりとはみなさない。 */
const afterName = (text: string, at: number): boolean => /[\p{Script=Han}\p{Script=Katakana}ー」）)A-Za-z0-9]$/u.test(text.slice(0, at));

/** p8 のような形の語。リンクの行き先や、英数字の続きの中は見ない。 */
const SHORT_ID = /(?<![A-Za-z0-9_/:.#%=-])(?:\[([a-z]{1,8}\d{1,6})\](?!\()|[（(]([a-z]{1,8}\d{1,6})[)）]|([a-z]{1,8}\d{1,6})(?![A-Za-z0-9_/.\]-]))/g;

/** リンクにせずに書いた記録の id（[p8] や p8）を、題にする。記録にない語は、id ではないので触らない。 */
export function nameRecordIds(text: string, findTitle: (id: string) => string | null): string {
  const named = text.replace(SHORT_ID, (match, square: string | undefined, round: string | undefined, bare: string | undefined, at: number) => {
    const title = findTitle((square ?? round ?? bare)!);
    if (!title) return match;
    return round || afterName(text, at) ? "" : `「${title}」`;
  });
  return named === text ? text : named.replace(/」 (?=\p{Script=Hiragana})/gu, "」");
}

/** 種類の分からない id から、記録の題を引く。 */
export const anyRecordTitle = (state: unknown) => (id: string): string | null => {
  const titleOf = recordTitles(state);
  for (const kind of domainPack().records?.kinds ?? []) {
    const title = titleOf(kind, id);
    if (title) return title;
  }
  return null;
};

/** リンクを開けない所（カードなど）に書く文。記録のリンクを、名前だけにする。 */
export function plainRecordLinks(text: string, titleOf: (kind: string, id: string) => string | null): string {
  return nameRecordLinks(text, titleOf).replace(RECORD_LINK, "$1");
}

/** Canvas の項目へのリンクの href。後ろに「Canvas の id/項目の id」が続く。 */
export const CANVAS_HREF_PREFIX = "#canvas=";
const CANVAS_LINK = /(?<!!)\[([^\]\n]+)\]\(\s*canvas:(it-[0-9a-z]+)\s*\)/g;
const RAW_CANVAS_LINK = /(?<!!)\[([^\]\n]+)\]\(\s*#canvas=[^)\s]*\s*\)/g;

/** 本文の、Canvas の項目へのリンクを確かめる。find が Canvas の id を返した項目だけをリンクにする。 */
export function groundCanvasLinks(text: string, find: (item: string) => string | null): string {
  return text.replace(RAW_CANVAS_LINK, "$1").replace(CANVAS_LINK, (_match, label: string, item: string) => {
    const canvas = find(item);
    return canvas ? `[${label}](${CANVAS_HREF_PREFIX}${canvas}/${item})` : label;
  });
}

/** システムプロンプトに足す、記録のリンクの書き方。パックが開く先を持つときだけ。 */
export const RECORD_LINK_PROMPT =
  "台帳の記録（read_records や write_records で扱う種類と id）に本文で触れるときは、[名前](record:種類/id) と書くと、利用者が押して画面で開けるリンクになる。種類と id はツールの結果や台帳で確かめたものだけを使い、作らない。同じ記録へのリンクは1回でよい。ほかの書き方で画面へのリンクを作らない。";
