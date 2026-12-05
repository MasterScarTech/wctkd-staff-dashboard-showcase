/*
 * Minimal, dependency-free XLSX reader (first worksheet, or a sheet named "Schedule").
 * Uses the browser's built-in DecompressionStream('deflate-raw') (Chrome/Edge 103+, Safari 16.4+, Firefox 113+).
 * Returns rows as arrays of raw cell values (strings or numbers).
 */
(function (global) {
  'use strict';

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open .xlsx files. Save the sheet as CSV and upload that instead.');
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function readZipDirectory(buf) {
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a valid .xlsx file.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = {};
    const td = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = td.decode(new Uint8Array(buf, p + 46, nameLen));
      files[name] = { method, csize, localOff };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }

  async function readEntry(buf, files, name) {
    const f = files[name];
    if (!f) return null;
    const dv = new DataView(buf);
    const nameLen = dv.getUint16(f.localOff + 26, true);
    const extraLen = dv.getUint16(f.localOff + 28, true);
    const start = f.localOff + 30 + nameLen + extraLen;
    const data = new Uint8Array(buf, start, f.csize);
    const out = f.method === 8 ? await inflateRaw(data) : data;
    return new TextDecoder().decode(out);
  }

  function xml(s) { return new DOMParser().parseFromString(s, 'application/xml'); }
  function byTag(node, tag) { return Array.from(node.getElementsByTagNameNS('*', tag)); }

  function colIndex(ref) {
    const letters = ref.replace(/\d+/g, '');
    let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  async function readXlsx(arrayBuffer) {
    const files = readZipDirectory(arrayBuffer);
    const wbXml = xml(await readEntry(arrayBuffer, files, 'xl/workbook.xml'));
    const relsXml = xml(await readEntry(arrayBuffer, files, 'xl/_rels/workbook.xml.rels'));
    const sheets = byTag(wbXml, 'sheet').map(s => ({
      name: s.getAttribute('name'),
      rid: s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'),
    }));
    const rels = {};
    byTag(relsXml, 'Relationship').forEach(r => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
    const pick = sheets.find(s => /schedule/i.test(s.name)) || sheets[0];
    let target = rels[pick.rid] || 'worksheets/sheet1.xml';
    target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
    const sheetPath = 'xl/' + target;

    const shared = [];
    const ssText = await readEntry(arrayBuffer, files, 'xl/sharedStrings.xml');
    if (ssText) {
      byTag(xml(ssText), 'si').forEach(si => { shared.push(byTag(si, 't').map(t => t.textContent).join('')); });
    }
    const sheetXml = xml(await readEntry(arrayBuffer, files, sheetPath));
    const rows = [];
    byTag(sheetXml, 'row').forEach(rowEl => {
      const r = parseInt(rowEl.getAttribute('r'), 10) - 1;
      const arr = [];
      byTag(rowEl, 'c').forEach(c => {
        const ref = c.getAttribute('r'); const t = c.getAttribute('t');
        const ci = ref ? colIndex(ref) : arr.length;
        const vEl = byTag(c, 'v')[0];
        let val = '';
        if (t === 's') val = shared[parseInt(vEl ? vEl.textContent : '0', 10)] || '';
        else if (t === 'inlineStr') val = byTag(c, 't').map(x => x.textContent).join('');
        else if (t === 'str' || t === 'e') val = vEl ? vEl.textContent : '';
        else if (t === 'b') val = vEl ? (vEl.textContent === '1' ? 'TRUE' : 'FALSE') : '';
        else if (vEl) { const num = parseFloat(vEl.textContent); val = isNaN(num) ? vEl.textContent : num; }
        arr[ci] = val;
      });
      for (let i = 0; i < arr.length; i++) if (arr[i] === undefined) arr[i] = '';
      rows[r] = arr;
    });
    return { sheetName: pick.name, rows: rows.filter(r => r && r.some(v => String(v).trim() !== '')) };
  }

  global.XlsxReader = { readXlsx };
})(window);
