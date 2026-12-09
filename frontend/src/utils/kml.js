// KML / KMZ 匯出與匯入（給 Google 我的地圖、Google Earth 用）
// KMZ 就是把 doc.kml 壓成 zip；這裡自己寫最簡單的 zip 讀寫，不另外裝套件。
import { CATEGORIES, customCategories } from './trip';

/* ================= 匯出 ================= */

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

// #rrggbb → KML 的 aabbggrr
function kmlColor(hex, alpha = 'ff') {
  const h = String(hex || '#0f6cbd').replace('#', '');
  return `${alpha}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toLowerCase();
}

const coord = ([lat, lng]) => `${Number(lng).toFixed(6)},${Number(lat).toFixed(6)},0`;

function placemark({ name, description, style, lat, lng }) {
  return `<Placemark><name>${esc(name)}</name>${description ? `<description>${esc(description)}</description>` : ''}<styleUrl>#${style}</styleUrl><Point><coordinates>${coord([lat, lng])}</coordinates></Point></Placemark>`;
}

function linePlacemark({ name, style, coords }) {
  // 太密的路線抽點，避免檔案過大（我的地圖每個圖層有大小限制）
  const step = Math.max(1, Math.ceil(coords.length / 1500));
  const pts = coords.filter((_, i) => i % step === 0 || i === coords.length - 1);
  if (pts.length < 2) return '';
  return `<Placemark><name>${esc(name)}</name><styleUrl>#${style}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${pts.map(coord).join(' ')}</coordinates></LineString></Placemark>`;
}

function styles(id, color) {
  return `<Style id="${id}-pt"><IconStyle><color>${kmlColor(color)}</color><scale>1.1</scale><Icon><href>https://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle></Style>`
    + `<Style id="${id}-line"><LineStyle><color>${kmlColor(color, 'cc')}</color><width>4</width></LineStyle></Style>`;
}

/**
 * 每個地點的說明。格式固定，匯入時可以還原時間、地址、圖標。
 * 🕐 16:20–18:20 / 📍 地址 / 🏷️ 🍜 美食 / 💰 NT$450 / 備註
 */
export function stopDescription(stop, { category, cost } = {}) {
  const lines = [];
  if (stop.startTime) lines.push(`🕐 ${stop.startTime}${stop.endTime ? `–${stop.endTime}` : ''}`);
  if (stop.address) lines.push(`📍 ${stop.address}`);
  if (category) lines.push(`🏷️ ${category.emoji} ${category.label}`);
  if (cost) lines.push(`💰 ${cost}`);
  if (stop.notes) lines.push('', stop.notes);
  return lines.join('\n');
}

/**
 * 產生 KML。
 * @param {string} name 文件名稱
 * @param {{ name, color, points: {name, description, lat, lng, kind?}[], lines?: {name, coords}[] }[]} folders
 *   一個 folder 一天；只有一個 folder 時直接放在文件底下（我的地圖匯入後就是一個圖層）
 */
export function buildKml(name, folders) {
  const LODGING = '#8764b8';
  const head = folders.map((f, i) => styles(`d${i}`, f.color)).join('') + styles('lodging', LODGING);
  const body = folders.map((f, i) => {
    const items = [
      ...f.points.map((p) => placemark({ ...p, style: p.kind === 'lodging' ? 'lodging-pt' : `d${i}-pt` })),
      ...(f.lines || []).map((l) => linePlacemark({ ...l, style: `d${i}-line` })),
    ].join('\n');
    return folders.length > 1 ? `<Folder><name>${esc(f.name)}</name>\n${items}\n</Folder>` : items;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document><name>${esc(name)}</name>
${head}
${body}
</Document>
</kml>
`;
}

/* ---- zip（只用「不壓縮」寫入；讀取支援不壓縮與 deflate） ---- */

let crcTable = null;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(d = new Date()) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** @param {{ name: string, data: Uint8Array }[]} files */
export function makeZip(files) {
  const enc = new TextEncoder();
  const { time, date } = dosTime();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // 檔名是 UTF-8
    local.setUint16(8, 0, true); // 不壓縮
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(local, name, f.data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(cd, name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

export function kmlBlob(kml, format) {
  return format === 'kmz'
    ? new Blob([makeZip([{ name: 'doc.kml', data: new TextEncoder().encode(kml) }])], { type: 'application/vnd.google-earth.kmz' })
    : new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const safeFileName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '').slice(0, 80) || 'trip';

/* ================= 匯入 ================= */

async function unzipFirstKml(buf) {
  const view = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('KMZ 檔案已損毀，無法解壓縮');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    entries.push({ name, method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const kmls = entries.filter((e) => /\.kml$/i.test(e.name));
  const entry = kmls.find((e) => /(^|\/)doc\.kml$/i.test(e.name)) || kmls[0];
  if (!entry) throw new Error('KMZ 裡面找不到 KML 檔');
  const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
  const data = new Uint8Array(buf, start, entry.size);
  if (entry.method === 0) return dec.decode(data);
  if (entry.method !== 8) throw new Error('不支援這種 KMZ 壓縮方式');
  if (typeof DecompressionStream === 'undefined') throw new Error('這個瀏覽器無法解壓縮 KMZ，請改用 KML 檔');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

const child = (el, tag) => [...el.children].find((c) => c.localName === tag);
const childText = (el, tag) => child(el, tag)?.textContent.trim() || '';
const firstDeep = (el, tag) => el.getElementsByTagNameNS('*', tag)[0] || el.getElementsByTagName(tag)[0];

// 說明可能是 HTML（我的地圖匯出的就是）：轉成純文字
function htmlToText(s) {
  if (!/[<&]/.test(s)) return s.trim();
  const html = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

// 從我們自己匯出的說明還原時間、地址、圖標
function parseDescription(text) {
  const out = { notes: [] };
  for (const line of text.split('\n')) {
    let m;
    if (!out.startTime && (m = line.match(/^🕐\s*(\d{2}:\d{2})(?:\s*[–-]\s*(\d{2}:\d{2}))?\s*$/))) {
      out.startTime = m[1];
      out.endTime = m[2] || null;
    } else if (!out.address && (m = line.match(/^📍\s*(.+)$/))) {
      out.address = m[1].trim();
    } else if (!out.categoryLabel && (m = line.match(/^🏷️\s*(?:\S+\s+)?(.+)$/u))) {
      out.categoryLabel = m[1].trim();
    } else if (/^💰\s/.test(line)) {
      // 花費的幣別不一定相同，不自動帶入
    } else {
      out.notes.push(line);
    }
  }
  out.notes = out.notes.join('\n').trim();
  return out;
}

function categoryFromLabel(label) {
  if (!label) return null;
  const custom = customCategories.find((c) => c.label === label);
  if (custom) return { category: custom.baseCategory || 'other', customCategoryId: custom.id };
  const base = CATEGORIES.find((c) => c.label === label);
  return base ? { category: base.key } : null;
}

const DAY_RE = /第\s*(\d{1,2})\s*天/;

/**
 * 解析 KML 文字，只取「點」（路線、多邊形略過）。
 * @returns {{ name: string, places: { title, lat, lng, address, notes, startTime, endTime, category, customCategoryId, group, day }[] }}
 */
export function parseKml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('KML 格式不正確，無法讀取');
  const root = firstDeep(doc, 'Document') || doc.documentElement;
  const docName = root ? childText(root, 'name') : '';
  const places = [];
  for (const pm of doc.getElementsByTagNameNS('*', 'Placemark')) {
    const pt = firstDeep(pm, 'Point');
    if (!pt) continue;
    const raw = (firstDeep(pt, 'coordinates')?.textContent || '').trim().split(/\s+/)[0];
    const [lng, lat] = raw.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;

    let title = childText(pm, 'name') || '未命名地點';
    let lodging = false;
    if (/^🏨\s*住宿[:：]/.test(title)) {
      lodging = true;
      title = title.replace(/^🏨\s*住宿[:：]\s*/, '');
    }
    title = title.replace(/^\d{1,2}\.\s+/, ''); // 我們匯出時加的「1. 」序號

    const desc = parseDescription(htmlToText(childText(pm, 'description')));
    // 我的地圖匯出時，自訂欄位放在 ExtendedData
    const extra = [...pm.getElementsByTagNameNS('*', 'Data')]
      .map((d) => [d.getAttribute('name'), childText(d, 'value')])
      .filter(([k, v]) => v && !/^(name|description|名稱|說明|描述)$/i.test(k || ''))
      .map(([k, v]) => `${k}：${v}`);
    const notes = [desc.notes, ...extra].filter(Boolean).join('\n').trim();

    // 所屬資料夾（或文件）名稱：用來顯示分組、對應第幾天
    let group = '';
    for (let el = pm.parentElement; el; el = el.parentElement) {
      if (el.localName === 'Folder' || el.localName === 'Document') {
        group = childText(el, 'name');
        if (group) break;
      }
    }
    const dayMatch = (group.match(DAY_RE) || docName.match(DAY_RE));
    const cat = lodging ? { category: 'hotel' } : categoryFromLabel(desc.categoryLabel);

    places.push({
      title: title.slice(0, 100),
      lat,
      lng,
      address: (desc.address || childText(pm, 'address') || '').slice(0, 200) || null,
      notes: notes.slice(0, 1000) || null,
      startTime: desc.startTime || null,
      endTime: desc.endTime || null,
      category: cat?.category || 'sight',
      customCategoryId: cat?.customCategoryId || null,
      group,
      day: dayMatch ? Number(dayMatch[1]) : null,
    });
  }
  return { name: docName, places };
}

/** 讀取使用者選的 .kml / .kmz 檔 */
export async function readKmlFile(file) {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  const isZip = head[0] === 0x50 && head[1] === 0x4b; // "PK"
  const text = isZip ? await unzipFirstKml(buf) : new TextDecoder().decode(buf);
  return parseKml(text);
}
