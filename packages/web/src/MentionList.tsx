/** チャットの入力欄で @ を打ったときに出す、Bot の候補。 */
import { BOT_STATUS_LABEL } from "agent";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { mentionChoices, mentionQuery, type MentionBot } from "./mention";
import { BotFace } from "./ui/BotFace";

interface Mention {
  /** 候補。出していなければ空。 */
  choices: MentionBot[];
  /** 今の候補の番号。 */
  at: number;
  listId: string;
  /** 入力欄に付ける属性と、書いている所の見張り。 */
  field: Record<string, unknown>;
  pick: (bot: MentionBot) => void;
  hover: (index: number) => void;
  /** 候補の操作に使ったキーなら true。 */
  onKey: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

export function useMention(props: { bots: readonly MentionBot[]; draft: string; onDraft: (text: string) => void; onPick: (id: string) => void; box: RefObject<HTMLElement | null> }): Mention {
  const { bots, draft, box } = props;
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  /** Esc で閉じた呼びかけの位置。続きを打っても、同じ所では出し直さない。 */
  const [closed, setClosed] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  /** 候補を入れたあとに、書く所を戻す位置。 */
  const back = useRef<number | null>(null);
  const query = focused ? mentionQuery(draft, Math.min(caret, draft.length)) : null;
  const choices = query && query.from !== closed ? mentionChoices(bots, query.word) : [];
  const index = Math.min(at, Math.max(0, choices.filter((bot) => bot.status === "active").length - 1));

  useEffect(() => setAt(0), [query?.from, query?.word]);
  useEffect(() => {
    if (query === null) setClosed(null);
  }, [query === null]);
  useEffect(() => {
    if (back.current === null) return;
    const field = box.current?.querySelector("textarea");
    field?.focus();
    field?.setSelectionRange(back.current, back.current);
    setCaret(back.current);
    back.current = null;
  }, [draft, box]);

  const pick = (bot: MentionBot) => {
    if (!query || bot.status !== "active") return;
    const name = `@${bot.name} `;
    back.current = query.from + name.length;
    props.onPick(bot.id);
    props.onDraft(`${draft.slice(0, query.from)}${name}${draft.slice(query.from + 1 + query.word.length).replace(/^ /, "")}`);
  };
  const look = (event: { currentTarget: HTMLTextAreaElement }) => setCaret(event.currentTarget.selectionStart);
  const ready = choices.filter((bot) => bot.status === "active").length;
  return {
    choices,
    at: index,
    listId,
    hover: setAt,
    pick,
    field: {
      onSelect: look,
      onInput: look,
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
      ...(choices.length > 0 ? { "aria-controls": listId, "aria-expanded": true, "aria-autocomplete": "list", ...(ready > 0 ? { "aria-activedescendant": `${listId}-${index}` } : {}) } : {})
    },
    onKey(event) {
      // 変換を選ぶ矢印と、変換を確定する Enter は、候補の操作にしない。
      if (choices.length === 0 || event.nativeEvent.isComposing) return false;
      if (event.key === "Escape") setClosed(query!.from);
      else if (ready === 0) return false;
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") setAt((index + (event.key === "ArrowDown" ? 1 : ready - 1)) % ready);
      else if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") pick(choices[index]!);
      else return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
  };
}

export function MentionList(props: { mention: Mention }) {
  const { choices, at, listId, pick, hover } = props.mention;
  if (choices.length === 0) return null;
  return (
    <ul id={listId} role="listbox" aria-label="Bot" className="absolute bottom-full left-0 z-20 m-0 mb-2 flex max-h-64 w-72 max-w-full list-none flex-col gap-0.5 overflow-y-auto rounded-xl bg-kumo-base p-1.5 shadow-lg ring ring-kumo-line">
      {choices.map((bot, index) => {
        const active = bot.status === "active";
        return (
          <li
            key={bot.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={active && index === at}
            aria-disabled={!active}
            className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm ${active ? `cursor-pointer ${index === at ? "bg-kumo-tint" : ""}` : "opacity-60"}`}
            // 入力欄から離れた扱いにしない。離れると、押す前に候補が消える。
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => active && hover(index)}
            onClick={() => pick(bot)}
          >
            <BotFace face={bot.face} mood={active ? "awake" : "asleep"} size={22} />
            <span className="min-w-0 flex-1 truncate">{bot.name}</span>
            {active ? null : <span className="shrink-0 text-xs text-kumo-subtle">{BOT_STATUS_LABEL[bot.status]}</span>}
          </li>
        );
      })}
    </ul>
  );
}
