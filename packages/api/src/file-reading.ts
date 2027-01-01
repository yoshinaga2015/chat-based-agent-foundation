/** read_file の中身。画面が読み取って置いた区切りを返し、画像と音声は、頼まれたときに初めて文字に起こして残す。 */
import { FILE_KIND_LABEL, FILE_PARTS_STEP, FILE_PART_CHARS, describePicture, fileKind, fileOutlineInput, filePartsInput, transcribeAudio, type FileAsk, type FileOutline, type FilePart, type FileReader, type FileReading } from "agent";
import { documentReading } from "agent/fileParts";
import { listDocuments, listVersions, readDocument, readingKey, type DocumentRef } from "./documents";

/** 1回に返す文の長さ。JSON にしたときの字数で数え、ツールの結果の上限（TOOL_RESULT_CHARS）に収める。 */
const REPLY_CHARS = 6_500;
/** 1回に文字へ起こす画像と音声の数。1枚に15秒ほどかかるので、並べて走らせる。 */
const SEE_MAX = 4;
const LIST_MAX = 50;
/** 画面を通らずに置かれたファイルを、ここで読む大きさの上限。 */
const HERE_MAX_BYTES = 20 * 1024 * 1024;
const PICTURE_MAX_BYTES = 4 * 1024 * 1024;
const PICTURE_MEDIA = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** 預けてすぐに聞かれたら、画面の読み取りが済むのを少し待つ。 */
const FRESH_MS = 3 * 60_000;
const WAIT_STEP_MS = 2_000;
const WAIT_STEPS = 9;

const fail = (reason: string, constraint: string) => ({ ok: false, reason, detail: { constraint } });
const cut = (text: string) => [...text].slice(0, FILE_PART_CHARS).join("");

/** 読み取りの全体のことと、頼まれた所からの区切り。 */
type Opened = FileOutline & { total: number; parts: FilePart[] };

const opened = (reading: FileReading, from: number): Opened => ({ ...reading, total: reading.parts.length, parts: reading.parts.slice(from - 1) });

interface Waiting {
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}
const REAL: Waiting = { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now: () => Date.now() };

export function fileReaderFor(bucket: R2Bucket, userId: string, clock: Waiting = REAL): FileReader {
  const kept = async <T>(ref: DocumentRef, name: string, read: (raw: unknown) => T | null): Promise<T | null> => {
    const object = await bucket.get(readingKey(userId, ref.docId, ref.version, name));
    if (!object) return null;
    try {
      return read(JSON.parse(await object.text()));
    } catch {
      return null;
    }
  };

  /** 置いてある読み取り。開くのは、頼まれた区切りのある所と、その次まで。 */
  const stored = async (ref: DocumentRef, from: number): Promise<Opened | null> => {
    const outline = await kept(ref, "outline", fileOutlineInput);
    if (!outline) return null;
    const step = Math.floor((from - 1) / FILE_PARTS_STEP);
    const names = [step, step + 1].filter((at) => at * FILE_PARTS_STEP < outline.total).map((at) => `t${at}`);
    const chunks = await Promise.all(names.map((name) => kept(ref, name, filePartsInput)));
    return { ...outline, parts: chunks.flatMap((chunk) => chunk ?? []).slice(from - 1 - step * FILE_PARTS_STEP) };
  };

  const openFile = async (ref: DocumentRef, from: number): Promise<Opened | null> => {
    const ready = await stored(ref, from);
    if (ready) return ready;
    const here = (reading: FileReading) => opened(reading, from);
    const kind = fileKind(ref.name, ref.media);
    if (["text", "sheet", "word", "slides"].includes(kind)) {
      if (ref.bytes > HERE_MAX_BYTES) return here({ parts: [], note: "大きいので、画面で読み取るまで読めない。利用者がこのファイルを Canvas に置くと、画面が読み取る" });
      const doc = await readDocument(bucket, userId, ref.docId, ref.version);
      const reading = doc ? documentReading(ref.name, ref.media, new Uint8Array(doc.bytes)) : null;
      return reading ? here(reading) : null;
    }
    if (kind === "other") return here({ parts: [], note: "この形式は読めない。読めるのは、画像、PDF、動画、音声、Word、Excel、PowerPoint、テキスト" });
    if (kind === "image" && PICTURE_MEDIA.includes(ref.media) && ref.bytes <= PICTURE_MAX_BYTES) return here({ parts: [{ label: "画像", image: "i0" }] });
    for (let step = 0; step < WAIT_STEPS && clock.now() - ref.updatedAt < FRESH_MS; step += 1) {
      await clock.sleep(WAIT_STEP_MS);
      const late = await stored(ref, from);
      if (late) return late;
    }
    return null;
  };

  /** 画像か音声を、文字にする。look がなければ残しておき、次からは呼び直さない。 */
  const seeing = async (ref: DocumentRef, part: FilePart, look: string | undefined): Promise<string> => {
    const name = part.image ?? part.audio!;
    const keep = readingKey(userId, ref.docId, ref.version, `${name}.txt`);
    const asked = part.image ? look : undefined;
    if (!asked) {
      const seen = await bucket.get(keep);
      if (seen) return seen.text();
    }
    // i0 は、元の画像そのもの。
    const original = name === "i0" ? await readDocument(bucket, userId, ref.docId, ref.version) : null;
    const bytes = original?.bytes ?? (await (await bucket.get(readingKey(userId, ref.docId, ref.version, name)))?.arrayBuffer());
    if (!bytes) return "（読み取れなかった）";
    try {
      const text = part.image
        ? await describePicture(new Uint8Array(bytes), original ? ref.media : "image/jpeg", { hint: `ファイル「${ref.name}」の${part.label}。`, ...(asked ? { look: asked } : {}) })
        : await transcribeAudio(new Uint8Array(bytes));
      if (text === null || (part.image && !text)) return "（読み取れなかった。時間を置いて試す）";
      const said = cut(text || "（話し声はない）");
      if (!asked) await bucket.put(keep, said);
      return said;
    } catch (error) {
      console.warn(`file seeing failed: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
      return "（読み取れなかった。時間を置いて試す）";
    }
  };

  const list = async () => {
    const documents = await listDocuments(bucket, userId);
    return {
      ok: true,
      files: documents.slice(0, LIST_MAX).map((doc) => ({ id: doc.docId, name: doc.name, kind: FILE_KIND_LABEL[fileKind(doc.name, doc.media)], added: new Date(doc.updatedAt + 9 * 3_600_000).toISOString().slice(0, 16).replace("T", " ") })),
      ...(documents.length > LIST_MAX ? { more: documents.length - LIST_MAX } : {}),
      ...(documents.length === 0 ? { note: "預けてあるファイルはない" } : {})
    };
  };

  return async (ask: FileAsk) => {
    if (!ask.id) return list();
    const ref = /^[0-9a-f-]{36}$/.test(ask.id) ? (await listVersions(bucket, userId, ask.id)).at(-1) : undefined;
    if (!ref) return fail("record_not_found", "その id のファイルはない。id を省くと一覧が返る");
    const from = ask.from ?? 1;
    const reading = await openFile(ref, from);
    if (!reading) return fail("not_ready", "中身の読み取りが、まだ済んでいない。利用者がこのファイルを Canvas に置いて開いておくと、画面が読み取る");
    const { parts, total, note, sections } = reading;
    if (total === 0) return fail("unreadable", note ?? "読める中身がない");
    if (from > total) return fail("invalid_value", `区切りは${total}まで`);
    if (parts.length === 0) return fail("unavailable", "この区切りは、いまは読めない");

    const needs = (part: FilePart) => Boolean(part.audio || (part.image && (!part.text || ask.look)));
    const picked: FilePart[] = [];
    let size = 0;
    for (const part of parts) {
      const next = size + JSON.stringify(part.text ?? "").length;
      if (picked.length > 0 && (next > REPLY_CHARS || (needs(part) && picked.filter(needs).length >= SEE_MAX))) break;
      picked.push(part);
      size = next;
    }
    const texts = await Promise.all(picked.map(async (part) => [part.text, needs(part) ? await seeing(ref, part, ask.look) : ""].filter(Boolean).join("\n")));
    const shown: string[] = [];
    let used = 0;
    for (const [index, text] of texts.entries()) {
      const block = `【${picked[index]!.label}】\n${text}`.slice(0, REPLY_CHARS);
      const length = JSON.stringify(block).length;
      // 起こした文が長ければ、残りは次の回に回す。起こした文は残してあるので、呼び直しにはならない。
      if (shown.length > 0 && used + length > REPLY_CHARS) break;
      shown.push(block);
      used += length;
    }
    const next = from + shown.length;
    return {
      ok: true,
      file: { id: ref.docId, name: ref.name, kind: FILE_KIND_LABEL[fileKind(ref.name, ref.media)] },
      text: shown.join("\n\n"),
      ...(next <= total ? { next, remaining: total - next + 1 } : {}),
      ...(from === 1 && sections ? { sections } : {}),
      ...(note ? { note } : {})
    };
  };
}
