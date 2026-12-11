// ปฏิทินเลือกวันของแอปเอง (ปฏิทินของระบบแต่งสีไม่ได้) เปิดเป็น popover ใต้ปุ่ม

import { t, locale } from './i18n.js';
import { icon } from './ui.js';

const WIDTH = 272;

/** วันที่ตามเวลาเครื่องแบบ YYYY-MM-DD */
export function localDay(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** เลขปีตามภาษา (ไทย = พ.ศ.) ไม่มีคำนำหน้า */
const yearText = (year) =>
  new Intl.DateTimeFormat(locale(), { year: 'numeric' }).formatToParts(new Date(year, 6, 1)).find((p) => p.type === 'year').value;

const monthText = (month, style) => new Date(2023, month, 1).toLocaleDateString(locale(), { month: style });

const parseDay = (value) => {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/**
 * @param {object} o
 * @param {HTMLButtonElement} o.button ปุ่มที่กดเปิดปฏิทิน
 * @param {() => string} o.getValue วันที่เลือกอยู่ ('' = ทุกวัน)
 * @param {(day: string) => void} o.onPick
 * @param {() => Set<string>} o.getMarked วันที่มีภาพ (ขึ้นจุดใต้ตัวเลข)
 */
export function setupCalendar({ button, getValue, onPick, getMarked }) {
  const pop = document.createElement('div');
  pop.className = 'cal-pop';
  pop.id = 'date-calendar';
  pop.popover = 'auto';
  pop.setAttribute('role', 'dialog');
  pop.innerHTML = `
    <div class="cal-head">
      <button type="button" class="cal-nav prev" data-step="-1">${icon('chevron')}</button>
      <span class="cal-title" aria-live="polite">
        <button type="button" data-view="months"></button>
        <button type="button" data-view="years"></button>
      </span>
      <button type="button" class="cal-nav next" data-step="1">${icon('chevron')}</button>
    </div>
    <div class="cal-week" aria-hidden="true"></div>
    <div class="cal-days"></div>
    <div class="cal-picks"></div>
    <div class="cal-foot">
      <button type="button" data-act="all"></button>
      <button type="button" data-act="today"></button>
    </div>`;
  document.body.append(pop);
  button.setAttribute('popovertarget', pop.id);
  button.setAttribute('aria-haspopup', 'dialog');

  const monthButton = pop.querySelector('[data-view="months"]');
  const yearButton = pop.querySelector('[data-view="years"]');
  const picks = pop.querySelector('.cal-picks');
  const week = pop.querySelector('.cal-week');
  const days = pop.querySelector('.cal-days');
  const next = pop.querySelector('.next');
  let cursor = new Date(); // วันที่คีย์บอร์ดอยู่ และกำหนดเดือนที่แสดง
  let view = 'days'; // days | months | years

  /** หน้าละ 12 ปี หน้าล่าสุดจบที่ปีนี้ */
  const firstYear = () => {
    const now = new Date().getFullYear();
    return now - 12 * (Math.floor((now - cursor.getFullYear()) / 12) + 1) + 1;
  };

  /** ตารางเลือกเดือน หรือปี */
  function drawPicks() {
    const now = new Date();
    const start = firstYear();
    picks.replaceChildren(
      ...Array.from({ length: 12 }, (_, i) => {
        const cell = document.createElement('button');
        cell.type = 'button';
        if (view === 'months') {
          cell.dataset.month = i;
          cell.textContent = monthText(i, 'short');
          cell.disabled = new Date(cursor.getFullYear(), i, 1) > now;
          cell.setAttribute('aria-pressed', String(i === cursor.getMonth()));
        } else {
          cell.dataset.year = start + i;
          cell.textContent = yearText(start + i);
          cell.setAttribute('aria-pressed', String(start + i === cursor.getFullYear()));
        }
        return cell;
      }),
    );
  }

  function draw() {
    const today = localDay(Date.now());
    const value = getValue();
    const marked = getMarked();
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const start = firstYear();
    monthButton.textContent = monthText(month, 'long');
    monthButton.hidden = view !== 'days';
    yearButton.textContent = view === 'years' ? `${yearText(start)} – ${yearText(start + 11)}` : yearText(year);
    yearButton.disabled = view === 'years';
    const thisYear = new Date().getFullYear();
    next.disabled = {
      days: localDay(new Date(year, month + 1, 1)) > today,
      months: year >= thisYear,
      years: start + 11 >= thisYear,
    }[view];
    week.hidden = days.hidden = view !== 'days';
    picks.hidden = view === 'days';
    pop.setAttribute('aria-label', t('pickDate'));
    pop.querySelector('.prev').setAttribute('aria-label', t(view === 'days' ? 'prevMonth' : 'prevPage'));
    next.setAttribute('aria-label', t(view === 'days' ? 'nextMonth' : 'nextPage'));
    pop.querySelector('[data-act="all"]').textContent = t('clearDate');
    pop.querySelector('[data-act="today"]').textContent = t('today');

    if (view !== 'days') {
      drawPicks();
      return;
    }

    week.replaceChildren(
      ...Array.from({ length: 7 }, (_, i) => {
        const span = document.createElement('span');
        span.textContent = new Date(2023, 0, 1 + i).toLocaleDateString(locale(), { weekday: 'narrow' }); // 1 ม.ค. 2023 = วันอาทิตย์
        return span;
      }),
    );

    const lead = new Date(year, month, 1).getDay();
    days.replaceChildren(
      ...Array.from({ length: 42 }, (_, i) => {
        const date = new Date(year, month, 1 - lead + i);
        const key = localDay(date);
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.dataset.day = key;
        cell.textContent = date.getDate();
        cell.disabled = key > today;
        cell.tabIndex = key === localDay(cursor) ? 0 : -1;
        cell.classList.toggle('other', date.getMonth() !== month);
        cell.classList.toggle('today', key === today);
        cell.classList.toggle('has', marked.has(key));
        cell.setAttribute('aria-pressed', String(key === value));
        cell.setAttribute('aria-label', date.toLocaleDateString(locale(), { dateStyle: 'long' }));
        return cell;
      }),
    );
  }

  const focusCursor = () =>
    (view === 'days' ? days.querySelector(`[data-day="${localDay(cursor)}"]`) : picks.querySelector('[aria-pressed="true"]'))?.focus();

  /** ไปเดือน/ปีอื่น โดยไม่เลยวันนี้ และไม่ล้นวันสุดท้ายของเดือน */
  const goTo = (year, month) => {
    const to = new Date(year, month, Math.min(cursor.getDate(), new Date(year, month + 1, 0).getDate()));
    cursor = to > new Date() ? new Date() : to;
  };

  /** ปุ่มลูกศรหัวปฏิทิน: ทีละเดือน / ทีละปี / ทีละ 12 ปี ตามหน้าที่ดูอยู่ */
  const turn = (step) => {
    if (view === 'days') goTo(cursor.getFullYear(), cursor.getMonth() + step);
    else goTo(cursor.getFullYear() + step * (view === 'months' ? 1 : 12), cursor.getMonth());
    draw();
  };

  const show = (name) => {
    view = name;
    draw();
    focusCursor();
  };

  const pick = (value) => {
    pop.hidePopover();
    onPick(value);
    button.focus();
  };

  pop.addEventListener('click', (e) => {
    const target = e.target.closest('button');
    if (!target) return;
    const { step, day, view: to, month, year, act } = target.dataset;
    if (step) turn(Number(step));
    else if (day) pick(day);
    else if (to) show(to === view ? 'days' : to); // กดซ้ำ = กลับ
    else if (month) {
      goTo(cursor.getFullYear(), Number(month));
      show('days');
    } else if (year) {
      goTo(Number(year), cursor.getMonth());
      show('months');
    } else pick(act === 'today' ? localDay(Date.now()) : '');
  });

  picks.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    if (!step) return;
    e.preventDefault();
    const cells = [...picks.children];
    const to = cells[cells.indexOf(document.activeElement) + step];
    if (to && !to.disabled) to.focus();
  });

  days.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) {
      const to = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + step);
      if (localDay(to) <= localDay(Date.now())) {
        cursor = to;
        draw();
        focusCursor();
      }
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      turn(e.key === 'PageUp' ? -1 : 1);
      focusCursor();
    } else {
      return;
    }
    e.preventDefault();
  });

  pop.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return;
    cursor = getValue() ? parseDay(getValue()) : new Date();
    view = 'days';
    draw();
    const r = button.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.left, document.documentElement.clientWidth - WIDTH - 8))}px`;
    pop.style.top = `${r.bottom + 6}px`;
  });
  pop.addEventListener('toggle', (e) => {
    if (e.newState === 'open') focusCursor();
  });
  // หน้าเลื่อนหรือย่อขยาย ปฏิทินจะลอยผิดที่ จึงปิด
  for (const type of ['scroll', 'resize']) {
    addEventListener(type, () => pop.matches(':popover-open') && pop.hidePopover(), { passive: true });
  }
}
