/** 返答に出た表やグラフを、その時点の写しとして Canvas に置く。 */
import { Button, DropdownMenu } from "@cloudflare/kumo";
import { FrameCornersIcon, PlusIcon } from "@phosphor-icons/react";
import { CANVAS_SNAPSHOT_MAX, type CanvasBrief } from "agent";
import { useState } from "react";
import { canvasCalls, openCanvas } from "./canvas";
import type { UiPart } from "./types";

/** 写しにして意味のある部品と、題が無いときの呼び名。操作する部品（フォームやメール）は写さない。 */
const NAMES: Partial<Record<UiPart["kind"], string>> = {
  chart: "グラフ",
  compare_table: "比較表",
  dashboard: "まとめ",
  fact_rows: "分かったこと",
  ledger_figures: "数値",
  place_list: "場所の一覧",
  map_snip: "地図"
};

export const placeableParts = (parts: readonly UiPart[] | undefined): UiPart[] => (parts ?? []).filter((part) => NAMES[part.kind] !== undefined && JSON.stringify(part).length <= CANVAS_SNAPSHOT_MAX);

export function snapshotTitle(part: UiPart): string {
  const title = "title" in part && typeof part.title === "string" ? part.title.trim() : "";
  return title || NAMES[part.kind] || "表";
}

export function CanvasPlace(props: { parts: readonly UiPart[]; threadId: string | null }) {
  const [list, setList] = useState<CanvasBrief[] | null>(null);
  const [failed, setFailed] = useState("");
  async function place(id: string | null) {
    setFailed("");
    let canvas = id;
    if (!canvas) {
      const made = await canvasCalls.post({ do: "create", title: snapshotTitle(props.parts[0]!) });
      if (!made.ok) return setFailed(made.message);
      canvas = made.canvas!.id;
    }
    let last: string | undefined;
    for (const part of props.parts) {
      const result = await canvasCalls.post({ do: "place", id: canvas, thread: props.threadId ?? "", title: snapshotTitle(part), part: JSON.stringify(part) });
      if (!result.ok) return setFailed(result.message);
      last = result.canvas?.items.at(-1)?.id;
    }
    openCanvas(canvas, last);
  }
  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) void canvasCalls.list().then((result) => setList(result.ok ? result.list ?? [] : []));
        }}
      >
        <DropdownMenu.Trigger
          render={
            <Button type="button" variant="ghost" size="sm" shape="square" aria-label="Canvas に置く" title="Canvas に置く" className="text-kumo-subtle">
              <FrameCornersIcon size={14} aria-hidden />
            </Button>
          }
        />
        <DropdownMenu.Content className="max-h-[60dvh] overflow-y-auto">
          {(list ?? []).map((row) => <DropdownMenu.Item key={row.id} onClick={() => void place(row.id)}>{row.title}</DropdownMenu.Item>)}
          {list && list.length > 0 ? <DropdownMenu.Separator /> : null}
          <DropdownMenu.Item icon={PlusIcon} onClick={() => void place(null)}>新しい Canvas</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
      {failed ? <span role="alert" className="text-xs text-kumo-danger">{failed}</span> : null}
    </>
  );
}
