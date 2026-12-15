import { installAi } from "agent";
import { afterEach, describe, expect, it } from "vitest";
import { applySessionOps, createSession, createThread, draftSpeak, type Session } from "./session";

const NEMOTRON = "@cf/nvidia/nemotron-3-120b-a12b";

function withThread(): Session {
  return createThread(createSession(), 1);
}

function toolCall(id: string, name: string, args: unknown) {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

describe("チャットからの会話とメール送信の操作", () => {
  afterEach(() => installAi(null));

  it("名前・モデル・メール送信を、返答を書いたあとで画面と同じ関数で当てる", async () => {
    let round = 0;
    installAi({
      run: async () => {
        round += 1;
        if (round === 1) {
          return {
            choices: [{
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  toolCall("1", "manage_thread", { op: "rename", title: "週末の相談" }),
                  toolCall("2", "manage_thread", { op: "model", model: NEMOTRON }),
                  toolCall("3", "set_mail_sending", { enabled: true })
                ]
              }
            }]
          };
        }
        return { choices: [{ message: { role: "assistant", content: "変えました" } }] };
      },
      websearch: async () => new Response("{}")
    });
    const session = withThread();
    const draft = await draftSpeak(session, "この会話の名前を変えて、モデルも変えて、メール送信を有効にして", 2);
    expect(draft.sessionOps).toEqual([
      { kind: "thread_rename", id: "t1", title: "週末の相談" },
      { kind: "thread_model", id: "t1", model: NEMOTRON },
      { kind: "mail_sending", enabled: true }
    ]);
    const next = applySessionOps(draft.next, draft.sessionOps, 3);
    const thread = next.threads.find((row) => row.id === "t1")!;
    expect(thread).toMatchObject({ title: "週末の相談", titleLocked: true, model: NEMOTRON });
    expect(thread.lines.at(-1)).toMatchObject({ role: "assistant", text: "変えました" });
    expect(next.desk.sendEnabled).toBe(true);
  });

  it("新しい会話は返答を書いたあとで作って開き、返答は元の会話に残る", () => {
    const session = withThread();
    const spoken: Session = { ...session, threads: session.threads.map((row) => ({ ...row, lines: [{ role: "assistant" as const, text: "作ります" }] })) };
    const next = applySessionOps(spoken, [{ kind: "thread_create", title: "別件" }], 3);
    expect(next.activeThreadId).toBe("t2");
    expect(next.threads.find((row) => row.id === "t2")).toMatchObject({ title: "別件", lines: [] });
    expect(next.threads.find((row) => row.id === "t1")?.lines).toHaveLength(1);
    expect(applySessionOps(next, [{ kind: "thread_select", id: "t1" }], 4).activeThreadId).toBe("t1");
  });
});
