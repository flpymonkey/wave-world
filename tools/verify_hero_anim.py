#!/usr/bin/env python3
"""Validate WaveWorld hero animation sprites, run continuity, legacy parity, and contact sheets.

Usage:
    /home/antigravity/sources/.venv/bin/python tools/verify_hero_anim.py <art_dir> [--sheet <out.png>]

Checks all 32 enumerated dedicated hero PNGs across 9 states:
  - hero_idle_0..3 (4)
  - hero_run_00..11 (12)
  - hero_jump_0..2 (3)
  - hero_apex_0..1 (2)
  - hero_fall_0..2 (3)
  - hero_land_0..1 (2)
  - hero_bump_0..1 (2)
  - hero_hurt_0..1 (2)
  - hero_tumble_0..1 (2)
plus 21 synced legacy fallback PNGs:
  - run_000..017 (18)
  - jump_stationary_000, jump_stationary_008, jump_stationary_009 (3)
Total: 53 PNGs.

Exit code: 0 on full PASS, 1 on FAIL.
"""
from __future__ import annotations

import argparse
import os
import sys
from dataclasses import dataclass, field

import numpy as np
from PIL import Image, ImageDraw, ImageFont

EXPECTED_W = 460
EXPECTED_H = 512
ALPHA_FG_THRESH = 20

# Quantitative tolerances (keep in sync with docs/research-character-animation.md)
MAX_HEAD_WIDTH_RATIO = 1.12
MAX_RUN_CX_STD = 10.0
MAX_RUN_ADJ_DCX = 22.0
MAX_RUN_GAP_RANGE = 24
MAX_RUN_ADJ_DGAP = 14
MAX_RUN_TOP_RANGE = 36
MAX_RUN_ADJ_DTOP = 22
MIN_ADJ_RAW_IOU_DIFF = 0.15
WARN_ADJ_RAW_IOU_DIFF = 0.20
MIN_WRAP_FLOOR_PX = 10.0
MIN_MEAN_LOWER_IOU_DIFF = 0.10
MIN_MEAN_LOWER_RGB_DIFF = 15.0
MIN_PAIR_LOWER_IOU_DIFF = 0.02
MIN_PAIR_LOWER_RGB_DIFF = 8.0

STATE_GROUPS: list[tuple[str, list[str]]] = [
    ("hero_idle", [f"hero_idle_{i}.png" for i in range(4)]),
    ("hero_run", [f"hero_run_{i:02d}.png" for i in range(12)]),
    ("hero_jump", [f"hero_jump_{i}.png" for i in range(3)]),
    ("hero_apex", [f"hero_apex_{i}.png" for i in range(2)]),
    ("hero_fall", [f"hero_fall_{i}.png" for i in range(3)]),
    ("hero_land", [f"hero_land_{i}.png" for i in range(2)]),
    ("hero_bump", [f"hero_bump_{i}.png" for i in range(2)]),
    ("hero_hurt", [f"hero_hurt_{i}.png" for i in range(2)]),
    ("hero_tumble", [f"hero_tumble_{i}.png" for i in range(2)]),
]

DEDICATED_FILES: list[str] = [fn for _, files in STATE_GROUPS for fn in files]

LEGACY_SYNC_MAP: list[tuple[str, str]] = (
    [
        ("jump_stationary_000.png", "hero_idle_0.png"),
        ("jump_stationary_008.png", "hero_jump_1.png"),
        ("jump_stationary_009.png", "hero_fall_1.png"),
    ]
    + [(f"run_{i:03d}.png", f"hero_run_{i:02d}.png") for i in range(12)]
    + [(f"run_{i:03d}.png", f"hero_run_{i - 12:02d}.png") for i in range(12, 18)]
)

ALL_EXPECTED_FILES: list[str] = DEDICATED_FILES + [leg for leg, _ in LEGACY_SYNC_MAP]


@dataclass
class FrameCheck:
    name: str
    path: str
    exists: bool = False
    readable: bool = False
    mode: str = "-"
    has_alpha: bool = False
    w: int = 0
    h: int = 0
    opaque_frac: float = 0.0
    border_max_a: int = -1
    neon_green_rim: int = 0
    neon_magenta_rim: int = 0
    top_y: int | None = None
    bot_y: int | None = None
    bot_gap: int | None = None
    cx: float | None = None
    bcx: float | None = None
    head_w: int | None = None
    errors: list[str] = field(default_factory=list)
    rgba: np.ndarray | None = None

    @property
    def ok(self) -> bool:
        return len(self.errors) == 0


def _dilate_bool(mask: np.ndarray, radius: int) -> np.ndarray:
    """Fast pure-NumPy square binary dilation."""
    out = mask.copy()
    for _ in range(radius):
        p = np.pad(out, 1, mode="constant", constant_values=False)
        out = (
            p[:-2, :-2] | p[:-2, 1:-1] | p[:-2, 2:]
            | p[1:-1, :-2] | p[1:-1, 1:-1] | p[1:-1, 2:]
            | p[2:, :-2] | p[2:, 1:-1] | p[2:, 2:]
        )
    return out


def _count_neon_rim(rgba: np.ndarray) -> tuple[int, int]:
    """Count neon-green / neon-magenta pixels along semi-transparent and 2px boundary rims."""
    alpha = rgba[..., 3]
    transparent = alpha == 0
    near_transparent = _dilate_bool(transparent, 2)
    rim = (alpha > 0) & ((alpha < 250) | near_transparent)
    if not np.any(rim):
        return 0, 0

    r = rgba[..., 0].astype(np.int16)
    g = rgba[..., 1].astype(np.int16)
    b = rgba[..., 2].astype(np.int16)
    neon_green = rim & ((g - np.maximum(r, b)) > 95) & (g > 170)
    neon_magenta = rim & ((np.minimum(r, b) - g) > 95) & (r > 170) & (b > 170)
    return int(neon_green.sum()), int(neon_magenta.sum())


def inspect_file(art_dir: str, name: str, keep_rgba: bool = False) -> FrameCheck:
    path = os.path.join(art_dir, name)
    res = FrameCheck(name=name, path=path)
    if not os.path.isfile(path):
        res.errors.append("MISSING")
        return res
    res.exists = True

    try:
        with Image.open(path) as im:
            res.mode = im.mode
            res.w, res.h = im.size
            res.has_alpha = im.mode == "RGBA" or (im.mode == "P" and "transparency" in im.info)
            rgba_im = im.convert("RGBA")
            arr = np.asarray(rgba_im, dtype=np.uint8).copy()
    except Exception as exc:
        res.errors.append(f"UNREADABLE ({exc.__class__.__name__})")
        return res

    res.readable = True
    if not res.has_alpha:
        res.errors.append(f"MODE={res.mode} (expected RGBA or P+transparency)")
    if res.w != EXPECTED_W or res.h != EXPECTED_H:
        res.errors.append(f"SIZE={res.w}x{res.h} (expected {EXPECTED_W}x{EXPECTED_H})")

    alpha = arr[..., 3]
    res.opaque_frac = float((alpha > 128).mean())
    if res.opaque_frac < 0.01:
        res.errors.append(f"EMPTY(opaque={res.opaque_frac:.4f})")
    elif res.opaque_frac > 0.995:
        res.errors.append(f"OPAQUE_BG(opaque={res.opaque_frac:.4f})")

    bmax = int(
        max(
            alpha[0, :].max(),
            alpha[-1, :].max(),
            alpha[:, 0].max(),
            alpha[:, -1].max(),
        )
    )
    res.border_max_a = bmax
    if bmax != 0:
        res.errors.append(f"EDGE_CLIP(border_max_a={bmax})")

    ng, nm = _count_neon_rim(arr)
    res.neon_green_rim = ng
    res.neon_magenta_rim = nm
    if ng > 0:
        res.errors.append(f"NEON_GREEN_RIM({ng}px)")
    if nm > 0:
        res.errors.append(f"NEON_MAGENTA_RIM({nm}px)")

    fg = alpha > ALPHA_FG_THRESH
    ys, xs = np.nonzero(fg)
    if len(xs) > 0:
        y0, y1 = int(ys.min()), int(ys.max())
        x0, x1 = int(xs.min()), int(xs.max())
        oh = y1 - y0 + 1
        head_y1 = y0 + max(1, int(round(oh * 0.30)))
        _, hxs = np.nonzero(fg[y0:head_y1, :])
        res.top_y = y0
        res.bot_y = y1
        res.bot_gap = (res.h - 1) - y1
        res.cx = float(xs.mean())
        res.bcx = 0.5 * (x0 + x1)
        res.head_w = int(hxs.max() - hxs.min() + 1) if len(hxs) > 0 else 0

    if keep_rgba:
        res.rgba = arr
    return res


def _shift_canvas(arr: np.ndarray, dx: int, dy: int) -> np.ndarray:
    """Translate HxWxC or HxW array with zero-fill (no wrap)."""
    h, w = arr.shape[:2]
    out = np.zeros_like(arr)
    src_x0 = max(0, -dx)
    src_x1 = min(w, w - dx)
    dst_x0 = max(0, dx)
    dst_x1 = min(w, w + dx)
    src_y0 = max(0, -dy)
    src_y1 = min(h, h - dy)
    dst_y0 = max(0, dy)
    dst_y1 = min(h, h + dy)
    if src_x1 > src_x0 and src_y1 > src_y0:
        out[dst_y0:dst_y1, dst_x0:dst_x1] = arr[src_y0:src_y1, src_x0:src_x1]
    return out


def analyze_run_cycle(checks: dict[str, FrameCheck]) -> tuple[list[str], list[dict], dict]:
    """Run continuity, wrap, head-width, and L/R half-cycle difference checks on hero_run_00..11."""
    errors: list[str] = []
    pair_rows: list[dict] = []
    summary: dict = {}

    run_names = [f"hero_run_{i:02d}.png" for i in range(12)]
    frames = [checks[n] for n in run_names]
    if any(
        not f.readable or f.w != EXPECTED_W or f.h != EXPECTED_H or f.rgba is None or f.cx is None or f.bot_y is None or f.head_w is None
        for f in frames
    ):
        errors.append("RUN_METRICS_SKIPPED (missing, unreadable, or mis-sized hero_run_00..11 frames)")
        return errors, pair_rows, summary

    head_ws = [int(f.head_w) for f in frames]  # type: ignore[arg-type]
    cxs = [float(f.cx) for f in frames]  # type: ignore[arg-type]
    bcxs = [float(f.bcx) for f in frames]  # type: ignore[arg-type]
    gaps = [int(f.bot_gap) for f in frames]  # type: ignore[arg-type]
    tops = [int(f.top_y) for f in frames]  # type: ignore[arg-type]

    min_hw = max(1, min(head_ws))
    hw_ratio = max(head_ws) / min_hw
    cx_std = float(np.std(cxs))
    adj_dcx = [abs(cxs[i + 1] - cxs[i]) for i in range(11)]
    max_adj_dcx = max(adj_dcx)
    med_adj_dcx = float(np.median(adj_dcx))
    wrap_dcx = abs(cxs[0] - cxs[11])
    wrap_dcx_limit = max(2.0 * med_adj_dcx, MIN_WRAP_FLOOR_PX)

    gap_range = max(gaps) - min(gaps)
    adj_dgap = [abs(gaps[i + 1] - gaps[i]) for i in range(11)]
    max_adj_dgap = max(adj_dgap)
    med_adj_dgap = float(np.median(adj_dgap))
    wrap_dgap = abs(gaps[0] - gaps[11])
    wrap_dgap_limit = max(2.0 * med_adj_dgap, MIN_WRAP_FLOOR_PX)

    top_range = max(tops) - min(tops)
    adj_dtop = [abs(tops[i + 1] - tops[i]) for i in range(11)]
    max_adj_dtop = max(adj_dtop)
    dtop_idx = adj_dtop.index(max_adj_dtop)

    adj_raw_iou_diffs: list[float] = []
    for i in range(12):
        fa = frames[i]
        fb = frames[(i + 1) % 12]
        assert fa.rgba is not None and fb.rgba is not None
        a_mask = fa.rgba[..., 3] > ALPHA_FG_THRESH
        b_mask = fb.rgba[..., 3] > ALPHA_FG_THRESH
        union = int((a_mask | b_mask).sum())
        inter = int((a_mask & b_mask).sum())
        adj_raw_iou_diffs.append(1.0 - (inter / max(union, 1)))
    min_adj_raw_iou_diff = min(adj_raw_iou_diffs)
    iou_idx = adj_raw_iou_diffs.index(min_adj_raw_iou_diff)

    summary = {
        "head_w_min": min(head_ws),
        "head_w_max": max(head_ws),
        "head_w_ratio": hw_ratio,
        "cx_std": cx_std,
        "cx_range": max(cxs) - min(cxs),
        "bcx_range": max(bcxs) - min(bcxs),
        "max_adj_dcx": max_adj_dcx,
        "med_adj_dcx": med_adj_dcx,
        "wrap_dcx": wrap_dcx,
        "wrap_dcx_limit": wrap_dcx_limit,
        "top_range": top_range,
        "max_adj_dtop": max_adj_dtop,
        "max_adj_dtop_pair": f"run_{dtop_idx:02d} -> run_{dtop_idx + 1:02d}",
        "min_adj_raw_iou_diff": min_adj_raw_iou_diff,
        "min_adj_raw_iou_pair": f"run_{iou_idx:02d} -> run_{(iou_idx + 1) % 12:02d}",
        "med_top": float(np.median(tops)),
        "med_bot": float(np.median([int(f.bot_y) for f in frames])),  # type: ignore[arg-type]
        "gap_min": min(gaps),
        "gap_max": max(gaps),
        "gap_range": gap_range,
        "max_adj_dgap": max_adj_dgap,
        "med_adj_dgap": med_adj_dgap,
        "wrap_dgap": wrap_dgap,
        "wrap_dgap_limit": wrap_dgap_limit,
    }

    if hw_ratio > MAX_HEAD_WIDTH_RATIO:
        errors.append(
            f"HEAD_WIDTH_RATIO={hw_ratio:.3f} > {MAX_HEAD_WIDTH_RATIO:.2f} "
            f"(min={min(head_ws)}px, max={max(head_ws)}px)"
        )
    if cx_std > MAX_RUN_CX_STD:
        errors.append(f"CX_STD={cx_std:.2f}px > {MAX_RUN_CX_STD:.1f}px")
    if max_adj_dcx > MAX_RUN_ADJ_DCX:
        idx = adj_dcx.index(max_adj_dcx)
        errors.append(
            f"ADJ_DCX={max_adj_dcx:.1f}px > {MAX_RUN_ADJ_DCX:.1f}px "
            f"(run_{idx:02d} -> run_{idx + 1:02d})"
        )
    if gap_range > MAX_RUN_GAP_RANGE:
        errors.append(f"BOT_GAP_RANGE={gap_range}px > {MAX_RUN_GAP_RANGE}px")
    if max_adj_dgap > MAX_RUN_ADJ_DGAP:
        idx = adj_dgap.index(max_adj_dgap)
        errors.append(
            f"ADJ_DGAP={max_adj_dgap}px > {MAX_RUN_ADJ_DGAP}px "
            f"(run_{idx:02d} -> run_{idx + 1:02d})"
        )
    if top_range > MAX_RUN_TOP_RANGE:
        errors.append(f"TOP_RANGE={top_range}px > {MAX_RUN_TOP_RANGE}px")
    if max_adj_dtop > MAX_RUN_ADJ_DTOP:
        errors.append(
            f"ADJ_DTOP={max_adj_dtop}px > {MAX_RUN_ADJ_DTOP}px "
            f"(run_{dtop_idx:02d} -> run_{dtop_idx + 1:02d})"
        )
    if min_adj_raw_iou_diff < MIN_ADJ_RAW_IOU_DIFF:
        errors.append(
            f"MIN_ADJ_RAW_IOU_DIFF={min_adj_raw_iou_diff:.3f} < {MIN_ADJ_RAW_IOU_DIFF:.2f} "
            f"(run_{iou_idx:02d} -> run_{(iou_idx + 1) % 12:02d})"
        )
    if wrap_dcx > wrap_dcx_limit:
        errors.append(f"WRAP_DCX={wrap_dcx:.1f}px > {wrap_dcx_limit:.1f}px (run_11 -> run_00)")
    if wrap_dgap > wrap_dgap_limit:
        errors.append(f"WRAP_DGAP={wrap_dgap}px > {wrap_dgap_limit:.1f}px (run_11 -> run_00)")

    # Distinct L vs R half-cycle check (frames 0..5 vs 6..11), aligned by centroid & foot bottom
    lower_ious: list[float] = []
    lower_rgbs: list[float] = []
    for i in range(6):
        fa = frames[i]
        fb = frames[i + 6]
        assert fa.rgba is not None and fb.rgba is not None
        assert fa.cx is not None and fb.cx is not None
        assert fa.bot_y is not None and fb.bot_y is not None
        assert fa.top_y is not None and fb.top_y is not None

        a_rgba = fa.rgba
        b_rgba = fb.rgba
        a_mask = a_rgba[..., 3] > ALPHA_FG_THRESH
        b_mask = b_rgba[..., 3] > ALPHA_FG_THRESH

        full_union = int((a_mask | b_mask).sum())
        full_inter = int((a_mask & b_mask).sum())
        full_iou_diff = 1.0 - (full_inter / max(full_union, 1))

        # Align frame B onto A's horizontal centroid and bottom foot line to catch shifted clones
        dx = int(round(fa.cx - fb.cx))
        dy = int(fa.bot_y - fb.bot_y)
        b_rgba_al = _shift_canvas(b_rgba, dx, dy)
        b_mask_al = b_rgba_al[..., 3] > ALPHA_FG_THRESH

        h_a = fa.bot_y - fa.top_y + 1
        lower_y0 = max(0, fa.bot_y - int(round(h_a * 0.45)) + 1)
        lower_y1 = min(EXPECTED_H, fa.bot_y + 1)

        la = a_mask[lower_y0:lower_y1, :]
        lb = b_mask_al[lower_y0:lower_y1, :]
        l_union_mask = la | lb
        l_union = int(l_union_mask.sum())
        l_inter = int((la & lb).sum())
        lower_iou_diff = 1.0 - (l_inter / max(l_union, 1))

        if l_union > 0:
            a_rgb = a_rgba[lower_y0:lower_y1, :, :3].astype(np.float32) * la[..., None]
            b_rgb = b_rgba_al[lower_y0:lower_y1, :, :3].astype(np.float32) * lb[..., None]
            diff = np.abs(a_rgb - b_rgb).mean(axis=-1)
            lower_rgb_diff = float(diff[l_union_mask].mean())
        else:
            lower_rgb_diff = 0.0

        pair_ok = not (
            lower_iou_diff < MIN_PAIR_LOWER_IOU_DIFF and lower_rgb_diff < MIN_PAIR_LOWER_RGB_DIFF
        )
        if not pair_ok:
            errors.append(
                f"DUPLICATE_HALF_CYCLE(run_{i:02d} vs run_{i + 6:02d}: "
                f"lower_iou_diff={lower_iou_diff:.3f}, lower_rgb_diff={lower_rgb_diff:.1f})"
            )

        lower_ious.append(lower_iou_diff)
        lower_rgbs.append(lower_rgb_diff)
        pair_rows.append(
            {
                "pair": f"{i:02d} vs {i + 6:02d}",
                "full_iou_diff": full_iou_diff,
                "lower_iou_diff": lower_iou_diff,
                "lower_rgb_diff": lower_rgb_diff,
                "ok": pair_ok,
            }
        )

    mean_l_iou = float(np.mean(lower_ious))
    mean_l_rgb = float(np.mean(lower_rgbs))
    summary["mean_lower_iou_diff"] = mean_l_iou
    summary["mean_lower_rgb_diff"] = mean_l_rgb

    if mean_l_iou < MIN_MEAN_LOWER_IOU_DIFF:
        errors.append(
            f"MEAN_LOWER_IOU_DIFF={mean_l_iou:.3f} < {MIN_MEAN_LOWER_IOU_DIFF:.2f} "
            "(L/R half-cycles look too similar)"
        )
    if mean_l_rgb < MIN_MEAN_LOWER_RGB_DIFF:
        errors.append(
            f"MEAN_LOWER_RGB_DIFF={mean_l_rgb:.1f} < {MIN_MEAN_LOWER_RGB_DIFF:.1f} "
            "(L/R half-cycles lack near/far leg contrast)"
        )

    return errors, pair_rows, summary


def check_legacy_sync(checks: dict[str, FrameCheck]) -> list[str]:
    errors: list[str] = []
    for leg, src in LEGACY_SYNC_MAP:
        f_leg = checks[leg]
        f_src = checks[src]
        if not f_leg.readable or not f_src.readable or f_leg.rgba is None or f_src.rgba is None:
            continue
        if f_leg.rgba.shape != f_src.rgba.shape:
            errors.append(f"LEGACY_SYNC({leg} != {src}: shape mismatch)")
            continue
        diff = np.abs(f_leg.rgba.astype(np.int16) - f_src.rgba.astype(np.int16))
        max_diff = int(diff.max())
        if max_diff > 0:
            mean_diff = float(diff.mean())
            errors.append(
                f"LEGACY_SYNC({leg} != {src}: max_abs_diff={max_diff}, mean={mean_diff:.2f})"
            )
    return errors


def _load_fonts() -> tuple[ImageFont.ImageFont, ImageFont.ImageFont, ImageFont.ImageFont]:
    font_paths = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]
    for fp in font_paths:
        if os.path.exists(fp):
            return (
                ImageFont.truetype(fp, 24),
                ImageFont.truetype(fp, 15),
                ImageFont.truetype(fp, 11),
            )
    dft = ImageFont.load_default()
    return dft, dft, dft


def _make_dark_checker(w: int, h: int, tile: int = 12) -> Image.Image:
    ys, xs = np.indices((h, w))
    grid = ((xs // tile) + (ys // tile)) % 2 == 0
    arr = np.empty((h, w, 4), dtype=np.uint8)
    arr[grid] = (46, 52, 64, 255)
    arr[~grid] = (32, 37, 46, 255)
    return Image.fromarray(arr, mode="RGBA")


def render_contact_sheet(
    out_path: str,
    art_dir: str,
    checks: dict[str, FrameCheck],
    run_summary: dict,
    passed: bool,
    total_errors: int,
) -> None:
    """Save a two-section dark-checkerboard diagnostic contact sheet."""
    out_dir = os.path.dirname(os.path.abspath(out_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    font_title, font_sec, font_lbl = _load_fonts()
    cell_w, img_h, lbl_h = 152, 169, 28
    cell_h = img_h + lbl_h
    pad = 10
    header_h = 62
    sec_hdr_h = 28

    # Top section: 12-frame run strip
    run_cols = 12
    # Bottom section: 3 compact rows grouping the other 8 states (max 8 cells wide)
    other_rows: list[list[tuple[str, str]]] = [
        [(f"idle_{i}", f"hero_idle_{i}.png") for i in range(4)]
        + [(f"jump_{i}", f"hero_jump_{i}.png") for i in range(3)],
        [(f"apex_{i}", f"hero_apex_{i}.png") for i in range(2)]
        + [(f"fall_{i}", f"hero_fall_{i}.png") for i in range(3)]
        + [(f"land_{i}", f"hero_land_{i}.png") for i in range(2)],
        [(f"bump_{i}", f"hero_bump_{i}.png") for i in range(2)]
        + [(f"hurt_{i}", f"hero_hurt_{i}.png") for i in range(2)]
        + [(f"tumble_{i}", f"hero_tumble_{i}.png") for i in range(2)],
    ]

    sheet_w = pad + run_cols * (cell_w + pad)
    top_y0 = header_h + sec_hdr_h
    bot_sec_y = top_y0 + cell_h + 18
    bot_y0 = bot_sec_y + sec_hdr_h
    sheet_h = bot_y0 + len(other_rows) * (cell_h + pad) + pad

    sheet = Image.new("RGBA", (sheet_w, sheet_h), (18, 22, 29, 255))
    draw = ImageDraw.Draw(sheet)
    checker = _make_dark_checker(cell_w, img_h, tile=12)

    status_color = (74, 222, 128, 255) if passed else (248, 113, 113, 255)
    status_txt = "PASS" if passed else f"FAIL ({total_errors} issue{'s' if total_errors != 1 else ''})"
    ok_cnt = sum(1 for n in ALL_EXPECTED_FILES if checks[n].ok)
    draw.text(
        (pad, 12),
        f"WaveWorld Hero Anim Check — {art_dir}  [{status_txt}]  ({ok_cnt}/{len(ALL_EXPECTED_FILES)} files ok)",
        fill=status_color,
        font=font_title,
    )
    meta_line = (
        f"head_w ratio={run_summary['head_w_ratio']:.3f}  "
        f"cx_std={run_summary['cx_std']:.2f}px  "
        f"gap={run_summary['gap_min']}..{run_summary['gap_max']}px (range {run_summary['gap_range']}px)  "
        f"L/R lower IoU={run_summary['mean_lower_iou_diff']:.3f}  "
        f"RGB={run_summary['mean_lower_rgb_diff']:.1f}"
        if "head_w_ratio" in run_summary
        else "Run-cycle metrics unavailable (missing or invalid hero_run_00..11 frames)"
    )
    draw.text((pad, 41), meta_line, fill=(148, 163, 184, 255), font=font_lbl)

    def _draw_cell(x: int, y: int, label: str, fc: FrameCheck, show_run_guides: bool) -> None:
        sheet.alpha_composite(checker, (x, y))
        draw.rectangle([x, y + img_h, x + cell_w, y + cell_h], fill=(28, 34, 44, 255))

        # Subtle vertical centerline guide (canvas x=230 -> cell_w/2)
        mid_x = x + cell_w // 2
        draw.line([(mid_x, y), (mid_x, y + img_h - 1)], fill=(148, 163, 184, 90), width=1)

        if fc.rgba is not None and fc.w > 0 and fc.h > 0:
            sp = Image.fromarray(fc.rgba, mode="RGBA")
            scale = min(cell_w / fc.w, img_h / fc.h)
            nw = max(1, int(round(fc.w * scale)))
            nh = max(1, int(round(fc.h * scale)))
            ox = x + (cell_w - nw) // 2
            oy = y + (img_h - nh) // 2
            sheet.alpha_composite(sp.resize((nw, nh), Image.LANCZOS), (ox, oy))

            if show_run_guides:
                if "med_top" in run_summary:
                    gy_top = oy + int(round(run_summary["med_top"] * scale))
                    for dx in range(x, x + cell_w, 8):
                        draw.line([(dx, gy_top), (min(dx + 4, x + cell_w - 1), gy_top)], fill=(56, 189, 248, 220), width=1)
                if "med_bot" in run_summary:
                    gy_bot = oy + int(round(run_summary["med_bot"] * scale))
                    for dx in range(x, x + cell_w, 8):
                        draw.line([(dx, gy_bot), (min(dx + 4, x + cell_w - 1), gy_bot)], fill=(251, 146, 60, 230), width=1)
            else:
                # Subtle nominal baseline (bot_gap = 20px) on reaction/idle/air rows
                gy_nom = oy + int(round((EXPECTED_H - 1 - 20) * scale))
                for dx in range(x, x + cell_w, 10):
                    draw.line([(dx, gy_nom), (min(dx + 4, x + cell_w - 1), gy_nom)], fill=(251, 146, 60, 150), width=1)

            cap = f"{label} t{fc.top_y} g{fc.bot_gap} c{fc.cx:.0f}" if fc.top_y is not None and fc.cx is not None else label
        else:
            draw.text((x + 16, y + img_h // 2 - 8), "MISSING", fill=(248, 113, 113, 255), font=font_sec)
            cap = f"{label} ({fc.errors[0][:14]})" if fc.errors else label

        outline = (74, 222, 128, 200) if fc.ok else (248, 113, 113, 255)
        draw.rectangle([x, y, x + cell_w - 1, y + cell_h - 1], outline=outline, width=2)
        draw.text((x + 5, y + img_h + 7), cap[:26], fill=(226, 232, 240, 255), font=font_lbl)

    draw.text(
        (pad, header_h + 5),
        "TOP: hero_run_00..11 (R-lead 00..05 | L-lead 06..11) — cyan=median head-top, orange=median foot-baseline",
        fill=(186, 230, 253, 255),
        font=font_sec,
    )
    for i in range(12):
        fn = f"hero_run_{i:02d}.png"
        cx = pad + i * (cell_w + pad)
        _draw_cell(cx, top_y0, f"r{i:02d}", checks[fn], show_run_guides=True)

    # Extra half-cycle divider between run_05 and run_06
    div_x = pad + 6 * (cell_w + pad) - pad // 2
    draw.line([(div_x, top_y0 - 4), (div_x, top_y0 + cell_h + 4)], fill=(250, 204, 21, 220), width=2)

    draw.text(
        (pad, bot_sec_y + 5),
        "BOTTOM: Other 8 States — Row 1: IDLE (4) + JUMP (3) | Row 2: APEX (2) + FALL (3) + LAND (2) | Row 3: BUMP (2) + HURT (2) + TUMBLE (2)",
        fill=(253, 224, 71, 255),
        font=font_sec,
    )
    for r_idx, row_items in enumerate(other_rows):
        ry = bot_y0 + r_idx * (cell_h + pad)
        for c_idx, (lbl, fn) in enumerate(row_items):
            rx = pad + c_idx * (cell_w + pad)
            _draw_cell(rx, ry, lbl, checks[fn], show_run_guides=False)

    sheet.convert("RGB").save(out_path, "PNG", optimize=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate WaveWorld 32+21 hero animation sprites.")
    parser.add_argument("art_dir", help="Directory containing hero PNGs (e.g. public/art or public/art/level2)")
    parser.add_argument("--sheet", dest="sheet", default=None, help="Optional output path for diagnostic contact sheet (.png)")
    args = parser.parse_args(argv)

    art_dir = args.art_dir
    if not os.path.isdir(art_dir):
        print(f"ERROR: art directory does not exist: {art_dir}", file=sys.stderr)
        return 1

    checks: dict[str, FrameCheck] = {}
    need_rgba = set(ALL_EXPECTED_FILES)
    for name in ALL_EXPECTED_FILES:
        checks[name] = inspect_file(art_dir, name, keep_rgba=(name in need_rgba))

    file_errors: list[tuple[str, str]] = []
    for name in ALL_EXPECTED_FILES:
        fc = checks[name]
        if not fc.ok:
            file_errors.append((name, "; ".join(fc.errors)))

    run_errors, pair_rows, run_summary = analyze_run_cycle(checks)
    legacy_errors = check_legacy_sync(checks)

    all_errors_count = len(file_errors) + len(run_errors) + len(legacy_errors)
    passed = all_errors_count == 0

    if args.sheet:
        if args.sheet.lower().endswith(".png"):
            try:
                render_contact_sheet(args.sheet, art_dir, checks, run_summary, passed, all_errors_count)
                print(f"Contact sheet saved: {args.sheet}")
            except Exception as exc:
                print(f"WARNING: failed to render contact sheet ({exc.__class__.__name__}: {exc})", file=sys.stderr)
        else:
            print(f"WARNING: --sheet ignored (expected .png path): {args.sheet}", file=sys.stderr)

    # Concise diagnostic report
    ok_dedicated = sum(1 for n in DEDICATED_FILES if checks[n].ok)
    ok_legacy = sum(1 for n, _ in LEGACY_SYNC_MAP if checks[n].ok)
    status = "PASS" if passed else "FAIL"
    print(f"\n=== Hero Animation Verification: {status} ({art_dir}) ===")
    print(f"Dedicated hero_*: {ok_dedicated}/{len(DEDICATED_FILES)} ok | Legacy synced: {ok_legacy}/{len(LEGACY_SYNC_MAP)} ok | Total: {ok_dedicated + ok_legacy}/{len(ALL_EXPECTED_FILES)} ok")

    if file_errors:
        print(f"\n[File checks — {len(file_errors)} failing]")
        print(f"  {'File':<28} Issues")
        print(f"  {'-' * 28} {'-' * 44}")
        missing_dedicated = [n for n, e in file_errors if n in DEDICATED_FILES and e == "MISSING"]
        for name, msg in file_errors:
            if name in missing_dedicated and len(missing_dedicated) == len(DEDICATED_FILES):
                continue
            print(f"  {name:<28} {msg}")
        if len(missing_dedicated) == len(DEDICATED_FILES):
            print(f"  (all {len(missing_dedicated)} hero_* files MISSING: {', '.join(missing_dedicated[:6])}, ... {', '.join(missing_dedicated[-3:])})")

    if run_summary:
        print("\n[hero_run_00..11 continuity]")
        print(f"  head_w (top 30%) : {run_summary['head_w_min']}..{run_summary['head_w_max']}px (ratio {run_summary['head_w_ratio']:.3f}, limit <= {MAX_HEAD_WIDTH_RATIO:.2f})")
        print(f"  centroid cx      : std={run_summary['cx_std']:.2f}px (<= {MAX_RUN_CX_STD:.1f}), range={run_summary['cx_range']:.1f}px, bcx_range={run_summary['bcx_range']:.1f}px, max_adj={run_summary['max_adj_dcx']:.1f}px (<= {MAX_RUN_ADJ_DCX:.1f})")
        print(f"  bot_gap bob      : {run_summary['gap_min']}..{run_summary['gap_max']}px (range={run_summary['gap_range']}px <= {MAX_RUN_GAP_RANGE}), max_adj={run_summary['max_adj_dgap']}px (<= {MAX_RUN_ADJ_DGAP})")
        print(f"  top_y bob        : top_range={run_summary['top_range']}px (<= {MAX_RUN_TOP_RANGE}), max_adj_dtop={run_summary['max_adj_dtop']}px (<= {MAX_RUN_ADJ_DTOP}, {run_summary['max_adj_dtop_pair']})")
        print(f"  adj raw IoU diff : min_adj_raw_iou_diff={run_summary['min_adj_raw_iou_diff']:.3f} (fail < {MIN_ADJ_RAW_IOU_DIFF:.2f}, warn < {WARN_ADJ_RAW_IOU_DIFF:.2f}, {run_summary['min_adj_raw_iou_pair']})")
        print(f"  wrap 11 -> 00    : |dcx|={run_summary['wrap_dcx']:.1f}px (<= {run_summary['wrap_dcx_limit']:.1f}), |dgap|={run_summary['wrap_dgap']}px (<= {run_summary['wrap_dgap_limit']:.1f})")
        print("\n[Left vs Right half-cycle diff (centroid + bottom aligned)]")
        print(f"  {'Pair':<10} {'Full IoU diff':>14} {'Lower IoU diff':>15} {'Lower RGB diff':>15} {'Status':>8}")
        for row in pair_rows:
            st = "OK" if row["ok"] else "FAIL"
            print(f"  {row['pair']:<10} {row['full_iou_diff']:>14.3f} {row['lower_iou_diff']:>15.3f} {row['lower_rgb_diff']:>15.1f} {st:>8}")
        print(f"  {'MEAN':<10} {'-':>14} {run_summary['mean_lower_iou_diff']:>15.3f} {run_summary['mean_lower_rgb_diff']:>15.1f}")
        if MIN_ADJ_RAW_IOU_DIFF <= run_summary["min_adj_raw_iou_diff"] < WARN_ADJ_RAW_IOU_DIFF:
            print(
                f"\n[Run-cycle warnings]\n"
                f"  - ADJ_RAW_IOU_DIFF={run_summary['min_adj_raw_iou_diff']:.3f} < {WARN_ADJ_RAW_IOU_DIFF:.2f} "
                f"({run_summary['min_adj_raw_iou_pair']})"
            )

    if run_errors:
        print(f"\n[Run-cycle checks — {len(run_errors)} failing]")
        for msg in run_errors:
            print(f"  - {msg}")

    if legacy_errors:
        print(f"\n[Legacy sync parity — {len(legacy_errors)} failing]")
        for msg in legacy_errors:
            print(f"  - {msg}")

    print()
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
