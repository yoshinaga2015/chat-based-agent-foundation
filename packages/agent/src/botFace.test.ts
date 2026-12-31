import { describe, expect, it } from "vitest";
import { BOT_COLORS, BOT_SHAPE_COUNT, nextBotFace, readBotFace, type BotFace } from "./botFace";
import { botConfigInput, readBotConfig } from "./bots";

const now = Date.parse("2026-12-31T00:00:00Z");

describe("Bot の顔", () => {
  it("6体までは、形も色も重ならない", () => {
    const faces: BotFace[] = [];
    for (let made = 0; made < 6; made += 1) faces.push(nextBotFace(faces));
    expect(new Set(faces.map((face) => face.shape)).size).toBe(BOT_SHAPE_COUNT);
    expect(new Set(faces.map((face) => face.color)).size).toBe(BOT_COLORS.length);
  });

  it("顔のない古い設定も、壊れた顔も読めて、いつも同じ顔になる", () => {
    const old = { name: "見張り", purpose: "更新を見る" };
    const face = readBotConfig(old, "bot-1")!.face;
    expect(readBotConfig(old, "bot-1")!.face).toEqual(face);
    expect(readBotConfig({ ...old, face: { shape: 99, color: "pink" } }, "bot-1")!.face).toEqual(face);
    expect(readBotFace({ shape: 3, color: "teal" }, "bot-1")).toEqual({ shape: 3, color: "teal" });
  });

  it("色だけを書けば、形は今のまま。無い色は断る", () => {
    const base = botConfigInput({ name: "見張り", purpose: "更新を見る", face: { shape: 4, color: "blue" } }, now);
    if (!base.ok) throw new Error(base.constraint);
    expect(botConfigInput({ face: { color: "green" } }, now, base.config)).toMatchObject({ ok: true, config: { face: { shape: 4, color: "green" } } });
    expect(botConfigInput({ face: { color: "pink" } }, now, base.config)).toMatchObject({ ok: false, field: "face" });
  });
});
