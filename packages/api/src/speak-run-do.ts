import { DurableObject } from "cloudflare:workers";
import { sessionStub } from "./store";

/**
 * 返答1つの走らせ先の持ち主。返答ごとに1基（名前は返答の id）。
 * 予約実行（alarm）で SpeakRunner を呼び、返答を最後まで走らせる。画面との接続とは別に動くので、スマホの画面を閉じても止まらない。
 * 返答ごとに別の予約実行なので、続けて送った指示は順番を待たずに並んで走る。走らせ先が落ちたら、SessionDO に止まったものとして伝える。
 */
export class SpeakRunDO extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const runId = (await request.text()).trim();
    if (!runId) return new Response("run_required", { status: 400 });
    await this.ctx.storage.put("runId", runId);
    await this.ctx.storage.setAlarm(Date.now());
    return Response.json({ ok: true });
  }

  async alarm(): Promise<void> {
    const runId = await this.ctx.storage.get<string>("runId");
    if (!runId) return;
    // 予約実行は失敗すると繰り返されるので、先に消しておく（返答を二度走らせない）。
    await this.ctx.storage.delete("runId");
    const session = sessionStub(this.env as Env);
    console.log("[fudo] speak runner start", runId);
    try {
      const runner = this.ctx.exports.SpeakRunner!({ props: {} });
      const response = await runner.fetch("https://speak-runner/run", { method: "POST", body: runId });
      if (!response.ok) throw new Error(`runner_${response.status}`);
    } catch (error) {
      console.error("[fudo] speak runner failed", runId, error instanceof Error ? error.message.slice(0, 300) : "unknown");
      await session.fetch(`https://do/speak-run/lost?runId=${encodeURIComponent(runId)}`, { method: "POST" });
    } finally {
      await session.fetch(`https://do/speak-run/request?runId=${encodeURIComponent(runId)}`, { method: "DELETE" });
    }
  }
}
