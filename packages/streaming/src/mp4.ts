// Decode timestamps, rather than fragment numbers, align separate fMP4 tracks.
// Keep this reader independent of Node so browser checks can inspect MSE appends.
export function mp4Box(bytes: Uint8Array, path: string[]): DataView | null {
  let start = 0,
    end = bytes.byteLength;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const wanted of path) {
    let found = false;
    for (let pos = start; pos + 8 <= end;) {
      let size = data.getUint32(pos),
        header = 8;
      const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
      if (size === 1) {
        if (pos + 16 > end) return null;
        size = data.getUint32(pos + 8) * 4294967296 + data.getUint32(pos + 12);
        header = 16;
      } else if (size === 0) size = end - pos;
      if (size < header) return null;
      if (type === wanted) {
        start = pos + header;
        end = Math.min(end, pos + size);
        found = true;
        break;
      }
      pos += size;
    }
    if (!found) return null;
  }
  return new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
}

export function mp4Timescale(init: Uint8Array): number | null {
  const mdhd = mp4Box(init, ['moov', 'trak', 'mdia', 'mdhd']);
  if (!mdhd || mdhd.byteLength < 4) return null;
  const offset = mdhd.getUint8(0) === 1 ? 20 : 12;
  return mdhd.byteLength >= offset + 4 ? mdhd.getUint32(offset) || null : null;
}

export function mp4DecodeTime(
  init: Uint8Array,
  fragment: Uint8Array,
  applyEdits = false,
): number | null {
  const tfdt = mp4Box(fragment, ['moof', 'traf', 'tfdt']);
  const scale = mp4Timescale(init);
  if (!scale || !tfdt || tfdt.byteLength < 8) return null;
  let time: number;
  if (tfdt.getUint8(0) === 1) {
    if (tfdt.byteLength < 12) return null;
    time = (tfdt.getUint32(4) * 4294967296 + tfdt.getUint32(8)) / scale;
  } else time = tfdt.getUint32(4) / scale;
  if (!applyEdits) return time;
  // FFmpeg may express each track's initial delay in an MP4 edit list instead
  // of tfdt. HLS renditions must advertise that delay on their common timeline.
  const mvhd = mp4Box(init, ['moov', 'mvhd']);
  const elst = mp4Box(init, ['moov', 'trak', 'edts', 'elst']);
  if (!mvhd || !elst || mvhd.byteLength < 4 || elst.byteLength < 8) return time;
  const movieOffset = mvhd.getUint8(0) === 1 ? 20 : 12;
  if (mvhd.byteLength < movieOffset + 4) return null;
  const movieScale = mvhd.getUint32(movieOffset);
  if (!movieScale) return null;
  const wide = elst.getUint8(0) === 1,
    entrySize = wide ? 20 : 12;
  let empty = 0;
  for (let i = 0, pos = 8; i < elst.getUint32(4); i++, pos += entrySize) {
    if (pos + entrySize > elst.byteLength) return null;
    const duration = wide
      ? elst.getUint32(pos) * 4294967296 + elst.getUint32(pos + 4)
      : elst.getUint32(pos);
    const media = wide
      ? elst.getInt32(pos + 8) * 4294967296 + elst.getUint32(pos + 12)
      : elst.getInt32(pos + 4);
    if (media === -1) empty += duration / movieScale;
    else return time + empty - media / scale;
  }
  return time + empty;
}

// MSE does not reliably apply the empty edits that FFmpeg uses for track delays.
// Move those delays into tfdt, leaving every encoded sample and composition
// timestamp untouched. The caller applies one common nonnegative origin.
export function removeMp4Edits(init: Uint8Array): Uint8Array {
  const edits = mp4Box(init, ['moov', 'trak', 'edts']);
  if (edits) init.set([102, 114, 101, 101], edits.byteOffset - init.byteOffset - 4); // free
  return init;
}

export function retimeMp4Fragment(fragment: Uint8Array, scale: number, shift: number): Uint8Array {
  const tfdt = mp4Box(fragment, ['moof', 'traf', 'tfdt']);
  if (!tfdt || tfdt.byteLength < 8) throw new Error('Fragmento MP4 sin reloj.');
  const wide = tfdt.getUint8(0) === 1;
  if (wide && tfdt.byteLength < 12) throw new Error('Reloj MP4 incompleto.');
  const previous = wide ? tfdt.getUint32(4) * 4294967296 + tfdt.getUint32(8) : tfdt.getUint32(4);
  const time = Math.round(previous + shift * scale);
  if (!Number.isSafeInteger(time) || time < 0 || (!wide && time > 4294967295))
    throw new Error('Reloj MP4 fuera de rango.');
  if (wide) {
    tfdt.setUint32(4, Math.floor(time / 4294967296));
    tfdt.setUint32(8, time % 4294967296);
  } else tfdt.setUint32(4, time);
  return fragment;
}
