/**
 * 預けたファイルを、画面（ブラウザ）で1回だけ読み取る。縮めた絵、区切りごとの文、文字に起こす前の画像と音声に分けて置く。
 * サーバーでは PDF を描くことも動画を開くこともできない。ここで済ませれば、だれが聞いても、置いてあるものを読むだけになる。
 * 画像と音声を文字にするのは、エージェントが読もうとしたとき（api の file-reading.ts）。
 */
import { FILE_PARTS_MAX, FILE_PARTS_STEP, FILE_PART_CHARS, fileKind, type FilePart, type FileReading } from "agent";
import { apiFetch, documentHref, putReading } from "./api";
import { LONG_SIDE_PX, drawPdfPage, embeddedText, jpegWithin, openPdf } from "./pdfPages";

const MB = 1024 * 1024;
const THUMB_SIDE = 960;
const THUMB_MAX_BYTES = MB / 2;
const PICTURE_MAX_BYTES = 1.5 * MB;
/** 画像でも残す PDF のページ数。文字が埋め込まれていれば、この先のページも文は読む。 */
const PDF_PICTURES = 20;
/** 動画から抜き出すコマ。4コマを1枚にまとめ、見る回数を減らす。 */
const FRAMES_MAX = 12;
const SHEET_COLUMNS = 2;
const SHEET_FRAMES = SHEET_COLUMNS * SHEET_COLUMNS;
const SEEK_MS = 8_000;
const SOUND_RATE = 16_000;
const SOUND_STEP_S = 60;
/** 声を読む長さの上限と、音を開く長さの上限。開くときは、全体をメモリに広げる。 */
const SOUND_MAX_S = 20 * 60;
const SOUND_OPEN_MAX_S = 60 * 60;

export interface Thumb {
  blob: Blob;
  w: number;
  h: number;
}

interface Read {
  reading: FileReading;
  files: Map<string, Blob>;
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
    work.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

/** 縮めて描く。透けた所は白くする（JPEG では黒くなる）。 */
function shrink(source: CanvasImageSource, width: number, height: number, side: number): HTMLCanvasElement {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const draw = canvas.getContext("2d")!;
  draw.fillStyle = "#ffffff";
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 大きさが分からない絵（SVG の一部）は、正方形として描く。 */
async function withImage<T>(file: Blob, use: (image: HTMLImageElement, w: number, h: number) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await use(image, image.naturalWidth || 512, image.naturalHeight || 512);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function withVideo<T>(file: Blob, use: (video: HTMLVideoElement, seconds: number) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  const on = (name: string, start: () => void) => within(new Promise<void>((resolve, reject) => {
    video.addEventListener(name, () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new Error("unreadable")), { once: true });
    start();
  }), SEEK_MS);
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    await on("loadeddata", () => {
      video.src = url;
      video.load();
    });
    // 画面の録画には、長さが書かれていないものがある。終わりまで飛ばすと分かる。
    if (!Number.isFinite(video.duration)) await on("durationchange", () => { video.currentTime = 1e7; });
    return await use(video, Number.isFinite(video.duration) ? video.duration : 0);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function seek(video: HTMLVideoElement, seconds: number): Promise<void> {
  if (Math.abs(video.currentTime - seconds) < 0.01) return;
  await within(new Promise<void>((resolve) => {
    video.addEventListener("seeked", () => resolve(), { once: true });
    video.currentTime = seconds;
  }), SEEK_MS);
}

/** 盤面に出す縮めた絵。絵にできないファイルは null。 */
export async function thumbOf(file: Blob, name: string, media: string): Promise<Thumb | null> {
  const kind = fileKind(name, media);
  const thumb = async (canvas: HTMLCanvasElement): Promise<Thumb | null> => {
    const blob = await jpegWithin(canvas, THUMB_MAX_BYTES);
    return blob ? { blob, w: canvas.width, h: canvas.height } : null;
  };
  try {
    if (kind === "image") return await withImage(file, (image, w, h) => thumb(shrink(image, w, h, THUMB_SIDE)));
    if (kind === "video") {
      return await withVideo(file, async (video, seconds) => {
        if (!video.videoWidth) return null;
        // 初めのコマは、真っ黒なことが多い。
        await seek(video, Math.min(1, seconds / 10));
        return thumb(shrink(video, video.videoWidth, video.videoHeight, THUMB_SIDE));
      });
    }
    if (kind === "pdf") {
      const task = await openPdf(new Uint8Array(await file.arrayBuffer()));
      try {
        return await thumb(await drawPdfPage(await (await task.promise).getPage(1), THUMB_SIDE));
      } finally {
        await task.destroy();
      }
    }
  } catch {
    // 絵にできなくても、ファイルは預けられる。
  }
  return null;
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

async function readImage(file: Blob): Promise<Read> {
  return withImage(file, async (image, w, h) => {
    const blob = await jpegWithin(shrink(image, w, h, LONG_SIDE_PX), PICTURE_MAX_BYTES);
    return blob ? { reading: { parts: [{ label: "画像", image: "i1" }] }, files: new Map([["i1", blob]]) } : { reading: { parts: [], note: "画像を縮められなかった" }, files: new Map() };
  });
}

async function readPdf(file: Blob): Promise<Read> {
  const files = new Map<string, Blob>();
  const parts: FilePart[] = [];
  let blank = 0;
  const task = await openPdf(new Uint8Array(await file.arrayBuffer()));
  try {
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages && parts.length < FILE_PARTS_MAX; number += 1) {
      const page = await pdf.getPage(number);
      const text = await embeddedText(page, FILE_PART_CHARS * 4).catch(() => null);
      const picture = number <= PDF_PICTURES ? await drawPdfPage(page, LONG_SIDE_PX).then((canvas) => jpegWithin(canvas, PICTURE_MAX_BYTES)).catch(() => null) : null;
      page.cleanup();
      if (picture) files.set(`i${number}`, picture);
      const chars = [...(text ?? "")];
      // 1ページが長ければ、分ける。絵は、初めの区切りにだけ付ける。
      for (let at = 0; at < Math.max(1, chars.length); at += FILE_PART_CHARS) {
        const chunk = chars.slice(at, at + FILE_PART_CHARS).join("");
        if (chunk || picture) parts.push({ label: `${number}ページ`, ...(chunk ? { text: chunk } : {}), ...(picture && at === 0 ? { image: `i${number}` } : {}) });
        else blank += 1;
      }
    }
    const notes = [
      blank > 0 ? `文字が埋め込まれていないページのうち、${blank}ページは読んでいない（画像で読むのは先頭の${PDF_PICTURES}ページまで）` : "",
      parts.length >= FILE_PARTS_MAX ? "長いので、後ろのほうは読んでいない" : ""
    ].filter(Boolean).join("。");
    return { reading: { parts: parts.slice(0, FILE_PARTS_MAX), ...(notes ? { note: notes } : {}) }, files };
  } finally {
    await task.destroy();
  }
}

/** 何秒の所のコマを抜き出すか。短い動画は少なく、長い動画は全体から均等に。 */
export function frameTimes(seconds: number): number[] {
  const count = Math.min(FRAMES_MAX, Math.max(1, Math.ceil(seconds / 3)));
  return Array.from({ length: count }, (_, index) => ((index + 0.5) * seconds) / count);
}

async function readFrames(file: Blob, files: Map<string, Blob>): Promise<{ parts: FilePart[]; seconds: number }> {
  return withVideo(file, async (video, seconds) => {
    const parts: FilePart[] = [];
    if (!video.videoWidth) return { parts, seconds };
    const times = frameTimes(seconds);
    for (let at = 0; at < times.length; at += SHEET_FRAMES) {
      const shown = times.slice(at, at + SHEET_FRAMES);
      const columns = Math.min(SHEET_COLUMNS, shown.length);
      const cell = LONG_SIDE_PX / columns;
      const scale = Math.min(1, cell / Math.max(video.videoWidth, video.videoHeight));
      const [w, h] = [Math.round(video.videoWidth * scale), Math.round(video.videoHeight * scale)];
      const sheet = document.createElement("canvas");
      sheet.width = w * columns;
      sheet.height = h * Math.ceil(shown.length / columns);
      const draw = sheet.getContext("2d")!;
      for (const [index, time] of shown.entries()) {
        await seek(video, time);
        draw.drawImage(video, (index % columns) * w, Math.floor(index / columns) * h, w, h);
      }
      const blob = await jpegWithin(sheet, PICTURE_MAX_BYTES);
      if (!blob) continue;
      const name = `i${files.size + 1}`;
      files.set(name, blob);
      parts.push({ label: `映像 ${shown.map(clock).join("、")} の${shown.length}コマ${shown.length > 1 ? "（左上から右、次に下の順）" : ""}`, image: name });
    }
    return { parts, seconds };
  });
}

/** 16 ビットの WAV にする。音声を文字にするモデルは、この形を読める。 */
export function wavOf(samples: Float32Array, rate: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at: number, text: string) => [...text].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  word(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (const [index, sample] of samples.entries()) view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
  return view.buffer;
}

const isSilent = (samples: Float32Array): boolean => samples.every((sample) => Math.abs(sample) < 0.01);

async function readSound(file: Blob, files: Map<string, Blob>): Promise<{ parts: FilePart[]; note: string }> {
  let sound: AudioBuffer;
  try {
    sound = await new OfflineAudioContext(1, 1, SOUND_RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    return { parts: [], note: "音声は入っていないか、読めない形式" };
  }
  const mixed = new Float32Array(Math.min(sound.length, SOUND_MAX_S * SOUND_RATE));
  for (let channel = 0; channel < sound.numberOfChannels; channel += 1) {
    const data = sound.getChannelData(channel);
    for (let index = 0; index < mixed.length; index += 1) mixed[index]! += data[index]! / sound.numberOfChannels;
  }
  const parts: FilePart[] = [];
  for (let at = 0; at < mixed.length; at += SOUND_STEP_S * SOUND_RATE) {
    const chunk = mixed.subarray(at, at + SOUND_STEP_S * SOUND_RATE);
    if (isSilent(chunk)) continue;
    const name = `a${parts.length + 1}`;
    files.set(name, new Blob([wavOf(chunk, SOUND_RATE)], { type: "audio/wav" }));
    parts.push({ label: `音声 ${clock(at / SOUND_RATE)}〜${clock((at + chunk.length) / SOUND_RATE)}`, audio: name });
  }
  return { parts, note: parts.length === 0 ? "音声は無音" : sound.length > mixed.length ? `音声は先頭の${SOUND_MAX_S / 60}分まで読んだ` : "" };
}

async function readMovie(file: Blob): Promise<Read> {
  const files = new Map<string, Blob>();
  const frames = await readFrames(file, files).catch(() => ({ parts: [] as FilePart[], seconds: 0 }));
  const sound = frames.seconds > SOUND_OPEN_MAX_S ? { parts: [], note: `${SOUND_OPEN_MAX_S / 60}分を超えるので、音声は読んでいない` } : await readSound(file, files);
  const notes = [frames.parts.length > 0 ? `映像は${clock(frames.seconds)}のうち、抜き出したコマだけを見ている` : "映像は、このブラウザでは開けない形式", sound.note].filter(Boolean).join("。");
  return { reading: { parts: [...frames.parts, ...sound.parts], note: notes }, files };
}

async function readAudio(file: Blob): Promise<Read> {
  const files = new Map<string, Blob>();
  const sound = await readSound(file, files);
  return { reading: { parts: sound.parts, ...(sound.note ? { note: sound.note } : {}) }, files };
}

async function readFile(file: Blob, name: string, media: string): Promise<Read> {
  const only = (reading: FileReading): Read => ({ reading, files: new Map() });
  const kind = fileKind(name, media);
  try {
    if (kind === "image") return await readImage(file);
    if (kind === "pdf") return await readPdf(file);
    if (kind === "video") return await readMovie(file);
    if (kind === "audio") return await readAudio(file);
  } catch {
    return only({ parts: [], note: kind === "pdf" ? "PDF を開けなかった。壊れているか、パスワードが付いている" : "このブラウザでは開けない形式" });
  }
  const { documentReading } = await import("agent/fileParts");
  return only(documentReading(name, media, new Uint8Array(await file.arrayBuffer())) ?? { parts: [], note: "この形式は読めない" });
}

interface Target {
  docId: string;
  name: string;
  media: string;
  version: number;
}

/** 始めた読み取り。開き直すまで、同じファイルを2度読み取らない。 */
const started = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();

/**
 * 読み取って置く。重いので1つずつ行う。file がなければ、預けてあるものを取りに行く。thumbed なら、縮めた絵はもう置いてある。
 * 途中で画面を閉じたときは、次に Canvas を開いたときに、もう一度行う（FileView の ready が false のまま残る）。
 */
export function prepareFile(target: Target, file?: Blob, thumbed = false): Promise<boolean> {
  const key = `${target.docId}@${target.version}`;
  if (started.has(key)) return Promise.resolve(false);
  started.add(key);
  const work = queue.then(async (): Promise<boolean> => {
    const source = file ?? (await (await apiFetch(documentHref(target.docId, target.version))).blob());
    const thumb = thumbed ? null : await thumbOf(source, target.name, target.media);
    if (thumb) await putReading(target.docId, target.version, "thumb", thumb.blob, thumb);
    const { reading, files } = await readFile(source, target.name, target.media);
    for (const [name, blob] of files) if (!(await putReading(target.docId, target.version, name, blob))) return false;
    const { parts, ...outline } = reading;
    for (let at = 0; at < parts.length; at += FILE_PARTS_STEP) if (!(await putReading(target.docId, target.version, `t${at / FILE_PARTS_STEP}`, JSON.stringify(parts.slice(at, at + FILE_PARTS_STEP))))) return false;
    // 全体のことは最後に置く。これがあれば、読み取りは済んでいる。
    return putReading(target.docId, target.version, "outline", JSON.stringify({ ...outline, total: parts.length }));
  }).catch(() => false);
  queue = work;
  return work;
}
