#!/usr/bin/env node
// ドキュメント・UI・プロンプトの AI 特有表現や独自造語を検知・自動修正する Lint。
// 使い方:
//   node scripts/lint-ja.mjs [options] [paths...]
//   --fix              安全に自動修正できる箇所を書き換える
//   --strict           warn でも終了コード 1 にする
//   --quiet            error のみ表示する
//   --json             JSON で出力する
//   --changed          git の変更・未追跡ファイルのみ対象にする
//   --staged           git のステージ済みファイルのみ対象にする
//   --include-comments コードのコメント内も検査する

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JA_LINT_RULES } from "./ja-lint-rules.mjs";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");

const DOC_EXTS = new Set([".md", ".mdx"]);
const CODE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts"]);
const JSX_EXTS = new Set([".tsx", ".jsx"]);

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  ".git",
  ".wrangler",
  ".vite",
  ".cloudflare",
  "coverage",
  "__pycache__"
]);

// デフォルト走査時の除外パス（明示的に引数指定された場合は検査できる）
const DEFAULT_EXCLUDE_PATTERNS = [
  /^scripts\/ja-lint-rules\.mjs$/,
  /^scripts\/lint-ja\.test\.mjs$/,
  /(^|\/)[^/]+\.(test|spec)\.(ts|tsx|js|jsx|mjs|mts)$/,
  /(^|\/)__tests__\//,
  /(^|\/)parity\//
];

const DEFAULT_ROOTS = ["docs", "product-skills", "packages", "README.md", "AGENTS.md"];

/**
 * @typedef {{ start: number; end: number; kind: "doc" | "string" | "template" | "jsx" | "comment" }} TextSpan
 * @typedef {{
 *   file: string;
 *   line: number;
 *   column: number;
 *   endLine: number;
 *   endColumn: number;
 *   start: number;
 *   end: number;
 *   ruleId: string;
 *   category: string;
 *   severity: "error" | "warn";
 *   match: string;
 *   replacement: string | null;
 *   message: string;
 *   suggestion?: string;
 * }} Finding
 */

/** 行頭オフセット配列を作る。 */
function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/** オフセット → { line, column }（1 始まり）。 */
function offsetToPos(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const idx = Math.max(0, hi);
  return { line: idx + 1, column: offset - starts[idx] + 1 };
}

/** 抑止ディレクティブをファイル全体から集める。 */
function collectSuppressions(text) {
  const lines = text.split("\n");
  /** @type {Map<number, Set<string> | null>} null = 全ルール抑止 */
  const suppressedLines = new Map();
  /** @type {Set<string> | null} */
  let blockAll = false;
  /** @type {Set<string>} */
  const blockRules = new Set();

  const markLine = (lineNo, rules) => {
    if (rules.length === 0) {
      suppressedLines.set(lineNo, null);
      return;
    }
    const existing = suppressedLines.get(lineNo);
    if (existing === null) return;
    const set = existing ?? new Set();
    for (const r of rules) set.add(r);
    suppressedLines.set(lineNo, set);
  };

  const directiveRe = /ja-lint-(disable-next-line|disable-line|disable|enable)\b([^\n]*)/;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    if (blockAll) {
      suppressedLines.set(lineNo, null);
    } else if (blockRules.size > 0) {
      markLine(lineNo, [...blockRules]);
    }
    const m = directiveRe.exec(lines[i]);
    if (!m) continue;
    const kind = m[1];
    const tail = (m[2] ?? "").replace(/(?:-->|\*\/).*$/, "").trim();
    const rules = tail
      .split(/[\s,]+/)
      .filter((s) => /^[a-z0-9-]+(?:\/[a-z0-9-]+)?$/i.test(s));

    if (kind === "disable-next-line") {
      markLine(lineNo + 1, rules);
    } else if (kind === "disable-line") {
      markLine(lineNo, rules);
    } else if (kind === "disable") {
      if (rules.length === 0) {
        blockAll = true;
        suppressedLines.set(lineNo, null);
      } else {
        for (const r of rules) blockRules.add(r);
        markLine(lineNo, rules);
      }
    } else if (kind === "enable") {
      if (rules.length === 0) {
        blockAll = false;
        blockRules.clear();
      } else {
        for (const r of rules) blockRules.delete(r);
      }
    }
  }
  return suppressedLines;
}

function isSuppressed(suppressedLines, lineNo, ruleId, category) {
  if (!suppressedLines.has(lineNo)) return false;
  const entry = suppressedLines.get(lineNo);
  if (entry === null) return true;
  return entry.has(ruleId) || entry.has(category);
}

/** Markdown からコードブロック・インラインコード・HTML コメントを除いたテキストスパンを抽出する。 */
export function extractMarkdownSpans(text) {
  /** @type {TextSpan[]} */
  const spans = [];
  let i = 0;
  let segStart = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  const n = text.length;

  const flush = (end) => {
    if (end > segStart) spans.push({ start: segStart, end, kind: "doc" });
  };

  while (i < n) {
    const atLineStart = i === 0 || text.charCodeAt(i - 1) === 10;
    if (atLineStart) {
      let j = i;
      while (j < n && text.charCodeAt(j) === 32 && j - i < 4) j += 1;
      const ch = text[j];
      if (ch === "`" || ch === "~") {
        let k = j;
        while (k < n && text[k] === ch) k += 1;
        const len = k - j;
        if (len >= 3) {
          if (!inFence) {
            flush(i);
            inFence = true;
            fenceChar = ch;
            fenceLen = len;
            const nl = text.indexOf("\n", k);
            i = nl === -1 ? n : nl + 1;
            segStart = i;
            continue;
          } else if (ch === fenceChar && len >= fenceLen) {
            let tail = k;
            while (tail < n && (text[tail] === " " || text[tail] === "\t" || text[tail] === "\r")) tail += 1;
            if (tail === n || text[tail] === "\n") {
              inFence = false;
              i = tail === n ? n : tail + 1;
              segStart = i;
              continue;
            }
          }
        }
      }
    }

    if (inFence) {
      const nl = text.indexOf("\n", i);
      i = nl === -1 ? n : nl + 1;
      segStart = i;
      continue;
    }

    // HTML コメント <!-- ... -->
    if (text.startsWith("<!--", i)) {
      flush(i);
      const close = text.indexOf("-->", i + 4);
      i = close === -1 ? n : close + 3;
      segStart = i;
      continue;
    }

    // インラインコード `...`
    if (text[i] === "`") {
      let k = i;
      while (k < n && text[k] === "`") k += 1;
      const tickCount = k - i;
      const needle = "`".repeat(tickCount);
      const close = text.indexOf(needle, k);
      if (close !== -1) {
        flush(i);
        i = close + tickCount;
        segStart = i;
        continue;
      }
    }

    i += 1;
  }

  if (!inFence) flush(n);
  return spans;
}

const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "case",
  "throw",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "new",
  "else",
  "do",
  "yield",
  "await"
]);

const REGEX_PREV_PUNCT = new Set([
  "",
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "=>"
]);

function isIdentStart(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentPart(code) {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

/**
 * TS / TSX / JS から文字列リテラル・テンプレートリテラル・JSX テキストを抽出する。
 * 文字列のエスケープ構造を壊さないよう、生ソースのオフセットをそのまま返す。
 */
export function extractCodeSpans(text, { jsx = false, includeComments = false } = {}) {
  /** @type {TextSpan[]} */
  const spans = [];
  const n = text.length;
  let i = 0;

  /** @type {Array<{ type: "template" | "jsx-expr" | "jsx-children"; braceDepth?: number }>} */
  const stack = [];
  let prevToken = "";
  let prevTokenIsIdent = false;

  const canStartRegex = () => REGEX_PREV_PUNCT.has(prevToken) || (prevTokenIsIdent && REGEX_PREV_KEYWORDS.has(prevToken));

  const canStartJsx = () => {
    if (!jsx) return false;
    if (prevToken === "return" || prevToken === "yield" || prevToken === "await" || prevToken === "case") return true;
    return REGEX_PREV_PUNCT.has(prevToken) && prevToken !== ">";
  };

  while (i < n) {
    const top = stack[stack.length - 1];

    // JSX 子テキスト領域
    if (top?.type === "jsx-children") {
      if (text[i] === "{") {
        stack.push({ type: "jsx-expr", braceDepth: 1 });
        prevToken = "{";
        prevTokenIsIdent = false;
        i += 1;
        continue;
      }
      if (text[i] === "<") {
        // 閉じタグ </...>
        if (text[i + 1] === "/") {
          const close = text.indexOf(">", i + 2);
          stack.pop();
          i = close === -1 ? n : close + 1;
          prevToken = ")";
          prevTokenIsIdent = false;
          continue;
        }
        // 子要素の開始タグ <Tag ...> または <>
        const tagRes = scanJsxOpenTag(text, i);
        if (tagRes) {
          // 属性内の文字列スパンも拾う
          for (const s of tagRes.attrSpans) spans.push(s);
          if (!tagRes.selfClosing) stack.push({ type: "jsx-children" });
          i = tagRes.end;
          prevToken = ")";
          prevTokenIsIdent = false;
          continue;
        }
      }
      // テキストノード読み取り。タグとして読めない「<」は1文字として進める（進めないと終わらない）
      const start = i;
      if (text[i] === "<") i += 1;
      while (i < n && text[i] !== "<" && text[i] !== "{") i += 1;
      if (i > start) spans.push({ start, end: i, kind: "jsx" });
      continue;
    }

    const ch = text[i];

    // 空白
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }

    // 行コメント
    if (ch === "/" && text[i + 1] === "/") {
      const start = i + 2;
      const nl = text.indexOf("\n", start);
      const end = nl === -1 ? n : nl;
      if (includeComments && end > start) spans.push({ start, end, kind: "comment" });
      i = nl === -1 ? n : nl + 1;
      continue;
    }

    // ブロックコメント
    if (ch === "/" && text[i + 1] === "*") {
      const start = i + 2;
      const close = text.indexOf("*/", start);
      const end = close === -1 ? n : close;
      if (includeComments && end > start) spans.push({ start, end, kind: "comment" });
      i = close === -1 ? n : close + 2;
      continue;
    }

    // 文字列リテラル "..." / '...'
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i + 1;
      i += 1;
      while (i < n && text[i] !== quote) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === "\n") break;
        else i += 1;
      }
      const end = i;
      if (end > start) spans.push({ start, end, kind: "string" });
      if (i < n && text[i] === quote) i += 1;
      prevToken = "string";
      prevTokenIsIdent = false;
      continue;
    }

    // テンプレートリテラル `...`
    if (ch === "`") {
      i += 1;
      i = scanTemplateChunk(text, i, spans, stack);
      prevToken = "string";
      prevTokenIsIdent = false;
      continue;
    }

    // 正規表現リテラル
    if (ch === "/" && canStartRegex()) {
      i += 1;
      let inClass = false;
      while (i < n) {
        const c = text[i];
        if (c === "\\") {
          i += 2;
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          i += 1;
          while (i < n && isIdentStart(text.charCodeAt(i))) i += 1;
          break;
        } else if (c === "\n") {
          break;
        }
        i += 1;
      }
      prevToken = "regex";
      prevTokenIsIdent = false;
      continue;
    }

    // JSX 開始タグ（式中）
    if (ch === "<" && canStartJsx()) {
      const tagRes = scanJsxOpenTag(text, i);
      if (tagRes) {
        for (const s of tagRes.attrSpans) spans.push(s);
        if (!tagRes.selfClosing) stack.push({ type: "jsx-children" });
        i = tagRes.end;
        prevToken = ")";
        prevTokenIsIdent = false;
        continue;
      }
    }

    // 波括弧（テンプレート式 ${...} や JSX 式 {...} の追跡）
    if (ch === "{") {
      if (top && (top.type === "template" || top.type === "jsx-expr")) {
        top.braceDepth = (top.braceDepth ?? 1) + 1;
      }
      prevToken = "{";
      prevTokenIsIdent = false;
      i += 1;
      continue;
    }

    if (ch === "}") {
      if (top && (top.type === "template" || top.type === "jsx-expr")) {
        top.braceDepth = (top.braceDepth ?? 1) - 1;
        if (top.braceDepth <= 0) {
          stack.pop();
          i += 1;
          if (top.type === "template") {
            i = scanTemplateChunk(text, i, spans, stack);
            prevToken = "string";
            prevTokenIsIdent = false;
          } else {
            prevToken = "}";
            prevTokenIsIdent = false;
          }
          continue;
        }
      }
      prevToken = "}";
      prevTokenIsIdent = false;
      i += 1;
      continue;
    }

    // 識別子・キーワード
    if (isIdentStart(text.charCodeAt(i))) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(text.charCodeAt(i))) i += 1;
      prevToken = text.slice(start, i);
      prevTokenIsIdent = true;
      continue;
    }

    // アロー演算子 =>
    if (ch === "=" && text[i + 1] === ">") {
      prevToken = "=>";
      prevTokenIsIdent = false;
      i += 2;
      continue;
    }

    prevToken = ch;
    prevTokenIsIdent = false;
    i += 1;
  }

  return spans;
}

function scanTemplateChunk(text, startIndex, spans, stack) {
  const n = text.length;
  let i = startIndex;
  while (i < n) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text[i] === "`") {
      if (i > startIndex) spans.push({ start: startIndex, end: i, kind: "template" });
      return i + 1;
    }
    if (text[i] === "$" && text[i + 1] === "{") {
      if (i > startIndex) spans.push({ start: startIndex, end: i, kind: "template" });
      stack.push({ type: "template", braceDepth: 1 });
      return i + 2;
    }
    i += 1;
  }
  if (i > startIndex) spans.push({ start: startIndex, end: i, kind: "template" });
  return i;
}

/**
 * JSX 開始タグ `<Tag attr="..." expr={...}>` または `<>` をスキャンする。
 * 不正なら null。属性内の文字列リテラルも attrSpans として返す。
 */
function scanJsxOpenTag(text, start) {
  const n = text.length;
  if (text[start] !== "<") return null;
  // Fragment <>
  if (text[start + 1] === ">") {
    return { end: start + 2, selfClosing: false, attrSpans: [] };
  }
  if (!isIdentStart(text.charCodeAt(start + 1))) return null;

  let i = start + 2;
  while (i < n && (isIdentPart(text.charCodeAt(i)) || text[i] === "." || text[i] === "-")) i += 1;

  // 型引数 <Tag<Item> ...> は読み飛ばす
  if (text[i] === "<") {
    let depth = 0;
    while (i < n) {
      if (text[i] === "<") depth += 1;
      else if (text[i] === ">") depth -= 1;
      i += 1;
      if (depth === 0) break;
    }
  }

  // タグ名の直後は空白、/、> のいずれかでなければ JSX タグではない（例: `<T, U>` 等）
  if (i < n && text[i] !== " " && text[i] !== "\t" && text[i] !== "\n" && text[i] !== "\r" && text[i] !== "/" && text[i] !== ">") {
    return null;
  }

  /** @type {TextSpan[]} */
  const attrSpans = [];
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === ">") {
      return { end: i + 2, selfClosing: true, attrSpans };
    }
    if (ch === ">") {
      return { end: i + 1, selfClosing: false, attrSpans };
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      const s = i + 1;
      i += 1;
      while (i < n && text[i] !== q) {
        if (text[i] === "\\") i += 2;
        else i += 1;
      }
      if (i > s) attrSpans.push({ start: s, end: i, kind: "string" });
      if (i < n) i += 1;
      continue;
    }
    if (ch === "{") {
      // 属性内の式 {...} をネスト対応でスキップしつつ、内部の文字列リテラルも拾う
      const exprStart = i + 1;
      let depth = 1;
      i += 1;
      while (i < n && depth > 0) {
        const c = text[i];
        if (c === '"' || c === "'") {
          const q = c;
          i += 1;
          while (i < n && text[i] !== q) {
            if (text[i] === "\\") i += 2;
            else i += 1;
          }
          if (i < n) i += 1;
          continue;
        }
        if (c === "`") {
          i += 1;
          while (i < n && text[i] !== "`") {
            if (text[i] === "\\") i += 2;
            else i += 1;
          }
          if (i < n) i += 1;
          continue;
        }
        if (c === "{") depth += 1;
        else if (c === "}") depth -= 1;
        i += 1;
      }
      const exprEnd = i - 1;
      if (exprEnd > exprStart) {
        const inner = extractCodeSpans(text.slice(exprStart, exprEnd), { jsx: true });
        for (const s of inner) {
          attrSpans.push({ start: exprStart + s.start, end: exprStart + s.end, kind: s.kind });
        }
      }
      continue;
    }
    i += 1;
  }
  return null;
}

function fileMode(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (DOC_EXTS.has(ext)) return "doc";
  if (CODE_EXTS.has(ext)) return JSX_EXTS.has(ext) ? "jsx" : "code";
  return null;
}

/**
 * 1 ファイルのテキストを検査し、検出一覧を返す。
 * @param {string} text
 * @param {string} filePath
 * @param {{ includeComments?: boolean; rules?: readonly import("./ja-lint-rules.mjs").JaLintRule[] }} [options]
 * @returns {Finding[]}
 */
export function lintText(text, filePath, options = {}) {
  const mode = fileMode(filePath);
  if (!mode) return [];
  const rules = options.rules ?? JA_LINT_RULES;
  const spans =
    mode === "doc"
      ? extractMarkdownSpans(text)
      : extractCodeSpans(text, { jsx: mode === "jsx", includeComments: Boolean(options.includeComments) });

  const starts = lineIndex(text);
  const suppressed = collectSuppressions(text);
  /** @type {Finding[]} */
  const findings = [];

  for (const span of spans) {
    const slice = text.slice(span.start, span.end);
    // 日本語（ひらがな・カタカナ・漢字・全角記号）を1文字も含まなければスキップ
    if (!/[\u3040-\u30ff\u4e00-\u9fff——──]/.test(slice)) continue;

    for (const rule of rules) {
      if (rule.scope === "doc" && mode !== "doc") continue;
      if (rule.scope === "code" && mode === "doc") continue;

      const flags = rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`;
      const re = new RegExp(rule.pattern.source, flags);
      for (const m of slice.matchAll(re)) {
        if (m.index === undefined) continue;
        const absStart = span.start + m.index;
        const absEnd = absStart + m[0].length;
        const pos = offsetToPos(starts, absStart);
        if (isSuppressed(suppressed, pos.line, rule.id, rule.category)) continue;
        const endPos = offsetToPos(starts, absEnd);
        const replacement =
          typeof rule.fix === "function"
            ? rule.fix(m[0])
            : typeof rule.fix === "string"
              ? rule.fix
              : null;

        findings.push({
          file: filePath,
          line: pos.line,
          column: pos.column,
          endLine: endPos.line,
          endColumn: endPos.column,
          start: absStart,
          end: absEnd,
          ruleId: rule.id,
          category: rule.category,
          severity: rule.severity,
          match: m[0],
          replacement,
          message: rule.message,
          ...(rule.suggestion ? { suggestion: rule.suggestion } : {})
        });
      }
    }
  }

  findings.sort((a, b) => a.start - b.start || a.ruleId.localeCompare(b.ruleId));
  return findings;
}

/**
 * 自動修正可能な finding を適用したテキストと適用件数を返す。
 * 重複する範囲がある場合は先頭側を優先し、安全に 1 パスで書き換える。
 */
export function fixText(text, filePath, options = {}) {
  const findings = lintText(text, filePath, options);
  const fixable = findings.filter((f) => f.replacement !== null && f.replacement !== f.match);
  if (fixable.length === 0) return { text, fixedCount: 0, remaining: findings };

  /** @type {Finding[]} */
  const edits = [];
  let lastEnd = -1;
  for (const f of fixable) {
    if (f.start < lastEnd) continue;
    edits.push(f);
    lastEnd = f.end;
  }

  let next = text;
  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const e = edits[i];
    next = next.slice(0, e.start) + e.replacement + next.slice(e.end);
  }

  const remaining = lintText(next, filePath, options);
  return { text: next, fixedCount: edits.length, remaining };
}

function isExcludedByDefault(relPath) {
  return DEFAULT_EXCLUDE_PATTERNS.some((re) => re.test(relPath));
}

function walkPath(target, out, explicit) {
  if (!existsSync(target)) return;
  const st = statSync(target);
  if (st.isFile()) {
    const rel = relative(ROOT, target);
    if (fileMode(target) && (explicit || !isExcludedByDefault(rel))) {
      out.push(target);
    }
    return;
  }
  if (!st.isDirectory()) return;
  for (const entry of readdirSync(target)) {
    if (SKIP_DIRS.has(entry)) continue;
    const child = join(target, entry);
    const cst = statSync(child);
    if (cst.isDirectory()) {
      // packages/<pkg>/src 以外（local や dist 等）も src 配下を基本にする
      walkPath(child, out, explicit);
    } else if (cst.isFile()) {
      const rel = relative(ROOT, child);
      if (fileMode(child) && (explicit || !isExcludedByDefault(rel))) {
        out.push(child);
      }
    }
  }
}

function gitChangedFiles(stagedOnly) {
  const files = new Set();
  const runGit = (args) => {
    try {
      const out = execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      for (const line of out.split("\n")) {
        const trimmed = line.trim();
        if (trimmed) files.add(resolve(ROOT, trimmed));
      }
    } catch {
      // git 管理外や空リポでも落とさない
    }
  };
  runGit(["diff", "--cached", "--name-only", "--diff-filter=ACMR"]);
  if (!stagedOnly) {
    runGit(["diff", "--name-only", "--diff-filter=ACMR"]);
    runGit(["ls-files", "--others", "--exclude-standard"]);
  }
  return [...files].filter((p) => {
    const rel = relative(ROOT, p);
    return existsSync(p) && Boolean(fileMode(p)) && !isExcludedByDefault(rel);
  });
}

function parseArgs(argv) {
  const opts = {
    fix: false,
    strict: false,
    quiet: false,
    json: false,
    changed: false,
    staged: false,
    includeComments: false,
    paths: []
  };
  for (const arg of argv) {
    if (arg === "--fix") opts.fix = true;
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--quiet") opts.quiet = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--changed") opts.changed = true;
    else if (arg === "--staged") opts.staged = true;
    else if (arg === "--include-comments") opts.includeComments = true;
    else if (arg === "-h" || arg === "--help") {
      console.log(
        [
          "Usage: node scripts/lint-ja.mjs [options] [paths...]",
          "  --fix              安全に自動修正できる違反を書き換える",
          "  --strict           warn でも終了コード 1 にする",
          "  --quiet            error のみ表示する",
          "  --json             JSON 形式で出力する",
          "  --changed          git の変更・未追跡ファイルのみ検査する",
          "  --staged           git のステージ済みファイルのみ検査する",
          "  --include-comments コードのコメント内も検査する"
        ].join("\n")
      );
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      opts.paths.push(arg);
    } else {
      console.error(`不明なオプション: ${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  /** @type {string[]} */
  const targets = [];

  if (opts.staged || opts.changed) {
    targets.push(...gitChangedFiles(opts.staged));
  } else if (opts.paths.length > 0) {
    for (const p of opts.paths) {
      walkPath(resolve(process.cwd(), p), targets, true);
    }
  } else {
    for (const r of DEFAULT_ROOTS) {
      walkPath(join(ROOT, r), targets, false);
    }
  }

  const uniqueTargets = [...new Set(targets)].sort();
  /** @type {Finding[]} */
  const allFindings = [];
  let totalFixed = 0;
  let filesModified = 0;

  for (const absPath of uniqueTargets) {
    const relPath = relative(ROOT, absPath);
    const original = readFileSync(absPath, "utf8");
    if (opts.fix) {
      const res = fixText(original, relPath, { includeComments: opts.includeComments });
      if (res.fixedCount > 0 && res.text !== original) {
        writeFileSync(absPath, res.text, "utf8");
        totalFixed += res.fixedCount;
        filesModified += 1;
      }
      allFindings.push(...res.remaining);
    } else {
      allFindings.push(...lintText(original, relPath, { includeComments: opts.includeComments }));
    }
  }

  const visible = opts.quiet ? allFindings.filter((f) => f.severity === "error") : allFindings;
  const errors = allFindings.filter((f) => f.severity === "error").length;
  const warnings = allFindings.filter((f) => f.severity === "warn").length;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          filesScanned: uniqueTargets.length,
          filesModified,
          fixedCount: totalFixed,
          errors,
          warnings,
          findings: visible
        },
        null,
        2
      )
    );
  } else {
    for (const f of visible) {
      const tag = f.severity === "error" ? "ERROR" : "WARN ";
      const fixHint = f.replacement !== null ? ` → 「${f.replacement}」(--fix可)` : f.suggestion ? `（案: ${f.suggestion}）` : "";
      console.log(`${f.file}:${f.line}:${f.column} [${tag}] ${f.ruleId}: 「${f.match}」${fixHint}`);
      console.log(`  ${f.message}`);
    }
    const summaryParts = [`対象 ${uniqueTargets.length} 件`, `error ${errors} 件`, `warn ${warnings} 件`];
    if (opts.fix) summaryParts.push(`自動修正 ${totalFixed} 件（${filesModified} ファイル）`);
    console.log(`日本語 Lint: ${summaryParts.join(" / ")}`);
  }

  if (errors > 0 || (opts.strict && warnings > 0)) {
    process.exit(1);
  }
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === thisFile) {
  main();
}
