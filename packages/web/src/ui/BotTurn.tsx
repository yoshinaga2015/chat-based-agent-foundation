/** Bot に聞いたことへの答え。届いた順に出し、2体以上の答えがそろえば、まとめを続ける。チャットと、Bot 同士の会話で使う。 */
import type { RoomPerson } from "agent";
import type { ReactNode } from "react";
import type { RoomAskView, RoomTurnView } from "../bots";
import { ChatMarkdown } from "../ChatMarkdown";
import { yenText } from "../UnattendedCostPage";
import { BotFace, type BotMood } from "./BotFace";

const END_NOTE: Record<RoomTurnView["end"], string> = {
  done: "",
  timeout: "時間がかかりすぎたため、答えがそろわないまま終えました。",
  budget: "この話に使える費用の上限に届いたため、途中で終えました。",
  // 止めたことは、答えなかった Bot の所に出る。
  stopped: ""
};

export const person = (people: readonly RoomPerson[], id: string): RoomPerson => people.find((item) => item.id === id) ?? { id, name: "消した Bot", face: { shape: 1, color: "blue" } };

export function TurnAnswers(props: { turn: RoomTurnView; people: readonly RoomPerson[] }) {
  const { turn, people } = props;
  const roots = turn.asks.filter((ask) => ask.by === null);
  const note = END_NOTE[turn.end];
  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm">
      <ul className="m-0 flex list-none flex-col gap-5 p-0">
        {roots.map((ask) => <Answer key={ask.id} ask={ask} turn={turn} people={people} />)}
      </ul>
      {turn.summary ? (
        <div className="min-w-0 rounded-lg p-3 ring ring-kumo-line">
          <h3 className="m-0 mb-1 text-xs font-medium text-kumo-subtle">まとめ</h3>
          <ChatMarkdown text={turn.summary} />
        </div>
      ) : turn.closing && roots.length > 1 ? <p role="status" className="fudo-status-shimmer m-0">まとめています…</p> : null}
      {!turn.open && (note || turn.yen > 0) ? <p className="m-0 text-xs text-kumo-subtle tabular-nums">{[note, turn.yen > 0 ? yenText(turn.yen) : ""].filter(Boolean).join(" ")}</p> : null}
    </div>
  );
}

function Answer(props: { ask: RoomAskView; turn: RoomTurnView; people: readonly RoomPerson[] }): ReactNode {
  const { ask, turn, people } = props;
  const who = person(people, ask.bot);
  const nested = turn.asks.filter((item) => item.by === ask.id);
  const { answer } = ask;
  /** 本文に書いてある出典は、重ねて出さない。 */
  const sources = answer?.sources.filter((url) => !answer.text.includes(url.replace(/\/$/, ""))) ?? [];
  const mood: BotMood = ask.state === "sent" || ask.state === "queued" ? "working" : answer?.kind === "absent" ? "asleep" : "awake";
  return (
    <li className="flex min-w-0 items-start gap-2.5">
      <BotFace face={who.face} mood={mood} size={28} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">{who.name}</span>
        {answer ? (
          answer.kind === "reply" ? <div className="min-w-0 break-words"><ChatMarkdown text={answer.text} /></div> : <p className="m-0 break-words text-kumo-subtle">{answer.kind === "decline" ? `担当ではありません。${answer.text}` : answer.text}</p>
        ) : (
          <p role="status" className="fudo-status-shimmer m-0">{ask.state === "waiting" ? `${nested.map((item) => person(people, item.bot).name).join("、")} に聞いています…` : ask.held ? "順番を待っています…" : ask.looked ? "調べています…" : "考えています…"}</p>
        )}
        {sources.length > 0 ? (
          <ul aria-label="開いたページ" className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs">
            {sources.map((url) => <li key={url} className="truncate"><a href={url} target="_blank" rel="noreferrer" className="text-kumo-link">{url}</a></li>)}
          </ul>
        ) : null}
        {nested.length > 0 ? (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-kumo-subtle">{nested.map((item) => person(people, item.bot).name).join("、")} とのやり取り</summary>
            <p className="mt-2 mb-3 whitespace-pre-wrap break-words text-kumo-subtle">{nested[0]!.text}</p>
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {nested.map((item) => <Answer key={item.id} ask={item} turn={turn} people={people} />)}
            </ul>
          </details>
        ) : null}
      </div>
    </li>
  );
}
