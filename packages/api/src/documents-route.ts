import { FILE_MAX_BYTES, READING_AUDIO, READING_IMAGE, READING_TEXT, fileOutlineInput, filePartsInput } from "agent";
import { createDocument, documentKey, listDocuments, listVersions, markKey, readingKey } from "./documents";

const DOC_ID = /^[0-9a-f-]{36}$/;
const MB = 1024 * 1024;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

/**
 * GET  /api/documents                          最新版の一覧
 * POST /api/documents                          新しい書類（x-filename は encodeURIComponent 済み）
 * GET  /api/documents/{docId}/versions         版の一覧
 * GET  /api/documents/{docId}?v=n              本体（v 省略で最新版）。動画のために、途中からの読み取り（Range）に応える
 * GET  /api/documents/{docId}/thumb?v=n        縮めた絵
 * PUT  /api/documents/{docId}/reading/{名前}?v=n 画面が読み取ったもの。thumb、i1〜（画像）、a1〜（音声）、t0〜（区切りの並び）、最後に outline（全体のこと）
 */
export async function documentsRoute(request: Request, url: URL, env: Env, userId: string): Promise<Response> {
  const bucket = env.DOCS;
  if (!bucket) return json(404, { reason: "docs_unconfigured" });
  const rest = url.pathname.slice("/api/documents".length).split("/").filter(Boolean);

  if (rest.length === 0) {
    if (request.method === "GET") return json(200, { documents: await listDocuments(bucket, userId) });
    if (request.method !== "POST") return json(405, { reason: "method" });
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > FILE_MAX_BYTES) return json(413, { reason: "too_large" });
    let name: string;
    try {
      name = decodeURIComponent(request.headers.get("x-filename") ?? "");
    } catch {
      return json(400, { reason: "invalid_name" });
    }
    const media = request.headers.get("content-type") ?? "";
    // 大きさが分かっていれば、メモリに広げずにそのまま置く。
    const bytes = declared > 0 && request.body ? request.body : await request.arrayBuffer();
    const created = await createDocument(bucket, userId, { name, media, bytes });
    if (!created.ok) return json(created.status, { reason: created.reason });
    return json(201, { document: created.ref });
  }

  const docId = rest[0]!;
  if (!DOC_ID.test(docId)) return json(404, { reason: "not_found" });
  const raw = url.searchParams.get("v");
  const version = raw === null ? undefined : Number(raw);
  if (version !== undefined && (!Number.isInteger(version) || version < 1)) return json(400, { reason: "invalid_version" });
  if (request.method === "PUT" && rest[1] === "reading" && rest.length === 3) return putReading(request, bucket, userId, docId, version ?? 1, rest[2]!);
  if (request.method !== "GET" || rest.length > 2) return json(404, { reason: "not_found" });
  if (rest[1] === "versions") return json(200, { versions: await listVersions(bucket, userId, docId) });
  if (rest[1] === "thumb") {
    const thumb = await bucket.get(markKey(userId, docId, version ?? 1, "thumb"));
    if (!thumb) return json(404, { reason: "not_found" });
    // 読み直すと絵が変わることがあるので、長くは覚えさせない。
    return new Response(thumb.body, { headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600" } });
  }
  if (rest.length === 2) return json(404, { reason: "not_found" });
  const wanted = version ?? (await listVersions(bucket, userId, docId)).at(-1)?.version;
  return wanted === undefined ? json(404, { reason: "document_not_found" }) : sendDocument(request, bucket, documentKey(userId, docId, wanted));
}

/** 「bytes=0-99」「bytes=100-」「bytes=-50」。読めないか、範囲の外なら null。 */
export function byteRange(header: string, size: number): { offset: number; length: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return offset < size && end >= offset ? { offset, length: end - offset + 1 } : null;
}

async function sendDocument(request: Request, bucket: R2Bucket, key: string): Promise<Response> {
  const head = await bucket.head(key);
  const name = head?.customMetadata?.name;
  if (!head || !name) return json(404, { reason: "document_not_found" });
  const headers: Record<string, string> = {
    "content-type": head.customMetadata?.media ?? "application/octet-stream",
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    "x-content-type-options": "nosniff",
    "accept-ranges": "bytes"
  };
  const asked = request.headers.get("range");
  const range = asked ? byteRange(asked, head.size) : null;
  if (asked && !range) return new Response(null, { status: 416, headers: { "content-range": `bytes */${head.size}` } });
  const object = await bucket.get(key, range ? { range } : {});
  if (!object) return json(404, { reason: "document_not_found" });
  if (!range) return new Response(object.body, { status: 200, headers: { ...headers, "content-length": String(head.size) } });
  return new Response(object.body, {
    status: 206,
    headers: { ...headers, "content-length": String(range.length), "content-range": `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}` }
  });
}

async function putReading(request: Request, bucket: R2Bucket, userId: string, docId: string, version: number, name: string): Promise<Response> {
  const limit = name === "thumb" ? MB / 2 : name === "outline" || READING_TEXT.test(name) ? MB / 2 : READING_IMAGE.test(name) ? 2 * MB : READING_AUDIO.test(name) ? 4 * MB : 0;
  if (limit === 0) return json(404, { reason: "not_found" });
  if (Number(request.headers.get("content-length") ?? "0") > limit) return json(413, { reason: "too_large" });
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > limit) return json(413, { reason: "too_large" });
  if (!(await bucket.head(documentKey(userId, docId, version)))) return json(404, { reason: "document_not_found" });
  if (name === "thumb") {
    const size = /^(\d{1,5})x(\d{1,5})$/.exec(request.headers.get("x-size") ?? "");
    if (!size) return json(400, { reason: "invalid_value" });
    await bucket.put(markKey(userId, docId, version, "thumb"), bytes, { customMetadata: { w: size[1]!, h: size[2]! }, httpMetadata: { contentType: "image/jpeg" } });
    return json(200, { ok: true });
  }
  if (name !== "outline" && !READING_TEXT.test(name)) {
    await bucket.put(readingKey(userId, docId, version, name), bytes);
    return json(200, { ok: true });
  }
  let read: unknown;
  try {
    const raw: unknown = JSON.parse(new TextDecoder().decode(bytes));
    read = name === "outline" ? fileOutlineInput(raw) : filePartsInput(raw);
  } catch {
    read = null;
  }
  if (!read) return json(400, { reason: "invalid_value" });
  await bucket.put(readingKey(userId, docId, version, name), JSON.stringify(read));
  if (name === "outline") await bucket.put(markKey(userId, docId, version, "ready"), "1");
  return json(200, { ok: true });
}
