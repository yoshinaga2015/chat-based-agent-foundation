import { describe, expect, it } from "vitest";
import { frameTimes, wavOf } from "./fileReading";

describe("動画の読み取り", () => {
  it("短い動画は少なく、長い動画は全体から12コマまで", () => {
    expect(frameTimes(0)).toEqual([0]);
    expect(frameTimes(6)).toEqual([1.5, 4.5]);
    const long = frameTimes(1200);
    expect([long.length, long[0], long.at(-1)]).toEqual([12, 50, 1150]);
  });

  it("16ビットの WAV にする", () => {
    const view = new DataView(wavOf(new Float32Array([0, 1, -2]), 16_000));
    expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe("RIFF");
    expect([view.byteLength, view.getUint32(24, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([50, 16_000, 32_767, -32_767]);
  });
});
