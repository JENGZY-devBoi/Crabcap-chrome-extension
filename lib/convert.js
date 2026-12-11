// แปลงภาพ PNG ที่ประกอบแล้วเป็น JPG / WebP ตอนดาวน์โหลด

const FORMATS = {
  jpg: { type: 'image/jpeg', quality: 0.92, maxSide: 65535 },
  webp: { type: 'image/webp', quality: 0.92, maxSide: 16383 }, // เพดานของไฟล์ WebP
};

/** แปลงทีละภาพ ภาพที่ยาวเกินเพดานของชนิดไฟล์จะถูกแบ่งเป็นหลายไฟล์ */
export async function convertImages(blobs, format) {
  if (format === 'png') return blobs;
  const { type, quality, maxSide } = FORMATS[format];
  const out = [];
  for (const blob of blobs) {
    const bitmap = await createImageBitmap(blob);
    for (let top = 0; top < bitmap.height; top += maxSide) {
      const height = Math.min(maxSide, bitmap.height - top);
      const canvas = new OffscreenCanvas(bitmap.width, height);
      const ctx = canvas.getContext('2d');
      if (format === 'jpg') {
        // JPG ไม่มีความโปร่งใส: รองพื้นขาว ไม่ให้ส่วนโปร่งกลายเป็นสีดำ
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, height);
      }
      ctx.drawImage(bitmap, 0, top, bitmap.width, height, 0, 0, bitmap.width, height);
      out.push(await canvas.convertToBlob({ type, quality }));
    }
    bitmap.close();
  }
  return out;
}
