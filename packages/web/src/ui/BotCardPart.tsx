import { Button, LayerCard, Text } from "@cloudflare/kumo";
import { BOT_AUTONOMY_LABEL } from "agent";
import { useEffect, useState, type ReactNode } from "react";
import { botActions, getBots, type BotView } from "../bots";
import type { UiPart } from "../types";
import { BotFace, Faces } from "./BotFace";

/** Bot の画面で、その Bot を開くよう App に頼む。 */
export const OPEN_BOT_EVENT = "fudo-open-bot";

/** Bot に聞いたあとに置く、会話への入口。 */
export function BotRoomPart(props: { part: Extract<UiPart, { kind: "bot_room" }> }): ReactNode {
  const { part } = props;
  return (
    <LayerCard>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <Faces people={part.people} size={32} />
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
          <Text as="span" DANGEROUS_className="font-medium break-all">{part.people.map((person) => person.name).join("、")}</Text>
          <Text size="sm" variant="secondary" as="span" DANGEROUS_className="line-clamp-2">{part.text}</Text>
        </div>
        <Button type="button" size="sm" variant="primary" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: { room: part.id } }))}>答えを見る</Button>
      </div>
    </LayerCard>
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
