/** Structural container checks, not codec decoding or proof of what was filmed. */
export function matchesVideoContainer(bytes: Uint8Array, type: 'video/mp4' | 'video/webm'): boolean {
  return type === 'video/mp4' ? isMp4(bytes) : isWebM(bytes);
}

function isMp4(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mp4Brands = ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso7', 'iso8', 'iso9', 'mp41', 'mp42', 'avc1', 'dash', 'cmfc', 'cmfs', 'M4V ', 'MSNV'];
  const fourCC = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  let boxes = 0;
  let ftyp = false;
  let video = false;
  let media = false;

  function walk(start: number, end: number, scope: 'root' | 'moov' | 'trak' | 'mdia'): boolean {
    for (let at = start; at < end;) {
      if (++boxes > 8192 || end - at < 8) return false;
      let size = view.getUint32(at);
      const box = fourCC(at + 4);
      let header = 8;
      if (size === 1) {
        if (end - at < 16 || view.getUint32(at + 8) !== 0) return false;
        size = view.getUint32(at + 12);
        header = 16;
      } else if (size === 0) size = end - at;
      if (size < header || size > end - at) return false;
      const payload = at + header;
      const limit = at + size;
      if (scope === 'root' && at === 0 && box !== 'ftyp') return false;
      if (scope === 'root' && box === 'ftyp') {
        if (at !== 0 || limit - payload < 8 || (limit - payload) % 4 !== 0 || limit - payload > 256) return false;
        ftyp = mp4Brands.includes(fourCC(payload));
        for (let brand = payload + 8; !ftyp && brand < limit; brand += 4) ftyp = mp4Brands.includes(fourCC(brand));
      }
      if (scope === 'root' && box === 'mdat' && payload < limit) media = true;
      if (scope === 'mdia' && box === 'hdlr' && limit - payload >= 24 && fourCC(payload + 8) === 'vide') video = true;
      if (((scope === 'root' && box === 'moov') || (scope === 'moov' && box === 'trak') || (scope === 'trak' && box === 'mdia'))
        && !walk(payload, limit, box as 'moov' | 'trak' | 'mdia')) return false;
      at = limit;
    }
    return true;
  }
  return walk(0, bytes.length, 'root') && ftyp && video && media;
}

function isWebM(bytes: Uint8Array): boolean {
  let elements = 0;
  // EBML IDs retain the marker bit; sizes remove it and allow unknown-size masters.
  function vint(at: number, end: number, isId: boolean): { length: number; value: number | null } | null {
    if (at >= end || bytes[at] === 0) return null;
    let length = 1;
    let marker = 0x80;
    while (!(bytes[at] & marker)) { length++; marker >>= 1; }
    if (length > (isId ? 4 : 8) || at + length > end) return null;
    let value = isId ? bytes[at] : bytes[at] & (marker - 1);
    let unknown = !isId && value === marker - 1;
    for (let i = 1; i < length; i++) {
      value = value * 256 + bytes[at + i];
      unknown &&= bytes[at + i] === 255;
    }
    if (!unknown && !Number.isSafeInteger(value)) return null;
    return { length, value: unknown ? null : value };
  }
  function element(at: number, end: number) {
    if (++elements > 8192) return null;
    const id = vint(at, end, true);
    if (!id) return null;
    const size = vint(at + id.length, end, false);
    if (!size) return null;
    const start = at + id.length + size.length;
    const limit = size.value === null ? end : start + size.value;
    if (limit > end) return null;
    return { id: id.value, start, end: limit, unknown: size.value === null };
  }
  function videoTrack(start: number, end: number): boolean {
    let video = false;
    for (let at = start; at < end;) {
      const entry = element(at, end);
      if (!entry || entry.unknown) return false;
      if (entry.id === 0xae) {
        for (let child = entry.start; child < entry.end;) {
          const field = element(child, entry.end);
          if (!field || field.unknown) return false;
          if (field.id === 0x83 && field.end - field.start === 1 && bytes[field.start] === 1) video = true;
          child = field.end;
        }
      }
      at = entry.end;
    }
    return video;
  }
  function clusterHasBlock(start: number, end: number): boolean {
    for (let at = start; at < end;) {
      const field = element(at, end);
      if (!field || field.unknown) return false;
      if (field.id === 0xa3 && field.end - field.start > 4) return true; // SimpleBlock
      if (field.id === 0xa0) { // BlockGroup
        for (let group = field.start; group < field.end;) {
          const block = element(group, field.end);
          if (!block || block.unknown) return false;
          if (block.id === 0xa1 && block.end - block.start > 4) return true;
          group = block.end;
        }
      }
      at = field.end;
    }
    return false;
  }
  const header = element(0, bytes.length);
  if (!header || header.id !== 0x1a45dfa3 || header.unknown || header.end > 4096) return false;
  let docType = false;
  for (let at = header.start; at < header.end;) {
    const field = element(at, header.end);
    if (!field || field.unknown) return false;
    if (field.id === 0x4282) {
      if (docType || field.end - field.start !== 4 || String.fromCharCode(...bytes.subarray(field.start, field.end)) !== 'webm') return false;
      docType = true;
    }
    at = field.end;
  }
  if (!docType) return false;
  const segment = element(header.end, bytes.length);
  if (!segment || segment.id !== 0x18538067 || segment.end !== bytes.length) return false;
  let video = false;
  let media = false;
  for (let at = segment.start; at < segment.end;) {
    const child = element(at, segment.end);
    if (!child || (child.unknown && child.id !== 0x1f43b675)) return false;
    if (child.id === 0x1654ae6b) video ||= videoTrack(child.start, child.end);
    if (child.id === 0x1f43b675) media ||= clusterHasBlock(child.start, child.end);
    at = child.end;
  }
  return video && media;
}
