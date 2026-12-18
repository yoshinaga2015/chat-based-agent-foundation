/** Speak / handoff の detached run と delivery log。 */

export type SpeakStreamEvent = {
  name: string;
  data: unknown;
};

export type SpeakRunStatus = "running" | "done" | "interrupted" | "failed";

export type SpeakRunSnapshot = {
  runId: string;
  threadId: string | null;
  generation: number;
  /** 頼んだ文（と添えた資料の名前）。画面を開き直したときに、走っている返答の発言として出す。 */
  label?: SpeakRunLabel;
  /** 利用者が止めた。返答は次の区切りで止まる。 */
  cancelled?: boolean;
  status: SpeakRunStatus;
  events: SpeakStreamEvent[];
};

/** 同じ会話の前の返答を待っている間の状態の文。画面はこの文で、順番待ちの返答を見分ける。 */
export const SPEAK_WAITING_STATUS = "前の返答が終わるのを待っています";

export type SpeakRunLabel = {
  text: string;
  attachments?: { name: string; media: string }[];
};

export type ActiveSpeak = {
  runId: string;
  threadId: string | null;
  label?: SpeakRunLabel;
};

/** 発話の文と添付から、走っている返答の見出しを作る。 */
export function speakRunLabel(text: string, attachments: readonly { name: string; media: string }[] = []): SpeakRunLabel {
  const trimmed = text.trim();
  return {
    text: trimmed.length > SPEAK_LABEL_CHARS ? `${trimmed.slice(0, SPEAK_LABEL_CHARS)}…` : trimmed,
    ...(attachments.length > 0 ? { attachments: attachments.map((item) => ({ name: item.name, media: item.media })) } : {})
  };
}

/** 走っている返答の見出しに残す文の長さ。 */
const SPEAK_LABEL_CHARS = 2000;

export type SpeakRunStore = {
  start(input: { runId: string; threadId: string | null; generation: number; label?: SpeakRunLabel }): void;
  append(runId: string, event: SpeakStreamEvent): void;
  finish(runId: string, status: Exclude<SpeakRunStatus, "running">): void;
  read(runId: string, after: number): { events: SpeakStreamEvent[]; status: SpeakRunStatus } | null;
  /** 走っている返答のうち、いちばん新しいもの。 */
  active(): ActiveSpeak | null;
  /** 走っている返答のすべて。始めた順。 */
  running(): ActiveSpeak[];
  /** 返答を止める。止めた返答は次の区切りで終わる。 */
  cancel(runIds: readonly string[]): void;
  cancelled(runId: string): boolean;
};

export function createSpeakRunMemory(): SpeakRunStore {
  const runs = new Map<string, SpeakRunSnapshot>();
  const view = (run: SpeakRunSnapshot): ActiveSpeak => ({ runId: run.runId, threadId: run.threadId, ...(run.label ? { label: run.label } : {}) });
  const running = () => [...runs.values()].filter((run) => run.status === "running");

  return {
    start(input) {
      runs.set(input.runId, {
        runId: input.runId,
        threadId: input.threadId,
        generation: input.generation,
        ...(input.label ? { label: input.label } : {}),
        status: "running",
        events: []
      });
    },
    append(runId, event) {
      const run = runs.get(runId);
      if (!run || run.status !== "running") return;
      run.events.push(event);
    },
    finish(runId, status) {
      const run = runs.get(runId);
      if (!run) return;
      run.status = status;
    },
    read(runId, after) {
      const run = runs.get(runId);
      if (!run) return null;
      return { events: run.events.slice(Math.max(0, after)), status: run.status };
    },
    active() {
      const last = running().at(-1);
      return last ? view(last) : null;
    },
    running() {
      return running().map(view);
    },
    cancel(runIds) {
      for (const id of runIds) {
        const run = runs.get(id);
        if (run && run.status === "running") run.cancelled = true;
      }
    },
    cancelled(runId) {
      return runs.get(runId)?.cancelled === true;
    }
  };
}

export function newSpeakRunId(now = Date.now()): string {
  return `sr${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
