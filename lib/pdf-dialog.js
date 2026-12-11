// หน้าต่างจัดลำดับหน้าก่อนรวมรูปที่เลือกเป็น PDF (ลากรูปย่อด้านซ้าย หรือเลือกเลขหน้า)

import { t } from './i18n.js';
import { icon } from './ui.js';

/**
 * @param {{ id: string, title: string, src: string, load?: () => Promise<Blob> }[]} items รูปตามลำดับเริ่มต้น
 *   src = รูปย่อไว้แสดงระหว่างรอ, load = ภาพจริงที่จะเข้า PDF (ไม่มีทั้งคู่ = ซ่อนภาพ)
 * @returns {Promise<string[] | null>} id ตามลำดับหน้า หรือ null ถ้ายกเลิก
 */
export function askPdfOrder(items) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pdf-dialog';
  dialog.setAttribute('aria-labelledby', 'pdf-dialog-title');
  dialog.innerHTML = `
    <h2 id="pdf-dialog-title"></h2>
    <p class="hint"></p>
    <div class="body">
      <ol class="thumbs"></ol>
      <ol class="pages"></ol>
    </div>
    <div class="actions">
      <button class="btn ghost" type="button" data-act="cancel"></button>
      <button class="btn primary" type="button" data-act="create"></button>
    </div>`;
  dialog.querySelector('h2').textContent = t('pdfOrderTitle');
  dialog.querySelector('.hint').textContent = t('pdfOrderHint');
  dialog.querySelector('[data-act="cancel"]').textContent = t('cancel');
  const list = dialog.querySelector('.pages');
  const side = dialog.querySelector('.thumbs');
  const create = dialog.querySelector('[data-act="create"]');
  create.autofocus = true; // ไม่งั้นช่องเลขหน้าแรกจะถูกโฟกัสเองตอนเปิด

  const order = [...items];
  let dragged = null;
  let current = items[0]; // หน้าที่กำลังดูอยู่ (ตีกรอบในแถบซ้าย)

  const move = (item, to) => {
    order.splice(order.indexOf(item), 1);
    order.splice(to, 0, item);
    draw();
  };

  // กดรูปย่อแล้วค้างกรอบไว้ที่หน้านั้น จนกว่าจะเลื่อนดูเอง (หน้าท้ายๆ เลื่อนขึ้นบนสุดไม่ได้)
  let pinned = false;
  for (const type of ['wheel', 'pointerdown', 'keydown']) {
    list.addEventListener(type, () => (pinned = false), { passive: true });
  }
  list.addEventListener('scroll', () => {
    // เลื่อนรายการแล้วปิดเมนู ไม่ให้ลอยค้างผิดที่
    list.querySelector('.page-menu:popover-open')?.hidePopover();
    if (pinned) return;
    const box = list.getBoundingClientRect();
    const seen = order.find((item) => tiles.get(item).getBoundingClientRect().bottom > box.top + box.height / 3);
    if (seen) mark(seen);
  });

  function mark(item) {
    current = item;
    for (const [one, thumb] of thumbs) {
      const button = thumb.firstElementChild;
      button.setAttribute('aria-current', String(one === item));
      if (one === item) button.scrollIntoView({ block: 'nearest' });
    }
  }

  function show(item) {
    pinned = true;
    tiles.get(item).scrollIntoView({ block: 'start' });
    mark(item);
  }

  // ---------- แถบรูปย่อด้านซ้าย: กดเพื่อไปหน้านั้น ลากเพื่อสลับ ----------
  const thumbs = new Map(items.map((item) => [item, thumbnail(item)]));

  function thumbnail(item) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.draggable = true;
    button.title = item.title;
    const frame = document.createElement('span');
    frame.className = 'frame';
    if (item.src || item.load) {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      if (item.src) img.src = item.src;
      frame.append(img);
    } else {
      frame.innerHTML = icon('image');
    }
    const num = document.createElement('span');
    num.className = 'num';
    button.append(frame, num);
    button.addEventListener('click', () => show(item));
    // คีย์บอร์ด: ลูกศรไปหน้าถัดไป, Alt+ลูกศรย้ายหน้า
    button.addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const to = order.indexOf(item) + step;
      if (to < 0 || to >= order.length) return;
      const target = e.altKey ? item : order[to];
      if (e.altKey) move(item, to);
      show(target);
      thumbs.get(target).firstElementChild.focus();
    });
    button.addEventListener('dragstart', (e) => {
      dragged = item;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.id);
      li.classList.add('dragging');
    });
    button.addEventListener('dragend', () => {
      dragged = null;
      li.classList.remove('dragging');
      dropLine(null);
    });
    li.append(button);
    return li;
  }

  /** ตำแหน่งแทรก (0..จำนวนหน้า) ตามความสูงของเมาส์ */
  const slotAt = (y) => {
    const at = order.findIndex((item) => {
      const r = thumbs.get(item).getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return at < 0 ? order.length : at;
  };

  function dropLine(slot) {
    order.forEach((item, i) => {
      thumbs.get(item).classList.toggle('drop-before', slot === i);
      thumbs.get(item).classList.toggle('drop-after', slot === order.length && i === order.length - 1);
    });
  }

  side.addEventListener('dragover', (e) => {
    if (!dragged) return;
    e.preventDefault();
    dropLine(slotAt(e.clientY));
  });
  side.addEventListener('dragleave', (e) => {
    if (!side.contains(e.relatedTarget)) dropLine(null);
  });
  side.addEventListener('drop', (e) => {
    if (!dragged) return;
    e.preventDefault();
    const moved = dragged;
    dragged = null;
    dropLine(null);
    thumbs.get(moved).classList.remove('dragging');
    const slot = slotAt(e.clientY);
    move(moved, slot > order.indexOf(moved) ? slot - 1 : slot);
    show(moved);
  });

  // สร้างการ์ดของแต่ละรูปครั้งเดียว สลับลำดับด้วยการย้ายการ์ด ภาพที่โหลดแล้วจะไม่หาย
  const tiles = new Map(items.map((item) => [item, tile(item)]));

  function tile(item) {
    const li = document.createElement('li');
    li.dataset.id = item.id;

    // เมนูเลือกเลขหน้าของแอปเอง (เมนูของระบบแต่งสีไม่ได้) ใช้ popover จึงไม่โดนกรอบเลื่อนตัด
    const page = document.createElement('button');
    page.type = 'button';
    page.className = 'page-btn';
    page.setAttribute('aria-haspopup', 'menu');
    page.innerHTML = `<span></span>${icon('chevron')}`;

    const menu = document.createElement('div');
    menu.className = 'page-menu pop-menu';
    menu.id = `pdf-page-menu-${items.indexOf(item)}`;
    menu.popover = 'auto';
    menu.setAttribute('role', 'menu');
    page.setAttribute('popovertarget', menu.id);

    menu.addEventListener('beforetoggle', (e) => {
      if (e.newState !== 'open') return;
      const at = order.indexOf(item);
      menu.replaceChildren(
        ...order.map((_, n) => {
          const option = document.createElement('button');
          option.type = 'button';
          option.setAttribute('role', 'menuitemradio');
          option.setAttribute('aria-checked', String(n === at));
          option.innerHTML = `<span>${t('pdfPage', { n: n + 1 })}</span>${icon('check')}`;
          option.addEventListener('click', () => {
            menu.hidePopover();
            move(item, n);
            li.scrollIntoView({ block: 'nearest' });
            page.focus();
          });
          return option;
        }),
      );
      const r = page.getBoundingClientRect();
      menu.style.left = `${r.left}px`;
      menu.style.top = `${r.bottom + 6}px`;
    });
    menu.addEventListener('toggle', (e) => {
      if (e.newState !== 'open') return;
      // ล้นขอบล่างจอ: เปิดขึ้นด้านบนแทน
      const r = page.getBoundingClientRect();
      if (menu.getBoundingClientRect().bottom > innerHeight - 8) menu.style.top = `${Math.max(8, r.top - 6 - menu.offsetHeight)}px`;
      menu.querySelector('[aria-checked="true"]')?.focus();
    });
    menu.addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const options = [...menu.children];
      options[(options.indexOf(document.activeElement) + step + options.length) % options.length].focus();
    });

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = item.title;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.setAttribute('aria-label', t('pdfRemove'));
    remove.title = t('pdfRemove');
    remove.innerHTML = icon('clear');
    remove.addEventListener('click', () => {
      const at = order.indexOf(item);
      order.splice(at, 1);
      if (current === item) current = order[Math.min(at, order.length - 1)];
      draw();
    });

    const pick = document.createElement('span');
    pick.className = 'page-pick';
    pick.append(page, menu);

    const head = document.createElement('div');
    head.className = 'head';
    head.append(pick, name, remove);

    // ภาพกว้างเต็มการ์ด ภาพยาวเลื่อนดูในกรอบได้
    const art = document.createElement('div');
    art.className = 'art';
    if (item.src || item.load) {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      if (item.src) img.src = item.src;
      art.append(img);
    } else {
      art.innerHTML = icon('image');
    }

    li.append(head, art);
    return li;
  }

  function draw() {
    const kept = [list.scrollTop, side.scrollTop];
    list.replaceChildren(
      ...order.map((item, i) => {
        const li = tiles.get(item);
        const page = li.querySelector('.page-btn');
        page.querySelector('span').textContent = t('pdfPage', { n: i + 1 });
        page.setAttribute('aria-label', `${t('pdfPosition', { title: item.title })}: ${i + 1}`);
        return li;
      }),
    );
    side.replaceChildren(
      ...order.map((item, i) => {
        const li = thumbs.get(item);
        li.querySelector('.num').textContent = i + 1;
        li.firstElementChild.setAttribute('aria-label', `${t('pdfPage', { n: i + 1 })}: ${item.title}`);
        return li;
      }),
    );
    [list.scrollTop, side.scrollTop] = kept;
    if (current) mark(current);
    create.textContent = t('pdfCreate', { n: order.length });
    create.disabled = !order.length;
  }
  draw();

  // โหลดภาพจริงทีละรูปหลังเปิดหน้าต่าง
  const urls = [];
  let closed = false;
  const loadPreviews = async () => {
    for (const item of items) {
      if (closed) return;
      if (!item.load) continue;
      try {
        const url = URL.createObjectURL(await item.load());
        if (closed) {
          URL.revokeObjectURL(url);
          return;
        }
        urls.push(url);
        tiles.get(item).querySelector('img').src = url;
        thumbs.get(item).querySelector('img').src = url;
      } catch (err) {
        console.warn('[CrabCap] preview failed', item.id, err); // ใช้รูปย่อต่อไป
      }
    }
  };

  return new Promise((resolve) => {
    let result = null;
    dialog.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'create') result = order.map((x) => x.id);
      if (act) dialog.close();
    });
    // Esc ปิดเองโดย <dialog>
    dialog.addEventListener('close', () => {
      closed = true;
      urls.forEach((url) => URL.revokeObjectURL(url));
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    loadPreviews();
  });
}
