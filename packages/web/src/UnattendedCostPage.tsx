/** 自動実行（人がいない回）の費用。使った額を見て、上限を変える。上限を変えられるのはこの画面だけ。 */
import { Button, Input, Meter, Text } from "@cloudflare/kumo";
import { useState, type ReactNode } from "react";
import { postUnattendedCaps } from "./api";
import type { ProductView, UnattendedCaps } from "./types";
import { capsFromText, type CapsText } from "./unattendedCaps";

export type UnattendedCost = NonNullable<ProductView["unattendedCost"]>;

export function yenText(yen: number): string {
  return `${(Math.round(yen * 10) / 10).toLocaleString("ja-JP")}円`;
}

/** 上限が 0 円のときは、使える分がないので満杯として出す。 */
function meterValue(used: number, cap: number): number {
  return cap > 0 ? Math.min(100, (used / cap) * 100) : 100;
}

const FIELDS: { key: keyof UnattendedCaps; label: string }[] = [
  { key: "perMonthYen", label: "1か月の上限（円）" },
  { key: "perDayYen", label: "1日の上限（円）" },
  { key: "perRunYen", label: "1回の上限（円）" }
];

export function UnattendedCostPage(props: { cost: UnattendedCost; up: ReactNode; onChange: (view: ProductView) => void }) {
  const { caps, dayYen, monthYen } = props.cost;
  const [text, setText] = useState<CapsText>(() => ({
    perMonthYen: String(caps.perMonthYen),
    perDayYen: String(caps.perDayYen),
    perRunYen: String(caps.perRunYen)
  }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const parsed = capsFromText(text);
  const changed = parsed.ok && FIELDS.some(({ key }) => parsed.caps[key] !== caps[key]);

  async function save() {
    if (!parsed.ok || !changed || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await postUnattendedCaps(parsed.caps);
      if (result.ok) props.onChange(result.view);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-hidden p-5">
      {props.up}
      <Text variant="heading" size="lg" as="h1">自動実行の費用</Text>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-1 pt-1 pb-1">
        <div className="grid gap-4 sm:grid-cols-2">
          <Meter label="今月" value={meterValue(monthYen, caps.perMonthYen)} customValue={`${yenText(monthYen)} / ${yenText(caps.perMonthYen)}`} />
          <Meter label="今日" value={meterValue(dayYen, caps.perDayYen)} customValue={`${yenText(dayYen)} / ${yenText(caps.perDayYen)}`} />
        </div>
        <form
          className="flex flex-col gap-4 border-t border-kumo-hairline pt-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid items-start gap-4 sm:grid-cols-3">
            {FIELDS.map(({ key, label }) => (
              <Input
                key={key}
                label={label}
                inputMode="numeric"
                autoComplete="off"
                value={text[key]}
                error={!parsed.ok && parsed.field === key ? parsed.message : undefined}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setText((current) => ({ ...current, [key]: value }));
                }}
              />
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" size="sm" disabled={!changed || busy}>保存</Button>
            {failed ? <Text variant="error" size="sm" as="p" role="alert">保存できませんでした</Text> : null}
          </div>
        </form>
      </div>
    </div>
  );
}
