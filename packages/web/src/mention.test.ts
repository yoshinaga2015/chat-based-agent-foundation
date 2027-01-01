import { describe, expect, it } from "vitest";
import { mentionChoices, mentionQuery, mentionedBots, splitMentions, type MentionBot } from "./mention";

const bot = (id: string, name: string, status: MentionBot["status"] = "active"): MentionBot => ({ id, name, status, face: { shape: 1, color: "blue" } });
const bots = [bot("a", "整理役"), bot("b", "整理役2"), bot("c", "調べ 役"), bot("d", "休み", "paused")];

describe("@ の読み方", () => {
  it("書きかけの呼びかけを見つける。空白を挟んだあとと、メールアドレスは違う", () => {
    expect(mentionQuery("これを@整", 5)).toEqual({ from: 3, word: "整" });
    expect(mentionQuery("＠", 1)).toEqual({ from: 0, word: "" });
    expect(mentionQuery("@整理役 何から", 8)).toBeNull();
    expect(mentionQuery("me@example", 10)).toBeNull();
    expect(mentionQuery("@整理役", 2)).toEqual({ from: 0, word: "整" });
  });

  it("候補は、有効な Bot を先に出す", () => {
    expect(mentionChoices(bots, "").map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
    expect(mentionChoices([bots[3]!, bots[0]!], "").map((item) => item.id)).toEqual(["a", "d"]);
    expect(mentionChoices(bots, "整").map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("呼んだ Bot を、長い名前から読む。空白のある名前と、続けて書いた文も読める", () => {
    expect(mentionedBots("@整理役2と@調べ 役、どう？", bots)).toEqual(["b", "c"]);
    expect(mentionedBots("@整理役何から？ @整理役", bots)).toEqual(["a"]);
    expect(mentionedBots("@だれか a@整理役", bots)).toEqual([]);
  });

  it("同じ名前なら、選んだほう、なければ有効なほうにする", () => {
    const twins = [bot("x", "提案", "draft"), bot("y", "提案"), bot("z", "提案")];
    expect(mentionedBots("@提案 どう？", twins)).toEqual(["y"]);
    expect(mentionedBots("@提案 どう？", twins, ["z"])).toEqual(["z"]);
  });

  it("発言の中の呼びかけを分ける", () => {
    expect(splitMentions("@整理役 と@整理役2へ", ["整理役", "整理役2"])).toEqual([
      { text: "@整理役", mention: true }, { text: " と", mention: false }, { text: "@整理役2", mention: true }, { text: "へ", mention: false }
    ]);
  });
});
