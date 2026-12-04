// โหมดซ่อนรายละเอียด (สำหรับแชร์หน้าจอ): ไม่แสดงภาพที่แคป ชื่อ เว็บ และลิงก์
// - สวิตช์หลัก "ซ่อนทั้งหมด" อยู่ในตั้งค่า (lib/settings-panel.js)
// - ปุ่มลูกตาที่หัวกลุ่มแต่ละเว็บในหน้าประวัติการแคป ซ่อน/แสดงทีละเว็บ
//   สวิตช์หลักปิด: ทุกเว็บแสดง ยกเว้นเว็บที่กดซ่อน (HIDDEN_KEY)
//   สวิตช์หลักเปิด: ทุกเว็บซ่อน รวมถึงเว็บที่แคปใหม่ ยกเว้นเว็บที่กดแสดง (SHOWN_KEY)
// เก็บใน localStorage ให้ lib/boot.js อ่านได้ทันทีก่อนหน้าแสดงผล (ภาพจริงจะไม่โผล่ให้เห็นแม้แวบเดียว)
// และเปลี่ยนพร้อมกันทุกแท็บผ่าน event 'storage'

import { hostOf } from './ui.js';

const KEY = 'ba-private';
const SHOWN_KEY = 'ba-private-shown'; // JSON array ของ host ที่เลือกให้แสดง ตอนสวิตช์หลักเปิด
const HIDDEN_KEY = 'ba-private-hidden'; // JSON array ของ host ที่เลือกซ่อน ตอนสวิตช์หลักปิด
export const MASK = '••••••';

export function isPrivate() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch (_) {
    return false;
  }
}

function hostList(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
}

/** เว็บนี้ถูกซ่อนอยู่ไหม (โหมดซ่อนเปิด และไม่ได้เลือกให้แสดง) */
export function isHostHidden(host) {
  return isPrivate() ? !hostList(SHOWN_KEY).includes(host || '') : hostList(HIDDEN_KEY).includes(host || '');
}

/** มีอะไรถูกซ่อนอยู่บ้างไหม (ใช้กับ html[data-private] ให้หน้า editor บังภาพไว้ก่อนสคริปต์ทำงาน) */
function anyHidden() {
  return isPrivate() || hostList(HIDDEN_KEY).length > 0;
}

/** ภาพที่แคปจาก url นี้ถูกซ่อนอยู่ไหม */
export function isHiddenUrl(url) {
  return isHostHidden(hostOf(url));
}

/** ข้อความจริง หรือ •••••• ถ้าซ่อนอยู่ */
export function mask(text, hidden = isPrivate()) {
  return hidden ? MASK : text;
}

function apply() {
  document.documentElement.toggleAttribute('data-private', anyHidden());
  document.dispatchEvent(new Event('privacychange'));
}

export function setPrivate(on) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch (_) {
    /* ignore */
  }
  apply();
}

/** แสดง (true) หรือซ่อน (false) เว็บนี้ */
export function setHostShown(host, shown) {
  const key = isPrivate() ? SHOWN_KEY : HIDDEN_KEY;
  const add = isPrivate() ? shown : !shown;
  const list = hostList(key).filter((h) => h !== (host || ''));
  if (add) list.push(host || '');
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch (_) {
    /* ignore */
  }
  apply();
}

window.addEventListener('storage', (e) => {
  if (e.key === KEY || e.key === SHOWN_KEY || e.key === HIDDEN_KEY) apply();
});
