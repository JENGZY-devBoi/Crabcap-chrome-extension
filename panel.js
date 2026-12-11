// แผงด้านข้าง (Side Panel): กดรูปจากประวัติเพื่อคัดลอก แล้วผู้ใช้วางเองในหน้าที่เปิดอยู่
// เช่น Google Sheets / Docs / Slides (extension สั่งวางแทนผู้ใช้ไม่ได้)

import { listCaptures, deleteCapture, onCapturesChanged } from './lib/db.js';
import { renderCapture, fitForSheets } from './lib/compose.js';
import { hydrateIcons, icon, toast, hostOf, relativeTime, applyTheme } from './lib/ui.js';
import { t, applyI18n, setLang } from './lib/i18n.js';
import { isHiddenUrl, mask } from './lib/privacy.js';
import { CRAB_PARTY } from './lib/crab-party.js';

const list = document.getElementById('list');
const empty = document.getElementById('empty');

const editorBtn = document.getElementById('open-editor');

let captures = [];
// เปิดหน้าแก้ไขแบบเต็มในแท็บใหม่ ที่รูปล่าสุด พร้อมแถบรูปอื่นไว้ให้สลับ
editorBtn.addEventListener('click', () => {
  if (captures[0]) chrome.tabs.create({ url: chrome.runtime.getURL(`result.html?library#${encodeURIComponent(captures[0].id)}`) });
});
const urls = new Map(); // id → object URL ของภาพย่อ


function thumbUrl(rec) {
  if (!urls.has(rec.id)) {
    const src = rec.thumb || rec.segments?.[0];
    if (!src) return '';
    urls.set(rec.id, URL.createObjectURL(src));
  }
  return urls.get(rec.id);
}

// รูปที่มีโน้ต: ภาพย่อเดิมไม่มีโน้ต จึงประกอบภาพจริงมาแสดงแทน
const edited = new Map(); // id → { sig, url }
async function showEdits(rec, img) {
  const sig = JSON.stringify(rec.annotations);
  let hit = edited.get(rec.id);
  if (hit?.sig !== sig) {
    if (hit) URL.revokeObjectURL(hit.url);
    hit = { sig, url: URL.createObjectURL((await renderCapture(rec))[0]) };
    edited.set(rec.id, hit);
  }
  img.src = hit.url;
}

let copiedTimer;
async function copy(rec, card) {
  clearTimeout(copiedTimer);
  for (const one of list.querySelectorAll('.card')) one.classList.remove('copying', 'copied');
  card.classList.add('copying');
  try {
    let parts = 1;
    // ส่ง Promise ให้ ClipboardItem เพื่อให้ยังนับเป็น user gesture ระหว่างรอสร้างภาพ
    const image = renderCapture(rec).then((blobs) => {
      parts = blobs.length;
      return fitForSheets(blobs[0]);
    });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
    card.classList.add('copied');
    copiedTimer = setTimeout(() => card.classList.remove('copied'), 2500);
    if (parts > 1) toast(t('panelFirstPart'));
  } catch (err) {
    toast(t('copyFailed', { msg: err.message }), { error: true });
  } finally {
    card.classList.remove('copying');
  }
}

// ลบจากการ์ด: กดครั้งแรกถามยืนยัน กดซ้ำจึงลบ ไม่กดภายใน 3 วินาทีกลับเป็นเดิม
function trashButton(rec, title) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'del';
  let timer;
  const idle = () => {
    clearTimeout(timer);
    b.classList.remove('confirm');
    b.innerHTML = icon('trash');
    b.title = t('delete');
    b.setAttribute('aria-label', `${t('delete')}: ${title}`);
  };
  idle();
  b.addEventListener('click', async () => {
    if (!b.classList.contains('confirm')) {
      b.classList.add('confirm');
      b.textContent = t('deleteConfirm');
      b.removeAttribute('title');
      b.setAttribute('aria-label', `${t('deleteConfirm')} ${title}`);
      timer = setTimeout(idle, 3000);
      return;
    }
    clearTimeout(timer);
    b.disabled = true;
    try {
      await deleteCapture(rec.id); // รายการโหลดใหม่เองผ่าน onCapturesChanged
      toast(t('deleted'));
    } catch (err) {
      b.disabled = false;
      idle();
      toast(err.message, { error: true });
    }
  });
  return b;
}

/** ไอคอนเว็บจากแคชของ Chrome (สิทธิ์ favicon) */
function favicon(url) {
  if (!chrome.runtime?.id || !/^https?:/.test(url || '')) return null;
  const img = document.createElement('img');
  img.className = 'fav';
  img.alt = '';
  img.src = chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);
  img.addEventListener('error', () => img.remove());
  return img;
}

function item(rec) {
  const hidden = isHiddenUrl(rec.url);
  const title = mask(rec.title || hostOf(rec.url) || t('untitled'), hidden);

  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'card';
  card.dataset.id = rec.id;
  card.setAttribute('aria-label', `${title} · ${relativeTime(rec.createdAt)}`);

  const art = document.createElement('span');
  art.className = 'art';
  const src = hidden ? '' : thumbUrl(rec);
  if (src) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = src;
    art.append(img);
    if (rec.annotations?.length) showEdits(rec, img).catch((err) => console.warn('[CrabCap] preview failed', rec.id, err));
  } else {
    art.innerHTML = icon('image');
  }
  // ชื่อรูปโผล่ตอนชี้ (ไอคอนเว็บนำหน้า) ยาวเกินตัดด้วย …
  const name = document.createElement('span');
  name.className = 'name';
  const text = document.createElement('span');
  text.textContent = title;
  const fav = hidden ? null : favicon(rec.url); // เว็บที่ซ่อนอยู่ ไอคอนก็บอกได้ว่าเว็บอะไร
  name.append(...(fav ? [fav, text] : [text]));
  art.append(name);
  const done = document.createElement('span');
  done.className = 'done';
  done.setAttribute('role', 'status');
  done.innerHTML = `${icon('check')}<span>${t('panelCopied')}</span>`;
  art.append(done);

  card.append(art);
  card.addEventListener('click', () => copy(rec, card));

  // ดินสอ: แผงเปลี่ยนเป็นหน้าแก้ไข (result.js อ่าน ?panel)
  const pencil = document.createElement('button');
  pencil.type = 'button';
  pencil.className = 'edit';
  pencil.title = t('edit');
  pencil.setAttribute('aria-label', `${t('edit')}: ${title}`);
  pencil.innerHTML = icon('rename');
  pencil.addEventListener('click', () => (location.href = `result.html?panel#${encodeURIComponent(rec.id)}`));

  const actions = document.createElement('span');
  actions.className = 'acts';
  actions.append(pencil, trashButton(rec, title));

  const li = document.createElement('li');
  li.append(card, actions);
  return li;
}

function render() {
  list.replaceChildren(...captures.map(item));
  const n = captures.length;
  document.getElementById('count').textContent = !n ? '' : n === 1 ? t('statImageOne') : t('statImages', { n });
  empty.hidden = captures.length > 0;
  editorBtn.hidden = !n;
  empty.innerHTML = `${CRAB_PARTY}<img class="mascot" src="icons/mascot-angry.svg" alt="" width="180" height="137"><strong>${t('panelEmptyTitle')}</strong><span>${t('panelEmptyBody')}</span>`;
}

async function load() {
  captures = await listCaptures();
  const ids = new Set(captures.map((r) => r.id));
  for (const [id, url] of urls) {
    if (ids.has(id)) continue;
    URL.revokeObjectURL(url);
    urls.delete(id);
  }
  for (const [id, hit] of edited) {
    if (ids.has(id)) continue;
    URL.revokeObjectURL(hit.url);
    edited.delete(id);
  }
  render();
}

// แผงเปิดค้างข้างหน้าเว็บ: แคปใหม่หรือลบจากหน้าอื่นต้องเห็นทันที
let reloadTimer;
onCapturesChanged(() => {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(load, 300);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') load();
});
document.addEventListener('privacychange', render);
document.addEventListener('langchange', render);
// หน้าอื่นเปลี่ยนธีมหรือภาษา ให้แผงเปลี่ยนตาม
window.addEventListener('storage', (e) => {
  if (e.key === 'ba-theme') applyTheme(e.newValue);
  if (e.key === 'ba-lang') setLang(e.newValue);
});

hydrateIcons();
applyI18n();
load();
