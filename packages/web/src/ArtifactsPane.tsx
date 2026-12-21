/**
 * Artifact の画面。会話の外に残した文書を読み、期限付きの共有リンクを作る。
 * 共有リンクは外へ公開するので、作るのはこの画面で人が押したときだけ（チャットからは作れない）。
 */
import { Button, Dialog, Empty, Input, InputArea, Radio, Select, Text } from "@cloudflare/kumo";
import { ArrowLeftIcon, CheckIcon, CopyIcon, PencilSimpleIcon, ShareNetworkIcon, TrashIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { apiFetch, postJson } from "./api";
import { ChatMarkdown } from "./ChatMarkdown";
import type { ArtifactView, ProductView, ShareView } from "./types";

const SHARE_DAY_CHOICES = [
  { value: "1", label: "1日" },
  { value: "7", label: "7日" },
  { value: "30", label: "30日" }
] as const;

function dateText(ms: number): string {
  return new Date(ms).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function ArtifactsPane(props: {
  artifacts: ArtifactView[];
  /** 外から開いたときに選ぶ Artifact。 */
  selectRequest: { id: string | null; nonce: number } | null;
  onChange: (view: ProductView) => void;
}) {
  const [selected, setSelected] = useState<string | null>(props.selectRequest?.id ?? null);
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  /** 見ている版。null は最新。数字は前の版の並び（0 がひとつ前）。 */
  const [version, setVersion] = useState<number | null>(null);
  useEffect(() => setVersion(null), [selected]);
  useEffect(() => {
    if (props.selectRequest) setSelected(props.selectRequest.id ?? props.artifacts[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.selectRequest?.nonce]);
  const current = props.artifacts.find((row) => row.id === selected) ?? null;
  const history = current?.history ?? [];
  const shown = current && version !== null && history[version] ? history[version] : null;

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 overflow-hidden p-5">
      <Text variant="heading" size="lg" as="h1">Artifact</Text>
      {props.artifacts.length === 0 ? (
        <Empty title="Artifact はまだありません" description="チャットで「Artifact にまとめて」と頼むか、記録の画面から書き出すとここに残ります。" />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-6 sm:flex-row">
          <ul
            aria-label="Artifact の一覧"
            className={`m-0 flex shrink-0 list-none flex-col gap-1 overflow-y-auto p-0.5 sm:w-64 ${current ? "hidden sm:flex" : "flex"}`}
          >
            {props.artifacts.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  aria-current={row.id === selected ? "true" : undefined}
                  className={`flex w-full flex-col gap-0.5 rounded-md border-0 px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:ring-kumo-brand ${row.id === selected ? "bg-kumo-tint text-kumo-default" : "bg-transparent text-kumo-subtle"}`}
                  onClick={() => setSelected(row.id)}
                >
                  <span className="truncate text-kumo-default">{row.title}</span>
                  <span className="text-xs tabular-nums">{dateText(row.updatedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
          {current ? (
            <section aria-labelledby="artifact-title" className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" shape="square" variant="ghost" type="button" aria-label="一覧へ戻る" className="sm:hidden" onClick={() => setSelected(null)}>
                  <ArrowLeftIcon size={16} aria-hidden />
                </Button>
                <Text variant="heading" as="h2" id="artifact-title" DANGEROUS_className="min-w-0 flex-1 truncate">{current.title}</Text>
                <Button size="sm" variant="secondary" type="button" onClick={() => setEditing(true)}>
                  <PencilSimpleIcon size={14} aria-hidden />
                  直す
                </Button>
                <Button size="sm" variant="primary" type="button" onClick={() => setSharing(true)}>
                  <ShareNetworkIcon size={14} aria-hidden />
                  共有
                </Button>
                <Button
                  size="sm"
                  shape="square"
                  variant="ghost"
                  type="button"
                  aria-label={`「${current.title}」を消す`}
                  onClick={() => {
                    if (!window.confirm(`「${current.title}」を消します。共有リンクも開けなくなります。`)) return;
                    void postJson("/api/artifact/delete", { id: current.id }).then((view) => {
                      setSelected(null);
                      props.onChange(view);
                    });
                  }}
                >
                  <TrashIcon size={16} aria-hidden />
                </Button>
              </div>
              {history.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    size="sm"
                    aria-label="版"
                    items={[{ value: "latest", label: `最新（${dateText(current.updatedAt)}）` }, ...history.map((row, index) => ({ value: String(index), label: `${dateText(row.at)} の版` }))]}
                    value={version === null ? "latest" : String(version)}
                    onValueChange={(value) => setVersion(value === "latest" || typeof value !== "string" ? null : Number(value))}
                  >
                    <Select.Option value="latest">最新（{dateText(current.updatedAt)}）</Select.Option>
                    {history.map((row, index) => <Select.Option key={row.at} value={String(index)}>{dateText(row.at)} の版</Select.Option>)}
                  </Select>
                  {shown ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      type="button"
                      onClick={() => void postJson("/api/artifact", { id: current.id, title: shown.title, body: shown.body }).then((view) => {
                        setVersion(null);
                        props.onChange(view);
                      })}
                    >
                      この版に戻す
                    </Button>
                  ) : null}
                </div>
              ) : (
                <Text size="xs" variant="secondary" as="p">{dateText(current.updatedAt)} に更新</Text>
              )}
              <article className="min-h-0 flex-1 overflow-y-auto p-0.5 text-sm">
                {shown && shown.title !== current.title ? <Text variant="heading" as="p">{shown.title}</Text> : null}
                <ChatMarkdown text={shown ? shown.body : current.body} />
              </article>
              <ShareDialog artifact={current} open={sharing} onOpenChange={setSharing} />
              <EditDialog artifact={current} open={editing} onOpenChange={setEditing} onSaved={props.onChange} />
            </section>
          ) : (
            <div className="hidden flex-1 items-center justify-center sm:flex">
              <Text variant="secondary" size="sm" as="p">左から選んでください</Text>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 共有リンクを作る・写す・取り消す。期限を選んで作る。 */
function ShareDialog(props: { artifact: ArtifactView; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [days, setDays] = useState<(typeof SHARE_DAY_CHOICES)[number]["value"]>("7");
  const [mode, setMode] = useState<ShareView["mode"]>("fixed");
  const [shares, setShares] = useState<ShareView[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!props.open) return;
    setError("");
    setCopied(null);
    void apiFetch(`/api/artifact/shares?id=${encodeURIComponent(props.artifact.id)}`)
      .then((response) => response.json() as Promise<{ shares?: ShareView[] }>)
      .then((body) => setShares(body.shares ?? []))
      .catch(() => setError("共有リンクを読み込めませんでした"));
  }, [props.open, props.artifact.id]);

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
    } catch {
      setError("写せませんでした。リンクを選んで手で写してください");
    }
  }

  async function create() {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/artifact/share", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: props.artifact.id, days: Number(days), mode })
      });
      const body = (await response.json()) as { share?: ShareView; shares?: ShareView[] };
      if (!response.ok || !body.share) {
        setError("共有リンクを作れませんでした");
        return;
      }
      setShares(body.shares ?? [body.share]);
      await copy(body.share.url);
    } catch {
      setError("共有リンクを作れませんでした");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(token: string) {
    const response = await apiFetch("/api/artifact/unshare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: props.artifact.id, token })
    }).catch(() => null);
    if (!response?.ok) {
      setError("取り消せませんでした");
      return;
    }
    const body = (await response.json()) as { shares?: ShareView[] };
    setShares(body.shares ?? []);
  }

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog size="lg" className="flex flex-col gap-5 p-5 sm:p-6">
        <Dialog.Title className="m-0 text-base font-medium text-kumo-default">「{props.artifact.title}」を共有</Dialog.Title>
        <Text size="sm" variant="secondary" as="p">リンクを知っている人は、ログインせずに読めます。</Text>
        <Radio.Group legend="見せる版" value={mode} onValueChange={(value) => setMode(value === "latest" ? "latest" : "fixed")}>
          <Radio.Item label="今の版（あとで書き直しても変わらない）" value="fixed" />
          <Radio.Item label="いつも最新（書き直すと、渡したリンクの中身も変わる）" value="latest" />
        </Radio.Group>
        <div className="flex flex-wrap items-end gap-2">
          <Select
            size="sm"
            label="有効期限"
            items={SHARE_DAY_CHOICES.map((choice) => ({ value: choice.value, label: choice.label }))}
            value={days}
            onValueChange={(value) => setDays(SHARE_DAY_CHOICES.find((choice) => choice.value === value)?.value ?? "7")}
          >
            {SHARE_DAY_CHOICES.map((choice) => <Select.Option key={choice.value} value={choice.value}>{choice.label}</Select.Option>)}
          </Select>
          <Button size="sm" variant="primary" type="button" disabled={busy} onClick={() => void create()}>
            {busy ? "作っています" : "リンクを作って写す"}
          </Button>
        </div>
        {error ? <p role="alert" className="m-0 rounded-md bg-kumo-danger-tint px-3 py-2 text-sm text-kumo-danger">{error}</p> : null}
        {shares.length > 0 ? (
          <ul aria-label="開けるリンク" className="m-0 flex list-none flex-col gap-2 p-0">
            {shares.map((share) => (
              <li key={share.token} className="flex flex-col gap-1.5 rounded-md bg-kumo-tint p-3">
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    aria-label="共有リンク"
                    value={share.url}
                    onFocus={(event) => event.currentTarget.select()}
                    className="min-w-0 flex-1 truncate rounded-md border border-kumo-line bg-kumo-base px-2 py-1 text-xs"
                  />
                  <Button size="sm" variant="secondary" type="button" onClick={() => void copy(share.url)}>
                    {copied === share.url ? <CheckIcon size={14} aria-hidden /> : <CopyIcon size={14} aria-hidden />}
                    {copied === share.url ? "写した" : "写す"}
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Text size="xs" variant="secondary" as="span">{share.mode === "latest" ? "いつも最新・" : "共有した時点の版・"}{dateText(share.expiresAt)} まで</Text>
                  <Button size="sm" variant="ghost" type="button" onClick={() => void revoke(share.token)}>取り消す</Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex justify-end">
          <Dialog.Close render={<Button size="sm" variant="secondary" type="button">閉じる</Button>} />
        </div>
      </Dialog>
    </Dialog.Root>
  );
}

/** 題と本文（Markdown）を手で直す。直す前の版は残る。 */
function EditDialog(props: { artifact: ArtifactView; open: boolean; onOpenChange: (open: boolean) => void; onSaved: (view: ProductView) => void }) {
  const [title, setTitle] = useState(props.artifact.title);
  const [body, setBody] = useState(props.artifact.body);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!props.open) return;
    setTitle(props.artifact.title);
    setBody(props.artifact.body);
    setError("");
  }, [props.open, props.artifact.id, props.artifact.title, props.artifact.body]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/artifact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: props.artifact.id, title, body })
      });
      const payload = (await response.json().catch(() => ({}))) as ProductView & { constraint?: string };
      if (!response.ok) {
        setError(payload.constraint ?? "保存できませんでした");
        return;
      }
      props.onSaved(payload);
      props.onOpenChange(false);
    } catch {
      setError("保存できませんでした");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog size="lg" className="flex max-h-[90dvh] flex-col gap-4 p-5 sm:p-6">
        <Dialog.Title className="m-0 text-base font-medium text-kumo-default">Artifact を直す</Dialog.Title>
        {error ? <p role="alert" className="m-0 rounded-md bg-kumo-danger-tint px-3 py-2 text-sm text-kumo-danger">{error}</p> : null}
        <Input size="sm" label="題" value={title} onValueChange={setTitle} />
        <InputArea label="本文（Markdown）" value={body} onValueChange={setBody} rows={16} className="font-mono text-xs" />
        <div className="flex justify-end gap-2">
          <Dialog.Close render={<Button size="sm" variant="secondary" type="button">やめる</Button>} />
          <Button size="sm" variant="primary" type="button" disabled={busy || !title.trim() || !body.trim()} onClick={() => void save()}>
            {busy ? "保存しています" : "保存"}
          </Button>
        </div>
      </Dialog>
    </Dialog.Root>
  );
}
