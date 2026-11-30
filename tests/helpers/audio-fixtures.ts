export function wavFixture() {
  const bytes = new ArrayBuffer(44 + 16000 * 4);
  const view = new DataView(bytes),
    u = new Uint8Array(bytes);
  const text = (offset: number, s: string) => u.set(new TextEncoder().encode(s), offset);
  text(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes.byteLength - 44, true);
  return bytes;
}
