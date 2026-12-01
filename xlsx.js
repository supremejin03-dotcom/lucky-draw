/* 럭키드로우 — 엑셀(.xlsx) 명단 파서
 * 첫 시트의 A열(이름) / B열(희망선물) / C열(상품이미지) 을 읽습니다.
 * 상품이미지는 xl/media 에 포함된 사진을 행 위치(xl/drawings) 기준으로 매칭합니다.
 * 외부 라이브러리 없이 브라우저 내장 DecompressionStream 으로 ZIP 을 해제합니다.
 */
window.LDXlsx = (function () {
  const PARSER = new DOMParser();
  const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

  function xml(text) { return PARSER.parseFromString(text, 'application/xml'); }

  function attr(el, name) {
    if (!el) return null;
    const v = el.getAttribute(name);
    if (v != null) return v;
    for (const a of Array.from(el.attributes || [])) {
      if (a.localName === name || a.name === name) return a.value;
    }
    return null;
  }

  /* ---------------- 최소 ZIP 리더 ---------------- */
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

  function findEOCD(b) {
    const min = Math.max(0, b.length - 65557);
    for (let i = b.length - 22; i >= min; i--) if (u32(b, i) === 0x06054b50) return i;
    return -1;
  }

  async function inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('이 브라우저는 엑셀 압축 해제를 지원하지 않아요. Chrome/Edge/Safari 최신 버전으로 열어 주세요.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([data]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function zipLoad(buffer) {
    const b = new Uint8Array(buffer);
    const e = findEOCD(b);
    if (e < 0) throw new Error('엑셀 파일 구조를 읽지 못했습니다.');
    const count = u16(b, e + 10);
    let p = u32(b, e + 16);
    const dec = new TextDecoder('utf-8');
    const entries = new Map();
    for (let i = 0; i < count; i++) {
      if (u32(b, p) !== 0x02014b50) break;
      const method = u16(b, p + 10);
      const csize = u32(b, p + 20);
      const nlen = u16(b, p + 28), elen = u16(b, p + 30), clen = u16(b, p + 32);
      const lho = u32(b, p + 42);
      const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
      entries.set(name, { method, csize, lho });
      p += 46 + nlen + elen + clen;
    }
    return {
      file(name) {
        const ent = entries.get(name);
        if (!ent) return null;
        const lnlen = u16(b, ent.lho + 26), lelen = u16(b, ent.lho + 28);
        const start = ent.lho + 30 + lnlen + lelen;
        const raw = b.subarray(start, start + ent.csize);
        return {
          async: async function (type) {
            let out = raw;
            if (ent.method === 8) out = await inflateRaw(raw);
            else if (ent.method !== 0) throw new Error('지원하지 않는 압축 방식입니다.');
            if (type === 'base64') {
              let s = '';
              for (let i = 0; i < out.length; i += 0x8000) {
                s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
              }
              return btoa(s);
            }
            return new TextDecoder('utf-8').decode(out);
          }
        };
      }
    };
  }

  function resolvePath(baseFile, target) {
    const raw = String(target || '');
    if (raw.startsWith('/')) return raw.replace(/^\/+/, '');   // absolute part name
    const parts = baseFile.split('/'); parts.pop();
    for (const p of raw.split('/')) {
      if (p === '..') parts.pop();
      else if (p !== '.' && p !== '') parts.push(p);
    }
    return parts.join('/');
  }

  function relsOf(zip, forFile) {
    // returns Map(rId -> resolved target path)
    const relPath = forFile.replace(/([^/]+)$/, '_rels/$1.rels');
    const f = zip.file(relPath);
    if (!f) return new Map();
    return f.async('string').then(txt => {
      const map = new Map();
      for (const rel of Array.from(xml(txt).getElementsByTagNameNS('*', 'Relationship'))) {
        const id = attr(rel, 'Id');
        const target = attr(rel, 'Target');
        if (id && target && !/^https?:/i.test(target)) map.set(id, resolvePath(forFile, target));
      }
      return map;
    });
  }

  function readSharedStrings(zip) {
    const f = zip.file('xl/sharedStrings.xml');
    if (!f) return Promise.resolve([]);
    return f.async('string').then(txt => {
      const out = [];
      for (const si of Array.from(xml(txt).getElementsByTagNameNS('*', 'si'))) {
        let s = '';
        for (const t of Array.from(si.getElementsByTagNameNS('*', 't'))) s += t.textContent;
        out.push(s);
      }
      return out;
    });
  }

  function findFirstSheetPath(zip) {
    return zip.file('xl/workbook.xml').async('string').then(txt => {
      const wb = xml(txt);
      const sheets = Array.from(wb.getElementsByTagNameNS('*', 'sheet'));
      const first = sheets[0];
      const rid = first ? attr(first, 'id') : null;
      return relsOf(zip, 'xl/workbook.xml').then(rels => {
        if (rid && rels.has(rid)) return rels.get(rid);
        return 'xl/worksheets/sheet1.xml';
      });
    });
  }

  function readRows(zip, sheetPath, sst) {
    return zip.file(sheetPath).async('string').then(txt => {
      const sheet = xml(txt);
      const rows = [];
      for (const row of Array.from(sheet.getElementsByTagNameNS('*', 'row'))) {
        const r = parseInt(attr(row, 'r') || '0', 10);
        const obj = { r, cells: {} };
        for (const c of Array.from(row.getElementsByTagNameNS('*', 'c'))) {
          const ref = attr(c, 'r') || '';
          const col = ref.replace(/[0-9]+/g, '');
          const t = attr(c, 't');
          let v = '';
          if (t === 'inlineStr') {
            const is = c.getElementsByTagNameNS('*', 'is')[0];
            v = is ? is.textContent : '';
          } else {
            const vEl = c.getElementsByTagNameNS('*', 'v')[0];
            v = vEl ? vEl.textContent : '';
          }
          if (t === 's') v = sst[parseInt(v, 10)] ?? '';
          if (col) obj.cells[col] = v;
        }
        rows.push(obj);
      }
      rows.sort((a, b) => a.r - b.r);
      return rows;
    });
  }

  function extToMime(path) {
    const e = (path.split('.').pop() || '').toLowerCase();
    if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
    if (e === 'gif') return 'image/gif';
    if (e === 'webp') return 'image/webp';
    if (e === 'bmp') return 'image/bmp';
    return 'image/png';
  }

  // row(0-based) -> dataURL map
  function readImages(zip, sheetPath) {
    return relsOf(zip, sheetPath).then(sheetRels => {
      const drawingPaths = Array.from(sheetRels.values()).filter(p => /\/drawings\/drawing\d*\.xml$/i.test(p));
      return Promise.all(drawingPaths.map(drawPath => {
        return relsOf(zip, drawPath).then(drawRels => {
          return zip.file(drawPath).async('string').then(txt => {
            const doc = xml(txt);
            const jobs = [];
            for (const anchorName of ['oneCellAnchor', 'twoCellAnchor']) {
              for (const anchor of Array.from(doc.getElementsByTagNameNS(XDR, anchorName))) {
                const from = anchor.getElementsByTagNameNS(XDR, 'from')[0];
                const rowEl = from ? from.getElementsByTagNameNS(XDR, 'row')[0] : null;
                const blip = anchor.getElementsByTagNameNS(A, 'blip')[0];
                const embed = blip ? attr(blip, 'embed') : null;
                const idx = rowEl ? parseInt(rowEl.textContent, 10) : NaN;
                if (!isNaN(idx) && embed && drawRels.has(embed)) {
                  jobs.push([idx, drawRels.get(embed)]);
                }
              }
            }
            return Promise.all(jobs.map(([idx, mediaPath]) => {
              const f = zip.file(mediaPath);
              if (!f) return null;
              return f.async('base64').then(b64 => [idx, 'data:' + extToMime(mediaPath) + ';base64,' + b64]);
            })).then(list => list.filter(Boolean));
          });
        });
      })).then(groups => {
        const map = new Map();
        for (const g of groups) for (const [row, url] of g) map.set(row, url);
        return map;
      });
    });
  }

  async function parse(arrayBuffer) {
    let zip;
    try { zip = zipLoad(arrayBuffer); }
    catch (e) { throw new Error('엑셀 파일을 열 수 없습니다. .xlsx 형식인지 확인해 주세요.'); }
    if (!zip.file('xl/workbook.xml')) throw new Error('.xlsx 파일이 아닙니다. (.xls 는 지원하지 않아요)');

    const sst = await readSharedStrings(zip);
    const sheetPath = await findFirstSheetPath(zip);
    if (!zip.file(sheetPath)) throw new Error('첫 번째 시트를 찾지 못했습니다.');
    const rows = await readRows(zip, sheetPath, sst);
    const imageMap = await readImages(zip, sheetPath).catch(() => new Map());

    const people = [];
    for (const row of rows) {
      const name = String(row.cells.A ?? '').trim();
      const gift = String(row.cells.B ?? '').trim();
      if (!name) continue;                     // 헤더/빈 줄 스킵
      if (/^(이름|성명|name)$/i.test(name)) continue;
      if (/^[※#…·\-]/.test(name)) continue;    // 안내 문구/메모 줄 스킵
      people.push({
        name,
        gift: gift || '선물',
        img: imageMap.get(row.r - 1) || null,  // Excel 행(1-based) -> 0-based anchor row
        row: row.r
      });
    }
    if (!people.length) throw new Error('A열에서 이름을 찾지 못했습니다. A열 이름 / B열 희망선물 형식을 확인해 주세요.');
    return { people, images: imageMap.size, sheet: sheetPath };
  }

  return { parse };
})();
