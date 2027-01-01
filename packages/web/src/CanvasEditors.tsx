/** Canvas の上で直接書く欄。名前（Canvas、グループ）と、付箋の文。ほかを押すと、書いた文で確定する。 */
import { CANVAS_TEXT_MAX, CANVAS_TITLE_MAX } from "agent";
import { useLayoutEffect, useRef, useState, type FocusEvent } from "react";

/** 書いている付箋かグループ。text は今の書きかけで、確定するまで保存しない。was は、書き始めたときに見ていた文。 */
export interface CanvasWriting {
  id: string;
  kind: "text" | "section";
  was: string;
  text: string;
  /** 開いたときに、欄へ移る。保存できずに残した欄は、利用者のいる所を動かさない。 */
  focus: boolean;
  closed: boolean;
  /** 保存できなかったわけと、もう一度保存するボタンの名前。 */
  problem?: { message: string; retry: string };
}

/** ending でなければ、ほかのアプリへ移っただけ。保存はするが、欄は開けておく。 */
export type WritingSave = (writing: CanvasWriting, ending: boolean, tall?: number) => void;

/** ウィンドウを離れただけなら、欄は選ばれたままになる。 */
const leftWindow = (event: FocusEvent<HTMLElement>): boolean => document.activeElement === event.currentTarget;

/** 名前の欄。Enter で確定し、Esc でやめる。 */
export function NameField(props: { label: string; initial: string; focus?: boolean; className?: string; onInput?: (text: string) => void; onDone: (text: string | null) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [text, setText] = useState(props.initial);
  const { focus = true } = props;
  useLayoutEffect(() => {
    if (!focus) return;
    // 盤面の外にある欄へ移っても、盤面をずらさない。見える所へは盤面が動かす。
    box.current?.focus({ preventScroll: true });
    box.current?.select();
  }, [focus]);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(value);
  };
  return (
    <input
      ref={box}
      aria-label={props.label}
      className={`nodrag nopan rounded-md border-0 bg-kumo-base px-2 font-medium text-kumo-default outline-none ring-2 ring-kumo-brand select-text ${props.className ?? ""}`}
      value={text}
      maxLength={CANVAS_TITLE_MAX}
      onChange={(event) => {
        setText(event.target.value);
        props.onInput?.(event.target.value);
      }}
      onBlur={(event) => {
        if (!leftWindow(event)) finish(text);
      }}
      onKeyDown={(event) => {
        // 変換を確定する Enter と、変換をやめる Esc では、欄を閉じない。
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        } else if (event.key === "Enter") {
          event.preventDefault();
          finish(text);
        }
      }}
    />
  );
}

/** 盤面に出す字の大きさで、全部見える高さ。指の画面の欄は、字が大きい（16px 未満だと iOS が画面を拡大する）ので、そのままでは測れない。 */
function tallOf(field: HTMLTextAreaElement): number {
  const { height, fontSize } = field.style;
  field.style.height = "";
  field.style.fontSize = "var(--text-sm)";
  const tall = field.scrollHeight;
  Object.assign(field.style, { height, fontSize });
  return tall;
}

/** 付箋の欄。書いた分だけ下へ伸びる。Esc か Cmd+Enter でも確定する。 */
export function NoteField(props: { writing: CanvasWriting; /** いちばん低いときの高さ。 */ floor?: number; className: string; onSave: WritingSave }) {
  const { writing } = props;
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(writing.text);
  useLayoutEffect(() => {
    const field = box.current;
    if (!field || !writing.focus) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [writing]);
  useLayoutEffect(() => {
    const field = box.current;
    if (!field) return;
    field.style.height = "";
    if (field.scrollHeight > field.clientHeight) field.style.height = `${field.scrollHeight}px`;
  }, [text]);
  return (
    <textarea
      ref={box}
      aria-label="付箋の文"
      className={`nodrag nopan nowheel block w-full resize-none border-0 bg-transparent text-kumo-default outline-none select-text ${props.className}`}
      style={{ minHeight: props.floor }}
      value={text}
      maxLength={CANVAS_TEXT_MAX}
      onChange={(event) => {
        setText(event.target.value);
        writing.text = event.target.value;
      }}
      onBlur={(event) => props.onSave(writing, !leftWindow(event), tallOf(event.currentTarget))}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Escape" && !(event.key === "Enter" && (event.metaKey || event.ctrlKey))) return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
    />
  );
}
