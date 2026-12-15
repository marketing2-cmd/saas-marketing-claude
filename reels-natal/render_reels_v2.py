"""Reels de Natal Contattos+ (v2): uma foto por vez, transições variadas, identidade da marca.

Uso:
  python3 -I render_reels_v2.py FOTOS_DIR FONTS_DIR logo_contattos.png SAIDA.mp4 [--cover capa.jpg]

1080x1920, 30 fps, trilha silenciosa (a música entra pelo Instagram).
Ritmo pensado para 120 BPM: cada foto dura 1 s (2 tempos), cortes centrados nos tempos.
Fontes: Anton-Regular.ttf e Poppins-*.ttf (Google Fonts, licença OFL).
"""
import argparse, glob, math, os, re, subprocess
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

W, H, FPS = 1080, 1920, 30
TD = 0.40                      # duração de cada transição
PHOTO_T, CHAP_T, INTRO_T, OUTRO_T = 1.0, 1.5, 3.0, 4.5

# Identidade Contattos+ (cores tiradas do logo oficial)
ORANGE = (236, 107, 35)
ORANGE_L = (248, 140, 62)
ORANGE_D = (200, 78, 18)
RED = (223, 8, 0)
WHITE = (255, 255, 255)

# Única foto fora: duplicata (mesmo colaborador e mesma pose de 10.49.37 (4)).
DROP = {"10.49.38"}
CHAPTERS = {16: ["UM SÓ", "TIME"], 32: ["GRATIDÃO EM", "CADA SORRISO"], 48: ["JUNTOS", "NO NATAL"]}

CARD_CY = 990
ROTS = [-2.2, 1.8, -1.2, 2.4, -2.6, 1.2, -1.6, 2.0]


# ---------------------------------------------------------------- utilidades
def key(f):
    h, mi, s, n = re.search(r"at (\d+)\.(\d+)\.(\d+)(?: \((\d+)\))?", f).groups()
    return (int(h), int(mi), int(s), int(n or 0))


def stamp(f):
    return re.search(r"at (\d+\.\d+\.\d+(?: \(\d+\))?)", f).group(1)


def ease(p):  # in-out cúbico
    p = min(max(p, 0.0), 1.0)
    return 4 * p ** 3 if p < 0.5 else 1 - (-2 * p + 2) ** 3 / 2


def ease_out(p):
    p = min(max(p, 0.0), 1.0)
    return 1 - (1 - p) ** 3


def ease_back(p):
    p = min(max(p, 0.0), 1.0)
    c1 = 1.70158; c3 = c1 + 1
    return 1 + c3 * (p - 1) ** 3 + c1 * (p - 1) ** 2


def grade(im):
    a = np.asarray(im, dtype=np.float32) / 255.0
    lum = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]).mean()
    gamma = float(np.clip(np.log(0.53) / np.log(max(min(lum, 0.9), 0.1)), 0.85, 1.15))
    a = a ** gamma
    a = (a - 0.5) * 1.06 + 0.5
    g = a.mean(axis=2, keepdims=True)
    a = g + (a - g) * 1.07
    a *= np.array([1.035, 1.0, 0.955], dtype=np.float32)
    return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))


BOLT = [(0.62, 0.0), (0.18, 0.56), (0.47, 0.52), (0.30, 1.0), (0.84, 0.40), (0.56, 0.44), (0.80, 0.0)]


def bolt_poly(x, y, w, h):
    return [(x + px * w, y + py * h) for px, py in BOLT]


def text_layer(lines, f, fill, shear=0.18, spacing=0.92, shadow=None):
    """Texto em caixa alta inclinado (itálico), no espírito do logo."""
    asc, desc = f.getmetrics()
    lh = int((asc + desc) * spacing)
    tw = max(int(f.getlength(l)) for l in lines)
    pad = 60
    lay = Image.new("RGBA", (tw + 2 * pad + int(shear * lh * len(lines)), lh * len(lines) + 2 * pad), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    for i, l in enumerate(lines):
        x = pad + (tw - f.getlength(l)) / 2
        y = pad + i * lh
        if shadow:
            d.text((x + 10, y + 12), l, font=f, fill=shadow)
        d.text((x, y), l, font=f, fill=fill)
    sh = shear
    out = lay.transform(lay.size, Image.AFFINE, (1, sh, -sh * lay.height, 0, 1, 0), Image.BICUBIC)
    l, t_, r, b = out.getchannel("A").getbbox()
    return out.crop((l - 20, t_ - 20, r + 20, b + 20))  # recentraliza após a inclinação


def paste_c(canvas, lay, cx, cy, s=1.0, alpha=1.0):
    if s != 1.0:
        lay = lay.resize((max(1, int(lay.width * s)), max(1, int(lay.height * s))), Image.BILINEAR)
    if alpha < 1.0:
        lay = lay.copy()
        lay.putalpha(lay.getchannel("A").point(lambda v: int(v * alpha)))
    canvas.paste(lay, (int(cx - lay.width / 2), int(cy - lay.height / 2)), lay)


# ---------------------------------------------------------------- recursos
G = {}


def build(photos_dir, fonts_dir, logo_path):
    files = sorted(glob.glob(os.path.join(photos_dir, "*.jp*g")), key=key)
    files = [f for f in files if stamp(f) not in DROP]
    G["stamps"] = [stamp(f) for f in files]
    F = lambda n, s: ImageFont.truetype(os.path.join(fonts_dir, n), s)
    G["fonts"] = dict(anton=F("Anton-Regular.ttf", 300), anton_m=F("Anton-Regular.ttf", 210),
                      sub=F("Poppins-SemiBold.ttf", 52), thanks=F("Poppins-ExtraBoldItalic.ttf", 74),
                      natal=F("Poppins-BlackItalic.ttf", 66))

    # cartões das fotos (borda branca + sombra), sem recorte: nenhum rosto cortado
    pw, ph, b, pad = 860, 1147, 16, 56
    cards = []
    for f in files:
        p = grade(ImageOps.exif_transpose(Image.open(f)).convert("RGB")).resize((pw, ph), Image.LANCZOS)
        cw, ch = pw + 2 * b, ph + 2 * b
        sh = Image.new("L", (cw + 2 * pad, ch + 2 * pad), 0)
        ImageDraw.Draw(sh).rectangle([pad + 8, pad + 22, pad + 8 + cw, pad + 22 + ch], fill=135)
        sh = sh.filter(ImageFilter.GaussianBlur(20))
        card = Image.new("RGBA", sh.size, (60, 20, 0, 0))
        card.putalpha(sh)
        card.paste(Image.new("RGBA", (cw, ch), WHITE + (255,)), (pad, pad))
        card.paste(p, (pad + b, pad + b))
        cards.append(card)
    G["cards"] = cards

    # logo: versão colorida (fundo branco) e versão branca (para fundo laranja/vermelho)
    lg = Image.open(logo_path).convert("RGB")
    a = np.asarray(lg).astype(np.float32)
    alpha = np.clip((255 - a.min(axis=2)) / 190.0, 0, 1)
    white = np.dstack([np.full(alpha.shape, 255.0)] * 3 + [alpha * 255]).astype(np.uint8)
    G["logo_white"] = Image.fromarray(white, "RGBA")
    col = np.dstack([a, alpha * 255]).astype(np.uint8)
    G["logo_color"] = Image.fromarray(col, "RGBA")

    # fundos
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt(((x - W * 0.5) / W) ** 2 + ((y - H * 0.42) / H) ** 2)
    t = np.clip(r / 0.8, 0, 1)[..., None]

    def grad(c1, c2):
        return Image.fromarray((np.array(c1, np.float32) * (1 - t) + np.array(c2, np.float32) * t).astype(np.uint8))

    def deco(img, color, alpha_):
        lay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(lay)
        d.polygon(bolt_poly(-260, -80, 760, 1100), fill=color + (alpha_,))
        d.polygon(bolt_poly(560, 1000, 760, 1100), fill=color + (alpha_,))
        for k in range(-6, 12):  # listras diagonais sutis
            x0 = k * 190
            d.polygon([(x0, H), (x0 + 60, H), (x0 + 60 + 900, 0), (x0 + 900, 0)], fill=color + (alpha_ // 3,))
        return Image.alpha_composite(img.convert("RGBA"), lay).convert("RGB")

    G["bg_orange"] = deco(grad(ORANGE_L, ORANGE_D), WHITE, 26)
    bgp = G["bg_orange"].copy()
    lw = G["logo_white"].copy()
    lw = lw.resize((360, int(lw.height * 360 / lw.width)), Image.LANCZOS)
    bgp.paste(lw, ((W - lw.width) // 2, 118), lw)
    G["bg_photo"] = bgp
    G["bg_red"] = deco(grad((240, 40, 20), (150, 0, 0)), ORANGE, 70)

    # camada do raio da abertura
    bl = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(bl)
    poly = bolt_poly(90, 180, 900, 1450)
    d.polygon([(px + 14, py + 18) for px, py in poly], fill=(120, 30, 0, 110))
    d.polygon(poly, fill=RED + (255,), outline=WHITE + (255,), width=14)
    G["bolt_layer"] = bl

    fn = G["fonts"]
    G["t_feliz"] = text_layer(["FELIZ"], fn["anton"], WHITE, shadow=(150, 0, 0, 255))
    G["t_natal"] = text_layer(["NATAL"], fn["anton"], WHITE, shadow=(150, 0, 0, 255))
    G["chap"] = {k: text_layer(v, fn["anton_m"], WHITE, shadow=(110, 0, 0, 255)) for k, v in CHAPTERS.items()}

    # partículas (neve)
    rng = np.random.default_rng(11)
    n = 90
    G["snow"] = dict(x=rng.uniform(0, W, n), y=rng.uniform(0, H, n), v=rng.uniform(0.10, 0.28, n),
                     s=rng.choice([2, 3, 3, 4, 5, 6], n), ph=rng.uniform(0, 6.28, n), f=rng.uniform(0.6, 1.6, n))

    # linha do tempo
    shots = [("intro", None, INTRO_T)]
    for i in range(len(cards)):
        if i in CHAPTERS:
            shots.append(("chap", i, CHAP_T))
        shots.append(("photo", i, PHOTO_T))
    shots.append(("outro", None, OUTRO_T))
    starts = np.cumsum([0] + [s[2] for s in shots[:-1]]).tolist()
    G["shots"], G["starts"] = shots, starts
    G["total"] = starts[-1] + OUTRO_T

    cycle = ["bolt", "slide", "flip", "iris", "drop", "strips", "zoom", "swipe", "flash", "shutter", "spin"]
    trans, k = [], 0
    for bi in range(1, len(shots)):
        a, b_ = shots[bi - 1][0], shots[bi][0]
        if a == "intro":
            trans.append("bolt")
        elif b_ == "outro":
            trans.append("flash")
        elif b_ == "chap":
            trans.append("swipe")
        elif a == "chap":
            trans.append("bolt")
        else:
            trans.append(cycle[k % len(cycle)]); k += 1
    G["trans"] = trans


# ---------------------------------------------------------------- cenas
def card_state(i, t):
    s = 0.955 + 0.05 * min(max(t / PHOTO_T, 0), 1)
    return dict(i=i, cx=W / 2, cy=CARD_CY, s=s, rot=ROTS[i % len(ROTS)], a=1.0, sx=1.0)


def draw_cards(states, bg=None):
    im = (bg or G["bg_photo"]).copy()
    for st in states:
        c = G["cards"][st["i"]]
        w, h = int(c.width * st["s"] * st["sx"]), int(c.height * st["s"])
        if w < 4 or st["a"] <= 0.01:
            continue
        lay = c.resize((w, h), Image.BILINEAR)
        if abs(st["rot"]) > 0.05:
            lay = lay.rotate(st["rot"], Image.BICUBIC, expand=True)
        if st["a"] < 1:
            lay.putalpha(lay.getchannel("A").point(lambda v, a=st["a"]: int(v * a)))
        im.paste(lay, (int(st["cx"] - lay.width / 2), int(st["cy"] - lay.height / 2)), lay)
    return im


def render_intro(t):
    im = G["bg_orange"].copy()
    yr = int(ease_out(t / 0.4) * H)  # o raio "cai" de cima para baixo
    if yr > 0:
        im.paste(G["bolt_layer"].crop((0, 0, W, yr)), (0, 0), G["bolt_layer"].crop((0, 0, W, yr)))
    if 0.35 < t < 0.6:  # clarão do raio
        im = Image.blend(im, Image.new("RGB", (W, H), (255, 245, 230)), 0.75 * (1 - (t - 0.35) / 0.25))
    pf, pn = ease_out((t - 0.45) / 0.45), ease_out((t - 0.6) / 0.45)
    if pf > 0:
        paste_c(im, G["t_feliz"], W / 2 - (1 - pf) * 1100, 700)
    if pn > 0:
        paste_c(im, G["t_natal"], W / 2 + (1 - pn) * 1100, 1000)
    pl = (t - 1.2) / 0.45
    if pl > 0:
        lw = G["logo_white"]
        paste_c(im, lw, W / 2, 1340, s=(560 / lw.width) * (0.6 + 0.4 * ease_back(pl)), alpha=min(pl * 2, 1))
    ps = (t - 1.6) / 0.4
    if ps > 0:
        d = ImageDraw.Draw(im)
        txt = "Entrega de presentes 2026"
        f = G["fonts"]["sub"]
        a = min(ps, 1)
        c = tuple(int(255 * a + ORANGE[i] * (1 - a)) for i in range(3))
        d.text(((W - f.getlength(txt)) / 2, 1460 + 20 * (1 - ease_out(ps))), txt, font=f, fill=c)
    return im


def render_chap(i, t):
    im = G["bg_red"].copy()
    p = ease_out(t / 0.28)
    paste_c(im, G["chap"][i], W / 2, H * 0.47, s=1.0 + 0.5 * (1 - p) + 0.04 * t, alpha=min(t / 0.15, 1))
    d = ImageDraw.Draw(im)
    lw = int(420 * ease_out((t - 0.15) / 0.35))
    if lw > 0:
        yb = H * 0.47 + G["chap"][i].height / 2 + 10
        d.rectangle([W / 2 - lw / 2, yb, W / 2 + lw / 2, yb + 14], fill=WHITE)
    return im


def render_outro(t):
    im = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(im)
    # faixas da marca entrando pela diagonal
    pb = ease_out(t / 0.6)
    off = (1 - pb) * 1400
    d.polygon([(-200 + off, H), (W + 200 + off, H), (W + 200 + off, H - 420), (-200 + off, H - 120)], fill=ORANGE)
    d.polygon([(-200 - off, 0), (W + 200 - off, 0), (W + 200 - off, 140), (-200 - off, 330)], fill=RED)
    lc = G["logo_color"]
    pl = (t - 0.2) / 0.5
    if pl > 0:
        paste_c(im, lc, W / 2, 800, s=(860 / lc.width) * (0.7 + 0.3 * ease_back(pl)), alpha=min(pl * 2, 1))
    f = G["fonts"]["thanks"]
    pt = (t - 0.7) / 0.4
    if pt > 0:
        txt = "Obrigado por fazer parte"
        a = min(pt, 1)
        c = tuple(int(ORANGE[i] * a + 255 * (1 - a)) for i in range(3))
        d.text(((W - f.getlength(txt)) / 2, 1040 + 30 * (1 - ease_out(pt))), txt, font=f, fill=c)
    pn = (t - 1.1) / 0.4
    if pn > 0:
        f2 = G["fonts"]["natal"]
        txt = "Feliz Natal!"
        a = min(pn, 1)
        c = tuple(int(RED[i] * a + 255 * (1 - a)) for i in range(3))
        d.text(((W - f2.getlength(txt)) / 2, 1160 + 30 * (1 - ease_out(pn))), txt, font=f2, fill=c)
    return im


def render_shot(si, t):
    kind, i, dur = G["shots"][si]
    t = max(t, 0.0)
    if kind == "intro":
        return render_intro(t)
    if kind == "chap":
        return render_chap(i, t)
    if kind == "outro":
        return render_outro(t)
    return draw_cards([card_state(i, t)])


# ---------------------------------------------------------------- transições
XS = np.arange(W, dtype=np.float32)[None, :]
YS = np.arange(H, dtype=np.float32)


def mix(A, B, mask):
    a, b = np.asarray(A), np.asarray(B)
    return Image.fromarray(np.where(mask[..., None], b, a))


def t_bolt(p, A, B):
    """Assinatura da marca: borda em zigue-zague de raio varrendo a tela."""
    per, amp = 420.0, 110.0
    e = ease(p)
    base = -500 + e * (W + 1000)
    zig = amp * (2 * np.abs(2 * (YS / per - np.floor(YS / per + 0.5))) - 1)
    edge = base + zig + 0.28 * (YS - H / 2)
    im = mix(A, B, XS < edge[:, None])
    if 0.02 < p < 0.98:
        ys = np.arange(-per, H + per, per / 2)
        pts = [(base + amp * (2 * abs(2 * (y / per - math.floor(y / per + 0.5))) - 1) + 0.28 * (y - H / 2), y) for y in ys]
        d = ImageDraw.Draw(im)
        d.line(pts, fill=RED, width=46, joint="curve")
        d.line(pts, fill=WHITE, width=14, joint="curve")
    return im


def t_iris(p, A, B):
    e = ease(p)
    r = e * 1250
    yy, xx = np.ogrid[0:H, 0:W]
    m = (xx - W / 2) ** 2 + (yy - CARD_CY) ** 2 < r * r
    im = mix(A, B, m)
    if 0.02 < p < 0.98:
        d = ImageDraw.Draw(im)
        d.ellipse([W / 2 - r - 22, CARD_CY - r - 22, W / 2 + r + 22, CARD_CY + r + 22], outline=RED, width=24)
        d.ellipse([W / 2 - r - 6, CARD_CY - r - 6, W / 2 + r + 6, CARD_CY + r + 6], outline=WHITE, width=10)
    return im


def t_strips(p, A, B):
    a, b = np.asarray(A).copy(), np.asarray(B)
    n = 6
    sw = W // n
    edges = []
    for s in range(n):
        q = ease((p - s * 0.07) / (1 - (n - 1) * 0.07))
        off = int((1 - q) * H)
        x0, x1 = s * sw, (s + 1) * sw if s < n - 1 else W
        if off < H:
            a[: H - off, x0:x1] = b[off:, x0:x1]
        edges.append((x0, x1, H - off))
    im = Image.fromarray(a)
    d = ImageDraw.Draw(im)
    for x0, x1, y in edges:
        if 0 < y < H:
            d.rectangle([x0, y - 12, x1, y], fill=ORANGE if (x0 // sw) % 2 else RED)
    return im


def t_swipe(p, A, B):
    """Faixa laranja/vermelha/branca inclinada atravessando a tela."""
    e = ease(p)
    band = 620
    lead = -band + e * (W + 2 * band + 600)
    xs = XS + 0.35 * (YS[:, None] - H / 2)
    a, b = np.asarray(A), np.asarray(B)
    out = np.where((xs < lead - band)[..., None], b, a).copy()
    seg = [(0, 380, ORANGE), (380, 520, RED), (520, 560, WHITE), (560, band, ORANGE_D)]
    for s0, s1, c in seg:
        m = (xs >= lead - s1) & (xs < lead - s0)
        out[m] = c
    return Image.fromarray(out)


def t_flash(p, A, B):
    wh = Image.new("RGB", (W, H), (255, 246, 236))
    if p < 0.5:
        q = ease(p * 2)
        z = 1 + 0.06 * q
        A2 = A.resize((int(W * z), int(H * z)), Image.BILINEAR).crop((int(W * (z - 1) / 2), int(H * (z - 1) / 2), int(W * (z - 1) / 2) + W, int(H * (z - 1) / 2) + H))
        return Image.blend(A2, wh, q)
    q = ease((p - 0.5) * 2)
    return Image.blend(wh, B, q)


def t_shutter(p, A, B):
    n = 8
    bh = H / n
    loc = (YS % bh) / bh                     # posição dentro da faixa 0..1
    idx = np.floor(YS / bh)
    q = np.clip((p - idx * 0.05) / (1 - (n - 1) * 0.05), 0, 1)
    q = np.where(q < 0.5, 4 * q ** 3, 1 - (-2 * q + 2) ** 3 / 2)
    m = np.abs(loc - 0.5) < q / 2
    return mix(A, B, np.repeat(m[:, None], W, axis=1))


def t_cards(kind, p, ia, ib, ta, tb):
    sa, sb = card_state(ia, ta), card_state(ib, tb)
    e = ease(p)
    if kind == "slide":
        sa.update(cx=W / 2 - e * 1250, rot=sa["rot"] + 14 * e)
        sb.update(cx=W / 2 + (1 - e) * 1250, rot=sb["rot"] - 14 * (1 - e))
        return draw_cards([sa, sb])
    if kind == "drop":
        q = ease_back(p)
        sb.update(cy=CARD_CY - (1 - q) * 1500, s=sb["s"] * (1 + 0.08 * (1 - q)), rot=sb["rot"] + 8 * (1 - q))
        sa.update(s=sa["s"] * (1 - 0.06 * e))
        return draw_cards([sa, sb])
    if kind == "flip":
        if p < 0.5:
            sa.update(sx=max(1 - ease(p * 2), 0.0), s=sa["s"] * (1 + 0.05 * ease(p * 2)))
            return draw_cards([sa])
        sb.update(sx=ease((p - 0.5) * 2), s=sb["s"] * (1.05 - 0.05 * ease((p - 0.5) * 2)))
        return draw_cards([sb])
    if kind == "zoom":
        sa.update(s=sa["s"] * (1 + 1.3 * e), a=1 - e)
        sb.update(s=sb["s"] * (0.55 + 0.45 * e), a=min(1, e * 1.6))
        return draw_cards([sb, sa])
    if kind == "spin":
        if p < 0.5:
            q = ease(p * 2)
            sa.update(rot=sa["rot"] - 200 * q, s=sa["s"] * (1 - 0.95 * q))
            return draw_cards([sa])
        q = ease((p - 0.5) * 2)
        sb.update(rot=sb["rot"] + 200 * (1 - q), s=sb["s"] * (0.05 + 0.95 * q))
        return draw_cards([sb])
    raise ValueError(kind)


FRAME_T = {"bolt": t_bolt, "iris": t_iris, "strips": t_strips, "swipe": t_swipe, "flash": t_flash, "shutter": t_shutter}


def snow(im, t):
    s = G["snow"]
    d = ImageDraw.Draw(im)
    ys = (s["y"] + s["v"] * H * t) % (H + 40) - 20
    xs = s["x"] + 22 * np.sin(t * s["f"] + s["ph"])
    for x, y, r in zip(xs, ys, s["s"]):
        d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 252, 246))
    return im


def frame(fi):
    t = fi / FPS
    starts, shots = G["starts"], G["shots"]
    si = max(k for k, s0 in enumerate(starts) if t >= s0 - 1e-9)
    im = None
    for b in (si, si + 1):  # fronteira mais próxima
        if 1 <= b < len(shots) and abs(t - starts[b]) < TD / 2:
            p = (t - (starts[b] - TD / 2)) / TD
            kind = G["trans"][b - 1]
            ta, tb = t - starts[b - 1], t - starts[b]
            if kind in FRAME_T:
                im = FRAME_T[kind](p, render_shot(b - 1, ta), render_shot(b, tb))
            else:
                im = t_cards(kind, p, shots[b - 1][1], shots[b][1], ta, tb)
            break
    if im is None:
        im = render_shot(si, t - starts[si])
    if t < starts[-1]:
        im = snow(im, t)
    else:  # confete da marca no encerramento
        s = G["snow"]
        d = ImageDraw.Draw(im)
        tt = t - starts[-1]
        ys = (s["y"] * 0.5 - 300 + s["v"] * H * tt * 1.4)
        xs = s["x"] + 30 * np.sin(tt * s["f"] * 2 + s["ph"])
        for k, (x, y, r) in enumerate(zip(xs, ys, s["s"])):
            if 0 < y < H and (y < 700 or y > 1300):
                d.rectangle([x - r, y - r * 1.6, x + r, y + r * 1.6], fill=ORANGE if k % 3 else RED)
    return im.tobytes()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("photos"); ap.add_argument("fonts"); ap.add_argument("logo"); ap.add_argument("out")
    ap.add_argument("--cover")
    ap.add_argument("--preview", type=float, nargs="*")
    a = ap.parse_args()
    build(a.photos, a.fonts, a.logo)
    print(f"{len(G['cards'])} fotos, {G['total']:.1f} s")
    if a.preview:
        for t in a.preview:
            Image.frombytes("RGB", (W, H), frame(int(t * FPS))).save(f"{a.out}_{t:.2f}.jpg", quality=88)
        return
    if a.cover:
        Image.frombytes("RGB", (W, H), frame(int(2.6 * FPS))).save(a.cover, quality=92)
    with open(os.path.splitext(a.out)[0] + "_ordem.txt", "w") as fh:
        for si, (kind, i, _) in enumerate(G["shots"]):
            tr = G["trans"][si] if si < len(G["trans"]) else ""
            fh.write(f"{G['starts'][si]:6.1f}s  {kind:5s}  {G['stamps'][i] if kind == 'photo' else (' / '.join(CHAPTERS[i]) if kind == 'chap' else ''):24s} -> {tr}\n")
    n = int(round(G["total"] * FPS))
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
           "-i", "-", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-c:v", "libx264", "-preset", "slow", "-crf", "20",
           "-pix_fmt", "yuv420p", "-profile:v", "high", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart",
           "-t", f"{G['total']:.3f}", a.out]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    with Pool(os.cpu_count()) as pool:
        for k, buf in enumerate(pool.imap(frame, range(n), chunksize=4)):
            proc.stdin.write(buf)
            if k % 300 == 0:
                print(f"  {k}/{n}", flush=True)
    proc.stdin.close()
    raise SystemExit(proc.wait())


if __name__ == "__main__":
    main()
