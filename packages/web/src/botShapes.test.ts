import { BOT_SHAPE_COUNT } from "agent";
import { expect, it } from "vitest";
import { BOT_SHAPES } from "./botShapes";

it("選べる形の数だけ絵があり、名前が重ならない", () => {
  expect(BOT_SHAPES).toHaveLength(BOT_SHAPE_COUNT);
  expect(new Set(BOT_SHAPES.map((shape) => shape.label)).size).toBe(BOT_SHAPE_COUNT);
});
