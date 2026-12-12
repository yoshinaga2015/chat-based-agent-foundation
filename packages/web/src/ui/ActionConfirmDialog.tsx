import { Button, Dialog, LayerCard, Link, Text } from "@cloudflare/kumo";
import type { ReactNode } from "react";

/** パックの経路が「進める前に確かめて」と返した内容。殻は文言も意味も持たず、そのまま描く。 */
export interface ActionConfirm {
  title: string;
  rows: { id: string; title: string; detail?: string; url?: string; urlLabel?: string }[];
  confirmLabel: string;
  cancelLabel: string;
  /** 確かめたあと、元の操作の body に足して送り直す項目。 */
  retry: Record<string, unknown>;
}

function text(value: unknown, max = 200): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/** 経路の応答から確認を読む。形が合わなければ null。 */
export function readActionConfirm(raw: unknown): ActionConfirm | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const title = text(value.title);
  const confirmLabel = text(value.confirmLabel, 40);
  const cancelLabel = text(value.cancelLabel, 40);
  const retry = value.retry && typeof value.retry === "object" && !Array.isArray(value.retry) ? (value.retry as Record<string, unknown>) : null;
  if (!title || !confirmLabel || !cancelLabel || !retry || !Array.isArray(value.rows)) return null;
  const rows = value.rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    const id = text(item.id, 80);
    const rowTitle = text(item.title);
    if (!id || !rowTitle) return [];
    const detail = text(item.detail);
    const url = httpsUrl(item.url);
    const urlLabel = text(item.urlLabel, 40);
    return [{ id, title: rowTitle, ...(detail ? { detail } : {}), ...(url && urlLabel ? { url, urlLabel } : {}) }];
  });
  return { title, rows: rows.slice(0, 20), confirmLabel, cancelLabel, retry };
}

/** 操作を進める前の確認。題、確かめる行、2つのボタンはパックが渡す。 */
export function ActionConfirmDialog(props: {
  confirm: ActionConfirm | null;
  onCancel: () => void;
  onConfirm: () => void;
}): ReactNode {
  const confirm = props.confirm;
  return (
    <Dialog.Root open={confirm !== null} onOpenChange={(open) => (open ? undefined : props.onCancel())}>
      <Dialog
        size="base"
        className="top-1/2 flex max-h-[85dvh] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 p-5 sm:top-1/2 sm:p-6"
      >
        <Dialog.Title className="m-0 text-base font-medium text-kumo-default">{confirm?.title}</Dialog.Title>
        {confirm && confirm.rows.length > 0 ? (
          <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-0.5">
            {confirm.rows.map((row) => (
              <li key={row.id}>
                <LayerCard>
                  <LayerCard.Primary className="flex flex-col gap-0.5">
                    <Text as="span" DANGEROUS_className="font-medium">
                      {row.title}
                    </Text>
                    {row.detail ? (
                      <Text size="sm" variant="secondary" as="span">
                        {row.detail}
                      </Text>
                    ) : null}
                    {row.url && row.urlLabel ? (
                      <Link href={row.url} target="_blank" rel="noopener noreferrer" className="text-sm">
                        {row.urlLabel}
                      </Link>
                    ) : null}
                  </LayerCard.Primary>
                </LayerCard>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="secondary" onClick={props.onCancel}>
            {confirm?.cancelLabel}
          </Button>
          <Button type="button" variant="primary" onClick={props.onConfirm}>
            {confirm?.confirmLabel}
          </Button>
        </div>
      </Dialog>
    </Dialog.Root>
  );
}
