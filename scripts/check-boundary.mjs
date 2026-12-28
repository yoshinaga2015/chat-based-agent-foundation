#!/usr/bin/env node
// 殻（agent / session / api / web）はドメインのパッケージを import しない。
// 例外は配備の合成ルートだけ。依存の宣言（package.json）も同じ規則で見る。
// 殻のソースには、不動産の語も書かない（コメント、プロンプト、テストの例を含む）。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const CORE = ["agent", "session", "api", "web", "ai-glow"];
const DOMAIN = ["realestate", "slice", "calc", "sheets", "refdata", "exit", "parity", "contracts"];
const COMPOSITION_ROOTS = new Set(["packages/api/src/domain.ts", "packages/web/src/domain.ts"]);
const SOURCE = /\.(ts|tsx|mts|js|mjs)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", ".wrangler", ".vite", "coverage", ".cloudflare", ".fudo"]);
/** 語を見るファイル。import を見るファイルより広い。 */
const WORD_SOURCE = /\.(ts|tsx|mts|js|mjs|md|html|css)$/;
/** 合成ルートは、ドメインの名前を書いてよい。 */
const WORD_ROOTS = new Set([...COMPOSITION_ROOTS, "packages/web/vite.config.ts", "packages/web/src/app.css"]);
/**
 * 殻に書かない不動産の語。台帳・試算・金利のように、どの分野でも使う語は入れない。
 * 殻が不動産を含まないことを確かめるテスト（「含まない」の検査）の行は数えない。
 */
const DOMAIN_WORDS = /不動産|物件|路線価|利回り|賃料|家賃|仲介|買付|指値|戸建|一棟|区分マンション|投資基準|販売図面|地価|相続税|敷金|礼金|満室|空室率|楽待|健美家|アットホーム|レインズ|suumo|rakumachi|kenbiya|athome|chikamap|reins\.or|proforma|realestate/i;
/** 大文字の略語は、大文字のときだけ数える（noi などの識別子に当てない）。 */
const DOMAIN_ACRONYMS = /\b(NOI|DSCR)\b/;
const GUARD_LINE = /\.not\.(toContain|toMatch)/;
const GUARD_FILES = new Set(["packages/session/src/emptyPack.test.ts"]);
const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|(?:^|[\s;])import\s*["']([^"']+)["']/gm;

function walk(dir, out = [], pattern = SOURCE) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out, pattern);
    else if (pattern.test(name)) out.push(path);
  }
  return out;
}

function domainOf(specifier) {
  const head = specifier.split("/")[0];
  return DOMAIN.includes(head) ? head : null;
}

const violations = [];
for (const pkg of CORE) {
  const base = join(root, "packages", pkg);
  const manifest = JSON.parse(readFileSync(join(base, "package.json"), "utf8"));
  const allowedInManifest = pkg === "api" || pkg === "web" ? new Set(["realestate"]) : new Set();
  for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
    for (const dep of Object.keys(manifest[field] ?? {})) {
      if (DOMAIN.includes(dep) && !allowedInManifest.has(dep)) {
        violations.push(`packages/${pkg}/package.json: ${field} に ${dep}`);
      }
    }
  }
  for (const file of walk(base)) {
    const rel = relative(root, file);
    if (COMPOSITION_ROOTS.has(rel)) continue;
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (!specifier) continue;
      const domain = domainOf(specifier);
      if (domain) violations.push(`${rel}: ${domain} を import`);
      if (specifier.includes("/packages/") || /(^|\/)\.\.\/\.\.\/(realestate|slice|calc|sheets|refdata|exit|parity|contracts)\//.test(specifier)) {
        violations.push(`${rel}: 相対パスでドメインへ (${specifier})`);
      }
    }
  }
}

const wordHits = [];
for (const pkg of CORE) {
  for (const file of walk(join(root, "packages", pkg), [], WORD_SOURCE)) {
    const rel = relative(root, file);
    if (WORD_ROOTS.has(rel) || GUARD_FILES.has(rel)) continue;
    readFileSync(file, "utf8").split("\n").forEach((line, index) => {
      const hit = line.match(DOMAIN_WORDS) ?? line.match(DOMAIN_ACRONYMS);
      if (hit && !GUARD_LINE.test(line)) wordHits.push(`${rel}:${index + 1}: 「${hit[0]}」`);
    });
  }
}
if (wordHits.length > 0) {
  violations.push(`殻に不動産の語が ${wordHits.length} 件（パックへ移すか、どの分野にも通じる言い方にする）`);
  violations.push(...wordHits);
}

if (violations.length > 0) {
  console.error(`境界違反。殻はドメインを import せず、不動産の語も書かない（合成ルート ${[...COMPOSITION_ROOTS].join(", ")} だけ例外）。`);
  for (const line of violations) console.error(`  ${line}`);
  process.exit(1);
}
console.log(`境界チェック OK（殻 ${CORE.join(" / ")}、ドメイン ${DOMAIN.join(" / ")}）`);
