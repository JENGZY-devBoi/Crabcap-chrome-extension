import { listCaptures, deleteCapture, patchCapture } from './lib/db.js';
import { makeThumb } from './lib/thumb.js';
import {
  hydrateIcons,
  icon,
  toast,
  hostOf,
  relativeTime,
  fullTime,
  fileStamp,
  formatBytes,
  downloadBlob,
  modeLabel,
  MODE_ICON,
  shortcutKey,
  setTip,
} from './lib/ui.js';
import { t, applyI18n, locale } from './lib/i18n.js';
import { setupSettingsPopover } from './lib/settings-panel.js';
import { renameCapture, fileName } from './lib/rename.js';
import { renderCapture } from './lib/compose.js';
import { makeZip } from './lib/zip.js';
import { imagesToPdf } from './lib/pdf.js';
import { askPdfOrder } from './lib/pdf-dialog.js';
import { setupCalendar, localDay } from './lib/calendar.js';
import { isHiddenUrl, isHostHidden, setHostShown, mask } from './lib/privacy.js';

const FOLD_KEY = 'crabcap-history-folded'; // เว็บที่พับเก็บไว้

hydrateIcons();
applyI18n();
setupSettingsPopover(document.getElementById('settings-btn'));
document.addEventListener('privacychange', () => render());
setTip(document.getElementById('settings-btn'), t('settings'));

function renderTitle() {
  document.title = `${t('historyTitle')} · CrabCap`;
}
renderTitle();
document.addEventListener('langchange', () => {
  renderTitle();
  setTip(document.getElementById('settings-btn'), t('settings'));
  render();
});

const els = {
  grid: document.getElementById('grid'),
  empty: document.getElementById('empty'),
  count: document.getElementById('count'),
  q: document.getElementById('q'),
  filters: document.getElementById('filters'),
  selectBar: document.getElementById('select-bar'),
  selCount: document.getElementById('sel-count'),
  selAll: document.getElementById('sel-all'),
  selClear: document.getElementById('sel-clear'),
  selFiles: document.getElementById('sel-files'),
  selZip: document.getElementById('sel-zip'),
  selPdf: document.getElementById('sel-pdf'),
  selImages: document.getElementById('sel-images'),
  selMore: document.getElementById('sel-more'),
  selMenu: document.getElementById('sel-menu'),
  selDelete: document.getElementById('sel-delete'),
  viewToggle: document.getElementById('view-toggle'),
  sort: document.getElementById('sort'),
  dateBtn: document.getElementById('date-btn'),
  dateText: document.getElementById('date-text'),
  dateClear: document.getElementById('date-clear'),
};

const selected = new Set(); // id ของรูปที่เลือกไว้ดาวน์โหลด
let lastPicked = null; // สำหรับ Shift+คลิก เลือกเป็นช่วง
let busy = false;

let captures = [];
let mode = '';
const SORT_KEY = 'crabcap-history-sort';
let sortOrder = localStorage.getItem(SORT_KEY) === 'old' ? 'old' : 'new'; // new = ล่าสุดก่อน
let day = ''; // YYYY-MM-DD ที่เลือก ('' = ทุกวัน)
const urls = new Map(); // id -> object URL ของภาพย่อ
// เครื่องหมาย ? วาดแบบเดียวกับปู (แดงขอบดำ) ลอยงงอยู่เหนือหัว
const HUH = '<svg class="huh" viewBox="0 0 24 38" aria-hidden="true">'
  + ['#1b1a1a" stroke-width="10', '#df2626" stroke-width="5']
    .map((pen) => `<path d="M6 12C5 4 19 3 19 11c0 6-7 6-7 13M12 32.5v.1" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke="${pen}"/>`)
    .join('')
  + '</svg>';
const MASCOT = `<span class="confused"><img class="mascot" src="icons/mascot.svg" alt="" width="320" height="190">${HUH}${HUH}</span>`;
// ปูกระจัดกระจายรอบหน้าว่าง ตำแหน่งและท่าของแต่ละตัวอยู่ใน history.css (.crab-1 ถึง .crab-9)
// หน้าว่างจริง: ปูถือป้าย No Crabture (ส่วน MASCOT ที่มี ?? ใช้ตอนค้นหาไม่เจอ)
const NO_CRABTURE = '<span class="confused"><img class="mascot" src="icons/mascot-empty.svg" alt="No Crabture" width="300" height="229"></span>';
const CRAB_PARTY = `<span class="crab-party" aria-hidden="true">${Array.from(
  { length: 9 },
  (_, i) => `<span class="crab-${i + 1}"><img src="icons/mascot.svg" alt="" draggable="false"></span>`,
).join('')}</span>`;

await load();

// มาจากหน้าแก้ไขหลังลบรูปสุดท้าย
const pendingToast = sessionStorage.getItem('ba-toast');
if (pendingToast) {
  sessionStorage.removeItem('ba-toast');
  toast(pendingToast);
}

async function load() {
  captures = await listCaptures();
  render();
  // ภาพเก่าที่แคปก่อนมีระบบภาพย่อ: สร้างให้ทีหลังแล้วบันทึกไว้
  for (const rec of captures.filter((r) => !r.thumb)) {
    try {
      const { thumb, width, height } = await makeThumb(rec);
      Object.assign(rec, { thumb, width, height });
      await patchCapture(rec.id, { thumb, width, height });
      const card = els.grid.querySelector(`[data-id="${CSS.escape(rec.id)}"] .preview`);
      if (card) card.style.backgroundImage = `url(${thumbUrl(rec)})`;
    } catch (err) {
      console.warn('[CrabCap] could not build thumbnail', err);
    }
  }
}

function thumbUrl(rec) {
  if (!urls.has(rec.id)) {
    const src = rec.thumb || rec.segments?.[0];
    if (!src) return '';
    urls.set(rec.id, URL.createObjectURL(src));
  }
  return urls.get(rec.id);
}

/** ขนาดรวมของไฟล์ภาพทุกชิ้นในรายการ (ภาพจริง ภาพย่อ ภาพที่แปะ) */
function blobBytes(value) {
  if (value instanceof Blob) return value.size;
  if (!value || typeof value !== 'object') return 0;
  return Object.values(value).reduce((n, one) => n + blobBytes(one), 0);
}

function filtered() {
  const q = els.q.value.trim().toLowerCase();
  const list = captures.filter((r) => {
    if (mode && r.mode !== mode) return false;
    if (day && localDay(r.createdAt) !== day) return false;
    if (!q) return true;
    return `${r.title} ${r.pageTitle || ''} ${r.url}`.toLowerCase().includes(q);
  });
  // captures เรียงใหม่สุดก่อนอยู่แล้ว
  return sortOrder === 'old' ? list.reverse() : list;
}

function render() {
  const list = filtered();
  const used = captures.reduce((n, rec) => n + blobBytes(rec), 0);
  // ต่อท้ายชื่อหน้า: (4 รูปภาพ) | <ไอคอน> พื้นที่ที่ใช้งาน 614 KB
  const images = captures.length === 1 ? t('statImageOne') : t('statImages', { n: captures.length });
  els.count.innerHTML = used
    ? `<span>${images}</span><span class="sep" aria-hidden="true">|</span>${icon('storage')}<span class="stat-name">${t('statUsed')}</span><span>${formatBytes(used)}</span>`
    : `<span>${images}</span>`;
  els.count.title = used ? t('storageUsed', { size: formatBytes(used) }) : '';
  els.grid.replaceChildren(...groupBySite(list).map(siteSection));

  for (const id of [...selected]) if (!captures.some((r) => r.id === id)) selected.delete(id);
  syncSelection();

  els.empty.hidden = list.length > 0;
  if (!captures.length) {
    els.empty.innerHTML = `${CRAB_PARTY}${NO_CRABTURE}<strong>${t('emptyTitle')}</strong>${t('emptyBody')}`;
  } else if (!list.length) {
    els.empty.innerHTML = `${MASCOT}<strong>${t('noMatchTitle')}</strong>${t('noMatchBody')}`;
  }
}

/** จัดกลุ่มตามโดเมน ลำดับกลุ่มและภาพในกลุ่มตาม list (ล่าสุดก่อน หรือเก่าสุดก่อน) */
function groupBySite(list) {
  const groups = new Map();
  for (const rec of list) {
    const host = hostOf(rec.url) || t('untitled');
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(rec);
  }
  return [...groups].map(([host, items]) => ({ host, items }));
}

function siteSection({ host, items }) {
  const section = document.createElement('section');
  section.className = 'site';
  const hidden = isHostHidden(hostOf(items[0].url));
  const key = hostOf(items[0].url) || host;

  const head = document.createElement('header');
  head.className = 'site-head';
  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'site-fold';
  fold.innerHTML = icon('chevron');
  head.append(fold, siteIcon(host, items[0].url, hidden));
  const name = document.createElement('h2');
  name.textContent = mask(host, hidden);
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = items.length;
  const time = document.createElement('span');
  time.className = 'when';
  time.textContent = relativeTime(items[0].createdAt);
  time.title = fullTime(items[0].createdAt);
  head.append(name, count, siteEyeButton(hostOf(items[0].url), hidden), time, clearButton(host, items, section, hidden));

  const grid = document.createElement('div');
  grid.className = 'grid';
  grid.append(...items.map(card));

  // พับเก็บ/กางเว็บนี้ จำไว้ข้ามการเปิดหน้า
  const setFolded = (on) => {
    section.classList.toggle('folded', on);
    grid.hidden = on;
    fold.setAttribute('aria-expanded', String(!on));
    fold.setAttribute('aria-label', t(on ? 'siteExpand' : 'siteCollapse'));
    setTip(fold, t(on ? 'siteExpand' : 'siteCollapse'));
  };
  const toggleFold = () => {
    const on = !section.classList.contains('folded');
    setFolded(on);
    saveFolded(key, on);
  };
  // คลิกตรงไหนก็ได้ของหัวกลุ่ม (ยกเว้นปุ่มตาและปุ่มล้าง) = พับ/กาง
  head.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn && btn !== fold) return;
    toggleFold();
  });
  setFolded(foldedSites().includes(key));

  section.append(head, grid);
  return section;
}

function foldedSites() {
  try {
    const list = JSON.parse(localStorage.getItem(FOLD_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
}
function saveFolded(key, on) {
  const list = foldedSites().filter((k) => k !== key);
  if (on) list.push(key);
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify(list));
  } catch (_) {
    /* ignore */
  }
}

/** ปุ่มลูกตาหลังจำนวนภาพ: ซ่อน/แสดงเว็บนี้ (ตาปิด = ซ่อนอยู่) */
function siteEyeButton(realHost, hidden) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `site-eye${hidden ? ' hidden-site' : ''}`;
  btn.setAttribute('aria-pressed', String(hidden));
  btn.setAttribute('aria-label', t(hidden ? 'siteShowTip' : 'siteHideTip'));
  btn.innerHTML = icon(hidden ? 'eyeOff' : 'eye');
  setTip(btn, t(hidden ? 'siteShowTip' : 'siteHideTip'));
  btn.addEventListener('click', () => setHostShown(realHost, hidden));
  return btn;
}

/** ปุ่มล้างภาพของเว็บนี้ กดครั้งแรกถามยืนยัน กดซ้ำภายใน 3 วิจึงลบจริง */
function clearButton(host, items, section, hidden) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'site-clear tip-end';
  const idle = () => {
    btn.classList.remove('confirm');
    btn.innerHTML = `${icon('trash')}<span>${t('clearSite')}</span>`;
    setTip(btn, t('clearSiteNamed', { host: mask(host, hidden) }));
  };
  idle();
  let timer;
  btn.addEventListener('click', async () => {
    if (!btn.classList.contains('confirm')) {
      btn.classList.add('confirm');
      btn.innerHTML = `${icon('trash')}<span>${t('clearSiteConfirm', { n: items.length })}</span>`; // ไม่มี tooltip ตอนถามยืนยัน
      timer = setTimeout(idle, 3000);
      return;
    }
    clearTimeout(timer);
    btn.disabled = true;
    await removeMany(items, section);
    const key = items.length === 1 ? 'siteClearedOne' : 'siteCleared';
    toast(t(key, { n: items.length, host: mask(host, hidden) }));
  });
  return btn;
}

async function removeMany(items, section) {
  for (const rec of items) {
    await deleteCapture(rec.id);
    const url = urls.get(rec.id);
    if (url) URL.revokeObjectURL(url);
    urls.delete(rec.id);
  }
  const gone = new Set(items);
  captures = captures.filter((r) => !gone.has(r));
  section.classList.add('removing');
  setTimeout(render, 150);
}

/** favicon จาก cache ของ Chrome (สิทธิ์ favicon) ถ้าไม่มีใช้ตัวอักษรแรกของโดเมน */
function siteIcon(host, url, hidden) {
  const box = document.createElement('span');
  box.className = 'site-icon';
  if (hidden) {
    // ซ่อนรายละเอียด: ใช้ปูแทนโลโก้เว็บ
    box.classList.add('has-img');
    box.innerHTML = '<img src="icons/mascot-static.svg" alt="" width="16" height="16">';
    return box;
  }
  box.textContent = host.charAt(0).toUpperCase();
  if (chrome.runtime?.id && /^https?:/.test(url)) {
    const img = document.createElement('img');
    img.alt = '';
    img.width = 16;
    img.height = 16;
    img.src = chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);
    img.addEventListener('load', () => box.classList.add('has-img'));
    box.append(img);
  }
  return box;
}

function card(rec) {
  const el = document.createElement('article');
  el.className = 'card';
  el.dataset.id = rec.id;

  const href = `result.html#${encodeURIComponent(rec.id)}`;
  const hidden = isHiddenUrl(rec.url);
  const title = mask(rec.title || hostOf(rec.url) || t('untitled'), hidden);

  const preview = document.createElement('a');
  preview.className = 'preview';
  preview.href = href;
  preview.setAttribute('aria-label', t('open', { title }));
  if (hidden) {
    // ซ่อนรายละเอียด: ไอคอนรูปภาพแทนภาพย่อจริง
    preview.classList.add('masked');
    preview.innerHTML = icon('image');
  } else {
    const src = thumbUrl(rec);
    if (src) preview.style.backgroundImage = `url(${src})`;
  }
  // กำลังเลือกอยู่: คลิกการ์ด = เลือก/เอาออก แทนการเปิด
  preview.addEventListener('click', (e) => {
    if (!selected.size) return;
    e.preventDefault();
    togglePick(rec.id, e.shiftKey);
  });

  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'pick';
  pick.classList.add('tip-start');
  setTip(pick, t('selectCapture'));
  pick.setAttribute('aria-label', t('selectCapture'));
  pick.innerHTML = icon('check');
  pick.addEventListener('click', (e) => togglePick(rec.id, e.shiftKey));
  if (selected.has(rec.id)) el.classList.add('selected');
  pick.setAttribute('aria-pressed', String(selected.has(rec.id)));

  const meta = document.createElement('div');
  meta.className = 'meta';
  const h2 = document.createElement('h2');
  h2.textContent = title;
  if (!hidden) {
    h2.title = `${title}\n${t('renameDblHint')}`;
    h2.addEventListener('dblclick', () => startRename(rec, h2));
  }
  const info = document.createElement('div');
  info.className = 'info';
  const chip = document.createElement('span');
  chip.className = 'chip';
  chip.innerHTML = icon(MODE_ICON[rec.mode] || 'image');
  chip.append(modeLabel(rec.mode));
  const time = document.createElement('time');
  time.dateTime = new Date(rec.createdAt).toISOString();
  time.textContent = relativeTime(rec.createdAt);
  time.title = fullTime(rec.createdAt);
  info.append(chip, time);
  if (rec.annotations?.length) {
    const notes = document.createElement('span');
    notes.className = 'chip notes';
    notes.textContent = t('notesCount', { n: rec.annotations.length });
    info.append(notes);
  }
  meta.append(h2, info);

  const tools = document.createElement('div');
  tools.className = 'tools';
  const dl = document.createElement('button');
  dl.type = 'button';
  dl.className = 'tip-end';
  dl.setAttribute('aria-label', t('downloadNamed', { title }));
  dl.innerHTML = icon('download');
  setTip(dl, t('download'));
  dl.addEventListener('click', () => downloadOriginal(rec));

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'tip-end';
  del.setAttribute('aria-label', t('deleteNamed', { title }));
  del.innerHTML = icon('trash');
  setTip(del, t('delete'));
  let confirmTimer;
  del.addEventListener('click', async () => {
    if (!del.classList.contains('confirm')) {
      del.classList.add('confirm');
      del.innerHTML = `${icon('trash')}${t('deleteConfirm')}`;
      confirmTimer = setTimeout(() => {
        del.classList.remove('confirm');
        del.innerHTML = icon('trash');
        setTip(del, t('delete'));
      }, 3000);
      return;
    }
    clearTimeout(confirmTimer);
    await remove(rec, el);
  });
  // ดินสอ = เปิดหน้าแก้ไขภาพ (เปลี่ยนชื่อใช้ดับเบิลคลิกที่ชื่อ)
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'tip-end';
  edit.setAttribute('aria-label', `${t('edit')} ${title}`);
  edit.innerHTML = icon('rename');
  setTip(edit, t('edit'));
  edit.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey) window.open(href, '_blank');
    else location.href = href;
  });
  tools.append(edit, dl, del);

  el.append(preview, pick, meta, tools);

  // มุมมองรายการ: คลิกพื้นการ์ดตรงไหนก็ได้ (ยกเว้นปุ่ม) = เปิดหน้าแก้ไข หรือเลือก/เอาออกถ้ากำลังเลือกอยู่
  // คลิกที่ชื่อรอดูก่อนว่าเป็นดับเบิลคลิก (เปลี่ยนชื่อ) หรือไม่
  let openTimer;
  el.addEventListener('click', (e) => {
    if (!els.grid.classList.contains('list')) return;
    if (e.target.closest('button, a, input, [contenteditable="true"]')) return;
    if (selected.size) {
      togglePick(rec.id, e.shiftKey);
      return;
    }
    clearTimeout(openTimer);
    if (e.detail > 1) return;
    const newTab = e.metaKey || e.ctrlKey;
    const go = () => (newTab ? window.open(href, '_blank') : (location.href = href));
    if (!hidden && h2.contains(e.target)) openTimer = setTimeout(go, 250);
    else go();
  });
  return el;
}

/** เปลี่ยนชื่อในการ์ด: Enter/คลิกที่อื่น = บันทึก, Esc = ยกเลิก, ลบจนว่าง = กลับไปชื่อเดิมของหน้าเว็บ */
function startRename(rec, h2) {
  if (h2.isContentEditable) return;
  const shown = () => rec.title || hostOf(rec.url) || t('untitled');
  h2.textContent = rec.title || '';
  h2.contentEditable = 'plaintext-only';
  h2.classList.add('editing');
  h2.focus();
  getSelection().selectAllChildren(h2);

  const done = async (save) => {
    if (!h2.isContentEditable) return;
    h2.contentEditable = 'false';
    h2.classList.remove('editing');
    h2.removeEventListener('keydown', onKey);
    h2.removeEventListener('blur', onBlur);
    document.removeEventListener('pointerdown', onOutside, true);
    h2.blur();
    if (save) {
      try {
        const { adjusted } = await renameCapture(rec, h2.textContent);
        if (adjusted) toast(t('renameDuplicate', { name: adjusted }));
      } catch (err) {
        toast(t('renameFailed', { msg: err.message }), { error: true });
      }
    }
    h2.textContent = shown();
    h2.scrollLeft = 0; // เลื่อนกลับต้นชื่อหลังพิมพ์ชื่อยาว
    h2.title = `${shown()}\n${t('renameDblHint')}`;
  };
  const onKey = (e) => {
    e.stopPropagation(); // ไม่ให้ไปเรียกคีย์ลัด (เช่น / ค้นหา)
    if (e.key === 'Enter') {
      e.preventDefault();
      done(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      done(false);
    }
  };
  const onBlur = () => done(true);
  const onOutside = (e) => {
    if (!h2.contains(e.target)) done(true);
  };
  h2.addEventListener('keydown', onKey);
  h2.addEventListener('blur', onBlur);
  document.addEventListener('pointerdown', onOutside, true);
}

async function remove(rec, el) {
  await deleteCapture(rec.id);
  captures = captures.filter((r) => r !== rec);
  const url = urls.get(rec.id);
  if (url) URL.revokeObjectURL(url);
  urls.delete(rec.id);
  el.classList.add('removing');
  setTimeout(render, 150);
  toast(t('deleted'));
}

/** ดาวน์โหลดจากหน้าประวัติ: ภาพที่ต้องต่อ/ครอป/มีโน้ต ต้องประกอบในหน้า result จึงเปิดหน้านั้นแทน */
function downloadOriginal(rec) {
  if (rec.segments.length === 1 && !rec.crop && !rec.annotations?.length) {
    downloadBlob(rec.segments[0], `${fileName(rec)}.png`);
    toast(t('downloaded'));
    return;
  }
  location.href = `result.html#${encodeURIComponent(rec.id)}`;
}

// ---------- เลือกหลายรูปเพื่อดาวน์โหลด ----------

function togglePick(id, range = false) {
  if (range && lastPicked && lastPicked !== id) {
    // Shift+คลิก: เลือกทุกรูปที่แสดงอยู่ระหว่างรูปก่อนหน้ากับรูปนี้
    const ids = filtered().map((r) => r.id);
    const a = ids.indexOf(lastPicked);
    const b = ids.indexOf(id);
    if (a !== -1 && b !== -1) {
      for (const one of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) selected.add(one);
      lastPicked = id;
      syncSelection();
      return;
    }
  }
  if (selected.has(id)) selected.delete(id);
  else selected.add(id);
  lastPicked = id;
  syncSelection();
}

function clearSelection() {
  selected.clear();
  resetDeleteButton();
  lastPicked = null;
  syncSelection();
}

/** อัปเดตการ์ดและแถบล่างตามรูปที่เลือก */
function syncSelection() {
  for (const card of els.grid.querySelectorAll('.card')) {
    const on = selected.has(card.dataset.id);
    card.classList.toggle('selected', on);
    card.querySelector('.pick')?.setAttribute('aria-pressed', String(on));
  }
  document.body.classList.toggle('selecting', selected.size > 0);
  els.selectBar.hidden = selected.size === 0;
  if (!busy) els.selCount.textContent = t('selectedCount', { n: selected.size });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ดาวน์โหลดรูปที่เลือก (ครอป + โน้ตแล้ว) เป็นไฟล์แยก หรือรวมเป็น ZIP ไฟล์เดียว */
async function downloadSelected(asZip) {
  const recs = captures.filter((r) => selected.has(r.id));
  if (!recs.length || busy) return;
  busy = true;
  for (const b of els.selectBar.querySelectorAll('button')) b.disabled = true;
  const files = [];
  const used = new Set();
  let failed = 0;
  try {
    for (const [i, rec] of recs.entries()) {
      els.selCount.textContent = t('preparingN', { i: i + 1, n: recs.length });
      let blobs;
      try {
        blobs = await renderCapture(rec);
      } catch (err) {
        console.warn('[CrabCap] could not prepare', rec.id, err);
        failed += 1;
        continue;
      }
      for (const [k, blob] of blobs.entries()) {
        const base = fileName(rec, blobs.length > 1 ? `_part${k + 1}` : '');
        let name = `${base}.png`;
        for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base}_${n}.png`;
        used.add(name.toLowerCase());
        if (asZip) {
          files.push({ name, blob, date: new Date(rec.createdAt) });
        } else {
          downloadBlob(blob, name);
          files.push(name);
          await sleep(200); // เว้นจังหวะ ไม่ให้ browser ตัดไฟล์ที่โหลดติดๆ กัน
        }
      }
    }
    if (asZip && files.length) {
      downloadBlob(await makeZip(files), `CrabCap_${fileStamp(Date.now())}.zip`);
    }
    const n = recs.length - failed;
    if (n) toast(t(asZip ? 'zipDone' : 'downloadedN', { n }));
    if (failed) toast(t('someFailed', { n: failed }), { error: true });
  } finally {
    busy = false;
    for (const b of els.selectBar.querySelectorAll('button')) b.disabled = false;
    syncSelection();
  }
}

/** รวมรูปที่เลือกเป็น PDF ไฟล์เดียว: ให้จัดลำดับหน้าก่อน (ลำดับเริ่มต้น = ลำดับที่กดเลือก) */
async function pdfSelected() {
  if (busy) return;
  const recs = [...selected].map((id) => captures.find((r) => r.id === id)).filter(Boolean);
  if (!recs.length) return;
  const order = await askPdfOrder(
    recs.map((rec) => {
      const hidden = isHiddenUrl(rec.url);
      return {
        id: rec.id,
        title: mask(rec.title || hostOf(rec.url) || t('untitled'), hidden),
        src: hidden ? '' : thumbUrl(rec),
        load: hidden ? undefined : async () => (await renderCapture(rec))[0],
      };
    }),
  );
  if (!order || busy) return;
  busy = true;
  for (const b of els.selectBar.querySelectorAll('button')) b.disabled = true;
  const pages = [];
  let failed = 0;
  try {
    for (const [i, id] of order.entries()) {
      els.selCount.textContent = t('preparingN', { i: i + 1, n: order.length });
      const rec = recs.find((r) => r.id === id);
      try {
        pages.push(...(await renderCapture(rec)));
      } catch (err) {
        console.warn('[CrabCap] could not prepare', id, err);
        failed += 1;
      }
    }
    if (pages.length) {
      downloadBlob(await imagesToPdf(pages), `CrabCap_${fileStamp(Date.now())}.pdf`);
      toast(t('pdfDone', { n: order.length - failed }));
    }
    if (failed) toast(t('someFailed', { n: failed }), { error: true });
  } catch (err) {
    toast(t('downloadFailed', { msg: err.message }), { error: true });
  } finally {
    busy = false;
    for (const b of els.selectBar.querySelectorAll('button')) b.disabled = false;
    syncSelection();
  }
}
els.selPdf.addEventListener('click', pdfSelected);

els.selAll.addEventListener('click', () => {
  for (const r of filtered()) selected.add(r.id);
  syncSelection();
});
els.selClear.addEventListener('click', clearSelection);
els.selFiles.addEventListener('click', () => downloadSelected(false));

// ลบรูปที่เลือก: กดครั้งแรกถามยืนยัน กดซ้ำภายใน 3 วิจึงลบจริง
let deleteTimer;
function resetDeleteButton() {
  clearTimeout(deleteTimer);
  els.selDelete.classList.remove('confirm');
  els.selDelete.innerHTML = `${icon('trash')}<span>${t('deleteAll')}</span>`;
}
resetDeleteButton();
document.addEventListener('langchange', resetDeleteButton);
els.selDelete.addEventListener('click', async () => {
  const recs = captures.filter((r) => selected.has(r.id));
  if (!recs.length || busy) return;
  if (!els.selDelete.classList.contains('confirm')) {
    els.selDelete.classList.add('confirm');
    els.selDelete.innerHTML = `${icon('trash')}<span>${t('clearSiteConfirm', { n: recs.length })}</span>`;
    deleteTimer = setTimeout(resetDeleteButton, 3000);
    return;
  }
  resetDeleteButton();
  busy = true;
  for (const b of els.selectBar.querySelectorAll('button')) b.disabled = true;
  try {
    for (const rec of recs) {
      await deleteCapture(rec.id);
      const url = urls.get(rec.id);
      if (url) URL.revokeObjectURL(url);
      urls.delete(rec.id);
    }
    const gone = new Set(recs);
    captures = captures.filter((r) => !gone.has(r));
    for (const card of els.grid.querySelectorAll('.card.selected')) card.classList.add('removing');
    toast(t('deletedN', { n: recs.length }));
  } finally {
    busy = false;
    for (const b of els.selectBar.querySelectorAll('button')) b.disabled = false;
    clearSelection();
    setTimeout(render, 150);
  }
});
els.selZip.addEventListener('click', () => downloadSelected(true));
els.selImages.addEventListener('click', () => downloadSelected(false));

// เมนูเลือกรูปแบบดาวน์โหลด: เปิดเหนือปุ่มเพราะแถบอยู่ล่างจอ
els.selMenu.addEventListener('beforetoggle', (e) => {
  if (e.newState !== 'open') return;
  const r = els.selMore.getBoundingClientRect();
  els.selMenu.style.right = `${document.documentElement.clientWidth - r.right}px`;
  els.selMenu.style.bottom = `${innerHeight - r.top + 8}px`;
});
els.selMenu.addEventListener('toggle', (e) => {
  if (e.newState === 'open') els.selImages.focus();
});
els.selMenu.addEventListener('click', (e) => {
  if (e.target.closest('button')) els.selMenu.hidePopover();
});
els.selMenu.addEventListener('keydown', (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const options = [...els.selMenu.children];
  options[(options.indexOf(document.activeElement) + step + options.length) % options.length].focus();
});

// ---------- ตัวกรองและค้นหา ----------
// ค้นหาหลังหยุดพิมพ์ ไม่วาดการ์ดใหม่ทุกตัวอักษร
const SEARCH_DELAY_MS = 300;
let searchTimer;
els.q.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, SEARCH_DELAY_MS);
});
els.filters.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-mode]');
  if (!btn) return;
  mode = btn.dataset.mode;
  for (const b of els.filters.querySelectorAll('button[data-mode]')) b.setAttribute('aria-pressed', String(b === btn));
  render();
});

// ---------- เรียงลำดับ (ล่าสุด / เก่าสุด) และเลือกวันที่ ----------
function syncWhen() {
  for (const b of els.sort.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.sort === sortOrder));
  if (day) {
    const [y, m, d] = day.split('-').map(Number);
    els.dateText.textContent = new Date(y, m - 1, d).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
  } else {
    els.dateText.textContent = t('pickDate');
  }
  els.dateBtn.setAttribute('aria-pressed', String(Boolean(day)));
  els.dateClear.hidden = !day;
  els.dateClear.setAttribute('aria-label', t('clearDate'));
  setTip(els.dateClear, t('clearDate'));
}
els.sort.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-sort]');
  if (!btn) return;
  sortOrder = btn.dataset.sort;
  localStorage.setItem(SORT_KEY, sortOrder);
  syncWhen();
  render();
});
setupCalendar({
  button: els.dateBtn,
  getValue: () => day,
  onPick: (value) => {
    day = value;
    syncWhen();
    render();
  },
  getMarked: () => new Set(captures.map((r) => localDay(r.createdAt))),
});
els.dateClear.addEventListener('click', () => {
  day = '';
  syncWhen();
  render();
});
syncWhen();
document.addEventListener('langchange', syncWhen);

// ---------- มุมมอง: ตาราง / รายการ (จำไว้ในเครื่อง ใช้ครั้งต่อไป) ----------
const VIEW_KEY = 'crabcap-history-view';
function setView(view) {
  const list = view === 'list';
  els.grid.classList.toggle('list', list);
  for (const b of els.viewToggle.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  localStorage.setItem(VIEW_KEY, list ? 'list' : 'grid');
}
function viewTips() {
  for (const b of els.viewToggle.querySelectorAll('button')) setTip(b, t(b.dataset.view === 'list' ? 'viewList' : 'viewGrid'));
}
setView(localStorage.getItem(VIEW_KEY) || 'grid');
viewTips();
document.addEventListener('langchange', viewTips);
els.viewToggle.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-view]');
  if (btn) setView(btn.dataset.view);
});

document.addEventListener('keydown', (e) => {
  // หน้าต่างจัดหน้า PDF หรือเมนูเปิดอยู่: Esc ปิดแค่ตัวนั้น ไม่ล้างรูปที่เลือก
  if (document.querySelector('dialog[open], :popover-open')) return;
  // ปุ่ม / ตามตำแหน่งบนแป้น (ใช้ได้แม้แป้นเป็นภาษาไทย)
  const typing = e.target instanceof HTMLInputElement && e.target !== els.q;
  if (shortcutKey(e) === '/' && document.activeElement !== els.q && !typing && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    els.q.focus();
  } else if (e.key === 'Escape' && document.activeElement === els.q) {
    els.q.value = '';
    clearTimeout(searchTimer);
    render();
    els.q.blur();
  } else if (e.key === 'Escape' && selected.size && !busy) {
    clearSelection();
  }
});

// แท็บอื่นแคปภาพใหม่ระหว่างเปิดหน้านี้ไว้
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible') return;
  const fresh = await listCaptures();
  if (fresh.length !== captures.length || fresh[0]?.id !== captures[0]?.id) {
    captures = fresh;
    render();
  }
});
