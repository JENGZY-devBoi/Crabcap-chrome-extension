// แคปหลายรูป: เปิดโหมดนี้แล้วแคปได้เรื่อยๆ โดยไม่เปิดหน้าแก้ไข จบแล้วค่อยไปแก้ทีละรูป
// เก็บใน storage.session (อยู่ข้าม service worker ที่หลับไป แต่ล้างเมื่อปิด browser)

const KEY = 'batch';

/** @returns {Promise<{ on: boolean, ids: string[] }>} */
export async function getBatch() {
  const { [KEY]: batch } = await chrome.storage.session.get(KEY);
  return { on: false, ids: [], ...(batch || {}) };
}

export async function setBatch(batch) {
  await chrome.storage.session.set({ [KEY]: batch });
  await showBatchBadge(batch);
}

/** ตัวเลขบนไอคอน (ทุกแท็บ) บอกจำนวนรูปที่เก็บไว้ */
export async function showBatchBadge(batch) {
  const text = batch.on ? String(batch.ids.length || '') || '•' : '';
  try {
    await chrome.action.setBadgeText({ text });
    if (text) await chrome.action.setBadgeBackgroundColor({ color: '#FF7A3D' });
  } catch (_) {
    /* ignore */
  }
}
