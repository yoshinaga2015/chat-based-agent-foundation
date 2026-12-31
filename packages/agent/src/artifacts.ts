/**
 * Artifact。チャットや画面が作る、題と Markdown の本文を持つ文書。会話の外に残し、期限付きの URL で人に渡せる。
 * 何を書くかは作る側が決める（チャットの文章、パックが書き出した記録など）。殻は中身を解釈しない。
 */
import type { SessionOp } from "./sessionTools";

export interface Artifact {
  id: string;
  title: string;
  /** Markdown。共有のページでは、生の HTML を通さずに描く。 */
  body: string;
  createdAt: number;
  updatedAt: number;
  /** パックの記録から書き出したときの、その記録の id。書き直すときに同じ Artifact を上書きする。 */
  source?: string;
  /** 書き直す前の版（新しい順、ARTIFACT_HISTORY_MAX 件まで）。前の版を見たり、戻したりする。 */
  history?: ArtifactVersion[];
}

export interface ArtifactVersion {
  title: string;
  body: string;
  /** その版を保存した時刻。 */
  at: number;
}

/** 残す前の版の数。本文は最大 5 万字なので、多く残すと画面に送る量が増える。 */
export const ARTIFACT_HISTORY_MAX = 10;

export const ARTIFACT_TITLE_MAX = 120;
export const ARTIFACT_BODY_MAX = 50_000;
/** 持てる Artifact の数。古いものから消さず、上限に来たら作れない。 */
export const ARTIFACT_MAX = 200;

/** 共有リンクの有効期限（日）。画面とチャットで同じ選択肢を使う。 */
export const SHARE_DAYS = [1, 7, 30] as const;
export type ShareDays = (typeof SHARE_DAYS)[number];
/** fixed は共有した時点の版を見せる。latest は書き直すたびに最新を見せる。 */
export const SHARE_MODES = ["fixed", "latest"] as const;
export type ShareMode = (typeof SHARE_MODES)[number];

export type ArtifactInput = { id?: string; title: string; body: string; source?: string };

type Refusal = { ok: false; reason: "invalid_value" | "record_not_found" | "unavailable"; detail: { constraint: string; id?: string } };

/** 題と本文を確かめる。通れば保存する形を返す。 */
export function artifactInput(raw: unknown): { ok: true; value: ArtifactInput } | Refusal {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const title = typeof record.title === "string" ? record.title.trim() : "";
  const body = typeof record.body === "string" ? record.body : "";
  if (!title) return { ok: false, reason: "invalid_value", detail: { constraint: "title に題を入れる" } };
  if ([...title].length > ARTIFACT_TITLE_MAX) return { ok: false, reason: "invalid_value", detail: { constraint: `title は ${ARTIFACT_TITLE_MAX} 字まで` } };
  if (!body.trim()) return { ok: false, reason: "invalid_value", detail: { constraint: "body に Markdown の本文を入れる" } };
  if (body.length > ARTIFACT_BODY_MAX) return { ok: false, reason: "invalid_value", detail: { constraint: `body は ${ARTIFACT_BODY_MAX} 字まで` } };
  const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : undefined;
  const source = typeof record.source === "string" && record.source.trim() ? record.source.trim() : undefined;
  return { ok: true, value: { title, body, ...(id ? { id } : {}), ...(source ? { source } : {}) } };
}

/**
 * 作るか書き直す。id があればその Artifact、source が同じものがあればそれを書き直す。どちらもなければ新しく作る。
 * 返す id は、作ったときに振った id。
 */
export function upsertArtifact(
  list: readonly Artifact[],
  input: ArtifactInput,
  now: number,
  newId: () => string = () => `art-${crypto.randomUUID().slice(0, 8)}`
): { ok: true; artifacts: Artifact[]; id: string } | Refusal {
  const target = input.id
    ? list.find((row) => row.id === input.id)
    : input.source ? list.find((row) => row.source === input.source) : undefined;
  if (input.id && !target) return { ok: false, reason: "record_not_found", detail: { constraint: "id は Artifact の一覧の id", id: input.id } };
  if (target) {
    // 中身が変わらなければ版を増やさない（同じ記録を書き出し直したときなど）。
    if (target.title === input.title && target.body === input.body) return { ok: true, artifacts: [...list], id: target.id };
    const previous: ArtifactVersion = { title: target.title, body: target.body, at: target.updatedAt };
    const history = [previous, ...(target.history ?? [])].slice(0, ARTIFACT_HISTORY_MAX);
    const next = { ...target, title: input.title, body: input.body, updatedAt: now, history };
    return { ok: true, artifacts: list.map((row) => (row.id === target.id ? next : row)), id: target.id };
  }
  if (list.length >= ARTIFACT_MAX) return { ok: false, reason: "unavailable", detail: { constraint: `Artifact は ${ARTIFACT_MAX} 件まで。使わないものを消す` } };
  const id = newId();
  const created: Artifact = { id, title: input.title, body: input.body, createdAt: now, updatedAt: now, ...(input.source ? { source: input.source } : {}) };
  return { ok: true, artifacts: [...list, created], id };
}

export function removeArtifact(list: readonly Artifact[], id: string): Artifact[] {
  return list.filter((row) => row.id !== id);
}

/**
 * チャットの save_artifact。ターンの中では書かず、殻が返答を書いたあとで当てる（SessionOp）。
 * record があれば、パックがその記録を Markdown に書き出す（題と本文は書かなくてよい）。
 */
export function saveArtifactTool(
  input: { artifacts?: readonly Pick<Artifact, "id" | "title" | "source">[]; exportRecord?: (id: string) => { title: string; body: string } | null },
  ops: SessionOp[],
  args: unknown
): Record<string, unknown> | Refusal {
  if (!input.artifacts) return { ok: false, reason: "unavailable", detail: { constraint: "この対話では Artifact を扱えない" } };
  // この返答で先に作ったものも、続けて書き直せる。
  const artifacts = [...input.artifacts, ...ops.flatMap((op) => (op.kind === "artifact_save" && op.newId ? [{ id: op.newId, title: op.title, ...(op.source ? { source: op.source } : {}) }] : []))];
  const record = args && typeof args === "object" ? args as Record<string, unknown> : {};
  if (record.op === "list") {
    return { ok: true, artifacts: artifacts.map((row) => ({ id: row.id, title: row.title, ...(row.source ? { source: row.source } : {}) })) };
  }
  if (record.op === "delete") {
    const id = typeof record.id === "string" ? record.id : "";
    if (!artifacts.some((row) => row.id === id)) return { ok: false, reason: "record_not_found", detail: { constraint: "id は Artifact の一覧（op: list）の id", id } };
    ops.push({ kind: "artifact_delete", id });
    return { ok: true, accepted: true, note: "この返答のあとで消す。共有リンクも開けなくなる" };
  }
  let raw: Record<string, unknown> = record;
  if (typeof record.record === "string" && record.record.trim()) {
    const exported = input.exportRecord?.(record.record.trim()) ?? null;
    if (!exported) return { ok: false, reason: "record_not_found", detail: { constraint: "record は書き出せる記録の id", id: record.record } };
    raw = { ...exported, ...(typeof record.title === "string" && record.title.trim() ? { title: record.title } : {}), source: `record:${record.record.trim()}`, ...(typeof record.id === "string" ? { id: record.id } : {}) };
  }
  const checked = artifactInput(raw);
  if (!checked.ok) return checked;
  if (checked.value.id && !artifacts.some((row) => row.id === checked.value.id)) {
    return { ok: false, reason: "record_not_found", detail: { constraint: "id は Artifact の一覧（op: list）の id。省くと新しく作る", id: checked.value.id } };
  }
  // source が同じ Artifact があれば、それを書き直す。
  const existing = checked.value.id ?? (checked.value.source ? artifacts.find((row) => row.source === checked.value.source)?.id : undefined);
  const newId = existing ? undefined : `art-${crypto.randomUUID().slice(0, 8)}`;
  ops.push({ kind: "artifact_save", ...checked.value, ...(newId ? { newId } : {}) });
  return {
    ok: true,
    accepted: true,
    id: existing ?? newId,
    title: checked.value.title,
    note: "この返答のあとで Artifact に保存する。共有リンクは利用者が画面で作る（期限付き）。チャットからは作れない"
  };
}
