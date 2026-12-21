/**
 * Artifact の共有リンク。D1 に、共有した時点の題と本文の写しと、有効期限を持つ。
 * 共有のページは Access の外の別 Worker（share-worker.ts）が出す。本体の Worker はリンクを作る・消すだけ。
 * 渡した時点の中身を見せる（あとで Artifact を書き直しても、渡したリンクの中身は変わらない）。
 */
import { toHtml } from "hast-util-to-html";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

const SHARE_TABLE = `CREATE TABLE IF NOT EXISTS shares (
  token TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  mode TEXT NOT NULL DEFAULT 'fixed'
)`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** 推測できない長さ（32 バイト = 256 ビット）。URL に使える文字で書く。 */
const TOKEN_BYTES = 32;
export const SHARE_PATH = "/s/";

let ready: Promise<void> | null = null;

export function ensureShareTable(db: D1Database): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await db.prepare(SHARE_TABLE).run();
      // 最初の版の表には mode が無い。足す。
      const columns = await db.prepare("PRAGMA table_info(shares)").all<{ name: string }>();
      if (!(columns.results ?? []).some((column) => column.name === "mode")) {
        await db.prepare("ALTER TABLE shares ADD COLUMN mode TEXT NOT NULL DEFAULT 'fixed'").run();
      }
    })().catch((error: unknown) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

/** fixed は共有した時点の版、latest は Artifact を書き直すたびに写しも書き直す。 */
export type ShareMode = "fixed" | "latest";

export interface ShareRow {
  token: string;
  artifactId: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  mode: ShareMode;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createShare(
  db: D1Database,
  userId: string,
  artifact: { id: string; title: string; body: string },
  days: number,
  now: number,
  mode: ShareMode = "fixed"
): Promise<ShareRow> {
  await ensureShareTable(db);
  const row: ShareRow = { token: newToken(), artifactId: artifact.id, title: artifact.title, createdAt: now, expiresAt: now + days * DAY_MS, mode };
  await db
    .prepare("INSERT INTO shares (token, user_id, artifact_id, title, body, created_at, expires_at, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(row.token, userId, row.artifactId, row.title, artifact.body, row.createdAt, row.expiresAt, mode)
    .run();
  return row;
}

/** 開けるリンク（取り消しておらず、期限前）。新しい順。 */
export async function listShares(db: D1Database, userId: string, artifactId: string, now: number): Promise<ShareRow[]> {
  await ensureShareTable(db);
  const result = await db
    .prepare("SELECT token, artifact_id, title, created_at, expires_at, mode FROM shares WHERE user_id = ? AND artifact_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC")
    .bind(userId, artifactId, now)
    .all<{ token: string; artifact_id: string; title: string; created_at: number; expires_at: number; mode: string }>();
  return (result.results ?? []).map((row) => ({
    token: row.token,
    artifactId: row.artifact_id,
    title: row.title,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    mode: row.mode === "latest" ? "latest" : "fixed"
  }));
}

/** 取り消したリンクは、写しごと消す（渡した中身を残さない）。 */
export async function revokeShare(db: D1Database, userId: string, token: string): Promise<void> {
  await ensureShareTable(db);
  await db.prepare("DELETE FROM shares WHERE user_id = ? AND token = ?").bind(userId, token).run();
}

/** Artifact を消したら、その共有リンクも写しごと消す。 */
export async function revokeArtifactShares(db: D1Database, userId: string, artifactId: string): Promise<void> {
  await ensureShareTable(db);
  await db.prepare("DELETE FROM shares WHERE user_id = ? AND artifact_id = ?").bind(userId, artifactId).run();
}

/** 期限の切れたリンクの写しを消す。定期実行の時計から呼ぶ。消した数を返す。 */
export async function purgeShares(db: D1Database, now: number): Promise<number> {
  await ensureShareTable(db);
  const result = await db.prepare("DELETE FROM shares WHERE expires_at <= ? OR revoked_at IS NOT NULL").bind(now).run();
  return Number(result.meta?.changes ?? 0);
}

type ArtifactLike = { id: string; title: string; body: string; updatedAt: number };

/**
 * 保存の前後で Artifact を見比べ、共有リンクに当てる。
 * 書き直した Artifact は「最新を見せる」リンクの写しを書き直し、消えた Artifact のリンクは消す。
 * チャットからの書き直しや削除も、画面からと同じように届く。
 */
export async function syncArtifactShares(
  db: D1Database,
  userId: string,
  before: readonly ArtifactLike[],
  after: readonly ArtifactLike[]
): Promise<void> {
  const previous = new Map(before.map((row) => [row.id, row]));
  const current = new Set(after.map((row) => row.id));
  const statements: D1PreparedStatement[] = [];
  for (const row of after) {
    const old = previous.get(row.id);
    if (!old || (old.title === row.title && old.body === row.body)) continue;
    statements.push(
      db.prepare("UPDATE shares SET title = ?, body = ? WHERE user_id = ? AND artifact_id = ? AND mode = 'latest'").bind(row.title, row.body, userId, row.id)
    );
  }
  for (const row of before) {
    if (!current.has(row.id)) statements.push(db.prepare("DELETE FROM shares WHERE user_id = ? AND artifact_id = ?").bind(userId, row.id));
  }
  if (statements.length === 0) return;
  await ensureShareTable(db);
  await db.batch(statements);
}

export type ShareLookup =
  | { status: "ok"; title: string; body: string; createdAt: number; expiresAt: number }
  | { status: "gone" };

/** 共有のページが引く。期限切れ・取り消し・ないリンクは、どれも同じ「開けない」にする（存在を漏らさない）。 */
export async function readShare(db: D1Database, token: string, now: number): Promise<ShareLookup> {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return { status: "gone" };
  await ensureShareTable(db);
  const row = await db
    .prepare("SELECT title, body, created_at, expires_at, revoked_at FROM shares WHERE token = ?")
    .bind(token)
    .first<{ title: string; body: string; created_at: number; expires_at: number; revoked_at: number | null }>();
  if (!row || row.revoked_at !== null || row.expires_at <= now) return { status: "gone" };
  return { status: "ok", title: row.title, body: row.body, createdAt: row.created_at, expiresAt: row.expires_at };
}

/** Markdown を HTML にする。生の HTML とスクリプトは通さない（rehype-sanitize の既定）。 */
/**
 * 画像は本文に埋め込んだもの（data:）だけ。外の画像を読むと、開いた人の IP や開いた時刻がその画像の持ち主に届く。
 */
const SHARE_SCHEMA = { ...defaultSchema, protocols: { ...defaultSchema.protocols, src: ["data"] } };

export function markdownToSafeHtml(markdown: string): string {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype).use(rehypeSanitize, SHARE_SCHEMA);
  const tree = processor.runSync(processor.parse(markdown)) as Parameters<typeof toHtml>[0];
  return toHtml(tree);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function dateText(ms: number): string {
  return new Date(ms).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

const PAGE_STYLE = `
:root { color-scheme: light dark; --fg: #1f2937; --sub: #6b6b6b; --line: #e5e5e5; --tint: #f5f5f5; --bg: #fff; }
@media (prefers-color-scheme: dark) { :root { --fg: #f5f5f5; --sub: #a3a3a3; --line: #333; --tint: #1f1f1f; --bg: #111; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.7 system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; }
main { max-width: 46rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
h1 { font-size: 1.6rem; line-height: 1.35; margin: 0 0 .25rem; }
.meta { color: var(--sub); font-size: .85rem; margin: 0 0 2rem; }
article h2 { font-size: 1.2rem; margin: 2rem 0 .75rem; }
article h3 { font-size: 1.05rem; margin: 1.5rem 0 .5rem; }
article p, article ul, article ol { margin: 0 0 1rem; }
article table { border-collapse: collapse; width: 100%; margin: 0 0 1.25rem; font-size: .95rem; display: block; overflow-x: auto; }
article th, article td { border: 1px solid var(--line); padding: .45rem .7rem; text-align: left; vertical-align: top; }
article th { background: var(--tint); font-weight: 600; }
article code { background: var(--tint); padding: .1rem .3rem; border-radius: .25rem; }
article a { color: inherit; }
footer { margin-top: 3rem; color: var(--sub); font-size: .8rem; }
`;

/** 共有のページ。スクリプトは持たず、外のものを読み込まない（CSP で止める）。 */
export function sharePage(share: ShareLookup): Response {
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-robots-tag": "noindex, nofollow",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  };
  if (share.status !== "ok") {
    const body = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>開けないリンク</title><style>${PAGE_STYLE}</style></head><body><main><h1>このリンクは開けません</h1><p class="meta">有効期限が切れたか、共有リンクが削除されました。送った人に新しいリンクを頼んでください。</p></main></body></html>`;
    return new Response(body, { status: 410, headers });
  }
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(share.title)}</title><style>${PAGE_STYLE}</style></head><body><main><h1>${escapeHtml(share.title)}</h1><p class="meta">${escapeHtml(dateText(share.createdAt))} に共有・${escapeHtml(dateText(share.expiresAt))} まで</p><article>${markdownToSafeHtml(share.body)}</article><footer>このページはリンクを知っている人だけが開けます。期限を過ぎると開けなくなります。</footer></main></body></html>`;
  return new Response(html, { status: 200, headers });
}

/** 共有のページの URL の元。本番は Access の外の別 Worker。手元は開いている画面と同じ元。 */
export function shareOrigin(env: { FUDO_SHARE_ORIGIN?: string }, request: Request): string {
  const configured = env.FUDO_SHARE_ORIGIN?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const origin = request.headers.get("Origin");
  return origin ?? new URL(request.url).origin;
}
