// Overlay สำหรับเลือกพื้นที่ (ลาก) หรือ element (คลิก) ตาม window.__baSelectMode, Esc เพื่อยกเลิก
// พื้นที่: ลากเสร็จแล้วยังไม่แคปทันที: ปรับกรอบต่อได้ (ลากขอบ/มุม = ปรับขนาด, ลากในกรอบ = ย้าย, ลากข้างนอก = เลือกใหม่)
// แล้วกด "แคป" / Enter / ดับเบิลคลิกในกรอบ เพื่อแคป
// ใช้ Shadow DOM เพื่อไม่ให้ CSS ของหน้าเว็บกระทบ overlay และกลับกัน
(() => {
  if (window.__baSelectActive) return;
  window.__baSelectActive = true;

  const DRAG_THRESHOLD = 5;
  const EDGE = 8; // ระยะจากขอบกรอบที่นับว่าจับขอบ (px)
  const MIN_SIZE = 4;
  const pickElement = window.__baSelectMode === 'element'; // false = ลากเลือกพื้นที่
  const text = { adjust: '', capture: 'Capture', cancel: 'Cancel', ...(window.__baSelectText || {}) };

  const host = document.createElement('div');
  host.style.cssText = `position:fixed;inset:0;z-index:2147483647;cursor:${pickElement ? 'pointer' : 'crosshair'};`;
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .frame {
        position: fixed; pointer-events: none; display: none;
        border: 2px solid #FF7A3D; border-radius: 2px;
        box-shadow: 0 0 0 100vmax rgba(16, 24, 33, 0.38);
      }
      .frame.element { border-style: dashed; }
      .size {
        position: absolute; right: -2px; bottom: calc(100% + 6px);
        background: #1C2733; color: #fff; font: 500 12px/1 system-ui, sans-serif;
        padding: 5px 7px; border-radius: 4px; white-space: nowrap;
      }
      .handle {
        position: absolute; width: 8px; height: 8px; display: none;
        background: #fff; border: 2px solid #FF7A3D; box-sizing: border-box;
        transform: translate(-50%, -50%);
      }
      .frame.adjust .handle { display: block; }
      .bar {
        position: fixed; display: none; gap: 6px; padding: 5px;
        background: #1C2733; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.3);
        font: 500 13px/1 "IBM Plex Sans Thai", "Noto Sans Thai", "Leelawadee UI", system-ui, sans-serif;
        cursor: default;
      }
      .bar.show { display: flex; }
      .bar button {
        font: inherit; height: 30px; padding: 0 14px; border-radius: 4px; cursor: pointer;
        border: 1px solid #3A4757; background: transparent; color: #F4F6F8;
      }
      .bar button:hover { background: rgba(255,255,255,.08); }
      .bar button.ok { background: #FF7A3D; border-color: #FF7A3D; color: #1C2733; font-weight: 600; }
      .bar button.ok:hover { background: #FF8F5C; }
      .hint {
        position: fixed; top: 16px; left: 50%; transform: translateX(-50%);
        background: rgba(28, 39, 51, 0.62); color: #F4F6F8; pointer-events: none;
        -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
        font: 13px/1.4 "IBM Plex Sans Thai", "Noto Sans Thai", "Leelawadee UI", system-ui, sans-serif;
        padding: 7px 12px; border-radius: 8px;
        transition: opacity 0.25s;
      }
      /* อ่านแล้วค่อยจางลง และหายไปเลยเมื่อเมาส์เข้าใกล้ ไม่บังส่วนบนของหน้า */
      .hint.dim { opacity: 0.45; }
      .hint.away { opacity: 0; }
      .hint kbd {
        font: inherit; font-size: 12px; padding: 1px 6px; margin: 0 2px;
        border: 1px solid #5B6877; border-radius: 4px;
      }
    </style>
    <div class="frame"><span class="size"></span></div>
    <div class="bar"><button type="button" class="cancel"></button><button type="button" class="ok"></button></div>
    <div class="hint"></div>
  `;
  const frame = shadow.querySelector('.frame');
  const sizeLabel = shadow.querySelector('.size');
  const hint = shadow.querySelector('.hint');
  const bar = shadow.querySelector('.bar');
  const okBtn = bar.querySelector('.ok');
  const cancelBtn = bar.querySelector('.cancel');
  okBtn.textContent = text.capture;
  cancelBtn.textContent = text.cancel;
  // จุดจับ 8 จุด: มุม 4 + กลางขอบ 4 (ตำแหน่งเป็น % ของกรอบ)
  for (const [x, y] of [[0, 0], [50, 0], [100, 0], [100, 50], [100, 100], [50, 100], [0, 100], [0, 50]]) {
    const h = document.createElement('span');
    h.className = 'handle';
    h.style.left = `${x}%`;
    h.style.top = `${y}%`;
    frame.append(h);
  }
  // ข้อความตามภาษาที่เลือก background ตั้งไว้ใน window.__baSelectHint ก่อนฉีดไฟล์นี้
  hint.innerHTML =
    window.__baSelectHint ||
    (pickElement ? 'Click an element to capture it <kbd>Esc</kbd> cancel' : 'Drag to select an area <kbd>Esc</kbd> cancel');

  setTimeout(() => hint.classList.add('dim'), 2500);
  /** เมาส์อยู่ใกล้แถบคำแนะนำ: ซ่อนแถบไว้ก่อน */
  function hintAway(x, y) {
    const r = hint.getBoundingClientRect();
    const near = x > r.left - 40 && x < r.right + 40 && y < r.bottom + 40;
    hint.classList.toggle('away', near);
  }

  let start = null;
  let dragging = false;
  let hovered = null;
  let lastPoint = { x: 0, y: 0 };
  // ขั้นปรับกรอบ: rect = กรอบที่เลือกไว้, action = กำลังทำอะไรระหว่างลาก
  let rect = null;
  let action = null; // { kind: 'new' | 'move' | 'resize', edges, from: rect เดิม }

  function elementAt(x, y) {
    host.style.pointerEvents = 'none';
    const el = document.elementFromPoint(x, y);
    host.style.pointerEvents = '';
    return el && el !== document.documentElement && el !== document.body ? el : null;
  }

  function showFrame(r, isElement) {
    frame.style.display = 'block';
    frame.classList.toggle('element', isElement);
    frame.style.left = `${r.x}px`;
    frame.style.top = `${r.y}px`;
    frame.style.width = `${r.width}px`;
    frame.style.height = `${r.height}px`;
    sizeLabel.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}`;
    sizeLabel.style.bottom = r.y < 30 ? 'auto' : '';
    sizeLabel.style.top = r.y < 30 ? 'calc(100% + 6px)' : '';
  }

  function dragRect(a, b) {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(a.x - b.x),
      height: Math.abs(a.y - b.y),
    };
  }

  function clampToViewport(r) {
    const x = Math.max(0, r.x);
    const y = Math.max(0, r.y);
    return {
      x,
      y,
      width: Math.min(window.innerWidth, r.x + r.width) - x,
      height: Math.min(window.innerHeight, r.y + r.height) - y,
    };
  }

  function updateHover(x, y) {
    hovered = elementAt(x, y);
    if (hovered) showFrame(hovered.getBoundingClientRect(), true);
    else frame.style.display = 'none';
  }

  // ---------- ขั้นปรับกรอบ ----------

  function enterAdjust(r) {
    rect = r;
    hovered = null;
    frame.classList.add('adjust');
    showFrame(rect, false);
    placeBar();
    hint.innerHTML = text.adjust;
    hint.style.display = text.adjust ? '' : 'none';
  }

  /** แถบปุ่มใต้กรอบชิดขวา ถ้าไม่มีที่ให้ขึ้นไปไว้เหนือกรอบ หรือในกรอบ */
  function placeBar() {
    bar.classList.add('show');
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    let top = rect.y + rect.height + 8;
    if (top + bh > window.innerHeight - 4) top = rect.y - bh - 8;
    if (top < 4) top = rect.y + rect.height - bh - 8;
    const left = Math.min(window.innerWidth - bw - 4, Math.max(4, rect.x + rect.width - bw));
    bar.style.left = `${left}px`;
    bar.style.top = `${top}px`;
  }

  /** ตำแหน่งเมาส์อยู่ตรงไหนของกรอบ: ขอบที่จับ (เช่น 'tl', 'r'), 'inside' หรือ null = ข้างนอก */
  function hitTest(x, y) {
    const l = rect.x;
    const t = rect.y;
    const r = rect.x + rect.width;
    const b = rect.y + rect.height;
    if (x < l - EDGE || x > r + EDGE || y < t - EDGE || y > b + EDGE) return null;
    let edges = '';
    if (Math.abs(y - t) <= EDGE) edges += 't';
    else if (Math.abs(y - b) <= EDGE) edges += 'b';
    if (Math.abs(x - l) <= EDGE) edges += 'l';
    else if (Math.abs(x - r) <= EDGE) edges += 'r';
    if (edges) return edges;
    return x > l && x < r && y > t && y < b ? 'inside' : null;
  }

  const CURSOR = { t: 'ns-resize', b: 'ns-resize', l: 'ew-resize', r: 'ew-resize', tl: 'nwse-resize', br: 'nwse-resize', tr: 'nesw-resize', bl: 'nesw-resize', inside: 'move' };

  function adjustTo(x, y) {
    const dx = x - start.x;
    const dy = y - start.y;
    const f = action.from;
    if (action.kind === 'new') {
      rect = clampToViewport(dragRect(start, { x, y }));
    } else if (action.kind === 'move') {
      rect = {
        ...f,
        x: Math.min(window.innerWidth - f.width, Math.max(0, f.x + dx)),
        y: Math.min(window.innerHeight - f.height, Math.max(0, f.y + dy)),
      };
    } else {
      let l = f.x;
      let t = f.y;
      let r = f.x + f.width;
      let b = f.y + f.height;
      if (action.edges.includes('l')) l += dx;
      if (action.edges.includes('r')) r += dx;
      if (action.edges.includes('t')) t += dy;
      if (action.edges.includes('b')) b += dy;
      // ลากเลยขอบฝั่งตรงข้ามได้ (กรอบพลิกด้าน)
      rect = clampToViewport(dragRect({ x: l, y: t }, { x: r, y: b }));
    }
    showFrame(rect, false);
  }

  function inBar(e) {
    return e.composedPath().includes(bar);
  }

  async function confirm() {
    if (!rect || rect.width < MIN_SIZE || rect.height < MIN_SIZE) return;
    const r = rect;
    await cleanup();
    chrome.runtime.sendMessage({ type: 'selection', kind: 'region', rect: r, innerWidth: window.innerWidth });
  }

  // ---------- เมาส์และคีย์บอร์ด ----------

  function onMove(e) {
    lastPoint = { x: e.clientX, y: e.clientY };
    hintAway(e.clientX, e.clientY);
    if (rect) {
      if (action && start) {
        if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_THRESHOLD / 2) {
          dragging = true;
          bar.classList.remove('show');
        }
        if (dragging) adjustTo(e.clientX, e.clientY);
        return;
      }
      host.style.cursor = inBar(e) ? 'default' : CURSOR[hitTest(e.clientX, e.clientY)] || 'crosshair';
      return;
    }
    if (pickElement) {
      updateHover(e.clientX, e.clientY);
      return;
    }
    if (start) {
      const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (dist > DRAG_THRESHOLD) dragging = true;
      if (dragging) {
        hint.style.display = 'none';
        showFrame(dragRect(start, lastPoint), false);
        return;
      }
    }
  }

  function onDown(e) {
    if (e.button !== 0 || inBar(e)) return;
    e.preventDefault();
    start = { x: e.clientX, y: e.clientY };
    dragging = false;
    if (rect) {
      const hit = hitTest(e.clientX, e.clientY);
      action = {
        kind: hit === 'inside' ? 'move' : hit ? 'resize' : 'new',
        edges: hit && hit !== 'inside' ? hit : '',
        from: rect,
      };
    }
  }

  async function onUp(e) {
    if (e.button !== 0 || !start) return;
    if (inBar(e)) return;
    e.preventDefault();
    if (rect) {
      const wasDragging = dragging;
      start = null;
      action = null;
      dragging = false;
      // ลากข้างนอกสั้นเกินไป (คลิกเฉยๆ) = คงกรอบเดิมไว้
      if (wasDragging && (rect.width < MIN_SIZE || rect.height < MIN_SIZE)) rect = { ...rect, width: Math.max(rect.width, MIN_SIZE), height: Math.max(rect.height, MIN_SIZE) };
      showFrame(rect, false);
      placeBar();
      return;
    }
    if (dragging) {
      const r = clampToViewport(dragRect(start, { x: e.clientX, y: e.clientY }));
      start = null;
      dragging = false;
      if (r.width < MIN_SIZE || r.height < MIN_SIZE) {
        frame.style.display = 'none';
        hint.style.display = '';
        return;
      }
      enterAdjust(r);
    } else if (hovered) {
      start = null;
      hovered.setAttribute('data-ba-capture-target', '');
      await cleanup();
      chrome.runtime.sendMessage({ type: 'selection', kind: 'element' });
    } else {
      start = null;
    }
  }

  function onDblClick(e) {
    if (rect && !inBar(e) && hitTest(e.clientX, e.clientY) === 'inside') {
      e.preventDefault();
      confirm();
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
    } else if (e.key === 'Enter' && rect) {
      e.preventDefault();
      e.stopPropagation();
      confirm();
    }
  }

  // เลื่อนหน้าได้ระหว่างเลือก และกรอบต้องตามตำแหน่ง element ใหม่ (กรอบที่ลากไว้อยู่กับจอ ไม่เลื่อนตาม)
  function onScroll() {
    if (pickElement) updateHover(lastPoint.x, lastPoint.y);
  }

  okBtn.addEventListener('click', confirm);
  cancelBtn.addEventListener('click', () => cleanup());

  async function cleanup() {
    host.removeEventListener('mousemove', onMove, true);
    host.removeEventListener('mousedown', onDown, true);
    host.removeEventListener('mouseup', onUp, true);
    host.removeEventListener('dblclick', onDblClick, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    host.remove();
    window.__baSelectActive = false;
    // รอให้ overlay หายไปจากจอจริงก่อนแคป ไม่อย่างนั้นกรอบจะติดไปในภาพ
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }

  host.addEventListener('mousemove', onMove, true);
  host.addEventListener('mousedown', onDown, true);
  host.addEventListener('mouseup', onUp, true);
  host.addEventListener('dblclick', onDblClick, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  document.documentElement.appendChild(host);
})();
