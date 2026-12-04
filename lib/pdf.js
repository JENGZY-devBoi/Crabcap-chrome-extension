// สร้างไฟล์ PDF จากภาพ (หน้าเท่าภาพ) โดยไม่ใช้ไลบรารี
// เก็บพิกเซลแบบไม่ลดคุณภาพ: RGB บีบอัดด้วย deflate (FlateDecode) ตัวหนังสือในภาพจึงคมเท่า PNG
//
// - 1 pixel ของภาพ = 0.75 pt (96 dpi) ขนาดแต่ละแถบและแต่ละหน้าจึงเป็นเลขลงตัว ไม่เกิดเส้นรอยต่อจางๆ ระหว่างแถบ
// - ภาพถูกหั่นเป็นแถบสูง SLICE_PX แล้ววางต่อกันในหน้าเดียว (ใช้หน่วยความจำทีละแถบ ภาพยาวมากก็ไม่ค้าง)
// - หน้า PDF สูงได้ไม่เกิน 14,400 pt ตามมาตรฐาน ภาพที่ยาวกว่านั้นต่อขึ้นหน้าใหม่

const PT_PER_PX = 0.75;
const SLICE_PX = 1920; // = 1,440 pt
const SLICES_PER_PAGE = 10; // 10 แถบ = 14,400 pt พอดีเพดานความสูงหน้า

const enc = new TextEncoder();

/**
 * @param {Blob[]} blobs ภาพตามลำดับ (ภาพที่แบ่งเป็นหลายไฟล์ก็ต่อกันไปทีละหน้า)
 * @returns {Promise<Blob>}
 */
export async function imagesToPdf(blobs) {
  const out = [];
  let size = 0;
  const offsets = []; // offsets[id] = ตำแหน่งไบต์ของ object
  const write = (part) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    out.push(bytes);
    size += bytes.byteLength;
  };
  const writeObj = (id, dict, stream) => {
    offsets[id] = size;
    if (stream) {
      write(`${id} 0 obj\n${dict.replace(/>>$/, `/Length ${stream.byteLength} >>`)}\nstream\n`);
      write(stream);
      write('\nendstream\nendobj\n');
    } else {
      write(`${id} 0 obj\n${dict}\nendobj\n`);
    }
  };

  // 1 = Catalog, 2 = Pages (เขียนท้ายสุดเมื่อรู้รายการหน้าแล้ว)
  let nextId = 3;
  const pageIds = [];
  write('%PDF-1.4\n');
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // บอกโปรแกรมอื่นว่าไฟล์นี้มีข้อมูลไบนารี

  for (const blob of blobs) {
    const bitmap = await createImageBitmap(blob);
    try {
      const { width, height } = bitmap;
      const pageWidth = width * PT_PER_PX;
      for (let pageTop = 0; pageTop < height; pageTop += SLICE_PX * SLICES_PER_PAGE) {
        const pageBottom = Math.min(height, pageTop + SLICE_PX * SLICES_PER_PAGE);
        const pageHeight = (pageBottom - pageTop) * PT_PER_PX;
        const names = [];
        let content = '';
        for (let top = pageTop; top < pageBottom; top += SLICE_PX) {
          const h = Math.min(SLICE_PX, pageBottom - top);
          const id = nextId++;
          writeObj(
            id,
            `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode >>`,
            await sliceRgb(bitmap, top, width, h),
          );
          const name = `Im${names.length}`;
          names.push(`/${name} ${id} 0 R`);
          // พิกัด PDF นับจากล่างขึ้นบน
          const y = pageHeight - (top - pageTop + h) * PT_PER_PX;
          content += `q ${pageWidth} 0 0 ${h * PT_PER_PX} 0 ${y} cm /${name} Do Q\n`;
        }
        const contentId = nextId++;
        writeObj(contentId, '<< >>', enc.encode(content));
        const pageId = nextId++;
        writeObj(
          pageId,
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << ${names.join(' ')} >> >> /Contents ${contentId} 0 R >>`,
        );
        pageIds.push(pageId);
      }
    } finally {
      bitmap.close();
    }
  }

  writeObj(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  writeObj(1, '<< /Type /Catalog /Pages 2 0 R >>');

  const xrefAt = size;
  let xref = `xref\n0 ${nextId}\n0000000000 65535 f \n`;
  for (let id = 1; id < nextId; id += 1) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  write(xref);
  write(`trailer\n<< /Size ${nextId} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return new Blob(out, { type: 'application/pdf' });
}

/** พิกเซล RGB ของแถบ top..top+h ของภาพ (พื้นขาวใต้ส่วนโปร่งใส) บีบอัดแบบ zlib */
async function sliceRgb(bitmap, top, width, h) {
  const canvas = new OffscreenCanvas(width, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, h);
  ctx.drawImage(bitmap, 0, top, width, h, 0, 0, width, h);
  const rgba = ctx.getImageData(0, 0, width, h).data;
  const rgb = new Uint8Array(width * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  const stream = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
