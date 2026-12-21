// 共有のページの Worker を組む。画面（静的アセット）は持たない。
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cloudflare()]
});
