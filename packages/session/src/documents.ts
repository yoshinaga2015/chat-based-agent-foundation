// 添付の観察文をパックに渡して台帳へ写させる。結果は対話モデルへの入力の末尾に足す。
import {
  decodeAttachment,
  domainComplete,
  domainPack,
  type ChatConfig,
  type Desk,
  type SpeakAttachment,
  type UiPart
} from "agent";

/** 原本の置き場。api が R2 を包んで渡す。 */
export interface DocumentStore {
  put(key: string, bytes: Uint8Array, media: string): Promise<void>;
}

export interface AttachedDocument {
  attachment: SpeakAttachment;
  docId: string;
}

export interface DocumentReading {
  desk: Desk;
  notes: string[];
  tokens: number;
  /** パックが返答のあとに置く部品。 */
  ui: UiPart[];
}

/**
 * observations は添付ごとの観察文（documents と同じ並び）。資料は1件ずつ、その資料の観察文だけで読む。
 * 一緒に添えた資料の docId（batch）も渡し、同じ記録の資料がまとめて来たかをパックが見分けられるようにする。
 */
export async function readAttachedDocuments(
  desk: Desk,
  documents: readonly AttachedDocument[],
  observations: readonly (string | null)[],
  config: ChatConfig,
  now: number,
  store: DocumentStore | undefined,
  onDocument?: (index: number) => void
): Promise<DocumentReading> {
  const pack = domainPack();
  if (!pack.readDocument) return { desk, notes: [], tokens: 0, ui: [] };
  let current = desk;
  const notes: string[] = [];
  const ui: UiPart[] = [];
  let tokens = 0;
  const batch = documents.map((row) => row.docId);
  for (const [index, { attachment, docId }] of documents.entries()) {
    const observation = observations[index] ?? null;
    onDocument?.(index);
    if (!observation) {
      notes.push(`【添付: ${attachment.name}】中身を観察できず、台帳には何も載せていない。中身を推測しない。`);
      continue;
    }
    const read = await pack.readDocument(
      current.domain,
      {
        docId,
        name: attachment.name,
        media: attachment.media,
        text: observation,
        ...(attachment.newRecord ? { newRecord: true } : {}),
        ...(attachment.target ? { target: attachment.target } : {}),
        ...(batch.length > 1 ? { batch } : {})
      },
      domainComplete(config),
      now
    );
    tokens += read.tokens;
    current = { ...current, domain: read.state };
    notes.push(read.note);
    if (read.ui) ui.push(...read.ui);
    if (read.retainKey && store) await store.put(read.retainKey, decodeAttachment(attachment), attachment.media);
  }
  return { desk: current, notes, tokens, ui };
}
