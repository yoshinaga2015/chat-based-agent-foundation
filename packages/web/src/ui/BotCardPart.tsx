import { Button, LayerCard, Text } from "@cloudflare/kumo";
import type { ReactNode } from "react";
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
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Text as="span" DANGEROUS_className="font-medium break-all">{part.people.map((person) => person.name).join("、")}</Text>
          <Text size="sm" variant="secondary" as="span" DANGEROUS_className="line-clamp-2">{part.text}</Text>
        </div>
        <Button type="button" size="sm" variant="primary" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: { room: part.id } }))}>答えを見る</Button>
      </div>
    </LayerCard>
  );
}

/** 返答のあとに置く、Bot の画面への入口。 */
export function BotCardPart(props: { part: Extract<UiPart, { kind: "bot_card" }> }): ReactNode {
  const { part } = props;
  return (
    <LayerCard>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <BotFace face={part.face} size={36} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Text as="span" DANGEROUS_className="font-medium break-all">{part.name}</Text>
          <Text size="sm" variant="secondary" as="span" DANGEROUS_className="line-clamp-2">{part.purpose}</Text>
        </div>
        <Button type="button" size="sm" variant="primary" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: { id: part.id } }))}>Bot を開く</Button>
      </div>
    </LayerCard>
  );
}
