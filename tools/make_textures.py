"""
Erzeugt alle Texturen für Low Poly Racer (prozedural, frei von Lizenzfragen).
Aufruf:  python3 tools/make_textures.py      (benötigt numpy, opencv-python, pillow)
"""
import math
import os
import numpy as np
import cv2
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets')
os.makedirs(OUT, exist_ok=True)


# ---------------------------------------------------------------- Rauschen
def tnoise(N, g, r, gy=None):
    """periodisches Value-Noise (nahtlos kachelbar)"""
    gy = gy or g
    a = r.random((gy, g), dtype=np.float32)
    big = np.tile(a, (3, 3))
    up = cv2.resize(big, (3 * N, 3 * N), interpolation=cv2.INTER_CUBIC)
    return up[N:2 * N, N:2 * N]


def fbm(N, g0, octaves, r, gain=0.5, aniso=1):
    tot = np.zeros((N, N), np.float32)
    amp, norm, g = 1.0, 0.0, g0
    for _ in range(octaves):
        if g > N:
            break
        gy = max(1, int(g / aniso))
        tot += amp * tnoise(N, int(g), r, gy)
        norm += amp
        amp *= gain
        g *= 2
    return tot / norm


def wblur(img, sigma):
    p = int(sigma * 4) + 2
    if img.ndim == 2:
        pad = np.pad(img, p, mode='wrap')
    else:
        pad = np.pad(img, ((p, p), (p, p), (0, 0)), mode='wrap')
    b = cv2.GaussianBlur(pad, (0, 0), sigma)
    return b[p:-p, p:-p]


def normal_map(h, strength):
    hp = np.pad(h, 1, mode='wrap')
    dx = (hp[1:-1, 2:] - hp[1:-1, :-2]) * 0.5
    dy = (hp[2:, 1:-1] - hp[:-2, 1:-1]) * 0.5
    nx, ny, nz = -dx * strength, dy * strength, np.ones_like(h)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    n = np.stack([nx / l, ny / l, nz / l], -1)
    return np.clip((n * 0.5 + 0.5) * 255, 0, 255).astype(np.uint8)


def save_rgb(arr, name, q=88):
    a = np.clip(arr, 0, 1) if arr.dtype != np.uint8 else arr
    if a.dtype != np.uint8:
        a = (a * 255 + 0.5).astype(np.uint8)
    Image.fromarray(a, 'RGB').save(os.path.join(OUT, name), quality=q, optimize=False)
    print('saved', name, a.shape)


def speckles(N, r, density, sigma, lo, hi):
    m = (r.random((N, N)) < density).astype(np.float32) * r.uniform(lo, hi, (N, N)).astype(np.float32)
    b = wblur(m, sigma) * (2 * math.pi * sigma * sigma)
    return np.clip(b, 0, 1)


def draw_wrapped(fn, N, x, y, margin):
    """zeichnet Formen nahtlos (Kopien an den Rändern)"""
    offs = [0]
    for ox in (-N, 0, N):
        for oy in (-N, 0, N):
            if ox == 0 and oy == 0:
                continue
            if -margin <= x + ox <= N + margin and -margin <= y + oy <= N + margin:
                fn(ox, oy)
    fn(0, 0)


# ---------------------------------------------------------------- Asphalt-Fahrbahn
def make_road(N=1024):
    r = np.random.default_rng(11)
    v = 0.215 + 0.05 * (fbm(N, 4, 5, r) - 0.5)
    tar = fbm(N, 6, 4, r)
    v -= 0.035 * np.clip((tar - 0.55) * 6, 0, 1)
    grain = wblur(r.random((N, N)).astype(np.float32), 0.6) - 0.5
    v += grain * 0.16
    st1 = speckles(N, r, 0.012, 1.0, 0.3, 1.0)
    st2 = speckles(N, r, 0.003, 1.8, 0.2, 1.0)
    st3 = speckles(N, r, 0.010, 0.9, 0.3, 1.0)
    v += st1 * 0.12 + st2 * 0.08 - st3 * 0.07
    h = st1 * 0.9 + st2 * 1.0 + grain * 0.6 - st3 * 0.5
    # Risse
    crack = np.zeros((N, N), np.uint8)
    for _ in range(5):
        x, y = r.uniform(0, N), r.uniform(0, N)
        ang = r.uniform(0, 2 * math.pi)
        pts = []
        for _ in range(r.integers(8, 20)):
            pts.append((x, y))
            ang += r.normal(0, 0.5)
            step = r.uniform(8, 22)
            x += math.cos(ang) * step
            y += math.sin(ang) * step
        arr = np.array(pts, np.float64)
        for ox in (-N, 0, N):
            for oy in (-N, 0, N):
                p = ((arr + [ox, oy]) * 16).astype(np.int32)
                cv2.polylines(crack, [p], False, 255, 1, cv2.LINE_AA, 4)
    cr = crack.astype(np.float32) / 255
    v -= cr * 0.09
    h -= cr * 0.8
    # Abdunkelung an den Banden + Fahrspur-Abrieb
    u = np.linspace(0, 1, N, dtype=np.float32)[None, :]
    ao = np.clip(np.minimum(u, 1 - u) / 0.05, 0, 1) ** 0.7
    v *= 0.55 + 0.45 * ao
    # weiße Randlinien (leicht abgenutzt)
    wear = fbm(N, 16, 4, r)
    line = ((u > 0.045) & (u < 0.068)) | ((u > 0.932) & (u < 0.955))
    line = line.astype(np.float32)
    line = wblur(np.repeat(line, N, 0), 0.7)
    paint = line * np.clip((wear - 0.22) * 3.0, 0.25, 1.0)
    v = v * (1 - paint) + 0.86 * paint
    h += paint * 0.4
    col = np.stack([v * 0.97, v * 0.99, v * 1.05], -1)
    save_rgb(col, 'road.jpg')
    save_rgb(normal_map(wblur(h, 0.5), 2.2), 'road_n.jpg', 90)


# ---------------------------------------------------------------- Bande (rot/weiß + Beton)
def make_barrier(N=256):
    r = np.random.default_rng(5)
    u = np.linspace(0, 1, N, dtype=np.float32)[None, :].repeat(N, 0)
    vv = np.linspace(0, 1, N, dtype=np.float32)[:, None].repeat(N, 1)
    red = np.array([0.80, 0.11, 0.10], np.float32)
    white = np.array([0.93, 0.93, 0.91], np.float32)
    grey = np.array([0.60, 0.61, 0.62], np.float32)
    stripe = (vv < 0.5).astype(np.float32)[..., None]
    paint = red * stripe + white * (1 - stripe)
    n1 = fbm(N, 8, 5, r)[..., None]
    paint = paint * (0.9 + 0.2 * n1)
    conc = grey * (0.78 + 0.35 * fbm(N, 16, 5, r)[..., None]) + (r.random((N, N, 1)).astype(np.float32) - 0.5) * 0.05
    m = np.clip((u - 0.49) / 0.02, 0, 1)[..., None]
    col = paint * (1 - m) + conc * m
    # Schmutz unten + Reifenabrieb
    dirt = np.clip(1 - u / 0.16, 0, 1)[..., None] * 0.55
    col = col * (1 - dirt) + np.array([0.18, 0.16, 0.14]) * dirt
    smudge = np.clip((fbm(N, 4, 4, r) - 0.58) * 4, 0, 1)
    band = np.exp(-((u - 0.27) / 0.09) ** 2)
    sm = (smudge * band * 0.28)[..., None]
    col = col * (1 - sm) + 0.08 * sm
    save_rgb(col, 'barrier.jpg', 90)


# ---------------------------------------------------------------- Boden: Gras
def make_grass_ground(N=1024):
    r = np.random.default_rng(21)
    soil = np.array([0.17, 0.15, 0.08], np.float32)
    patch = fbm(N, 4, 4, r)
    base = soil * (0.75 + 0.5 * fbm(N, 16, 4, r))[..., None]
    img = (np.clip(base, 0, 1) * 255).astype(np.uint8)
    img = np.ascontiguousarray(img[:, :, ::-1])  # BGR für cv2
    pal = [
        (0.12, 0.25, 0.06), (0.18, 0.34, 0.08), (0.25, 0.42, 0.10), (0.32, 0.50, 0.13),
        (0.40, 0.56, 0.16), (0.50, 0.62, 0.22), (0.58, 0.60, 0.26),
    ]
    count = 52000
    order = np.sort(r.random(count))
    for i in range(count):
        t = order[i]
        x, y = r.uniform(0, N), r.uniform(0, N)
        lp = patch[int(y) % N, int(x) % N]
        k = min(len(pal) - 1, max(0, int(t * len(pal) + (lp - 0.5) * 2.5 + r.normal(0, 0.6))))
        c = np.array(pal[k]) * r.uniform(0.85, 1.12)
        if lp > 0.62 and r.random() < 0.35:
            c = np.array([0.55, 0.52, 0.26]) * r.uniform(0.8, 1.1)
        ang = r.uniform(0, 2 * math.pi)
        ln = r.uniform(5, 15)
        x2, y2 = x + math.cos(ang) * ln, y + math.sin(ang) * ln
        bgr = (int(c[2] * 255), int(c[1] * 255), int(c[0] * 255))
        th = 1 if r.random() < 0.7 else 2

        def dr(ox, oy, x=x, y=y, x2=x2, y2=y2, bgr=bgr, th=th):
            cv2.line(img, (int((x + ox) * 16), int((y + oy) * 16)), (int((x2 + ox) * 16), int((y2 + oy) * 16)), bgr, th, cv2.LINE_AA, 4)
        draw_wrapped(dr, N, x, y, 16)
    # kleine Blüten/Klee-Punkte
    for _ in range(900):
        x, y = r.uniform(0, N), r.uniform(0, N)
        c = [(240, 240, 245), (80, 210, 250), (240, 160, 90)][r.integers(0, 3)]
        def dr(ox, oy, x=x, y=y, c=c):
            cv2.circle(img, (int((x + ox) * 16), int((y + oy) * 16)), 16 * 2, c, -1, cv2.LINE_AA, 4)
        draw_wrapped(dr, N, x, y, 4)
    rgb = img[:, :, ::-1].astype(np.float32) / 255
    rgb *= (0.82 + 0.36 * fbm(N, 6, 4, r))[..., None]
    save_rgb(rgb, 'ground_grass.jpg')


# ---------------------------------------------------------------- Erde / Fels / Sand / Schnee
def make_dirt(N=512):
    r = np.random.default_rng(31)
    v = 0.75 + 0.35 * (fbm(N, 4, 6, r) - 0.5)
    peb = speckles(N, r, 0.01, 1.2, 0.4, 1.0)
    dark = speckles(N, r, 0.01, 0.9, 0.4, 1.0)
    v += peb * 0.25 - dark * 0.2
    col = np.stack([0.45 * v, 0.35 * v, 0.24 * v], -1)
    col += (r.random((N, N, 1)).astype(np.float32) - 0.5) * 0.04
    save_rgb(col, 'ground_dirt.jpg')


def make_rock(N=1024):
    r = np.random.default_rng(41)
    n1 = fbm(N, 4, 7, r)
    n2 = fbm(N, 8, 6, r)
    ridge = 1 - np.abs(2 * n2 - 1)
    cracks = np.clip((ridge - 0.88) * 9, 0, 1)
    v = 0.62 + 0.45 * (n1 - 0.5) - cracks * 0.35
    v += (wblur(r.random((N, N)).astype(np.float32), 0.8) - 0.5) * 0.12
    lich = np.clip((fbm(N, 12, 4, r) - 0.62) * 5, 0, 1) * 0.6
    col = np.stack([v * 0.58, v * 0.56, v * 0.53], -1)
    col = col * (1 - lich[..., None]) + np.array([0.50, 0.52, 0.32]) * v[..., None] * lich[..., None]
    save_rgb(col, 'ground_rock.jpg')
    h = n1 * 1.2 + n2 * 0.6 - cracks * 0.8
    save_rgb(normal_map(h, 7.0), 'ground_rock_n.jpg')


def make_sand(N=512):
    r = np.random.default_rng(51)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    warp = fbm(N, 4, 4, r)
    rip = np.sin(2 * math.pi * (xx * 9 + yy * 4) / N + warp * 9)
    v = 0.88 + 0.06 * (fbm(N, 8, 5, r) - 0.5) + 0.025 * rip
    v += (r.random((N, N)).astype(np.float32) - 0.5) * 0.07
    col = np.stack([v * 0.97, v * 0.88, v * 0.68], -1)
    save_rgb(col, 'ground_sand.jpg')


def make_snow(N=512):
    r = np.random.default_rng(61)
    v = 0.93 + 0.08 * (fbm(N, 4, 6, r) - 0.5)
    sp = (r.random((N, N)) > 0.997).astype(np.float32) * 0.08
    col = np.stack([v * 0.95 + sp, v * 0.97 + sp, v * 1.02 + sp], -1)
    save_rgb(col, 'ground_snow.jpg')


def make_bark(N=512):
    r = np.random.default_rng(71)
    fib = fbm(N, 48, 4, r, aniso=10)
    cr = fbm(N, 16, 4, r, aniso=8)
    ridge = 1 - np.abs(2 * cr - 1)
    v = 0.55 + 0.4 * (fib - 0.5) - np.clip((ridge - 0.8) * 3, 0, 1) * 0.35
    col = np.stack([v * 0.42, v * 0.32, v * 0.24], -1)
    save_rgb(col, 'bark.jpg')
    save_rgb(normal_map(fib + ridge * 0.8, 6.0), 'bark_n.jpg')


def make_water_normal(N=512):
    r = np.random.default_rng(81)
    h = fbm(N, 6, 6, r, gain=0.55)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    h += 0.15 * np.sin(2 * math.pi * (xx * 5 + yy * 2) / N + h * 6)
    save_rgb(normal_map(h, 9.0), 'water_n.jpg', 92)


# ---------------------------------------------------------------- Pflanzen-Atlas (RGBA)
CELL = 512


def col_bgra(c, a=255):
    return (int(np.clip(c[2], 0, 1) * 255), int(np.clip(c[1], 0, 1) * 255), int(np.clip(c[0], 0, 1) * 255), a)


def blade(img, r, bx, by, h, lean, w, c0, c1, segs=12):
    tipx = bx + lean * h
    cx, cy = bx + lean * h * 0.15, by - h * 0.6
    prev = None
    for s in range(segs + 1):
        t = s / segs
        x = (1 - t) ** 2 * bx + 2 * (1 - t) * t * cx + t * t * tipx
        y = (1 - t) ** 2 * by + 2 * (1 - t) * t * cy + t * t * (by - h)
        ww = w * (1 - t) ** 0.85 + 0.4
        if prev is not None:
            px, py, pw = prev
            dx, dy = x - px, y - py
            l = math.hypot(dx, dy) or 1
            nx, ny = -dy / l, dx / l
            poly = np.array([[px + nx * pw, py + ny * pw], [x + nx * ww, y + ny * ww], [x - nx * ww, y - ny * ww], [px - nx * pw, py - ny * pw]])
            c = np.array(c0) * (1 - t) + np.array(c1) * t
            cv2.fillPoly(img, [(poly * 16).astype(np.int32)], col_bgra(c), cv2.LINE_AA, 4)
        prev = (x, y, ww)


def grass_tuft(img, r, blades=120, dry=False, scale=1.0):
    S = CELL
    items = []
    for _ in range(blades):
        bx = S / 2 + r.normal(0, S * 0.16)
        bx = min(S * 0.93, max(S * 0.07, bx))
        centre = 1 - abs(bx - S / 2) / (S * 0.55)
        h = r.uniform(0.35, 0.92) * S * (0.55 + 0.45 * centre) * scale
        lean = r.normal(0, 0.18) + (bx - S / 2) / S * 0.9
        w = r.uniform(0.010, 0.022) * S
        shade = r.random()
        items.append((shade, bx, h, lean, w))
    items.sort()
    for shade, bx, h, lean, w in items:
        k = 0.55 + 0.6 * shade
        if dry:
            c0 = np.array([0.30, 0.24, 0.10]) * k
            c1 = np.array([0.86, 0.76, 0.46]) * k * r.uniform(0.9, 1.1)
        else:
            hue = r.uniform(-0.05, 0.08)
            c0 = np.array([0.08, 0.17, 0.04]) * k
            c1 = np.array([0.42 + hue, 0.62, 0.17 + hue * 0.5]) * k * r.uniform(0.92, 1.12)
        blade(img, r, bx, S - 2, h, lean, w, c0, c1)
    return img


def flowers(img, r, kind, count):
    S = CELL
    for _ in range(count):
        x = S / 2 + r.normal(0, S * 0.18)
        x = min(S * 0.9, max(S * 0.1, x))
        top = S - r.uniform(0.45, 0.85) * S
        stem_c = np.array([0.15, 0.32, 0.08]) * r.uniform(0.8, 1.2)
        lean = r.normal(0, 18)
        cv2.line(img, (int(x * 16), (S - 2) * 16), (int((x + lean) * 16), int(top * 16)), col_bgra(stem_c), 3, cv2.LINE_AA, 4)
        fx, fy = x + lean, top
        if kind == 'blue':   # Lupinen-artige Rispen
            n = r.integers(7, 14)
            base = np.array([0.22, 0.36, 0.92]) * r.uniform(0.85, 1.1)
            for j in range(n):
                t = j / n
                yy = fy + t * 95
                for sx in (-1, 1):
                    xx = fx + sx * (7 - t * 3) + r.normal(0, 1.5)
                    c = base * (0.75 + 0.5 * (1 - t)) + np.array([0.08, 0.08, 0.05]) * r.random()
                    cv2.ellipse(img, (int(xx * 16), int(yy * 16)), (int((11 - t * 4) * 16), int(7 * 16)), r.uniform(0, 180), 0, 360, col_bgra(c), -1, cv2.LINE_AA, 4)
            cv2.ellipse(img, (int(fx * 16), int((fy - 6) * 16)), (7 * 16, 10 * 16), 0, 0, 360, col_bgra(base * 1.15), -1, cv2.LINE_AA, 4)
        elif kind in ('white', 'yellow', 'pink'):
            rad = r.uniform(17, 26)
            if kind == 'white':
                pc, cc = np.array([0.97, 0.97, 0.95]), np.array([0.98, 0.78, 0.15])
            elif kind == 'yellow':
                pc, cc = np.array([1.0, 0.82, 0.12]), np.array([0.95, 0.55, 0.08])
            else:
                pc, cc = np.array([1.0, 0.45, 0.68]), np.array([0.98, 0.85, 0.3])
            petals = 9 if kind == 'white' else 6
            for p in range(petals):
                a = p / petals * 2 * math.pi + r.uniform(0, 0.3)
                px = fx + math.cos(a) * rad * 0.55
                py = fy + math.sin(a) * rad * 0.55 * 0.55
                cv2.ellipse(img, (int(px * 16), int(py * 16)), (int(rad * 0.55 * 16), int(rad * 0.22 * 16)), math.degrees(a), 0, 360,
                            col_bgra(pc * r.uniform(0.85, 1.0)), -1, cv2.LINE_AA, 4)
            cv2.circle(img, (int(fx * 16), int(fy * 16)), int(rad * 0.28 * 16), col_bgra(cc), -1, cv2.LINE_AA, 4)


def leaf_cluster(img, r, n=900, dense=1.0):
    S = CELL
    c = S / 2
    for _ in range(14):
        a = r.uniform(0, 2 * math.pi)
        l = r.uniform(0.25, 0.45) * S
        cv2.line(img, (int(c * 16), int(c * 16)), (int((c + math.cos(a) * l) * 16), int((c + math.sin(a) * l) * 16)), col_bgra((0.32, 0.26, 0.2)), 3, cv2.LINE_AA, 4)
    leaves = []
    for _ in range(int(n * dense)):
        rr = (r.random() ** 0.7) * S * 0.44
        a = r.uniform(0, 2 * math.pi)
        x, y = c + math.cos(a) * rr, c + math.sin(a) * rr * 0.92
        light = 0.62 + 0.3 * (1 - rr / (S * 0.44)) * 0.6 + 0.18 * (-(y - c) / (S * 0.44)) + r.normal(0, 0.07)
        leaves.append((light, x, y, a))
    leaves.sort()
    for light, x, y, a in leaves:
        L = r.uniform(18, 30)
        W = L * r.uniform(0.36, 0.5)
        ang = a + r.normal(0, 0.8)
        tint = np.array([0.95, 1.0, 0.88]) * np.clip(light, 0.3, 1.05)
        tint = tint * np.array([1 + r.normal(0, 0.04), 1, 1 + r.normal(0, 0.04)])
        ca, sa = math.cos(ang), math.sin(ang)
        pts = []
        for k in range(12):
            t = k / 11 * 2 * math.pi
            px = math.cos(t) * L / 2
            py = math.sin(t) * W / 2 * (1 - 0.35 * math.cos(t))
            pts.append([x + px * ca - py * sa, y + px * sa + py * ca])
        cv2.fillPoly(img, [(np.array(pts) * 16).astype(np.int32)], col_bgra(tint), cv2.LINE_AA, 4)
        cv2.line(img, (int((x - ca * L * 0.45) * 16), int((y - sa * L * 0.45) * 16)), (int((x + ca * L * 0.45) * 16), int((y + sa * L * 0.45) * 16)),
                 col_bgra(tint * 0.78), 1, cv2.LINE_AA, 4)


def pine_branch(img, r, snow=False):
    S = CELL
    y0 = S * 0.5
    pts = [(4, y0)]
    for k in range(1, 12):
        t = k / 11
        pts.append((4 + t * (S - 30), y0 + math.sin(t * 2.2) * 10 + t * 18))
    arr = np.array(pts)
    needles = []
    for i in range(len(arr) - 1):
        for j in range(110):
            t = r.random()
            x = arr[i][0] + (arr[i + 1][0] - arr[i][0]) * t
            y = arr[i][1] + (arr[i + 1][1] - arr[i][1]) * t
            prog = (i + t) / (len(arr) - 1)
            side = 1 if r.random() < 0.5 else -1
            a = side * r.uniform(0.5, 1.35) - 0.15
            L = r.uniform(45, 95) * (1 - prog * 0.6)
            spread = 1 - abs(prog - 0.4)
            light = 0.55 + 0.35 * r.random() + (0.1 if side < 0 else -0.05)
            needles.append((light, x, y, a, L * (0.7 + 0.5 * spread)))
    needles.sort()
    cv2.polylines(img, [(arr * 16).astype(np.int32)], False, col_bgra((0.3, 0.22, 0.15)), 5, cv2.LINE_AA, 4)
    for light, x, y, a, L in needles:
        c = np.array([0.82, 0.95, 0.85]) * light
        x2, y2 = x + math.cos(a) * L * 0.55 + L * 0.45, y + math.sin(a) * L
        cv2.line(img, (int(x * 16), int(y * 16)), (int(x2 * 16), int(y2 * 16)), col_bgra(c), 2, cv2.LINE_AA, 4)
        if L > 40:
            for q in range(5):
                tq = 0.3 + q * 0.14
                qx, qy = x + (x2 - x) * tq, y + (y2 - y) * tq
                cv2.line(img, (int(qx * 16), int(qy * 16)), (int((qx + 10 + r.normal(0, 3)) * 16), int((qy + math.copysign(9, a) + r.normal(0, 3)) * 16)), col_bgra(c * 0.92), 1, cv2.LINE_AA, 4)
    if snow:
        for _ in range(90):
            t = r.random()
            i = int(t * (len(arr) - 1))
            x = arr[i][0] + r.normal(0, 14)
            y = arr[i][1] - r.uniform(4, 40)
            cv2.ellipse(img, (int(x * 16), int(y * 16)), (int(r.uniform(8, 22) * 16), int(r.uniform(4, 8) * 16)), r.uniform(-15, 15), 0, 360,
                        col_bgra(np.array([0.97, 0.98, 1.0]) * r.uniform(0.9, 1.0)), -1, cv2.LINE_AA, 4)


def palm_frond(img, r):
    S = CELL
    pts = []
    for k in range(20):
        t = k / 19
        pts.append((S / 2 + math.sin(t * 2.5) * 14, S - 6 - t * (S - 20)))
    arr = np.array(pts)
    for i in range(len(arr) - 1):
        for side in (-1, 1):
            for j in range(3):
                t = (i + j / 3) / (len(arr) - 1)
                x = arr[i][0] + (arr[i + 1][0] - arr[i][0]) * j / 3
                y = arr[i][1] + (arr[i + 1][1] - arr[i][1]) * j / 3
                L = (S * 0.46) * (math.sin(math.pi * min(1, t * 1.1)) ** 0.7) * r.uniform(0.85, 1.05)
                if L < 8:
                    continue
                a = math.radians(-90 + side * r.uniform(48, 62))
                segs = 6
                prev = (x, y)
                w = r.uniform(5.5, 7.5)
                light = 0.68 + 0.3 * r.random()
                c = np.array([0.42, 0.62, 0.18]) * light
                for s in range(1, segs + 1):
                    tt = s / segs
                    aa = a + side * 0.0 + tt * 0.55 * side * 0.4 + tt * tt * 0.6
                    nx_ = x + math.cos(a) * L * tt
                    ny_ = y + math.sin(a) * L * tt + tt * tt * L * 0.35
                    cv2.line(img, (int(prev[0] * 16), int(prev[1] * 16)), (int(nx_ * 16), int(ny_ * 16)), col_bgra(c * (0.9 + 0.2 * tt)),
                             max(1, int(w * (1 - tt * 0.7))), cv2.LINE_AA, 4)
                    prev = (nx_, ny_)
    cv2.polylines(img, [(arr * 16).astype(np.int32)], False, col_bgra((0.55, 0.5, 0.25)), 5, cv2.LINE_AA, 4)


def twigs(img, r, leaves=True):
    S = CELL

    def branch(x, y, a, L, w, depth):
        x2, y2 = x + math.cos(a) * L, y + math.sin(a) * L
        cv2.line(img, (int(x * 16), int(y * 16)), (int(x2 * 16), int(y2 * 16)), col_bgra(np.array([0.36, 0.28, 0.22]) * r.uniform(0.8, 1.1)), max(1, int(w)), cv2.LINE_AA, 4)
        if depth > 0:
            for _ in range(r.integers(2, 4)):
                branch(x2, y2, a + r.normal(0, 0.6), L * r.uniform(0.55, 0.8), w * 0.7, depth - 1)
        elif leaves:
            for _ in range(3):
                cv2.ellipse(img, (int((x2 + r.normal(0, 4)) * 16), int((y2 + r.normal(0, 4)) * 16)), (int(7 * 16), int(3.5 * 16)), r.uniform(0, 180), 0, 360,
                            col_bgra(np.array([0.8, 0.78, 0.55]) * r.uniform(0.7, 1.0)), -1, cv2.LINE_AA, 4)
    for _ in range(5):
        branch(S / 2 + r.normal(0, 20), S - 4, -math.pi / 2 + r.normal(0, 0.5), S * 0.3, 6, 4)


def fern(img, r):
    S = CELL
    for f in range(9):
        a = -math.pi / 2 + (f - 4) * 0.28 + r.normal(0, 0.06)
        L = S * r.uniform(0.6, 0.9)
        x0, y0 = S / 2, S - 4
        prev = (x0, y0)
        for s in range(1, 25):
            t = s / 24
            x = x0 + math.cos(a) * L * t + (t * t) * 40 * math.cos(a) * 0.6
            y = y0 + math.sin(a) * L * t + t * t * L * 0.45
            cv2.line(img, (int(prev[0] * 16), int(prev[1] * 16)), (int(x * 16), int(y * 16)), col_bgra((0.22, 0.4, 0.1)), 2, cv2.LINE_AA, 4)
            ll = 26 * math.sin(math.pi * t) + 4
            for side in (-1, 1):
                aa = a + side * 1.2
                c = np.array([0.30, 0.55, 0.14]) * r.uniform(0.75, 1.15)
                cv2.ellipse(img, (int((x + math.cos(aa) * ll * 0.5) * 16), int((y + math.sin(aa) * ll * 0.5) * 16)), (int(ll * 0.5 * 16), int(3.2 * 16)),
                            math.degrees(aa), 0, 360, col_bgra(c), -1, cv2.LINE_AA, 4)
            prev = (x, y)


def finish_rgba(img):
    """Farbe an transparenten Rändern ausdehnen (keine dunklen Säume)"""
    bgra = img.astype(np.float32) / 255
    a = bgra[..., 3:4]
    rgb = np.where(a > 0.004, bgra[..., :3] / np.maximum(a, 1e-3), 0)
    rgb = np.clip(rgb, 0, 1)
    w = (a[..., 0] > 0.5).astype(np.float32)
    col = rgb * w[..., None]
    acc_c, acc_w = col.copy(), w.copy()
    for s in (2, 4, 8, 16):
        bc = cv2.GaussianBlur(col, (0, 0), s)
        bw = cv2.GaussianBlur(w, (0, 0), s)
        fill = (acc_w < 0.5)
        acc_c[fill] = (bc[fill] / np.maximum(bw[fill], 1e-4)[..., None])
        acc_w[fill & (bw > 1e-4)] = 1
    out_rgb = np.where(a > 0.5, rgb, acc_c)
    out = np.concatenate([out_rgb, a], -1)
    return (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)


def make_foliage():
    cols, rows = 4, 3
    atlas = np.zeros((rows * CELL, cols * CELL, 4), np.uint8)
    makers = [
        lambda img, r: grass_tuft(img, r, 130),
        lambda img, r: (grass_tuft(img, r, 70, scale=0.8), flowers(img, r, 'blue', 9)),
        lambda img, r: (grass_tuft(img, r, 70, scale=0.8), flowers(img, r, 'white', 10)),
        lambda img, r: (grass_tuft(img, r, 70, scale=0.8), flowers(img, r, 'yellow', 9)),
        lambda img, r: leaf_cluster(img, r, 1000),
        lambda img, r: pine_branch(img, r),
        lambda img, r: palm_frond(img, r),
        lambda img, r: twigs(img, r),
        lambda img, r: pine_branch(img, r, snow=True),
        lambda img, r: grass_tuft(img, r, 110, dry=True),
        lambda img, r: (grass_tuft(img, r, 60, scale=0.75), flowers(img, r, 'pink', 8)),
        lambda img, r: fern(img, r),
    ]
    for i, mk in enumerate(makers):
        cell = np.zeros((CELL, CELL, 4), np.uint8)
        mk(cell, np.random.default_rng(100 + i))
        cell = finish_rgba(cell)
        cy, cx = divmod(i, cols)
        atlas[cy * CELL:(cy + 1) * CELL, cx * CELL:(cx + 1) * CELL] = cell
    rgba = atlas[..., [2, 1, 0, 3]]
    Image.fromarray(rgba, 'RGBA').save(os.path.join(OUT, 'foliage.webp'), 'WEBP', quality=90, method=6)
    Image.fromarray(rgba, 'RGBA').resize((1024, 768), Image.LANCZOS).save('/tmp/foliage_preview.png')
    print('saved foliage.webp')


if __name__ == '__main__':
    # Straße und Banden kommen jetzt aus Kenneys Streckenkacheln (kenney/)
    make_grass_ground()
    make_dirt()
    make_rock()
    make_sand()
    make_snow()
    make_bark()
    make_water_normal()
    make_foliage()
