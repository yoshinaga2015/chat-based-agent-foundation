#!/usr/bin/env node
// 文字のないボタンには title を付ける。Kumo の Button は、title を渡したときだけツールチップを出す。
// aria-label は読み上げ用で、触れても何も出ない。
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const SKIP_DIRS = new Set(["node_modules", "dist", ".cloudflare", ".fudo", ".vite"]);
const OPENING = /<(Button|LinkButton|Banner\.Action|button|a)(?=[\s>])/g;
/** 中身がアイコンだけ。閉じタグまでにアイコンの部品のほか何もない。 */
const ONLY_ICON = /^\s*(?:<\w*Icon\b[^>]*\/>\s*)+<\/(?:Button|LinkButton|button|a)>/;
const ICON_TERNARY = /^\s*\{[^{}<]*\?\s*\(?\s*<\w*Icon\b[^>]*\/>\s*\)?\s*:\s*\(?\s*<\w*Icon\b[^>]*\/>\s*\)?\s*\}\s*<\/(?:Button|LinkButton|button|a)>/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (name.endsWith(".tsx") && !name.includes(".test.")) out.push(path);
  }
  return out;
}

/** 開きタグの終わりの位置。{ } の中と文字列の中の > は数えない。 */
function tagEnd(source, from) {
  let depth = 0;
  let quote = "";
  for (let at = from; at < source.length; at += 1) {
    const char = source[at];
    if (quote) {
      if (char === quote) quote = "";
    } else if (depth === 0 && (char === '"' || char === "'")) quote = char;
    else if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    else if (char === ">" && depth === 0) return at + 1;
  }
  return source.length;
}

const violations = [];
for (const pkg of readdirSync(join(root, "packages"))) {
  const src = join(root, "packages", pkg, "src");
  if (!existsSync(src)) continue;
  for (const path of walk(src)) {
    const source = readFileSync(path, "utf8");
    for (const match of source.matchAll(OPENING)) {
      const end = tagEnd(source, match.index);
      const tag = source.slice(match.index, end);
      const after = source.slice(end, end + 600);
      const iconOnly =
        /\bshape="(?:square|circle)"/.test(tag) ||
        (tag.endsWith("/>") ? /\bicon=/.test(tag) : ONLY_ICON.test(after) || ICON_TERNARY.test(after));
      if (!iconOnly || /\btitle=/.test(tag)) continue;
      // Tooltip の render に渡したボタンは、外側が出す。
      const before = source.slice(0, match.index);
      if (before.lastIndexOf("<Tooltip") > before.lastIndexOf("</Tooltip>")) continue;
      const line = before.split("\n").length;
      violations.push(`${relative(root, path)}:${line} ${/aria-label=(\{[^}]*\}|"[^"]*")/.exec(tag)?.[1] ?? ""}`);
    }
  }
}

if (violations.length > 0) {
  console.error("文字のないボタンに title がない（触れても名前が出ない）:");
  for (const line of violations) console.error(`  ${line}`);
  process.exit(1);
}
console.log("アイコンだけのボタンの title: OK");
