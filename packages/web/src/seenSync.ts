/**
 * 試作（ai-glow-trial.css）: 「前に見た状態」をサーバーに置き、別の端末やブラウザでも同じ状態と比べる。
 *
 * - 送る: 見た状態が変わったら（seenStore の知らせ）ためておき、次にどこかへ出す要求の見出し（x-fudo-seen）に添える。
 *   新しい通信は増やさない。タブを離れるときにまだ送っていない分があるときだけ、1回送る。
 * - 受け取る: 画面を開いたときと戻ったときの読み込み（/api/session）で、サーバーの分をもらう（x-fudo-seen-want）。
 */
import { SEEN_SAVED_EVENT, SEEN_SYNC_EVENT, browserStorage, mergeIntoStorage, type SeenEntry, type SeenScopes } from "./seenStore";

export const SEEN_HEADER = "x-fudo-seen";
export const SEEN_WANT_HEADER = "x-fudo-seen-want";
/** 見出しに載せる量の上限（文字）。超える分は次の要求に回す。 */
export const SEEN_HEADER_MAX = 6000;

export type SeenUpload = Record<string, Record<string, SeenEntry>>;

/** まだ送っていない分。置き場（key）→ 一覧 → 見た状態。 */
const pending: SeenUpload = {};

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(SEEN_SAVED_EVENT, (event) => {
    const detail = (event as CustomEvent<{ key: string; scope: string; entry: SeenEntry }>).detail;
    (pending[detail.key] ??= {})[detail.scope] = detail.entry;
  });
  // タブを離れるときだけ、残りを送る。送るものが無ければ何もしない。
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSeen();
  });
}

/**
 * 次の要求に添える見出し。添えた分は送ったものとして外す（届かなくても、次に見たときに送り直される）。
 * 上限を超える分は次に回す。
 */
export function takeSeenHeader(source: SeenUpload = pending, limit = SEEN_HEADER_MAX): string | null {
  const batch: SeenUpload = {};
  let size = 2;
  for (const [key, scopes] of Object.entries(source)) {
    for (const [scope, entry] of Object.entries(scopes)) {
      const piece = encodeURIComponent(JSON.stringify([scope, entry])).length + key.length + 8;
      if (size + piece > limit) continue;
      (batch[key] ??= {})[scope] = entry;
      size += piece;
      delete scopes[scope];
    }
    if (Object.keys(scopes).length === 0) delete source[key];
  }
  return Object.keys(batch).length > 0 ? encodeURIComponent(JSON.stringify(batch)) : null;
}

/** 要求の見出しに、送る分と「サーバーの分が欲しい」を足す。 */
export function withSeenHeaders(headers: HeadersInit | undefined, want = false): Headers {
  const next = new Headers(headers);
  const upload = takeSeenHeader();
  if (upload) next.set(SEEN_HEADER, upload);
  if (want) next.set(SEEN_WANT_HEADER, "1");
  return next;
}

/** サーバーから届いた分を、端末の置き場と、読み込み済みの置き場に渡す。 */
export function applySeen(seen: unknown): void {
  if (!seen || typeof seen !== "object") return;
  for (const [key, scopes] of Object.entries(seen as Record<string, SeenScopes>)) {
    if (!key.startsWith("fudo-ai-seen:") || !scopes || typeof scopes !== "object") continue;
    mergeIntoStorage(browserStorage(), key, scopes);
    window.dispatchEvent(new CustomEvent(SEEN_SYNC_EVENT, { detail: { key, scopes } }));
  }
}

function flushSeen(): void {
  if (Object.keys(pending).length === 0) return;
  const headers = withSeenHeaders({ "content-type": "application/json" });
  if (!headers.has(SEEN_HEADER)) return;
  void fetch("/api/seen", { method: "POST", headers: withBuildHeadersLazy(headers), body: "{}", keepalive: true }).catch(() => undefined);
}

/** api.ts の版の見出しを足す（循環 import を避けるため、api.ts が登録する）。 */
let addBuildHeaders: (headers: Headers) => HeadersInit = (headers) => headers;
export function registerBuildHeaders(add: (headers: Headers) => HeadersInit): void {
  addBuildHeaders = add;
}
function withBuildHeadersLazy(headers: Headers): HeadersInit {
  return addBuildHeaders(headers);
}
