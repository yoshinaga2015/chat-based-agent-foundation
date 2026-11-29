import { afterEach, describe, expect, it } from "vitest";
import { skillPackageFromSkillMd } from "./agentSkills";
import { materializeSkills } from "./bundledSkills";
import { createDesk, deskDeleteItem, snapshot } from "./desk";
import { installDomainPack, resetDomainPack, type DomainPack } from "./domain";

const RAW = `---
name: pack-note
description: パックの手順。
---

# 手順

本文だけに出る句: pack-note-body
`;

function packWithSkill(): DomainPack {
  const built = skillPackageFromSkillMd(RAW, {}, "pack-note");
  if (!built.ok) throw new Error(built.reason);
  return {
    id: "fixture",
    empty: () => null,
    dump: () => ({ dialogue: null, files: [] }),
    load: () => null,
    calcNames: [],
    calcs: () => new Map(),
    skills: { "pack-note": built.skill }
  };
}

function skillNames(desk: ReturnType<typeof createDesk>): string[] {
  return (snapshot(desk) as { skills: { name: string }[] }).skills.map((skill) => skill.name);
}

describe("パックのスキル", () => {
  afterEach(() => {
    resetDomainPack();
  });

  it("一覧に出て、消すとこのセッションには戻らない", () => {
    installDomainPack(packWithSkill());
    const desk = createDesk();
    expect(skillNames(desk)).toContain("pack-note");
    const gone = deskDeleteItem(desk, { kind: "skill", id: "pack-note" }, 1);
    expect(gone.skills["pack-note"]?.hidden).toBe(true);
    expect(skillNames(gone)).not.toContain("pack-note");
    expect(skillNames(createDesk())).toContain("pack-note");
  });

  it("自分で作ったスキルはレコードごと消える", () => {
    installDomainPack(packWithSkill());
    const desk = createDesk();
    const withMine = {
      ...desk,
      skills: {
        ...desk.skills,
        mine: { name: "mine", description: "自分の手順", body: "本文" }
      }
    };
    const gone = deskDeleteItem(withMine, { kind: "skill", id: "mine" }, 2);
    expect(gone.skills.mine).toBeUndefined();
    expect(gone.skills["pack-note"]?.hidden).toBeUndefined();
    expect(skillNames(gone)).toContain("pack-note");
  });

  it("保存済みのパックの写しは現行版へ戻し、利用者が書き換えたものは残す", () => {
    installDomainPack(packWithSkill());
    const stale = { name: "pack-note", description: "古い手順。", body: "古い本文" };
    expect(materializeSkills({ "pack-note": stale })["pack-note"]?.body).toContain("pack-note-body");
    const edited = { ...stale, edited: true };
    expect(materializeSkills({ "pack-note": edited })["pack-note"]).toEqual(edited);
    const hidden = { ...stale, hidden: true };
    expect(materializeSkills({ "pack-note": hidden })["pack-note"]?.hidden).toBe(true);
  });
});
