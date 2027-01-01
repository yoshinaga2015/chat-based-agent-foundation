import { describe, expect, it } from "vitest";
import { placeSearch, readPlace } from "./place";

describe("画面の場所と URL", () => {
  it("会話は thread、ほかの画面は pane で表し、読み戻せる", () => {
    expect(placeSearch("", { pane: "chat", thread: "t5" })).toBe("?thread=t5");
    expect(placeSearch("?thread=t5", { pane: "kanban", thread: "t5" })).toBe("?pane=kanban");
    expect(placeSearch("?pane=kanban", { pane: "chat", thread: null })).toBe("");
    expect(readPlace("?thread=t5")).toEqual({ pane: "chat", thread: "t5", bot: null });
    expect(readPlace("?pane=ability")).toEqual({ pane: "ability", thread: null, bot: null });
    expect(readPlace("")).toEqual({ pane: null, thread: null, bot: null });
  });

  it("Bot の画面では、開いている Bot も残す。ほかの画面へ移ると外れる", () => {
    expect(placeSearch("", { pane: "bots", thread: "t5", bot: "bot-1" })).toBe("?pane=bots&bot=bot-1");
    expect(readPlace("?pane=bots&bot=bot-1")).toEqual({ pane: "bots", thread: null, bot: "bot-1" });
    expect(placeSearch("?pane=bots&bot=bot-1", { pane: "chat", thread: "t5", bot: "bot-1" })).toBe("?thread=t5");
    expect(readPlace("?pane=bots&bot=%3Cx%3E").bot).toBeNull();
  });

  it("知らない画面とおかしな id は読まず、ほかの印は残す", () => {
    expect(readPlace("?pane=nope&thread=%3Cscript%3E")).toEqual({ pane: "chat", thread: null, bot: null });
    expect(placeSearch("?gallery=1", { pane: "bots", thread: null })).toBe("?gallery=1&pane=bots");
  });
});
