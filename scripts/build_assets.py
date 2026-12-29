#!/usr/bin/env python3
"""Convert LDraw .io models to optimized GLB assets and calibrate board_slots.json."""

from __future__ import annotations

import base64
import io
import json
import math
import os
import struct
import unicodedata
import zipfile
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / "3d-models-source"
LDRAW_ROOT = Path("/Applications/Studio 2.0/ldraw")
OUT_MODELS_DIR = ROOT / "public" / "assets" / "models"
OUT_DATA_DIR = ROOT / "public" / "data"

SCALE = 0.05  # 20 LDU (1 brick stud) = 1.0 Three.js unit

LDRAW_SEARCH_DIRS = [
    LDRAW_ROOT / "parts",
    LDRAW_ROOT / "p",
    LDRAW_ROOT / "UnOfficial" / "parts",
    LDRAW_ROOT / "UnOfficial" / "p",
]

PLAYER_COLORS = {
    "rot": {"name": "Rot", "hex": "#E03131", "ldraw": 4},
    "blau": {"name": "Blau", "hex": "#247DF2", "ldraw": 1},
    "weiss": {"name": "Weiß", "hex": "#F2F4F7", "ldraw": 15},
    "orange": {"name": "Orange", "hex": "#FF941A", "ldraw": 25},
    "gruen": {"name": "Grün", "hex": "#34AD48", "ldraw": 2},
    "lila": {"name": "Lila", "hex": "#A64CA0", "ldraw": 22},
}


@dataclass
class LDrawColor:
    code: int
    name: str
    rgb: Tuple[float, float, float]
    alpha: float = 1.0
    metallic: float = 0.0
    roughness: float = 0.28


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgb(h: str) -> Tuple[float, float, float]:
    h = h.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def load_ldconfig() -> Dict[int, LDrawColor]:
    colors: Dict[int, LDrawColor] = {}
    ldconfig = LDRAW_ROOT / "LDConfig.ldr"
    for raw in ldconfig.read_text(errors="replace").splitlines():
        s = raw.strip()
        if not s.startswith("0 !COLOUR"):
            continue
        toks = s.split()
        try:
            name = toks[2]
            code = int(toks[toks.index("CODE") + 1])
            val = toks[toks.index("VALUE") + 1]
            alpha = 1.0
            if "ALPHA" in toks:
                alpha = int(toks[toks.index("ALPHA") + 1]) / 255.0
            metallic = 0.0
            roughness = 0.34
            if "METAL" in toks or "CHROME" in toks:
                metallic = 0.85
                roughness = 0.24
            elif "PEARLESCENT" in toks:
                metallic = 0.45
                roughness = 0.32
            elif alpha < 0.99:
                roughness = 0.14
            colors[code] = LDrawColor(
                code=code,
                name=name,
                rgb=hex_to_linear_rgb(val),
                alpha=alpha,
                metallic=metallic,
                roughness=roughness,
            )
        except (ValueError, IndexError):
            continue
    # Restore crystal-clear translucent brick water colors (rendered cleanly with FrontSide + depthWrite in Three.js)
    if 43 in colors:
        colors[43].rgb = hex_to_linear_rgb("#88E5F5")
        colors[43].alpha = 0.64
        colors[43].roughness = 0.08
    if 41 in colors:
        colors[41].rgb = hex_to_linear_rgb("#1A8CFF")
        colors[41].alpha = 0.74
        colors[41].roughness = 0.08
    if 33 in colors:
        colors[33].rgb = hex_to_linear_rgb("#0D4CD4")
        colors[33].alpha = 0.74
        colors[33].roughness = 0.08
    colors.setdefault(16, LDrawColor(16, "Main_Colour", (0.5, 0.5, 0.5)))
    colors.setdefault(24, LDrawColor(24, "Edge_Colour", (0.15, 0.15, 0.15)))
    # Some LDraw exports use color code 88 for Reddish Brown in submodels
    if 70 in colors:
        rb = colors[70]
        colors[88] = LDrawColor(88, "Reddish_Brown", rb.rgb, rb.alpha, rb.metallic, rb.roughness)
    else:
        colors.setdefault(88, LDrawColor(88, "Reddish_Brown", hex_to_linear_rgb("#582A12")))
    return colors


COLORS = load_ldconfig()


def norm_key(name: str) -> str:
    return name.strip().replace("\\", "/").lstrip("./").lower()


def build_lowpoly_stud_lines(sides: int = 8, radius: float = 6.0, height: float = 4.0) -> List[str]:
    """Generate a clean BFC-CCW 8-sided cylindrical stud (24 tris instead of 48) for high-FPS rendering."""
    lines = ["0 BFC CERTIFY CCW"]
    pts = []
    for i in range(sides):
        ang = (i / sides) * math.tau
        pts.append((radius * math.cos(ang), radius * math.sin(ang)))
    for i in range(sides):
        x0, z0 = pts[i]
        x1, z1 = pts[(i + 1) % sides]
        # Side quad (outward CCW in LDraw)
        lines.append(f"4 16 {x0:.4f} 0 {z0:.4f} {x1:.4f} 0 {z1:.4f} {x1:.4f} {-height:.4f} {z1:.4f} {x0:.4f} {-height:.4f} {z0:.4f}")
        # Top cap triangle (-Y up)
        lines.append(f"3 16 0 {-height:.4f} 0 {x0:.4f} {-height:.4f} {z0:.4f} {x1:.4f} {-height:.4f} {z1:.4f}")
    return lines


LOWPOLY_STUD_PART: Optional["ParsedPart"] = None
LOWPOLY_STUD2_PART: Optional["ParsedPart"] = None


DISK_PART_CACHE: Dict[str, Optional[Path]] = {}
SKIP_HIDDEN_SUBPARTS = {"stud3.dat", "stud5.dat"}
SKIP_UNDERSIDE_STUD4_SUBPARTS = {"stud4.dat", "stud4a.dat", "stud4f.dat"}
ROUND_VISIBLE_STUD4_PARENTS = {
    "6141.dat",
    "4073.dat",
    "3062b.dat",
    "85861.dat",
    "3941.dat",
    "3941s01.dat",
    "18674.dat",
    "14769.dat",
    "14769s01.dat",
    "60474.dat",
    "30367c.dat",
    "30367cs01.dat",
}


def find_disk_part(name: str) -> Optional[Path]:
    key = norm_key(name)
    if key in DISK_PART_CACHE:
        return DISK_PART_CACHE[key]
    # Downgrade ultra-dense 48-segment LDraw primitives to standard 16-segment primitives when available
    candidates = []
    if key.startswith("48/"):
        candidates.append(key[3:])
    candidates.append(key)
    if "/" not in key:
        candidates.extend([f"s/{key}", f"48/{key}"])
    for d in LDRAW_SEARCH_DIRS:
        for cand in candidates:
            p = d / cand
            if p.exists():
                DISK_PART_CACHE[key] = p
                return p
    DISK_PART_CACHE[key] = None
    return None


@dataclass
class PeTexProjection:
    png: bytes
    origin: np.ndarray  # (3,) LDraw translation vector T
    mat_inv: np.ndarray  # (3,3) inverse of projection volume matrix M
    box: Optional[Tuple[float, float, float, float]] = None


@dataclass
class PeBoxTarget:
    png: bytes
    box: Tuple[float, float, float, float]  # xmin, zmax, xmax, zmin


@dataclass
class ParsedPart:
    lines: List[str]
    pe_tex_png: Optional[bytes] = None
    pe_tex_box: Optional[Tuple[float, float, float, float]] = None  # xmin, zmax, xmax, zmin
    pe_projections: Dict[int, PeTexProjection] = field(default_factory=dict)
    pe_path_targets: Dict[Tuple[int, ...], PeBoxTarget] = field(default_factory=dict)


def parse_part_lines(raw_lines: List[str]) -> ParsedPart:
    pe_png: Optional[bytes] = None
    pe_box: Optional[Tuple[float, float, float, float]] = None
    pe_projections: Dict[int, PeTexProjection] = {}
    pe_path_targets: Dict[Tuple[int, ...], PeBoxTarget] = {}
    cur_pe_path: Tuple[int, ...] = (0,)
    kept: List[str] = []
    for raw in raw_lines:
        s = raw.strip()
        if not s:
            continue
        if s.startswith("\ufeff"):
            s = s.lstrip("\ufeff")
        if s.startswith("0 PE_TEX_PATH "):
            try:
                cur_pe_path = tuple(int(tok) for tok in s.split()[2:]) or (0,)
            except (ValueError, IndexError):
                cur_pe_path = (0,)
            continue
        if s.startswith("0 PE_TEX_INFO"):
            parts = s.split()
            b64 = parts[-1]
            decoded_png: Optional[bytes] = None
            try:
                decoded_png = base64.b64decode(b64)
            except Exception:
                decoded_png = None
            pe_png = decoded_png
            box_tuple: Optional[Tuple[float, float, float, float]] = None
            if len(parts) >= 19:
                # 0 PE_TEX_INFO + 12 transform floats + 4 rect floats + b64
                try:
                    box_tuple = (
                        float(parts[-5]),
                        float(parts[-4]),
                        float(parts[-3]),
                        float(parts[-2]),
                    )
                    pe_box = box_tuple
                except ValueError:
                    box_tuple = None
                if decoded_png is not None:
                    if len(cur_pe_path) > 1 and box_tuple is not None:
                        pe_path_targets[cur_pe_path] = PeBoxTarget(png=decoded_png, box=box_tuple)
                    else:
                        try:
                            vals = [float(v) for v in parts[2:14]]
                            origin = np.array(vals[0:3], dtype=np.float64)
                            mat = np.array(vals[3:12], dtype=np.float64).reshape(3, 3)
                            if abs(np.linalg.det(mat)) > 1e-9:
                                pe_projections[cur_pe_path[0]] = PeTexProjection(
                                    png=decoded_png,
                                    origin=origin,
                                    mat_inv=np.linalg.inv(mat),
                                    box=box_tuple,
                                )
                        except (ValueError, np.linalg.LinAlgError):
                            pass
            continue
        kept.append(s)
    return ParsedPart(
        lines=kept,
        pe_tex_png=pe_png,
        pe_tex_box=pe_box,
        pe_projections=pe_projections,
        pe_path_targets=pe_path_targets,
    )


class LDrawArchive:
    """Loads an .io zip archive and resolves embedded model2.ldr, CustomParts, and Studio library parts."""

    def __init__(self, io_path: Path):
        self.io_path = io_path
        self.embedded: Dict[str, ParsedPart] = {}
        self.root_lines: List[str] = []
        with zipfile.ZipFile(io_path, "r") as z:
            raw_root = z.read("model.ldr").decode("utf-8", errors="replace").splitlines()
            # Some Studio archives embed submodels right inside model.ldr as additional 0 FILE blocks
            file_blocks: List[Tuple[Optional[str], List[str]]] = []
            cur_name: Optional[str] = None
            cur_lines: List[str] = []
            saw_file_header = False
            for line in raw_root:
                s = line.strip().lstrip("\ufeff")
                if s.startswith("0 FILE "):
                    if saw_file_header:
                        file_blocks.append((cur_name, cur_lines))
                    saw_file_header = True
                    cur_name = s[7:].strip()
                    cur_lines = []
                else:
                    cur_lines.append(line)
            if saw_file_header or cur_lines:
                file_blocks.append((cur_name, cur_lines))

            if file_blocks:
                self.root_lines = parse_part_lines(file_blocks[0][1]).lines
                for b_name, b_lines in file_blocks[1:]:
                    if b_name is not None:
                        self.embedded[norm_key(b_name)] = parse_part_lines(b_lines)

            if "model2.ldr" in z.namelist():
                m2 = z.read("model2.ldr").decode("utf-8", errors="replace").splitlines()
                cur_name = None
                cur_lines = []
                for line in m2:
                    s = line.strip().lstrip("\ufeff")
                    if s.startswith("0 FILE "):
                        if cur_name is not None:
                            self.embedded.setdefault(norm_key(cur_name), parse_part_lines(cur_lines))
                        cur_name = s[7:].strip()
                        cur_lines = []
                    else:
                        cur_lines.append(line)
                if cur_name is not None:
                    self.embedded.setdefault(norm_key(cur_name), parse_part_lines(cur_lines))
            for zname in z.namelist():
                if zname.startswith("CustomParts/") and zname.lower().endswith(".dat"):
                    rel = zname[len("CustomParts/") :]
                    parsed = parse_part_lines(
                        z.read(zname).decode("utf-8", errors="replace").splitlines()
                    )
                    self.embedded[norm_key(rel)] = parsed
                    self.embedded[norm_key(Path(rel).name)] = parsed

    def get_part(self, name: str) -> Optional[ParsedPart]:
        global LOWPOLY_STUD_PART, LOWPOLY_STUD2_PART
        k = norm_key(name)
        bname = Path(k).name
        if bname == "stud.dat":
            if LOWPOLY_STUD_PART is None:
                LOWPOLY_STUD_PART = ParsedPart(lines=build_lowpoly_stud_lines(8, 6.0, 4.0))
            return LOWPOLY_STUD_PART
        if bname == "stud2.dat":
            if LOWPOLY_STUD2_PART is None:
                LOWPOLY_STUD2_PART = ParsedPart(lines=build_lowpoly_stud_lines(8, 6.0, 4.0))
            return LOWPOLY_STUD2_PART
        # Prefer CustomParts/embedded if it carries PE_TEX_INFO or isn't on disk,
        # otherwise disk part (for clean official BFC) falling back to embedded.
        emb = self.embedded.get(k)
        if emb is None and "/" in k:
            emb = self.embedded.get(Path(k).name)
        if emb is not None and (
            emb.pe_tex_png is not None or bool(emb.pe_projections) or find_disk_part(k) is None
        ):
            return emb
        disk = find_disk_part(k)
        if disk is not None:
            parsed = parse_part_lines(disk.read_text(errors="replace").splitlines())
            self.embedded[k] = parsed
            return parsed
        return emb


@dataclass
class MeshBucket:
    positions: List[Tuple[float, float, float]] = field(default_factory=list)
    normals: List[Tuple[float, float, float]] = field(default_factory=list)
    uvs: List[Tuple[float, float]] = field(default_factory=list)


def mat4_mul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return a @ b


def ldraw_line_to_mat(tokens: List[str]) -> np.ndarray:
    x, y, z = float(tokens[2]), float(tokens[3]), float(tokens[4])
    m = np.array(
        [
            [float(tokens[5]), float(tokens[6]), float(tokens[7]), x],
            [float(tokens[8]), float(tokens[9]), float(tokens[10]), y],
            [float(tokens[11]), float(tokens[12]), float(tokens[13]), z],
            [0.0, 0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )
    return m


def extract_triangles_from_lines(
    archive: LDrawArchive,
    lines: List[str],
    parent_color: int = 16,
    override_color_tag: Optional[str] = None,
) -> Tuple[Dict[Tuple[str, Optional[int]], MeshBucket], Dict[int, bytes]]:
    """Recursively expand LDraw lines into material-grouped triangle buckets and texture blobs."""
    buckets: Dict[Tuple[str, Optional[int]], MeshBucket] = defaultdict(MeshBucket)
    textures: Dict[int, bytes] = {}
    tex_id_by_hash: Dict[int, int] = {}

    def register_tex(png_bytes: bytes) -> int:
        h = hash(png_bytes)
        if h not in tex_id_by_hash:
            tid = len(textures)
            textures[tid] = png_bytes
            tex_id_by_hash[h] = tid
        return tex_id_by_hash[h]

    def walk(
        cur_lines: List[str],
        mat: np.ndarray,
        cur_color: int,
        invert_bfc: bool,
        active_tex_id: Optional[int],
        active_tex_box: Optional[Tuple[float, float, float, float]],
        parent_pe_projs: Optional[Dict[int, PeTexProjection]],
        active_proj: Optional[PeTexProjection],
        depth: int,
        cur_part_name: str = "",
        pending_path_targets: Optional[List[Tuple[Tuple[int, ...], PeBoxTarget, np.ndarray]]] = None,
        active_box_target: Optional[Tuple[int, Tuple[float, float, float, float], np.ndarray]] = None,
    ):
        if depth > 24:
            return
        bfc_cw = False
        invert_next = False
        det_sign = np.linalg.det(mat[:3, :3]) < 0.0
        subbrick_idx = 0

        for s in cur_lines:
            if s.startswith("0 BFC "):
                if "CW" in s and "CCW" not in s:
                    bfc_cw = True
                elif "CCW" in s:
                    bfc_cw = False
                if "INVERTNEXT" in s:
                    invert_next = True
                continue

            if not s or s[0] not in ("1", "3", "4"):
                if not s.startswith("0"):
                    invert_next = False
                continue

            toks = s.split()
            ltype = toks[0]
            if ltype == "1" and len(toks) >= 15:
                c = int(toks[1])
                eff_c = cur_color if c == 16 else c
                local_mat = ldraw_line_to_mat(toks)
                sub_mat = mat4_mul(mat, local_mat)
                sub_name = " ".join(toks[14:])
                cur_sb_idx = subbrick_idx
                subbrick_idx += 1
                sub_base = Path(norm_key(sub_name)).name
                if sub_base in SKIP_HIDDEN_SUBPARTS:
                    invert_next = False
                    continue
                if sub_base in SKIP_UNDERSIDE_STUD4_SUBPARTS and cur_part_name not in ROUND_VISIBLE_STUD4_PARENTS:
                    invert_next = False
                    continue
                part = archive.get_part(sub_name)
                next_inv = invert_bfc ^ invert_next
                invert_next = False
                if part is None:
                    continue
                sub_tex_id = active_tex_id
                sub_tex_box = active_tex_box
                sub_proj: Optional[PeTexProjection] = None
                if parent_pe_projs:
                    sub_proj = parent_pe_projs.get(cur_sb_idx)
                    if sub_proj is None and len(parent_pe_projs) == 1:
                        sub_proj = next(iter(parent_pe_projs.values()))
                if part.pe_tex_png is not None and not part.pe_projections and not part.pe_path_targets:
                    sub_tex_id = register_tex(part.pe_tex_png)
                    sub_tex_box = part.pe_tex_box

                next_path_targets: List[Tuple[Tuple[int, ...], PeBoxTarget, np.ndarray]] = []
                next_box_target = None
                if pending_path_targets:
                    for rem_path, tgt, rel_m in pending_path_targets:
                        if rem_path and rem_path[0] == cur_sb_idx:
                            new_rel = mat4_mul(rel_m, local_mat)
                            if len(rem_path) == 1:
                                next_box_target = (register_tex(tgt.png), tgt.box, new_rel)
                            else:
                                next_path_targets.append((rem_path[1:], tgt, new_rel))
                for full_path, tgt in part.pe_path_targets.items():
                    next_path_targets.append((full_path, tgt, np.eye(4, dtype=np.float64)))

                walk(
                    part.lines,
                    sub_mat,
                    eff_c,
                    next_inv,
                    sub_tex_id,
                    sub_tex_box,
                    part.pe_projections if part.pe_projections else None,
                    sub_proj,
                    depth + 1,
                    sub_base,
                    next_path_targets if next_path_targets else None,
                    next_box_target,
                )
            elif ltype in ("3", "4"):
                invert_next = False
                c = int(toks[1])
                eff_c = cur_color if c == 16 else c
                if c == 24:
                    eff_c = cur_color

                if ltype == "3":
                    pts_local = [
                        (float(toks[2]), float(toks[3]), float(toks[4])),
                        (float(toks[5]), float(toks[6]), float(toks[7])),
                        (float(toks[8]), float(toks[9]), float(toks[10])),
                    ]
                    explicit_uv = None
                    if len(toks) >= 17:
                        # disctex.dat style: v_gltf = 1 - v_ldraw
                        explicit_uv = [
                            (float(toks[11]), 1.0 - float(toks[12])),
                            (float(toks[13]), 1.0 - float(toks[14])),
                            (float(toks[15]), 1.0 - float(toks[16])),
                        ]
                    tris = [(0, 1, 2)]
                else:
                    pts_local = [
                        (float(toks[2]), float(toks[3]), float(toks[4])),
                        (float(toks[5]), float(toks[6]), float(toks[7])),
                        (float(toks[8]), float(toks[9]), float(toks[10])),
                        (float(toks[11]), float(toks[12]), float(toks[13])),
                    ]
                    explicit_uv = None
                    tris = [(0, 1, 2), (0, 2, 3)]

                pts_world = []
                for vx, vy, vz in pts_local:
                    wx = mat[0, 0] * vx + mat[0, 1] * vy + mat[0, 2] * vz + mat[0, 3]
                    wy = mat[1, 0] * vx + mat[1, 1] * vy + mat[1, 2] * vz + mat[1, 3]
                    wz = mat[2, 0] * vx + mat[2, 1] * vy + mat[2, 2] * vz + mat[2, 3]
                    # Convert LDraw -> Three.js (x, -y, -z) * SCALE (det = +1)
                    pts_world.append((wx * SCALE, -wy * SCALE, -wz * SCALE))

                flip = bfc_cw ^ invert_bfc ^ det_sign

                # Determine whether active planar PE_TEX_INFO projection applies
                tex_for_tri: Optional[int] = None
                uvs_for_pts: Optional[List[Tuple[float, float]]] = None
                if explicit_uv is not None and active_tex_id is not None:
                    tex_for_tri = active_tex_id
                    uvs_for_pts = explicit_uv
                elif active_box_target is not None:
                    b_tex_id, (xmin, zmax, xmax, zmin), rel_m = active_box_target
                    dx = xmax - xmin
                    dz = zmax - zmin
                    pts_box = [
                        (
                            rel_m[0, 0] * p[0] + rel_m[0, 1] * p[1] + rel_m[0, 2] * p[2] + rel_m[0, 3],
                            rel_m[1, 0] * p[0] + rel_m[1, 1] * p[1] + rel_m[1, 2] * p[2] + rel_m[1, 3],
                            rel_m[2, 0] * p[0] + rel_m[2, 1] * p[1] + rel_m[2, 2] * p[2] + rel_m[2, 3],
                        )
                        for p in pts_local
                    ]
                    if max(abs(pb[1]) for pb in pts_box) < 0.05 and abs(dx) > 1e-4 and abs(dz) > 1e-4:
                        tex_for_tri = b_tex_id
                        uvs_for_pts = [
                            (
                                min(1.0, max(0.0, (pb[0] - xmin) / dx)),
                                min(1.0, max(0.0, (zmax - pb[2]) / dz)),
                            )
                            for pb in pts_box
                        ]
                elif active_proj is not None:
                    ys_l = [p[1] for p in pts_local]
                    if max(abs(y) for y in ys_l) < 0.05:
                        raw_uvs = []
                        for p in pts_local:
                            rel = np.array([p[0], 0.0, p[2]], dtype=np.float64) - active_proj.origin
                            uvw = active_proj.mat_inv @ rel
                            raw_uvs.append((float(uvw[0] + 0.5), float(-uvw[2] + 0.5)))
                        us = [uv[0] for uv in raw_uvs]
                        vs = [uv[1] for uv in raw_uvs]
                        u_min, u_max = min(us), max(us)
                        v_min, v_max = min(vs), max(vs)
                        span_u = u_max - u_min
                        span_v = v_max - v_min
                        tex_for_tri = register_tex(active_proj.png)
                        uvs_for_pts = [
                            (
                                min(1.0, max(0.0, (u - u_min) / span_u)) if 1e-4 < span_u < 0.85 else min(1.0, max(0.0, u)),
                                min(1.0, max(0.0, (v - v_min) / span_v)) if 1e-4 < span_v < 0.85 else min(1.0, max(0.0, v)),
                            )
                            for u, v in raw_uvs
                        ]
                elif active_tex_id is not None and active_tex_box is not None:
                    # Top face in LDraw has local y ~ 0 and normal pointing -Y
                    ys_l = [p[1] for p in pts_local]
                    if max(abs(y) for y in ys_l) < 0.05:
                        xmin, zmax, xmax, zmin = active_tex_box
                        dx = xmax - xmin
                        dz = zmax - zmin
                        if abs(dx) > 1e-4 and abs(dz) > 1e-4:
                            tex_for_tri = active_tex_id
                            uvs_for_pts = [
                                ((p[0] - xmin) / dx, (p[2] - zmin) / dz)
                                for p in pts_local
                            ]

                mat_key_name = override_color_tag if override_color_tag else str(eff_c)
                bkt = buckets[(mat_key_name, tex_for_tri)]

                for i0, i1, i2 in tris:
                    idx_tri = (i0, i2, i1) if flip else (i0, i1, i2)
                    p0, p1, p2 = pts_world[idx_tri[0]], pts_world[idx_tri[1]], pts_world[idx_tri[2]]
                    ux, uy, uz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
                    vx_, vy_, vz_ = p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]
                    nx = uy * vz_ - uz * vy_
                    ny = uz * vx_ - ux * vz_
                    nz = ux * vy_ - uy * vx_
                    nlen = math.sqrt(nx * nx + ny * ny + nz * nz)
                    if nlen < 1e-9:
                        continue
                    nx /= nlen
                    ny /= nlen
                    nz /= nlen
                    bkt.positions.extend([p0, p1, p2])
                    bkt.normals.extend([(nx, ny, nz), (nx, ny, nz), (nx, ny, nz)])
                    if uvs_for_pts is not None:
                        bkt.uvs.extend(
                            [uvs_for_pts[idx_tri[0]], uvs_for_pts[idx_tri[1]], uvs_for_pts[idx_tri[2]]]
                        )

    walk(lines, np.eye(4, dtype=np.float64), parent_color, False, None, None, None, None, 0)
    return buckets, textures


def translate_buckets(
    buckets: Dict[Tuple[str, Optional[int]], MeshBucket],
    dx: float,
    dy: float,
    dz: float,
    rotate_y_deg: float = 0.0,
) -> None:
    rad = math.radians(rotate_y_deg)
    c, s = math.cos(rad), math.sin(rad)
    for bkt in buckets.values():
        if not bkt.positions:
            continue
        pos = np.array(bkt.positions, dtype=np.float64)
        pos[:, 0] += dx
        pos[:, 1] += dy
        pos[:, 2] += dz
        if abs(rotate_y_deg) > 1e-6:
            x = pos[:, 0] * c + pos[:, 2] * s
            z = -pos[:, 0] * s + pos[:, 2] * c
            pos[:, 0] = x
            pos[:, 2] = z
            nrm = np.array(bkt.normals, dtype=np.float64)
            nx = nrm[:, 0] * c + nrm[:, 2] * s
            nz = -nrm[:, 0] * s + nrm[:, 2] * c
            nrm[:, 0] = nx
            nrm[:, 2] = nz
            bkt.normals = [tuple(row) for row in nrm]
        bkt.positions = [tuple(row) for row in pos]


def apply_crease_normals(
    positions: np.ndarray, face_normals: np.ndarray, crease_deg: float = 36.0
) -> np.ndarray:
    """Compute smooth vertex normals across curved surfaces while preserving sharp brick corners."""
    n_verts = len(positions)
    cos_thresh = math.cos(math.radians(crease_deg))
    # Quantize positions to weld identical vertices (1e-4 precision)
    quant = np.round(positions * 10000.0).astype(np.int64)
    by_v: Dict[Tuple[int, int, int], List[int]] = defaultdict(list)
    for idx in range(n_verts):
        by_v[(int(quant[idx, 0]), int(quant[idx, 1]), int(quant[idx, 2]))].append(idx)

    out_normals = face_normals.copy()
    for idxs in by_v.values():
        if len(idxs) <= 1:
            continue
        fn = face_normals[idxs]  # (k, 3)
        dots = fn @ fn.T
        for a_i, va in enumerate(idxs):
            mask = dots[a_i] >= cos_thresh
            avg = fn[mask].sum(axis=0)
            l = np.linalg.norm(avg)
            if l > 1e-8:
                out_normals[va] = avg / l
    return out_normals.astype(np.float32)


def linear_to_srgb_byte(c: float) -> int:
    if c <= 0.0031308:
        v = c * 12.92
    else:
        v = 1.055 * (c ** (1.0 / 2.4)) - 0.055
    return max(0, min(255, int(round(v * 255.0))))


def composite_png_on_color(
    png_bytes: bytes, rgb_linear: Tuple[float, float, float], max_dim: Optional[int] = None
) -> bytes:
    """Composite a transparent-background sticker/print PNG onto its plastic base color."""
    fg = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
    if max_dim is not None and max(fg.size) > max_dim:
        w, h = fg.size
        scale = max_dim / float(max(w, h))
        fg = fg.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.Resampling.LANCZOS)
    bg_rgb = tuple(linear_to_srgb_byte(c) for c in rgb_linear)
    bg = Image.new("RGBA", fg.size, (*bg_rgb, 255))
    comp = Image.alpha_composite(bg, fg).convert("RGB")
    out = io.BytesIO()
    comp.save(out, format="PNG", optimize=True)
    return out.getvalue()


def build_indexed_mesh_buffers(
    bkt: MeshBucket,
) -> Tuple[np.ndarray, np.ndarray, Optional[np.ndarray], np.ndarray]:
    """Compute crease normals and weld shared vertices into compact indexed buffers."""
    pos_arr = np.array(bkt.positions, dtype=np.float32)
    nrm_raw = np.array(bkt.normals, dtype=np.float32)
    nrm_arr = apply_crease_normals(pos_arr, nrm_raw)
    has_uv = len(bkt.uvs) == len(bkt.positions)
    uv_arr = np.array(bkt.uvs, dtype=np.float32) if has_uv else None

    p_q = np.round(pos_arr * 10000.0).astype(np.int64)
    n_q = np.round(nrm_arr * 1000.0).astype(np.int64)
    if has_uv and uv_arr is not None:
        u_q = np.round(uv_arr * 10000.0).astype(np.int64)
        keys = [
            (
                int(p_q[i, 0]), int(p_q[i, 1]), int(p_q[i, 2]),
                int(n_q[i, 0]), int(n_q[i, 1]), int(n_q[i, 2]),
                int(u_q[i, 0]), int(u_q[i, 1]),
            )
            for i in range(len(pos_arr))
        ]
    else:
        keys = [
            (
                int(p_q[i, 0]), int(p_q[i, 1]), int(p_q[i, 2]),
                int(n_q[i, 0]), int(n_q[i, 1]), int(n_q[i, 2]),
            )
            for i in range(len(pos_arr))
        ]

    vert_map: Dict[tuple, int] = {}
    unique_idx: List[int] = []
    indices: List[int] = []
    for i, k in enumerate(keys):
        vid = vert_map.get(k)
        if vid is None:
            vid = len(unique_idx)
            vert_map[k] = vid
            unique_idx.append(i)
        indices.append(vid)

    u_sel = np.array(unique_idx, dtype=np.int64)
    idx_dtype = np.uint16 if len(unique_idx) <= 65535 else np.uint32
    return (
        pos_arr[u_sel],
        nrm_arr[u_sel],
        uv_arr[u_sel] if uv_arr is not None else None,
        np.array(indices, dtype=idx_dtype),
    )


def export_glb(
    out_path: Path,
    buckets: Dict[Tuple[str, Optional[int]], MeshBucket],
    textures: Dict[int, bytes],
    max_tex_dim: Optional[int] = None,
    print_roughness: Optional[float] = None,
) -> None:
    """Write a compact indexed binary glTF 2.0 (.glb) file with PBR materials and embedded PNG textures."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bin_chunks: List[bytes] = []
    bin_len = 0

    def append_bin(data: bytes) -> Tuple[int, int]:
        nonlocal bin_len
        offset = bin_len
        bin_chunks.append(data)
        bin_len += len(data)
        pad = (4 - (bin_len % 4)) % 4
        if pad:
            bin_chunks.append(b"\x00" * pad)
            bin_len += pad
        return offset, len(data)

    buffer_views = []
    accessors = []
    images = []
    gltf_textures = []
    samplers = []
    materials = []
    primitives = []

    comp_tex_index_map: Dict[Tuple[int, int], int] = {}
    if textures:
        samplers.append({"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071})

    def get_composited_tex_idx(tid: int, c_code: int) -> int:
        key = (tid, c_code)
        if key in comp_tex_index_map:
            return comp_tex_index_map[key]
        lc = COLORS.get(c_code, COLORS[16])
        comp_bytes = composite_png_on_color(textures[tid], lc.rgb, max_dim=max_tex_dim)
        off, ln = append_bin(comp_bytes)
        bv_idx = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": off, "byteLength": ln})
        img_idx = len(images)
        images.append({"bufferView": bv_idx, "mimeType": "image/png"})
        t_idx = len(gltf_textures)
        gltf_textures.append({"sampler": 0, "source": img_idx})
        comp_tex_index_map[key] = t_idx
        return t_idx

    for (mat_key, tex_id), bkt in sorted(buckets.items(), key=lambda kv: (kv[0][0], -1 if kv[0][1] is None else kv[0][1])):
        if not bkt.positions:
            continue
        pos_arr, nrm_arr, uv_arr, idx_arr = build_indexed_mesh_buffers(bkt)

        # Position buffer
        pos_off, pos_len = append_bin(pos_arr.tobytes())
        pos_bv = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": pos_off, "byteLength": pos_len, "target": 34962})
        pos_acc = len(accessors)
        accessors.append(
            {
                "bufferView": pos_bv,
                "componentType": 5126,
                "count": len(pos_arr),
                "type": "VEC3",
                "min": [float(x) for x in pos_arr.min(axis=0)],
                "max": [float(x) for x in pos_arr.max(axis=0)],
            }
        )

        # Normal buffer
        nrm_off, nrm_len = append_bin(nrm_arr.tobytes())
        nrm_bv = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": nrm_off, "byteLength": nrm_len, "target": 34962})
        nrm_acc = len(accessors)
        accessors.append(
            {
                "bufferView": nrm_bv,
                "componentType": 5126,
                "count": len(nrm_arr),
                "type": "VEC3",
            }
        )

        attrs = {"POSITION": pos_acc, "NORMAL": nrm_acc}

        if tex_id is not None and uv_arr is not None:
            uv_off, uv_len = append_bin(uv_arr.tobytes())
            uv_bv = len(buffer_views)
            buffer_views.append({"buffer": 0, "byteOffset": uv_off, "byteLength": uv_len, "target": 34962})
            uv_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": uv_bv,
                    "componentType": 5126,
                    "count": len(uv_arr),
                    "type": "VEC2",
                }
            )
            attrs["TEXCOORD_0"] = uv_acc

        idx_off, idx_len = append_bin(idx_arr.tobytes())
        idx_bv = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": idx_off, "byteLength": idx_len, "target": 34963})
        idx_acc = len(accessors)
        accessors.append(
            {
                "bufferView": idx_bv,
                "componentType": 5123 if idx_arr.dtype == np.uint16 else 5125,
                "count": len(idx_arr),
                "type": "SCALAR",
            }
        )

        # Material
        mat_idx = len(materials)
        if mat_key == "player_color":
            mat_def = {
                "name": "player_color",
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.24,
                },
                "doubleSided": True,
            }
        else:
            c_code = int(mat_key)
            lc = COLORS.get(c_code, COLORS[16])
            if tex_id is not None and tex_id in textures:
                pbr: dict = {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "baseColorTexture": {"index": get_composited_tex_idx(tex_id, c_code)},
                    "metallicFactor": lc.metallic,
                    "roughnessFactor": max(lc.roughness, print_roughness) if print_roughness is not None else lc.roughness,
                }
            else:
                pbr = {
                    "baseColorFactor": [lc.rgb[0], lc.rgb[1], lc.rgb[2], lc.alpha],
                    "metallicFactor": lc.metallic,
                    "roughnessFactor": lc.roughness,
                }
            mat_def = {
                "name": f"ldraw_{c_code}_{lc.name}",
                "pbrMetallicRoughness": pbr,
                "doubleSided": False,
            }
            if lc.alpha < 0.99:
                mat_def["alphaMode"] = "BLEND"
        materials.append(mat_def)
        primitives.append({"attributes": attrs, "indices": idx_acc, "material": mat_idx})

    gltf = {
        "asset": {"version": "2.0", "generator": "Hexhaven LDraw-to-GLB Builder"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": primitives}],
        "buffers": [{"byteLength": bin_len}],
        "bufferViews": buffer_views,
        "accessors": accessors,
        "materials": materials,
    }
    if images:
        gltf["images"] = images
        gltf["textures"] = gltf_textures
        gltf["samplers"] = samplers

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_bytes += b" " * json_pad
    bin_bytes = b"".join(bin_chunks)
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)

    with open(out_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)


def export_instanced_layout_glb(
    out_path: Path,
    archive: LDrawArchive,
    root_lines: List[str],
    cx_board_ldraw: float,
    cz_board_ldraw: float,
) -> None:
    """Export an entire layout with shared indexed meshes per (part, color, mirrored) and glTF instance nodes."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bin_chunks: List[bytes] = []
    bin_len = 0

    def append_bin(data: bytes) -> Tuple[int, int]:
        nonlocal bin_len
        offset = bin_len
        bin_chunks.append(data)
        bin_len += len(data)
        pad = (4 - (bin_len % 4)) % 4
        if pad:
            bin_chunks.append(b"\x00" * pad)
            bin_len += pad
        return offset, len(data)

    buffer_views = []
    accessors = []
    images = []
    gltf_textures = []
    samplers = []
    materials = []
    mat_index_map: Dict[Tuple[int, Optional[bytes]], int] = {}
    meshes = []
    mesh_index_map: Dict[Tuple[str, int, bool], int] = {}
    nodes = []

    def get_material_idx(c_code: int, tex_png: Optional[bytes]) -> int:
        key = (c_code, tex_png)
        if key in mat_index_map:
            return mat_index_map[key]
        lc = COLORS.get(c_code, COLORS[16])
        if tex_png is not None:
            if not samplers:
                samplers.append({"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071})
            comp_bytes = composite_png_on_color(tex_png, lc.rgb)
            off, ln = append_bin(comp_bytes)
            bv_idx = len(buffer_views)
            buffer_views.append({"buffer": 0, "byteOffset": off, "byteLength": ln})
            img_idx = len(images)
            images.append({"bufferView": bv_idx, "mimeType": "image/png"})
            t_idx = len(gltf_textures)
            gltf_textures.append({"sampler": 0, "source": img_idx})
            pbr: dict = {
                "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                "baseColorTexture": {"index": t_idx},
                "metallicFactor": lc.metallic,
                "roughnessFactor": lc.roughness,
            }
        else:
            pbr = {
                "baseColorFactor": [lc.rgb[0], lc.rgb[1], lc.rgb[2], lc.alpha],
                "metallicFactor": lc.metallic,
                "roughnessFactor": lc.roughness,
            }
        mat_def = {
            "name": f"ldraw_{c_code}_{lc.name}",
            "pbrMetallicRoughness": pbr,
            "doubleSided": False,
        }
        if lc.alpha < 0.99:
            mat_def["alphaMode"] = "BLEND"
        mid = len(materials)
        materials.append(mat_def)
        mat_index_map[key] = mid
        return mid

    def get_part_mesh_idx(part_name: str, c_code: int, is_mirrored: bool) -> Optional[int]:
        key = (norm_key(part_name), c_code, is_mirrored)
        if key in mesh_index_map:
            return mesh_index_map[key]
        sx = -1 if is_mirrored else 1
        line = f"1 {c_code} 0 0 0 {sx} 0 0 0 1 0 0 0 1 {part_name}"
        buckets, textures = extract_triangles_from_lines(archive, [line], parent_color=c_code)
        primitives = []
        for (mkey, tid), bkt in sorted(buckets.items(), key=lambda kv: (kv[0][0], -1 if kv[0][1] is None else kv[0][1])):
            if not bkt.positions:
                continue
            pos_arr, nrm_arr, uv_arr, idx_arr = build_indexed_mesh_buffers(bkt)
            pos_off, pos_len = append_bin(pos_arr.tobytes())
            pos_bv = len(buffer_views)
            buffer_views.append({"buffer": 0, "byteOffset": pos_off, "byteLength": pos_len, "target": 34962})
            pos_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": pos_bv,
                    "componentType": 5126,
                    "count": len(pos_arr),
                    "type": "VEC3",
                    "min": [float(x) for x in pos_arr.min(axis=0)],
                    "max": [float(x) for x in pos_arr.max(axis=0)],
                }
            )
            nrm_off, nrm_len = append_bin(nrm_arr.tobytes())
            nrm_bv = len(buffer_views)
            buffer_views.append({"buffer": 0, "byteOffset": nrm_off, "byteLength": nrm_len, "target": 34962})
            nrm_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": nrm_bv,
                    "componentType": 5126,
                    "count": len(nrm_arr),
                    "type": "VEC3",
                }
            )
            attrs = {"POSITION": pos_acc, "NORMAL": nrm_acc}
            if tid is not None and uv_arr is not None:
                uv_off, uv_len = append_bin(uv_arr.tobytes())
                uv_bv = len(buffer_views)
                buffer_views.append({"buffer": 0, "byteOffset": uv_off, "byteLength": uv_len, "target": 34962})
                uv_acc = len(accessors)
                accessors.append(
                    {
                        "bufferView": uv_bv,
                        "componentType": 5126,
                        "count": len(uv_arr),
                        "type": "VEC2",
                    }
                )
                attrs["TEXCOORD_0"] = uv_acc
            idx_off, idx_len = append_bin(idx_arr.tobytes())
            idx_bv = len(buffer_views)
            buffer_views.append({"buffer": 0, "byteOffset": idx_off, "byteLength": idx_len, "target": 34963})
            idx_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": idx_bv,
                    "componentType": 5123 if idx_arr.dtype == np.uint16 else 5125,
                    "count": len(idx_arr),
                    "type": "SCALAR",
                }
            )
            tex_png = textures[tid] if tid is not None and tid in textures else None
            mat_idx = get_material_idx(int(mkey), tex_png)
            primitives.append({"attributes": attrs, "indices": idx_acc, "material": mat_idx})
        if not primitives:
            return None
        mesh_id = len(meshes)
        meshes.append({"name": f"{norm_key(part_name)}_{c_code}{'_m' if is_mirrored else ''}", "primitives": primitives})
        mesh_index_map[key] = mesh_id
        return mesh_id

    C = np.diag([1.0, -1.0, -1.0])
    D_mir = np.diag([-1.0, 1.0, 1.0])
    for s in root_lines:
        if not s.startswith("1 "):
            continue
        toks = s.split()
        c_code = int(toks[1])
        lx, ly, lz = float(toks[2]), float(toks[3]), float(toks[4])
        R = np.array(
            [
                [float(toks[5]), float(toks[6]), float(toks[7])],
                [float(toks[8]), float(toks[9]), float(toks[10])],
                [float(toks[11]), float(toks[12]), float(toks[13])],
            ],
            dtype=np.float64,
        )
        is_mirrored = np.linalg.det(R) < 0.0
        R_pos = R @ D_mir if is_mirrored else R
        R_three = C @ R_pos @ C
        tx = (lx - cx_board_ldraw) * SCALE
        ty = -ly * SCALE
        tz = -(lz - cz_board_ldraw) * SCALE
        part_name = " ".join(toks[14:])
        mid = get_part_mesh_idx(part_name, c_code, is_mirrored)
        if mid is None:
            continue
        # Column-major 4x4 matrix in glTF 2.0
        col_major = [
            float(R_three[0, 0]), float(R_three[1, 0]), float(R_three[2, 0]), 0.0,
            float(R_three[0, 1]), float(R_three[1, 1]), float(R_three[2, 1]), 0.0,
            float(R_three[0, 2]), float(R_three[1, 2]), float(R_three[2, 2]), 0.0,
            float(tx), float(ty), float(tz), 1.0,
        ]
        nodes.append({"mesh": mid, "matrix": col_major})

    gltf = {
        "asset": {"version": "2.0", "generator": "Hexhaven Instanced LDraw-to-GLB Builder"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "buffers": [{"byteLength": bin_len}],
        "bufferViews": buffer_views,
        "accessors": accessors,
        "materials": materials,
    }
    if images:
        gltf["images"] = images
        gltf["textures"] = gltf_textures
        gltf["samplers"] = samplers

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_bytes += b" " * json_pad
    bin_bytes = b"".join(bin_chunks)
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)

    with open(out_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)


def find_file_insensitive(folder: Path, substring: str) -> Path:
    sub_n = unicodedata.normalize("NFC", substring).lower()
    for p in folder.iterdir():
        if sub_n in unicodedata.normalize("NFC", p.name).lower() and p.suffix == ".io":
            return p
    raise FileNotFoundError(f"Could not find *{substring}*.io in {folder}")


def compute_buckets_bounds(buckets: Dict[Tuple[str, Optional[int]], MeshBucket]) -> Tuple[np.ndarray, np.ndarray]:
    pts = []
    for bkt in buckets.values():
        if bkt.positions:
            pts.append(np.array(bkt.positions, dtype=np.float64))
    all_pts = np.vstack(pts)
    return all_pts.min(axis=0), all_pts.max(axis=0)


def _extract_token_anchor(arch_ohne: LDrawArchive, io_mit: Path) -> Optional[List[float]]:
    """Find the exact 14769.dat placement difference and return its Three.js anchor."""
    arch_mit = LDrawArchive(io_mit)
    set_ohne = set(arch_ohne.root_lines)
    diff = [l for l in arch_mit.root_lines if l not in set_ohne and "14769.dat" in l]
    if len(diff) != 1:
        return None
    toks = diff[0].split()
    # 14769.dat has bottom at local Y_ldraw = +8.0; origin of 14769 is top Y=0.
    # So bottom of token/robber rests at (x, y_ldraw + 8.0, z) in LDraw!
    lx, ly, lz = float(toks[2]), float(toks[3]) + 8.0, float(toks[4])
    return [round(lx * SCALE, 4), round(-ly * SCALE, 4), round(-lz * SCALE, 4)]


def build_hexes_and_anchors() -> Dict[str, List[float]]:
    print("Exporting hexagons & measuring token/robber anchors...")
    anchors: Dict[str, List[float]] = {}
    hex_specs = [
        ("erz", "Ore"),
        ("holz", "Lumber"),
        ("lehm", "Brick"),
        ("schaf", "Wool"),
        ("weizen", "Grain"),
    ]
    hex_root = MODELS_DIR / "Hexagons"
    ohne_dir = hex_root / "Without Number Tokens"
    mit_dir = hex_root / "With Number Tokens"

    for key, label in hex_specs:
        io_ohne = ohne_dir / f"{label} without Token.io"
        io_mit = mit_dir / f"{label} with Token.io"

        arch = LDrawArchive(io_ohne)
        buckets, textures = extract_triangles_from_lines(arch, arch.root_lines)
        export_glb(OUT_MODELS_DIR / f"hex_{key}.glb", buckets, textures)

        anchor = _extract_token_anchor(arch, io_mit)
        assert anchor is not None, f"Expected 1 diff 14769.dat tile in {io_mit}"
        anchors[key] = anchor

    # Desert
    io_wueste = hex_root / "Desert without Robber.io"
    arch_w = LDrawArchive(io_wueste)
    buckets_w, textures_w = extract_triangles_from_lines(arch_w, arch_w.root_lines)
    export_glb(OUT_MODELS_DIR / "hex_wueste.glb", buckets_w, textures_w)
    # Desert top jumper plates 3794b are at (0, -108, 0) -> top surface at Y_ldraw = -108.0
    anchors["wueste"] = [0.0, round(108.0 * SCALE, 4), 0.0]

    anchors.update(build_seafarers_hexes())
    print("  Token/Robber local anchors (Three.js units):", anchors)
    return anchors


def _build_goldfluss_lines() -> List[str]:
    """Construct a LEGO-brick Goldfluss (Gold River) hex matching the standard 8x8 clipped baseplate."""
    # Base layers (-28 .. -44 LDU, plates up to top Y=-52 LDU) matching Desert/Water exactly
    lines = [
        "1 28 40 -28 0 1 0 0 0 1 0 0 0 1 2476a.dat",
        "1 28 -40 -28 0 1 0 0 0 1 0 0 0 1 2476a.dat",
        # Under-plate structure (-36 LDU)
        "1 28 0 -36 0 1 0 0 0 1 0 0 0 1 3020.dat",
        "1 28 60 -36 0 0 0 -1 0 1 0 1 0 0 3020.dat",
        "1 28 -60 -36 0 0 0 -1 0 1 0 1 0 0 3020.dat",
        "1 28 0 -36 -60 1 0 0 0 1 0 0 0 1 3020.dat",
        "1 28 0 -36 60 1 0 0 0 1 0 0 0 1 3020.dat",
        # Clipped octagonal core (-44 LDU -> top at -52 LDU)
        "1 28 0 -44 0 0 0 -1 0 1 0 1 0 0 3034.dat",
        "1 28 50 -44 0 -1 0 0 0 1 0 0 0 -1 3021.dat",
        "1 28 -50 -44 0 -1 0 0 0 1 0 0 0 -1 3021.dat",
        "1 28 -50 -44 50 -1 0 0 0 1 0 0 0 -1 2450.dat",
        "1 28 -50 -44 -50 0 0 1 0 1 0 -1 0 0 2450.dat",
        "1 28 50 -44 50 0 0 -1 0 1 0 1 0 0 2450.dat",
        "1 28 50 -44 -50 1 0 0 0 1 0 0 0 1 2450.dat",
        # Sandy/rocky bed under terrain & river (-52 LDU -> top at -60 LDU)
        "1 19 0 -52 60 1 0 0 0 1 0 0 0 1 3020.dat",
        "1 19 0 -52 -60 1 0 0 0 1 0 0 0 1 3020.dat",
        "1 19 -60 -52 0 0 0 -1 0 1 0 1 0 0 3020.dat",
        "1 19 60 -52 0 0 0 -1 0 1 0 1 0 0 3020.dat",
        "1 322 0 -52 10 1 0 0 0 1 0 0 0 1 3023b.dat",
        "1 322 0 -52 -10 1 0 0 0 1 0 0 0 1 3023b.dat",
        "1 322 -40 -52 -30 0 0 -1 0 1 0 1 0 0 3023b.dat",
        "1 322 40 -52 30 0 0 -1 0 1 0 1 0 0 3023b.dat",
        # Corner triangle river/shore plates (-52 LDU -> top at -60 LDU)
        "1 2 -60 -52 -60 -1 0 0 0 1 0 0 0 -1 35787.dat",
        "1 2 60 -52 60 1 0 0 0 1 0 0 0 1 35787.dat",
        "1 19 60 -52 -60 0 0 1 0 1 0 -1 0 0 35787.dat",
        "1 19 -60 -52 60 0 0 -1 0 1 0 1 0 0 35787.dat",
        # Diagonal sparkling blue river channel (-60 LDU -> top at -68 LDU = Three Y 3.4)
        "1 43 -40 -60 -30 0 0 -1 0 1 0 1 0 0 3069b.dat",
        "1 43 -20 -60 -10 1 0 0 0 1 0 0 0 1 3069b.dat",
        "1 43 0 -60 0 1 0 0 0 1 0 0 0 1 3068b.dat",
        "1 43 20 -60 10 1 0 0 0 1 0 0 0 1 3069b.dat",
        "1 43 40 -60 30 0 0 -1 0 1 0 1 0 0 3069b.dat",
        "1 322 -60 -60 -20 0 0 -1 0 1 0 1 0 0 3070b.dat",
        "1 322 60 -60 20 0 0 -1 0 1 0 1 0 0 3070b.dat",
        # North-East riverbank: lush green + golden slopes + rocks (-60..-80 LDU)
        "1 28 30 -60 -50 1 0 0 0 1 0 0 0 1 3022.dat",
        "1 2 60 -60 -20 0 0 -1 0 1 0 1 0 0 3022.dat",
        "1 10 10 -60 -50 1 0 0 0 1 0 0 0 1 3023b.dat",
        "1 72 50 -60 -40 1 0 0 0 1 0 0 0 1 3023b.dat",
        "1 72 40 -68 -50 1 0 0 0 1 0 0 0 1 54200.dat",
        "1 2 20 -68 -50 -1 0 0 0 1 0 0 0 -1 54200.dat",
        "1 297 60 -68 -30 1 0 0 0 1 0 0 0 1 54200.dat",
        "1 297 20 -68 -30 1 0 0 0 1 0 0 0 1 6141.dat",
        "1 334 40 -68 -20 1 0 0 0 1 0 0 0 1 6141.dat",
        "1 297 0 -68 -40 1 0 0 0 1 0 0 0 1 6141.dat",
        # South-West riverbank: sandy shore + golden cliffs + gold nuggets (-60..-80 LDU)
        "1 28 -30 -60 50 1 0 0 0 1 0 0 0 1 3022.dat",
        "1 2 -60 -60 20 0 0 -1 0 1 0 1 0 0 3022.dat",
        "1 10 -10 -60 50 1 0 0 0 1 0 0 0 1 3023b.dat",
        "1 72 -50 -60 40 1 0 0 0 1 0 0 0 1 3023b.dat",
        "1 72 -40 -68 50 -1 0 0 0 1 0 0 0 -1 54200.dat",
        "1 2 -20 -68 50 1 0 0 0 1 0 0 0 1 54200.dat",
        "1 297 -60 -68 30 -1 0 0 0 1 0 0 0 -1 54200.dat",
        "1 297 -20 -68 30 1 0 0 0 1 0 0 0 1 6141.dat",
        "1 334 -40 -68 20 1 0 0 0 1 0 0 0 1 6141.dat",
        "1 297 0 -68 40 1 0 0 0 1 0 0 0 1 6141.dat",
        # Side gold nuggets & shoreline tiles
        "1 297 -50 -60 -50 1 0 0 0 1 0 0 0 1 6141.dat",
        "1 334 50 -60 50 1 0 0 0 1 0 0 0 1 6141.dat",
        "1 19 -30 -60 -50 1 0 0 0 1 0 0 0 1 3069b.dat",
        "1 19 30 -60 50 1 0 0 0 1 0 0 0 1 3069b.dat",
        # Center raised stone/gold platform (bottom -60, top -76 LDU = Three Y 3.8)
        "1 72 0 -68 0 1 0 0 0 1 0 0 0 1 3022.dat",
        "1 297 0 -76 0 1 0 0 0 1 0 0 0 1 3068b.dat",
    ]
    return lines


def _rotate_ldraw_lines_y90(lines: List[str]) -> List[str]:
    """Rotate top-level LDraw placement lines +90 deg around LDraw Y so length along X aligns with Z."""
    out: List[str] = []
    for l in lines:
        if not l.startswith("1 "):
            out.append(l)
            continue
        t = l.split()
        x, y, z = float(t[2]), float(t[3]), float(t[4])
        nx, ny, nz = z, y, -x
        r = [float(v) for v in t[5:14]]
        nr = [r[6], r[7], r[8], r[3], r[4], r[5], -r[0], -r[1], -r[2]]
        out.append(
            f"1 {t[1]} {nx:.6f} {ny:.6f} {nz:.6f} "
            + " ".join(f"{v:.6f}" for v in nr)
            + " "
            + " ".join(t[14:])
        )
    return out


def build_seafarers_hexes() -> Dict[str, List[float]]:
    print("Exporting Seafarers water, fog, Goldfluss, chips & player ship...")
    sf_dir = MODELS_DIR / "Seafarers"
    anchors: Dict[str, List[float]] = {}

    water_specs = [
        ("meer", "Water Hexagon without Haven.io"),
        ("meer_cutout", "Water Hexagon with Cutout for Haven.io"),
    ]
    for key, fname in water_specs:
        arch = LDrawArchive(sf_dir / fname)
        buckets, textures = extract_triangles_from_lines(arch, arch.root_lines)
        export_glb(OUT_MODELS_DIR / f"hex_{key}.glb", buckets, textures)
        # Water tiles top surface sits at Y_ldraw = -68 -> Three.js Y = 3.4
        anchors[key] = [0.0, round(68.0 * SCALE, 4), 0.0]

    # Fog / hidden back hexagon with Question Mark chip (top of chip sits at Y_ldraw = -68 -> Three.js Y = 3.4)
    fog_q_path = sf_dir / "FogBackHexagonWithQuestionMark.io"
    fog_path = fog_q_path if fog_q_path.exists() else (sf_dir / "FogBackHexagon.io")
    arch_fog = LDrawArchive(fog_path)
    buckets_f, textures_f = extract_triangles_from_lines(arch_fog, arch_fog.root_lines)
    export_glb(OUT_MODELS_DIR / "hex_nebel.glb", buckets_f, textures_f)
    anchors["nebel"] = [0.0, round(68.0 * SCALE, 4), 0.0]

    gold_ohne_path = sf_dir / "GoldRiverHexagon.io"
    gold_mit_path = sf_dir / "GoldRiverHexagonWithNumberPlate.io"
    if gold_ohne_path.exists():
        arch_g = LDrawArchive(gold_ohne_path)
        buckets_g, textures_g = extract_triangles_from_lines(arch_g, arch_g.root_lines)
        export_glb(OUT_MODELS_DIR / "hex_goldfluss.glb", buckets_g, textures_g)
        extracted = _extract_token_anchor(arch_g, gold_mit_path) if gold_mit_path.exists() else None
        if extracted is not None:
            anchors["goldfluss"] = extracted
        else:
            print("  Note: No 14769.dat diff in GoldRiverHexagonWithNumberPlate.io; keeping [1.5, 4.6, 0.5]")
            anchors["goldfluss"] = [1.5, round(92.0 * SCALE, 4), 0.5]
    else:
        arch_part_host = LDrawArchive(MODELS_DIR / "Hexagons" / "Desert without Robber.io")
        buckets_g, textures_g = extract_triangles_from_lines(arch_part_host, _build_goldfluss_lines())
        export_glb(OUT_MODELS_DIR / "hex_goldfluss.glb", buckets_g, textures_g)
        anchors["goldfluss"] = [0.0, round(76.0 * SCALE, 4), 0.0]

    # Printed chips (2x2 round, centered with bottom at Y_three = 0)
    for out_name, fname in [
        ("chip_fabric.glb", "FabricChip.io"),
        ("chip_pirate.glb", "PirateChip.io"),
        ("chip_vp.glb", "VictoryPointChip.io"),
    ]:
        arch_c = LDrawArchive(sf_dir / fname)
        bc, tc = extract_triangles_from_lines(arch_c, arch_c.root_lines)
        bmin, bmax = compute_buckets_bounds(bc)
        translate_buckets(bc, -(bmin[0] + bmax[0]) / 2.0, -bmin[1], -(bmin[2] + bmax[2]) / 2.0)
        export_glb(OUT_MODELS_DIR / out_name, bc, tc, max_tex_dim=512, print_roughness=0.48)

    # Neutral white plain chip -> dynamically colored per player via clonePlayerPiece()
    arch_pw = LDrawArchive(sf_dir / "WhitePlainChip.io")
    bpw, tpw = extract_triangles_from_lines(arch_pw, arch_pw.root_lines, override_color_tag="player_color")
    bmin_pw, bmax_pw = compute_buckets_bounds(bpw)
    translate_buckets(bpw, -(bmin_pw[0] + bmax_pw[0]) / 2.0, -bmin_pw[1], -(bmin_pw[2] + bmax_pw[2]) / 2.0)
    export_glb(OUT_MODELS_DIR / "chip_plain.glb", bpw, tpw)

    # Neutral white player ship -> rotated along Z (matching road.glb), centered on 1x3 hull base
    arch_sh = LDrawArchive(sf_dir / "WhitePlayerShip.io")
    bsh, tsh = extract_triangles_from_lines(
        arch_sh,
        _rotate_ldraw_lines_y90(arch_sh.root_lines),
        override_color_tag="player_color",
    )
    pts_sh = np.vstack([np.array(b.positions) for b in bsh.values() if b.positions])
    min_y_sh = pts_sh[:, 1].min()
    base_pts_sh = pts_sh[pts_sh[:, 1] <= min_y_sh + 1.0]
    cx_sh = (base_pts_sh[:, 0].min() + base_pts_sh[:, 0].max()) / 2.0
    cz_sh = (base_pts_sh[:, 2].min() + base_pts_sh[:, 2].max()) / 2.0
    translate_buckets(bsh, -cx_sh, -min_y_sh, -cz_sh)
    export_glb(OUT_MODELS_DIR / "ship.glb", bsh, tsh)

    return anchors


def build_tokens_and_robber() -> None:
    print("Exporting number tokens 2..12 and robber...")
    extra_dir = MODELS_DIR / "Additional Parts"
    tok_io = extra_dir / "Number Tokens 2-12.io"
    arch = LDrawArchive(tok_io)
    placed_tokens = []
    for l in arch.root_lines:
        if not l.startswith("1 "):
            continue
        toks = l.split()
        x = float(toks[2])
        z = float(toks[4])
        part_name = " ".join(toks[14:])
        part = arch.get_part(part_name)
        assert part is not None
        token_num = None
        for ml in part.lines:
            clean_ml = ml.lstrip("\ufeff").strip()
            parts = clean_ml.split()
            if clean_ml.startswith("0 ") and len(parts) >= 2 and parts[-1].isdigit():
                token_num = int(parts[-1])
                break
        placed_tokens.append((x, z, part_name, token_num))

    expected_nums = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12]
    explicit_nums = [item[3] for item in placed_tokens]
    if len(placed_tokens) == 10 and sorted(n for n in explicit_nums if n is not None) == expected_nums:
        resolved = [(item[3], item[2]) for item in placed_tokens]
    elif len(placed_tokens) == 10:
        # Sort rows top-to-bottom (z descending) and left-to-right (x ascending)
        placed_sorted = sorted(placed_tokens, key=lambda item: (-round(item[1] / 20.0), item[0]))
        resolved = [(expected_nums[idx], item[2]) for idx, item in enumerate(placed_sorted)]
    else:
        raise AssertionError(f"Expected 10 tokens in {tok_io}, found {len(placed_tokens)}")

    for token_num, part_name in resolved:
        # Render single token centered at origin with bottom rim at Three.js Y = 0
        # In LDraw, 14769tex has top at Y=0 and bottom at Y=+8, so move up by +8 in Three.js (-8 LDU -> Y_three = 0)
        single_line = f"1 19 0 -8 0 1 0 0 0 1 0 0 0 1 {part_name}"
        buckets, textures = extract_triangles_from_lines(arch, [single_line])
        bmin, bmax = compute_buckets_bounds(buckets)
        translate_buckets(buckets, -(bmin[0] + bmax[0]) / 2, -bmin[1], -(bmin[2] + bmax[2]) / 2)
        export_glb(OUT_MODELS_DIR / f"token_{token_num}.glb", buckets, textures)

    # Robber
    rob_io = extra_dir / "Robber.io"
    arch_r = LDrawArchive(rob_io)
    buckets_r, textures_r = extract_triangles_from_lines(arch_r, arch_r.root_lines)
    # In updated Robber.io, 18674.dat sits at (0, -8, 0) with bottom at Y_ldraw = 0 -> Y_three = 0!
    # Keep exact X/Z alignment around the 18674 round base (0, 0) and bottom Y_three = 0
    bmin_r, _ = compute_buckets_bounds(buckets_r)
    translate_buckets(buckets_r, 0.0, -bmin_r[1], 0.0)
    export_glb(OUT_MODELS_DIR / "robber.glb", buckets_r, textures_r)

    # Question-mark token (for hidden number chips during founding)
    q_io = extra_dir / "Question Mark.io"
    arch_q = LDrawArchive(q_io)
    buckets_q, textures_q = extract_triangles_from_lines(arch_q, arch_q.root_lines)
    bmin_q, bmax_q = compute_buckets_bounds(buckets_q)
    translate_buckets(buckets_q, -(bmin_q[0] + bmax_q[0]) / 2, -bmin_q[1], -(bmin_q[2] + bmax_q[2]) / 2)
    export_glb(OUT_MODELS_DIR / "question.glb", buckets_q, textures_q)


def build_player_pieces() -> None:
    print("Splitting and exporting road, 5 settlement variants, and 4 city variants...")
    rot_io = MODELS_DIR / "Player Pieces" / "Red.io"
    arch = LDrawArchive(rot_io)
    t1 = [l for l in arch.root_lines if l.startswith("1 ")]

    # 1. Road: single 3623.dat aligned along Z-axis, centered at (0,0,0) with bottom Y_three = 0
    road_line = next(l for l in t1 if l.split()[14] == "3623.dat")
    # 3623.dat native length is along X (-30..+30), height Y=0..8 (plus stud -4..0).
    # Build directly at origin rotated 90 deg around Y so length runs along Z!
    canon_road = "1 16 0 0 0 0 0 1 0 1 0 -1 0 0 3623.dat"
    b_road, t_road = extract_triangles_from_lines(arch, [canon_road], override_color_tag="player_color")
    bmin, bmax = compute_buckets_bounds(b_road)
    translate_buckets(b_road, -(bmin[0] + bmax[0]) / 2, -bmin[1], -(bmin[2] + bmax[2]) / 2)
    export_glb(OUT_MODELS_DIR / "road.glb", b_road, t_road)

    # 2. Five settlements: X in [-45, 25], Z clusters [-60, 0, 60, 120, 180]
    for idx, zc in enumerate([-60, 0, 60, 120, 180]):
        grp = [l for l in t1 if -45 <= float(l.split()[2]) <= 25 and abs(float(l.split()[4]) - zc) <= 25]
        assert len(grp) >= 5, f"Settlement {idx} unexpected count {len(grp)}"
        b_s, t_s = extract_triangles_from_lines(arch, grp, override_color_tag="player_color")
        pts = np.vstack([np.array(b.positions) for b in b_s.values() if b.positions])
        min_y = pts[:, 1].min()
        # Center on the 2x2 footprint near bottom (within 1.0 unit = 20 LDU of bottom) so overhangs don't skew X/Z
        base_pts = pts[pts[:, 1] <= min_y + 1.0]
        cx = (base_pts[:, 0].min() + base_pts[:, 0].max()) / 2.0
        cz = (base_pts[:, 2].min() + base_pts[:, 2].max()) / 2.0
        translate_buckets(b_s, -cx, -min_y, -cz)
        export_glb(OUT_MODELS_DIR / f"settlement_{idx}.glb", b_s, t_s)

    # 3. Four cities: X < -45, Z clusters [-60, 20, 100, 180]
    for idx, zc in enumerate([-60, 20, 100, 180]):
        grp = [l for l in t1 if float(l.split()[2]) < -45 and abs(float(l.split()[4]) - zc) <= 30]
        assert len(grp) >= 10, f"City {idx} unexpected count {len(grp)}"
        b_c, t_c = extract_triangles_from_lines(arch, grp, override_color_tag="player_color")
        pts = np.vstack([np.array(b.positions) for b in b_c.values() if b.positions])
        min_y = pts[:, 1].min()
        base_pts = pts[pts[:, 1] <= min_y + 1.0]
        cx = (base_pts[:, 0].min() + base_pts[:, 0].max()) / 2.0
        cz = (base_pts[:, 2].min() + base_pts[:, 2].max()) / 2.0
        translate_buckets(b_c, -cx, -min_y, -cz)
        export_glb(OUT_MODELS_DIR / f"city_{idx}.glb", b_c, t_c)


def flip_road_bridge_plates_upright(lines: List[str]) -> List[str]:
    """Flip upside-down light-grey (71) bridge plates (1x3 / 1x2 / 1x1) at Y~-52 LDU upright so studs face up."""
    out = []
    for line in lines:
        if not line.startswith("1 "):
            out.append(line)
            continue
        toks = line.split()
        c_code = int(toks[1])
        ly = float(toks[3])
        r11 = float(toks[9])
        part = " ".join(toks[14:])
        if c_code == 71 and part in ("3623.dat", "3023b.dat", "3024.dat") and r11 < -0.5 and -55.0 <= ly <= -49.0:
            toks[3] = f"{ly - 8.0:.6f}"
            for idx in (6, 7, 9, 10, 12, 13):
                toks[idx] = f"{-float(toks[idx]):.6f}"
            out.append(" ".join(toks))
        else:
            out.append(line)
    return out


def calibrate_and_export_layouts(token_anchors: Dict[str, List[float]]) -> None:
    print("Calibrating layouts & building board_slots.json...")
    layouts_dir = MODELS_DIR / "Layouts"
    ex_dir = layouts_dir / "Example Layouts"

    configs = [
        ("3-4", "3-4 Player Layout without Hexagons.io", "Example Layout 3-4", "layout_3_4.glb"),
        ("5-6", "5-6 Player Layout without Hexagons.io", "Example Layout 5-6", "layout_5_6.glb"),
    ]

    board_data: dict = {
        "scale": SCALE,
        "playerColors": PLAYER_COLORS,
        "tokenAnchors": token_anchors,
        "modes": {},
    }

    for mode_key, base_name, ex_sub, glb_name in configs:
        base_io = layouts_dir / base_name
        ex_io = find_file_insensitive(ex_dir, ex_sub)
        arch_base = LDrawArchive(base_io)
        arch_base.root_lines = flip_road_bridge_plates_upright(arch_base.root_lines)
        arch_ex = LDrawArchive(ex_io)

        base_t1 = [l.split() for l in arch_base.root_lines if l.startswith("1 ")]
        ex_t1 = [l.split() for l in arch_ex.root_lines if l.startswith("1 ")]

        # 1. Measure real 2723.dat nodes in base & example to compute exact alignment delta
        nodes_b = [(float(p[2]), float(p[3]), float(p[4])) for p in base_t1 if p[14] == "2723.dat"]
        nodes_e = [(float(p[2]), float(p[3]), float(p[4])) for p in ex_t1 if p[14] == "2723.dat"]
        dx_ex = sum(p[0] for p in nodes_e) / len(nodes_e) - sum(p[0] for p in nodes_b) / len(nodes_b)
        dz_ex = sum(p[2] for p in nodes_e) / len(nodes_e) - sum(p[2] for p in nodes_b) / len(nodes_b)

        # 2. Extract real hex centers from paired 2476a.dat pins (80 LDU apart at Y_ldraw ~ -28.0)
        pins = [
            (float(p[2]) - dx_ex, float(p[3]), float(p[4]) - dz_ex)
            for p in ex_t1
            if p[14] == "2476a.dat" and float(p[3]) > -35.0
        ]
        used = [False] * len(pins)
        hex_centers_ldraw: List[Tuple[float, float, float]] = []
        for i in range(len(pins)):
            if used[i]:
                continue
            best_j = -1
            best_err = 999.0
            for j in range(i + 1, len(pins)):
                if used[j]:
                    continue
                d = math.hypot(pins[i][0] - pins[j][0], pins[i][2] - pins[j][2])
                err = abs(d - 80.0)
                if err < 2.0 and err < best_err:
                    best_err = err
                    best_j = j
            assert best_j != -1, f"Unpaired 2476a hex pin in {mode_key}"
            used[i] = used[best_j] = True
            hex_centers_ldraw.append(
                (
                    (pins[i][0] + pins[best_j][0]) / 2.0,
                    0.0,  # Hex files themselves have 2476a at Y=-28, so hex root origin sits at Y_ldraw = 0!
                    (pins[i][2] + pins[best_j][2]) / 2.0,
                )
            )

        # Board centroid in LDraw X/Z -> center board cleanly at Three.js (0, 0)
        cx_board = sum(h[0] for h in hex_centers_ldraw) / len(hex_centers_ldraw)
        cz_board = sum(h[2] for h in hex_centers_ldraw) / len(hex_centers_ldraw)

        # Export instanced layout GLB centered on board centroid (tiny ~2MB vs 87MB!)
        export_instanced_layout_glb(
            OUT_MODELS_DIR / glb_name,
            arch_base,
            arch_base.root_lines,
            cx_board,
            cz_board,
        )

        def to_three(lx: float, ly: float, lz: float) -> Tuple[float, float, float]:
            return (
                round((lx - cx_board) * SCALE, 4),
                round(-ly * SCALE, 4),
                round(-(lz - cz_board) * SCALE, 4),
            )

        # Sort hexes nicely (west-to-east in Three.js X, north-to-south in Three.js Z)
        # Note: The board uses flat-top hexes (columns 3-4-5-4-3 and 3-4-5-6-5-4-3)
        hex_list_raw = [to_three(hx, hy, hz) for (hx, hy, hz) in hex_centers_ldraw]
        R = 6.0  # 120 LDU * 0.05
        hex_list_raw.sort(key=lambda p: (round(p[0] / 4.0), p[2]))
        ref_x, _, ref_z = hex_list_raw[0]
        raw_qr = []
        for tx, ty, tz in hex_list_raw:
            dq = round((tx - ref_x) / (1.5 * R))
            dr = round((tz - ref_z) / (math.sqrt(3.0) * R) - dq / 2.0)
            raw_qr.append((dq, dr))
        q_off = round(sum(p[0] for p in raw_qr) / len(raw_qr))
        r_off = round(sum(p[1] for p in raw_qr) / len(raw_qr))
        hexes = []
        for hid, ((tx, ty, tz), (dq, dr)) in enumerate(zip(hex_list_raw, raw_qr)):
            hexes.append(
                {
                    "id": hid,
                    "q": int(dq - q_off),
                    "r": int(dr - r_off),
                    "x": tx,
                    "y": ty,
                    "z": tz,
                }
            )
        assert len({(h["q"], h["r"]) for h in hexes}) == len(hexes), f"Duplicate (q,r) in {mode_key}"

        # 3. Vertices from 2723.dat (top surface of 2723.dat is Y_ldraw = p[3])
        verts_three = [to_three(nx, ny, nz) for (nx, ny, nz) in nodes_b]
        # Sort stably by (round(z), x)
        verts_indexed = sorted(enumerate(verts_three), key=lambda kv: (round(kv[1][2] / 2.0), kv[1][0]))
        vertices = []
        for vid, (_, (vx, vy, vz)) in enumerate(verts_indexed):
            # Adjacent hexes: distance in X/Z should be ~ R = 6.0 (within 5.3..6.7)
            adj_hexes = [
                h["id"]
                for h in hexes
                if 5.2 < math.hypot(h["x"] - vx, h["z"] - vz) < 6.8
            ]
            vertices.append(
                {
                    "id": vid,
                    "x": vx,
                    "y": vy,
                    "z": vz,
                    "hexIds": adj_hexes,
                    "adjacentVertexIds": [],
                    "edgeIds": [],
                    "harbor": None,
                }
            )

        # 4. Edges between adjacent vertices (distance ~ 6.0 units = 120 LDU)
        # Measure real grey bridge top Y at each edge midpoint directly from LDraw base parts!
        grey_parts = [
            (
                float(p[2]),
                float(p[3]),
                float(p[4]),
                p[14],
                float(p[9]),  # R[1,1]: negative means upside-down (top surface is y - 8.0)
            )
            for p in base_t1
            if int(p[1]) in (71, 72) and p[14] not in ("2723.dat", "3941.dat")
        ]
        edges = []
        for i in range(len(vertices)):
            for j in range(i + 1, len(vertices)):
                u, v = vertices[i], vertices[j]
                dx = v["x"] - u["x"]
                dz = v["z"] - u["z"]
                dist = math.hypot(dx, dz)
                if 5.4 < dist < 6.6:
                    eid = len(edges)
                    u["adjacentVertexIds"].append(j)
                    v["adjacentVertexIds"].append(i)
                    u["edgeIds"].append(eid)
                    v["edgeIds"].append(eid)
                    shared_hexes = sorted(set(u["hexIds"]) & set(v["hexIds"]))
                    mx_three = (u["x"] + v["x"]) / 2.0
                    mz_three = (u["z"] + v["z"]) / 2.0
                    # Convert midpoint back to LDraw to look up grey bridge plate top height
                    mx_ldr = mx_three / SCALE + cx_board
                    mz_ldr = -mz_three / SCALE + cz_board
                    near_grey = [
                        gp
                        for gp in grey_parts
                        if math.hypot(gp[0] - mx_ldr, gp[2] - mz_ldr) < 16.0 and gp[1] < -45.0
                    ]
                    if near_grey:
                        # If a plate (3623/3023b/3024) is upside down (R[1,1] < 0), its flat bottom rim (+8) faces UP (y - 8.0)
                        bridge_top_ldr = min(
                            (gp[1] - 8.0 if (gp[4] < 0 and gp[3] in ("3623.dat", "3023b.dat", "3024.dat")) else gp[1])
                            for gp in near_grey
                        )
                        my_three = round(-bridge_top_ldr * SCALE, 4)
                    else:
                        my_three = round((u["y"] + v["y"]) / 2.0, 4)

                    yaw = round(math.atan2(dx, dz), 6)
                    pitch = round(math.atan2(v["y"] - u["y"], dist), 6)
                    edges.append(
                        {
                            "id": eid,
                            "u": i,
                            "v": j,
                            "mx": round(mx_three, 4),
                            "my": my_three,
                            "mz": round(mz_three, 4),
                            "yaw": yaw,
                            "pitch": pitch,
                            "length": round(dist, 4),
                            "hexIds": shared_hexes,
                        }
                    )

        # 5. Calibrate harbors from paired 63864pb133.dat wooden planks & resource icon parts
        HARBOR_ICON_MAP = {
            "15070.dat": "3:1",
            "30385.dat": "erz",
            "bl_74188pb01.dat": "schaf",
            "98283.dat": "lehm",
            "99563.dat": "lehm",
            "14769p83.dat": "holz",
            "33183.dat": "weizen",
        }
        coastal_edges = [e for e in edges if len(e["hexIds"]) == 1]
        planks = [to_three(float(p[2]), float(p[3]), float(p[4])) for p in base_t1 if p[14] == "63864pb133.dat"]
        icons = [(to_three(float(p[2]), float(p[3]), float(p[4])), HARBOR_ICON_MAP[p[14]]) for p in base_t1 if p[14] in HARBOR_ICON_MAP]
        round_tiles_2x2 = [to_three(float(p[2]), float(p[3]), float(p[4])) for p in base_t1 if p[14] == "18674.dat"]
        ship_masts = [to_three(float(p[2]), float(p[3]), float(p[4])) for p in base_t1 if p[14] == "85861.dat"]
        used_planks = [False] * len(planks)
        harbors = []
        for i in range(len(planks)):
            if used_planks[i]:
                continue
            best_j = min(
                (j for j in range(i + 1, len(planks)) if not used_planks[j]),
                key=lambda j: math.hypot(planks[i][0] - planks[j][0], planks[i][2] - planks[j][2]),
            )
            used_planks[i] = used_planks[best_j] = True
            mx = (planks[i][0] + planks[best_j][0]) / 2.0
            mz = (planks[i][2] + planks[best_j][2]) / 2.0
            ce = min(coastal_edges, key=lambda e: math.hypot(e["mx"] - mx, e["mz"] - mz))
            _, h_type = min(icons, key=lambda ic: math.hypot(ic[0][0] - mx, ic[0][2] - mz))
            tile_cands = ship_masts if h_type == "3:1" else round_tiles_2x2
            tile_pt = min(tile_cands, key=lambda pt: math.hypot(pt[0] - mx, pt[2] - mz)) if tile_cands else (mx, 0.0, mz)
            v_u, v_v = ce["u"], ce["v"]
            vertices[v_u]["harbor"] = h_type
            vertices[v_v]["harbor"] = h_type
            harbors.append(
                {
                    "id": len(harbors),
                    "type": h_type,
                    "edgeId": ce["id"],
                    "vertexIds": [v_u, v_v],
                    "x": round(mx, 4),
                    "z": round(mz, 4),
                    "tileX": round(tile_pt[0], 4),
                    "tileZ": round(tile_pt[2], 4),
                }
            )

        print(f"  Mode {mode_key}: {len(hexes)} hexes, {len(vertices)} vertices, {len(edges)} edges, {len(harbors)} harbors")
        board_data["modes"][mode_key] = {
            "layoutModel": f"assets/models/{glb_name}",
            "hexes": hexes,
            "vertices": vertices,
            "edges": edges,
            "harbors": harbors,
        }

    OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DATA_DIR / "board_slots.json").write_text(json.dumps(board_data, indent=2), encoding="utf-8")


def find_dir_insensitive(parent: Path, substring: str) -> Path:
    sub_n = unicodedata.normalize("NFC", substring).lower()
    for p in parent.iterdir():
        if p.is_dir() and sub_n in unicodedata.normalize("NFC", p.name).strip().lower():
            return p
    raise FileNotFoundError(f"Could not find directory matching *{substring}* in {parent}")


def _export_single_card_io(io_path: Path, out_glb: Path, max_tex_dim: int = 512) -> Tuple[float, float, float]:
    arch = LDrawArchive(io_path)
    buckets, textures = extract_triangles_from_lines(arch, arch.root_lines)
    bmin, bmax = compute_buckets_bounds(buckets)
    translate_buckets(
        buckets,
        -(bmin[0] + bmax[0]) / 2.0,
        -bmin[1],
        -(bmin[2] + bmax[2]) / 2.0,
    )
    export_glb(out_glb, buckets, textures, max_tex_dim=max_tex_dim, print_roughness=0.48)
    size = bmax - bmin
    return (round(float(size[0]), 4), round(float(size[1]), 4), round(float(size[2]), 4))


def build_cards_and_trays() -> None:
    print("Exporting game card & card tray GLBs...")
    cards_root = MODELS_DIR / "Game Cards"
    ohne_dir = cards_root / "Without Back"
    mit_dir = cards_root / "With Back"
    grosse_dir = cards_root / "Large Award Cards"
    ereignis_dir = cards_root / "Development Cards"
    ereignis_ohne = ereignis_dir / "Without Back"
    ereignis_mit = ereignis_dir / "With Back"

    out_cards = OUT_MODELS_DIR / "cards"
    out_cards.mkdir(parents=True, exist_ok=True)

    # 1. Card tray (3 slots)
    tray_io = cards_root / "Card Tray (3 Slots).io"
    tray_arch = LDrawArchive(tray_io)
    tray_buckets, tray_tex = extract_triangles_from_lines(tray_arch, tray_arch.root_lines)
    tbmin, tbmax = compute_buckets_bounds(tray_buckets)
    tcx = (tbmin[0] + tbmax[0]) / 2.0
    tcy = tbmin[1]
    tcz = (tbmin[2] + tbmax[2]) / 2.0
    translate_buckets(tray_buckets, -tcx, -tcy, -tcz)
    export_glb(OUT_MODELS_DIR / "card_tray.glb", tray_buckets, tray_tex)

    # Calibrate 3 tray slot pocket centers in tray-local Three.js space
    tray_slots = []
    for slot_idx, rl in enumerate([l for l in tray_arch.root_lines if l.startswith("1 ")]):
        gname = " ".join(rl.split()[14:])
        gpart = tray_arch.get_part(gname)
        assert gpart is not None
        floor_lines = [l for l in gpart.lines if l.startswith("1 ") and any(t in l.lower() for t in ("87079", "3068"))]
        tmp_arch = LDrawArchive(tray_io)
        tmp_arch.root_lines = [rl]
        tmp_arch.embedded[norm_key(gname)].lines = floor_lines
        fb, _ = extract_triangles_from_lines(tmp_arch, tmp_arch.root_lines)
        fbmin, fbmax = compute_buckets_bounds(fb)
        tray_slots.append(
            {
                "slotIndex": slot_idx,
                "x": round(float((fbmin[0] + fbmax[0]) / 2.0 - tcx), 4),
                "y": round(float(fbmax[1] - tcy), 4),
                "z": round(float((fbmin[2] + fbmax[2]) / 2.0 - tcz), 4),
            }
        )

    # 2. Card backs
    sizes: Dict[str, List[float]] = {}
    sizes["back_single"] = list(_export_single_card_io(cards_root / "Single Back.io", out_cards / "back_single.glb", 512))
    sizes["back_double"] = list(_export_single_card_io(cards_root / "Double Back (Two Question Marks).io", out_cards / "back_double.glb", 512))
    sizes["back_large"] = list(_export_single_card_io(grosse_dir / "Large Back.io", out_cards / "back_large.glb", 640))

    # 3. Resource cards & development cover
    for key, label in [
        ("holz", "Lumber"),
        ("lehm", "Brick"),
        ("schaf", "Wool"),
        ("weizen", "Grain"),
        ("erz", "Ore"),
        ("ereigniskarte", "Development Back Cover"),
    ]:
        sizes[f"res_{key}_thin"] = list(_export_single_card_io(ohne_dir / f"{label} without Back.io", out_cards / f"res_{key}_thin.glb", 512))
        sizes[f"res_{key}_thick"] = list(_export_single_card_io(mit_dir / f"{label} with Back.io", out_cards / f"res_{key}_thick.glb", 512))

    # 4. Specific development cards
    for key, label in [
        ("ritter", "Knight"),
        ("siegpunkt", "Victory Point"),
        ("strassenbau", "Road Building"),
        ("erfindung", "Year of Plenty"),
        ("monopol", "Monopoly"),
    ]:
        sizes[f"dev_{key}_thin"] = list(_export_single_card_io(ereignis_ohne / f"{label} without Back.io", out_cards / f"dev_{key}_thin.glb", 512))
        sizes[f"dev_{key}_thick"] = list(_export_single_card_io(ereignis_mit / f"{label} with Back.io", out_cards / f"dev_{key}_thick.glb", 512))

    # 5. Special award cards
    for key, label in [
        ("handelsroute", "Longest Road"),
        ("rittermacht", "Largest Army"),
    ]:
        sizes[f"award_{key}_thin"] = list(_export_single_card_io(grosse_dir / f"{label} without Back.io", out_cards / f"award_{key}_thin.glb", 640))
        sizes[f"award_{key}_thick"] = list(_export_single_card_io(grosse_dir / f"{label} with Back.io", out_cards / f"award_{key}_thick.glb", 640))

    OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)
    tray_size = tbmax - tbmin
    card_slots_meta = {
        "trayModel": "assets/models/card_tray.glb",
        "traySize": [round(float(tray_size[0]), 4), round(float(tray_size[1]), 4), round(float(tray_size[2]), 4)],
        "traySlots": tray_slots,
        "cardSizes": sizes,
    }
    (OUT_DATA_DIR / "card_slots.json").write_text(json.dumps(card_slots_meta, indent=2), encoding="utf-8")
    print(f"  Exported 1 card tray + {len(sizes)} card GLBs & card_slots.json!")


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--only-cards", action="store_true", help="Rebuild only card & card tray GLBs")
    parser.add_argument("--only-tokens", action="store_true", help="Rebuild only number token, robber & question GLBs")
    parser.add_argument("--only-seafarers", action="store_true", help="Export Seafarers water & Goldfluss hexes and update board_slots.json")
    parser.add_argument("--no-cards", action="store_true", help="Skip card & card tray GLBs")
    args = parser.parse_args()

    if args.only_tokens:
        build_tokens_and_robber()
        print("Number token GLBs rebuilt successfully!")
        return

    if args.only_seafarers:
        sf_anchors = build_seafarers_hexes()
        slots_path = OUT_DATA_DIR / "board_slots.json"
        if slots_path.exists():
            board_data = json.loads(slots_path.read_text(encoding="utf-8"))
            board_data.setdefault("tokenAnchors", {}).update(sf_anchors)
            slots_path.write_text(json.dumps(board_data, indent=2), encoding="utf-8")
            print("Updated board_slots.json tokenAnchors:", board_data["tokenAnchors"])
        return

    if not args.only_cards:
        token_anchors = build_hexes_and_anchors()
        build_tokens_and_robber()
        build_player_pieces()
        calibrate_and_export_layouts(token_anchors)
    if not args.no_cards:
        build_cards_and_trays()
    print("All GLB assets and calibration data generated successfully!")


if __name__ == "__main__":
    main()
