"""Reels de Natal Contattos+ — colagens 2x2 das fotos da entrega de presentes.

Uso:
  python3 -I render_reels.py FOTOS_DIR FONTS_DIR SAIDA.mp4 [--logo logo.png] [--handle @perfil (opcional)]

Gera vídeo 1080x1920, 30 fps, 45 s, com trilha silenciosa (a música entra pelo
Instagram). Colagem de abertura: 0–3 s. Depois, 15 colagens de 2,5 s com corte
seco em 3,0 s, 5,5 s, 8,0 s ... 38,0 s (grade de 96 BPM, 4 tempos por colagem).
Encerramento: 40,5–45 s.
"""
import argparse, glob, os, re, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

W, H, FPS = 1080, 1920, 30
OPEN_T, STEP_T, TOTAL_T = 3.0, 2.5, 45.0

# Paleta quente natalina (laranja do mascote + vermelho/dourado de Natal).
# Ajuste para as cores oficiais da marca se forem diferentes.
RED_DARK = (74, 10, 18)
RED = (138, 22, 34)
ORANGE = (242, 107, 29)
GOLD = (214, 172, 84)
CREAM = (255, 246, 232)

# Fotos descartadas (de 65 recebidas -> 62 usadas):
#  10.45.31 (3): rosto escondido no abraço e a foto menos nítida do lote
#  10.49.38    : mesma pessoa e mesma pose de 10.49.37 (4) (duplicata)
#  10.50.05    : a mais escura do lote, com reflexo da porta de vidro
DROP = {"10.45.31 (3)", "10.49.38", "10.50.05"}
# Colaboradores da última colagem ("Feliz Natal a todos") trocados a pedido:
# essas fotos trocam de lugar entre si.
SWAP = [("10.50.05 (1)", "10.45.56"), ("10.50.06", "10.49.40")]

CAPTIONS = {  # no máximo 6 palavras por tela
    1: "Um time, muitos sorrisos",
    3: "Gratidão em cada abraço",
    5: "Presentes entregues com carinho",
    7: "Cada pessoa faz a diferença",
    9: "Juntos, o ano foi melhor",
    11: "Obrigado por cada dia",
    13: "Que venha 2027, juntos",
    15: "Feliz Natal a todos",
}


def key(f):
    m = re.search(r"at (\d+)\.(\d+)\.(\d+)(?: \((\d+)\))?", f)
    h, mi, s, n = m.groups()
    return (int(h), int(mi), int(s), int(n or 0))


def stamp(f):
    return re.search(r"at (\d+\.\d+\.\d+(?: \(\d+\))?)", f).group(1)


def grade(im):
    """Correção leve e uniforme: brilho normalizado, toque quente, contraste e saturação suaves."""
    a = np.asarray(im, dtype=np.float32) / 255.0
    lum = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]).mean()
    gamma = np.log(0.53) / np.log(max(min(lum, 0.9), 0.1))
    gamma = float(np.clip(gamma, 0.85, 1.15))
    a = a ** gamma
    a = (a - 0.5) * 1.06 + 0.5                       # contraste
    g = a.mean(axis=2, keepdims=True)
    a = g + (a - g) * 1.06                           # saturação
    a *= np.array([1.035, 1.0, 0.95], dtype=np.float32)  # calor
    return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))


def font(d, name, size):
    return ImageFont.truetype(os.path.join(d, f"Poppins-{name}.ttf"), size)


def background():
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt(((x - W / 2) / W) ** 2 + ((y - H * 0.45) / H) ** 2)
    t = np.clip(r / 0.75, 0, 1)[..., None]
    a = np.array(RED, np.float32) * (1 - t) + np.array(RED_DARK, np.float32) * t
    bg = Image.fromarray(a.astype(np.uint8))
    d = ImageDraw.Draw(bg)
    rng = np.random.default_rng(7)  # pontinhos dourados discretos
    for _ in range(140):
        px, py = rng.integers(0, W), rng.integers(0, H)
        s = rng.choice([1, 1, 2, 2, 3])
        c = tuple(int(v * rng.uniform(0.35, 0.8) + RED_DARK[i] * 0.3) for i, v in enumerate(GOLD))
        d.ellipse([px - s, py - s, px + s, py + s], fill=c)
    return bg


def star(d, cx, cy, r, fill):
    pts = []
    for i in range(8):
        rr = r if i % 2 == 0 else r * 0.28
        ang = np.pi / 4 * i - np.pi / 2
        pts.append((cx + rr * np.cos(ang), cy + rr * np.sin(ang)))
    d.polygon(pts, fill=fill)


def centered(d, y, text, f, fill, **kw):
    w = d.textlength(text, font=f)
    d.text(((W - w) / 2, y), text, font=f, fill=fill, **kw)


# Grade 2x2 com fotos inteiras (3:4) — nenhuma foto é recortada, então nenhum rosto é cortado.
MARGIN, GUT = 46, 10
CW = (W - 2 * MARGIN - GUT) // 2
CH = round(CW * 4 / 3)
GX = (W - (2 * CW + GUT)) // 2
GY = 300


def collage(bg, photos, fonts, idx):
    im = bg.copy()
    d = ImageDraw.Draw(im)
    n = len(photos)
    rows = 2 if n > 2 else 1
    gy = GY if rows == 2 else GY + (CH + GUT) // 2
    gw, gh = 2 * CW + GUT, rows * CH + (rows - 1) * GUT
    # moldura/espaçamento dourado fino
    d.rectangle([GX - 4, gy - 4, GX + gw + 3, gy + gh + 3], fill=GOLD)
    for k, p in enumerate(photos):
        x = GX + (k % 2) * (CW + GUT)
        y = gy + (k // 2) * (CH + GUT)
        im.paste(p.resize((CW, CH), Image.LANCZOS), (x, y))
    # ornamento do topo
    star(d, W / 2, 112, 16, GOLD)
    d.line([W / 2 - 150, 112, W / 2 - 34, 112], fill=GOLD, width=2)
    d.line([W / 2 + 34, 112, W / 2 + 150, 112], fill=GOLD, width=2)
    if idx in CAPTIONS:
        centered(d, 168, CAPTIONS[idx], fonts["cap"], CREAM)
    return im


def title_overlay(base, fonts):
    """'Feliz Natal' em destaque, numa faixa sobre a linha do tronco/presentes da 1ª fileira."""
    im = base.copy().convert("RGBA")
    band = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(band)
    cy, bh = 815, 250
    d.rectangle([0, cy - bh // 2, W, cy + bh // 2], fill=RED + (225,))
    d.line([0, cy - bh // 2 + 8, W, cy - bh // 2 + 8], fill=GOLD + (255,), width=3)
    d.line([0, cy + bh // 2 - 8, W, cy + bh // 2 - 8], fill=GOLD + (255,), width=3)
    f = fonts["title"]
    text = "Feliz Natal"
    tw = d.textlength(text, font=f)
    asc, desc = f.getmetrics()
    ty = cy - (asc + desc) / 2 + 6
    d.text(((W - tw) / 2 + 4, ty + 5), text, font=f, fill=(40, 5, 10, 160))
    d.text(((W - tw) / 2, ty), text, font=f, fill=CREAM + (255,))
    star(d, (W - tw) / 2 - 46, cy, 20, GOLD + (255,))
    star(d, (W + tw) / 2 + 46, cy, 20, GOLD + (255,))
    return Image.alpha_composite(im, band).convert("RGB")


def closing(bg, fonts, logo_path, handle):
    im = bg.copy()
    d = ImageDraw.Draw(im)
    cy = 830
    if logo_path:
        # logo oficial (fundo branco) sobre um cartão branco com borda dourada
        lg = Image.open(logo_path).convert("RGBA")
        sc = 760 / lg.width
        lg = lg.resize((760, round(lg.height * sc)), Image.LANCZOS)
        pad = 44
        cw, ch = lg.width + 2 * pad, lg.height + 2 * pad
        x0, y0 = (W - cw) // 2, cy - ch // 2
        d.rounded_rectangle([x0 - 5, y0 - 5, x0 + cw + 5, y0 + ch + 5], 34, fill=GOLD)
        d.rounded_rectangle([x0, y0, x0 + cw, y0 + ch], 30, fill=(255, 255, 255))
        im.paste(lg, (x0 + pad, y0 + pad), lg)
        d = ImageDraw.Draw(im)
        y_after = y0 + ch + 80
    else:
        # Marca em texto (substituir pelo logo oficial com --logo)
        f = fonts["logo"]
        base, plus = "Contattos", "+"
        wb, wp = d.textlength(base, font=f), d.textlength(plus, font=f)
        x0 = (W - wb - wp) / 2
        asc, desc = f.getmetrics()
        d.text((x0, cy - asc / 2 - 20), base, font=f, fill=CREAM)
        d.text((x0 + wb, cy - asc / 2 - 20), plus, font=f, fill=ORANGE)
        y_after = cy + 120
    d.line([W / 2 - 90, y_after, W / 2 + 90, y_after], fill=GOLD, width=3)
    centered(d, y_after + 40, "Obrigado por fazer parte", fonts["thanks"], CREAM)
    if handle:
        centered(d, y_after + 175, handle, fonts["handle"], GOLD)
    star(d, W / 2, 560, 22, GOLD)
    return im


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("photos")
    ap.add_argument("fonts")
    ap.add_argument("out")
    ap.add_argument("--logo")
    ap.add_argument("--handle", default=None)
    ap.add_argument("--cover")
    a = ap.parse_args()

    files = sorted(glob.glob(os.path.join(a.photos, "*.jp*g")), key=key)
    files = [f for f in files if stamp(f) not in DROP]
    assert len(files) == 62, len(files)
    pos = {stamp(f): i for i, f in enumerate(files)}
    for x, y in SWAP:
        files[pos[x]], files[pos[y]] = files[pos[y]], files[pos[x]]
    photos = [grade(ImageOps.exif_transpose(Image.open(f)).convert("RGB").resize((960, 1280), Image.LANCZOS))
              for f in files]
    groups = [photos[i:i + 4] for i in range(0, 62, 4)]  # 15x4 + 1x2
    with open(os.path.splitext(a.out)[0] + "_colagens.txt", "w") as fh:
        for gi in range(len(groups)):
            fh.write(f"Colagem {gi + 1:2d}: " + " | ".join(stamp(f) for f in files[gi * 4:gi * 4 + 4]) + "\n")

    fonts = {
        "title": font(a.fonts, "ExtraBold", 148),
        "cap": font(a.fonts, "SemiBold", 62),
        "logo": font(a.fonts, "ExtraBold", 140),
        "thanks": font(a.fonts, "SemiBold", 70),
        "handle": font(a.fonts, "Bold", 58),
    }
    bg = background()
    slides = [collage(bg, g, fonts, i) for i, g in enumerate(groups)]
    opening = title_overlay(slides[0], fonts)
    end = closing(bg, fonts, a.logo, a.handle)
    if a.cover:
        opening.save(a.cover, quality=92)

    starts = [0.0] + [OPEN_T + STEP_T * i for i in range(len(slides) - 1)]
    end_start = starts[-1] + STEP_T  # 40,5 s
    black = Image.new("RGB", (W, H), (0, 0, 0))

    def zoom(img, t, dur):  # leve aproximação contínua para dar vida, sem transição
        s = 1.0 + 0.025 * min(t / dur, 1.0)
        if s <= 1.0005:
            return img
        nw, nh = round(W * s), round(H * s)
        z = img.resize((nw, nh), Image.BILINEAR)
        l, t0 = (nw - W) // 2, (nh - H) // 2
        return z.crop((l, t0, l + W, t0 + H))

    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
           "-r", str(FPS), "-i", "-", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
           "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-profile:v", "high",
           "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", "-t", str(TOTAL_T), a.out]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    nframes = int(TOTAL_T * FPS)
    for fi in range(nframes):
        t = fi / FPS
        if t < end_start:
            si = max(i for i, s0 in enumerate(starts) if t >= s0 - 1e-6)
            dur = OPEN_T if si == 0 else STEP_T
            src = opening if si == 0 else slides[si]
            frame = zoom(src, t - starts[si], dur)
            if t < 0.4:  # fade rápido de abertura
                frame = Image.blend(black, frame, t / 0.4)
        else:
            te = t - end_start
            frame = end
            if te < 0.5:  # fade rápido para o encerramento
                last = zoom(slides[-1], STEP_T, STEP_T)
                frame = Image.blend(last, end, te / 0.5)
            if TOTAL_T - t < 0.5:
                frame = Image.blend(black, frame, (TOTAL_T - t) / 0.5)
        p.stdin.write(frame.tobytes())
    p.stdin.close()
    sys.exit(p.wait())


if __name__ == "__main__":
    main()
