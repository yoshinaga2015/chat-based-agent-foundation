/** 会話のキーボード操作。文字入力そのものは奪わない。 */
export type Shortcut = "new-thread" | "prev-thread" | "next-thread" | "stop" | "focus-composer";

export interface ShortcutKey {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  composing: boolean;
}

/** ヘルプに出す一覧。mod は ⌘ か Ctrl。キーは1つずつ分ける。 */
export function shortcutHelp(mod: string): { action: string; keys: string[] }[] {
  return [
    { action: "新しい会話", keys: [`${mod}⇧O`, `${mod}N`] },
    { action: "1つ新しい会話へ移動", keys: [`${mod}⇧↑`] },
    { action: "1つ古い会話へ移動", keys: [`${mod}⇧↓`] },
    { action: "メッセージ欄にカーソル", keys: [`${mod}⇧M`] },
    { action: "応答を止める", keys: ["Esc"] }
  ];
}

export function matchShortcut(event: ShortcutKey): Shortcut | null {
  if (event.repeat || event.composing || event.altKey) return null;
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (mod && event.shiftKey && (key === "o")) return "new-thread";
  if (mod && !event.shiftKey && key === "n") return "new-thread";
  if (mod && event.shiftKey && event.key === "ArrowUp") return "prev-thread";
  if (mod && event.shiftKey && event.key === "ArrowDown") return "next-thread";
  if (mod && event.shiftKey && key === "m") return "focus-composer";
  if (!mod && !event.shiftKey && event.key === "Escape") return "stop";
  return null;
}
