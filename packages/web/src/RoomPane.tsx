/** Bot との会話。何体かに一度に話しかけ、まとめ、それぞれの答え、Bot 同士のやり取りの順に見せる。 */
import { Banner, Button, DropdownMenu, InputArea, Loader, Text } from "@cloudflare/kumo";
import { ArrowLeftIcon, DotsThreeIcon, StopIcon, TrashIcon } from "@phosphor-icons/react";
import { ROOM_BOTS_MAX, type RoomPerson } from "agent";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChatMarkdown } from "./ChatMarkdown";
import { botActions, getRoom, type BotsResult, type BotsView, type BotView, type RoomAskView, type RoomTurnView, type RoomView } from "./bots";
import { clockText, dayLabel } from "./chatTime";
import { BotFace, Faces, type BotMood } from "./ui/BotFace";
import { yenText } from "./UnattendedCostPage";

const POLL_MS = 2500;
const MISS_MAX = 8;

type Act = (request: Promise<BotsResult>, after?: (view: BotsView) => void) => Promise<boolean>;

const END_NOTE: Record<RoomTurnView["end"], string> = {
  done: "",
  timeout: "時間がかかりすぎたため、答えがそろわないまま終えました。",
  budget: "この話に使える費用の上限に届いたため、途中で終えました。",
  stopped: "止めました。"
};

export function RoomPane(props: {
  /** null は、これから始める会話。 */
  roomId: string | null;
  /** 始めるときに選んでおく Bot。 */
  startWith: readonly string[];
  bots: readonly BotView[];
  /** 一覧の要約。変わったら読み直す。 */
  stamp: string;
  act: Act;
  onOpened: (roomId: string) => void;
  onBack: () => void;
}) {
  const { roomId, act } = props;
  const [room, setRoom] = useState<RoomView | null>(null);
  /** まだできていない会話を読みに行った回数。 */
  const [misses, setMisses] = useState(0);
  const missing = misses >= MISS_MAX;
  const open = room?.turns.some((turn) => turn.open) ?? false;
  const lastRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!roomId) return;
    let stale = false;
    const load = () => getRoom(roomId).then((next) => {
      if (stale) return;
      setRoom(next);
      setMisses((count) => (next === null ? count + 1 : 0));
    }).catch(() => undefined);
    void load();
    // チャットから聞いた直後は、部屋がまだできていないことがある。
    if (room ? !open : missing) return () => { stale = true; };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      stale = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, props.stamp, open, missing, room === null]);

  // 新しい話が始まったときと、答えがそろってまとめが出たときに、その話の初めへ送る。
  const mark = `${room?.turns.length ?? 0}-${open}`;
  useEffect(() => {
    lastRef.current?.scrollIntoView({ block: "start" });
  }, [mark]);

  const active = props.bots.filter((bot) => bot.status === "active");
  const people: RoomPerson[] = roomId ? room?.members ?? [] : active.map((bot) => ({ id: bot.id, name: bot.config.name, face: bot.config.face }));
  const lastTo = room?.turns.filter((turn) => turn.from.kind !== "bot").at(-1)?.asks.filter((ask) => ask.by === null).map((ask) => ask.bot);

  return (
    <section aria-label={roomId ? "Bot との会話" : "話しかける"} className="flex min-w-0 flex-1 flex-col gap-4 p-0.5 sm:min-h-0">
      <div className="flex items-center gap-2">
        <Button size="sm" shape="square" variant="ghost" type="button" aria-label="一覧へ戻る" title="一覧へ戻る" className="sm:hidden" onClick={props.onBack}>
          <ArrowLeftIcon size={16} aria-hidden />
        </Button>
        {roomId ? <Faces people={people} size={28} /> : null}
        <Text variant="heading" as="h2" DANGEROUS_className="min-w-0 flex-1 truncate">{roomId ? people.map((person) => person.name).join("、") : "話しかける"}</Text>
        {open && roomId ? (
          <Button size="sm" variant="secondary" type="button" onClick={() => void act(botActions.stopRoom(roomId))}>
            <StopIcon size={14} weight="fill" aria-hidden />
            止める
          </Button>
        ) : null}
        {roomId && room ? (
          <DropdownMenu>
            <DropdownMenu.Trigger render={<Button size="sm" shape="square" variant="ghost" type="button" aria-label="ほかの操作" title="ほかの操作"><DotsThreeIcon size={16} aria-hidden /></Button>} />
            <DropdownMenu.Content>
              <DropdownMenu.Item
                icon={TrashIcon}
                variant="danger"
                onClick={() => {
                  if (window.confirm("この会話を消します。やり取りは戻せません。")) void act(botActions.removeRoom(roomId), props.onBack);
                }}
              >
                会話を消す
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        ) : null}
      </div>
      {roomId ? (
        <div className="flex min-w-0 flex-col gap-8 p-0.5 sm:min-h-0 sm:flex-1 sm:overflow-y-auto">
          {room ? room.turns.map((turn, index) => <div key={turn.id} ref={index === room.turns.length - 1 ? lastRef : undefined} className="scroll-mt-1"><Turn turn={turn} people={room.people} /></div>) : missing ? <Text variant="secondary" size="sm" as="p">まだやり取りがありません</Text> : <div role="status"><Loader /><span className="sr-only">読み込み中</span></div>}
        </div>
      ) : null}
      {roomId && !room ? null : (
        <RoomComposer
          key={roomId ?? "new"}
          roomId={roomId}
          people={people}
          activeIds={active.map((bot) => bot.id)}
          initial={roomId ? (lastTo && lastTo.length > 0 ? lastTo : people.map((person) => person.id)) : props.startWith}
          act={act}
          onOpened={props.onOpened}
        />
      )}
    </section>
  );
}

/** 何体かを選んで話しかける欄。about は、Canvas で選んだ項目。 */
export function RoomComposer(props: { roomId: string | null; people: readonly RoomPerson[]; activeIds: readonly string[]; initial: readonly string[]; about?: { canvas: string; items: string[] }; act: Act; onOpened: (roomId: string) => void }) {
  const [to, setTo] = useState<readonly string[]>(() => props.initial.filter((id) => props.activeIds.includes(id)).slice(0, ROOM_BOTS_MAX));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = to.filter((id) => props.activeIds.includes(id));
  const ready = text.trim() !== "" && !busy && (chosen.length > 0 || props.roomId !== null);

  async function send() {
    if (!ready) return;
    setBusy(true);
    const ok = await props.act(botActions.say(props.roomId, chosen, text.trim(), props.about), (view) => {
      if (view.room) props.onOpened(view.room);
    });
    if (ok) setText("");
    setBusy(false);
  }

  return (
    <form
      className="sticky bottom-0 flex shrink-0 flex-col gap-3 bg-kumo-base pb-1 sm:static"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="sr-only">話しかける Bot</legend>
        <div className="flex flex-wrap gap-1.5 p-0.5">
          {props.people.map((person) => {
            const awake = props.activeIds.includes(person.id);
            const on = chosen.includes(person.id);
            return (
              <label
                key={person.id}
                title={awake ? undefined : "止まっているので、答えられません"}
                className={`flex max-w-full items-center gap-1.5 rounded-full py-1 pr-3 pl-1.5 text-sm ring has-focus-visible:ring-2 has-focus-visible:ring-kumo-brand ${awake ? "cursor-pointer" : "opacity-50"} ${on ? "bg-kumo-tint text-kumo-default ring-kumo-interact" : "text-kumo-subtle ring-kumo-line hover:bg-kumo-tint"}`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  disabled={!awake || (!on && chosen.length >= ROOM_BOTS_MAX)}
                  onChange={() => setTo(on ? chosen.filter((id) => id !== person.id) : [...chosen, person.id])}
                />
                <BotFace face={person.face} mood={awake ? "awake" : "asleep"} size={22} />
                <span className="truncate">{person.name}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <InputArea
            aria-label="話しかける言葉"
            placeholder={chosen.length > 0 || props.roomId === null ? "メッセージ" : "Bot を選ばずに送ると、これまでのやり取りだけから答えます"}
            autoResize
            minRows={2}
            maxRows={8}
            maxLength={2000}
            value={text}
            onValueChange={setText}
            onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void send();
            }}
          />
        </div>
        <Button size="sm" variant="primary" type="submit" disabled={!ready}>{busy ? "送っています" : "送る"}</Button>
      </div>
    </form>
  );
}

const person = (people: readonly RoomPerson[], id: string): RoomPerson => people.find((item) => item.id === id) ?? { id, name: "消した Bot", face: { shape: 1, color: "blue" } };

function Turn(props: { turn: RoomTurnView; people: readonly RoomPerson[] }) {
  const { turn, people } = props;
  const roots = turn.asks.filter((ask) => ask.by === null);
  const from = turn.from.kind === "bot" ? person(people, turn.from.id) : null;
  const names = roots.map((ask) => person(people, ask.bot).name).join("、");
  const note = END_NOTE[turn.end];
  return (
    <article className="flex min-w-0 flex-col gap-4 text-sm">
      <div className={`flex min-w-0 flex-col gap-1 ${from ? "items-start" : "items-end"}`}>
        <span className="flex max-w-full items-center gap-1.5 text-xs text-kumo-subtle tabular-nums">
          {from ? <BotFace face={from.face} size={20} /> : null}
          <span className="min-w-0 truncate">{[from ? `${from.name} → ${names}` : names ? `${names} へ` : "", turn.from.kind === "chat" ? "チャットから" : "", `${dayLabel(turn.at, Date.now())} ${clockText(turn.at)}`].filter(Boolean).join("・")}</span>
        </span>
        <p className={`m-0 max-w-[36rem] rounded-2xl px-3.5 py-2.5 whitespace-pre-wrap break-words ${from ? "bg-kumo-tint" : "bg-fudo-chat-mine"}`}>{turn.text}</p>
      </div>
      {turn.summary ? (
        <div className="min-w-0 rounded-lg p-3 ring ring-kumo-line">
          {roots.length > 0 ? <h3 className="m-0 mb-1 text-xs font-medium text-kumo-subtle">まとめ</h3> : null}
          <ChatMarkdown text={turn.summary} />
        </div>
      ) : turn.closing && (roots.length === 0 || roots.length > 1) ? (
        <p role="status" className="fudo-status-shimmer m-0">{roots.length === 0 ? "答えています…" : "まとめています…"}</p>
      ) : null}
      {roots.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-5 p-0">
          {roots.map((ask) => <Answer key={ask.id} ask={ask} turn={turn} people={people} />)}
        </ul>
      ) : null}
      {!turn.open && (note || turn.yen > 0) ? <p className="m-0 text-xs text-kumo-subtle tabular-nums">{[note, turn.yen > 0 ? yenText(turn.yen) : ""].filter(Boolean).join(" ")}</p> : null}
    </article>
  );
}

function Answer(props: { ask: RoomAskView; turn: RoomTurnView; people: readonly RoomPerson[] }): ReactNode {
  const { ask, turn, people } = props;
  const who = person(people, ask.bot);
  const nested = turn.asks.filter((item) => item.by === ask.id);
  const { answer } = ask;
  /** 本文に書いてある出典は、重ねて出さない。 */
  const sources = answer?.sources.filter((url) => !answer.text.includes(url.replace(/\/$/, ""))) ?? [];
  const mood: BotMood = ask.state === "sent" ? "working" : answer?.kind === "absent" ? "asleep" : "awake";
  return (
    <li className="flex min-w-0 items-start gap-2.5">
      <BotFace face={who.face} mood={mood} size={28} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">{who.name}</span>
        {answer ? (
          answer.kind === "reply" ? <div className="min-w-0 break-words"><ChatMarkdown text={answer.text} /></div> : <p className="m-0 break-words text-kumo-subtle">{answer.kind === "decline" ? `担当ではありません。${answer.text}` : answer.text}</p>
        ) : (
          <p role="status" className="fudo-status-shimmer m-0">{ask.state === "waiting" ? `${nested.map((item) => person(people, item.bot).name).join("、")} に聞いています…` : "考えています…"}</p>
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
