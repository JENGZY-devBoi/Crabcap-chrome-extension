// แคปหน้าต่าง (รวม DevTools): ใช้ Screen Capture ของ Chrome ให้ผู้ใช้เลือกหน้าต่าง แล้วดึงภาพมา 1 เฟรม
// - captureVisibleTab / chrome.debugger ได้เฉพาะเนื้อหาหน้าเว็บ DevTools จึงต้องใช้วิธีนี้
// - เปิดเป็นหน้าต่างเล็กแยกจาก popup: popup ปิดตัวเองทันทีที่หน้าต่างเลือกของ Chrome เด้งขึ้น
//   และถ้าเปิดเป็นแท็บในหน้าต่างเดิม หน้าต่างนั้นจะแสดงแท็บนี้แทนหน้าเว็บที่จะแคป
// - สิทธิ์ desktopCapture เป็นแบบขอตอนใช้ครั้งแรก (optional) คนที่ไม่ใช้โหมดนี้จะไม่เห็นคำเตือนตอนติดตั้ง

import { hydrateIcons } from './lib/ui.js';
import { t, applyI18n } from './lib/i18n.js';
import { saveCapture } from './lib/db.js';
import { makeThumb } from './lib/thumb.js';
import { defaultTitle } from './lib/rename.js';
import { getBatch, setBatch } from './lib/batch.js';
import { getSettings } from './lib/settings.js';

hydrateIcons();
applyI18n();
document.title = `${t('windowPickTitle')} · CrabCap`;

const PERMISSION = { permissions: ['desktopCapture'] };
const params = new URLSearchParams(location.search);
const tabId = Number(params.get('tab'));
const go = document.getElementById('go');
const msg = document.getElementById('msg');

document.getElementById('cancel').addEventListener('click', () => window.close());

function showError(text) {
  msg.textContent = text;
  msg.classList.add('error');
  document.querySelector('main img').src = 'icons/mascot-angry.svg';
  go.hidden = false;
}

// ได้สิทธิ์แล้วเปิดหน้าต่างเลือกทันที ยังไม่ได้ให้กดปุ่มก่อน (การขอสิทธิ์ต้องมาจากการกด)
if (await chrome.permissions.contains(PERMISSION)) pick();
else go.hidden = false;

go.addEventListener('click', async () => {
  try {
    if (!(await chrome.permissions.request(PERMISSION))) return;
  } catch (err) {
    // เช่น manifest ที่โหลดอยู่ยังไม่มี optional_permissions (แก้ manifest แล้วยังไม่ได้กดรีโหลด extension)
    console.error('[CrabCap]', err);
    showError(t('windowCaptureFailed'));
    return;
  }
  pick();
});

function pick() {
  go.hidden = true;
  msg.classList.remove('error');
  document.querySelector('main img').src = 'icons/mascot.svg';
  msg.textContent = t('windowPickBody');
  chrome.desktopCapture.chooseDesktopMedia(['window', 'screen'], (streamId) => {
    if (!streamId) {
      window.close(); // กดยกเลิกในหน้าต่างเลือก
      return;
    }
    grab(streamId).catch(async (err) => {
      console.error('[CrabCap]', err);
      const self = await chrome.windows.getCurrent().catch(() => null);
      if (self) chrome.windows.update(self.id, { state: 'normal', focused: true }).catch(() => {});
      showError(t('windowCaptureFailed'));
    });
  });
}

async function grab(streamId) {
  // ย่อหน้าต่างนี้ลงก่อน จะได้ไม่ติดไปในภาพถ้าเลือกแคปทั้งจอ
  try {
    const self = await chrome.windows.getCurrent();
    await chrome.windows.update(self.id, { state: 'minimized' });
    await new Promise((resolve) => setTimeout(resolve, 450));
  } catch (_) {
    /* ignore */
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: streamId,
        maxWidth: 7680,
        maxHeight: 4320,
      },
    },
  });
  let blob;
  try {
    blob = await firstFrame(stream);
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }

  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const createdAt = Date.now();
  const record = {
    id: crypto.randomUUID(),
    createdAt,
    mode: 'window',
    url: tab?.url || '',
    title: defaultTitle(createdAt),
    pageTitle: tab?.title || '',
    renamed: false,
    segments: [blob],
    crop: null,
    notes: [],
  };
  try {
    Object.assign(record, await makeThumb(record));
  } catch (err) {
    console.warn('[CrabCap] could not build thumbnail', err);
  }
  await saveCapture(record);

  const batch = await getBatch();
  if (batch.on) {
    // โหมดแคปหลายรูป: เก็บไว้ก่อน ไม่เปิดหน้าแก้ไข
    batch.ids.push(record.id);
    await setBatch(batch);
  } else if (!(await getSettings()).openEditor) {
    if (tab) await chrome.runtime.sendMessage({ type: 'saved', tabId: tab.id }).catch(() => {});
  } else {
    await chrome.tabs.create({
      url: chrome.runtime.getURL(`result.html#${record.id}`),
      ...(tab ? { windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id } : {}),
    });
  }
  window.close();
}

/** ภาพเฟรมแรกที่มีเนื้อหาจริงของ stream เป็น PNG */
async function firstFrame(stream) {
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = stream;
  await video.play();
  // เฟรมแรกสุดบางครั้งยังว่าง: รอเฟรมถัดไปอีก 2 เฟรม (หน้าต่างที่นิ่งอาจไม่ส่งเฟรมใหม่ จึงรอไม่เกิน 300 ms ต่อครั้ง)
  for (let i = 0; i < 2; i += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
      video.requestVideoFrameCallback?.(() => resolve());
    });
  }
  const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight);
  canvas.getContext('2d').drawImage(video, 0, 0);
  video.srcObject = null;
  return canvas.convertToBlob({ type: 'image/png' });
}
