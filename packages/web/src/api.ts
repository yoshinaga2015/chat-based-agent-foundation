import type { CanvasSpeak } from "./canvas";
import { FILE_MAX_BYTES, FILE_MAX_LABEL, isArtifactHref, mediaOf, type SpeakPageImage } from "agent";
import type { ProductView, UnattendedCaps } from "./types";
import { BUILD_HEADER, BUILD_ID, STALE_BUILD_STATUS } from "./build-id";
import { base64Of, renderPdfPages } from "./pdfPages";
import { handleStaleBuildResponse } from "./stale-build";
import { ownWrite } from "ai-glow";
import { clearOpFailure, PostError, reportOpFailure } from "./opFailure";
import { applySeen, registerBuildHeaders, withSeenHeaders } from "./seenSync";

/** 版の見出しを添える。前に見た状態のまだ送っていない分も、ここで相乗りさせる。 */
function withBuildHeaders(init?: HeadersInit, wantSeen = false): Headers {
  const headers = withSeenHeaders(init, wantSeen);
  if (BUILD_ID) headers.set(BUILD_HEADER, BUILD_ID);
  return headers;
}
registerBuildHeaders((headers) => {
  if (BUILD_ID) headers.set(BUILD_HEADER, BUILD_ID);
  return headers;
});

async function guardStale(response: Response): Promise<Response> {
  if (response.status !== STALE_BUILD_STATUS) return response;
  handleStaleBuildResponse(response.headers.get(BUILD_HEADER));
  throw new Error("stale_build");
}

/**
 * 画面の版を添えて API を呼ぶ。版が古ければ再読み込みを促して失敗させる。
 * 本番は変更系の要求に版がないと 412 で断るので、ワークスペースの画面もこれを使う。
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return guardStale(await fetch(path, { ...init, headers: withBuildHeaders(init.headers) }));
}

/** 画面の状態として使える応答か。エラーの応答を画面の状態として使うと、画面全体が描けなくなる。 */
async function readView(response: Response): Promise<ProductView & { seen?: unknown }> {
  const payload = (await response.json().catch(() => null)) as (ProductView & { seen?: unknown; reason?: unknown }) | null;
  if (payload && Array.isArray(payload.threads) && Array.isArray(payload.lines)) return payload;
  throw new PostError(response.status, typeof payload?.reason === "string" ? payload.reason : null);
}

export async function getSession(): Promise<ProductView> {
  const view = await readView(await fetch("/api/session", { headers: withBuildHeaders(undefined, true) }));
  // ほかの端末で見た状態を受け取る。
  if (view.seen) applySeen(view.seen);
  return view;
}

export async function deleteVault(origin: string): Promise<{ ok: true; view: ProductView } | { ok: false; reason: string }> {
  return postVault({ origin, username: "", password: "", op: "delete" });
}

export async function postVault(body: {
  origin: string;
  username: string;
  password: string;
  op?: "delete";
}): Promise<{ ok: true; view: ProductView } | { ok: false; reason: string }> {
  const response = await guardStale(
    await fetch("/api/vault", {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(body)
    })
  );
  const payload = (await response.json()) as ProductView & { reason?: string };
  if (!response.ok) return { ok: false, reason: typeof payload.reason === "string" ? payload.reason : "vault_corrupt" };
  return { ok: true, view: payload };
}

export async function postMailEnabled(enabled: boolean): Promise<{ ok: true; view: ProductView } | { ok: false; reason: string }> {
  return postChecked("/api/mail-enabled", { enabled });
}

/** 確認カードのメールを送る。殻は送る直前にパックへ文面を確かめさせる。 */
export async function postMail(
  payload: Record<string, unknown>,
  address: string
): Promise<{ ok: true; view: ProductView } | { ok: false; reason: string; detail?: string }> {
  const response = await guardStale(
    await fetch("/api/mail/send", {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ payload, address })
    })
  );
  const result = (await response.json()) as ProductView & { reason?: string; detail?: string };
  if (!response.ok) {
    return {
      ok: false,
      reason: typeof result.reason === "string" ? result.reason : "invalid_value",
      ...(typeof result.detail === "string" ? { detail: result.detail } : {})
    };
  }
  return { ok: true, view: result };
}

export async function postUnattendedCaps(caps: UnattendedCaps): Promise<{ ok: true; view: ProductView } | { ok: false; reason: string }> {
  return postChecked("/api/unattended-caps", caps);
}

async function postChecked(
  path: string,
  body: unknown
): Promise<{ ok: true; view: ProductView } | { ok: false; reason: string }> {
  const response = await guardStale(
    await fetch(path, {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(body)
    })
  );
  const payload = (await response.json()) as ProductView & { reason?: string };
  if (!response.ok) return { ok: false, reason: typeof payload.reason === "string" ? payload.reason : "invalid_value" };
  return { ok: true, view: payload };
}

/** 自分の操作でない POST（中断、計画の承認、お知らせ）。これらのあとに変わったものは AI の変更として光らせる。 */
const NOT_OWN_WRITE = new Set(["/api/interrupt", "/api/plan", "/api/notice", "/api/clock"]);

export async function postJson(path: string, body: unknown = {}): Promise<ProductView> {
  // 画面からの書き込みのあとに変わったものは光らせない。
  if (!NOT_OWN_WRITE.has(path)) ownWrite.at = Date.now();
  const response = await guardStale(
    await fetch(path, {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(body)
    })
  );
  return readView(response);
}

/** チャットで @ を付けて Bot に聞く。断られたら、わけを返す。 */
export async function mentionBots(body: { threadId: string | null; text: string; bots: string[]; about?: { canvas: string; items: string[] } }): Promise<{ ok: true; view: ProductView } | { ok: false; message: string }> {
  ownWrite.at = Date.now();
  const missed = "送れませんでした。書いた内容は、送った会話の入力欄に戻しました";
  try {
    const response = await apiFetch("/api/bots/mention", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return { ok: true, view: await readView(response) };
    const payload = (await response.json().catch(() => ({}))) as { constraint?: string };
    return { ok: false, message: payload.constraint ?? missed };
  } catch {
    return { ok: false, message: missed };
  }
}

/** 題か発言に語を含む会話を探す。 */
export async function searchThreads(query: string): Promise<{ id: string; title: string; snippet: string }[]> {
  const response = await apiFetch(`/api/threads?q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new PostError(response.status, null);
  return ((await response.json()) as { threads: { id: string; title: string; snippet: string }[] }).threads;
}

/** 画面の操作を送り、返ってきた状態を渡す。届かなければ画面の上に知らせて false を返す。 */
export async function submit(path: string, body: unknown, onView: (view: ProductView) => void): Promise<boolean> {
  let view: ProductView;
  try {
    view = await postJson(path, body);
  } catch (error) {
    reportOpFailure(error);
    return false;
  }
  clearOpFailure();
  onView(view);
  return true;
}

export async function startMcpOAuthConnect(body: {
  catalogId?: string;
  name?: string;
  url?: string;
}): Promise<{ authorizeUrl?: string; reason?: string } & Partial<ProductView>> {
  const response = await guardStale(
    await fetch("/api/mcp", {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ op: "oauth_start", ...body })
    })
  );
  return response.json() as Promise<{ authorizeUrl?: string; reason?: string } & Partial<ProductView>>;
}

export interface SpeakAttachPayload {
  name: string;
  media: "image/png" | "image/jpeg" | "application/pdf";
  dataBase64: string;
  pages?: SpeakPageImage[];
  pageCount?: number;
  /** この資料から新しい記録を作る。 */
  newRecord?: boolean;
}

export async function openSpeak(
  text: string,
  attachments: SpeakAttachPayload[] = [],
  init: { signal?: AbortSignal; canvas?: CanvasSpeak; /** 送る会話。null は新しい会話。 */ threadId?: string | null } = {}
): Promise<Response> {
  return guardStale(
    await fetch("/api/speak", {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ text, attachments, ...(init.threadId !== undefined ? { threadId: init.threadId } : {}), ...(init.canvas ? { canvas: init.canvas } : {}) }),
      signal: init.signal
    })
  );
}

/** 既存 run の delivery log に再接続（リロード復帰）。 */
export async function openSpeakStream(
  runId: string,
  init: { signal?: AbortSignal } = {}
): Promise<Response> {
  return guardStale(
    await fetch(`/api/speak/stream?runId=${encodeURIComponent(runId)}`, {
      headers: withBuildHeaders(),
      signal: init.signal
    })
  );
}

export async function openBrowserHandoffComplete(
  init: { signal?: AbortSignal; outcome?: "done" | "failed"; note?: string } = {}
): Promise<Response> {
  const outcome = init.outcome ?? "done";
  const body: { action: "complete" | "fail"; note?: string } =
    outcome === "failed"
      ? { action: "fail", note: init.note }
      : { action: "complete" };
  return guardStale(
    await fetch("/api/browser-handoff", {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(body),
      signal: init.signal
    })
  );
}

export async function postBrowserHandoffType(text: string): Promise<void> {
  const response = await guardStale(
    await fetch("/api/browser-handoff", {
      method: "POST",
      headers: withBuildHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ action: "type", text })
    })
  );
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { reason?: string };
    const reason = typeof data.reason === "string" ? data.reason : "type_failed";
    throw new Error(reason);
  }
}

export type SpeakAttachRead =
  | { ok: true; payload: SpeakAttachPayload }
  | { ok: false; reason: "bad_media" | "pdf_unreadable" | "pdf_page_too_large" };

export async function fileToSpeakAttach(file: File): Promise<SpeakAttachRead> {
  const media = file.type === "image/png" || file.type === "image/jpeg" || file.type === "application/pdf"
    ? file.type
    : null;
  if (!media) return { ok: false, reason: "bad_media" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const dataBase64 = base64Of(bytes);
  if (media !== "application/pdf") return { ok: true, payload: { name: file.name, media, dataBase64 } };
  const rendered = await renderPdfPages(bytes);
  if (!rendered.ok) return { ok: false, reason: rendered.reason === "unreadable" ? "pdf_unreadable" : "pdf_page_too_large" };
  return { ok: true, payload: { name: file.name, media, dataBase64, pages: rendered.pages, pageCount: rendered.pageCount } };
}

export async function readEvents(response: Response, onEvent: (name: string, data: unknown) => void): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const step = await reader.read();
    if (step.done) return;
    buffer += decoder.decode(step.value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      let name = "message";
      let data = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event: ")) name = line.slice(7);
        if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) onEvent(name, JSON.parse(data) as unknown);
    }
  }
}

export type DocumentView = {
  docId: string;
  name: string;
  media: string;
  version: number;
  bytes: number;
  updatedAt: number;
};

export async function listDocuments(): Promise<DocumentView[]> {
  const response = await guardStale(await fetch("/api/documents", { headers: withBuildHeaders() }));
  if (!response.ok) throw new Error(`documents_${response.status}`);
  return ((await response.json()) as { documents: DocumentView[] }).documents;
}

export async function listDocumentVersions(docId: string): Promise<DocumentView[]> {
  const response = await guardStale(
    await fetch(`/api/documents/${encodeURIComponent(docId)}/versions`, { headers: withBuildHeaders() })
  );
  if (!response.ok) throw new Error(`documents_${response.status}`);
  return ((await response.json()) as { versions: DocumentView[] }).versions;
}

/** ファイルを預ける。onProgress には、送り終えた割合（0〜1）を渡す。fetch では送った量が分からないので、XMLHttpRequest を使う。 */
export async function uploadDocument(file: File, onProgress?: (ratio: number) => void): Promise<{ ok: true; document: DocumentView } | { ok: false; reason: string }> {
  if (file.size > FILE_MAX_BYTES) return { ok: false, reason: "too_large" };
  const request = new XMLHttpRequest();
  request.open("POST", "/api/documents");
  withBuildHeaders({ "x-filename": encodeURIComponent(file.name), "content-type": mediaOf(file.name, file.type) }).forEach((value, key) => request.setRequestHeader(key, value));
  request.upload.onprogress = (event) => {
    if (event.lengthComputable) onProgress?.(event.loaded / event.total);
  };
  await new Promise<void>((resolve, reject) => {
    request.onload = () => resolve();
    request.onerror = request.onabort = () => reject(new Error("network"));
    request.send(file);
  });
  if (request.status === STALE_BUILD_STATUS) {
    handleStaleBuildResponse(request.getResponseHeader(BUILD_HEADER));
    throw new Error("stale_build");
  }
  const body = ((): { document?: DocumentView; reason?: string } => {
    try {
      return JSON.parse(request.responseText) as { document?: DocumentView; reason?: string };
    } catch {
      return {};
    }
  })();
  return request.status < 300 && body.document ? { ok: true, document: body.document } : { ok: false, reason: body.reason ?? `http_${request.status}` };
}

/** 預けられなかった理由。uploaded は uploadDocument の返事で、通信できなければ null。 */
export function uploadProblem(name: string, uploaded: { ok: false; reason: string } | null): string {
  if (!uploaded) return `${name} を追加できませんでした。通信を確かめて、もう一度試してください`;
  if (uploaded.reason === "too_large") return `${name} は ${FILE_MAX_LABEL} を超えるため追加できません`;
  if (uploaded.reason === "invalid_name") return `${name} はファイル名に使用できない文字が含まれています（先頭のドットや一部の記号は使用不可）`;
  return `${name} を追加できませんでした`;
}

/** 読み取ったものを1つ置く。size は、縮めた絵の大きさ。 */
export async function putReading(docId: string, version: number, name: string, body: Blob | string, size?: { w: number; h: number }): Promise<boolean> {
  const response = await apiFetch(`/api/documents/${encodeURIComponent(docId)}/reading/${name}?v=${version}`, { method: "PUT", headers: size ? { "x-size": `${size.w}x${size.h}` } : {}, body });
  return response.ok;
}

export function thumbHref(docId: string, version: number): string {
  return `/api/documents/${encodeURIComponent(docId)}/thumb?v=${version}`;
}

export function documentHref(docId: string, version?: number): string {
  const base = `/api/documents/${encodeURIComponent(docId)}`;
  return version === undefined ? base : `${base}?v=${version}`;
}

/** 同じ配信元の成果物を、画面で開くために取る。外部 URL は取らない。 */
export async function fetchArtifact(href: string): Promise<{ bytes: Uint8Array; media: string } | null> {
  if (!isArtifactHref(href)) return null;
  const response = await guardStale(await fetch(href, { headers: withBuildHeaders() }));
  if (!response.ok) return null;
  const media = (response.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim();
  return { bytes: new Uint8Array(await response.arrayBuffer()), media };
}
