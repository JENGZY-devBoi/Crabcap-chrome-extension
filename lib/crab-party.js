// ปูกระจัดกระจายรอบหน้าว่าง (หน้าประวัติและแผง Crabtab) ตำแหน่งและท่าอยู่ใน styles/crab-party.css (.crab-1 ถึง .crab-9)
export const CRAB_PARTY = `<span class="crab-party" aria-hidden="true">${Array.from(
  { length: 9 },
  (_, i) => `<span class="crab-${i + 1}"><img src="icons/mascot.svg" alt="" draggable="false"></span>`,
).join('')}</span>`;
