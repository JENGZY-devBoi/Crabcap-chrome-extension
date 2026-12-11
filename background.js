import { saveCapture } from './lib/db.js';
import { getSettings } from './lib/settings.js';
import { preparePage, settlePage, restorePage, locateMarkedElement, pageScrolls } from './lib/page-prep.js';
import { makeThumb } from './lib/thumb.js';
import { defaultTitle } from './lib/rename.js';
import { t, loadLang, pick } from './lib/i18n.js';
import { getBatch, setBatch } from './lib/batch.js';

// ข้อความที่ส่งเข้าไปใช้ในหน้าเว็บ (content script / ฟังก์ชันที่ฉีด import ไม่ได้)
const PAGE_MESSAGE_KEYS = [
  'stepScroll',
  'stepScrollPct',
  'stepImages',
  'stepAnimations',
  'stepSettle',
  'stepShoot',
  'noteScrollContainer',
  'noteScrollTimeout',
];
const PROGRESS_LABEL_KEYS = ['progressTitle', 'errorTitle', 'cancelling', 'cancel', 'close', 'batchSavedTitle'];

const SEGMENT_HEIGHT = 4096; // แคปทีละท่อน (หน่วยหลังซูม) เพื่อไม่ให้ชนเพดานขนาดภาพของ GPU
const MAX_CSS_HEIGHT = 50000;

const RESTRICTED_URLS = [
  /^chrome:/,
  /^edge:/,
  /^about:/,
  /^devtools:/,
  /^view-source:/,
  /^chrome-extension:/,
  /^https:\/\/chromewebstore\.google\.com/,
  /^https:\/\/chrome\.google\.com\/webstore/,
  /^https:\/\/microsoftedge\.microsoft\.com\/addons/,
];

const busyTabs = new Set();

class CancelledError extends Error {
  constructor() {
    super(t('cancelled'));
    this.name = 'CancelledError';
  }
}

// ---------- entry points ----------

chrome.runtime.onMessage.addListener((msg, sender) => {
  switch (msg?.type) {
    case 'capture':
      chrome.tabs.get(msg.tabId).then((tab) => startCapture(msg.mode, tab));
      break;
    case 'selection':
      if (sender.tab) handleSelection(msg, sender.tab);
      break;
    case 'saved':
      // จากหน้าต่างแคปจอ ซึ่งปิดตัวเองทันที ให้แจ้งบนแท็บแทน
      loadLang().then(() => progress.saved(msg.tabId, t('savedText')));
      break;
    default:
      break;
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  const mode = { 'capture-full': 'full', 'capture-visible': 'visible', 'capture-select': 'select', 'capture-element': 'element' }[command];
  if (mode && tab) startCapture(mode, tab);
});

// ---------- เมนูคลิกขวา ----------
// มีหลายรายการ Chrome จะรวมไว้ใต้ "CrabCap" ให้เอง
const MENU_ITEMS = [
  ['full', 'captureFullTitle'],
  ['visible', 'captureVisibleTitle'],
  ['select', 'captureSelectTitle'],
  ['element', 'captureElementTitle'],
  ['sep', null],
  ['window', 'captureWindowTitle'],
  ['sep2', null],
  ['panel', 'openPanel'],
];

async function buildMenus() {
  await loadLang();
  await chrome.contextMenus.removeAll();
  for (const [id, key] of MENU_ITEMS) {
    chrome.contextMenus.create({
      id: `crabcap-${id}`,
      ...(key ? { title: t(key) } : { type: 'separator' }),
      contexts: ['page', 'selection', 'link', 'image', 'video', 'frame', 'editable'],
      documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'],
    });
  }
}

chrome.runtime.onInstalled.addListener(buildMenus);
chrome.runtime.onStartup.addListener(buildMenus);
// ติดตั้งครั้งแรกเท่านั้น (อัปเดตเวอร์ชันหรือรีโหลดไม่เปิดซ้ำ)
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
});
// เปลี่ยนภาษาแล้ว ชื่อเมนูเปลี่ยนตาม
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.lang) buildMenus();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const mode = String(info.menuItemId).replace('crabcap-', '');
  if (!tab) return;
  if (mode === 'panel') {
    // ต้องเรียกทันทีในจังหวะคลิก ห้ามมี await ก่อนหน้า
    chrome.sidePanel.open({ windowId: tab.windowId });
    return;
  }
  if (mode === 'window') {
    // เหมือนปุ่มใน popup: หน้าต่างเล็กที่เปิดตัวเลือกหน้าต่างของ Chrome
    chrome.windows.create({
      url: chrome.runtime.getURL(`capture-window.html?tab=${tab.id}`),
      type: 'popup',
      width: 400,
      height: 300,
      focused: true,
    });
    return;
  }
  startCapture(mode, tab);
});

async function startCapture(mode, tab) {
  await loadLang();
  if (!tab?.url || RESTRICTED_URLS.some((re) => re.test(tab.url))) {
    showError(tab?.id, t('restricted'));
    return;
  }
  // select = ลากเลือกพื้นที่, element = คลิกเลือก element (ใช้ overlay ตัวเดียวกัน)
  if (mode === 'select' || mode === 'element') {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (pick, html, text) => {
          window.__baSelectMode = pick;
          window.__baSelectHint = html;
          window.__baSelectText = text;
        },
        args: [
          mode === 'element' ? 'element' : 'region',
          t(mode === 'element' ? 'elementHint' : 'selectHint'),
          { adjust: t('selectAdjustHint'), capture: t('selectConfirm'), cancel: t('cancel') },
        ],
      });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/select-overlay.js'] });
    } catch (err) {
      showError(tab.id, err.message);
    }
    return;
  }
  await runExclusive(tab, async () => {
    if (mode === 'visible') return captureVisible(tab);
    if (mode === 'full') return captureFull(tab);
    return null;
  });
}

async function handleSelection(msg, tab) {
  await loadLang();
  await runExclusive(tab, async () => {
    if (msg.kind === 'region') return captureRegion(tab, msg);
    if (msg.kind === 'element') return captureElement(tab);
    return null;
  });
}

async function runExclusive(tab, job) {
  if (busyTabs.has(tab.id)) return;
  busyTabs.add(tab.id);
  await setBadge(tab.id, '…', '#5B6877');
  try {
    // การ์ด "เก็บแล้ว" ของรูปก่อนหน้าอาจยังค้างอยู่ เอาออกก่อนจะติดไปในภาพ
    await progress.remove(tab.id);
    const record = await job();
    if (record) await openResult(tab, record);
    await setBadge(tab.id, '');
  } catch (err) {
    if (err instanceof CancelledError) {
      await setBadge(tab.id, '');
    } else {
      console.error('[CrabCap]', err);
      showError(tab.id, err?.message || String(err));
    }
  } finally {
    busyTabs.delete(tab.id);
  }
}

// ---------- capture modes ----------

async function captureVisible(tab) {
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  return makeRecord(tab, 'visible', [await dataUrlToBlob(dataUrl)]);
}

async function captureRegion(tab, msg) {
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const record = makeRecord(tab, 'region', [await dataUrlToBlob(dataUrl)]);
  record.crop = { ...msg.rect, viewportWidth: msg.innerWidth };
  return record;
}

async function captureElement(tab) {
  const tabId = tab.id;
  const blob = await withDebugger(tabId, async (send) => {
    await sleep(350); // รอแถบแจ้งเตือน debugger ของ Chrome แสดงผลและ layout ขยับเสร็จ
    const [{ result: rect }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: locateMarkedElement,
    });
    if (!rect || rect.width < 1 || rect.height < 1) throw new Error(t('elementMissing'));
    // ตำแหน่งที่วัดได้เป็น px ของหน้าเว็บ แต่ clip เป็นหน่วยหลังซูม
    const zoom = await tabZoom(tabId);
    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, scale: 1 },
    });
    return base64ToBlob(shot.data);
  });
  return makeRecord(tab, 'element', [blob]);
}

/**
 * แคปทั้งหน้าแบบไม่ reload
 * ลำดับสำคัญ: attach debugger ก่อน (แถบเตือนของ Chrome ทำให้ viewport เปลี่ยนขนาด)
 * แล้วค่อยเตรียมหน้า จากนั้นขยาย viewport ครั้งเดียวและแคปทีละท่อน
 */
async function captureFull(tab) {
  const tabId = tab.id;
  const settings = await getSettings();
  const notes = [];

  // หน้าที่ไม่มีอะไรให้เลื่อน (เช่น flow editor ที่ลากด้วย transform): ไม่ต้องต่อ debugger หรือแก้หน้าเว็บ แคปส่วนที่เห็นเลย
  const [{ result: scrolls }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: pageScrolls,
    args: [settings.expandScrollContainer],
  });
  if (scrolls === false) return captureStillPage(tab);

  await progress.show(tabId, t('stepConnect'), null, { reset: true });

  try {
    const result = await withDebugger(tabId, async (send) => {
      await sleep(350);
      let prepared = false;
      try {
        await progress.show(tabId, t('stepPrepare'));
        const [{ result: info }] = await chrome.scripting.executeScript({
          target: { tabId },
          func: preparePage,
          args: [{ ...settings, msg: pick(PAGE_MESSAGE_KEYS) }],
        });
        prepared = true;
        if (!info) throw new Error(t('prepareFailed'));
        if (info.cancelled) throw new CancelledError();
        notes.push(...info.notes);

        // เอาการ์ดความคืบหน้าออกก่อนถ่ายภาพ ไม่อย่างนั้นจะติดไปในภาพ
        await progress.remove(tabId);

        const width = info.clientWidth;
        let cssHeight = await contentHeight(send);

        // ขยาย viewport ให้สูงเท่าเนื้อหา เนื้อหาอาจยาวขึ้นหลังขยาย จึงวัดซ้ำได้สูงสุด 4 รอบ
        // ขนาดที่ส่งให้ setDeviceMetricsOverride เป็นหน่วยก่อนซูมของ browser แต่ width/ความสูงที่วัดเป็น px ของหน้าเว็บ
        // หน้าที่ซูม 110% จึงต้องคูณ 1.1 ไม่อย่างนั้นพื้นที่จะแคบและเตี้ยลง 10% แล้วภาพขาดขอบขวาและล่าง
        let zoom = await tabZoom(tabId);
        let viewportHeight = 0;
        for (let i = 0; i < 4; i += 1) {
          viewportHeight = Math.min(cssHeight, MAX_CSS_HEIGHT);
          const overrideWidth = Math.round(width * zoom);
          await send('Emulation.setDeviceMetricsOverride', {
            width: overrideWidth,
            height: Math.round(viewportHeight * zoom),
            deviceScaleFactor: 0,
            mobile: false,
          });
          await chrome.scripting.executeScript({ target: { tabId }, func: settlePage, args: [settings.extraDelay] });
          // ตรวจกับของจริงอีกชั้น: ถ้าความกว้างที่หน้าเว็บเห็นไม่ตรง แปลว่าค่าซูมไม่ตรง ปรับแล้วตั้งใหม่
          const [{ result: innerWidth }] = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => window.innerWidth,
          });
          const actualZoom = innerWidth ? overrideWidth / innerWidth : zoom;
          if (Math.abs(actualZoom - zoom) > 0.01 && i < 3) {
            zoom = actualZoom;
            continue;
          }
          const measured = await contentHeight(send);
          if (measured <= viewportHeight + 1 || viewportHeight >= MAX_CSS_HEIGHT) {
            cssHeight = measured;
            break;
          }
          cssHeight = measured;
        }

        const captureHeight = Math.min(cssHeight, viewportHeight);
        if (cssHeight > MAX_CSS_HEIGHT) notes.push(t('pageTooLong', { px: MAX_CSS_HEIGHT.toLocaleString() }));

        // clip ของ captureScreenshot เป็นหน่วยหลังซูม (px ของหน้าเว็บ × ค่าซูม) จึงต้องคูณ zoom ทั้งตำแหน่งและขนาด
        // ไม่อย่างนั้นหน้าที่ซูม 110% จะขาดขอบขวาและด้านล่าง ภาพที่ได้จึงละเอียดเท่าที่เห็นบนจอ
        const clipWidth = Math.round(width * zoom);
        const clipHeight = Math.round(captureHeight * zoom);
        const total = Math.ceil(clipHeight / SEGMENT_HEIGHT);
        const segments = [];
        for (let y = 0; y < clipHeight; y += SEGMENT_HEIGHT) {
          if (total > 1) await setBadge(tabId, `${segments.length + 1}/${total}`, '#5B6877');
          const h = Math.min(SEGMENT_HEIGHT, clipHeight - y);
          const shot = await send('Page.captureScreenshot', {
            format: 'png',
            fromSurface: true,
            captureBeyondViewport: false,
            clip: { x: 0, y, width: clipWidth, height: h, scale: 1 },
          });
          segments.push(await base64ToBlob(shot.data));
        }
        return { segments, cssWidth: width, cssHeight: captureHeight };
      } finally {
        try {
          await send('Emulation.clearDeviceMetricsOverride');
        } catch (_) {
          /* ignore */
        }
        if (prepared) {
          try {
            await chrome.scripting.executeScript({ target: { tabId }, func: restorePage });
          } catch (_) {
            /* ignore */
          }
        }
      }
    });

    const record = makeRecord(tab, 'full', result.segments);
    record.cssWidth = result.cssWidth;
    record.cssHeight = result.cssHeight;
    record.notes = notes;
    return record;
  } finally {
    await progress.remove(tabId);
  }
}

// ---------- การ์ดความคืบหน้าในหน้าเว็บ ----------

const progress = {
  async ensure(tabId) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/progress-overlay.js'] });
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (labels) => window.__baProgress.setLabels(labels),
      args: [pick(PROGRESS_LABEL_KEYS)],
    });
  },
  async show(tabId, text, fraction = null, { reset = false } = {}) {
    try {
      await this.ensure(tabId);
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (t, f, r) => {
          if (r) window.__baProgress.reset();
          window.__baProgress.update(t, f);
        },
        args: [text, fraction, reset],
      });
    } catch (_) {
      /* หน้าที่ฉีดสคริปต์ไม่ได้ ใช้ badge อย่างเดียว */
    }
  },
  async remove(tabId) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => window.__baProgress?.remove(),
      });
    } catch (_) {
      /* ignore */
    }
  },
  /** แจ้งสั้นๆ ว่าเก็บรูปแล้ว (โหมดแคปหลายรูป) หายเองใน 2 วินาที */
  async saved(tabId, message) {
    try {
      await this.ensure(tabId);
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (m) => window.__baProgress.saved(m),
        args: [message],
      });
    } catch (_) {
      /* ignore */
    }
  },
  async error(tabId, message) {
    try {
      await this.ensure(tabId);
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (m) => window.__baProgress.error(m),
        args: [message],
      });
    } catch (_) {
      /* ignore */
    }
  },
};

// ---------- helpers ----------

async function withDebugger(tabId, fn) {
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (err) {
    throw new Error(t('attachFailed', { msg: err.message }));
  }
  try {
    return await fn((method, params) => chrome.debugger.sendCommand(target, method, params));
  } finally {
    try {
      await chrome.debugger.detach(target);
    } catch (_) {
      /* แท็บอาจถูกปิดไปแล้ว */
    }
  }
}

/** แคปส่วนที่มองเห็นแทนทั้งหน้า สำหรับหน้าที่ไม่มีอะไรให้เลื่อน */
async function captureStillPage(tab) {
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const record = makeRecord(tab, 'full', [await dataUrlToBlob(dataUrl)]);
  record.notes = [t('noteNoScroll')];
  return record;
}

/** ค่าซูมของแท็บ (1 = 100%) */
async function tabZoom(tabId) {
  try {
    return (await chrome.tabs.getZoom(tabId)) || 1;
  } catch (_) {
    return 1;
  }
}

async function contentHeight(send) {
  const metrics = await send('Page.getLayoutMetrics');
  const size = metrics.cssContentSize || metrics.contentSize;
  return Math.max(1, Math.ceil(size.height));
}

function makeRecord(tab, mode, segments) {
  const createdAt = Date.now();
  return {
    id: crypto.randomUUID(),
    createdAt,
    mode,
    url: tab.url,
    // ชื่อเริ่มต้น CrabCap_วันเวลา เก็บชื่อแท็บไว้ใน pageTitle (ลบชื่อจนว่างตอนเปลี่ยนชื่อ = กลับไปใช้ชื่อแท็บ)
    title: defaultTitle(createdAt),
    pageTitle: tab.title || '',
    renamed: false,
    segments,
    crop: null,
    notes: [],
  };
}

async function openResult(tab, record) {
  try {
    const { thumb, width, height } = await makeThumb(record);
    record.thumb = thumb;
    record.width = width;
    record.height = height;
  } catch (err) {
    console.warn('[CrabCap] could not build thumbnail', err);
  }
  await saveCapture(record);
  const batch = await getBatch();
  if (batch.on) {
    // โหมดแคปหลายรูป: เก็บไว้ก่อน ไม่เปิดหน้าแก้ไข
    batch.ids.push(record.id);
    await setBatch(batch);
    await progress.saved(tab.id, t('batchSavedText', { n: batch.ids.length }));
    return;
  }
  // ปิด "แคปแล้วเปิดหน้าแก้ไข": อยู่หน้าเดิม แจ้งว่าเก็บแล้ว
  if (!(await getSettings()).openEditor) {
    await progress.saved(tab.id, t('savedText'));
    return;
  }
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`result.html#${record.id}`),
    windowId: tab.windowId,
    index: tab.index + 1,
    openerTabId: tab.id,
  });
}

async function dataUrlToBlob(dataUrl) {
  return (await fetch(dataUrl)).blob();
}

function base64ToBlob(b64) {
  return dataUrlToBlob(`data:image/png;base64,${b64}`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function setBadge(tabId, text, color) {
  if (tabId == null) return;
  try {
    // ข้อความว่าง = ล้างค่าของแท็บนี้ กลับไปแสดงตัวเลขรวมของโหมดแคปหลายรูป
    await chrome.action.setBadgeText({ tabId, text: text || null });
    if (color) await chrome.action.setBadgeBackgroundColor({ tabId, color });
  } catch (_) {
    /* แท็บอาจถูกปิด */
  }
}

function showError(tabId, message) {
  console.warn('[CrabCap]', message);
  if (tabId == null) return;
  progress.error(tabId, message);
  setBadge(tabId, 'ERR', '#C2362B');
  chrome.action.setTitle({ tabId, title: `CrabCap: ${message}` }).catch(() => {});
  setTimeout(() => {
    setBadge(tabId, '');
    chrome.action.setTitle({ tabId, title: 'CrabCap' }).catch(() => {});
  }, 8000);
}
