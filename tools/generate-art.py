#!/usr/bin/env python3
"""
Procedural hand-drawn cartoon sprite generator for WaveWorld (79 missing/replacement sprites).

Generates cohesive, bold-ink, cel-shaded 2D RGBA PNG sprites matching WaveWorld's
matched source assets (run_000.png, houseTall.png, wave large basic 3.png,
jump_0001_Layer-2.png, speed 1.png, rock 1 spikes.png) at exact shipped aspect ratios
(<= 512 px on the long side), plus tools/custom-art/index.json and a visual contact sheet.

Usage:
    /home/antigravity/sources/.venv/bin/python tools/generate-art.py
"""

from __future__ import annotations

import json
import math
import os
import random
import re
from pathlib import Path
from typing import Callable, Iterable, List, Sequence, Tuple

from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "tools" / "custom-art"
INDEX_PATH = OUT_DIR / "index.json"
CONTACT_SHEET_PATH = Path(
    "/home/antigravity/.gemini/jetski/brain/"
    "v1/default/jetski_remote_agents_3p_devbox/"
    "d058cdbd-10db-41cb-8fc0-fdd598d4d427/scratch/art-contact-sheet.png"
)

# Palette sampled/aligned with WaveWorld source PNGs
INK = (28, 25, 23, 255)          # #1C1917 — crisp dark cartoon ink
INK_SOFT = (46, 42, 39, 255)     # #2E2A27 — houseTall/wave softer charcoal ink
WHITE = (255, 255, 255, 255)
CREAM = (247, 235, 218, 255)     # #F7EBDA — wave large basic 3 foam
CREAM_SH = (224, 206, 182, 255)

# Player palette (run_000.png)
P_SKIN = (237, 224, 216, 255)
P_SKIN_SH = (218, 198, 187, 255)
P_BLUSH = (240, 184, 174, 255)
P_FRECKLE = (158, 122, 102, 255)
P_HAIR = (84, 50, 31, 255)
P_CAP_RED = (200, 31, 26, 255)
P_CAP_WHITE = (229, 229, 229, 255)
P_CAP_GREEN = (19, 155, 29, 255)
P_CAP_BILL = (212, 212, 212, 255)
P_PROP = (228, 204, 24, 255)
P_PROP_SH = (176, 150, 12, 255)
P_SHIRT_CYAN = (182, 239, 242, 255)
P_SHIRT_SH = (140, 209, 214, 255)
P_SHORTS = (69, 110, 62, 255)
P_SHORTS_CUFF = (34, 64, 28, 255)
P_SHOE = (208, 208, 210, 255)
P_SHOE_SH = (164, 166, 170, 255)

# Wave palette (wave large basic 3.png)
W_SLATE = (65, 75, 89, 255)
W_SLATE_DARK = (46, 54, 66, 255)
W_SLATE_LIGHT = (92, 106, 124, 255)

# House palette (houseTall.png)
H_PLASTER = (215, 212, 208, 255)
H_PLASTER_SH = (186, 182, 176, 255)
H_ROOF = (138, 96, 53, 255)
H_ROOF_DARK = (104, 70, 37, 255)
H_TIMBER = (94, 43, 25, 255)
H_WINDOW = (85, 102, 107, 255)
H_WINDOW_HI = (128, 150, 156, 255)
H_CHIMNEY = (140, 52, 58, 255)
H_CHIMNEY_DARK = (104, 34, 40, 255)
H_TORN = (120, 95, 82, 255)
H_TORN_DARK = (86, 66, 56, 255)

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_ROUND = "/usr/share/fonts/opentype/tlwg/Loma-Bold.otf"

Point = Tuple[float, float]


def sanitize_key(sprite_name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", sprite_name.lower()).strip("_")


def load_font(path: str, size: int) -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype(path, max(8, int(size)))
    except OSError:
        return ImageFont.load_default()


# ---------------------------------------------------------------------------
# Smooth vector/cel-shading helpers (PIL supersampled)
# ---------------------------------------------------------------------------

def catmull_rom(points: Sequence[Point], closed: bool = True, samples: int = 12) -> List[Point]:
    pts = list(points)
    n = len(pts)
    if n < 3:
        return pts
    out: List[Point] = []
    count = n if closed else n - 1
    for i in range(count):
        if closed:
            p0 = pts[(i - 1) % n]
            p1 = pts[i]
            p2 = pts[(i + 1) % n]
            p3 = pts[(i + 2) % n]
        else:
            p0 = pts[max(0, i - 1)]
            p1 = pts[i]
            p2 = pts[min(n - 1, i + 1)]
            p3 = pts[min(n - 1, i + 2)]
        for s in range(samples):
            t = s / samples
            t2 = t * t
            t3 = t2 * t
            x = 0.5 * (
                (2 * p1[0])
                + (-p0[0] + p2[0]) * t
                + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
                + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
            )
            y = 0.5 * (
                (2 * p1[1])
                + (-p0[1] + p2[1]) * t
                + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
                + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
            )
            out.append((x, y))
    if not closed:
        out.append(pts[-1])
    return out


def cubic_bezier(p0: Point, p1: Point, p2: Point, p3: Point, n: int = 24) -> List[Point]:
    pts: List[Point] = []
    for i in range(n + 1):
        t = i / n
        u = 1.0 - t
        x = u**3 * p0[0] + 3 * u**2 * t * p1[0] + 3 * u * t**2 * p2[0] + t**3 * p3[0]
        y = u**3 * p0[1] + 3 * u**2 * t * p1[1] + 3 * u * t**2 * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


def quad_bezier(p0: Point, p1: Point, p2: Point, n: int = 18) -> List[Point]:
    pts: List[Point] = []
    for i in range(n + 1):
        t = i / n
        u = 1.0 - t
        pts.append((u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
                    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]))
    return pts


def rot_pt(pt: Point, cx: float, cy: float, angle_rad: float) -> Point:
    ca, sa = math.cos(angle_rad), math.sin(angle_rad)
    dx, dy = pt[0] - cx, pt[1] - cy
    return (cx + dx * ca - dy * sa, cy + dx * sa + dy * ca)


def stroke_closed(draw: ImageDraw.ImageDraw, pts: Sequence[Point], color: Tuple, width: float) -> None:
    if len(pts) < 2 or width <= 0:
        return
    w = max(1, int(round(width)))
    r = w / 2.0
    seq = list(pts) + [pts[0]]
    draw.line(seq, fill=color, width=w, joint="curve")
    for p in pts[:: max(1, len(pts) // 24)]:
        draw.ellipse((p[0] - r, p[1] - r, p[0] + r, p[1] + r), fill=color)


def stroke_open(draw: ImageDraw.ImageDraw, pts: Sequence[Point], color: Tuple, width: float) -> None:
    if len(pts) < 2 or width <= 0:
        return
    w = max(1, int(round(width)))
    r = w / 2.0
    draw.line(list(pts), fill=color, width=w, joint="curve")
    for p in (pts[0], pts[-1]):
        draw.ellipse((p[0] - r, p[1] - r, p[0] + r, p[1] + r), fill=color)


def fill_and_ink(
    base: Image.Image,
    pts: Sequence[Point],
    fill: Tuple,
    outline: Tuple = INK,
    width: float = 12,
    shade_fn: Callable[[Image.Image, ImageDraw.ImageDraw], None] | None = None,
) -> None:
    """Fill polygon, optionally draw clipped cel shading/stripes inside it, then stroke cleanly."""
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    ld.polygon(list(pts), fill=fill)
    if shade_fn is not None:
        alpha_mask = layer.split()[3]
        detail = Image.new("RGBA", base.size, (0, 0, 0, 0))
        dd = ImageDraw.Draw(detail)
        shade_fn(detail, dd)
        detail_alpha = detail.split()[3]
        # Intersect detail alpha with shape alpha
        clipped_alpha = Image.eval(Image.new("L", base.size, 0), lambda v: v)
        from PIL import ImageChops
        clipped_alpha = ImageChops.multiply(alpha_mask, detail_alpha)
        detail.putalpha(clipped_alpha)
        layer.alpha_composite(detail)
    base.alpha_composite(layer)
    if width > 0:
        bd = ImageDraw.Draw(base)
        stroke_closed(bd, pts, outline, width)


def draw_inked_ellipse(
    base: Image.Image,
    bbox: Tuple[float, float, float, float],
    fill: Tuple,
    outline: Tuple = INK,
    width: float = 12,
    shade_fn: Callable[[Image.Image, ImageDraw.ImageDraw], None] | None = None,
) -> None:
    x0, y0, x1, y1 = bbox
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    rx, ry = (x1 - x0) / 2, (y1 - y0) / 2
    pts = [(cx + rx * math.cos(2 * math.pi * i / 48), cy + ry * math.sin(2 * math.pi * i / 48)) for i in range(48)]
    fill_and_ink(base, pts, fill, outline, width, shade_fn)


def draw_inked_capsule(
    draw: ImageDraw.ImageDraw,
    p0: Point,
    p1: Point,
    radius: float,
    fill: Tuple,
    outline: Tuple = INK,
    ink_w: float = 12,
) -> None:
    stroke_open(draw, [p0, p1], outline, radius * 2 + ink_w * 2)
    stroke_open(draw, [p0, p1], fill, radius * 2)


def make_canvas(w: int, h: int, ss: int = 3) -> Tuple[Image.Image, int]:
    return Image.new("RGBA", (w * ss, h * ss), (0, 0, 0, 0)), ss


def finalize(img: Image.Image, w: int, h: int) -> Image.Image:
    return img.resize((w, h), Image.LANCZOS)


def draw_text_outlined(
    draw: ImageDraw.ImageDraw,
    xy: Point,
    text: str,
    font: ImageFont.FreeTypeFont,
    fill: Tuple,
    outline: Tuple = INK,
    stroke_width: int = 8,
    anchor: str = "mm",
) -> None:
    draw.text(xy, text, font=font, fill=fill, anchor=anchor, stroke_width=stroke_width, stroke_fill=outline)


def add_glow_behind(base: Image.Image, center: Point, radius: float, color: Tuple[int, int, int], max_alpha: int) -> Image.Image:
    glow = Image.new("RGBA", base.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    steps = 16
    for i in range(steps, 0, -1):
        t = i / steps
        r = radius * t
        a = int(max_alpha * ((1.0 - t) ** 1.6))
        if a > 0:
            gd.ellipse((center[0] - r, center[1] - r, center[0] + r, center[1] + r), fill=(*color, a))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=radius * 0.12))
    out = glow.copy()
    out.alpha_composite(base)
    return out


# ---------------------------------------------------------------------------
# 1. Sky backdrop: back (2) — 512 x 384 (horizontally seamless!)
# ---------------------------------------------------------------------------

def gen_back_2(w: int = 512, h: int = 384) -> Image.Image:
    img = Image.new("RGBA", (w, h), (0, 0, 0, 255))
    px = img.load()
    # Soft daytime sky matching WaveWorld's blue-grey mountains & white clouds
    stops = [
        (0.00, (92, 174, 229)),   # #5CAEE5 zenith
        (0.45, (134, 198, 238)),  # #86C6EE mid-sky
        (0.78, (186, 224, 246)),  # #BAE0F6 lower sky
        (1.00, (218, 239, 250)),  # #DAEFFA horizon mist
    ]
    for y in range(h):
        t = y / max(1, h - 1)
        for i in range(len(stops) - 1):
            t0, c0 = stops[i]
            t1, c1 = stops[i + 1]
            if t0 <= t <= t1:
                u = (t - t0) / (t1 - t0)
                u = u * u * (3 - 2 * u)
                r = int(round(c0[0] + (c1[0] - c0[0]) * u))
                g = int(round(c0[1] + (c1[1] - c0[1]) * u))
                b = int(round(c0[2] + (c1[2] - c0[2]) * u))
                break
        # Subtle periodic horizontal shimmer (period = w so seamless tiling!)
        for x in range(w):
            ang = 2 * math.pi * x / w
            wave = math.sin(ang * 2 + y * 0.03) * 2.5 + math.cos(ang * 3 - y * 0.02) * 1.5
            att = max(0.0, 1.0 - abs(t - 0.65) * 2.2)
            d = wave * att
            px[x, y] = (
                max(0, min(255, int(r + d))),
                max(0, min(255, int(g + d))),
                max(0, min(255, int(b + d * 0.5))),
                255,
            )

    # Wispy seamless distant cirrus clouds (drawn wrapped at x, x-w, x+w)
    wisps = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wisps)
    cloud_specs = [
        (80, 95, 95, 16, 46),
        (270, 68, 120, 14, 40),
        (465, 130, 88, 15, 42),
        (170, 185, 135, 18, 34),
        (410, 225, 110, 16, 30),
        (30, 255, 105, 18, 28),
    ]
    for cx, cy, rx, ry, alpha in cloud_specs:
        for ox in (-w, 0, w):
            wd.ellipse((cx + ox - rx, cy - ry, cx + ox + rx, cy + ry), fill=(246, 251, 255, alpha))
            wd.ellipse((cx + ox - rx * 0.55, cy - ry * 1.35, cx + ox + rx * 0.45, cy + ry * 0.6), fill=(252, 254, 255, alpha // 2 + 8))
    wisps = wisps.filter(ImageFilter.GaussianBlur(radius=9))
    img.alpha_composite(wisps)

    # Subtle glowing horizon sun haze (soft center-right warmth, edge-safe)
    sun = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sun)
    for ox in (-w, 0, w):
        for r, a in ((165, 16), (110, 20), (62, 26)):
            sd.ellipse((256 + ox - r, 238 - r, 256 + ox + r, 238 + r), fill=(255, 248, 226, a))
    sun = sun.filter(ImageFilter.GaussianBlur(radius=18))
    img.alpha_composite(sun)
    return img


# ---------------------------------------------------------------------------
# 2. Player jump / fall / return poses: 265 x 512
# ---------------------------------------------------------------------------

def _draw_propeller_cap(base: Image.Image, head_cx: float, head_top: float, s: float, tilt: float, prop_phase: float) -> None:
    """Draw the signature red/white/green propeller beanie perched above the eyes (matching run_000.png)."""
    def rp(x: float, y: float) -> Point:
        return rot_pt((head_cx + x * s, head_top + y * s), head_cx, head_top + 28 * s, tilt)

    # Backward bill (left side)
    bill = [rp(-42, 34), rp(-86, 54), rp(-92, 68), rp(-74, 70), rp(-34, 48)]
    fill_and_ink(base, catmull_rom(bill, True, 8), P_CAP_BILL, INK, 6.5 * s)

    # Main dome base (clipped 3-panel colors: green back, white center, red front)
    dome = catmull_rom([
        rp(-48, 36), rp(-46, 6), rp(-16, -18), rp(22, -20), rp(54, 4), rp(54, 34), rp(0, 36)
    ], True, 10)

    def panels(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        dd.polygon([rp(-65, -28), rp(-10, -28), rp(-14, 52), rp(-65, 52)], fill=P_CAP_GREEN)
        dd.polygon([rp(18, -28), rp(72, -28), rp(72, 52), rp(20, 52)], fill=P_CAP_RED)
        # Subtle sheen on white panel
        dd.ellipse((head_cx - 8 * s, head_top - 14 * s, head_cx + 16 * s, head_top + 6 * s), fill=(250, 250, 250, 145))

    fill_and_ink(base, dome, P_CAP_WHITE, INK, 6.5 * s, panels)

    # Small curved red front visor line sitting above the brow
    brim = [rp(14, 24), rp(46, 20), rp(62, 28), rp(54, 35), rp(16, 34)]
    fill_and_ink(base, catmull_rom(brim, True, 6), P_CAP_RED, INK, 6.0 * s)

    # Propeller hub & spinning blades
    hub = rp(0, -22)
    span_l = 54 * s * (0.72 + 0.28 * math.cos(prop_phase))
    span_r = 54 * s * (0.72 - 0.28 * math.cos(prop_phase))
    tilt_p = tilt - 0.14 + 0.18 * math.sin(prop_phase)
    bl = rot_pt((hub[0] - span_l, hub[1] - 4 * s), hub[0], hub[1], tilt_p)
    br = rot_pt((hub[0] + span_r, hub[1] - 4 * s), hub[0], hub[1], tilt_p)
    b_l_poly = catmull_rom([
        hub,
        rot_pt((hub[0] - span_l * 0.65, hub[1] - 12 * s), hub[0], hub[1], tilt_p),
        bl,
        rot_pt((hub[0] - span_l * 0.65, hub[1] + 5 * s), hub[0], hub[1], tilt_p),
    ], True, 8)
    b_r_poly = catmull_rom([
        hub,
        rot_pt((hub[0] + span_r * 0.65, hub[1] - 12 * s), hub[0], hub[1], tilt_p),
        br,
        rot_pt((hub[0] + span_r * 0.65, hub[1] + 5 * s), hub[0], hub[1], tilt_p),
    ], True, 8)
    fill_and_ink(base, b_l_poly, P_PROP, INK, 5.0 * s)
    fill_and_ink(base, b_r_poly, P_PROP_SH, INK, 5.0 * s)
    draw_inked_ellipse(base, (hub[0] - 9 * s, hub[1] - 9 * s, hub[0] + 9 * s, hub[1] + 9 * s), P_CAP_RED, INK, 5.0 * s)


def _draw_kid_head(base: Image.Image, cx: float, cy: float, s: float, tilt: float, expr: str) -> None:
    def rp(x: float, y: float) -> Point:
        return rot_pt((cx + x * s, cy + y * s), cx, cy, tilt)

    # Back hair tuft
    hair_back = catmull_rom([rp(-48, -30), rp(-58, 12), rp(-40, 32), rp(-22, 18), rp(-26, -24)], True, 8)
    fill_and_ink(base, hair_back, P_HAIR, INK, 6.0 * s)

    # Face contour (friendly slightly oblong profile facing right-3/4 matching run_000.png)
    face = catmull_rom([
        rp(-38, -28), rp(28, -34), rp(50, -4), rp(50, 24), rp(34, 48), rp(-4, 52), rp(-34, 34), rp(-42, 4)
    ], True, 10)

    def face_details(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Soft curved underside jaw shadow
        dd.ellipse((cx - 56 * s, cy + 30 * s, cx + 18 * s, cy + 72 * s), fill=(214, 194, 182, 150))
        # Subtle rosy cheek / nose blush
        nb = rp(38, 14)
        dd.ellipse((nb[0] - 11 * s, nb[1] - 7 * s, nb[0] + 13 * s, nb[1] + 9 * s), fill=(242, 192, 184, 210))
        # Cute freckles matching run_000.png
        for fx, fy in ((8, 22), (16, 26), (24, 20), (14, 32), (22, 30), (3, 28)):
            fp = rp(fx, fy)
            dd.ellipse((fp[0] - 2.1 * s, fp[1] - 2.1 * s, fp[0] + 2.1 * s, fp[1] + 2.1 * s), fill=P_FRECKLE)

    fill_and_ink(base, face, P_SKIN, INK, 6.5 * s, face_details)

    bd = ImageDraw.Draw(base)
    # Ear
    ep = rp(-26, 12)
    draw_inked_ellipse(base, (ep[0] - 10 * s, ep[1] - 13 * s, ep[0] + 8 * s, ep[1] + 13 * s), P_SKIN, INK, 5.2 * s)
    bd = ImageDraw.Draw(base)
    stroke_open(bd, [rp(-30, 8), rp(-25, 14), rp(-29, 20)], INK, 3.6 * s)

    # Spiky bangs tucked slightly higher right beneath the cap brim
    bangs = catmull_rom([rp(12, -38), rp(46, -46), rp(72, -38), rp(56, -28), rp(66, -22), rp(34, -24), rp(18, -26)], True, 6)
    fill_and_ink(base, bangs, P_HAIR, INK, 5.0 * s)

    # Cute rounded button nose
    bd = ImageDraw.Draw(base)
    stroke_open(bd, catmull_rom([rp(38, 6), rp(49, 11), rp(46, 18), rp(37, 19)], False, 6), INK, 4.4 * s)

    # Expressive eyes & brows (100% clear below cap!)
    if expr == "idle":
        for ex in (8, 34):
            p = rp(ex, -2)
            bd.ellipse((p[0] - 5.2 * s, p[1] - 9.5 * s, p[0] + 5.2 * s, p[1] + 9.5 * s), fill=INK)
            bd.ellipse((p[0] - 2.0 * s, p[1] - 5.5 * s, p[0] + 2.2 * s, p[1] - 1.0 * s), fill=WHITE)
        stroke_open(bd, [rp(-2, -17), rp(14, -19)], INK, 5.0 * s)
        stroke_open(bd, [rp(26, -17), rp(41, -15)], INK, 5.0 * s)
        stroke_open(bd, [rp(14, 34), rp(28, 37), rp(38, 32)], INK, 4.4 * s)
    elif expr == "jump":
        for ex in (8, 34):
            p = rp(ex, -3)
            bd.ellipse((p[0] - 5.6 * s, p[1] - 10.5 * s, p[0] + 5.6 * s, p[1] + 10.5 * s), fill=INK)
            bd.ellipse((p[0] - 2.2 * s, p[1] - 6.0 * s, p[0] + 2.4 * s, p[1] - 1.2 * s), fill=WHITE)
        stroke_open(bd, [rp(-3, -21), rp(14, -24)], INK, 5.0 * s)
        stroke_open(bd, [rp(27, -23), rp(42, -19)], INK, 5.0 * s)
        mouth = catmull_rom([rp(12, 28), rp(38, 28), rp(34, 44), rp(16, 42)], True, 6)
        fill_and_ink(base, mouth, (175, 58, 56, 255), INK, 4.2 * s)
        bd = ImageDraw.Draw(base)
        stroke_open(bd, [rp(16, 31), rp(34, 31)], WHITE, 4.0 * s)
    else:  # fall — wide-eyed panicked!
        for ex in (8, 34):
            p = rp(ex, -2)
            bd.ellipse((p[0] - 10.5 * s, p[1] - 12 * s, p[0] + 10.5 * s, p[1] + 12 * s), fill=WHITE, outline=INK, width=max(2, int(4.6 * s)))
            bd.ellipse((p[0] - 3.5 * s, p[1] - 3.5 * s, p[0] + 4.2 * s, p[1] + 4.2 * s), fill=INK)
        stroke_open(bd, [rp(-4, -21), rp(12, -26)], INK, 5.0 * s)
        stroke_open(bd, [rp(26, -25), rp(44, -19)], INK, 5.0 * s)
        mouth = catmull_rom([rp(14, 26), rp(36, 25), rp(38, 45), rp(12, 46)], True, 8)
        fill_and_ink(base, mouth, (132, 34, 38, 255), INK, 4.6 * s)


def _draw_striped_torso(base: Image.Image, p_top: Point, p_bot: Point, w_top: float, w_bot: float, s: float) -> None:
    dx, dy = p_bot[0] - p_top[0], p_bot[1] - p_top[1]
    L = math.hypot(dx, dy) or 1.0
    # Ensure perpendicular normal points RIGHT (+x) so back-side shadow stays on LEFT!
    nx, ny = dy / L, -dx / L
    if nx < 0:
        nx, ny = -nx, -ny
    poly = catmull_rom([
        (p_top[0] - nx * w_top * 0.5, p_top[1] - ny * w_top * 0.5),
        (p_top[0] + nx * w_top * 0.5, p_top[1] + ny * w_top * 0.5),
        (p_bot[0] + nx * w_bot * 0.5, p_bot[1] + ny * w_bot * 0.5),
        (p_bot[0] - nx * w_bot * 0.5, p_bot[1] - ny * w_bot * 0.5),
    ], True, 8)

    def stripes(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Clean horizontal white stripes across the full width of the tee
        for k in (0.18, 0.50, 0.80):
            cx = p_top[0] + dx * k
            cy = p_top[1] + dy * k
            cx2 = p_top[0] + dx * (k + 0.16)
            cy2 = p_top[1] + dy * (k + 0.16)
            sw = max(w_top, w_bot) * 0.9
            dd.polygon([
                (cx - nx * sw, cy - ny * sw),
                (cx + nx * sw, cy + ny * sw),
                (cx2 + nx * sw, cy2 + ny * sw),
                (cx2 - nx * sw, cy2 - ny * sw),
            ], fill=WHITE)
        # Soft back-side (left edge) cel shadow tinted cool cyan-grey
        dd.polygon([
            (p_top[0] - nx * w_top * 0.70, p_top[1] - ny * w_top * 0.70),
            (p_top[0] - nx * w_top * 0.24, p_top[1] - ny * w_top * 0.24),
            (p_bot[0] - nx * w_bot * 0.22, p_bot[1] - ny * w_bot * 0.22),
            (p_bot[0] - nx * w_bot * 0.70, p_bot[1] - ny * w_bot * 0.70),
        ], fill=(104, 166, 178, 52))

    fill_and_ink(base, poly, P_SHIRT_CYAN, INK, 6.5 * s, stripes)


def _draw_shoe(base: Image.Image, heel: Point, angle: float, s: float, flip: float = 1.0) -> None:
    def rp(x: float, y: float) -> Point:
        return rot_pt((heel[0] + x * s * flip, heel[1] + y * s), heel[0], heel[1], angle)

    shoe = catmull_rom([rp(-16, -6), rp(2, -16), rp(28, -4), rp(54, 4), rp(52, 22), rp(-14, 22)], True, 8)
    fill_and_ink(base, shoe, P_SHOE, INK, 5.8 * s)
    bd = ImageDraw.Draw(base)
    stroke_open(bd, [rp(-12, 14), rp(50, 14)], INK, 4.2 * s)
    for k in range(3):
        stroke_open(bd, [rp(4 + k * 11, -3), rp(9 + k * 11, 2)], INK_SOFT, 2.8 * s)


def _draw_arm(base: Image.Image, shoulder: Point, elbow: Point, wrist: Point, s: float, draw_sleeve: bool = True) -> None:
    # Draw forearm + upper arm cleanly in one silhouette layer so joints look seamless
    bd = ImageDraw.Draw(base)
    stroke_open(bd, [shoulder, elbow, wrist], INK, 20 * s + 12 * s)
    stroke_open(bd, [shoulder, elbow, wrist], P_SKIN, 20 * s)
    # Little cartoon hand with palm
    dx, dy = wrist[0] - elbow[0], wrist[1] - elbow[1]
    ang = math.atan2(dy, dx)
    palm = (wrist[0] + math.cos(ang) * 12 * s, wrist[1] + math.sin(ang) * 12 * s)
    draw_inked_ellipse(base, (palm[0] - 11 * s, palm[1] - 10 * s, palm[0] + 11 * s, palm[1] + 10 * s), P_SKIN, INK, 5.2 * s)
    if draw_sleeve:
        udx, udy = elbow[0] - shoulder[0], elbow[1] - shoulder[1]
        uL = math.hypot(udx, udy) or 1.0
        ux, uy = udx / uL, udy / uL
        nx, ny = -uy, ux
        s_start = (shoulder[0] - ux * 12 * s, shoulder[1] - uy * 12 * s)
        s_end = (shoulder[0] + ux * 28 * s, shoulder[1] + uy * 28 * s)
        # Tapered sleeve rectangle + rounded shoulder cap + crisp narrow white cuff band (matches run_000.png!)
        sw = 15.5 * s
        sleeve_poly = [
            (s_start[0] - nx * sw, s_start[1] - ny * sw),
            (s_start[0] + nx * sw, s_start[1] + ny * sw),
            (s_end[0] + nx * sw, s_end[1] + ny * sw),
            (s_end[0] - nx * sw, s_end[1] - ny * sw),
        ]
        fill_and_ink(base, sleeve_poly, P_SHIRT_CYAN, INK, 5.8 * s)
        draw_inked_ellipse(base, (shoulder[0] - 16 * s, shoulder[1] - 16 * s, shoulder[0] + 16 * s, shoulder[1] + 16 * s), P_SHIRT_CYAN, INK, 5.6 * s)
        # Fill seamless interior over shoulder seam
        ImageDraw.Draw(base).polygon(sleeve_poly, fill=P_SHIRT_CYAN)
        c0 = (s_end[0] - ux * 6 * s, s_end[1] - uy * 6 * s)
        c1 = (s_end[0] + ux * 6 * s, s_end[1] + uy * 6 * s)
        cw = 17.5 * s
        cuff_poly = [
            (c0[0] - nx * cw, c0[1] - ny * cw),
            (c0[0] + nx * cw, c0[1] + ny * cw),
            (c1[0] + nx * cw, c1[1] + ny * cw),
            (c1[0] - nx * cw, c1[1] - ny * cw),
        ]
        fill_and_ink(base, cuff_poly, WHITE, INK, 5.4 * s)


def gen_player_pose(pose: str, w: int = 265, h: int = 512) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    cx = (w * ss) * 0.50
    s = ss * 1.12

    if pose == "idle":
        # Pivot [0.5, 0.4063] -> unity y=0 sits at 59.37% from top
        pelvis = (cx - 4 * s, 915 * (ss / 3) + 16 * s)
        torso_top = (cx + 2 * s, pelvis[1] - 114 * s)
        head_c = (cx + 8 * s, torso_top[1] - 64 * s)

        # Back arm
        _draw_arm(base, (torso_top[0] + 24 * s, torso_top[1] + 12 * s), (torso_top[0] + 44 * s, torso_top[1] + 54 * s), (torso_top[0] + 40 * s, torso_top[1] + 92 * s), s, True)
        # Legs
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (pelvis[0] - 20 * s, pelvis[1] + 40 * s), (pelvis[0] - 26 * s, pelvis[1] + 132 * s), 13 * s, P_SKIN, INK, 6.0 * s)
        draw_inked_capsule(bd, (pelvis[0] + 22 * s, pelvis[1] + 40 * s), (pelvis[0] + 30 * s, pelvis[1] + 132 * s), 13 * s, P_SKIN, INK, 6.0 * s)
        _draw_shoe(base, (pelvis[0] - 32 * s, pelvis[1] + 140 * s), 0.0, s * 0.92, 1.0)
        _draw_shoe(base, (pelvis[0] + 24 * s, pelvis[1] + 140 * s), 0.04, s * 0.92, 1.0)
        # Shorts
        shorts = catmull_rom([
            (pelvis[0] - 40 * s, pelvis[1] - 14 * s), (pelvis[0] + 40 * s, pelvis[1] - 14 * s),
            (pelvis[0] + 48 * s, pelvis[1] + 62 * s), (pelvis[0] + 8 * s, pelvis[1] + 60 * s),
            (pelvis[0], pelvis[1] + 32 * s), (pelvis[0] - 8 * s, pelvis[1] + 62 * s),
            (pelvis[0] - 48 * s, pelvis[1] + 60 * s),
        ], True, 6)
        fill_and_ink(base, shorts, P_SHORTS, INK, 6.5 * s)
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (pelvis[0] - 44 * s, pelvis[1] + 58 * s), (pelvis[0] - 10 * s, pelvis[1] + 58 * s), 9 * s, P_SHORTS_CUFF, INK, 5.2 * s)
        draw_inked_capsule(bd, (pelvis[0] + 12 * s, pelvis[1] + 58 * s), (pelvis[0] + 46 * s, pelvis[1] + 58 * s), 9 * s, P_SHORTS_CUFF, INK, 5.2 * s)
        # Torso + neck
        _draw_striped_torso(base, torso_top, pelvis, 78 * s, 82 * s, s)
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (torso_top[0], torso_top[1] - 10 * s), (head_c[0] - 4 * s, head_c[1] + 40 * s), 12 * s, P_SKIN, INK, 5.5 * s)
        # Head + cap perched well ABOVE eyes!
        _draw_kid_head(base, head_c[0], head_c[1], s * 0.96, 0.0, "idle")
        _draw_propeller_cap(base, head_c[0] - 2 * s, head_c[1] - 60 * s, s * 0.96, -0.04, 0.4)
        # Front arm relaxed slightly out
        _draw_arm(base, (torso_top[0] - 24 * s, torso_top[1] + 16 * s), (torso_top[0] - 44 * s, torso_top[1] + 56 * s), (torso_top[0] - 32 * s, torso_top[1] + 96 * s), s, True)

    elif pose == "jump":
        pelvis = (cx - 6 * s, (h * ss) * 0.575)
        torso_top = (cx + 12 * s, pelvis[1] - 102 * s)
        head_c = (cx + 14 * s, torso_top[1] - 60 * s)

        _draw_arm(base, (torso_top[0] + 22 * s, torso_top[1] + 8 * s), (torso_top[0] + 48 * s, torso_top[1] - 40 * s), (torso_top[0] + 54 * s, torso_top[1] - 90 * s), s * 0.95, True)
        bd = ImageDraw.Draw(base)
        for leg in (
            [(pelvis[0] + 16 * s, pelvis[1] + 26 * s), (pelvis[0] + 44 * s, pelvis[1] + 74 * s), (pelvis[0] + 22 * s, pelvis[1] + 118 * s)],
            [(pelvis[0] - 14 * s, pelvis[1] + 26 * s), (pelvis[0] - 28 * s, pelvis[1] + 82 * s), (pelvis[0] - 58 * s, pelvis[1] + 128 * s)],
        ):
            stroke_open(bd, leg, INK, 25 * s + 12 * s)
            stroke_open(bd, leg, P_SKIN, 25 * s)
        _draw_shoe(base, (pelvis[0] + 16 * s, pelvis[1] + 124 * s), 0.52, s * 0.9, 1.0)
        _draw_shoe(base, (pelvis[0] - 62 * s, pelvis[1] + 132 * s), 0.85, s * 0.9, 1.0)
        shorts = catmull_rom([
            (pelvis[0] - 38 * s, pelvis[1] - 18 * s), (pelvis[0] + 38 * s, pelvis[1] - 14 * s),
            (pelvis[0] + 54 * s, pelvis[1] + 46 * s), (pelvis[0] + 12 * s, pelvis[1] + 52 * s),
            (pelvis[0] - 2 * s, pelvis[1] + 28 * s), (pelvis[0] - 16 * s, pelvis[1] + 56 * s),
            (pelvis[0] - 50 * s, pelvis[1] + 42 * s),
        ], True, 6)
        fill_and_ink(base, shorts, P_SHORTS, INK, 6.5 * s)
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (pelvis[0] - 46 * s, pelvis[1] + 42 * s), (pelvis[0] - 16 * s, pelvis[1] + 52 * s), 9 * s, P_SHORTS_CUFF, INK, 5.2 * s)
        draw_inked_capsule(bd, (pelvis[0] + 16 * s, pelvis[1] + 48 * s), (pelvis[0] + 50 * s, pelvis[1] + 42 * s), 9 * s, P_SHORTS_CUFF, INK, 5.2 * s)
        _draw_striped_torso(base, torso_top, pelvis, 74 * s, 78 * s, s)
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (torso_top[0], torso_top[1] - 10 * s), (head_c[0] - 2 * s, head_c[1] + 38 * s), 12 * s, P_SKIN, INK, 5.5 * s)
        _draw_kid_head(base, head_c[0], head_c[1], s * 0.94, -0.10, "jump")
        _draw_propeller_cap(base, head_c[0] - 6 * s, head_c[1] - 56 * s, s * 0.94, -0.16, 1.1)
        _draw_arm(base, (torso_top[0] - 26 * s, torso_top[1] + 14 * s), (torso_top[0] - 56 * s, torso_top[1] - 30 * s), (torso_top[0] - 50 * s, torso_top[1] - 84 * s), s * 0.95, True)
        bd = ImageDraw.Draw(base)
        for sx, sy, sl in ((-64, 178, 36), (12, 186, 44), (58, 162, 32)):
            stroke_open(bd, [(cx + sx * s, pelvis[1] + sy * s - sl * s), (cx + sx * s, pelvis[1] + sy * s)], (180, 224, 245, 200), 4.5 * s)

    else:  # fall
        pelvis = (cx, (h * ss) * 0.59)
        torso_top = (cx - 4 * s, pelvis[1] - 100 * s)
        head_c = (cx + 2 * s, torso_top[1] - 60 * s)

        _draw_arm(base, (torso_top[0] + 24 * s, torso_top[1] + 10 * s), (torso_top[0] + 56 * s, torso_top[1] - 30 * s), (torso_top[0] + 62 * s, torso_top[1] - 82 * s), s * 0.95, True)
        bd = ImageDraw.Draw(base)
        for leg in (
            [(pelvis[0] - 22 * s, pelvis[1] + 34 * s), (pelvis[0] - 46 * s, pelvis[1] + 92 * s), (pelvis[0] - 36 * s, pelvis[1] + 142 * s)],
            [(pelvis[0] + 22 * s, pelvis[1] + 34 * s), (pelvis[0] + 50 * s, pelvis[1] + 86 * s), (pelvis[0] + 42 * s, pelvis[1] + 136 * s)],
        ):
            stroke_open(bd, leg, INK, 25 * s + 12 * s)
            stroke_open(bd, leg, P_SKIN, 25 * s)
        _draw_shoe(base, (pelvis[0] - 42 * s, pelvis[1] + 146 * s), -0.35, s * 0.9, 1.0)
        _draw_shoe(base, (pelvis[0] + 36 * s, pelvis[1] + 140 * s), -0.25, s * 0.9, 1.0)
        shorts = catmull_rom([
            (pelvis[0] - 40 * s, pelvis[1] - 14 * s), (pelvis[0] + 40 * s, pelvis[1] - 14 * s),
            (pelvis[0] + 54 * s, pelvis[1] + 52 * s), (pelvis[0] + 12 * s, pelvis[1] + 56 * s),
            (pelvis[0], pelvis[1] + 30 * s), (pelvis[0] - 12 * s, pelvis[1] + 58 * s),
            (pelvis[0] - 54 * s, pelvis[1] + 50 * s),
        ], True, 6)
        fill_and_ink(base, shorts, P_SHORTS, INK, 6.5 * s)
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (pelvis[0] - 50 * s, pelvis[1] + 50 * s), (pelvis[0] - 14 * s, pelvis[1] + 54 * s), 9 * s, P_SHORTS_CUFF, INK, 5.2 * s)
        draw_inked_capsule(bd, (pelvis[0] + 14 * s, pelvis[1] + 52 * s), (pelvis[0] + 50 * s, pelvis[1] + 48 * s), 9 * s, P_SHORTS_CUFF, INK, 5.2 * s)
        _draw_striped_torso(base, torso_top, pelvis, 76 * s, 82 * s, s)
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (torso_top[0], torso_top[1] - 10 * s), (head_c[0], head_c[1] + 38 * s), 12 * s, P_SKIN, INK, 5.5 * s)
        _draw_kid_head(base, head_c[0], head_c[1], s * 0.94, 0.08, "fall")
        _draw_propeller_cap(base, head_c[0] - 2 * s, head_c[1] - 60 * s, s * 0.94, 0.10, 2.2)
        _draw_arm(base, (torso_top[0] - 26 * s, torso_top[1] + 14 * s), (torso_top[0] - 58 * s, torso_top[1] - 26 * s), (torso_top[0] - 60 * s, torso_top[1] - 78 * s), s * 0.95, True)
        bd = ImageDraw.Draw(base)
        for sx, sy, sl in ((-74, -200, 48), (74, -180, 52), (-68, -60, 36)):
            stroke_open(bd, [(cx + sx * s, pelvis[1] + sy * s), (cx + sx * s, pelvis[1] + sy * s + sl * s)], (210, 232, 245, 200), 4.5 * s)

    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# 3. Chickens (11 frames): 370 x 512 — hilarious panicking farm hen!
# ---------------------------------------------------------------------------

def gen_chicken(frame_idx: int, total: int = 11, w: int = 370, h: int = 512) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    phase = 2 * math.pi * frame_idx / total
    cx = (w * ss) * 0.50
    bounce = math.sin(phase * 2) * 34 * ss
    cy = (h * ss) * 0.55 + bounce
    wobble = math.sin(phase) * 0.24
    squash = 1.0 + 0.08 * math.cos(phase * 2)
    s = ss * 1.02

    def rp(x: float, y: float) -> Point:
        return rot_pt((cx + x * s * squash, cy + y * s / squash), cx, cy, wobble)

    # Kicking orange feet (behind body)
    bd = ImageDraw.Draw(base)
    leg_l_ang = 0.75 * math.sin(phase * 2)
    leg_r_ang = -0.75 * math.sin(phase * 2 + 0.5)
    for lx, lang in ((-34, leg_l_ang), (34, leg_r_ang)):
        hip = rp(lx, 74)
        knee = rot_pt((hip[0] + math.sin(lang) * 38 * s, hip[1] + math.cos(lang) * 48 * s), hip[0], hip[1], wobble)
        foot = (knee[0] + math.sin(lang * 1.3) * 28 * s, knee[1] + math.cos(lang) * 38 * s)
        stroke_open(bd, [hip, knee, foot], INK, 17 * s)
        stroke_open(bd, [hip, knee, foot], (242, 138, 28, 255), 8.5 * s)
        # 3 splayed toes
        for da in (-0.55, 0.0, 0.55):
            ta = lang + da
            toe_end = (foot[0] + math.sin(ta) * 24 * s + 10 * s, foot[1] + math.cos(ta) * 18 * s)
            stroke_open(bd, [foot, toe_end], INK, 13 * s)
            stroke_open(bd, [foot, toe_end], (242, 138, 28, 255), 6 * s)

    # Tail feathers puffing left
    tail_flap = math.sin(phase * 2 - 0.8) * 18
    tail = catmull_rom([
        rp(-72, 16), rp(-130, -28 + tail_flap), rp(-114, -4 + tail_flap),
        rp(-140, 14 + tail_flap * 0.7), rp(-110, 32), rp(-126, 52), rp(-72, 54)
    ], True, 6)
    fill_and_ink(base, tail, (248, 248, 244, 255), INK, 8 * s)

    # Back flapping wing
    wing_up = math.sin(phase * 3) * 62
    wing_b = catmull_rom([
        rp(34, -22), rp(96, -56 - wing_up), rp(138, -22 - wing_up * 1.1),
        rp(118, 12 - wing_up * 0.7), rp(126, 30 - wing_up * 0.4), rp(58, 34)
    ], True, 8)
    fill_and_ink(base, wing_b, (236, 238, 242, 255), INK, 8 * s)

    # Plump pear-shaped white body
    body = catmull_rom([
        rp(-44, -124), rp(28, -124), rp(66, -72), rp(86, 12), rp(76, 80),
        rp(20, 112), rp(-52, 108), rp(-92, 62), rp(-90, -14), rp(-62, -78)
    ], True, 10)

    def body_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        dd.ellipse((cx - 125 * s, cy + 10 * s, cx + 80 * s, cy + 150 * s), fill=(214, 224, 234, 220))
        dd.ellipse((cx - 20 * s, cy - 110 * s, cx + 70 * s, cy - 25 * s), fill=(255, 255, 255, 190))

    fill_and_ink(base, body, (251, 251, 247, 255), INK, 9.5 * s, body_shade)

    # Floppy red comb on top of head (with lag!)
    comb_lag = math.sin(phase * 2 - 1.1) * 18
    comb = catmull_rom([
        rp(-22, -118), rp(-46 + comb_lag * 0.5, -158), rp(-16 + comb_lag * 0.6, -152),
        rp(-4 + comb_lag, -182), rp(22 + comb_lag * 0.8, -158), rp(42 + comb_lag * 0.6, -172),
        rp(34, -120)
    ], True, 6)
    fill_and_ink(base, comb, (218, 42, 42, 255), INK, 7.5 * s)

    # Red wattle swinging below beak
    wattle_lag = math.sin(phase * 2 - 0.6) * 12
    wattle = catmull_rom([
        rp(54, -56), rp(72 + wattle_lag, -26), rp(54 + wattle_lag, -8), rp(40, -34)
    ], True, 8)
    fill_and_ink(base, wattle, (206, 36, 38, 255), INK, 6.5 * s)

    # Screaming open orange beak
    open_amt = 12 + 12 * (0.5 + 0.5 * math.sin(phase * 3))
    upper_b = [rp(42, -88), rp(118, -82 - open_amt * 0.5), rp(52, -62)]
    lower_b = [rp(46, -64), rp(112, -52 + open_amt), rp(42, -48)]
    fill_and_ink(base, [rp(46, -74), rp(92, -64), rp(46, -50)], (142, 34, 42, 255), INK, 4 * s)
    fill_and_ink(base, upper_b, (246, 152, 26, 255), INK, 7 * s)
    fill_and_ink(base, lower_b, (226, 128, 18, 255), INK, 7 * s)

    # Goofy panicked mismatched cartoon eyes!
    bd = ImageDraw.Draw(base)
    eye_jitter = math.sin(phase * 4) * 3.5 * s
    for ex, ey, er, pr in ((6, -86, 20, 6.5), (38, -88, 16, 5.5)):
        ep = rp(ex, ey)
        bd.ellipse((ep[0] - er * s, ep[1] - er * s, ep[0] + er * s, ep[1] + er * s),
                   fill=WHITE, outline=INK, width=max(2, int(6.5 * s)))
        bd.ellipse((ep[0] + 4 * s + eye_jitter - pr * s, ep[1] - pr * s,
                    ep[0] + 4 * s + eye_jitter + pr * s, ep[1] + pr * s), fill=INK)
    # Little panicked sweat drop on some frames
    if frame_idx in (1, 2, 5, 6, 9):
        sp = rp(-48, -110 - (frame_idx % 3) * 14)
        drop = catmull_rom([sp, (sp[0] - 9 * s, sp[1] + 22 * s), (sp[0], sp[1] + 30 * s), (sp[0] + 9 * s, sp[1] + 22 * s)], True, 6)
        fill_and_ink(base, drop, (120, 206, 252, 255), INK, 4.5 * s)

    # Front wing wildly flapping!
    fw_ang = -math.sin(phase * 3 + 0.3) * 58
    wing_f = catmull_rom([
        rp(-22, -16), rp(-88, -50 + fw_ang), rp(-134, -14 + fw_ang * 1.15),
        rp(-106, 18 + fw_ang * 0.8), rp(-114, 38 + fw_ang * 0.5), rp(-48, 46), rp(-8, 28)
    ], True, 8)
    fill_and_ink(base, wing_f, (242, 242, 238, 255), INK, 8.5 * s)

    # Flying loose feathers on energetic frames
    rng = random.Random(100 + frame_idx)
    for k in range(2):
        if (frame_idx + k) % 2 == 0:
            fx = cx + rng.choice([-1, 1]) * rng.uniform(118, 146) * s
            fy = cy + rng.uniform(-145, 70) * s
            fa = rng.uniform(-0.8, 0.8)
            fp = [rot_pt((fx + dx * s, fy + dy * s), fx, fy, fa) for dx, dy in [(-18, 0), (0, -9), (18, 0), (0, 8)]]
            fill_and_ink(base, catmull_rom(fp, True, 6), (252, 252, 248, 255), INK, 3.8 * s)

    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# 4. Buzzsaw blade (8 frames, rotating 45 deg/frame): 334 x 345
# ---------------------------------------------------------------------------

def gen_saw(frame_idx: int, w: int = 334, h: int = 345) -> Image.Image:
    base, ss = make_canvas(w, h, 4)
    cx = (w * ss) * 0.5
    cy = (h * ss) * 0.5
    rot = math.radians(frame_idx * 45.0)
    r_outer = min(w, h) * ss * 0.455
    r_root = r_outer * 0.785
    n_teeth = 12
    s = ss

    # Build swept buzzsaw teeth polygon
    pts: List[Point] = []
    for i in range(n_teeth):
        a0 = rot + 2 * math.pi * i / n_teeth
        step = 2 * math.pi / n_teeth
        # Root -> sharp swept leading edge -> tip -> curved gullet
        pts.append((cx + r_root * math.cos(a0), cy + r_root * math.sin(a0)))
        pts.append((cx + (r_root + (r_outer - r_root) * 0.48) * math.cos(a0 + step * 0.36),
                    cy + (r_root + (r_outer - r_root) * 0.48) * math.sin(a0 + step * 0.36)))
        pts.append((cx + r_outer * math.cos(a0 + step * 0.66),
                    cy + r_outer * math.sin(a0 + step * 0.66)))
        pts.append((cx + (r_root + (r_outer - r_root) * 0.28) * math.cos(a0 + step * 0.62),
                    cy + (r_root + (r_outer - r_root) * 0.28) * math.sin(a0 + step * 0.62)))
        pts.append((cx + r_root * 0.94 * math.cos(a0 + step * 0.80),
                    cy + r_root * 0.94 * math.sin(a0 + step * 0.80)))

    def metal_sheen(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Fixed top-left anisotropic metallic sheen cones so blade looks truly spinning
        for deg, span, col in (
            (-135, 38, (226, 232, 238, 190)),
            (45, 34, (214, 222, 230, 150)),
            (-45, 30, (92, 100, 110, 140)),
            (135, 30, (82, 90, 100, 130)),
        ):
            a1, a2 = math.radians(deg - span), math.radians(deg + span)
            wedge = [(cx, cy)] + [
                (cx + r_outer * 1.15 * math.cos(a1 + (a2 - a1) * k / 12),
                 cy + r_outer * 1.15 * math.sin(a1 + (a2 - a1) * k / 12))
                for k in range(13)
            ]
            dd.polygon(wedge, fill=col)
        # Inner steel bevel ring
        ri = r_root * 0.86
        dd.ellipse((cx - ri, cy - ri, cx + ri, cy + ri), outline=(66, 72, 80, 140), width=int(4.5 * s))
        ri2 = r_root * 0.62
        dd.ellipse((cx - ri2, cy - ri2, cx + ri2, cy + ri2), outline=(238, 242, 246, 130), width=int(3.5 * s))
        # Subtle red blood/warning tips? Keep clean sharp metallic tips with bright edge bevel!

    fill_and_ink(base, pts, (148, 157, 168, 255), INK, 7.5 * s, metal_sheen)

    # Rotating expansion slots (4 small cutouts with dark ink)
    bd = ImageDraw.Draw(base)
    for k in range(4):
        ang = rot + k * math.pi / 2 + 0.35
        sx = cx + r_root * 0.54 * math.cos(ang)
        sy = cy + r_root * 0.54 * math.sin(ang)
        ex = cx + r_root * 0.72 * math.cos(ang)
        ey = cy + r_root * 0.72 * math.sin(ang)
        stroke_open(bd, [(sx, sy), (ex, ey)], INK, 11 * s)
        stroke_open(bd, [(sx, sy), (ex, ey)], (46, 52, 58, 255), 5 * s)

    # Rotating crimson danger collar
    rc = r_root * 0.34
    draw_inked_ellipse(base, (cx - rc, cy - rc, cx + rc, cy + rc), (192, 46, 46, 255), INK, 7 * s)

    # 6 rotating rivets on collar
    bd = ImageDraw.Draw(base)
    for k in range(6):
        ang = rot + k * math.pi / 3
        rx = cx + rc * 0.72 * math.cos(ang)
        ry = cy + rc * 0.72 * math.sin(ang)
        bd.ellipse((rx - 4.8 * s, ry - 4.8 * s, rx + 4.8 * s, ry + 4.8 * s),
                   fill=(228, 232, 236, 255), outline=INK, width=max(1, int(2.6 * s)))

    # Hex axle bolt center
    rh = r_root * 0.16
    hex_pts = [(cx + rh * math.cos(rot + k * math.pi / 3), cy + rh * math.sin(rot + k * math.pi / 3)) for k in range(6)]
    fill_and_ink(base, hex_pts, (74, 80, 88, 255), INK, 5.5 * s)
    rh2 = rh * 0.42
    draw_inked_ellipse(base, (cx - rh2, cy - rh2, cx + rh2, cy + rh2), (38, 42, 46, 255), INK, 3.5 * s)

    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# 5. Great white shark (6 frames: 0,1,2,4,6,7; facing RIGHT!): 512 x 384
# ---------------------------------------------------------------------------

def gen_shark(anim_step: int, w: int = 512, h: int = 384) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    # anim_step in 0..5 -> full chomp & tail swish cycle
    phase = 2 * math.pi * anim_step / 6.0
    cx = (w * ss) * 0.50
    cy = (h * ss) * 0.52
    s = ss

    jaw_open = 0.25 + 0.75 * (0.5 - 0.5 * math.cos(phase))  # 0.25..1.0
    tail_sway = math.sin(phase) * 34 * s
    body_bob = math.sin(phase * 2) * 8 * s
    cy += body_bob

    # Back pectoral fin
    pf_b = catmull_rom([
        (cx + 22 * s, cy + 36 * s), (cx + 12 * s, cy + 92 * s), (cx - 18 * s, cy + 102 * s), (cx - 28 * s, cy + 48 * s)
    ], True, 6)
    fill_and_ink(base, pf_b, (76, 98, 118, 255), INK, 7.5 * s)

    # Swishing crescent tail fin (left side)
    tail = catmull_rom([
        (cx - 150 * s, cy - 8 * s),
        (cx - 224 * s, cy - 96 * s + tail_sway),
        (cx - 194 * s, cy - 12 * s + tail_sway * 0.4),
        (cx - 218 * s, cy + 78 * s + tail_sway * 0.7),
        (cx - 148 * s, cy + 28 * s),
    ], True, 8)
    fill_and_ink(base, tail, (90, 115, 136, 255), INK, 8.5 * s)

    # Dorsal fin
    dorsal = catmull_rom([
        (cx - 46 * s, cy - 58 * s),
        (cx - 32 * s, cy - 144 * s + math.sin(phase) * 4 * s),
        (cx + 6 * s, cy - 102 * s),
        (cx + 38 * s, cy - 66 * s),
    ], True, 8)
    fill_and_ink(base, dorsal, (84, 108, 128, 255), INK, 8.5 * s)

    # Tiny rear dorsal fin
    d2 = catmull_rom([(cx - 118 * s, cy - 26 * s), (cx - 124 * s, cy - 58 * s), (cx - 88 * s, cy - 36 * s)], True, 5)
    fill_and_ink(base, d2, (84, 108, 128, 255), INK, 6.5 * s)

    # Main shark torso + upper jaw (facing right!)
    mouth_top = cy + 6 * s - jaw_open * 16 * s
    mouth_bot = cy + 26 * s + jaw_open * 40 * s
    hinge = (cx + 76 * s, cy + 16 * s)

    # Mouth interior (pink-crimson cavity drawn behind jaw edges)
    cavity = catmull_rom([
        hinge, (cx + 150 * s, mouth_top - 4 * s), (cx + 194 * s, mouth_top + 14 * s),
        (cx + 168 * s, mouth_bot + 10 * s), (cx + 108 * s, mouth_bot - 2 * s)
    ], True, 6)
    fill_and_ink(base, cavity, (176, 56, 66, 255), INK, 6 * s)

    # Body contour (excluding lower jaw lip)
    body = catmull_rom([
        (cx - 156 * s, cy + 8 * s),
        (cx - 108 * s, cy - 42 * s),
        (cx - 12 * s, cy - 78 * s),
        (cx + 114 * s, cy - 64 * s),
        (cx + 224 * s, cy - 12 * s),
        (cx + 216 * s, mouth_top + 8 * s),
        (cx + 144 * s, mouth_top + 4 * s),
        hinge,
        (cx + 118 * s, mouth_bot + 2 * s),
        (cx + 188 * s, mouth_bot + 2 * s),
        (cx + 178 * s, mouth_bot + 24 * s),
        (cx + 96 * s, cy + 68 * s),
        (cx - 28 * s, cy + 66 * s),
        (cx - 118 * s, cy + 38 * s),
    ], True, 8)

    def shark_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Pale off-white belly curve separating slate back & white belly
        belly = catmull_rom([
            (cx - 160 * s, cy + 20 * s), (cx - 40 * s, cy + 16 * s),
            (cx + 68 * s, cy + 20 * s), (cx + 120 * s, mouth_bot + 4 * s),
            (cx + 210 * s, mouth_bot + 60 * s), (cx - 160 * s, cy + 120 * s)
        ], True, 8)
        dd.polygon(belly, fill=(238, 241, 240, 255))
        # Upper back cel highlight
        hi = catmull_rom([
            (cx - 60 * s, cy - 58 * s), (cx + 90 * s, cy - 54 * s),
            (cx + 190 * s, cy - 14 * s), (cx + 80 * s, cy - 32 * s), (cx - 40 * s, cy - 36 * s)
        ], True, 6)
        dd.polygon(hi, fill=(134, 160, 180, 170))
        # Subtle shadow stripe under dorsal
        dd.ellipse((cx - 75 * s, cy - 68 * s, cx + 10 * s, cy - 36 * s), fill=(62, 80, 98, 120))

    fill_and_ink(base, body, (94, 119, 140, 255), INK, 8.5 * s, shark_shade)

    # Sharp white teeth (upper + lower rows!)
    bd = ImageDraw.Draw(base)
    for k in range(5):
        tx = cx + (108 + k * 21) * s
        ty = mouth_top + 4 * s - (k == 4) * 2 * s
        tooth = [(tx - 8 * s, ty), (tx + 8 * s, ty), (tx + 1 * s, ty + 20 * s)]
        fill_and_ink(base, tooth, WHITE, INK, 4 * s)
    for k in range(4):
        tx = cx + (116 + k * 19) * s
        ty = mouth_bot + 2 * s
        tooth = [(tx - 7 * s, ty), (tx + 7 * s, ty), (tx + 2 * s, ty - 18 * s)]
        fill_and_ink(base, tooth, WHITE, INK, 4 * s)

    # Front pectoral fin sweeping down
    pf_f = catmull_rom([
        (cx + 6 * s, cy + 24 * s),
        (cx - 10 * s, cy + 108 * s - math.sin(phase) * 8 * s),
        (cx - 48 * s, cy + 122 * s - math.sin(phase) * 6 * s),
        (cx - 42 * s, cy + 44 * s),
    ], True, 8)
    fill_and_ink(base, pf_f, (92, 117, 138, 255), INK, 8 * s)

    # Gill slits
    bd = ImageDraw.Draw(base)
    for k in range(3):
        gx = cx + (28 + k * 15) * s
        stroke_open(bd, [(gx, cy - 16 * s), (gx - 6 * s, cy + 6 * s), (gx, cy + 26 * s)], INK, 5.2 * s)

    # Nostril
    bd.ellipse((cx + 186 * s, cy - 28 * s, cx + 198 * s, cy - 20 * s), fill=INK)

    # Fierce goofy eye & angled brow
    ex, ey = cx + 126 * s, cy - 30 * s
    bd.ellipse((ex - 16 * s, ey - 14 * s, ex + 16 * s, ey + 14 * s), fill=WHITE, outline=INK, width=max(2, int(6 * s)))
    bd.ellipse((ex + 1 * s, ey - 5 * s, ex + 11 * s, ey + 7 * s), fill=INK)
    bd.ellipse((ex + 4 * s, ey - 3 * s, ex + 8 * s, ey + 1 * s), fill=WHITE)
    stroke_open(bd, [(ex - 20 * s, ey - 18 * s), (ex + 18 * s, ey - 6 * s)], INK, 7.5 * s)

    # Action chomp water droplets
    for k in range(2):
        dx = cx + (205 + k * 24) * s
        dy = cy + (-55 + k * 120 + math.sin(phase + k) * 14) * s
        draw_inked_ellipse(base, (dx - 6 * s, dy - 6 * s, dx + 6 * s, dy + 6 * s), (195, 232, 250, 220), INK_SOFT, 3 * s)

    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# 6. Chasing tsunami wave crest frames (3 frames matching wave large basic 3.png)
# ---------------------------------------------------------------------------

def gen_wave_frame(frame_idx: int, w: int, h: int) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss
    rng = random.Random(700 + frame_idx * 31)

    dx_f = (-0.035, 0.03, 0.00)[frame_idx] * W
    dy_f = (0.02, -0.025, 0.00)[frame_idx] * H

    crest_tip = (W * 0.62 + dx_f, H * 0.14 + dy_f)
    curl_mid = (W * 0.72 + dx_f, H * 0.34 + dy_f * 0.5)
    tuck_in = (W * 0.50 + dx_f * 0.4, H * 0.48 + dy_f * 0.4)

    # 1. Towering slate-blue curling wave body (matching wave large basic 3.png)
    body = []
    body.extend(cubic_bezier((-W * 0.04, H * 0.36), (W * 0.18, H * 0.10), (W * 0.42, H * 0.04 + dy_f), crest_tip, 28))
    body.extend(cubic_bezier(crest_tip, (W * 0.84 + dx_f, H * 0.18 + dy_f), (W * 0.82 + dx_f, H * 0.34 + dy_f), curl_mid, 18))
    body.extend(cubic_bezier(curl_mid, (W * 0.60, H * 0.30 + dy_f), (W * 0.46, H * 0.38), tuck_in, 18))
    body.extend(cubic_bezier(tuck_in, (W * 0.44, H * 0.70), (W * 0.58, H * 0.88), (W * 0.76, H * 1.04), 22))
    body.extend([(-W * 0.04, H * 1.04)])

    def wave_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        for k in range(5):
            off = (k - 0.5) * W * 0.12
            sw = cubic_bezier(
                (off - W * 0.06, H * 0.48),
                (off + W * 0.18, H * 0.24),
                (off + W * 0.34, H * 0.58),
                (off + W * 0.20, H * 1.05),
                18,
            )
            stroke_open(dd, sw, W_SLATE_DARK if k % 2 == 0 else W_SLATE_LIGHT, (13 + (k % 3) * 4) * s)

    fill_and_ink(base, body, W_SLATE, INK_SOFT, 8.0 * s, wave_shade)

    # 2. Build unified CREAM foam layer (no internal polygon borders!) then dilate alpha for crisp Hokusai outline!
    foam_mask = Image.new("L", base.size, 0)
    md = ImageDraw.Draw(foam_mask)

    # Broad sweeping foam ridge across upper left back of the wave
    ridge_top = cubic_bezier((-W * 0.04, H * 0.36), (W * 0.18, H * 0.10), (W * 0.42, H * 0.04 + dy_f), crest_tip, 28)
    ridge_bot = cubic_bezier(crest_tip, (W * 0.42, H * 0.24 + dy_f), (W * 0.24, H * 0.50), (-W * 0.04, H * 0.78), 28)
    md.polygon(ridge_top + ridge_bot, fill=255)

    # Overlapping soft round billows along the breaking edge (merged seamlessly by union!)
    billow_pts = [
        (W * 0.08, H * 0.68, 62), (W * 0.18, H * 0.58, 54), (W * 0.28, H * 0.48, 48),
        (W * 0.36, H * 0.42, 42), (W * 0.44, H * 0.22 + dy_f, 52),
        (W * 0.56 + dx_f * 0.7, H * 0.16 + dy_f, 58),
        (W * 0.66 + dx_f * 0.8, H * 0.22 + dy_f, 54),
        (W * 0.72 + dx_f * 0.7, H * 0.32 + dy_f * 0.6, 52),
        (W * 0.71 + dx_f * 0.6, H * 0.42 + dy_f * 0.4, 42),
    ]
    for bx, by, br in billow_pts:
        r = br * s
        md.ellipse((bx - r, by - r * 0.92, bx + r, by + r * 0.92), fill=255)

    # Graceful curved Hokusai claw tendrils curling out along the lip (merged seamlessly!)
    tendrils = [
        (W * 0.14, H * 0.72, 0.90, 96, 0.45),
        (W * 0.24, H * 0.62, 0.70, 90, 0.55),
        (W * 0.36, H * 0.52, 0.48, 86, 0.65),
        (W * 0.42, H * 0.42, 0.22, 82, 0.60),
        (W * 0.60 + dx_f * 0.7, H * 0.15 + dy_f, -0.35, 92, 0.80),
        (W * 0.68 + dx_f * 0.8, H * 0.21 + dy_f, 0.05, 108, 0.95),
        (W * 0.74 + dx_f * 0.8, H * 0.29 + dy_f * 0.6, 0.48, 104, 0.85),
        (W * 0.75 + dx_f * 0.7, H * 0.38 + dy_f * 0.5, 0.96, 98, 0.70),
        (W * 0.71 + dx_f * 0.6, H * 0.46 + dy_f * 0.3, 1.48, 88, 0.50),
    ]
    for tx, ty, ang, length, curl in tendrils:
        L = length * s
        for t in range(16):
            u = t / 15.0
            a = ang + curl * (u ** 1.4) + math.sin(frame_idx * 1.4) * 0.10 * u
            px = tx + math.cos(a) * L * u
            py = ty + math.sin(a) * L * u
            pr = max(4.0, (24.0 * (1.0 - u) ** 0.78)) * s
            px = min(W - pr - 8 * s, max(pr, px))
            py = min(H - pr - 8 * s, max(pr, py))
            md.ellipse((px - pr, py - pr, px + pr, py + pr), fill=255)

    # Flying spray droplets merged cleanly into the same outline pass!
    for k in range(14):
        ang = rng.uniform(-0.75, 1.25)
        dist = rng.uniform(W * 0.14, W * 0.31)
        dx = crest_tip[0] + math.cos(ang) * dist
        dy = crest_tip[1] + H * 0.10 + math.sin(ang) * dist
        dr = rng.uniform(6, 13) * s
        if dr * 2.5 < dx < W - dr * 2.5 and dr * 2.5 < dy < H - dr * 2.5:
            md.ellipse((dx - dr, dy - dr * 0.85, dx + dr, dy + dr * 0.85), fill=255)

    # Union ink outline via MaxFilter dilation (11px at 3x -> crisp ~3.6px outline!)
    outline_mask = foam_mask.filter(ImageFilter.MaxFilter(15))
    foam_layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    foam_ink = Image.new("RGBA", base.size, INK_SOFT)
    foam_ink.putalpha(outline_mask)
    foam_fill = Image.new("RGBA", base.size, CREAM)
    foam_fill.putalpha(foam_mask)
    foam_layer.alpha_composite(foam_ink)
    foam_layer.alpha_composite(foam_fill)

    # Subtle hand-drawn curling ripple lines inside the unified foam silhouette (matches wave large basic 3!)
    fd = ImageDraw.Draw(foam_layer)
    swirls = [
        (W * 0.16, H * 0.56, 26, 0.2),
        (W * 0.28, H * 0.44, 24, 0.9),
        (W * 0.50, H * 0.20 + dy_f, 22, -0.4),
        (W * 0.64 + dx_f * 0.7, H * 0.24 + dy_f, 24, 0.6),
        (W * 0.70 + dx_f * 0.6, H * 0.36 + dy_f * 0.5, 20, 1.3),
        (W * 0.10, H * 0.68, 22, 1.8),
    ]
    for sx, sy, sr, sa in swirls:
        rr = sr * s
        arc = [(sx + rr * math.cos(sa + k * 0.42), sy + rr * math.sin(sa + k * 0.42)) for k in range(6)]
        stroke_open(fd, arc, INK_SOFT, 3.8 * s)

    base.alpha_composite(foam_layer)
    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# 7. Shop UI Cards (16 sprites, AR 0.827): 423 x 512
# ---------------------------------------------------------------------------

def _shop_card_base(w: int, h: int, bg_top: Tuple, bg_bot: Tuple, border_col: Tuple, level: int = 0) -> Tuple[Image.Image, int, float]:
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss
    pad = 16 * s

    # Ambient golden upgrade glow behind card for higher levels!
    if level >= 3:
        glow_alpha = 55 + (level - 3) * 45
        base = add_glow_behind(base, (W / 2, H / 2), min(W, H) * 0.56, (255, 224, 92), glow_alpha)

    # Drop shadow
    sh = Image.new("RGBA", base.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((pad + 6 * s, pad + 10 * s, W - pad + 4 * s, H - pad + 8 * s), radius=34 * s, fill=(18, 22, 28, 120))
    base.alpha_composite(sh)

    # Outer bold frame
    card = Image.new("RGBA", base.size, (0, 0, 0, 0))
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle((pad, pad, W - pad, H - pad), radius=32 * s, fill=border_col, outline=INK, width=int(10 * s))

    # Inner vertical gradient panel
    ip = pad + 16 * s
    inner = Image.new("RGBA", base.size, (0, 0, 0, 0))
    idraw = ImageDraw.Draw(inner)
    top_y, bot_y = int(ip), int(H - ip)
    for y in range(top_y, bot_y + 1, 2):
        t = (y - top_y) / max(1, bot_y - top_y)
        r = int(bg_top[0] + (bg_bot[0] - bg_top[0]) * t)
        g = int(bg_top[1] + (bg_bot[1] - bg_top[1]) * t)
        b = int(bg_top[2] + (bg_bot[2] - bg_top[2]) * t)
        idraw.line([(ip, y), (W - ip, y)], fill=(r, g, b, 255), width=3)
    # Clip gradient to inner rounded rect
    mask = Image.new("L", base.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((ip, ip, W - ip, H - ip), radius=22 * s, fill=255)
    inner.putalpha(mask)
    card.alpha_composite(inner)

    # Glossy top highlight sheen
    gloss = Image.new("RGBA", base.size, (0, 0, 0, 0))
    ImageDraw.Draw(gloss).polygon([
        (ip, ip + 10 * s), (W - ip, ip + 10 * s), (W - ip, H * 0.28), (ip, H * 0.42)
    ], fill=(255, 255, 255, 42))
    gloss.putalpha(Image.eval(gloss.split()[3], lambda a: a))
    from PIL import ImageChops
    gloss.putalpha(ImageChops.multiply(gloss.split()[3], mask))
    card.alpha_composite(gloss)

    ImageDraw.Draw(card).rounded_rectangle((ip, ip, W - ip, H - ip), radius=22 * s, outline=INK, width=int(6 * s))
    base.alpha_composite(card)
    return base, s, ip


def _draw_shop_pips(base: Image.Image, level: int, lit_color: Tuple, s: int, W: float, H: float) -> None:
    bd = ImageDraw.Draw(base)
    bar_y = H - 86 * s
    pip_w, pip_h, gap = 48 * s, 32 * s, 10 * s
    total_w = 5 * pip_w + 4 * gap
    start_x = (W - total_w) / 2
    for i in range(5):
        x0 = start_x + i * (pip_w + gap)
        x1 = x0 + pip_w
        y0, y1 = bar_y, bar_y + pip_h
        is_lit = i < level
        col = lit_color if is_lit else (62, 66, 76, 220)
        bd.rounded_rectangle((x0, y0, x1, y1), radius=8 * s, fill=col, outline=INK, width=int(5.5 * s))
        if is_lit:
            bd.rounded_rectangle((x0 + 6 * s, y0 + 5 * s, x1 - 6 * s, y0 + 13 * s), radius=4 * s, fill=(255, 255, 255, 165))
    # Tiny crisp level badge
    f = load_font(FONT_BOLD, 28 * s)
    label = "MAX!" if level >= 5 else f"LV {level}"
    lcol = (255, 232, 92, 255) if level >= 5 else WHITE
    draw_text_outlined(bd, (W / 2, H - 114 * s), label, f, lcol, INK, int(5.5 * s))


def _draw_sparkle(draw: ImageDraw.ImageDraw, cx: float, cy: float, r: float, col: Tuple = (255, 246, 150, 255)) -> None:
    pts = []
    for i in range(8):
        a = i * math.pi / 4
        rr = r if i % 2 == 0 else r * 0.32
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    draw.polygon(pts, fill=col)
    stroke_closed(draw, pts, INK, max(4, r * 0.20))


def gen_shop_exit(w: int = 423, h: int = 512) -> Image.Image:
    base, s, ip = _shop_card_base(w, h, (88, 66, 74), (48, 36, 44), (214, 92, 72), level=0)
    W, H = w * s, h * s
    bd = ImageDraw.Draw(base)

    # Header banner
    f_hdr = load_font(FONT_BOLD, 50 * s)
    draw_text_outlined(bd, (W / 2, 76 * s), "EXIT", f_hdr, (255, 236, 198, 255), INK, int(7 * s))

    # Stylized wooden doorway + bright bold EXIT/PLAY arrow
    cx, cy = W / 2, H * 0.50
    bd.rounded_rectangle((cx - 98 * s, cy - 116 * s, cx + 62 * s, cy + 114 * s), radius=14 * s,
                         fill=(146, 98, 56, 255), outline=INK, width=int(8 * s))
    bd.rounded_rectangle((cx - 80 * s, cy - 98 * s, cx + 44 * s, cy + 96 * s), radius=8 * s,
                         fill=(58, 178, 132, 255), outline=INK, width=int(6 * s))
    # Bright sunbeam opening
    bd.polygon([(cx - 76 * s, cy - 94 * s), (cx + 40 * s, cy - 94 * s), (cx + 40 * s, cy + 40 * s), (cx - 76 * s, cy + 88 * s)],
               fill=(102, 214, 166, 255))
    # Bold exiting arrow sweeping right!
    arrow = [
        (cx - 24 * s, cy - 28 * s), (cx + 58 * s, cy - 28 * s), (cx + 58 * s, cy - 64 * s),
        (cx + 128 * s, cy), (cx + 58 * s, cy + 64 * s), (cx + 58 * s, cy + 28 * s), (cx - 24 * s, cy + 28 * s)
    ]
    fill_and_ink(base, arrow, (252, 208, 66, 255), INK, 8 * s)

    f_bot = load_font(FONT_BOLD, 48 * s)
    bd = ImageDraw.Draw(base)
    draw_text_outlined(bd, (W / 2, H - 72 * s), "RUN!", f_bot, (255, 240, 128, 255), INK, int(7 * s))
    return finalize(base, w, h)


def gen_shop_jump(level: int, w: int = 423, h: int = 512) -> Image.Image:
    tint = min(1.0, (level - 1) / 4.0)
    bg_t = (int(116 + 44 * tint), int(72 + 16 * tint), int(146 + 46 * tint))
    bg_b = (int(56 + 18 * tint), int(34 + 12 * tint), int(78 + 26 * tint))
    border = (int(164 + 66 * tint), int(84 + 44 * tint), int(196 + 42 * tint), 255)
    base, s, _ = _shop_card_base(w, h, bg_t, bg_b, border, level=level)
    W, H = w * s, h * s
    bd = ImageDraw.Draw(base)

    draw_text_outlined(bd, (W / 2, 74 * s), "JUMP", load_font(FONT_BOLD, 50 * s), (242, 208, 255, 255), INK, int(7 * s))

    # Emblem inspired by matched jump_0001_Layer-2.png (clean separation between curved arrow & plus!)
    cx, cy = W / 2, H * 0.45
    draw_inked_ellipse(base, (cx - 120 * s, cy - 120 * s, cx + 120 * s, cy + 120 * s),
                       (228, 198, 242, 255), INK, 7 * s)
    arrow = catmull_rom([
        (cx - 76 * s, cy + 44 * s), (cx - 78 * s, cy - 28 * s), (cx - 32 * s, cy - 78 * s),
        (cx + 22 * s, cy - 82 * s), (cx + 16 * s, cy - 108 * s), (cx + 80 * s, cy - 58 * s),
        (cx + 20 * s, cy - 12 * s), (cx + 22 * s, cy - 38 * s), (cx - 22 * s, cy - 34 * s),
        (cx - 50 * s, cy + 4 * s),
    ], True, 5)
    fill_and_ink(base, arrow, (123, 36, 130, 255), INK, 7.0 * s)
    # Plus sign tucked cleanly below arc with generous margin
    pw, ph = 18 * s, 42 * s
    px, py = cx + 6 * s, cy + 52 * s
    plus = [
        (px - pw, py - ph), (px + pw, py - ph), (px + pw, py - pw), (px + ph, py - pw),
        (px + ph, py + pw), (px + pw, py + pw), (px + pw, py + ph), (px - pw, py + ph),
        (px - pw, py + pw), (px - ph, py + pw), (px - ph, py - pw), (px - pw, py - pw)
    ]
    fill_and_ink(base, plus, (148, 48, 158, 255), INK, 6.2 * s)

    bd = ImageDraw.Draw(base)
    spark_pos = [(-124, -76), (124, -76), (-126, 72), (126, 72)]
    for k in range(min(4, max(0, level - 1))):
        _draw_sparkle(bd, cx + spark_pos[k][0] * s, cy + spark_pos[k][1] * s, (16 + level * 2) * s)

    _draw_shop_pips(base, level, (194, 92, 238, 255), s, W, H)
    return finalize(base, w, h)


def gen_shop_health(level: int, w: int = 423, h: int = 512) -> Image.Image:
    tint = min(1.0, (level - 1) / 4.0)
    bg_t = (int(156 + 44 * tint), int(62 + 22 * tint), int(66 + 22 * tint))
    bg_b = (int(82 + 22 * tint), int(30 + 12 * tint), int(34 + 14 * tint))
    border = (int(218 + 30 * tint), int(76 + 38 * tint), int(76 + 28 * tint), 255)
    base, s, _ = _shop_card_base(w, h, bg_t, bg_b, border, level=level)
    W, H = w * s, h * s
    bd = ImageDraw.Draw(base)

    draw_text_outlined(bd, (W / 2, 74 * s), "HEALTH", load_font(FONT_BOLD, 46 * s), (255, 224, 224, 255), INK, int(7 * s))

    cx, cy = W / 2, H * 0.45
    draw_inked_ellipse(base, (cx - 120 * s, cy - 120 * s, cx + 120 * s, cy + 120 * s),
                       (252, 226, 224, 255), INK, 7 * s)

    hpts = []
    for i in range(60):
        t = 2 * math.pi * i / 60
        x = 16 * (math.sin(t) ** 3)
        y = -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t))
        hpts.append((cx + x * 5.6 * s, cy + y * 5.6 * s - 6 * s))

    def heart_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        dd.ellipse((cx - 82 * s, cy - 72 * s, cx - 10 * s, cy - 12 * s), fill=(255, 118, 118, 200))
        dd.ellipse((cx - 64 * s, cy - 58 * s, cx - 34 * s, cy - 32 * s), fill=(255, 232, 232, 230))
        dd.ellipse((cx - 20 * s, cy + 10 * s, cx + 120 * s, cy + 120 * s), fill=(166, 28, 34, 150))

    fill_and_ink(base, hpts, (218, 52, 54, 255), INK, 8 * s, heart_shade)

    bd = ImageDraw.Draw(base)
    spark_pos = [(-124, -76), (124, -76), (-126, 72), (126, 72)]
    for k in range(min(4, max(0, level - 1))):
        _draw_sparkle(bd, cx + spark_pos[k][0] * s, cy + spark_pos[k][1] * s, (16 + level * 2) * s)

    _draw_shop_pips(base, level, (242, 74, 74, 255), s, W, H)
    return finalize(base, w, h)


def gen_shop_speed(level: int, w: int = 423, h: int = 512) -> Image.Image:
    tint = min(1.0, (level - 1) / 4.0)
    bg_t = (int(156 + 44 * tint), int(134 + 36 * tint), int(42 + 18 * tint))
    bg_b = (int(84 + 26 * tint), int(68 + 18 * tint), int(22 + 10 * tint))
    border = (int(238 + 16 * tint), int(208 + 26 * tint), int(44 + 28 * tint), 255)
    base, s, _ = _shop_card_base(w, h, bg_t, bg_b, border, level=level)
    W, H = w * s, h * s
    bd = ImageDraw.Draw(base)

    draw_text_outlined(bd, (W / 2, 74 * s), "SPEED", load_font(FONT_BOLD, 50 * s), (255, 248, 186, 255), INK, int(7 * s))

    cx, cy = W / 2, H * 0.45
    draw_inked_ellipse(base, (cx - 120 * s, cy - 120 * s, cx + 120 * s, cy + 120 * s),
                       (252, 246, 206, 255), INK, 7 * s)

    chev_colors = [(255, 242, 26, 255), (232, 224, 118, 255), (214, 212, 138, 255)]
    for idx in range(3):
        ox = cx - 64 * s + idx * 54 * s
        pts = [
            (ox - 24 * s, cy - 58 * s), (ox + 4 * s, cy - 58 * s),
            (ox + 46 * s, cy), (ox + 4 * s, cy + 58 * s),
            (ox - 24 * s, cy + 58 * s), (ox + 18 * s, cy),
        ]
        col = (255, 242, 26, 255) if (level >= 4 or idx < max(1, (level + 1) // 2)) else chev_colors[idx]
        fill_and_ink(base, pts, col, INK, 6.5 * s)

    bd = ImageDraw.Draw(base)
    spark_pos = [(-124, -76), (124, -76), (-126, 72), (126, 72)]
    for k in range(min(4, max(0, level - 1))):
        _draw_sparkle(bd, cx + spark_pos[k][0] * s, cy + spark_pos[k][1] * s, (16 + level * 2) * s)

    _draw_shop_pips(base, level, (255, 232, 34, 255), s, W, H)
    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# 8. World props & environments
# ---------------------------------------------------------------------------

def gen_house_2(w: int = 512, h: int = 295) -> Image.Image:
    """Short wide crooked cottage matching houseTall.png with jagged torn-off bottom."""
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss

    # Jagged torn-off brown foundation spikes (matching houseTall.png bottom!)
    torn = [
        (W * 0.08, H * 0.72), (W * 0.92, H * 0.72),
        (W * 0.90, H * 0.87), (W * 0.78, H * 0.78),
        (W * 0.67, H * 0.98), (W * 0.56, H * 0.81),
        (W * 0.45, H * 0.90), (W * 0.34, H * 0.80),
        (W * 0.22, H * 0.96), (W * 0.11, H * 0.82),
    ]
    fill_and_ink(base, torn, H_TORN, INK_SOFT, 6.5 * s)

    # Red-brick chimney on left roof slope (matching houseTall.png)
    chim = [(W * 0.18, H * 0.12), (W * 0.27, H * 0.12), (W * 0.27, H * 0.36), (W * 0.18, H * 0.36)]
    def brick_lines(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        for by in (0.18, 0.24, 0.30):
            dd.line([(W * 0.18, H * by), (W * 0.27, H * by)], fill=INK_SOFT, width=int(3.5 * s))
        dd.line([(W * 0.225, H * 0.12), (W * 0.225, H * 0.18)], fill=INK_SOFT, width=int(3.5 * s))
        dd.line([(W * 0.21, H * 0.24), (W * 0.21, H * 0.30)], fill=INK_SOFT, width=int(3.5 * s))
        dd.rectangle((W * 0.24, H * 0.12, W * 0.28, H * 0.38), fill=H_CHIMNEY_DARK)
    fill_and_ink(base, chim, H_CHIMNEY, INK_SOFT, 6 * s, brick_lines)

    # Plaster cottage body (slightly crooked playful angles)
    wall = [
        (W * 0.09, H * 0.36), (W * 0.50, H * 0.08), (W * 0.91, H * 0.36),
        (W * 0.92, H * 0.75), (W * 0.08, H * 0.75),
    ]
    def wall_detail(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Subtle plaster shade strip along right side & under eaves
        dd.polygon([(W * 0.06, H * 0.34), (W * 0.50, H * 0.06), (W * 0.94, H * 0.34),
                    (W * 0.94, H * 0.44), (W * 0.50, H * 0.16), (W * 0.06, H * 0.44)], fill=H_PLASTER_SH)
        # Exposed timber beams
        dd.rectangle((W * 0.07, H * 0.42, W * 0.93, H * 0.45), fill=H_TIMBER)
        dd.rectangle((W * 0.14, H * 0.33, W * 0.165, H * 0.75), fill=H_TIMBER)
        dd.rectangle((W * 0.835, H * 0.33, W * 0.86, H * 0.75), fill=H_TIMBER)
        dd.rectangle((W * 0.485, H * 0.42, W * 0.51, H * 0.75), fill=H_TIMBER)
    fill_and_ink(base, wall, H_PLASTER, INK_SOFT, 6.5 * s, wall_detail)

    # Sloped thick brown timber roof eaves
    roof_l = [(W * 0.02, H * 0.40), (W * 0.50, H * 0.03), (W * 0.52, H * 0.09), (W * 0.05, H * 0.45)]
    roof_r = [(W * 0.98, H * 0.40), (W * 0.50, H * 0.03), (W * 0.48, H * 0.09), (W * 0.95, H * 0.45)]
    fill_and_ink(base, roof_l, H_ROOF, INK_SOFT, 6 * s)
    fill_and_ink(base, roof_r, H_ROOF_DARK, INK_SOFT, 6 * s)

    # Slate windows + cross mullions (left + right + upper oval!)
    bd = ImageDraw.Draw(base)
    for wx0, wy0, wx1, wy1 in ((0.21, 0.50, 0.38, 0.66), (0.68, 0.50, 0.81, 0.65)):
        bd.rectangle((W * wx0, H * wy0, W * wx1, H * wy1), fill=H_WINDOW, outline=INK_SOFT, width=int(5.5 * s))
        bd.polygon([(W * (wx0 + 0.01), H * (wy0 + 0.01)), (W * (wx0 + 0.07), H * (wy0 + 0.01)),
                    (W * (wx0 + 0.01), H * (wy1 - 0.01))], fill=H_WINDOW_HI)
        mx, my = (wx0 + wx1) / 2, (wy0 + wy1) / 2
        bd.line([(W * mx, H * wy0), (W * mx, H * wy1)], fill=INK_SOFT, width=int(4 * s))
        bd.line([(W * wx0, H * my), (W * wx1, H * my)], fill=INK_SOFT, width=int(4 * s))

    # Oval attic window
    draw_inked_ellipse(base, (W * 0.44, H * 0.19, W * 0.56, H * 0.36), H_WINDOW, INK_SOFT, 5 * s)
    bd = ImageDraw.Draw(base)
    bd.line([(W * 0.50, H * 0.19), (W * 0.50, H * 0.36)], fill=INK_SOFT, width=int(3.5 * s))
    bd.line([(W * 0.44, H * 0.275), (W * 0.56, H * 0.275)], fill=INK_SOFT, width=int(3.5 * s))

    # Cozy dark wooden front door
    bd.rectangle((W * 0.52, H * 0.50, W * 0.63, H * 0.745), fill=H_TIMBER, outline=INK_SOFT, width=int(5.5 * s))
    bd.rectangle((W * 0.54, H * 0.53, W * 0.61, H * 0.62), fill=H_WINDOW, outline=INK_SOFT, width=int(4 * s))
    bd.ellipse((W * 0.535, H * 0.645, W * 0.556, H * 0.678), fill=(196, 174, 128, 255), outline=INK_SOFT, width=int(3 * s))

    return finalize(base, w, h)


def gen_cloud_platform(w: int = 512, h: int = 229) -> Image.Image:
    """Floating one-way cloud platform with flat readable top landing edge and puffy scalloped underside."""
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss

    pts = catmull_rom([
        (W * 0.05, H * 0.34), (W * 0.12, H * 0.17), (W * 0.30, H * 0.15),
        (W * 0.50, H * 0.145), (W * 0.70, H * 0.15), (W * 0.88, H * 0.17),
        (W * 0.95, H * 0.34), (W * 0.96, H * 0.56), (W * 0.87, H * 0.73),
        (W * 0.76, H * 0.70), (W * 0.67, H * 0.86), (W * 0.56, H * 0.80),
        (W * 0.48, H * 0.92), (W * 0.38, H * 0.80), (W * 0.27, H * 0.85),
        (W * 0.18, H * 0.70), (W * 0.09, H * 0.72), (W * 0.04, H * 0.54),
    ], True, 8)

    def cloud_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Soft lavender-blue shaded underside billows
        for cx, cy, rx, ry in (
            (0.14, 0.72, 0.16, 0.22),
            (0.32, 0.82, 0.19, 0.24),
            (0.50, 0.88, 0.21, 0.26),
            (0.69, 0.82, 0.19, 0.24),
            (0.86, 0.72, 0.16, 0.22),
        ):
            dd.ellipse((W * (cx - rx), H * (cy - ry), W * (cx + rx), H * (cy + ry)), fill=(182, 198, 222, 255))
        # Crisp bright landing strip highlight along the top edge
        dd.rounded_rectangle((W * 0.07, H * 0.13, W * 0.93, H * 0.31), radius=18 * s, fill=(255, 255, 255, 255))
        # Subtle inner billow curl arcs
        for lx, ly in ((0.22, 0.56), (0.44, 0.62), (0.68, 0.58)):
            arc = [(W * (lx + 0.065 * math.cos(t)), H * (ly + 0.09 * math.sin(t))) for t in [k / 6 * math.pi for k in range(7)]]
            stroke_open(dd, arc, (138, 158, 188, 185), 5.0 * s)

    fill_and_ink(base, pts, (242, 248, 254, 255), (68, 84, 108, 255), 8.5 * s, cloud_shade)
    return finalize(base, w, h)


def gen_sleepy_golem(w: int = 512, h: int = 486) -> Image.Image:
    """
    100% ORIGINAL IP-SAFE replacement for `snorlax_asleep`:
    'Mossy Slumbering Capybara-Golem' — curled round river-stone & moss giant
    sleeping peacefully with leaf sprout, daisy, tan belly, and floating 'Zzz'.
    """
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss
    cx, cy = W * 0.49, H * 0.59

    # Floating cozy blue-white "Zzz" above-right
    bd = ImageDraw.Draw(base)
    draw_text_outlined(bd, (W * 0.76, H * 0.20), "Z", load_font(FONT_ROUND, 66 * s), (226, 242, 255, 255), INK, int(6 * s))
    draw_text_outlined(bd, (W * 0.84, H * 0.12), "z", load_font(FONT_ROUND, 46 * s), (206, 232, 252, 255), INK, int(5 * s))
    draw_text_outlined(bd, (W * 0.90, H * 0.065), "z", load_font(FONT_ROUND, 32 * s), (188, 224, 248, 255), INK, int(4 * s))

    # Cute sprout + daisy growing on top of mossy back
    stem = catmull_rom([(cx - 10 * s, cy - 122 * s), (cx - 14 * s, cy - 166 * s), (cx - 2 * s, cy - 196 * s)], False, 8)
    stroke_open(bd, stem, INK, 11 * s)
    stroke_open(bd, stem, (82, 134, 58, 255), 5.5 * s)
    leaf_l = catmull_rom([(cx - 12 * s, cy - 170 * s), (cx - 56 * s, cy - 188 * s), (cx - 48 * s, cy - 154 * s)], True, 6)
    leaf_r = catmull_rom([(cx - 6 * s, cy - 178 * s), (cx + 38 * s, cy - 196 * s), (cx + 32 * s, cy - 162 * s)], True, 6)
    fill_and_ink(base, leaf_l, (112, 174, 68, 255), INK, 6 * s)
    fill_and_ink(base, leaf_r, (98, 158, 58, 255), INK, 6 * s)
    fcx, fcy = cx - 2 * s, cy - 198 * s
    for k in range(6):
        a = k * math.pi / 3
        draw_inked_ellipse(base, (fcx + 12 * s * math.cos(a) - 8 * s, fcy + 12 * s * math.sin(a) - 8 * s,
                                  fcx + 12 * s * math.cos(a) + 8 * s, fcy + 12 * s * math.sin(a) + 8 * s),
                           WHITE, INK, 3.5 * s)
    draw_inked_ellipse(base, (fcx - 7 * s, fcy - 7 * s, fcx + 7 * s, fcy + 7 * s), (248, 206, 54, 255), INK, 3.5 * s)

    # Tiny rounded ears tucked BEHIND the outer boulder silhouette!
    for ex, ey in ((-128, -104), (118, -104)):
        draw_inked_ellipse(base, (cx + (ex - 30) * s, cy + (ey - 28) * s,
                                  cx + (ex + 30) * s, cy + (ey + 28) * s), (126, 132, 118, 255), INK, 8.5 * s)
        draw_inked_ellipse(base, (cx + (ex - 15) * s, cy + (ey - 13) * s,
                                  cx + (ex + 15) * s, cy + (ey + 13) * s), (192, 162, 148, 255), (0, 0, 0, 0), 0)

    # Chunky mossy sleeping body (wide boulder-like round silhouette matching CapsuleCollider2D)
    body = catmull_rom([
        (cx - 196 * s, cy + 72 * s), (cx - 184 * s, cy - 36 * s), (cx - 110 * s, cy - 116 * s),
        (cx - 12 * s, cy - 134 * s), (cx + 96 * s, cy - 110 * s), (cx + 178 * s, cy - 36 * s),
        (cx + 194 * s, cy + 78 * s), (cx + 146 * s, cy + 148 * s), (cx, cy + 158 * s),
        (cx - 150 * s, cy + 146 * s),
    ], True, 10)

    def golem_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        moss = catmull_rom([
            (cx - 190 * s, cy - 8 * s), (cx - 140 * s, cy - 126 * s), (cx, cy - 150 * s),
            (cx + 132 * s, cy - 120 * s), (cx + 190 * s, cy - 14 * s), (cx + 124 * s, cy - 10 * s),
            (cx + 70 * s, cy - 42 * s), (cx + 6 * s, cy - 18 * s), (cx - 64 * s, cy - 46 * s),
            (cx - 128 * s, cy - 10 * s),
        ], True, 8)
        dd.polygon(moss, fill=(104, 144, 78, 255))
        dd.ellipse((cx - 110 * s, cy - 122 * s, cx + 60 * s, cy - 58 * s), fill=(134, 176, 98, 170))
        dd.ellipse((cx - 136 * s, cy + 28 * s, cx + 132 * s, cy + 206 * s), fill=(224, 212, 184, 255))
        dd.ellipse((cx - 210 * s, cy + 110 * s, cx + 210 * s, cy + 230 * s), fill=(98, 102, 92, 120))
        for px, py, pr in ((-122, 42, 14), (138, 22, 12), (-98, -68, 11), (86, -64, 13)):
            dd.ellipse((cx + (px - pr) * s, cy + (py - pr * 0.7) * s,
                        cx + (px + pr) * s, cy + (py + pr * 0.7) * s), fill=(116, 122, 110, 120))

    fill_and_ink(base, body, (144, 148, 138, 255), INK, 9.5 * s, golem_shade)

    # Adorable wide square-ish sleeping capybara snout!
    snout = catmull_rom([
        (cx - 58 * s, cy + 4 * s), (cx + 42 * s, cy + 4 * s),
        (cx + 60 * s, cy + 44 * s), (cx + 38 * s, cy + 78 * s),
        (cx - 54 * s, cy + 78 * s), (cx - 72 * s, cy + 42 * s),
    ], True, 8)
    fill_and_ink(base, snout, (186, 174, 152, 255), INK, 7 * s)

    # Serene closed eyes, nostrils, tiny peaceful smile, and warm cheek blush!
    bd = ImageDraw.Draw(base)
    for bx in (-96, 80):
        bd.ellipse((cx + (bx - 20) * s, cy + 12 * s, cx + (bx + 20) * s, cy + 38 * s), fill=(226, 168, 154, 185))
    stroke_open(bd, [(cx - 98 * s, cy - 12 * s), (cx - 72 * s, cy + 2 * s), (cx - 48 * s, cy - 12 * s)], INK, 7.5 * s)
    stroke_open(bd, [(cx + 34 * s, cy - 12 * s), (cx + 58 * s, cy + 2 * s), (cx + 84 * s, cy - 12 * s)], INK, 7.5 * s)
    # Capybara nostrils
    bd.ellipse((cx - 28 * s, cy + 20 * s, cx - 12 * s, cy + 30 * s), fill=INK)
    bd.ellipse((cx + 0 * s, cy + 20 * s, cx + 16 * s, cy + 30 * s), fill=INK)
    # Tiny peaceful nose line & smile
    stroke_open(bd, [(cx - 6 * s, cy + 34 * s), (cx - 6 * s, cy + 52 * s)], INK, 5 * s)
    stroke_open(bd, [(cx - 24 * s, cy + 50 * s), (cx - 6 * s, cy + 58 * s), (cx + 14 * s, cy + 50 * s)], INK, 5.2 * s)

    # Chunky stubby paws tucked at front bottom
    for px in (-94, 86):
        draw_inked_ellipse(base, (cx + (px - 42) * s, cy + 106 * s, cx + (px + 42) * s, cy + 158 * s),
                           (124, 130, 118, 255), INK, 7.5 * s)
        bd = ImageDraw.Draw(base)
        for tx in (-14, 10):
            stroke_open(bd, [(cx + (px + tx) * s, cy + 136 * s), (cx + (px + tx) * s, cy + 154 * s)], INK, 4.5 * s)

    return finalize(base, w, h)


def gen_anvil(w: int = 512, h: int = 288) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss

    pts = [
        (W * 0.05, H * 0.25), (W * 0.28, H * 0.19), (W * 0.90, H * 0.19),
        (W * 0.90, H * 0.37), (W * 0.72, H * 0.44), (W * 0.67, H * 0.65),
        (W * 0.85, H * 0.78), (W * 0.85, H * 0.92), (W * 0.22, H * 0.92),
        (W * 0.22, H * 0.78), (W * 0.39, H * 0.65), (W * 0.34, H * 0.44),
        (W * 0.22, H * 0.39),
    ]

    def anvil_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Top steel face bevel highlight
        dd.polygon([(W * 0.04, H * 0.25), (W * 0.28, H * 0.17), (W * 0.92, H * 0.17),
                    (W * 0.92, H * 0.26), (W * 0.26, H * 0.26)], fill=(128, 136, 148, 255))
        dd.rectangle((W * 0.30, H * 0.19, W * 0.86, H * 0.225), fill=(182, 190, 200, 190))
        # Dark cast shadow underside & base step
        dd.rectangle((W * 0.56, H * 0.37, W * 0.92, H * 0.95), fill=(42, 45, 52, 125))
        dd.rectangle((W * 0.20, H * 0.78, W * 0.88, H * 0.95), fill=(46, 50, 56, 160))
        # Subtle waist specular edge
        dd.line([(W * 0.40, H * 0.44), (W * 0.44, H * 0.66)], fill=(120, 128, 140, 150), width=int(7 * s))

    fill_and_ink(base, pts, (68, 72, 80, 255), INK, 9.5 * s, anvil_shade)
    # Hardy hole on top back
    bd = ImageDraw.Draw(base)
    bd.rectangle((W * 0.77, H * 0.22, W * 0.83, H * 0.28), fill=(26, 28, 32, 255), outline=INK, width=int(3 * s))
    return finalize(base, w, h)


def gen_barrel(w: int = 512, h: int = 512) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss

    pts = catmull_rom([
        (W * 0.22, H * 0.10), (W * 0.50, H * 0.06), (W * 0.78, H * 0.10),
        (W * 0.88, H * 0.36), (W * 0.89, H * 0.54), (W * 0.85, H * 0.76),
        (W * 0.77, H * 0.90), (W * 0.50, H * 0.94), (W * 0.23, H * 0.90),
        (W * 0.15, H * 0.76), (W * 0.11, H * 0.54), (W * 0.12, H * 0.36),
    ], True, 10)

    def barrel_detail(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Curved vertical oak stave lines
        for fx in (-0.30, -0.15, 0.0, 0.15, 0.30):
            st = catmull_rom([
                (W * (0.50 + fx * 0.85), H * 0.04),
                (W * (0.50 + fx * 1.18), H * 0.50),
                (W * (0.50 + fx * 0.85), H * 0.96),
            ], False, 10)
            stroke_open(dd, st, (86, 52, 22, 210), 6 * s)
        # Left sunlit highlight & right shadow
        dd.rectangle((W * 0.10, 0, W * 0.34, H), fill=(182, 128, 70, 90))
        dd.rectangle((W * 0.64, 0, W * 0.92, H), fill=(68, 40, 16, 110))
        # Dark iron hoops
        for hy, hw in ((0.22, 0.065), (0.48, 0.06), (0.76, 0.065)):
            dd.rectangle((0, H * (hy - hw / 2), W, H * (hy + hw / 2)), fill=(60, 64, 72, 255))
            dd.line([(0, H * (hy - hw / 2)), (W, H * (hy - hw / 2))], fill=INK, width=int(6 * s))
            dd.line([(0, H * (hy + hw / 2)), (W, H * (hy + hw / 2))], fill=INK, width=int(6 * s))
            dd.line([(W * 0.12, H * (hy - hw * 0.2)), (W * 0.45, H * (hy - hw * 0.2))], fill=(122, 130, 142, 170), width=int(4 * s))
            # Rivets on hoops
            for rx in (0.24, 0.40, 0.60, 0.76):
                dd.ellipse((W * rx - 6 * s, H * hy - 6 * s, W * rx + 6 * s, H * hy + 6 * s),
                           fill=(140, 148, 158, 255), outline=INK, width=int(3 * s))

    fill_and_ink(base, pts, (148, 96, 46, 255), INK, 10 * s, barrel_detail)
    # Top oval rim lid highlight
    bd = ImageDraw.Draw(base)
    draw_inked_ellipse(base, (W * 0.22, H * 0.075, W * 0.78, H * 0.15), (126, 78, 36, 255), INK, 7 * s)
    return finalize(base, w, h)


def gen_crate(w: int = 511, h: int = 512) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss
    m = 20 * s
    bd = ImageDraw.Draw(base)

    # Outer crate base
    bd.rounded_rectangle((m, m, W - m, H - m), radius=14 * s, fill=(196, 150, 92, 255), outline=INK, width=int(10 * s))
    # Horizontal inner planks
    im = m + 42 * s
    bd.rectangle((im, im, W - im, H - im), fill=(176, 128, 72, 255), outline=INK, width=int(6 * s))
    for k in range(1, 4):
        py = im + (H - 2 * im) * k / 4
        bd.line([(im, py), (W - im, py)], fill=(96, 62, 28, 220), width=int(6 * s))

    # Diagonal cross-brace
    brace = [
        (im - 4 * s, H - im - 46 * s), (W - im - 46 * s, im - 4 * s),
        (W - im + 4 * s, im + 46 * s), (im + 46 * s, H - im + 4 * s),
    ]
    fill_and_ink(base, brace, (208, 162, 104, 255), INK, 7.5 * s)

    # Perimeter timber frame strips
    bd = ImageDraw.Draw(base)
    fw = 42 * s
    for rect in (
        (m, m, W - m, m + fw),
        (m, H - m - fw, W - m, H - m),
        (m, m + fw, m + fw, H - m - fw),
        (W - m - fw, m + fw, W - m, H - m - fw),
    ):
        bd.rectangle(rect, fill=(208, 162, 102, 255), outline=INK, width=int(7.5 * s))

    # Corner nails
    for nx in (m + 21 * s, W - m - 21 * s):
        for ny in (m + 21 * s, H - m - 21 * s):
            bd.ellipse((nx - 7 * s, ny - 7 * s, nx + 7 * s, ny + 7 * s), fill=(72, 68, 66, 255), outline=INK, width=int(3 * s))
    return finalize(base, w, h)


def gen_tree(w: int = 414, h: int = 512) -> Image.Image:
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss

    # Bark trunk aligned with EdgeCollider2D near lower center
    trunk = catmull_rom([
        (W * 0.36, H * 0.96), (W * 0.42, H * 0.78), (W * 0.41, H * 0.56),
        (W * 0.59, H * 0.56), (W * 0.58, H * 0.78), (W * 0.65, H * 0.96),
    ], True, 8)

    def bark_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        dd.rectangle((W * 0.52, H * 0.50, W * 0.70, H), fill=(66, 42, 24, 150))
        for bx, by0, by1 in ((0.45, 0.62, 0.88), (0.52, 0.58, 0.74), (0.55, 0.78, 0.93)):
            stroke_open(dd, [(W * bx, H * by0), (W * (bx - 0.01), H * ((by0 + by1) / 2)), (W * bx, H * by1)], (48, 30, 16, 200), 5 * s)

    fill_and_ink(base, trunk, (96, 66, 42, 255), INK, 8.5 * s, bark_shade)

    # Lush layered puffy canopy occupying upper ~62%
    lobes = []
    for k in range(14):
        ang = 2 * math.pi * k / 14
        rx = W * (0.41 + 0.045 * math.sin(k * 3))
        ry = H * (0.28 + 0.035 * math.cos(k * 2))
        lobes.append((W * 0.50 + rx * math.cos(ang), H * 0.32 + ry * math.sin(ang)))

    def leaf_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        # Deeper olive underside shadow puffs
        dd.ellipse((W * 0.06, H * 0.30, W * 0.96, H * 0.66), fill=(64, 108, 44, 255))
        # Sunlit moss-green top clusters
        for cx, cy, rx, ry in ((0.38, 0.18, 0.22, 0.12), (0.60, 0.22, 0.20, 0.11), (0.26, 0.30, 0.16, 0.10)):
            dd.ellipse((W * (cx - rx), H * (cy - ry), W * (cx + rx), H * (cy + ry)), fill=(122, 174, 72, 230))
        # Playful scalloped leaf arcs
        for lx, ly, lr in ((0.24, 0.38, 0.07), (0.48, 0.44, 0.09), (0.70, 0.38, 0.08), (0.34, 0.24, 0.08)):
            pts = [(W * (lx + lr * math.cos(t)), H * (ly + lr * 0.6 * math.sin(t))) for t in [k / 8 * math.pi for k in range(9)]]
            stroke_open(dd, pts, (44, 76, 30, 170), 5.5 * s)

    fill_and_ink(base, catmull_rom(lobes, True, 8), (82, 132, 54, 255), INK, 9 * s, leaf_shade)
    return finalize(base, w, h)


def gen_toxic_cloud(w: int = 512, h: int = 317) -> Image.Image:
    """Billowing sickly chartreuse-olive toxic gas cloud with swirling inner puffs and rising wisps."""
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss

    halo = Image.new("RGBA", base.size, (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    for cx, cy, rx, ry in ((0.28, 0.56, 0.24, 0.30), (0.52, 0.46, 0.34, 0.36), (0.74, 0.56, 0.22, 0.28)):
        hd.ellipse((W * (cx - rx), H * (cy - ry), W * (cx + rx), H * (cy + ry)), fill=(154, 184, 62, 118))
    halo = halo.filter(ImageFilter.GaussianBlur(radius=14 * s))
    base.alpha_composite(halo)

    # Billowing core silhouette with distinct noxious lobes
    pts = catmull_rom([
        (W * 0.08, H * 0.68), (W * 0.11, H * 0.46), (W * 0.24, H * 0.38),
        (W * 0.29, H * 0.22), (W * 0.44, H * 0.26), (W * 0.55, H * 0.12),
        (W * 0.69, H * 0.26), (W * 0.80, H * 0.28), (W * 0.90, H * 0.46),
        (W * 0.93, H * 0.68), (W * 0.80, H * 0.84), (W * 0.62, H * 0.82),
        (W * 0.50, H * 0.90), (W * 0.34, H * 0.84), (W * 0.18, H * 0.85),
    ], True, 8)

    def gas_shade(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        dd.ellipse((W * 0.04, H * 0.52, W * 0.96, H * 1.05), fill=(84, 104, 38, 225))
        for cx, cy, rx, ry in ((0.44, 0.34, 0.17, 0.16), (0.64, 0.42, 0.15, 0.14), (0.28, 0.46, 0.14, 0.13)):
            dd.ellipse((W * (cx - rx), H * (cy - ry), W * (cx + rx), H * (cy + ry)), fill=(192, 220, 88, 215))
        # Twin counter-rotating toxic spiral swirls!
        swirl_l = [(W * 0.34 + 34 * s * math.cos(t) * (t / 6), H * 0.58 + 20 * s * math.sin(t) * (t / 6)) for t in [k / 4 for k in range(26)]]
        swirl_r = [(W * 0.66 - 28 * s * math.cos(t) * (t / 6), H * 0.60 + 18 * s * math.sin(t) * (t / 6)) for t in [k / 4 for k in range(24)]]
        stroke_open(dd, swirl_l, (62, 78, 26, 200), 7.5 * s)
        stroke_open(dd, swirl_r, (62, 78, 26, 190), 6.5 * s)

    fill_and_ink(base, pts, (143, 170, 66, 236), (56, 68, 24, 235), 7.0 * s, gas_shade)

    # Rising wispy tendrils + floating toxic bubbles!
    bd = ImageDraw.Draw(base)
    for sx, sy0, sy1, amp in ((0.22, 0.36, 0.14, 10), (0.76, 0.28, 0.08, -12)):
        wisp = [(W * sx + math.sin(t * 2.2) * amp * s, H * (sy0 - (sy0 - sy1) * t)) for t in [k / 8 for k in range(9)]]
        stroke_open(bd, wisp, (158, 190, 68, 190), 11 * s)
        stroke_open(bd, wisp, (56, 68, 24, 140), 3.5 * s)
    for bx, by, br in ((0.18, 0.22, 16), (0.83, 0.20, 13), (0.68, 0.10, 11), (0.37, 0.11, 10), (0.12, 0.36, 9)):
        draw_inked_ellipse(base, (W * bx - br * s, H * by - br * s, W * bx + br * s, H * by + br * s),
                           (182, 212, 82, 220), (56, 68, 24, 220), 4.5 * s)
        ImageDraw.Draw(base).ellipse((W * bx - br * 0.45 * s, H * by - br * 0.50 * s, W * bx, H * by - br * 0.05 * s), fill=(232, 248, 164, 220))

    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# 9. NPC Bystanders (4 colored + original `joel`) & waving `armAnimation` (18 frames)
# ---------------------------------------------------------------------------

def gen_bystander(
    shirt_col: Tuple,
    pants_col: Tuple,
    accent_col: Tuple,
    hair_col: Tuple,
    skin_col: Tuple,
    style: str,
    w: int = 512,
    h: int = 384,
) -> Image.Image:
    """
    Playful fleeing cartoon bystander on 4:3 canvas.
    Aligned to BoxCollider2D (centered around x=0.50, feet ~y=0.79, head ~y=0.14)
    so `armAnimation` overlay aligns directly at shoulder height!
    """
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    cx = W * (0.422 if style == "joel" else 0.50)
    s = ss * 0.92

    # Legs running/splaying nervously
    bd = ImageDraw.Draw(base)
    draw_inked_capsule(bd, (cx - 18 * s, H * 0.54), (cx - 34 * s, H * 0.78), 11 * s, pants_col, INK, 6 * s)
    draw_inked_capsule(bd, (cx + 18 * s, H * 0.54), (cx + 36 * s, H * 0.77), 11 * s, pants_col, INK, 6 * s)
    # Sneakers / flip-flops
    draw_inked_ellipse(base, (cx - 56 * s, H * 0.76, cx - 22 * s, H * 0.82), accent_col, INK, 5 * s)
    draw_inked_ellipse(base, (cx + 22 * s, H * 0.75, cx + 56 * s, H * 0.81), accent_col, INK, 5 * s)

    # Torso / shirt (slightly pear/rounded charming cartoon shape)
    torso = catmull_rom([
        (cx - 38 * s, H * 0.34), (cx + 38 * s, H * 0.34),
        (cx + 46 * s, H * 0.58), (cx - 46 * s, H * 0.58),
    ], True, 6)
    def shirt_detail(detail: Image.Image, dd: ImageDraw.ImageDraw) -> None:
        if style == "joel":
            # Fun tropical stripes on beachgoer shirt
            for sy in (0.40, 0.47, 0.53):
                dd.line([(cx - 50 * s, H * sy), (cx + 50 * s, H * sy)], fill=(255, 226, 134, 210), width=int(6 * s))
        else:
            dd.rectangle((cx - 10 * s, H * 0.30, cx + 10 * s, H * 0.62), fill=accent_col)
    fill_and_ink(base, torso, shirt_col, INK, 7 * s, shirt_detail)

    # Short shoulder stubs (joel gets full waving beachgoer arms since no armAnimation is over joel!)
    if style == "joel":
        _draw_arm(base, (cx - 36 * s, H * 0.38), (cx - 72 * s, H * 0.30), (cx - 84 * s, H * 0.16), s * 0.82, False)
        _draw_arm(base, (cx + 36 * s, H * 0.38), (cx + 76 * s, H * 0.28), (cx + 90 * s, H * 0.14), s * 0.82, False)
    else:
        bd = ImageDraw.Draw(base)
        draw_inked_capsule(bd, (cx - 38 * s, H * 0.38), (cx - 56 * s, H * 0.36), 10 * s, shirt_col, INK, 6 * s)
        draw_inked_capsule(bd, (cx + 38 * s, H * 0.38), (cx + 56 * s, H * 0.36), 10 * s, shirt_col, INK, 6 * s)

    # Head
    hx, hy = cx, H * 0.24
    draw_inked_ellipse(base, (hx - 42 * s, hy - 44 * s, hx + 42 * s, hy + 42 * s), skin_col, INK, 7 * s)

    # Hair / accessory variations per bystander!
    if style == "joel":
        # Beachgoer visor + messy surfer tuft + sunglasses pushed up!
        hair = catmull_rom([(hx - 44 * s, hy - 8 * s), (hx - 36 * s, hy - 54 * s), (hx, hy - 64 * s), (hx + 38 * s, hy - 52 * s), (hx + 44 * s, hy - 10 * s), (hx + 18 * s, hy - 34 * s), (hx - 18 * s, hy - 34 * s)], True, 6)
        fill_and_ink(base, hair, hair_col, INK, 6 * s)
        bd = ImageDraw.Draw(base)
        bd.rounded_rectangle((hx - 36 * s, hy - 38 * s, hx - 4 * s, hy - 20 * s), radius=5 * s, fill=(32, 42, 54, 255), outline=INK, width=int(4 * s))
        bd.rounded_rectangle((hx + 4 * s, hy - 38 * s, hx + 36 * s, hy - 20 * s), radius=5 * s, fill=(32, 42, 54, 255), outline=INK, width=int(4 * s))
        bd.line([(hx - 4 * s, hy - 30 * s), (hx + 4 * s, hy - 30 * s)], fill=INK, width=int(4 * s))
    elif style == "cap":
        hair = catmull_rom([(hx - 44 * s, hy - 8 * s), (hx - 32 * s, hy - 50 * s), (hx + 32 * s, hy - 50 * s), (hx + 46 * s, hy - 10 * s)], True, 6)
        fill_and_ink(base, hair, accent_col, INK, 6 * s)
        bd = ImageDraw.Draw(base)
        bd.rounded_rectangle((hx - 54 * s, hy - 18 * s, hx + 32 * s, hy - 6 * s), radius=6 * s, fill=accent_col, outline=INK, width=int(5 * s))
    elif style == "tuft":
        hair = catmull_rom([(hx - 42 * s, hy - 10 * s), (hx - 24 * s, hy - 60 * s), (hx, hy - 48 * s), (hx + 16 * s, hy - 66 * s), (hx + 40 * s, hy - 14 * s)], True, 6)
        fill_and_ink(base, hair, hair_col, INK, 6 * s)
    else:
        hair = catmull_rom([(hx - 44 * s, hy - 6 * s), (hx - 40 * s, hy - 46 * s), (hx, hy - 54 * s), (hx + 40 * s, hy - 46 * s), (hx + 44 * s, hy - 6 * s)], True, 6)
        fill_and_ink(base, hair, hair_col, INK, 6 * s)

    # Panicked eyes & O mouth!
    bd = ImageDraw.Draw(base)
    for ex in (-16, 16):
        bd.ellipse((hx + (ex - 10) * s, hy - 12 * s, hx + (ex + 10) * s, hy + 10 * s), fill=WHITE, outline=INK, width=int(4.5 * s))
        bd.ellipse((hx + (ex - 3.5) * s, hy - 3 * s, hx + (ex + 3.5) * s, hy + 4 * s), fill=INK)
    bd.ellipse((hx - 14 * s, hy + 14 * s, hx + 14 * s, hy + 34 * s), fill=(154, 46, 52, 255), outline=INK, width=int(5 * s))

    # Panic sweat drop
    sp = (hx + 46 * s, hy - 22 * s)
    fill_and_ink(base, catmull_rom([sp, (sp[0] - 8 * s, sp[1] + 18 * s), (sp[0], sp[1] + 24 * s), (sp[0] + 8 * s, sp[1] + 18 * s)], True, 5),
                 (122, 208, 252, 255), INK, 3.8 * s)

    return finalize(base, w, h)


def gen_arm_anim(frame_idx: int, total: int = 18, w: int = 512, h: int = 352) -> Image.Image:
    """Flailing cartoon waving arms overlay centered directly above NPC shoulders."""
    base, ss = make_canvas(w, h, 3)
    W, H = w * ss, h * ss
    s = ss
    phase = 2 * math.pi * frame_idx / total

    for side in (-1.0, 1.0):
        sway = math.sin(phase * 2 + (0.0 if side < 0 else 0.85)) * 0.28
        elbow_ang = side * (0.56 + sway * 0.40)
        wrist_ang = side * (0.22 + math.sin(phase * 2 + 0.55 + (0.0 if side < 0 else 1.0)) * 0.44)

        sh = (W * 0.50 + side * 52 * s, H * 0.86)
        el = (sh[0] + math.sin(elbow_ang) * 76 * s, sh[1] - math.cos(elbow_ang) * 90 * s)
        wr = (el[0] + math.sin(wrist_ang) * 72 * s, el[1] - math.cos(wrist_ang) * 86 * s)

        # Single continuous bent-arm ink silhouette + warm skin fill (no clunky circle seam!)
        bd = ImageDraw.Draw(base)
        stroke_open(bd, [sh, el, wr], INK, 38 * s + 15 * s)
        stroke_open(bd, [sh, el, wr], P_SKIN, 38 * s)

        # Expressive waving cartoon hand (big readable palm + 5 fingers)
        hx = wr[0] + math.sin(wrist_ang) * 16 * s
        hy = wr[1] - math.cos(wrist_ang) * 16 * s
        draw_inked_ellipse(base, (hx - 23 * s, hy - 21 * s, hx + 23 * s, hy + 21 * s), P_SKIN, INK, 7.0 * s)
        bd = ImageDraw.Draw(base)
        for fa, fl in ((-0.92, 32), (-0.42, 41), (0.0, 44), (0.42, 39), (0.88, 30)):
            a = wrist_ang + fa
            fx = hx + math.sin(a) * fl * s
            fy = hy - math.cos(a) * fl * s
            stroke_open(bd, [(hx, hy), (fx, fy)], INK, 18 * s)
            stroke_open(bd, [(hx, hy), (fx, fy)], P_SKIN, 8.5 * s)

        # Bold comic motion arcs flanking each waving hand
        for r_off, alpha in ((50, 175), (66, 115)):
            r_arc = r_off * s
            a_mid = wrist_ang + side * 0.55
            arc_pts = [
                (hx + math.sin(a_mid - 0.50 + t * 1.0) * r_arc,
                 hy - math.cos(a_mid - 0.50 + t * 1.0) * r_arc)
                for t in [k / 6 for k in range(7)]
            ]
            stroke_open(bd, arc_pts, (36, 38, 46, alpha), 5.5 * s)

    return finalize(base, w, h)


# ---------------------------------------------------------------------------
# Registry of ALL 79 missing/replacement sprites (exact names & shipped ARs)
# ---------------------------------------------------------------------------

def build_specs() -> List[Tuple[str, int, int, Callable[[], Image.Image]]]:
    specs: List[Tuple[str, int, int, Callable[[], Image.Image]]] = []

    # 1. armAnimation (18)
    for i in range(18):
        name = f"animation_{i:03d}"
        specs.append((name, 512, 352, (lambda idx=i: gen_arm_anim(idx, 18, 512, 352))))

    # 2. anvil (1)
    specs.append(("anvil", 512, 288, lambda: gen_anvil(512, 288)))

    # 3. back (2) (1)
    specs.append(("back (2)", 512, 384, lambda: gen_back_2(512, 384)))

    # 4. barrel (1)
    specs.append(("barrel", 512, 512, lambda: gen_barrel(512, 512)))

    # 5. chickens (11)
    chicken_names = ["chicken-1", "chicken-2 - Copy"] + [f"chicken-2 - Copy ({k})" for k in range(2, 11)]
    for idx, cname in enumerate(chicken_names):
        specs.append((cname, 370, 512, (lambda i=idx: gen_chicken(i, 11, 370, 512))))

    # 6. crate (1)
    specs.append(("crate", 511, 512, lambda: gen_crate(511, 512)))

    # 7. NPCs (5)
    specs.append(("green purplegreengreen red", 512, 384, lambda: gen_bystander(
        (56, 168, 86, 255), (126, 72, 168, 255), (218, 62, 62, 255), (78, 52, 36, 255), P_SKIN, "tuft", 512, 384)))
    specs.append(("greengreen red", 512, 384, lambda: gen_bystander(
        (68, 178, 74, 255), (42, 108, 62, 255), (214, 58, 58, 255), (56, 38, 26, 255), (222, 192, 168, 255), "cap", 512, 384)))
    specs.append(("purplegreen purplegreengreen red", 512, 384, lambda: gen_bystander(
        (134, 72, 174, 255), (62, 154, 78, 255), (224, 72, 72, 255), (38, 32, 36, 255), (236, 212, 192, 255), "round", 512, 384)))
    specs.append(("red", 512, 384, lambda: gen_bystander(
        (232, 92, 46, 255), (52, 76, 118, 255), (218, 46, 46, 255), (128, 76, 38, 255), P_SKIN, "cap", 512, 384)))
    specs.append(("joel", 512, 384, lambda: gen_bystander(
        (46, 174, 178, 255), (194, 172, 132, 255), (238, 112, 82, 255), (96, 62, 34, 255), (232, 202, 178, 255), "joel", 512, 384)))

    # 8. house 2 (1)
    specs.append(("house 2", 512, 295, lambda: gen_house_2(512, 295)))

    # 9. player jump/fall/return (3)
    specs.append(("jump_stationary_000", 265, 512, lambda: gen_player_pose("idle", 265, 512)))
    specs.append(("jump_stationary_008", 265, 512, lambda: gen_player_pose("jump", 265, 512)))
    specs.append(("jump_stationary_009", 265, 512, lambda: gen_player_pose("fall", 265, 512)))

    # 10. cloud platform (1)
    specs.append(("rock 1 spikescloud platform", 512, 229, lambda: gen_cloud_platform(512, 229)))

    # 11. saw (8)
    for i in range(1, 9):
        specs.append((f"saw_{i}", 334, 345, (lambda idx=i - 1: gen_saw(idx, 334, 345))))

    # 12. shark (6 — skipping 3 & 5!)
    for step, sid in enumerate((0, 1, 2, 4, 6, 7)):
        specs.append((f"shark_{sid}", 512, 384, (lambda st=step: gen_shark(st, 512, 384))))

    # 13. shop cards (16)
    specs.append(("shop exit", 423, 512, lambda: gen_shop_exit(423, 512)))
    for lvl in range(1, 6):
        specs.append((f"shop health lvl {lvl}", 423, 512, (lambda lv=lvl: gen_shop_health(lv, 423, 512))))
    for lvl in range(1, 6):
        # NOTE spelling: 'level', NOT 'lvl'!
        specs.append((f"shop jump level {lvl}", 423, 512, (lambda lv=lvl: gen_shop_jump(lv, 423, 512))))
    for lvl in range(1, 6):
        specs.append((f"shop speed lvl {lvl}", 423, 512, (lambda lv=lvl: gen_shop_speed(lv, 423, 512))))

    # 14. IP-safe sleeping creature (1)
    specs.append(("snorlax_asleep", 512, 486, lambda: gen_sleepy_golem(512, 486)))

    # 15. toxic cloud (1)
    specs.append(("toxic cloud", 512, 317, lambda: gen_toxic_cloud(512, 317)))

    # 16. tree (1)
    specs.append(("tree", 414, 512, lambda: gen_tree(414, 512)))

    # 17. chasing wave frames (3)
    specs.append(("wave-2_0000_Layer-6", 386, 512, lambda: gen_wave_frame(0, 386, 512)))
    specs.append(("wave-2_0001_Layer-4", 462, 512, lambda: gen_wave_frame(1, 462, 512)))
    specs.append(("wave-2_0002_Layer-2", 428, 512, lambda: gen_wave_frame(2, 428, 512)))

    return specs


# ---------------------------------------------------------------------------
# Visual contact sheet renderer
# ---------------------------------------------------------------------------

def render_contact_sheet(generated: dict[str, Image.Image], out_path: Path) -> None:
    sections = [
        ("Hero poses & Chasing waves", [
            "jump_stationary_000", "jump_stationary_008", "jump_stationary_009",
            "wave_2_0000_layer_6", "wave_2_0001_layer_4", "wave_2_0002_layer_2",
        ]),
        ("Chicken chaos (sample frames 0, 2, 4, 6, 8, 10)", [
            "chicken_1", "chicken_2_copy_2", "chicken_2_copy_4",
            "chicken_2_copy_6", "chicken_2_copy_8", "chicken_2_copy_10",
        ]),
        ("Buzzsaw (frames 1, 2, 4, 6) & Sharks (0, 2, 4, 7)", [
            "saw_1", "saw_2", "saw_4", "saw_6",
            "shark_0", "shark_2", "shark_4", "shark_7",
        ]),
        ("Shop UI Cards (Exit, Jump 1/3/5, Health 1/3/5, Speed 1/3/5)", [
            "shop_exit", "shop_jump_level_1", "shop_jump_level_3", "shop_jump_level_5",
            "shop_health_lvl_1", "shop_health_lvl_3", "shop_health_lvl_5",
            "shop_speed_lvl_1", "shop_speed_lvl_3", "shop_speed_lvl_5",
        ]),
        ("Props, Backdrop & IP-Safe Sleeping Golem", [
            "back_2", "house_2", "rock_1_spikescloud_platform", "snorlax_asleep",
            "anvil", "barrel", "crate", "tree", "toxic_cloud",
        ]),
        ("Bystanders & Waving Arm Overlay (sample frames 0, 5, 10, 15)", [
            "joel", "red", "greengreen_red", "green_purplegreengreen_red", "purplegreen_purplegreengreen_red",
            "animation_000", "animation_005", "animation_010", "animation_015",
        ]),
    ]

    cols = 6
    cell_w, cell_h = 220, 235
    pad = 16
    hdr_h = 34
    rows_total = sum(math.ceil(len(items) / cols) for _, items in sections)
    sheet_w = cols * (cell_w + pad) + pad
    sheet_h = len(sections) * (hdr_h + 10) + rows_total * (cell_h + pad) + 64

    sheet = Image.new("RGBA", (sheet_w, sheet_h), (34, 42, 54, 255))
    sd = ImageDraw.Draw(sheet)
    title_font = load_font(FONT_BOLD, 24)
    sec_font = load_font(FONT_BOLD, 16)
    lbl_font = load_font(FONT_BOLD, 12)
    sd.text((pad, 16), "WaveWorld Custom Art Contact Sheet (79/79 generated sprites)", font=title_font, fill=(248, 250, 252, 255))

    y = 58
    for title, keys in sections:
        sd.text((pad, y + 6), title, font=sec_font, fill=(148, 212, 248, 255))
        y += hdr_h
        for idx, k in enumerate(keys):
            r, c = divmod(idx, cols)
            x0 = pad + c * (cell_w + pad)
            y0 = y + r * (cell_h + pad)
            # Checkerboard transparency backing
            sd.rounded_rectangle((x0, y0, x0 + cell_w, y0 + cell_h - 24), radius=8, fill=(214, 224, 234, 255))
            sq = 16
            for cy in range(y0 + 4, y0 + cell_h - 28, sq):
                for cx in range(x0 + 4, x0 + cell_w - 4, sq):
                    if ((cx - x0) // sq + (cy - y0) // sq) % 2 == 0:
                        sd.rectangle((cx, cy, min(cx + sq, x0 + cell_w - 4), min(cy + sq, y0 + cell_h - 28)), fill=(238, 244, 250, 255))
            im = generated[k]
            tw, th = cell_w - 16, cell_h - 40
            scale = min(tw / im.width, th / im.height)
            rw, rh = max(1, int(im.width * scale)), max(1, int(im.height * scale))
            thumb = im.resize((rw, rh), Image.LANCZOS)
            sheet.alpha_composite(thumb, (x0 + (cell_w - rw) // 2, y0 + (cell_h - 24 - rh) // 2))
            disp = k if len(k) <= 20 else k[:18] + ".."
            sd.text((x0 + cell_w // 2, y0 + cell_h - 11), f"{disp} ({im.width}x{im.height})", font=lbl_font, fill=(226, 232, 240, 255), anchor="mm")
        y += math.ceil(len(keys) / cols) * (cell_h + pad) + 10

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, "PNG")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    specs = build_specs()
    assert len(specs) == 79, f"Expected 79 sprites, got {len(specs)}"

    index_entries = []
    generated: dict[str, Image.Image] = {}
    keys_seen = set()

    for sprite_name, w, h, fn in specs:
        key = sanitize_key(sprite_name)
        assert key not in keys_seen, f"Duplicate sanitized key: {key}"
        keys_seen.add(key)
        assert max(w, h) <= 512, f"{key} exceeds 512px: {w}x{h}"

        img = fn()
        assert img.size == (w, h), f"{key} wrong size {img.size} != {(w, h)}"
        assert img.mode == "RGBA"
        out_file = OUT_DIR / f"{key}.png"
        img.save(out_file, "PNG", optimize=True)
        generated[key] = img
        index_entries.append({
            "key": key,
            "spriteName": sprite_name,
            "width": w,
            "height": h,
            "aspectRatio": round(w / h, 4),
        })

    INDEX_PATH.write_text(json.dumps(index_entries, indent=2) + "\n", encoding="utf-8")
    render_contact_sheet(generated, CONTACT_SHEET_PATH)
    print(f"Generated {len(index_entries)}/79 sprites -> {OUT_DIR}")
    print(f"Index -> {INDEX_PATH}")
    print(f"Contact sheet -> {CONTACT_SHEET_PATH}")


if __name__ == "__main__":
    main()
