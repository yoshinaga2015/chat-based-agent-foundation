/**
 * 共有のページだけを出す Worker（fudo-share）。Cloudflare Access の外に置き、リンクを知っている人が開ける。
 * 本体の Worker（Access の内側）とは分け、外から届く口を「期限内の共有の写しを読む」だけにする。
 */
import { SHARE_PATH, readShare, sharePage } from "./share";

interface ShareEnv {
  DB: D1Database;
}

export default {
  async fetch(request: Request, env: ShareEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("method not allowed", { status: 405 });
    if (!url.pathname.startsWith(SHARE_PATH)) return new Response("not found", { status: 404, headers: { "x-robots-tag": "noindex" } });
    const token = url.pathname.slice(SHARE_PATH.length);
    return sharePage(await readShare(env.DB, token, Date.now()));
  }
} satisfies ExportedHandler<ShareEnv>;
