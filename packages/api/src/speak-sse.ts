import type { SpeakRunStatus, SpeakStreamEvent } from "session";

export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export type SpeakLogReader = (
  runId: string,
  after: number
) => Promise<{ events: SpeakStreamEvent[]; status: SpeakRunStatus } | null>;

/** delivery log を SSE で tail。購読解除しても runner は止めない。 */
/** 返答の小片を、多くても SPEAK_TOKEN_EVENTS 回に分けて流す塊にする。 */
export function tokenBatches(tokens: readonly string[], events = SPEAK_TOKEN_EVENTS): string[] {
  const size = Math.max(1, Math.ceil(tokens.length / events));
  const out: string[] = [];
  for (let index = 0; index < tokens.length; index += size) out.push(tokens.slice(index, index + size).join(""));
  return out;
}

/** 返答の文を流すイベントの数の上限。 */
const SPEAK_TOKEN_EVENTS = 8;

/** 何も来ない間に広げる、読みに行く間隔の上限。 */
export const SPEAK_POLL_MAX_MS = 1000;

export function speakLogSseResponse(
  runId: string,
  read: SpeakLogReader,
  extras: Record<string, string> = {},
  pollMs = 40
): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      let after = 0;
      let closed = false;
      const push = (event: SpeakStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(sseFrame(event.name, event.data)));
        } catch {
          closed = true;
        }
      };
      // 何も来ない間は読みに行く間隔を広げる（最大 1 秒）。1回の起動で DO へ出せる要求の数（上限あり）と CPU を、
      // 長い返答（資料を何件も読むなど）でも使い切らないため。新しいイベントが来たら元の間隔に戻す。
      let delay = pollMs;
      try {
        while (!closed) {
          const slice = await read(runId, after);
          if (!slice) {
            push({ name: "done", data: { interrupted: true, view: null, reason: "run_missing" } });
            break;
          }
          for (const event of slice.events) {
            push(event);
            after += 1;
          }
          if (slice.status !== "running") break;
          delay = slice.events.length > 0 ? pollMs : Math.min(delay * 2, SPEAK_POLL_MAX_MS);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      } catch {
        // 購読側の切断など
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      // detach: runner は waitUntil / 背景 Promise で継続
    }
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      "x-accel-buffering": "no",
      "x-fudo-speak-run": runId,
      ...extras
    }
  });
}
