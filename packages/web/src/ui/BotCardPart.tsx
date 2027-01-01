import { Button, LayerCard, Text } from "@cloudflare/kumo";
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

/** 今の様子。返答のあとで有効にしたり消したりするので、部品には写さず、出すたびに読む。 */
function useBotStatus(id: string): BotView["status"] | null {
  const [status, setStatus] = useState<BotView["status"] | null>(null);
  useEffect(() => {
    let gone = false;
    void getBots().then((view) => {
      if (!gone) setStatus(view.bots.find((bot) => bot.id === id)?.status ?? null);
    }).catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [id]);
  return status;
}

/** 返答のあとに置く、Bot の画面への入口。下書きなら、ここから試運転を始められる。 */
export function BotCardPart(props: { part: Extract<UiPart, { kind: "bot_card" }> }): ReactNode {
  const { part } = props;
  const draft = useBotStatus(part.id) === "draft";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = () => window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: { id: part.id } }));
  async function trial() {
    setBusy(true);
    setError("");
    const done = await botActions.trial(part.id);
    setBusy(false);
    // 結果は Bot の画面の記録に出る。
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
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {draft ? <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => void trial()}>試運転</Button> : null}
          <Button type="button" size="sm" variant={draft ? "secondary" : "primary"} onClick={open}>Bot を開く</Button>
        </div>
        {error ? <Text size="sm" variant="error" as="p" role="alert" DANGEROUS_className="basis-full">{error}</Text> : null}
      </div>
    </LayerCard>
  );
}
