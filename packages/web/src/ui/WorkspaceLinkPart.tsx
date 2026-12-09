import { Button, LayerCard, Text } from "@cloudflare/kumo";
import type { ReactNode } from "react";
import type { UiPart } from "../types";

/** ワークスペースの画面の、ある場所を開くよう App に頼む。target は中身を知らずにそのまま渡す。 */
export const OPEN_WORKSPACE_EVENT = "fudo-open-workspace";

export function openWorkspace(target: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_WORKSPACE_EVENT, { detail: { target } }));
}

/** 返答のあとに置く、ワークスペースの場所への入口。 */
export function WorkspaceLinkPart(props: { part: Extract<UiPart, { kind: "workspace_link" }> }): ReactNode {
  const { part } = props;
  return (
    <LayerCard>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <Text as="span" DANGEROUS_className="font-medium break-all">{part.title}</Text>
          {part.detail ? <Text size="sm" variant="secondary" as="span">{part.detail}</Text> : null}
        </div>
        <Button type="button" size="sm" variant="primary" onClick={() => openWorkspace(part.target)}>{part.label}</Button>
      </div>
    </LayerCard>
  );
}
