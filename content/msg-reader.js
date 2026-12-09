/* Outlook .msg reader - just enough to take the attachments out.

   An .msg is a Compound File (the old Office container): a little file
   system of sectors, a FAT that chains them, and a directory of storages
   and streams. Each attachment is a storage "__attach_version1.0_#0000000N"
   holding its bytes (property 3701, binary) and its file name (3707 long,
   3704 short; 001F = UTF-16, 001E = 8-bit). Nothing leaves the browser.

   FitOnMsg.read(arrayBuffer) -> { subject, attachments: [{ name, mime, bytes }] } */
(function (root) {
  'use strict';

  const FREE = 0xFFFFFFFF, END = 0xFFFFFFFE;

  function readCfb(buffer) {
    const v = new DataView(buffer);
    const sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    for (let i = 0; i < 8; i++) if (v.getUint8(i) !== sig[i]) throw new Error('Geen Outlook-bericht (.msg)');
    const secSize = 1 << v.getUint16(0x1E, true);
    const miniSize = 1 << v.getUint16(0x20, true);
    const nFat = v.getUint32(0x2C, true);
    const dirStart = v.getUint32(0x30, true);
    const cutoff = v.getUint32(0x38, true);
    const miniFatStart = v.getUint32(0x3C, true);
    let difatSec = v.getUint32(0x44, true);
    const off = s => (s + 1) * secSize;
    const total = Math.floor((buffer.byteLength - secSize) / secSize);

    // the FAT's own sectors: 109 in the header, the rest in DIFAT sectors
    const fatSecs = [];
    for (let i = 0; i < 109 && fatSecs.length < nFat; i++) {
      const s = v.getUint32(0x4C + i * 4, true);
      if (s !== FREE) fatSecs.push(s);
    }
    let guard = 0;
    while (difatSec !== END && difatSec !== FREE && fatSecs.length < nFat && guard++ < total) {
      const per = secSize / 4 - 1;
      for (let i = 0; i < per && fatSecs.length < nFat; i++) {
        const s = v.getUint32(off(difatSec) + i * 4, true);
        if (s !== FREE) fatSecs.push(s);
      }
      difatSec = v.getUint32(off(difatSec) + per * 4, true);
    }
    const fat = [];
    fatSecs.forEach(s => { for (let i = 0; i < secSize / 4; i++) fat.push(v.getUint32(off(s) + i * 4, true)); });

    const chain = (start, table) => {
      const out = [];
      let s = start, n = 0;
      while (s !== END && s !== FREE && s < table.length && n++ < table.length) { out.push(s); s = table[s]; }
      return out;
    };
    const readChain = (start, size) => {
      const out = new Uint8Array(size);
      let pos = 0;
      for (const s of chain(start, fat)) {
        if (pos >= size) break;
        const n = Math.min(secSize, size - pos);
        out.set(new Uint8Array(buffer, off(s), n), pos);
        pos += n;
      }
      return out;
    };

    // the directory: 128-byte entries along its own chain
    const dirSecs = chain(dirStart, fat);
    const entries = [];
    dirSecs.forEach(s => {
      for (let i = 0; i < secSize / 128; i++) {
        const o = off(s) + i * 128;
        const nameLen = v.getUint16(o + 0x40, true);
        let name = '';
        for (let k = 0; k + 2 < nameLen; k += 2) name += String.fromCharCode(v.getUint16(o + k, true));
        entries.push({
          name, type: v.getUint8(o + 0x42),
          left: v.getUint32(o + 0x44, true), right: v.getUint32(o + 0x48, true), child: v.getUint32(o + 0x4C, true),
          start: v.getUint32(o + 0x74, true), size: v.getUint32(o + 0x78, true)
        });
      }
    });
    const rootEntry = entries[0];
    const miniStream = rootEntry ? readChain(rootEntry.start, rootEntry.size) : new Uint8Array(0);
    const miniFat = [];
    if (miniFatStart !== END && miniFatStart !== FREE) {
      chain(miniFatStart, fat).forEach(s => {
        for (let i = 0; i < secSize / 4; i++) miniFat.push(v.getUint32(off(s) + i * 4, true));
      });
    }
    const streamBytes = e => {
      if (e.size >= cutoff) return readChain(e.start, e.size);
      const out = new Uint8Array(e.size);
      let pos = 0;
      for (const s of chain(e.start, miniFat)) {
        if (pos >= e.size) break;
        const n = Math.min(miniSize, e.size - pos);
        out.set(miniStream.subarray(s * miniSize, s * miniSize + n), pos);
        pos += n;
      }
      return out;
    };
    // the children of a storage: its child and that child's left/right tree
    const children = idx => {
      const out = [], stack = [entries[idx] && entries[idx].child], seen = new Set();
      while (stack.length) {
        const i = stack.pop();
        if (i === undefined || i === FREE || i >= entries.length || seen.has(i)) continue;
        seen.add(i);
        out.push(i);
        stack.push(entries[i].left, entries[i].right);
      }
      return out;
    };
    return { entries, children, streamBytes };
  }

  const utf16 = b => { let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8)); return s.replace(/\0+$/, ''); };
  const ansi = b => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s.replace(/\0+$/, ''); };

  const MIME = { pdf: 'application/pdf', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', txt: 'text/plain' };

  function read(buffer) {
    const cfb = readCfb(buffer);
    const props = idx => {
      const map = {};
      cfb.children(idx).forEach(i => {
        const e = cfb.entries[i];
        const m = /^__substg1\.0_([0-9A-F]{4})([0-9A-F]{4})$/i.exec(e.name);
        if (m && e.type === 2) map[(m[1] + m[2]).toUpperCase()] = cfb.streamBytes(e);
      });
      return map;
    };
    const text = (map, id) => map[id + '001F'] ? utf16(map[id + '001F']) : map[id + '001E'] ? ansi(map[id + '001E']) : '';
    const top = props(0);
    const attachments = [];
    cfb.children(0).forEach(i => {
      const e = cfb.entries[i];
      if (e.type !== 1 || !/^__attach_version1\.0_#/i.test(e.name)) return;
      const p = props(i);
      const bytes = p['37010102'];
      if (!bytes || !bytes.length) return;           // an embedded message or a link: not a file
      const name = (text(p, '3707') || text(p, '3704') || 'bijlage').trim();
      const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1] || '';
      const mime = text(p, '370E') || MIME[ext.toLowerCase()] || 'application/octet-stream';
      attachments.push({ name, mime, bytes });
    });
    return { subject: text(top, '0037'), attachments };
  }

  root.FitOnMsg = { read };
})(typeof window !== 'undefined' ? window : globalThis);
