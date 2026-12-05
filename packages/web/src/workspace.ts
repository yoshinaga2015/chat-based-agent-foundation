import type { Icon } from "@phosphor-icons/react";
import type { ComponentType } from "react";

/** パックが渡す画面。殻は名前も中身も持たない。 */
export type WorkspaceSlot = {
  label: string;
  icon: Icon;
  Panel: ComponentType;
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
