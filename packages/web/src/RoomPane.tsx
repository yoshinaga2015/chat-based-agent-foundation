/** Bot 同士のやり取りを読む所。持ち主が聞くのはチャットから（@ を付ける）なので、ここには書く欄を置かない。 */
import { Button, DropdownMenu, Loader, Text } from "@cloudflare/kumo";
import { ArrowLeftIcon, DotsThreeIcon, StopIcon, TrashIcon } from "@phosphor-icons/react";
import type { RoomPerson } from "agent";
import { useEffect, useRef, useState } from "react";
import { botActions, getRoom, type BotsResult, type BotsView, type RoomTurnView, type RoomView } from "./bots";
import { clockText, dayLabel } from "./chatTime";
import { BotFace, Faces } from "./ui/BotFace";
import { TurnAnswers, person } from "./ui/BotTurn";

const POLL_MS = 2500;

type Act = (request: Promise<BotsResult>, after?: (view: BotsView) => void) => Promise<boolean>;

export function RoomPane(props: {
  roomId: string;
  /** 一覧の要約。変わったら読み直す。 */
  stamp: string;
  act: Act;
  onBack: () => void;
}) {
  const { roomId, act } = props;
  const [room, setRoom] = useState<RoomView | null>(null);
  const [missing, setMissing] = useState(false);
  const open = room?.turns.some((turn) => turn.open) ?? false;
  const lastRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    const load = () => getRoom(roomId).then((next) => {
      if (stale) return;
      setRoom(next);
      setMissing(next === null);
    }).catch(() => undefined);
    void load();
    if (!open) return () => { stale = true; };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      stale = true;
      window.clearInterval(timer);
    };
  }, [roomId, props.stamp, open]);

  // 新しい話が始まったときと、答えがそろったときに、その話の初めへ送る。
  const mark = `${room?.turns.length ?? 0}-${open}`;
  useEffect(() => {
    lastRef.current?.scrollIntoView({ block: "start" });
  }, [mark]);

  const people: RoomPerson[] = room?.members ?? [];
  return (
    <section aria-label="Bot 同士の会話" className="flex min-w-0 flex-1 flex-col gap-4 p-0.5 sm:min-h-0">
      <div className="flex items-center gap-2">
        <Button size="sm" shape="square" variant="ghost" type="button" aria-label="一覧へ戻る" title="一覧へ戻る" className="sm:hidden" onClick={props.onBack}>
          <ArrowLeftIcon size={16} aria-hidden />
        </Button>
        <Faces people={people} size={28} />
        <Text variant="heading" as="h2" DANGEROUS_className="min-w-0 flex-1 truncate">{people.map((item) => item.name).join("、")}</Text>
        {open ? (
          <Button size="sm" variant="secondary" type="button" onClick={() => void act(botActions.stopRoom(roomId))}>
            <StopIcon size={14} weight="fill" aria-hidden />
            止める
          </Button>
        ) : null}
        {room ? (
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
      <div className="flex min-w-0 flex-col gap-8 p-0.5 sm:min-h-0 sm:flex-1 sm:overflow-y-auto">
        {room ? room.turns.map((turn, index) => <div key={turn.id} ref={index === room.turns.length - 1 ? lastRef : undefined} className="scroll-mt-1"><Turn turn={turn} people={room.people} /></div>) : missing ? <Text variant="secondary" size="sm" as="p">この会話はもうありません</Text> : <div role="status"><Loader /><span className="sr-only">読み込み中</span></div>}
      </div>
    </section>
  );
}

function Turn(props: { turn: RoomTurnView; people: readonly RoomPerson[] }) {
  const { turn, people } = props;
  const from = turn.from.kind === "bot" ? person(people, turn.from.id) : null;
  const names = turn.asks.filter((ask) => ask.by === null).map((ask) => person(people, ask.bot).name).join("、");
  return (
    <article className="flex min-w-0 flex-col gap-4 text-sm">
      <div className={`flex min-w-0 flex-col gap-1 ${from ? "items-start" : "items-end"}`}>
        <span className="flex max-w-full items-center gap-1.5 text-xs text-kumo-subtle tabular-nums">
          {from ? <BotFace face={from.face} size={20} /> : null}
          <span className="min-w-0 truncate">{[from ? `${from.name} → ${names}` : `${names} へ`, `${dayLabel(turn.at, Date.now())} ${clockText(turn.at)}`].join("・")}</span>
        </span>
        <p className={`m-0 max-w-[36rem] rounded-2xl px-3.5 py-2.5 whitespace-pre-wrap break-words ${from ? "bg-kumo-tint" : "bg-fudo-chat-mine"}`}>{turn.text}</p>
      </div>
      <TurnAnswers turn={turn} people={people} />
    </article>
  );
}
