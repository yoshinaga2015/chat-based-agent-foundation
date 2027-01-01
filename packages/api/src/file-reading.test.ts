import { installAi, type AiBinding } from "agent";
import { afterEach, describe, expect, it } from "vitest";
import { createDocument, listFiles } from "./documents";
import { byteRange, documentsRoute } from "./documents-route";
import { fileReaderFor } from "./file-reading";
import { memoryBucket } from "./r2-fake";

const USER = "u1";
const text = (value: string) => new TextEncoder().encode(value).buffer as ArrayBuffer;
const call = (bucket: R2Bucket, method: string, path: string, body?: string, headers: Record<string, string> = {}) => {
  const url = new URL(`http://local/api/documents${path}`);
  return documentsRoute(new Request(url, { method, headers, ...(body === undefined ? {} : { body }) }), url, { DOCS: bucket } as unknown as Env, USER);
};
/** 待つ間に、時計だけを進める。 */
const clock = (onSleep: () => void | Promise<void> = () => undefined) => ({ now: () => 2_000, sleep: async () => { await onSleep(); } });

function fakeAi() {
  const calls: { model: string; prompt: string }[] = [];
  installAi({
    run: async (model: string, input: unknown) => {
      const content = (input as { messages?: { content: { text?: string }[] }[] }).messages?.[0]?.content;
      calls.push({ model, prompt: content?.[0]?.text ?? "" });
      return model.includes("whisper") ? { text: "こんにちは" } : { choices: [{ message: { content: `見えたもの${calls.length}` } }] };
    }
  } as unknown as AiBinding);
  return calls;
}
afterEach(() => installAi(null));

/** 画面が置くのと同じ形で、読み取りを置く。 */
async function putRead(bucket: R2Bucket, docId: string, { parts, ...outline }: { parts: unknown[]; note?: string }) {
  for (let at = 0; at < parts.length; at += 10) expect((await call(bucket, "PUT", `/${docId}/reading/t${at / 10}?v=1`, JSON.stringify(parts.slice(at, at + 10)))).status).toBe(200);
  expect((await call(bucket, "PUT", `/${docId}/reading/outline?v=1`, JSON.stringify({ ...outline, total: parts.length }))).status).toBe(200);
}

async function file(bucket: R2Bucket, name: string, media: string, read?: { parts: unknown[]; note?: string }, body = "x") {
  const made = await createDocument(bucket, USER, { name, media, bytes: text(body) });
  if (!made.ok) throw new Error(made.reason);
  const { docId } = made.ref;
  if (read) await putRead(bucket, docId, read);
  return docId;
}

describe("預けたファイルの受け渡し", () => {
  it("途中からの読み取りに応える", async () => {
    const bucket = memoryBucket();
    const docId = await file(bucket, "a.mp4", "video/mp4", undefined, "0123456789");
    const part = await call(bucket, "GET", `/${docId}`, undefined, { range: "bytes=2-4" });
    expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 2-4/10", "234"]);
    expect((await call(bucket, "GET", `/${docId}`, undefined, { range: "bytes=20-" })).status).toBe(416);
    const whole = await call(bucket, "GET", `/${docId}`);
    expect([whole.status, whole.headers.get("x-content-type-options"), await whole.text()]).toEqual([200, "nosniff", "0123456789"]);
    expect([byteRange("bytes=-3", 10), byteRange("bytes=8-99", 10), byteRange("bytes=5-2", 10), byteRange("items=1-2", 10)]).toEqual([{ offset: 7, length: 3 }, { offset: 8, length: 2 }, null, null]);
  });

  it("縮めた絵と読み取りの印を、一覧に添える", async () => {
    const bucket = memoryBucket();
    const docId = await file(bucket, "a.png", "image/png");
    expect((await listFiles(bucket, USER))[0]!.file).toEqual({ version: 1, ready: false });
    await call(bucket, "PUT", `/${docId}/reading/thumb?v=1`, "jpeg", { "x-size": "960x480" });
    await putRead(bucket, docId, { parts: [] });
    expect((await listFiles(bucket, USER)).map((row) => [row.docId, row.file])).toEqual([[docId, { version: 1, ready: true, thumb: { w: 960, h: 480 } }]]);
    const thumb = await call(bucket, "GET", `/${docId}/thumb?v=1`);
    expect([thumb.headers.get("content-type"), await thumb.text()]).toEqual(["image/jpeg", "jpeg"]);
  });

  it("決めた名前と形のほかは、置かない", async () => {
    const bucket = memoryBucket();
    const docId = await file(bucket, "a.png", "image/png");
    const before = bucket.keys();
    const other = "00000000-0000-4000-8000-000000000000";
    const statuses = [];
    for (const [path, body, headers] of [[`/${docId}/reading/x1`, "a"], [`/${docId}/reading/thumb`, "a"], [`/${docId}/reading/t0`, "{"], [`/${docId}/reading/outline`, "{}"], [`/${docId}/reading/i1?v=2`, "a"], [`/${other}/reading/i1`, "a"], [`/${docId}/reading/i1`, "a", { "content-length": "9999999" }]] as [string, string, Record<string, string>?][]) statuses.push((await call(bucket, "PUT", path, body, headers ?? {})).status);
    expect(statuses).toEqual([404, 400, 400, 400, 404, 404, 413]);
    expect(bucket.keys()).toEqual(before);
  });
});

describe("read_file", () => {
  it("一覧を返し、ない id は断る", async () => {
    const bucket = memoryBucket();
    const read = fileReaderFor(bucket, USER, clock());
    expect(await read({})).toMatchObject({ ok: true, files: [], note: "預けてあるファイルはない" });
    const docId = await file(bucket, "売上.xlsx", "");
    expect(await read({})).toMatchObject({ files: [{ id: docId, name: "売上.xlsx", kind: "Excel" }] });
    expect(await read({ id: "nope" })).toMatchObject({ ok: false, reason: "record_not_found" });
  });

  it("長いものは、ツールの結果に収まる長さで区切って返す", async () => {
    const bucket = memoryBucket();
    const parts = Array.from({ length: 25 }, (_, index) => ({ label: `${index + 1}ページ`, text: "あ".repeat(index < 21 ? 200 : 2_500) }));
    const read = fileReaderFor(bucket, USER, clock());
    const id = await file(bucket, "a.pdf", "application/pdf", { parts });
    const seen: string[] = [];
    let from: number | undefined;
    for (let turn = 0; turn < 9; turn += 1) {
      const out = (await read({ id, ...(from ? { from } : {}) })) as { text: string; next?: number };
      expect(JSON.stringify(out).length).toBeLessThan(8_000);
      seen.push(...out.text.match(/【\d+ページ】/g)!);
      from = out.next;
      if (!from) break;
    }
    expect(seen).toEqual(parts.map((part) => `【${part.label}】`));
    expect((await read({ id, from: 23 }))["text"]).toContain("【23ページ】");
    expect(await read({ id, from: 26 })).toMatchObject({ ok: false, reason: "invalid_value" });
  });

  it("画像と音声は1度だけ文字に起こし、見たいことがあれば見直す", async () => {
    const calls = fakeAi();
    const bucket = memoryBucket();
    const id = await file(bucket, "a.mp4", "video/mp4", { parts: [{ label: "映像 0:01", image: "i1" }, { label: "音声 0:00〜0:05", audio: "a1" }], note: "抜き出したコマだけ" });
    for (const name of ["i1", "a1"]) await call(bucket, "PUT", `/${id}/reading/${name}?v=1`, "bytes");
    const read = fileReaderFor(bucket, USER, clock());
    const first = await read({ id });
    expect(first).toMatchObject({ ok: true, file: { kind: "動画" }, note: "抜き出したコマだけ" });
    expect(first["text"]).toMatch(/【映像 0:01】\n見えたもの\d\n\n【音声 0:00〜0:05】\nこんにちは/);
    expect(await read({ id })).toEqual(first);
    expect(calls).toHaveLength(2);
    await read({ id, look: "ひびの有無" });
    expect(calls).toHaveLength(3);
    expect(calls[2]!.prompt).toContain("ひびの有無");
  });

  it("文が埋め込まれた PDF は、見たいことがあるときだけ絵を見る", async () => {
    const calls = fakeAi();
    const bucket = memoryBucket();
    const id = await file(bucket, "a.pdf", "application/pdf", { parts: [{ label: "1ページ", text: "本文", image: "i1" }] });
    await call(bucket, "PUT", `/${id}/reading/i1?v=1`, "bytes");
    const read = fileReaderFor(bucket, USER, clock());
    expect(await read({ id })).toMatchObject({ text: "【1ページ】\n本文" });
    expect(calls).toHaveLength(0);
    expect(await read({ id, look: "図の色" })).toMatchObject({ text: "【1ページ】\n本文\n見えたもの1" });
  });

  it("起こせなかったものは残さず、次に試せる", async () => {
    const bucket = memoryBucket();
    const id = await file(bucket, "a.png", "image/png", { parts: [{ label: "画像", image: "i1" }] });
    await call(bucket, "PUT", `/${id}/reading/i1?v=1`, "bytes");
    installAi({ run: async () => { throw new Error("quota"); } } as unknown as AiBinding);
    const read = fileReaderFor(bucket, USER, clock());
    expect((await read({ id }))["text"]).toContain("読み取れなかった");
    fakeAi();
    expect((await read({ id }))["text"]).toContain("見えたもの");
  });

  it("画面を通らずに置かれた文書は、ここで読む", async () => {
    const bucket = memoryBucket();
    const id = await file(bucket, "覚え書き.md", "", undefined, "# 題\n中身");
    expect(await fileReaderFor(bucket, USER, clock())({ id })).toMatchObject({ text: "【全文】\n# 題\n中身" });
  });

  it("預けてすぐなら読み取りを待ち、済まなければ、まだだと返す", async () => {
    const bucket = memoryBucket();
    const id = await file(bucket, "a.pdf", "application/pdf");
    let slept = 0;
    const late = fileReaderFor(bucket, USER, clock(async () => {
      slept += 1;
      if (slept === 2) await putRead(bucket, id, { parts: [{ label: "1ページ", text: "本文" }] });
    }));
    expect(await late({ id })).toMatchObject({ ok: true });
    expect(slept).toBe(2);
    const other = await file(bucket, "b.pdf", "application/pdf");
    expect(await fileReaderFor(bucket, USER, clock())({ id: other })).toMatchObject({ ok: false, reason: "not_ready" });
    const broken = await file(bucket, "c.pdf", "application/pdf", { parts: [], note: "パスワードが付いている" });
    expect(await fileReaderFor(bucket, USER, clock())({ id: broken })).toMatchObject({ ok: false, reason: "unreadable", detail: { constraint: "パスワードが付いている" } });
  });
});
