/** Bot の設定を書く。作るときも直すときも同じ画面。 */
import { Banner, Button, Checkbox, Dialog, Radio, Select, Switch } from "@cloudflare/kumo";
import { BOT_AUTONOMY_LABEL, type BotAutonomy, type BotFace } from "agent";
import { useEffect, useState } from "react";
import { botActions, configOfForm, formOf, type BotForm, type BotsView, type BotView } from "./bots";
import { FormInput, FormInputArea } from "./fields";
import { BotFacePicker } from "./ui/BotFacePicker";

const AUTONOMY_NOTE: Record<BotAutonomy, string> = {
  observe: "調べて報告する。記録や文書は書かない",
  propose: "書き込みは、あなたが承認してから反映する",
  act: "書き込みを自分で反映する。消す操作だけは承認を求める"
};

const SCHEDULES: { value: BotForm["schedule"]; label: string }[] = [
  { value: "none", label: "決めない" },
  { value: "daily", label: "毎日" },
  { value: "weekly", label: "毎週" },
  { value: "monthly", label: "毎月" },
  { value: "interval", label: "数時間ごと" }
];
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"].map((label, index) => ({ value: String(index), label: `${label}曜` }));

export function BotDialog(props: {
  /** null は新しく作る。 */
  bot: BotView | null;
  /** 新しく作るときの初めの顔。 */
  newFace: BotFace;
  capabilities: BotsView["capabilities"];
  watches: BotsView["watches"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (view: BotsView) => void;
}) {
  const [form, setForm] = useState<BotForm>(() => formOf(props.bot, props.newFace));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!props.open) return;
    setForm(formOf(props.bot, props.newFace));
    setError("");
    // 開いている間に一覧が読み直されても、書きかけを消さない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, props.bot?.id]);
  const set = <K extends keyof BotForm>(key: K) => (value: BotForm[K]) => setForm((current) => ({ ...current, [key]: value }));

  async function save() {
    const checked = configOfForm(form);
    if (!checked.ok) return setError(checked.message);
    setBusy(true);
    setError("");
    const result = await botActions.save(props.bot?.id ?? null, checked.config);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    props.onSaved(result.view);
    props.onOpenChange(false);
  }

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog size="lg" className="flex max-h-[90dvh] flex-col gap-5 p-5 sm:p-6">
        <Dialog.Title className="m-0 text-base font-medium text-kumo-default">{props.bot ? "Bot の設定" : "Bot を作る"}</Dialog.Title>
        <form
          id="bot-form"
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-0.5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <FormInput label="名前" value={form.name} onValueChange={set("name")} maxLength={40} required />
          <BotFacePicker value={form.face} onChange={set("face")} />
          <FormInputArea label="目的" value={form.purpose} onValueChange={set("purpose")} rows={3} placeholder="何のために、何を対象に動くか" required />
          <FormInputArea label="完了の条件" value={form.doneWhen} onValueChange={set("doneWhen")} rows={2} placeholder="見張りのように続ける目的なら、空のまま" />
          <FormInputArea label="知らせる条件" value={form.notifyWhen} onValueChange={set("notifyWhen")} rows={2} />
          <FormInputArea label="しないこと（1行に1つ）" value={form.never} onValueChange={set("never")} rows={2} />
          <Radio.Group legend="自律の段階" appearance="card" value={form.autonomy} onValueChange={set("autonomy")}>
            {(Object.keys(AUTONOMY_NOTE) as BotAutonomy[]).map((value) => (
              <Radio.Item key={value} value={value} label={BOT_AUTONOMY_LABEL[value]} description={AUTONOMY_NOTE[value]} />
            ))}
          </Radio.Group>
          <Checkbox.Group legend="使えるもの" value={form.capabilities} onValueChange={set("capabilities")}>
            {props.capabilities.map((item) => (
              <Checkbox.Item key={item.id} value={item.id} label={item.label} disabled={form.autonomy === "observe" && item.writes} />
            ))}
          </Checkbox.Group>
          <div className="flex flex-wrap items-end gap-3">
            <Select label="予定" items={SCHEDULES} value={form.schedule} onValueChange={(value) => value && set("schedule")(value)}>
              {SCHEDULES.map((item) => <Select.Option key={item.value} value={item.value}>{item.label}</Select.Option>)}
            </Select>
            {form.schedule === "weekly" ? (
              <Select label="曜日" items={WEEKDAYS} value={form.weekday} onValueChange={(value) => value && set("weekday")(value)}>
                {WEEKDAYS.map((item) => <Select.Option key={item.value} value={item.value}>{item.label}</Select.Option>)}
              </Select>
            ) : null}
            {form.schedule === "monthly" ? <FormInput label="日" type="number" min={1} max={31} className="w-24" value={form.date} onValueChange={set("date")} /> : null}
            {form.schedule === "interval" ? <FormInput label="間隔（時間）" type="number" min={1} className="w-28" value={form.everyHours} onValueChange={set("everyHours")} /> : null}
            {form.schedule === "daily" || form.schedule === "weekly" || form.schedule === "monthly" ? <FormInput label="時刻" type="time" className="w-32" value={form.time} onValueChange={set("time")} /> : null}
          </div>
          <Switch label="次に動く時刻を、Bot が自分で決める" checked={form.selfWake} onCheckedChange={set("selfWake")} />
          <Checkbox.Group legend="変わったら動く" value={form.wakeOn} onValueChange={(value) => set("wakeOn")(props.watches.map((item) => item.id).filter((id) => value.includes(id)))}>
            {props.watches.map((item) => <Checkbox.Item key={item.id} value={item.id} label={item.label} />)}
          </Checkbox.Group>
          <FormInputArea label="見張るページ（1行に1つの URL）" value={form.pages} onValueChange={set("pages")} rows={2} placeholder="変わっていなければ、費用をかけずに終わる" />
          <Switch label="承認待ち、質問、知らせをメールで送る" checked={form.mail} onCheckedChange={set("mail")} />
          <FormInput label="1か月の費用の上限（円）" type="number" min={0} className="w-40" value={form.monthYen} onValueChange={set("monthYen")} />
        </form>
        {error ? <Banner variant="error" size="sm" title={error} /> : null}
        <div className="flex justify-end gap-2">
          <Dialog.Close render={<Button size="sm" variant="secondary" type="button">やめる</Button>} />
          <Button size="sm" variant="primary" type="submit" form="bot-form" disabled={busy}>{busy ? "保存しています" : "保存"}</Button>
        </div>
      </Dialog>
    </Dialog.Root>
  );
}
