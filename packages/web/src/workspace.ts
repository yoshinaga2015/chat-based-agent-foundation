import type { Icon } from "@phosphor-icons/react";
import type { ComponentType } from "react";

/** 画面の版を添えて API を呼ぶ fetch。ワークスペースの画面は API をこれで呼ぶ。 */
export type WorkspaceFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** パックが渡す画面。殻は名前も中身も持たない。 */
export type WorkspaceSlot = {
  label: string;
  icon: Icon;
  /** target は返答の入口（workspace_link）が渡す、画面の中の場所。中身は殻が知らない。nonce は同じ場所を続けて開くときの区別。 */
  /** active は、画面が見えているか。殻は一度開いた画面を作り直さずに隠すので、見えたときに読み直す合図に使う。 */
  Panel: ComponentType<{ fetch: WorkspaceFetch; target?: { value: string; nonce: number } | null; active?: boolean }>;
  /** 画面の部品（候補カードのボタン、フォーム）が直接呼んでよいパックの経路か。無ければ直接は呼ばない。 */
  allowAction?: (request: { path: string; body: Record<string, unknown> }) => boolean;
};

let slot: WorkspaceSlot | null = null;

export function registerWorkspace(next: WorkspaceSlot): void {
  slot = next;
}

export function registeredWorkspace(): WorkspaceSlot | null {
  return slot;
}

export function resetWorkspace(): void {
  slot = null;
}
