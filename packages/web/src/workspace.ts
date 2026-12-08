import type { Icon } from "@phosphor-icons/react";
import type { ComponentType } from "react";

/** 画面の版を添えて API を呼ぶ fetch。ワークスペースの画面は API をこれで呼ぶ。 */
export type WorkspaceFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** パックが渡す画面。殻は名前も中身も持たない。 */
export type WorkspaceSlot = {
  label: string;
  icon: Icon;
  Panel: ComponentType<{ fetch: WorkspaceFetch }>;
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
