/**
 * Reads a texture's picture out of a binary glTF (`.glb`). three's GLTFLoader does this through `Blob` and
 * `URL.createObjectURL`, and React Native cannot make a Blob from bytes.
 */
export interface EmbeddedImage {
  bytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

interface GltfJson {
  textures?: { source?: number }[];
  images?: { bufferView?: number; mimeType?: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
}

export function embeddedImage(glb: ArrayBuffer, textureIndex: number): EmbeddedImage {
  const view = new DataView(glb);
  if (glb.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a binary glTF');
  let json: GltfJson | undefined;
  let bin: { offset: number; length: number } | undefined;
  for (let at = 12; at + 8 <= glb.byteLength; ) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const offset = at + 8;
    if (offset + length > glb.byteLength) throw new Error('the file is cut short');
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, offset, length))) as GltfJson;
    else if (type === BIN_CHUNK) bin = { offset, length };
    at = offset + length;
  }
  const source = json?.textures?.[textureIndex]?.source;
  const image = source === undefined ? undefined : json!.images?.[source];
  const part = image?.bufferView === undefined ? undefined : json!.bufferViews?.[image.bufferView];
  if (!image || !part || !bin || part.buffer !== 0) throw new Error(`texture ${textureIndex} is not inside the file`);
  const start = part.byteOffset ?? 0;
  if (start + part.byteLength > bin.length) throw new Error(`texture ${textureIndex} reaches past the data`);
  const bytes = new Uint8Array(glb, bin.offset + start, part.byteLength);
  if (image.mimeType !== 'image/jpeg' && image.mimeType !== 'image/png') throw new Error(`cannot read ${image.mimeType}`);
  return { bytes, mimeType: image.mimeType, ...imageSize(bytes, image.mimeType) };
}

/** The size written in the picture's header. three needs it before the GL side has decoded the picture. */
function imageSize(bytes: Uint8Array, mimeType: string): { width: number; height: number } {
  const u16 = (at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
  if (mimeType === 'image/png') {
    if (bytes.length >= 24 && bytes[1] === 0x50) return { width: u16(16) * 65536 + u16(18), height: u16(20) * 65536 + u16(22) };
  } else {
    // JPEG: walk the segments to the frame header (SOF0 to SOF15, except the tables C4, C8 and CC)
    for (let at = 2; at + 9 <= bytes.length && bytes[at] === 0xff; at += 2 + u16(at + 2)) {
      const marker = bytes[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: u16(at + 5), width: u16(at + 7) };
      }
    }
  }
  throw new Error('cannot tell the size of the picture');
}
