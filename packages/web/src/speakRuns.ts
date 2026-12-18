import type { ThreadLine } from "./types";
import { startSpeakProgress, type ThreadSpeakProgress } from "./speakThreadProgress";

/**
 * 走っている返答1つ分の画面の状態。続けて送った指示は、それぞれ別の返答として並んで走る。
 * 発言（line）は、返答が保存されるまで会話の末尾に出す。保存されたら会話の記録（view.lines）に入るので消す。
 */
export type SpeakRun = ThreadSpeakProgress & {
  /** 画面の中の名前。返答の id（runId）が分かる前から使う。 */
  key: string;
  runId: string | null;
  threadId: string | null;
  /** 利用者の発言。ブラウザの手作業を終えて再開する返答にはない。 */
  line: ThreadLine | null;
  /** 保存せずに終わった。stopped は利用者が止めた、interrupted はそれ以外（落ちた、断られたなど）。 */
  ended?: "stopped" | "interrupted";
  /** 終わったときに出す文（「返答が途中で止まりました」など）。 */
  endedText?: string;
};

/** 同じ会話の前の返答を待っている間の状態の文（session の SPEAK_WAITING_STATUS と同じ）。 */
export const SPEAK_WAITING_STATUS = "前の返答が終わるのを待っています";

/** 同じ会話の前の返答を待っていて、まだ始まっていない。 */
export function isWaiting(run: SpeakRun): boolean {
  return run.speaking && run.status === SPEAK_WAITING_STATUS && run.tools.length === 0 && !run.live;
}

export function startRun(
  input: { key: string; threadId: string | null; line: ThreadLine | null; runId?: string | null },
  status?: string
): SpeakRun {
  return { ...startSpeakProgress(status), key: input.key, runId: input.runId ?? null, threadId: input.threadId, line: input.line };
}

export function patchRun(runs: readonly SpeakRun[], key: string, update: (run: SpeakRun) => SpeakRun): SpeakRun[] {
  return runs.map((run) => (run.key === key ? update(run) : run));
}

export function removeRun(runs: readonly SpeakRun[], key: string): SpeakRun[] {
  return runs.filter((run) => run.key !== key);
}

/** 保存せずに終わった返答に印を付ける。発言はそのまま残し、何が起きたかを添える。 */
export function endRun(run: SpeakRun, ended: "stopped" | "interrupted", text = ""): SpeakRun {
  return { ...run, tools: [], live: "", status: "", speaking: false, ended, endedText: text || (ended === "stopped" ? "止めました" : "返答は保存されませんでした") };
}

/** 会話に出す返答。会話がまだない（新しい会話の最初の発言）返答は、会話を開いていないときに出す。 */
export function runsInThread(runs: readonly SpeakRun[], threadId: string | null): SpeakRun[] {
  return runs.filter((run) => run.threadId === threadId);
}

/** 返答が走っている会話の id。 */
export function runningThreadIds(runs: readonly SpeakRun[]): string[] {
  const ids = new Set<string>();
  for (const run of runs) if (run.speaking && run.threadId) ids.add(run.threadId);
  return [...ids];
}

/** 新しく送るとき、その会話で保存せずに終わった返答の跡を片付ける。 */
export function pruneEnded(runs: readonly SpeakRun[], threadId: string | null): SpeakRun[] {
  return runs.filter((run) => !(run.ended && run.threadId === threadId));
}

/** 画面を開き直したとき、走っている返答の発言を、サーバーが覚えている見出しから作る。 */
export function lineFromLabel(label: { text: string; attachments?: { name: string; media: string }[] } | undefined): ThreadLine | null {
  if (!label) return null;
  const attachments = label.attachments ?? [];
  if (!label.text && attachments.length === 0) return null;
  return { role: "user", text: label.text || "（添付のみ）", ...(attachments.length > 0 ? { attachments } : {}) };
}
