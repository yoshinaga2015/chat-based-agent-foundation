import { Button, LayerCard, Text } from "@cloudflare/kumo";
import { useState } from "react";
import type { UiPart } from "../types";

const REASONS: Record<string, string> = {
  send_blocked: "対外送信がオフです",
  no_address: "この物件の資料に宛先がありません",
  address_not_candidate: "資料にない宛先には送れません",
  daily_cap: "今日の送信は5通までです",
  gmail_unconfigured: "送信の設定が足りません",
  gmail_failed: "送れませんでした",
  missing_field: "文面に足りない項目があります",
  unknown_template: "この文面は送れません",
  note_too_long: "補足が長すぎます",
  invalid_value: "文面の値を確認してください"
};

export function mailReason(reason: string): string {
  return REASONS[reason] ?? "送れませんでした";
}

export function MailCard(props: {
  part: Extract<UiPart, { kind: "mail_card" }>;
  sendEnabled: boolean;
  onSend?: (fields: Extract<UiPart, { kind: "mail_card" }>["fields"]) => Promise<{ ok: true } | { ok: false; reason: string }>;
}) {
  const { part } = props;
  const [address, setAddress] = useState(part.fields.address);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState("");
  const blocked = !props.sendEnabled;
  const disabled = blocked || sent || pending || !props.onSend;

  async function send() {
    if (!props.onSend || disabled) return;
    setPending(true);
    setReason("");
    const result = await props.onSend({ ...part.fields, address });
    setPending(false);
    if (result.ok) {
      setSent(true);
      return;
    }
    setReason(mailReason(result.reason));
  }

  return (
    <LayerCard>
      <div className="flex flex-col gap-3 p-3">
        <Text size="sm" as="p" className="font-medium">
          {part.subject}
        </Text>
        <pre className="m-0 max-h-64 overflow-y-auto p-0.5 font-sans text-sm whitespace-pre-wrap text-kumo-default">
          {part.body}
        </pre>
        {part.candidates.length === 1 ? (
          <Text size="sm" variant="secondary" as="p">
            {part.candidates[0]?.address}
          </Text>
        ) : (
          <fieldset className="m-0 flex flex-col gap-1 border-0 p-0.5">
            <legend className="sr-only">宛先</legend>
            {part.candidates.map((candidate) => (
              <label key={candidate.address} className="flex items-center gap-2 text-sm text-kumo-default">
                <input
                  type="radio"
                  name={`mail-${part.fields.propertyId}-${part.subject}`}
                  value={candidate.address}
                  checked={address === candidate.address}
                  disabled={sent || pending}
                  onChange={() => setAddress(candidate.address)}
                />
                {candidate.address}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex items-center gap-3">
          <Button type="button" size="sm" disabled={disabled} onClick={() => void send()}>
            {sent ? "送りました" : pending ? "送っています" : "送る"}
          </Button>
          {blocked ? (
            <Text size="sm" variant="secondary" as="p">
              対外送信がオフです
            </Text>
          ) : reason ? (
            <Text size="sm" variant="secondary" as="p" role="status">
              {reason}
            </Text>
          ) : null}
        </div>
      </div>
    </LayerCard>
  );
}
