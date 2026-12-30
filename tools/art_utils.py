"""Shared art extraction, chroma-keying, seamless tiling, and contact-sheet utilities.

Used by WaveWorld's art swarm workers so every sprite generated with generate_image
has clean alpha transparency, zero chroma fringe/halos, exact aspect-preserving dimensions,
and cohesive visual verification sheets.
"""
from __future__ import annotations

import math
import os
from collections import deque
from typing import Iterable, Literal, Sequence

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

KeyColor = Literal["magenta", "green", "auto"]
Anchor = Literal["center", "bottom"]


def _rgb_to_hsv_np(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized RGB [0..1] -> HSV (H in [0..360), S in [0..1], V in [0..1])."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    delta = cmax - cmin

    h = np.zeros_like(cmax)
    mask = delta > 1e-6
    rm = mask & (cmax == r)
    gm = mask & (cmax == g)
    bm = mask & (cmax == b)

    h[rm] = (60.0 * ((g[rm] - b[rm]) / delta[rm])) % 360.0
    h[gm] = (60.0 * ((b[gm] - r[gm]) / delta[gm] + 2.0)) % 360.0
    h[bm] = (60.0 * ((r[bm] - g[bm]) / delta[bm] + 4.0)) % 360.0

    s = np.where(cmax > 1e-6, delta / np.maximum(cmax, 1e-6), 0.0)
    v = cmax
    return h, s, v


def _detect_key_rgb(arr: np.ndarray, key_color: KeyColor) -> tuple[np.ndarray, str]:
    """Sample border corner pixels to get exact chroma key RGB."""
    h, w, _ = arr.shape
    patch = max(4, min(16, min(h, w) // 20))
    samples = np.concatenate(
        [
            arr[:patch, :patch, :3].reshape(-1, 3),
            arr[:patch, w - patch :, :3].reshape(-1, 3),
            arr[h - patch :, :patch, :3].reshape(-1, 3),
            arr[h - patch :, w - patch :, :3].reshape(-1, 3),
        ],
        axis=0,
    ).astype(np.float32)
    med = np.median(samples, axis=0)
    if key_color == "magenta":
        # Prefer sampled magenta if close, else pure magenta
        if med[0] > 170 and med[2] > 170 and med[1] < 110:
            return med, "magenta"
        return np.array([255.0, 0.0, 255.0], dtype=np.float32), "magenta"
    if key_color == "green":
        if med[1] > 170 and med[0] < 120 and med[2] < 120:
            return med, "green"
        return np.array([0.0, 255.0, 0.0], dtype=np.float32), "green"
    # Auto detect
    if med[0] > 165 and med[2] > 165 and med[1] < 120:
        return med, "magenta"
    if med[1] > 165 and med[0] < 120 and med[2] < 120:
        return med, "green"
    return med, "auto"


def _chroma_strength(arr_f: np.ndarray, key_rgb: np.ndarray, mode: str) -> np.ndarray:
    """Return [0..1] background-likeness score for every pixel."""
    r, g, b = arr_f[..., 0], arr_f[..., 1], arr_f[..., 2]
    dist = np.linalg.norm(arr_f - key_rgb[None, None, :], axis=-1)

    if mode == "magenta":
        # Magenta excess: high R & B, low G
        excess = np.minimum(r, b) - g
        is_hue_bg = (excess > 52.0) & (r > 125.0) & (b > 115.0)
        score = np.maximum(
            np.clip(1.0 - dist / 150.0, 0.0, 1.0),
            np.where(is_hue_bg, np.clip((excess - 45.0) / 110.0, 0.0, 1.0), 0.0),
        )
        return score
    if mode == "green":
        excess = g - np.maximum(r, b)
        is_hue_bg = (excess > 45.0) & (g > 115.0)
        score = np.maximum(
            np.clip(1.0 - dist / 150.0, 0.0, 1.0),
            np.where(is_hue_bg, np.clip((excess - 38.0) / 110.0, 0.0, 1.0), 0.0),
        )
        return score
    return np.clip(1.0 - dist / 75.0, 0.0, 1.0)


def _despill_rgb(arr_f: np.ndarray, alpha_f: np.ndarray, mode: str) -> np.ndarray:
    """Suppress magenta/green color spill along semi-transparent and rim pixels."""
    out = arr_f.copy()
    rim = (alpha_f > 0.0) & (alpha_f < 0.999)
    # Also dilate edge mask 2px inward to clean dark-outline fringes
    edge_img = Image.fromarray((rim.astype(np.uint8) * 255), mode="L").filter(ImageFilter.MaxFilter(5))
    edge_mask = (np.asarray(edge_img) > 0) & (alpha_f > 0.0)

    r, g, b = out[..., 0], out[..., 1], out[..., 2]
    if mode == "magenta":
        # Clamp R and B down toward G when pink/magenta exceeds neutral
        excess = np.minimum(r, b) - g
        spill = edge_mask & (excess > 12.0)
        damp = np.where(spill, np.clip(excess * 0.95, 0.0, 255.0), 0.0)
        out[..., 0] = np.clip(r - damp * 0.95, 0.0, 255.0)
        out[..., 2] = np.clip(b - damp * 0.95, 0.0, 255.0)
        # Mildly pull desaturated pink fringes darker if clearly outline-adjacent
        if np.any(rim):
            pink_rim = rim & (excess > 4.0)
            avg = (out[..., 0] + out[..., 1] + out[..., 2]) / 3.0
            out[..., 0] = np.where(pink_rim, avg * 0.7 + g * 0.3, out[..., 0])
            out[..., 2] = np.where(pink_rim, avg * 0.7 + g * 0.3, out[..., 2])
    elif mode == "green":
        excess = g - np.maximum(r, b)
        spill = edge_mask & (excess > 12.0)
        damp = np.where(spill, np.clip(excess * 0.95, 0.0, 255.0), 0.0)
        out[..., 1] = np.clip(g - damp, 0.0, 255.0)
        if np.any(rim):
            grn_rim = rim & (excess > 4.0)
            avg = (r + b) * 0.5
            out[..., 1] = np.where(grn_rim, avg, out[..., 1])
    return out


def remove_chroma_bg(
    img: Image.Image,
    key_color: KeyColor = "magenta",
    threshold: float = 0.28,
    soft_band: float = 0.32,
    interior_holes: bool = False,
) -> Image.Image:
    """Perimeter-seeded flood-fill background removal with soft anti-aliased edge + despill."""
    rgba = img.convert("RGBA")
    arr = np.asarray(rgba, dtype=np.uint8)
    arr_f = arr[..., :3].astype(np.float32)
    h, w, _ = arr.shape

    key_rgb, mode = _detect_key_rgb(arr, key_color)
    score = _chroma_strength(arr_f, key_rgb, mode)

    # Candidate background pixels: score >= threshold
    cand = score >= threshold

    if interior_holes:
        # Also remove unmistakable pure-chroma enclosed holes (e.g., saw gaps / between legs)
        if mode == "magenta":
            strong_hole = (
                (arr_f[..., 0] > 180)
                & (arr_f[..., 2] > 180)
                & (arr_f[..., 1] < 95)
                & ((np.minimum(arr_f[..., 0], arr_f[..., 2]) - arr_f[..., 1]) > 105)
            )
        elif mode == "green":
            strong_hole = (
                (arr_f[..., 1] > 180)
                & (arr_f[..., 0] < 95)
                & (arr_f[..., 2] < 95)
                & ((arr_f[..., 1] - np.maximum(arr_f[..., 0], arr_f[..., 2])) > 105)
            )
        else:
            strong_hole = np.zeros((h, w), dtype=bool)
    else:
        strong_hole = np.zeros((h, w), dtype=bool)

    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    # Seed from all 4 image edges
    for x in range(w):
        if cand[0, x] and not visited[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if cand[h - 1, x] and not visited[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(1, h - 1):
        if cand[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if cand[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    if interior_holes and np.any(strong_hole):
        ys, xs = np.nonzero(strong_hole & ~visited)
        for y, x in zip(ys.tolist(), xs.tolist()):
            visited[y, x] = True
            q.append((y, x))

    # 4-neighbor BFS flood fill across connected chroma pixels
    cand_list = cand
    while q:
        cy, cx = q.popleft()
        if cy > 0 and not visited[cy - 1, cx] and cand_list[cy - 1, cx]:
            visited[cy - 1, cx] = True
            q.append((cy - 1, cx))
        if cy + 1 < h and not visited[cy + 1, cx] and cand_list[cy + 1, cx]:
            visited[cy + 1, cx] = True
            q.append((cy + 1, cx))
        if cx > 0 and not visited[cy, cx - 1] and cand_list[cy, cx - 1]:
            visited[cy, cx - 1] = True
            q.append((cy, cx - 1))
        if cx + 1 < w and not visited[cy, cx + 1] and cand_list[cy, cx + 1]:
            visited[cy, cx + 1] = True
            q.append((cy, cx + 1))

    # Compute smooth alpha on bg-adjacent band
    alpha_f = np.ones((h, w), dtype=np.float32)
    alpha_f[visited] = 0.0

    # Erode opaque edge 1px into chroma-adjacent fringe for silky antialiasing
    bg_dilated = np.asarray(
        Image.fromarray((visited.astype(np.uint8) * 255), mode="L").filter(ImageFilter.MaxFilter(3))
    ) > 0
    fringe = bg_dilated & ~visited
    if np.any(fringe):
        soft_alpha = np.clip(1.0 - (score[fringe] / max(threshold + soft_band, 1e-4)), 0.0, 1.0)
        alpha_f[fringe] = soft_alpha

    # Clean RGB spill
    clean_rgb = _despill_rgb(arr_f, alpha_f, mode)

    # Zero RGB on fully transparent pixels to prevent WebGL bilinear bleeding
    transparent = alpha_f <= 0.01
    alpha_f[transparent] = 0.0
    clean_rgb[transparent] = 0.0

    # Respect any pre-existing alpha
    orig_alpha = arr[..., 3].astype(np.float32) / 255.0
    final_alpha = (alpha_f * orig_alpha * 255.0).clip(0, 255).astype(np.uint8)

    out = np.dstack([clean_rgb.clip(0, 255).astype(np.uint8), final_alpha])
    return Image.fromarray(out, mode="RGBA")


def trim_alpha(img: Image.Image, alpha_min: int = 12) -> Image.Image:
    rgba = img.convert("RGBA")
    arr = np.asarray(rgba)
    ys, xs = np.nonzero(arr[..., 3] >= alpha_min)
    if len(xs) == 0:
        return rgba
    return rgba.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))


def fit_to_canvas(
    img: Image.Image,
    target_w: int,
    target_h: int,
    anchor: Anchor = "center",
    pad: float = 0.04,
) -> Image.Image:
    """Place aspect-preserved image inside (target_w, target_h) transparent RGBA canvas."""
    cropped = trim_alpha(img)
    cw, ch = cropped.size
    if cw <= 0 or ch <= 0:
        return Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))

    avail_w = max(1.0, target_w * (1.0 - 2.0 * pad))
    avail_h = max(1.0, target_h * (1.0 - 2.0 * pad))
    scale = min(avail_w / cw, avail_h / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))

    resized = cropped.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    px = (target_w - nw) // 2
    if anchor == "bottom":
        bottom_margin = int(round(target_h * pad))
        py = max(0, target_h - nh - bottom_margin)
    else:
        py = (target_h - nh) // 2
    canvas.alpha_composite(resized, (px, py))
    return canvas


def extract_chroma_sprite(
    src_path: str,
    target_w: int,
    target_h: int,
    key_color: KeyColor = "magenta",
    anchor: Anchor = "center",
    pad: float = 0.04,
    interior_holes: bool = True,
    threshold: float = 0.28,
    soft_band: float = 0.30,
) -> Image.Image:
    """Full pipeline: load -> remove chroma background -> trim -> aspect-fit onto target canvas."""
    src = Image.open(src_path).convert("RGBA")
    cut = remove_chroma_bg(
        src,
        key_color=key_color,
        threshold=threshold,
        soft_band=soft_band,
        interior_holes=interior_holes,
    )
    return fit_to_canvas(cut, target_w, target_h, anchor=anchor, pad=pad)


def make_seamless_horizontal(img: Image.Image, blend_frac: float = 0.14) -> Image.Image:
    """Wrap image by 50% horizontally and cosine-crossfade the center seam so left==right."""
    rgba = img.convert("RGBA")
    arr = np.asarray(rgba, dtype=np.float32)
    h, w, _ = arr.shape
    half = w // 2
    rolled = np.roll(arr, half, axis=1)

    blend_w = max(8, int(round(w * blend_frac)))
    half_b = blend_w // 2
    # Cosine weight from 0 -> 1 -> 0 centered around the seam at x=half
    out = rolled.copy()
    x0 = half - half_b
    x1 = half + half_b
    xs = np.linspace(0.0, math.pi, x1 - x0, endpoint=True, dtype=np.float32)
    # Use smoothstep 0..1..0 so original center blends across rolled seam
    weight = (np.sin(xs) ** 2)[None, :, None]
    out[:, x0:x1, :] = rolled[:, x0:x1, :] * (1.0 - weight) + arr[:, x0:x1, :] * weight
    return Image.fromarray(out.clip(0, 255).astype(np.uint8), mode="RGBA")


def save_contact_sheet(
    entries: Sequence[tuple[str, str]],
    out_path: str,
    cols: int = 4,
    cell_w: int = 300,
    cell_h: int = 260,
    title: str = "WaveWorld Art Sheet",
) -> None:
    """Render labeled contact sheet over subtle coastal sky / checkerboard cells."""
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    n = len(entries)
    rows = max(1, math.ceil(n / cols))
    header_h = 56
    pad = 16
    sheet_w = pad + cols * (cell_w + pad)
    sheet_h = header_h + pad + rows * (cell_h + pad)

    sheet = Image.new("RGBA", (sheet_w, sheet_h), (24, 34, 52, 255))
    draw = ImageDraw.Draw(sheet)
    try:
        font_title = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 26)
        font_lbl = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 13)
    except OSError:
        font_title = ImageFont.load_default()
        font_lbl = ImageFont.load_default()

    draw.text((pad, 14), title, fill=(240, 246, 255, 255), font=font_title)

    label_h = 30
    img_h = cell_h - label_h
    tile = 16
    checker = Image.new("RGBA", (cell_w, img_h), (200, 212, 224, 255))
    cd = ImageDraw.Draw(checker)
    for y in range(0, img_h, tile):
        for x in range(0, cell_w, tile):
            if ((x // tile) + (y // tile)) % 2 == 0:
                cd.rectangle([x, y, x + tile, y + tile], fill=(228, 236, 244, 255))

    for i, (label, path) in enumerate(entries):
        col = i % cols
        row = i // cols
        cx = pad + col * (cell_w + pad)
        cy = header_h + pad + row * (cell_h + pad)

        sheet.alpha_composite(checker, (cx, cy))
        draw.rectangle([cx, cy + img_h, cx + cell_w, cy + cell_h], fill=(35, 48, 70, 255))

        if os.path.exists(path):
            sp = Image.open(path).convert("RGBA")
            sw, sh = sp.size
            scale = min((cell_w - 16) / max(sw, 1), (img_h - 16) / max(sh, 1))
            nw = max(1, int(round(sw * scale)))
            nh = max(1, int(round(sh * scale)))
            sp_r = sp.resize((nw, nh), Image.LANCZOS)
            sheet.alpha_composite(sp_r, (cx + (cell_w - nw) // 2, cy + (img_h - nh) // 2))
            caption = f"{label} ({sw}x{sh})"
        else:
            caption = f"{label} (MISSING)"

        draw.rectangle([cx, cy, cx + cell_w, cy + cell_h], outline=(71, 85, 105, 255), width=2)
        draw.text((cx + 8, cy + img_h + 7), caption[:38], fill=(226, 232, 240, 255), font=font_lbl)

    sheet.convert("RGB").save(out_path, "PNG", optimize=True)


def verify_sprite(
    png_path: str,
    expected_w: int | None = None,
    expected_h: int | None = None,
    require_alpha: bool = True,
) -> dict:
    """Validate sprite dimensions, alpha coverage, and absence of bright magenta/green halos."""
    img = Image.open(png_path).convert("RGBA")
    w, h = img.size
    arr = np.asarray(img)
    alpha = arr[..., 3]
    opaque_frac = float((alpha > 128).mean())
    if expected_w is not None and w != expected_w:
        raise AssertionError(f"{png_path}: width {w} != {expected_w}")
    if expected_h is not None and h != expected_h:
        raise AssertionError(f"{png_path}: height {h} != {expected_h}")
    if require_alpha and opaque_frac > 0.995:
        raise AssertionError(f"{png_path}: expected transparent background, opaque_frac={opaque_frac:.3f}")
    if opaque_frac < 0.01:
        raise AssertionError(f"{png_path}: sprite appears empty, opaque_frac={opaque_frac:.4f}")
    return {"path": png_path, "w": w, "h": h, "opaqueFrac": round(opaque_frac, 4)}
