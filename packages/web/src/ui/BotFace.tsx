/** Bot の顔。形と色で誰かを、目で今の様子を見せる。文字の名前と様子は、いつも横にあるので、読み上げには出さない。 */
import type { BotColor, BotFace as BotFaceConfig, RoomPerson } from "agent";
import { BOT_ICON, BOT_SHAPES } from "../botShapes";

/** awake は待っている、working は動いている、asking は持ち主を待っている、asleep は動かない。 */
export type BotMood = "awake" | "working" | "asking" | "asleep";

const FILL: Record<BotColor, string> = {
  blue: "light-dark(oklch(46% 0.09 262), oklch(56% 0.09 262))",
  green: "light-dark(oklch(50% 0.075 145), oklch(58% 0.075 145))",
  ochre: "light-dark(oklch(60% 0.1 75), oklch(64% 0.095 75))",
  brick: "light-dark(oklch(53% 0.1 38), oklch(60% 0.1 38))",
  teal: "light-dark(oklch(51% 0.07 205), oklch(59% 0.07 205))",
  plum: "light-dark(oklch(48% 0.08 335), oklch(58% 0.08 335))"
};
const EYE = "oklch(97% 0.008 85)";

export function BotFace(props: { face: BotFaceConfig; mood?: BotMood; size?: number; className?: string }) {
  const mood = props.mood ?? "awake";
  const size = props.size ?? 28;
  const shape = BOT_SHAPES[props.face.shape - 1] ?? BOT_SHAPES[0]!;
  const { x, y } = shape.eyes;
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" className={`shrink-0 ${props.className ?? ""}`} aria-hidden>
      <path d={shape.path} fill={FILL[props.face.color]} opacity={mood === "asleep" ? 0.5 : 1} />
      <g fill={EYE} className={mood === "working" ? "fudo-bot-eyes" : undefined}>
        {[x - 21, x + 21].map((cx) =>
          mood === "asking" ? <circle key={cx} cx={cx} cy={y} r="16" />
            : mood === "asleep" ? <rect key={cx} x={cx - 15} y={y + 4} width="30" height="12" rx="6" />
              : <rect key={cx} x={cx - 9} y={y - 23} width="18" height="46" rx="9" />
        )}
      </g>
    </svg>
  );
}

/** 何体かの顔を重ねて出す。 */
export function Faces(props: { people: readonly RoomPerson[]; size: number }) {
  const shown = props.people.slice(0, 3);
  return (
    <span className="flex shrink-0 items-center" aria-hidden>
      {shown.map((person, index) => <BotFace key={person.id} face={person.face} size={props.size} className={index > 0 ? "-ml-2" : ""} />)}
      {props.people.length > shown.length ? <span className="ml-0.5 text-xs text-kumo-subtle tabular-nums">+{props.people.length - shown.length}</span> : null}
    </span>
  );
}

/** Bot の画面の入口のアイコン。 */
export function BotIcon(props: { size: number }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={BOT_ICON.outline} />
      <path d={BOT_ICON.eyes} />
    </svg>
  );
}
