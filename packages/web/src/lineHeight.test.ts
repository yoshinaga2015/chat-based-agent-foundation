import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
const hitl = readFileSync(new URL("./ui/hitl.tsx", import.meta.url), "utf8");

describe("行間", () => {
  it("body の既定が 1.7", () => {
    expect(css).toMatch(/\nbody\s*\{[^}]*line-height:\s*1\.7;/);
  });

  it.each(["xs", "sm", "base", "lg", "xl"])("text-%s の line-height も 1.7（Tailwind は文字サイズと一緒に行間を決める）", (size) => {
    expect(css).toContain(`--text-${size}--line-height: 1.7;`);
  });

  it("確認カードの本文は leading-snug のままにしない", () => {
    expect(hitl).not.toMatch(/<p className="min-w-0 leading-snug/);
  });
});
