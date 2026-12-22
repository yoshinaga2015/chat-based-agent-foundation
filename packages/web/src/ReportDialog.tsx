/**
 * 返答の「問題を報告」。何が起きたかを書くと、製品が状況を添えた Issue の下書きを作る。
 * 起票は GitHub の新規 Issue の画面で、中身を確かめてから送る（製品は GitHub の鍵を持たない）。
 */
import { Banner, Button, Dialog, Input, InputArea, Text } from "@cloudflare/kumo";
import { useEffect, useState } from "react";
import { apiFetch } from "./api";

type Draft = { id: string; title: string; body: string; repo: string | null };

/** GitHub の新規 Issue の画面を、題と本文を入れた状態で開く URL。 */
export function newIssueUrl(repo: string, title: string, body: string): string {
  const params = new URLSearchParams({ title, body });
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}

export function ReportDialog(props: { threadId: string | null; lineIndex: number | null; onOpenChange: (open: boolean) => void }) {
  const open = props.lineIndex !== null;
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNote("");
    setDraft(null);
    setError("");
  }, [open, props.lineIndex]);

  async function makeDraft() {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: props.threadId, index: props.lineIndex, note })
      });
      const payload = (await response.json().catch(() => ({}))) as { draft?: Draft; constraint?: string };
      if (!response.ok || !payload.draft) {
        setError(payload.constraint ?? "下書きを作れませんでした");
        return;
      }
      setDraft(payload.draft);
      setTitle(payload.draft.title);
      setBody(payload.draft.body);
    } catch {
      setError("下書きを作れませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={props.onOpenChange}>
      <Dialog size="lg" className="flex flex-col gap-5 p-5 sm:p-6">
        <Dialog.Title className="m-0 text-base font-medium text-kumo-default">問題を報告</Dialog.Title>
        {!draft ? (
          <>
            <InputArea
              label="何が起きたか"
              value={note}
              onValueChange={setNote}
              rows={5}
            />
            {error ? <Banner variant="error" size="sm" title={error} /> : null}
            <div className="flex justify-end gap-2">
              <Dialog.Close render={<Button size="sm" variant="secondary" type="button">やめる</Button>} />
              <Button size="sm" variant="primary" type="button" disabled={busy || !note.trim()} onClick={() => void makeDraft()}>
                {busy ? "作っています" : "下書きを作る"}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Dialog.Description className="m-0 text-sm text-kumo-subtle">
              会話の本文は載せていません。全文は報告 {draft.id} として製品に残っています。
            </Dialog.Description>
            <Input label="題" value={title} onValueChange={setTitle} />
            <InputArea label="本文" value={body} onValueChange={setBody} rows={12} className="font-mono text-xs" />
            {draft.repo ? null : (
              <Text size="sm" variant="secondary" as="p">起票先のリポジトリが設定されていないので、コピーして貼り付けてください。</Text>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Dialog.Close render={<Button size="sm" variant="secondary" type="button">閉じる</Button>} />
              {draft.repo ? (
                <Button
                  size="sm"
                  variant="primary"
                  type="button"
                  disabled={!title.trim()}
                  onClick={() => {
                    window.open(newIssueUrl(draft.repo!, title, body), "_blank", "noopener,noreferrer");
                    props.onOpenChange(false);
                  }}
                >
                  GitHub で起票する
                </Button>
              ) : (
                <CopyButton text={`${title}\n\n${body}`} />
              )}
            </div>
          </>
        )}
      </Dialog>
    </Dialog.Root>
  );
}

function CopyButton(props: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      variant="primary"
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(props.text).then(() => setCopied(true));
      }}
    >
      {copied ? "Copied!" : "題と本文をコピー"}
    </Button>
  );
}
