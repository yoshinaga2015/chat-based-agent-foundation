import { describe, expect, it } from "vitest";
import { capabilityCatalog, capabilityGapsFromEnv } from "./capabilityGaps";

const MAIL = { FUDO_OWNER_EMAIL: "o@example.com", FUDO_GMAIL_CLIENT_ID: "id", FUDO_GMAIL_CLIENT_SECRET: "s", FUDO_GMAIL_REFRESH_TOKEN: "r" };

describe("capabilityGapsFromEnv", () => {
  it("揃っていれば空", () => {
    expect(
      capabilityGapsFromEnv(
        {
          ANTHROPIC_API_KEY: "sk-ant-x",
          FUDO_CONTAINERS: "1",
          GITHUB_APP_ID: "1",
          GITHUB_APP_PRIVATE_KEY: "k",
          GITHUB_APP_INSTALLATION_ID: "2",
          FUDO_AGENT_REPOS: "owner/repo",
          FUDO_OWNER_EMAIL: "owner@example.com",
          FUDO_GMAIL_CLIENT_ID: "id",
          FUDO_GMAIL_CLIENT_SECRET: "s",
          FUDO_GMAIL_REFRESH_TOKEN: "r"
        },
        true
      )
    ).toEqual([]);
  });

  it("Claude Code に足りない名前だけを出す", () => {
    expect(capabilityGapsFromEnv({ FUDO_CONTAINERS: "1", ...MAIL }, false)).toEqual([
      { id: "run_agent", label: "Claude Code", missing: ["ANTHROPIC_API_KEY", "DOCS"] },
      {
        id: "agent_repos",
        label: "GitHub リポジトリ連携",
        missing: ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_INSTALLATION_ID", "FUDO_AGENT_REPOS"]
      }
    ]);
  });

  it("FUDO_AGENT_REPOS の空や不正は無い扱い", () => {
    const gaps = capabilityGapsFromEnv(
      {
        ANTHROPIC_API_KEY: "sk",
        FUDO_CONTAINERS: "1",
        GITHUB_APP_ID: "1",
        GITHUB_APP_PRIVATE_KEY: "k",
        GITHUB_APP_INSTALLATION_ID: "2",
        FUDO_AGENT_REPOS: "bad, also-bad",
        ...MAIL
      },
      true
    );
    expect(gaps).toEqual([
      { id: "agent_repos", label: "GitHub リポジトリ連携", missing: ["FUDO_AGENT_REPOS"] }
    ]);
  });

  it("能力の名前は、不足の有無にかかわらず同じ順", () => {
    expect(capabilityCatalog().map((item) => item.label)).toEqual([
      "Claude Code",
      "GitHub リポジトリ連携",
      "定期実行の報告メール"
    ]);
    expect(capabilityCatalog().find((item) => item.id === "report_mail")?.detail).toBe(
      "実行完了時にメールで通知します。環境変数（FUDO_OWNER_EMAIL・FUDO_GMAIL_*）で変更できます。"
    );
  });

  it("報告メールは宛先と Gmail の資格情報の足りない名前を出す", () => {
    const full = { ANTHROPIC_API_KEY: "sk", FUDO_CONTAINERS: "1", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "k", GITHUB_APP_INSTALLATION_ID: "2", FUDO_AGENT_REPOS: "o/r" };
    expect(capabilityGapsFromEnv({ ...full, FUDO_OWNER_EMAIL: "o@example.com", FUDO_GMAIL_CLIENT_ID: "id" }, true)).toEqual([
      { id: "report_mail", label: "定期実行の報告メール", missing: ["FUDO_GMAIL_CLIENT_SECRET", "FUDO_GMAIL_REFRESH_TOKEN"] }
    ]);
  });
});
