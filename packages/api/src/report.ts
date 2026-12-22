/**
 * 問題の報告。利用者が返答の「問題を報告」から送る。
 * 詳しい状況（依頼と返答の本文、ツールの記録）は製品の D1 に残し、GitHub の Issue には要約と報告 ID だけを載せる。
 * 起票そのものは、利用者が GitHub の新規 Issue の画面で中身を確かめて送る（製品は鍵を持たない）。
 */
import { UNATTENDED_MODEL, installedAi, readChatOutput } from "agent";
import type { Session } from "session";

const REPORT_TABLE = `CREATE TABLE IF NOT EXISTS reports (
  id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  thread_id TEXT NOT NULL,
  payload TEXT NOT NULL
)`;

export const REPORT_NOTE_MAX = 2000;
const TITLE_MAX = 80;
const TITLE_WAIT_MS = 4_000;
/** GitHub の新規 Issue の URL に入れる本文の上限。URL が長すぎると GitHub が開けない。 */
const ISSUE_BODY_MAX = 5_000;
const SUMMARY_MAX = 160;

let ready: Promise<void> | null = null;

function ensureReportTable(db: D1Database): Promise<void> {
  if (!ready) {
    ready = db.prepare(REPORT_TABLE).run().then(() => undefined);
    ready.catch(() => {
      ready = null;
    });
  }
  return ready;
}

type Activity = { name?: unknown; label?: unknown; ok?: unknown; summary?: unknown };

export interface ReportDetail {
  id: string;
  createdAt: number;
  threadId: string;
  lineIndex: number;
  note: string;
  build: string | null;
  model: string | null;
  request: string;
  reply: string;
  tools: { name: string; label: string; ok: boolean; summary: string }[];
}

export type ReportDraft = { id: string; title: string; body: string; repo: string | null };

/** 報告する返答と、その直前の依頼を会話から取り出す。返答でなければ null。 */
export function reportDetail(session: Session, threadId: string, lineIndex: number, note: string, now: number, build: string | null, id: string): ReportDetail | null {
  const thread = session.threads.find((row) => row.id === threadId);
  const line = thread?.lines[lineIndex];
  if (!thread || !line || line.role !== "assistant") return null;
  const request = [...thread.lines.slice(0, lineIndex)].reverse().find((row) => row.role === "user")?.text ?? "";
  const tools = ((line.activities ?? []) as Activity[]).map((row) => ({
    name: typeof row.name === "string" ? row.name : "",
    label: typeof row.label === "string" ? row.label : "",
    ok: row.ok !== false,
    summary: typeof row.summary === "string" ? row.summary : ""
  }));
  return { id, createdAt: now, threadId, lineIndex, note, build, model: line.model ?? null, request, reply: line.text, tools };
}

/** 保存の失敗など、返答の末尾に殻が添えた注記（「書き込みは保存されていません」）を拾う。 */
function shellNotes(reply: string): string[] {
  return reply.split("\n").map((row) => row.trim()).filter((row) => row.startsWith("書き込みは保存されていません"));
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return [...flat].length > max ? `${[...flat].slice(0, max - 1).join("")}…` : flat;
}

/**
 * Issue の本文。会話の本文は載せない（所在地や連絡先が入るため）。ツールは名前と成否だけ、失敗したものだけ要約を添える。
 * 詳しくは報告 ID で製品の記録を引く。
 */
export function issueBody(detail: ReportDetail): string {
  const lines = [
    "## 何が起きたか",
    "",
    detail.note,
    "",
    "## 製品が添えた状況",
    "",
    `- 報告 ID: \`${detail.id}\`（依頼と返答の全文は製品の記録にある）`,
    `- 版: ${detail.build ?? "不明"}`,
    `- モデル: ${detail.model ?? "不明"}`,
    `- 時刻: ${new Date(detail.createdAt).toISOString()}`,
    `- 会話: \`${detail.threadId}\` の ${detail.lineIndex + 1} 行目`
  ];
  const notes = shellNotes(detail.reply);
  if (notes.length > 0) lines.push("", "## 返答に添えた注記", "", ...notes.map((row) => `- ${clip(row, SUMMARY_MAX)}`));
  if (detail.tools.length > 0) {
    lines.push("", "## ツールの記録", "");
    for (const tool of detail.tools) {
      lines.push(tool.ok ? `- ${tool.name}: 成功` : `- ${tool.name}: 失敗 — ${clip(tool.summary, SUMMARY_MAX)}`);
    }
  }
  const body = lines.join("\n");
  return [...body].length > ISSUE_BODY_MAX ? `${[...body].slice(0, ISSUE_BODY_MAX - 20).join("")}\n\n（長いため省略）` : body;
}

function fallbackTitle(note: string): string {
  return clip(note.split("\n")[0] ?? note, TITLE_MAX);
}

/** 題の下書き。利用者の説明だけを廉価なモデルに渡す。間に合わなければ説明の1行目を使う。 */
async function draftTitle(note: string): Promise<string> {
  const ai = installedAi();
  if (!ai) return fallbackTitle(note);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drafted = await Promise.race([
    ai.run(UNATTENDED_MODEL, {
      messages: [
        { role: "system", content: "不具合の報告から、Issue の題を1つだけ返す。何がどうおかしいかが分かる40字以内の日本語。説明、引用符、句点は付けない。" },
        { role: "user", content: note }
      ],
      max_completion_tokens: 64,
      chat_template_kwargs: { enable_thinking: false }
    }).then((output) => readChatOutput(output).content?.trim() ?? null).catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), TITLE_WAIT_MS);
    })
  ]);
  if (timer) clearTimeout(timer);
  const title = drafted?.split("\n")[0]?.replace(/^["'「『]+|["'」』。]+$/g, "").trim();
  return title ? clip(title, TITLE_MAX) : fallbackTitle(note);
}

/** 起票先のリポジトリ（owner/name）。形が合わなければ使わない。 */
export function issueRepo(value: string | undefined): string | null {
  const repo = value?.trim() ?? "";
  return /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo) ? repo : null;
}

/** 報告を残し、Issue の下書きを返す。 */
export async function createReport(db: D1Database, userId: string, detail: ReportDetail, repo: string | null): Promise<ReportDraft> {
  await ensureReportTable(db);
  await db.prepare("INSERT INTO reports (id, user_id, created_at, thread_id, payload) VALUES (?, ?, ?, ?, ?)")
    .bind(detail.id, userId, detail.createdAt, detail.threadId, JSON.stringify(detail))
    .run();
  return { id: detail.id, title: await draftTitle(detail.note), body: issueBody(detail), repo };
}

/** 報告の全文。Issue に書いた報告 ID から引く。 */
export async function readReport(db: D1Database, userId: string, id: string): Promise<ReportDetail | null> {
  await ensureReportTable(db);
  const row = await db.prepare("SELECT payload FROM reports WHERE id = ? AND user_id = ?").bind(id, userId).first<{ payload: string }>();
  return row ? JSON.parse(row.payload) as ReportDetail : null;
}

export function newReportId(): string {
  return `rep-${crypto.randomUUID().slice(0, 8)}`;
}
