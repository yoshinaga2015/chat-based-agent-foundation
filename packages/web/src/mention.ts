/** チャットで @ を付けて Bot に聞くときの、文の読み方。 */
import type { BotFace, BotStatus } from "agent";

export interface MentionBot {
  id: string;
  name: string;
  face: BotFace;
  status: BotStatus;
}

/** メールアドレスなどの途中の @ は、呼びかけとみなさない。 */
const START = /(?<![A-Za-z0-9._-])[@＠]/g;

/** 書きかけの呼びかけ。from は @ の位置、word は @ のあとに書いた分。 */
export function mentionQuery(text: string, caret: number): { from: number; word: string } | null {
  const found = [...text.slice(0, caret).matchAll(START)].at(-1);
  if (!found) return null;
  const word = text.slice(found.index + 1, caret);
  return /\s/.test(word) || word.length > 40 ? null : { from: found.index, word };
}

/** 候補。名前に書いた分を含む Bot を、有効なものから並べる。 */
export function mentionChoices(bots: readonly MentionBot[], word: string): MentionBot[] {
  const key = word.normalize("NFKC").toLowerCase();
  const found = bots.filter((bot) => bot.name.normalize("NFKC").toLowerCase().includes(key));
  return [...found.filter((bot) => bot.status === "active"), ...found.filter((bot) => bot.status !== "active")];
}

/**
 * 文の中で呼んでいる Bot。長い名前から読み、「@整理役2」を「@整理役」と取り違えない。
 * 同じ名前の Bot がいれば、候補から選んだほう（picked）、なければ有効なほうにする。
 */
export function mentionedBots(text: string, bots: readonly MentionBot[], picked: readonly string[] = []): string[] {
  const names = [...new Set(bots.map((bot) => bot.name))].sort((left, right) => right.length - left.length);
  const out: string[] = [];
  for (const { index } of text.matchAll(START)) {
    const name = names.find((item) => text.startsWith(item, index + 1));
    if (!name) continue;
    const same = bots.filter((bot) => bot.name === name);
    const chosen = same.filter((bot) => picked.includes(bot.id));
    for (const bot of chosen.length > 0 ? chosen : [same.find((item) => item.status === "active") ?? same[0]!]) if (!out.includes(bot.id)) out.push(bot.id);
  }
  return out;
}

/** 発言を、呼びかけとほかの文に分ける。 */
export function splitMentions(text: string, names: readonly string[]): { text: string; mention: boolean }[] {
  const ordered = [...names].sort((left, right) => right.length - left.length);
  const out: { text: string; mention: boolean }[] = [];
  let from = 0;
  for (const { index } of text.matchAll(START)) {
    const name = ordered.find((item) => text.startsWith(item, index + 1));
    if (!name) continue;
    if (index > from) out.push({ text: text.slice(from, index), mention: false });
    from = index + 1 + name.length;
    out.push({ text: text.slice(index, from), mention: true });
  }
  return from < text.length ? [...out, { text: text.slice(from), mention: false }] : out;
}
