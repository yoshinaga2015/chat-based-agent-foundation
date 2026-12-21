import "./domain";
import { domainRoute, mcpClientIdMetadataDocument } from "agent";
import { requireOwner } from "./access";
import { handleApi } from "./routes";
import { tickClock } from "./clock";
import { PACK_JOB_RESULT_PATH } from "./constants";
import { withAssetCache } from "./assetCache";
import { SHARE_PATH, readShare, sharePage } from "./share";
export { BrowserAct } from "./browser-act-do";
export { SessionDO } from "./session-do";
export { UserSandbox } from "./user-sandbox";
export { AnthropicEgress } from "./agent-egress";
export { SpeakRunner } from "./speak-runner";
export { SpeakRunDO } from "./speak-run-do";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return new Response("ok", { status: 200 });
    }
    // MCP の認可サーバが取りに来る公開メタデータ。秘密を含まない。
    if (request.method === "GET" && url.pathname === "/oauth/mcp-client.json") {
      const origin = request.headers.get("Origin") || `${url.protocol}//${url.host}`;
      // 公開オリジンはブラウザ側（4174）。Worker 直叩き時は自身。
      const publicOrigin = origin.includes("4175") ? origin.replace(":4175", ":4174") : origin;
      const doc = mcpClientIdMetadataDocument(publicOrigin, [
        new URL("/api/mcp/oauth/callback", publicOrigin).toString()
      ]);
      return new Response(JSON.stringify(doc), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=300"
        }
      });
    }
    const service = url.pathname.startsWith("/api/")
      && (domainRoute(request.method, url.pathname)?.service === true || (request.method === "POST" && url.pathname === PACK_JOB_RESULT_PATH));
    const denied = await requireOwner(request, env, { service });
    if (denied) return denied;
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env, 40, ctx);
    }
    // 共有のページ。本番で人に渡すのは Access の外の fudo-share。ここは手元の開発と、持ち主の見え方の確かめ用。
    if (request.method === "GET" && url.pathname.startsWith(SHARE_PATH)) {
      return sharePage(await readShare(env.DB, url.pathname.slice(SHARE_PATH.length), Date.now()));
    }
    if (!env.ASSETS) return new Response("not found", { status: 404 });
    return withAssetCache(url.pathname, await env.ASSETS.fetch(request));
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(tickClock(env, controller.scheduledTime).then(() => undefined));
  }
} satisfies ExportedHandler<Env>;
