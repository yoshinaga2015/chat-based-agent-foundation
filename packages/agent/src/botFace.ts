/** Bot の顔。形と色だけを決める。形の絵は画面が持つ（web/botShapes.ts）。 */

export const BOT_COLORS = ["blue", "green", "ochre", "brick", "teal", "plum"] as const;
export type BotColor = (typeof BOT_COLORS)[number];

export const BOT_COLOR_LABEL: Readonly<Record<BotColor, string>> = {
  blue: "青",
  green: "緑",
  ochre: "黄土",
  brick: "れんが",
  teal: "青緑",
  plum: "紫"
};

export const BOT_SHAPE_COUNT = 6;

export interface BotFace {
  /** 1 から BOT_SHAPE_COUNT まで。 */
  shape: number;
  color: BotColor;
}

export const DEFAULT_BOT_FACE: BotFace = { shape: 1, color: "blue" };

const isShape = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= BOT_SHAPE_COUNT;
const isColor = (value: unknown): value is BotColor => (BOT_COLORS as readonly unknown[]).includes(value);

/** 書かれた所だけを変える。読めない値があれば null。 */
export function mergeBotFace(raw: unknown, base: BotFace): BotFace | null {
  if (raw === undefined || raw === null) return base;
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const { shape = base.shape, color = base.color } = raw as { shape?: unknown; color?: unknown };
  return isShape(shape) && isColor(color) ? { shape, color } : null;
}

/** 保存から読んだ顔。顔を決める前に作った Bot にも、いつも同じ顔を付ける。 */
export function readBotFace(raw: unknown, id: string): BotFace {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.codePointAt(0)!) % 9973;
  const own: BotFace = { shape: (sum % BOT_SHAPE_COUNT) + 1, color: BOT_COLORS[Math.floor(sum / BOT_SHAPE_COUNT) % BOT_COLORS.length]! };
  return mergeBotFace(raw, own) ?? own;
}

/** 新しい Bot の顔。形も色も、いまの Bot に少ないものから選ぶ。 */
export function nextBotFace(used: readonly BotFace[]): BotFace {
  const least = <T>(choices: readonly T[], of: (face: BotFace) => T): T => {
    const count = (choice: T) => used.filter((face) => of(face) === choice).length;
    return choices.reduce((best, choice) => (count(choice) < count(best) ? choice : best));
  };
  return { shape: least(Array.from({ length: BOT_SHAPE_COUNT }, (_, index) => index + 1), (face) => face.shape), color: least(BOT_COLORS, (face) => face.color) };
}
