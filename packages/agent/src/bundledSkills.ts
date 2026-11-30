/**
 * 製品同梱の Agent Skills（Workers でも fs 無しで載せる）。
 * 正本ファイルは repo の product-skills/。
 * 煙テスト用は本番棚に載せない（SMOKE_SKILL_PACKAGES）。
 */
import { skillPackageFromSkillMd, type SkillPackage } from "./agentSkills";
import { domainPack } from "./domain";
import type { UserSkill } from "./skills";

const SMOKE_ECHO_MD = `---
name: smoke-echo
description: >
  Echo a short confirmation using existing tools only.
  Use when verifying Agent Skills loading in fudo.
---

# smoke-echo

1. Read \`references/notes.md\` via read_skill_resource (path: references/notes.md).
2. Reply with one line that includes the phrase from that file.
3. Do not invent tools. Use only registered tools if any action is needed.
`;

const SMOKE_ECHO_NOTES = `phrase: fudo-skills-ok
`;

function mustPackage(
  raw: string,
  files: Record<string, string>,
  root: string
): SkillPackage {
  const built = skillPackageFromSkillMd(raw, files, root);
  if (!built.ok) {
    throw new Error(`bundled skill ${root}: ${built.reason}`);
  }
  return built.skill;
}

/** 本番ユーザーの初期棚。煙テストは含めない。 */
export const BUNDLED_SKILL_PACKAGES: Readonly<Record<string, SkillPackage>> = {};

/**
 * 検証専用（Vitest・Flow 手動）。desk／turn の既定同梱には入れない。
 * 正本: product-skills/smoke-echo/
 */
export const SMOKE_SKILL_PACKAGES: Readonly<Record<string, SkillPackage>> = {
  "smoke-echo": mustPackage(SMOKE_ECHO_MD, { "references/notes.md": SMOKE_ECHO_NOTES }, "smoke-echo")
};

export function bundledSkillShelf(): Record<string, { name: string; description: string; body: string }> {
  return shelfFromPackages(BUNDLED_SKILL_PACKAGES);
}

/** 殻の同梱と、差し込まれたパックのスキル。同名はパックが勝つ。 */
export function installedSkillPackages(): Readonly<Record<string, SkillPackage>> {
  const extra = domainPack().skills;
  if (!extra) return BUNDLED_SKILL_PACKAGES;
  return { ...BUNDLED_SKILL_PACKAGES, ...extra };
}

/**
 * 保存済みのスキルに、パックのスキルを重ねる。
 * hidden の名前はパックから戻さない。利用者が書き換えたものだけ保存版を使う。
 */
export function materializeSkills(
  stored: Readonly<Record<string, UserSkill>> | undefined
): Record<string, UserSkill> {
  const installed = shelfFromPackages(installedSkillPackages());
  const next: Record<string, UserSkill> = {};
  const hidden = new Set<string>();
  for (const [name, skill] of Object.entries(stored ?? {})) {
    if (skill.hidden) {
      hidden.add(name);
      if (installed[name]) next[name] = { ...skill, hidden: true };
      continue;
    }
    if (installed[name] && skill.edited !== true) continue;
    next[name] = skill;
  }
  for (const [name, skill] of Object.entries(installed)) {
    if (hidden.has(name) || next[name]) continue;
    next[name] = skill;
  }
  return next;
}

/** 一覧とモデルに出すスキル。hidden は除く。 */
export function visibleSkills(
  skills: Readonly<Record<string, UserSkill>>
): Record<string, UserSkill> {
  const visible: Record<string, UserSkill> = {};
  for (const [name, skill] of Object.entries(skills)) {
    if (!skill.hidden) visible[name] = skill;
  }
  return visible;
}

/** テスト用: smoke-echo を skills 入力に載せる。 */
export function smokeSkillShelf(): Record<
  string,
  { name: string; description: string; body: string; files?: Record<string, string> }
> {
  const shelf: Record<
    string,
    { name: string; description: string; body: string; files?: Record<string, string> }
  > = {};
  for (const [name, pkg] of Object.entries(SMOKE_SKILL_PACKAGES)) {
    shelf[name] = {
      name: pkg.frontmatter.name,
      description: pkg.frontmatter.description,
      body: pkg.instructions,
      ...(Object.keys(pkg.files).length > 0 ? { files: { ...pkg.files } } : {})
    };
  }
  return shelf;
}

function shelfFromPackages(
  packages: Readonly<Record<string, SkillPackage>>
): Record<string, { name: string; description: string; body: string }> {
  const shelf: Record<string, { name: string; description: string; body: string }> = {};
  for (const [name, pkg] of Object.entries(packages)) {
    shelf[name] = {
      name: pkg.frontmatter.name,
      description: pkg.frontmatter.description,
      body: pkg.instructions
    };
  }
  return shelf;
}
