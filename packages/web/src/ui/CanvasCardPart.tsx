import { Button, LayerCard, Text } from "@cloudflare/kumo";
import { useState, type ReactNode } from "react";
import { CANVAS_CHANGED_EVENT, canvasCalls, openCanvas } from "../canvas";
import type { UiPart } from "../types";

/** 返答のあとに置く、変えた Canvas への入口。この返答の変更だけを、ここから戻せる。 */
export function CanvasCardPart(props: { part: Extract<UiPart, { kind: "canvas_card" }> }): ReactNode {
  const { part } = props;
  const [undo, setUndo] = useState<{ busy: boolean; text: string }>({ busy: false, text: "" });
  async function revert() {
    setUndo({ busy: true, text: "" });
    const result = await canvasCalls.post({ do: "undo", id: part.id, batch: part.batch });
    if (!result.ok) return setUndo({ busy: false, text: result.status === 404 ? "もう戻してあるか、Canvas がありません" : result.message });
    window.dispatchEvent(new CustomEvent(CANVAS_CHANGED_EVENT));
    setUndo({ busy: true, text: result.kept ? `元に戻しました（あとから動かした${result.kept}件はそのまま）` : "元に戻しました" });
  }
  return (
    <LayerCard>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex min-w-32 flex-1 flex-col gap-0.5">
          <Text as="span" DANGEROUS_className="font-medium break-all">{part.title}</Text>
          <span role="status" className="text-xs text-kumo-subtle tabular-nums">{undo.text || (part.changed > 0 ? `${part.changed}件を変更` : "")}</span>
        </div>
        <div className="flex gap-2">
          {part.changed > 0 ? <Button type="button" size="sm" variant="secondary" disabled={undo.busy} onClick={() => void revert()}>元に戻す</Button> : null}
          <Button type="button" size="sm" variant="primary" onClick={() => openCanvas(part.id)}>Canvas を開く</Button>
        </div>
      </div>
    </LayerCard>
  );
}
