// 共有のページの Worker（fudo-share）。本体（../cloudflare.config.ts）とは別に配備し、Access を掛けない。
// 読むのは本体と同じ D1 の shares 表だけ。秘密は持たない。
// 配備は `pnpm --filter api run deploy:share`（親の node_modules を借りて cf deploy）。
// cf deploy は Worker を新しく作れないので、初回だけ API で空の Worker を作ってから配備した（2026-12-22）。
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "../src/share-worker.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "fudo-share",
    compatibilityDate: "2026-10-01",
    entrypoint,
    env: {
      DB: bindings.d1({ name: "fudo-ledger" })
    }
  }
});
