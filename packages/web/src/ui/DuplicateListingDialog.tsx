import { Button, Dialog, LayerCard, Link, Text } from "@cloudflare/kumo";
import type { ReactNode } from "react";

export interface DuplicateListing {
  id: string;
  name: string | null;
  priceYen: number | null;
  address: string | null;
  listingUrl: string | null;
}

/** 候補を台帳に入れる前に、同じと思われる物件を見せて確かめる。 */
export function DuplicateListingDialog(props: {
  open: boolean;
  duplicates: readonly DuplicateListing[];
  onCancel: () => void;
  onConfirm: () => void;
}): ReactNode {
  return (
    <Dialog.Root open={props.open} onOpenChange={(open) => (open ? undefined : props.onCancel())}>
      <Dialog
        size="base"
        className="top-1/2 flex max-h-[85dvh] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 p-5 sm:top-1/2 sm:p-6"
      >
        <Dialog.Title className="m-0 text-base font-medium text-kumo-default">同じと思われる物件が台帳にあります</Dialog.Title>
        <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-0.5">
          {props.duplicates.map((row) => (
            <li key={row.id}>
              <LayerCard>
                <LayerCard.Primary className="flex flex-col gap-0.5">
                  <Text as="span" className="font-medium">
                    {row.name ?? row.address ?? "名前なし"}
                  </Text>
                  <Text size="sm" variant="secondary" as="span">
                    {[row.id, row.priceYen !== null ? `${Math.round(row.priceYen / 10_000).toLocaleString("en-US")}万円` : null, row.address]
                      .filter(Boolean)
                      .join("・")}
                  </Text>
                  {row.listingUrl ? (
                    <Link href={row.listingUrl} target="_blank" rel="noopener noreferrer" className="text-sm">
                      掲載ページ
                    </Link>
                  ) : null}
                </LayerCard.Primary>
              </LayerCard>
            </li>
          ))}
        </ul>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="secondary" onClick={props.onCancel}>
            やめる
          </Button>
          <Button type="button" variant="primary" onClick={props.onConfirm}>
            別の物件として追加
          </Button>
        </div>
      </Dialog>
    </Dialog.Root>
  );
}
