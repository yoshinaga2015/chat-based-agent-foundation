import { describe, expect, it } from "vitest";
import { matchShortcut, shortcutHelp, stepOwnLine, type ShortcutKey } from "./shortcuts";

function key(partial: Partial<ShortcutKey> & Pick<ShortcutKey, "key">): ShortcutKey {
  return {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    composing: false,
    ...partial
  };
}

describe("会話のショートカット", () => {
  it("新しい会話は Command+Shift+O と Command+N", () => {
    expect(matchShortcut(key({ key: "o", metaKey: true, shiftKey: true }))).toBe("new-thread");
    expect(matchShortcut(key({ key: "O", ctrlKey: true, shiftKey: true }))).toBe("new-thread");
    expect(matchShortcut(key({ key: "n", metaKey: true }))).toBe("new-thread");
    expect(matchShortcut(key({ key: "n", ctrlKey: true }))).toBe("new-thread");
  });

  it("前後の会話と、入力欄への復帰", () => {
    expect(matchShortcut(key({ key: "ArrowUp", metaKey: true, shiftKey: true }))).toBe("prev-thread");
    expect(matchShortcut(key({ key: "ArrowDown", ctrlKey: true, shiftKey: true }))).toBe("next-thread");
    expect(matchShortcut(key({ key: "m", metaKey: true, shiftKey: true }))).toBe("focus-composer");
    expect(matchShortcut(key({ key: "k", metaKey: true, shiftKey: true }))).toBeNull();
  });

  it("ヘルプの一覧は、割り当てた操作と一致する", () => {
    const rows = shortcutHelp("⌘");
    expect(rows.map((row) => row.action)).toEqual([
      "新しい会話",
      "1つ新しい会話へ移動",
      "1つ古い会話へ移動",
      "メッセージ欄にカーソル",
      "1つ前の自分の発言へ移動",
      "1つ後の自分の発言へ移動",
      "応答を止める"
    ]);
    expect(rows[0]?.keys).toEqual(["⌘⇧O", "⌘N"]);
    expect(rows.at(-1)?.keys).toEqual(["Esc"]);
  });

  it("↑ で自分の発言を新しい順にさかのぼり、↓ と Esc でメッセージ欄へ戻る", () => {
    expect([stepOwnLine("ArrowUp", 3, 3), stepOwnLine("ArrowUp", 2, 3), stepOwnLine("ArrowUp", 0, 3)]).toEqual([2, 1, 0]);
    expect([stepOwnLine("ArrowDown", 1, 3), stepOwnLine("ArrowDown", 2, 3), stepOwnLine("Escape", 0, 3)]).toEqual([2, 3, 3]);
    // メッセージ欄の ↓ と Esc、発言のない会話の ↑ は、ふつうのキーのまま。
    expect([stepOwnLine("ArrowDown", 3, 3), stepOwnLine("Escape", 3, 3), stepOwnLine("ArrowUp", 0, 0), stepOwnLine("a", 1, 3)]).toEqual([null, null, null, null]);
  });

  it("Escape は停止。変換中、リピート、Alt 付きは無視する", () => {
    expect(matchShortcut(key({ key: "Escape" }))).toBe("stop");
    expect(matchShortcut(key({ key: "n", metaKey: true, composing: true }))).toBeNull();
    expect(matchShortcut(key({ key: "n", metaKey: true, repeat: true }))).toBeNull();
    expect(matchShortcut(key({ key: "n", metaKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(key({ key: "o" }))).toBeNull();
  });
});
