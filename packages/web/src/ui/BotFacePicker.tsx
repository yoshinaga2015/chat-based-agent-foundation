/** Bot の顔を選ぶ。形は今の色で、色は今の形で見せ、選んだ結果がそのまま見えるようにする。 */
import { BOT_COLORS, BOT_COLOR_LABEL, type BotFace as BotFaceConfig } from "agent";
import { useId, type ReactNode } from "react";
import { BOT_SHAPES } from "../botShapes";
import { BotFace } from "./BotFace";

export function BotFacePicker(props: { value: BotFaceConfig; onChange: (face: BotFaceConfig) => void }) {
  const { value, onChange } = props;
  return (
    <div className="flex flex-col gap-3">
      <Row
        legend="形"
        options={BOT_SHAPES.map((shape, index) => ({ key: String(index + 1), label: shape.label, face: { ...value, shape: index + 1 } }))}
        selected={String(value.shape)}
        onPick={onChange}
      />
      <Row
        legend="色"
        options={BOT_COLORS.map((color) => ({ key: color, label: BOT_COLOR_LABEL[color], face: { ...value, color } }))}
        selected={value.color}
        onPick={onChange}
      />
    </div>
  );
}

function Row(props: { legend: string; options: { key: string; label: string; face: BotFaceConfig }[]; selected: string; onPick: (face: BotFaceConfig) => void }): ReactNode {
  const name = useId();
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-2 p-0 text-sm font-medium text-kumo-default">{props.legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {props.options.map((option) => (
          <label
            key={option.key}
            title={option.label}
            className="flex size-11 cursor-pointer items-center justify-center rounded-lg ring ring-transparent hover:bg-kumo-tint has-checked:bg-kumo-tint has-checked:ring-kumo-line has-focus-visible:ring-2 has-focus-visible:ring-kumo-brand"
          >
            <input type="radio" name={name} value={option.key} aria-label={option.label} checked={option.key === props.selected} onChange={() => props.onPick(option.face)} className="sr-only" />
            <BotFace face={option.face} size={32} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
