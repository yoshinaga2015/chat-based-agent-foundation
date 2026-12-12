import { Button, LayerCard, Text } from "@cloudflare/kumo";
import { useState } from "react";
import type { UiPart } from "../types";

export function mailReason(reason: string, detail?: string): string {
  if (detail && detail.trim()) return detail;
  if (reason === "send_blocked") return "対外送信がオフです";
  if (reason === "daily_cap") return "今日の送信は上限（5通）に達しました";
  if (reason === "gmail_unconfigured") return "Gmail が設定されていません";
  if (reason === "gmail_failed") return "Gmail で送れませんでした";
  return "送れませんでした";
}

export function MailCard(props: {
  part: Extract<UiPart, { kind: "mail_card" }>;
  sendEnabled: boolean;
  onSend?: (payload: Record<string, unknown>, address: string) => Promise<{ ok: true } | { ok: false; reason: string; detail?: string }>;
}) {
  const { part } = props;
  const [address, setAddress] = useState(part.candidates[0]?.address ?? "");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState("");
  const blocked = !props.sendEnabled;
  const disabled = blocked || sent || pending || !props.onSend;

  async function send() {
    if (!props.onSend || disabled) return;
    setPending(true);
    setReason("");
    const result = await props.onSend(part.payload, address);
    setPending(false);
    if (result.ok) {
      setSent(true);
      return;
    }
    setReason(mailReason(result.reason, result.detail));
  }

  return (
    <LayerCard>
      <div className="flex flex-col gap-3 p-3">
        <Text size="sm" as="p" DANGEROUS_className="font-medium">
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
                  name={`mail-${part.subject}`}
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
