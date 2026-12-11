import { renderSettings } from './lib/settings-panel.js';
import { hydrateIcons } from './lib/ui.js';
import { t, applyI18n } from './lib/i18n.js';
import { getBatch, setBatch } from './lib/batch.js';

hydrateIcons();
applyI18n();

// เปิด popup ครั้งแรกของวัน: ปูเดินเข้ามาแล้วกระโดดทักทาย (ครั้งเดียวต่อวัน)
(function crabIntro() {
  const d = new Date();
  const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  try {
    if (localStorage.getItem('crabcap-intro-day') === today) return;
    localStorage.setItem('crabcap-intro-day', today);
  } catch (_) {
    return; // อ่าน/เขียน storage ไม่ได้: ข้ามไป ไม่ให้เล่นทุกครั้ง
  }
  const crab = document.querySelector('.top .mascot');
  crab?.classList.add('intro');
  crab?.addEventListener('animationend', () => crab.classList.remove('intro'), { once: true });
})();

// ภาษา ธีม และการรอก่อนแคป (แผงเดียวกับหน้าอื่น)
await renderSettings(document.getElementById('settings-body'));

const RESTRICTED = /^(chrome|edge|about|devtools|view-source|chrome-extension):|^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)/;

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

if (tab?.url && RESTRICTED.test(tab.url)) {
  // แคปหน้าต่างใช้ Screen Capture ไม่ต้องเข้าถึงหน้าเว็บ จึงใช้ได้แม้หน้า chrome://
  for (const btn of document.querySelectorAll('.mode:not([data-mode="window"])')) btn.disabled = true;
}

// แสดงเพิ่มเติม: ตัวเลือกที่ใช้ไม่บ่อย (แคปหน้าต่าง รวม DevTools) ซ่อนไว้ จำว่าเปิดไว้หรือไม่
const MORE_KEY = 'crabcap-popup-more';
const moreToggle = document.getElementById('more-toggle');
function renderMore() {
  const open = localStorage.getItem(MORE_KEY) === '1';
  for (const el of document.querySelectorAll('.more-item')) el.hidden = !open;
  moreToggle.setAttribute('aria-expanded', String(open));
  document.getElementById('more-text').textContent = t(open ? 'showLess' : 'showMore');
}
moreToggle.addEventListener('click', () => {
  localStorage.setItem(MORE_KEY, localStorage.getItem(MORE_KEY) === '1' ? '0' : '1');
  renderMore();
});
renderMore();
document.addEventListener('langchange', renderMore);

for (const btn of document.querySelectorAll('.mode')) {
  btn.addEventListener('click', async () => {
    if (btn.dataset.mode === 'window') {
      // แคปหน้าต่าง (รวม DevTools): หน้าต่างเล็กแยก (capture-window.js) เปิดหน้าต่างเลือกของ Chrome
      await chrome.windows.create({
        url: chrome.runtime.getURL(`capture-window.html?tab=${tab.id}`),
        type: 'popup',
        width: 400,
        height: 300,
        focused: true,
      });
      window.close();
      return;
    }
    try {
      await chrome.runtime.sendMessage({ type: 'capture', mode: btn.dataset.mode, tabId: tab.id });
    } catch (_) {
      /* service worker ไม่ตอบกลับ ซึ่งเป็นปกติ */
    }
    // ปิด popup เพื่อให้ overlay เลือกพื้นที่ใช้งานได้
    window.close();
  });
}

const settingsBtn = document.getElementById('settings-btn');
settingsBtn.addEventListener('click', () => {
  const panel = document.getElementById('settings');
  panel.hidden = !panel.hidden;
  settingsBtn.setAttribute('aria-expanded', String(!panel.hidden));
});

// ---------- แคปหลายรูป ----------
const batchOn = document.getElementById('batch-on');
const batchEdit = document.getElementById('batch-edit');
let batch = await getBatch();

function renderBatch() {
  const n = batch.ids.length;
  batchOn.checked = batch.on;
  document.getElementById('batch-edit-text').textContent = t('batchEdit', { n });
  batchEdit.hidden = !n;
}
renderBatch();
document.addEventListener('langchange', renderBatch);

batchOn.addEventListener('change', async () => {
  // ปิดโหมดโดยยังมีรูปค้าง: รูปยังอยู่ในประวัติ กดแก้ไขได้จนกว่าจะเริ่มชุดใหม่
  batch = { on: batchOn.checked, ids: batchOn.checked ? [] : batch.ids };
  await setBatch(batch);
  renderBatch();
});

// จบชุด: เปิดรูปแรกพร้อมแถบรูปอื่น แล้วแก้ทีละรูป
batchEdit.addEventListener('click', async () => {
  const [first] = batch.ids;
  await setBatch({ on: false, ids: [] });
  openPage(`result.html#${encodeURIComponent(first)}`, { library: true });
});

// เปิดหน้าประวัติเป็นแท็บใหม่ (ลิงก์ใน popup เปิดเองไม่ได้)
function openPage(path, { library = false } = {}) {
  const url = new URL(chrome.runtime.getURL(path));
  if (library) url.search = '?library';
  chrome.tabs.create({ url: url.href });
  window.close();
}
document.getElementById('history').addEventListener('click', () => openPage('history.html'));

// แผงรูปข้างจอ (คัดลอกไปวางใน Sheets/Docs) ต้องเรียก open ทันทีในจังหวะคลิก
const panelBtn = document.getElementById('open-panel');
const panelTip = () => (panelBtn.title = t('openPanel'));
panelTip();
document.addEventListener('langchange', panelTip);
panelBtn.addEventListener('click', async () => {
  await chrome.sidePanel.open({ windowId: tab.windowId });
  window.close();
});

// แสดงปุ่มลัดตามที่ผู้ใช้ตั้งไว้จริง
const commands = await chrome.commands.getAll();
// ปุ่มลัดไม่แสดงบนปุ่ม แต่บอกไว้ใน tooltip ตอนชี้
function renderShortcutTips() {
  for (const btn of document.querySelectorAll('.mode[data-command]')) {
    const cmd = commands.find((c) => c.name === btn.dataset.command);
    if (cmd?.shortcut) btn.title = t('shortcutTip', { key: cmd.shortcut });
    else btn.removeAttribute('title');
  }
}
renderShortcutTips();
document.addEventListener('langchange', renderShortcutTips);
