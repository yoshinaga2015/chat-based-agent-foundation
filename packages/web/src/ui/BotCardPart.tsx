import { Button, LayerCard, Text } from "@cloudflare/kumo";
import { StopIcon } from "@phosphor-icons/react";
import { BOT_AUTONOMY_LABEL, type RoomPerson } from "agent";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { botActions, getBots, getRoom, type BotView, type RoomTurnView } from "../bots";
import type { UiPart } from "../types";
import { BotFace, Faces } from "./BotFace";
import { TurnAnswers } from "./BotTurn";

/** Bot の画面で、その Bot を開くよう App に頼む。 */
export const OPEN_BOT_EVENT = "fudo-open-bot";

const POLL_MS = 1200;

/** 答えがそろうまで、部屋を読み直す。そろった答えは会話に残る（done）ので、そのあとは読みに行かない。 */
function useTurn(part: Extract<UiPart, { kind: "bot_room" }>): { turn: RoomTurnView; people: readonly RoomPerson[]; lost: boolean } {
  const [live, setLive] = useState<{ turn: RoomTurnView; people: RoomPerson[] } | null>(null);
  const [lost, setLost] = useState(false);
  const { id, turn: key, done } = part;
  const settled = done !== undefined || lost || live?.turn.open === false;
  useEffect(() => {
    if (settled || !key) return;
    let stale = false;
    let misses = 0;
    const load = () => getRoom(id).then((room) => {
      if (stale) return;
      const turn = room?.turns.find((item) => item.id === key);
      if (turn) return setLive({ turn, people: room!.people });
      // 聞いた直後は、部屋がまだできていないことがある。
      misses += 1;
      if (misses >= 15) setLost(true);
    }).catch(() => undefined);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      stale = true;
      window.clearInterval(timer);
    };
  }, [id, key, settled]);
  if (done) return { turn: done, people: part.people, lost: false };
  if (live) return { ...live, lost: false };
  return {
    turn: { id: key ?? "", at: 0, from: { kind: "owner" }, text: part.text, open: true, closing: false, end: "done", summary: null, yen: 0, asks: part.people.map((person) => ({ id: person.id, bot: person.id, by: null, text: "", state: "sent", answer: null })) },
    people: part.people,
    lost
  };
}

/** 答えが届いて伸びたとき、会話の終わりを見ていた人には、続けて終わりを見せる。 */
function useFollow(box: RefObject<HTMLDivElement | null>): void {
  const before = useRef(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const height = element.offsetHeight;
    const grown = height - before.current;
    const first = before.current === 0;
    before.current = height;
    if (first || grown <= 0) return;
    const list = element.closest<HTMLElement>(".chat-list");
    const page = list && getComputedStyle(list).overflowY !== "visible" ? list : document.scrollingElement;
    if (page && page.scrollHeight - page.scrollTop - page.clientHeight <= grown + 120) page.scrollTop = page.scrollHeight;
  });
}

/** チャットで Bot に聞いたことへの答え。 */
export function BotRoomPart(props: { part: Extract<UiPart, { kind: "bot_room" }> }): ReactNode {
  const { part } = props;
  const { turn, people, lost } = useTurn(part);
  const [stopping, setStopping] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useFollow(box);
  if (!part.turn) {
    // 前の版が残した入口。やり取りは、Bot の画面にある。
    return (
      <LayerCard>
        <div className="flex flex-wrap items-center justify-between gap-3 p-3">
          <Faces people={part.people} size={32} />
          <span className="min-w-0 flex-1 basis-40 text-sm break-all">{part.people.map((person) => person.name).join("、")}</span>
          <Button type="button" size="sm" variant="primary" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: { room: part.id } }))}>答えを見る</Button>
        </div>
      </LayerCard>
    );
  }
  if (lost) return <Text size="sm" variant="secondary" as="p">答えを読めませんでした。もう一度聞いてください。</Text>;
  return (
    <div ref={box} className="flex min-w-0 flex-col items-start gap-3">
      <TurnAnswers turn={turn} people={people} />
      {turn.open && !turn.closing ? (
        <Button
          size="sm"
          variant="ghost"
          type="button"
          disabled={stopping}
          icon={<StopIcon size={16} weight="fill" aria-hidden />}
          onClick={() => {
            setStopping(true);
            void botActions.stopRoom(part.id, part.turn).then((done) => {
              if (!done.ok) setStopping(false);
            });
          }}
        >
          止める
        </Button>
      ) : null}
    </div>
  );
}

/** 今の Bot。返答のあとで有効にしたり消したりするので、部品には写さず、出すたびに読む。 */
function useBot(id: string): BotView | null {
  const [bot, setBot] = useState<BotView | null>(null);
  useEffect(() => {
    let gone = false;
    void getBots().then((view) => {
      if (!gone) setBot(view.bots.find((row) => row.id === id) ?? null);
    }).catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [id]);
  return bot;
}

/** 返答のあとに置く、Bot の画面への入口。下書きなら、何をしてよい Bot かを見せ、ここから有効にできる。 */
export function BotCardPart(props: { part: Extract<UiPart, { kind: "bot_card" }> }): ReactNode {
  const { part } = props;
  const bot = useBot(part.id);
  const draft = bot?.status === "draft" ? bot : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = () => window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: { id: part.id } }));
  async function enable(target: BotView) {
    setBusy(true);
    setError("");
    const done = await botActions.enable(target.id, target.version);
    setBusy(false);
    // すぐ1回動く。結果と確認待ちは、Bot の画面に出る。
    if (done.ok) open();
    else setError(done.message);
  }
  return (
    <LayerCard>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <BotFace face={part.face} size={36} />
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
          <Text as="span" DANGEROUS_className="font-medium break-all">{part.name}</Text>
          <Text size="sm" variant="secondary" as="span" DANGEROUS_className="line-clamp-2">{part.purpose}</Text>
          {draft ? <Text size="sm" as="span">{[BOT_AUTONOMY_LABEL[draft.config.autonomy], draft.wakes].filter(Boolean).join("・")}</Text> : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {draft ? <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => void enable(draft)}>有効にする</Button> : null}
          <Button type="button" size="sm" variant={draft ? "secondary" : "primary"} onClick={open}>Bot を開く</Button>
        </div>
        {error ? <Text size="sm" variant="error" as="p" role="alert" DANGEROUS_className="basis-full">{error}</Text> : null}
      </div>
    </LayerCard>
  );
}
