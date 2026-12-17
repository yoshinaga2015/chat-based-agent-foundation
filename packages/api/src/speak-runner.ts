import { WorkerEntrypoint } from "cloudflare:workers";
import { applyAi, applyProcessEnv } from "./env";
import { runSpeakTurn, type SpeakTurnInput } from "./routes";
import { loadSpeakRequest } from "./store";

/**
 * 返答の走らせ先。SessionDO の予約実行が、この入口を呼んで返答を最後まで走らせる。
 * 画面との接続（/api/speak の要求）とは別の起動なので、スマホの画面を閉じても打ち切られない。
 * 外からは呼べない（index の公開の入口ではなく、SessionDO の ctx.exports からだけ呼ばれる）。
 */
export class SpeakRunner extends WorkerEntrypoint {
  async fetch(request: Request): Promise<Response> {
    const runId = (await request.text()).trim();
    if (!runId) return new Response("run_required", { status: 400 });
    applyProcessEnv(this.env);
    applyAi(this.env);
    const input = await loadSpeakRequest<SpeakTurnInput>(this.env, runId);
    if (!input) return new Response("request_missing", { status: 404 });
    // 結果と失敗は runSpeakTurn が SessionDO の記録に書く。落ちたときは SessionDO が止まったものとして終わらせる。
    await runSpeakTurn(this.env, input);
    return new Response("ok");
  }
}
