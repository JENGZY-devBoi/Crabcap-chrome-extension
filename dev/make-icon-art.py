"""สร้างไอคอนและมาสคอตจากภาพวาด dev/mascot-art.png

    python3 dev/make-icon-art.py

เขียน icons/icon{16,32,48,128}.png, icons/app-icon.png, icons/mascot*.svg (ท่าหลักและอารมณ์ empty, angry, hehe พร้อมแบบธีมมืด)
และแทน SVG มาสคอตใน content/progress-overlay.js
(dev/make-icon.py เป็นปูพิกเซลชุดเดิม รันแล้วจะเขียนทับชุดนี้) ต้องมี Pillow
"""
import math
import re

from PIL import Image, ImageChops, ImageDraw, ImageFilter

# (ความกว้างที่ใช้ลากเส้น, ความคลาดเคลื่อนที่ยอมได้) ภาพต้นฉบับจะใหญ่หรือเล็กก็ได้
FINE = (1600, 1.1)  # ไฟล์ SVG ของหน้าแอป
COARSE = (900, 2.2)  # ฝังในการ์ดความคืบหน้าซึ่งแสดงเล็ก จึงเน้นไฟล์เบา
PALETTE = [(223, 38, 38), (255, 255, 255), (27, 26, 26)]  # แดง ขาว ดำ (ดำเป็นสีเส้นขอบด้วย)
VIEW_W, VIEW_H = 168, 128  # สัดส่วนใกล้กรอบเดิม ตัวปูชิดล่าง
FIT_W, FIT_H = 163, 125  # พื้นที่ที่ตัวปูกินใน viewBox
BORDER = 5  # ความหนาขอบขาวของแบบพื้นมืด (หน่วย viewBox)

# ท่าหลัก (dev/mascot-art.png) และอารมณ์อื่น (dev/mascot-<ชื่อ>.png) วาดบนผืนผ้าใบเดียวกัน
# จึงตัดด้วยกรอบเดียวกันทุกภาพ ตัวปูจะขนาดและตำแหน่งเท่ากันเวลาสลับ
EMOTES = ("empty", "angry", "hehe")
sources = {name: Image.open(f"dev/mascot-{name}.png").convert("RGBA") for name in ("art", *EMOTES)}
assert len({im.size for im in sources.values()}) == 1, "ทุกภาพต้องมีขนาดผืนผ้าใบเท่ากัน"
boxes = [im.getchannel("A").getbbox() for im in sources.values()]
CROP = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
# ท่าหลักคือโลโก้: ตัดชิดตัวและมีกรอบของตัวเอง ตัวจะใหญ่เต็มช่องที่แสดง
art = logo = sources["art"].crop(sources["art"].getchannel("A").getbbox())
MAIN_VIEW = (168, 100, 163, 97)  # viewBox กว้าง สูง และพื้นที่ที่ตัวปูกิน


def loops(mask, w, h):
    """เส้นรอบรูปของพื้นที่ในมาสก์ เดินตามขอบพิกเซล"""
    edges = {}
    for y in range(h):
        for x in range(w):
            if not mask[y * w + x]:
                continue
            if y == 0 or not mask[(y - 1) * w + x]:
                edges.setdefault((x, y), []).append((x + 1, y))
            if x == w - 1 or not mask[y * w + x + 1]:
                edges.setdefault((x + 1, y), []).append((x + 1, y + 1))
            if y == h - 1 or not mask[(y + 1) * w + x]:
                edges.setdefault((x + 1, y + 1), []).append((x, y + 1))
            if x == 0 or not mask[y * w + x - 1]:
                edges.setdefault((x, y + 1), []).append((x, y))
    while edges:
        start = next(iter(edges))
        path, point = [start], start
        while True:
            nexts = edges[point]
            point_next = nexts.pop()
            if not nexts:
                del edges[point]
            point = point_next
            if point == start:
                break
            path.append(point)
        yield path


def simplify(points, eps):
    """Douglas-Peucker"""
    if len(points) < 3:
        return points
    (x0, y0), (x1, y1) = points[0], points[-1]
    dx, dy = x1 - x0, y1 - y0
    length = (dx * dx + dy * dy) ** 0.5
    best, index = -1.0, 0
    for i in range(1, len(points) - 1):
        x, y = points[i]
        d = abs(dy * (x - x0) - dx * (y - y0)) / length if length else ((x - x0) ** 2 + (y - y0) ** 2) ** 0.5
        if d > best:
            best, index = d, i
    if best <= eps:
        return [points[0], points[-1]]
    return simplify(points[: index + 1], eps)[:-1] + simplify(points[index:], eps)


def trace(width, eps, art=art):
    """คืน [(สี, [วง, ...])] เรียงจากล่างขึ้นบน พิกัดเป็นพิกเซลของภาพที่ใช้ลากเส้น"""
    big = art.resize((width, round(art.height * width / art.width)), Image.BICUBIC)
    w, h = big.size
    solid, labels = bytearray(w * h), bytearray(w * h)
    for i, (r, g, b, a) in enumerate(big.getdata()):
        if a >= 128:
            solid[i] = 1
            labels[i] = 1 + min(range(3), key=lambda k: sum((v - p) ** 2 for v, p in zip((r, g, b), PALETTE[k])))
    layers = []
    # พื้นเป็นเงาทั้งตัวสีเส้นขอบ แล้ววางแดง ขาว ดำ ทับ
    masks = [(PALETTE[2], solid)] + [(PALETTE[k], bytearray(v == k + 1 for v in labels)) for k in range(3)]
    for colour, mask in masks:
        shapes = []
        for loop in loops(mask, w, h):
            if len(loop) < width // 40:
                continue
            half = len(loop) // 2
            pts = simplify(loop[: half + 1], eps)[:-1] + simplify(loop[half:] + loop[:1], eps)[:-1]
            shapes.append(pts)
        layers.append((colour, shapes))
    return layers


def hex_of(c):
    return "#%02x%02x%02x" % c


def svg(layers, width, border=False, art=art, view=(VIEW_W, VIEW_H, FIT_W, FIT_H)):
    """border=True คือแบบมีขอบขาวรอบตัว สำหรับพื้นมืด (เส้นขอบดำของภาพจะกลืนกับพื้น)"""
    pad = BORDER if border else 0
    view_w, view_h, fit_w, fit_h = view
    unit = min(fit_w / width, fit_h / (art.height * width / art.width))
    dx = (view_w - width * unit) / 2
    dy = view_h - round(art.height * width / art.width) * unit

    def d(shapes):
        return "".join("M" + " ".join(f"{x * unit + dx:.1f} {y * unit + dy:.1f}" for x, y in s) + "Z" for s in shapes)

    paths = "".join(f'<path fill="{hex_of(colour)}" fill-rule="evenodd" d="{d(shapes)}"/>' for colour, shapes in layers)
    if border:  # เส้นหนาใต้ทุกชั้น จึงโผล่ออกมาแค่ครึ่งนอก
        paths = f'<path fill="none" stroke="#fff" stroke-width="{BORDER * 2}" stroke-linejoin="round" d="{d(layers[0][1])}"/>' + paths
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-pad} {-pad} {view_w + pad * 2} {view_h + pad * 2}">{paths}</svg>'


def toolbar_icon(size):
    """ตัวปูเต็มกรอบ มีขอบขาวบางๆ: เห็นบนแถบเครื่องมือมืด และกลืนไปกับแถบสว่าง
    (ไอคอน extension เปลี่ยนตามธีมของเบราว์เซอร์ไม่ได้ จึงใช้ภาพเดียวกันทั้งสองแบบ)"""
    zoom = 8  # วาดใหญ่แล้วย่อ ขอบจะเรียบ
    side = size * zoom
    edge = round(max(1, size / 32) * zoom)
    scale = (side - edge * 2) / max(logo.size)
    crab = logo.resize((round(logo.width * scale), round(logo.height * scale)), Image.LANCZOS)
    square = Image.new("RGBA", (side, side))
    square.paste(crab, ((side - crab.width) // 2, (side - crab.height) // 2))
    alpha = square.getchannel("A")
    halo = Image.new("L", (side, side), 0)
    for step in range(48):  # เลื่อนเงาทึบเป็นวงกลมรอบตัว ได้ขอบที่ขยายออกเท่ากันทุกด้าน
        angle = math.tau * step / 48
        shifted = Image.new("L", (side, side), 0)
        shifted.paste(alpha, (round(edge * math.cos(angle)), round(edge * math.sin(angle))))
        halo = ImageChops.lighter(halo, shifted)
    icon = Image.new("RGBA", (side, side), (255, 255, 255, 0))
    icon.putalpha(halo)
    icon.alpha_composite(square)
    return icon.resize((size, size), Image.LANCZOS)


def app_icon():
    """การ์ดมนพื้นสว่าง ตัวปูวางบนขอบสีเข้ม (แบบเดียวกับชุดเดิม)"""
    size, margin, radius, ledge_top = 1024, 100, 185, 760
    tile = Image.new("RGBA", (size, size))
    draw = ImageDraw.Draw(tile)
    for y in range(size):
        t = min(1.0, max(0.0, (y - margin) / (ledge_top - margin)))
        draw.line([(0, y), (size, y)], fill=(round(246 - 21 * t), round(247 - 20 * t), round(248 - 17 * t), 255))
    draw.rectangle([0, ledge_top, size, size], fill=(32, 33, 38, 255))
    big = logo.resize((700, round(logo.height * 700 / logo.width)), Image.LANCZOS)
    tile.alpha_composite(big, ((size - big.width) // 2, ledge_top - big.height + 4))
    icon = Image.new("RGBA", (size, size))
    shadow = Image.new("RGBA", (size, size))
    ImageDraw.Draw(shadow).rounded_rectangle([margin, margin + 12, size - margin, size - margin + 12], radius=radius, fill=(20, 20, 24, 90))
    icon.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(14)))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([margin, margin, size - margin, size - margin], radius=radius, fill=255)
    icon.paste(tile, (0, 0), mask)
    return icon


def main():
    for n in (16, 32, 48, 128):
        toolbar_icon(n).save(f"icons/icon{n}.png")
    app_icon().save("icons/app-icon.png")
    def write(name, text):
        with open(f"icons/{name}", "w") as f:
            f.write(text)

    # ชุดละ 2 ไฟล์: ธรรมดา และมีขอบขาวสำหรับธีมมืด
    layers = trace(*FINE)
    vector = svg(layers, FINE[0], view=MAIN_VIEW)
    write("mascot.svg", vector)
    write("mascot-static.svg", vector)
    write("mascot-dark.svg", svg(layers, FINE[0], border=True, view=MAIN_VIEW))
    for name in EMOTES:
        face = sources[name].crop(CROP)
        layers = trace(*FINE, art=face)
        write(f"mascot-{name}.svg", svg(layers, FINE[0], art=face))
        write(f"mascot-{name}-dark.svg", svg(layers, FINE[0], border=True, art=face))

    # การ์ดความคืบหน้าพื้นมืดเสมอ จึงฝังแบบมีขอบขาว: ตัวใหญ่ตอนกำลังแคป และหน้าตอนบันทึกกับตอนพลาด
    small = svg(trace(*COARSE), COARSE[0], border=True, view=MAIN_VIEW)
    inline = {"mascot": small}
    for cls, name in (("face-saved", "hehe"), ("face-error", "angry")):
        face = sources[name].crop(CROP)
        inline[cls] = svg(trace(*COARSE, art=face), COARSE[0], border=True, art=face)
    overlay = "content/progress-overlay.js"
    with open(overlay, encoding="utf-8") as f:
        code = f.read()
    for cls, markup in inline.items():
        code, count = re.subn(f'<svg class="{cls}".*?</svg>', lambda _: markup.replace("<svg ", f'<svg class="{cls}" ', 1), code, flags=re.S)
        assert count == 1, (cls, count)
    with open(overlay, "w", encoding="utf-8") as f:
        f.write(code)
    print("svg bytes", len(vector), "overlay", len(small))


if __name__ == "__main__":
    main()
