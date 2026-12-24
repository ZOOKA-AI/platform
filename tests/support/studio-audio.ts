/** Mono 8-bit PCM at 8 kHz, generated without a codec binary. */
export function studioTestWav(samples = 8000) {
  const data = Buffer.alloc(44 + samples);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(8000, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write("data", 36);
  data.writeUInt32LE(samples, 40);
  for (let i = 0; i < samples; i++) {
    data[44 + i] =
      128 + Math.round(24 * Math.sin((2 * Math.PI * 440 * i) / 8000));
  }
  return data;
}
