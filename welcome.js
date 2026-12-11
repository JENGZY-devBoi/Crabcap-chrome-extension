// หน้าต้อนรับ: background เปิดให้ครั้งเดียวหลังติดตั้ง
import { t, applyI18n, setupLangButton } from './lib/i18n.js';
import { hydrateIcons, setupThemeButton } from './lib/ui.js';

const COMMANDS = [
  ['capture-full', 'modeFull'],
  ['capture-visible', 'modeVisible'],
  ['capture-select', 'modeRegion'],
  ['capture-element', 'modeElement'],
];

hydrateIcons();
applyI18n();
setupLangButton(document.getElementById('lang-btn'));
setupThemeButton(document.getElementById('theme-btn'));

document.getElementById('shortcuts').addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

// ปุ่มลัดจริงของเครื่องนี้ (ผู้ใช้อาจเปลี่ยน หรือเบราว์เซอร์ไม่ได้ตั้งให้เพราะชนกับตัวอื่น)
async function renderKeys() {
  const commands = await chrome.commands.getAll();
  // แสดงเฉพาะตัวที่ตั้งแล้ว ไม่มีเลยก็บอกบรรทัดเดียว
  const rows = COMMANDS.flatMap(([name, label]) => {
    const shortcut = commands.find((c) => c.name === name)?.shortcut;
    if (!shortcut) return [];
    const dt = document.createElement('dt');
    dt.textContent = t(label);
    const dd = document.createElement('dd');
    const kbd = document.createElement('kbd');
    kbd.textContent = shortcut;
    dd.append(kbd);
    return [dt, dd];
  });
  const none = document.getElementById('no-keys');
  none.hidden = rows.length > 0;
  document.getElementById('keys').replaceChildren(...rows);
}

// ปักหมุดหรือยัง
const pinState = document.getElementById('pin-state');
async function checkPin() {
  const settings = await chrome.action.getUserSettings?.();
  if (!settings) return; // เบราว์เซอร์ที่ถามไม่ได้ ไม่แสดงสถานะ
  const pinned = settings.isOnToolbar;
  pinState.hidden = false;
  pinState.classList.toggle('done', pinned);
  pinState.textContent = t(pinned ? 'welcomePinned' : 'welcomeNotPinned');
}

renderKeys();
checkPin();
setInterval(() => {
  if (!document.hidden) checkPin();
}, 1000);
// กลับมาจากหน้าตั้งปุ่มลัด ให้รายการอัปเดต
window.addEventListener('focus', renderKeys);
document.addEventListener('langchange', () => {
  renderKeys();
  checkPin();
});
