import assert from "node:assert/strict";
import test from "node:test";
import { encodeWav } from "./voice-recorder.ts";

test("WAV 编码器输出 DeepSeek 可接受的 PCM 头和采样数据", () => {
  const wav = new DataView(encodeWav(new Float32Array([-1, 0, 1]), 16_000));
  assert.equal(readText(wav, 0, 4), "RIFF");
  assert.equal(readText(wav, 8, 4), "WAVE");
  assert.equal(wav.getUint16(20, true), 1);
  assert.equal(wav.getUint16(22, true), 1);
  assert.equal(wav.getUint32(24, true), 16_000);
  assert.equal(wav.getUint16(34, true), 16);
  assert.equal(wav.getInt16(44, true), -32_768);
  assert.equal(wav.getInt16(46, true), 0);
  assert.equal(wav.getInt16(48, true), 32_767);
});

function readText(view: DataView, offset: number, length: number) {
  return String.fromCharCode(
    ...Array.from({ length }, (_, index) => view.getUint8(offset + index)),
  );
}
