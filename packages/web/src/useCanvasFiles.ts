/** Canvas へのファイルの追加。落とした所に枠をすぐ出し、預け終わったものから項目に替える。 */
import { CANVAS_ITEMS_MAX, assetSize, mediaOf, planCanvasEdit, putOps, sectionAt, type CanvasItem, type CanvasOp, type CanvasPoint } from "agent";
import { useCallback, useRef, useState } from "react";
import { putReading, uploadDocument, uploadProblem } from "./api";
import { canvasCalls, type RunResult } from "./canvas";
import { prepareFile, thumbOf } from "./fileReading";

/** 預けている途中のファイル。item は、預け終わったら置く項目（ref はまだない）。 */
export interface CanvasUpload {
  canvas: string;
  item: CanvasItem;
  media: string;
  /** 縮めた絵の URL。 */
  picture: string | null;
  /** 送り終えた割合（0〜1）。 */
  ratio: number;
}

/** 同時に送る数。 */
const SEND_MAX = 3;

export function useCanvasFiles(input: {
  id: string | null;
  items: { current: readonly CanvasItem[] };
  run: (ops: CanvasOp[], quiet?: boolean) => Promise<RunResult>;
  onProblem: (message: string) => void;
}) {
  const { items, run, onProblem } = input;
  const [uploads, setUploadsNow] = useState<readonly CanvasUpload[]>([]);
  const now = useRef(uploads);
  const setUploads = useCallback((change: (before: readonly CanvasUpload[]) => readonly CanvasUpload[]) => {
    now.current = change(now.current);
    setUploadsNow(now.current);
  }, []);
  const idNow = useRef(input.id);
  idNow.current = input.id;

  const add = useCallback(async (files: readonly File[], at?: CanvasPoint) => {
    const canvas = idNow.current;
    if (!canvas || files.length === 0) return;
    const sketches = await Promise.all(files.map(async (file) => {
      const media = mediaOf(file.name, file.type);
      const thumb = await thumbOf(file, file.name, media);
      return { file, media, thumb, size: assetSize({ title: file.name, media, ...(thumb ? { file: { version: 1, ready: false, thumb } } : {}) }) };
    }));
    // 絵を作っている間に別の Canvas へ移っていたら、今の配置では場所を決められない。
    if (idNow.current !== canvas) return onProblem("Canvas を切り替えたため、ファイルを追加できませんでした");
    const waiting = now.current.filter((upload) => upload.canvas === canvas).map((upload) => upload.item);
    const here = [...items.current, ...waiting];
    if (here.length + files.length > CANVAS_ITEMS_MAX) return onProblem(`1つの Canvas に置けるのは${CANVAS_ITEMS_MAX}件までです`);
    // グループの上に落としたら、その中の空いた所へ入れる。
    const group = at ? sectionAt(here, { ...at, w: 0, h: 0 }) : null;
    const plan = planCanvasEdit(here, { op: "add", items: sketches.map(({ file, size }) => ({ kind: "document", ref: "", title: file.name, ...(size ? { size } : {}) })), ...(group ? { near: group } : {}), ...(at ? { at } : {}) }, "owner");
    if (!plan.ok) return onProblem(plan.constraint);
    const jobs = plan.ops.flatMap((op) => (op.op === "put" ? [op.item] : [])).map((item, index) => ({ ...sketches[index]!, item }));
    setUploads((before) => [...before, ...jobs.map(({ item, file, media, thumb }): CanvasUpload => ({ canvas, item, media, picture: thumb ? URL.createObjectURL(thumb.blob) : null, ratio: 0 }))]);

    const send = async ({ file, media, thumb, item }: (typeof jobs)[number]) => {
      try {
        const sent = await uploadDocument(file, (ratio) => setUploads((before) => before.map((upload) => (upload.item.id === item.id ? { ...upload, ratio } : upload))));
        if (!sent.ok) return onProblem(uploadProblem(file.name, sent));
        const { docId, version, name } = sent.document;
        // 置いたときに、すぐ絵が出るように、先に置く。
        const thumbed = thumb ? await putReading(docId, version, "thumb", thumb.blob, thumb).catch(() => false) : false;
        const placed = { ...item, ref: docId, title: name };
        const done = idNow.current === canvas ? await run(putOps(items.current, placed), true) : await canvasCalls.post({ do: "apply", id: canvas, ops: [{ op: "put", item: { ...placed, section: null } }] });
        if (!done.ok) onProblem(`${file.name} は書類に追加しましたが、Canvas に置けませんでした（${done.message}）`);
        void prepareFile({ docId, version, name, media }, file, thumbed);
      } catch {
        onProblem(uploadProblem(file.name, null));
      } finally {
        setUploads((before) => before.filter((upload) => {
          if (upload.item.id !== item.id) return true;
          if (upload.picture) URL.revokeObjectURL(upload.picture);
          return false;
        }));
      }
    };
    const rest = [...jobs];
    await Promise.all(Array.from({ length: Math.min(SEND_MAX, rest.length) }, async () => {
      for (let job = rest.shift(); job; job = rest.shift()) await send(job);
    }));
  }, [items, run, onProblem, setUploads]);

  return { uploads, add };
}
