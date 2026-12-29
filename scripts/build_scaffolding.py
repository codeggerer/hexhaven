#!/usr/bin/env python3
"""Convert modular Scaffolding .io strips into compact instanced GLBs + scaffolding_meta.json."""

from __future__ import annotations

import json
import math
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

from build_assets import (
    OUT_DATA_DIR,
    OUT_MODELS_DIR,
    ROOT,
    SCALE,
    LDrawArchive,
    export_instanced_layout_glb,
    flip_road_bridge_plates_upright,
    norm_key,
)

SCAFF_SRC_DIR = ROOT / "3d-models-source" / "Scaffholding"
SCAFF_OUT_DIR = OUT_MODELS_DIR / "scaffolding"


def flatten_archive_to_leaf_lines(arch: LDrawArchive) -> List[str]:
    """Expand Studio submodels down to leaf .dat brick lines in root coordinates."""
    out: List[str] = []

    def walk(lines: List[str], parent_mat: np.ndarray, parent_color: int) -> None:
        for raw in lines:
            s = raw.strip()
            if not s.startswith("1 "):
                continue
            toks = s.split()
            c_code = int(toks[1])
            eff_color = parent_color if c_code == 16 else c_code
            px, py, pz = float(toks[2]), float(toks[3]), float(toks[4])
            r = [float(x) for x in toks[5:14]]
            local_mat = np.array(
                [
                    [r[0], r[1], r[2], px],
                    [r[3], r[4], r[5], py],
                    [r[6], r[7], r[8], pz],
                    [0.0, 0.0, 0.0, 1.0],
                ],
                dtype=np.float64,
            )
            world_mat = parent_mat @ local_mat
            part_name = " ".join(toks[14:])
            pk = norm_key(part_name)
            if pk in arch.embedded and not pk.endswith(".dat"):
                walk(arch.embedded[pk].lines, world_mat, eff_color)
            else:
                out.append(
                    f"1 {eff_color} "
                    f"{world_mat[0, 3]:.6f} {world_mat[1, 3]:.6f} {world_mat[2, 3]:.6f} "
                    f"{world_mat[0, 0]:.6f} {world_mat[0, 1]:.6f} {world_mat[0, 2]:.6f} "
                    f"{world_mat[1, 0]:.6f} {world_mat[1, 1]:.6f} {world_mat[1, 2]:.6f} "
                    f"{world_mat[2, 0]:.6f} {world_mat[2, 1]:.6f} {world_mat[2, 2]:.6f} "
                    f"{part_name}"
                )

    walk(arch.root_lines, np.eye(4, dtype=np.float64), 16)
    return out


def mirror_lines_z(lines: List[str]) -> List[str]:
    """Reflect all LDraw transforms across Z = 0 (Z -> -Z)."""
    mz = np.diag([1.0, 1.0, -1.0])
    out: List[str] = []
    for raw in lines:
        if not raw.startswith("1 "):
            out.append(raw)
            continue
        toks = raw.split()
        c_code = toks[1]
        px, py, pz = float(toks[2]), float(toks[3]), float(toks[4])
        r = np.array([[float(x) for x in toks[5:8]], [float(x) for x in toks[8:11]], [float(x) for x in toks[11:14]]])
        rm = mz @ r
        part_name = " ".join(toks[14:])
        out.append(
            f"1 {c_code} "
            f"{px:.6f} {py:.6f} {-pz:.6f} "
            f"{rm[0, 0]:.6f} {rm[0, 1]:.6f} {rm[0, 2]:.6f} "
            f"{rm[1, 0]:.6f} {rm[1, 1]:.6f} {rm[1, 2]:.6f} "
            f"{rm[2, 0]:.6f} {rm[2, 1]:.6f} {rm[2, 2]:.6f} "
            f"{part_name}"
        )
    return out


def synthesize_extended_end_strip(leaf_lines: List[str], is_start: bool) -> List[str]:
    """Extend A5 -> A6 (6->7) or 5E -> 6E (7->6) by splicing one periodic hex unit (10.4031 Three.js)."""
    STEP_THREE = 10.403125
    (lx, lz, _), _, _ = extract_left_right_node_stats(leaf_lines)

    def shift_line(line: str, dz_three: float) -> str:
        toks = line.split()
        toks[4] = f"{float(toks[4]) - dz_three / SCALE:.6f}"
        return " ".join(toks)

    out: List[str] = []
    for line in leaf_lines:
        if not line.startswith("1 "):
            out.append(line)
            continue
        toks = line.split()
        c_code = int(toks[1])
        zt = -(float(toks[4]) - lz) * SCALE
        if c_code in (0, 71, 72):
            if zt < -7.5:
                out.append(line)
            elif zt < 2.903:
                out.append(line)
                out.append(shift_line(line, STEP_THREE))
            else:
                out.append(shift_line(line, STEP_THREE))
        else:
            a = abs(float(toks[5]))
            is_diag = not (a > 0.99 or a < 0.01)
            if is_diag:
                out.append(line if zt < 0 else shift_line(line, STEP_THREE))
            elif is_start:
                if zt < 1.9:
                    out.append(line)
                elif zt < 12.3:
                    out.append(line)
                    out.append(shift_line(line, STEP_THREE))
                else:
                    out.append(shift_line(line, STEP_THREE))
            else:
                if zt < -12.3:
                    out.append(line)
                elif zt < -1.9:
                    out.append(line)
                    out.append(shift_line(line, STEP_THREE))
                else:
                    out.append(shift_line(line, STEP_THREE))
    return out


def extract_left_right_node_stats(leaf_lines: List[str]) -> Tuple[Tuple[float, float, int], Tuple[float, float, int], Tuple[float, float, float, float]]:
    """Return (leftAvgX, leftAvgZ, leftCount), (rightAvgX, rightAvgZ, rightCount), and LDraw XZ bounds."""
    nodes: List[Tuple[float, float]] = []
    xs_all: List[float] = []
    zs_all: List[float] = []
    for line in leaf_lines:
        if not line.startswith("1 "):
            continue
        toks = line.split()
        lx, lz = float(toks[2]), float(toks[4])
        xs_all.append(lx)
        zs_all.append(lz)
        if norm_key(" ".join(toks[14:])) == "2723.dat":
            nodes.append((lx, lz))
    assert nodes, "No 2723.dat vertex nodes found in strip"
    mid_x = (min(p[0] for p in nodes) + max(p[0] for p in nodes)) * 0.5
    left = [p for p in nodes if p[0] < mid_x]
    right = [p for p in nodes if p[0] >= mid_x]
    assert left and right, f"Missing left/right node columns: left={len(left)} right={len(right)}"
    l_avg = (sum(p[0] for p in left) / len(left), sum(p[1] for p in left) / len(left), len(left))
    r_avg = (sum(p[0] for p in right) / len(right), sum(p[1] for p in right) / len(right), len(right))
    bounds = (min(xs_all), max(xs_all), min(zs_all), max(zs_all))
    return l_avg, r_avg, bounds


def extract_wing_and_harbor_meta(
    vlines: List[str],
    lx: float,
    lz: float,
    is_start_piece: bool,
) -> Tuple[Optional[dict], List[dict], List[dict]]:
    """Extract wing 6541 connector endpoints, 1x2 harbor anchors, and corner 15092 slots in Three.js strip space."""
    nodes_three: List[Tuple[float, float]] = []
    c6541_three: List[Tuple[float, float, float, float, float]] = []
    c32140_three: List[Tuple[float, float]] = []
    tiles24_three: List[Tuple[float, float]] = []
    candidates_3023: List[Tuple[float, float, float, float, float]] = []

    for line in vlines:
        if not line.startswith("1 "):
            continue
        toks = line.split()
        if len(toks) < 15:
            continue
        col = toks[1]
        tx = (float(toks[2]) - lx) * SCALE
        ty = -float(toks[3]) * SCALE
        tz = -(float(toks[4]) - lz) * SCALE
        part = norm_key(" ".join(toks[14:]))

        if part == "2723.dat":
            nodes_three.append((tx, tz))
        elif part == "32140.dat":
            c32140_three.append((tx, tz))
        elif part == "6541.dat":
            # Check if rotated +-30 deg (diagonal wing connector, not vertical inner connector)
            a, _, c = float(toks[5]), float(toks[6]), float(toks[7])
            if abs(abs(a) - 0.5) < 0.12 and abs(abs(c) - 0.866) < 0.12:
                c6541_three.append((tx, ty, tz, a, c))
        elif col == "43" and abs(ty - 2.4) < 0.08 and part in ("2431.dat", "63864.dat", "3069b.dat", "3070b.dat"):
            tiles24_three.append((tx, tz))
        elif col == "1" and part == "3023b.dat" and (abs(ty - 2.4) < 0.08 or abs(ty - 2.0) < 0.08):
            # First column of LDraw rotation matrix gives local X-axis of 3023b (length-2 stud axis).
            # In Three.js (x -> +x, z -> -z): local X maps to (a, -g).
            a = float(toks[5])
            g = float(toks[11])
            candidates_3023.append((tx, ty, tz, a, -g))

    if not nodes_three:
        return None, []

    cx = sum(p[0] for p in nodes_three) / len(nodes_three)
    cz = sum(p[1] for p in nodes_three) / len(nodes_three)

    # Wing connectors: north (min tz < 0) and south (max tz > 0)
    wing_connectors = None
    if len(c6541_three) >= 2:
        c6541_three.sort(key=lambda p: p[2])
        north = c6541_three[0]
        south = c6541_three[-1]
        if is_start_piece:
            # A* north wing goes (+cos30, -sin30) => rotY = +30 deg; south wing goes (+cos30, +sin30) => rotY = -30 deg
            n_rot, s_rot = math.pi / 6.0, -math.pi / 6.0
        else:
            # *E north wing goes (-cos30, -sin30) => rotY = +150 deg; south wing goes (-cos30, +sin30) => rotY = -150 deg
            n_rot, s_rot = 5.0 * math.pi / 6.0, -5.0 * math.pi / 6.0
        wing_connectors = {
            "north": {"x": round(north[0], 4), "y": 0.0, "z": round(north[2], 4), "rotY": round(n_rot, 6), "side": "left" if is_start_piece else "right"},
            "south": {"x": round(south[0], 4), "y": 0.0, "z": round(south[2], 4), "rotY": round(s_rot, 6), "side": "right" if is_start_piece else "left"},
        }

    # Filter 1x2 harbor markers: sit centered in gaps between Y=2.40 tiles (2.5 <= d_tile <= 3.7), deduplicated by (tx, tz)
    dedup: List[Tuple[float, float, float, float, float]] = []
    for cand in sorted(candidates_3023, key=lambda p: -p[1]):  # prefer ty=2.4 over 2.0
        tx, ty, tz, tax, taz = cand
        if not tiles24_three:
            continue
        min_d = min(math.hypot(tx - x2, tz - z2) for x2, z2 in tiles24_three)
        if not (2.5 <= min_d <= 3.75):
            continue
        if any(math.hypot(tx - dx, tz - dz) < 0.35 for dx, _, dz, _, _ in dedup):
            continue
        dedup.append(cand)

    harbor_anchors: List[dict] = []
    for tx, ty, tz, tax, taz in sorted(dedup, key=lambda p: (round(p[2], 2), round(p[0], 2))):
        tlen = math.hypot(tax, taz) or 1.0
        utx, utz = tax / tlen, taz / tlen
        # Perpendicular candidates: (-utz, utx) and (utz, -utx)
        n1x, n1z = -utz, utx
        n2x, n2z = utz, -utx
        # Choose normal pointing inward toward node centroid (cx, cz)
        if (cx - tx) * n1x + (cz - tz) * n1z >= (cx - tx) * n2x + (cz - tz) * n2z:
            ix, iz = n1x, n1z
        else:
            ix, iz = n2x, n2z
        # Classify edge for harbor alternation / placement ordering
        if abs(ix) > 0.85:
            edge = "straight"
        elif iz > 0.0:
            edge = "north"
        else:
            edge = "south"
        harbor_anchors.append(
            {
                "x": round(tx, 4),
                "y": 2.4,
                "z": round(tz, 4),
                "inwardX": round(ix, 6),
                "inwardZ": round(iz, 6),
                "edge": edge,
            }
        )

    corner_slots: List[dict] = []
    if len(c32140_three) >= 2:
        c32140_three.sort(key=lambda p: p[1])
        c30, s30 = math.cos(math.pi / 6.0), 0.5
        sx = 1.0 if is_start_piece else -1.0
        for label, (ex, ez), sz in [("north", c32140_three[0], 1.0), ("south", c32140_three[-1], -1.0)]:
            ix = sx * c30
            iz = sz * s30
            corner_slots.append(
                {
                    "edge": label,
                    "x": round(ex + 1.5 * ix, 4),
                    "y": 0.0,
                    "z": round(ez + 1.5 * iz, 4),
                    "rotY": round(math.atan2(-ix, -iz), 6),
                }
            )

    return wing_connectors, harbor_anchors, corner_slots


def extract_border_piece_meta(vlines: List[str], stem: str) -> Tuple[float, float, dict]:
    """Anchor border extension or end cap on its outer entry 87087.dat brick."""
    c87087: List[Tuple[float, float]] = []
    c6541: List[Tuple[float, float]] = []
    tiles24: List[Tuple[float, float]] = []
    cands3023: List[Tuple[float, float, float]] = []
    xs_all: List[float] = []
    zs_all: List[float] = []

    for line in vlines:
        if not line.startswith("1 "):
            continue
        toks = line.split()
        if len(toks) < 15:
            continue
        col = toks[1]
        lx, ly, lz = float(toks[2]), float(toks[3]), float(toks[4])
        xs_all.append(lx)
        zs_all.append(lz)
        part = norm_key(" ".join(toks[14:]))
        if part == "87087.dat":
            c87087.append((lx, lz))
        elif part == "6541.dat":
            c6541.append((lx, lz))
        elif col == "43" and abs(-ly * SCALE - 2.4) < 0.08 and part in ("2431.dat", "63864.dat", "3069b.dat"):
            tiles24.append((lx, lz))
        elif col == "1" and part == "3023b.dat" and (abs(-ly * SCALE - 2.4) < 0.08 or abs(-ly * SCALE - 2.0) < 0.08):
            cands3023.append((lx, -ly * SCALE, lz))

    assert c87087, f"Missing 87087.dat in border piece {stem}"
    ax, az = min(c87087, key=lambda p: p[0])

    step_length = 0.0
    if c6541:
        ex, _ = max(c6541, key=lambda p: p[0])
        step_length = round((ex - ax) * SCALE + 1.0, 5)

    harbor_anchors: List[dict] = []
    is_end = stem.endswith("End")
    if not is_end and tiles24:
        is_left = "Left" in stem
        # Outer 87087 is at Z_three < 0 for *Left (so inward is +Z_three), Z_three > 0 for *Right (inward is -Z_three)
        iz = 1.0 if is_left else -1.0
        for lx, ty, lz in sorted(cands3023, key=lambda p: -p[1]):
            tx = (lx - ax) * SCALE
            tz = -(lz - az) * SCALE
            # Must be on the inner side (same sign as iz from 87087) and inside the tile gap
            if tz * iz <= 1.0:
                continue
            min_d = min(math.hypot((lx - x2) * SCALE, (lz - z2) * SCALE) for x2, z2 in tiles24)
            if 2.5 <= min_d <= 3.75 and not any(abs(tx - h["x"]) < 0.35 for h in harbor_anchors):
                harbor_anchors.append(
                    {
                        "x": round(tx, 4),
                        "y": 2.4,
                        "z": round(tz, 4),
                        "inwardX": 0.0,
                        "inwardZ": iz,
                    }
                )

    info = {
        "stepLength": step_length,
        "harborAnchors": harbor_anchors,
        "bounds": {
            "minX": round((min(xs_all) - ax) * SCALE, 3),
            "maxX": round((max(xs_all) - ax) * SCALE, 3),
            "minZ": round(-(max(zs_all) - az) * SCALE, 3),
            "maxZ": round(-(min(zs_all) - az) * SCALE, 3),
        },
    }
    return ax, az, info


def extract_haven_anchor(vlines: List[str], stem: str) -> Tuple[float, float, dict]:
    """Find anchor (ax, az) in LDraw units for harbor or corner piece."""
    xs_all: List[float] = []
    zs_all: List[float] = []
    c15092: Optional[Tuple[float, float]] = None

    for line in vlines:
        if not line.startswith("1 "):
            continue
        toks = line.split()
        if len(toks) < 15:
            continue
        lx, lz = float(toks[2]), float(toks[4])
        xs_all.append(lx)
        zs_all.append(lz)
        part = norm_key(" ".join(toks[14:]))
        if part == "15092.dat":
            c15092 = (lx, lz)

    if stem.startswith("Corner"):
        assert c15092 is not None, f"Missing 15092.dat in corner {stem}"
        ax, az = c15092
    else:
        ax, az = 0.0, 0.0

    bounds = {
        "minX": round((min(xs_all) - ax) * SCALE, 3),
        "maxX": round((max(xs_all) - ax) * SCALE, 3),
        "minZ": round(-(max(zs_all) - az) * SCALE, 3),
        "maxZ": round(-(min(zs_all) - az) * SCALE, 3),
    }
    return ax, az, bounds


def main() -> None:
    if not SCAFF_SRC_DIR.exists():
        raise FileNotFoundError(f"Missing scaffolding directory: {SCAFF_SRC_DIR}")

    borders_out_dir = SCAFF_OUT_DIR / "borders"
    havens_out_dir = SCAFF_OUT_DIR / "havens"
    SCAFF_OUT_DIR.mkdir(parents=True, exist_ok=True)
    borders_out_dir.mkdir(parents=True, exist_ok=True)
    havens_out_dir.mkdir(parents=True, exist_ok=True)
    OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)

    strips_meta: Dict[str, dict] = {}
    borders_meta: Dict[str, dict] = {}
    havens_meta: Dict[str, dict] = {}

    io_files = sorted(SCAFF_SRC_DIR.glob("*.io"))
    border_names = {
        *(f"{n}Left" for n in range(3, 9)),
        *(f"{n}Right" for n in range(3, 9)),
        "LeftEnd",
        "RightEnd",
    }
    skip_names = {"LeftExtension3-8", "RightExtensions3-8"}

    for io_path in io_files:
        key = io_path.stem
        if key in skip_names:
            continue
        arch = LDrawArchive(io_path)
        leaf_lines = flip_road_bridge_plates_upright(flatten_archive_to_leaf_lines(arch))

        if key in border_names:
            ax, az, binfo = extract_border_piece_meta(leaf_lines, key)
            glb_name = f"{key}.glb"
            export_instanced_layout_glb(borders_out_dir / glb_name, arch, leaf_lines, ax, az)
            binfo["model"] = f"assets/models/scaffolding/borders/{glb_name}"
            borders_meta[key] = binfo
            print(f"Exported border {key:10s}: step={binfo['stepLength']}, anchors={len(binfo['harborAnchors'])}")
            continue

        variants: List[Tuple[str, List[str]]] = [(key, leaf_lines)]
        if key in ("77", "88", "99"):
            variants.append((f"{key}_flip", mirror_lines_z(leaf_lines)))
        elif key == "A5":
            variants.append(("A6", synthesize_extended_end_strip(leaf_lines, is_start=True)))
        elif key == "5E":
            variants.append(("6E", synthesize_extended_end_strip(leaf_lines, is_start=False)))

        for vkey, vlines in variants:
            (lx, lz, l_cnt), (rx, rz, r_cnt), (min_x, max_x, min_z, max_z) = extract_left_right_node_stats(vlines)
            glb_name = f"{vkey}.glb"
            export_instanced_layout_glb(
                SCAFF_OUT_DIR / glb_name,
                arch,
                vlines,
                lx,
                lz,
            )
            # Three.js coordinates relative to left anchor (0, 0, 0):
            # tx = (x - lx) * SCALE, tz = -(z - lz) * SCALE
            next_dx = round(((rx - lx) + 120.0) * SCALE, 5)
            next_dz = round(-(rz - lz) * SCALE, 5)
            hex_slots: List[dict] = []
            if not vkey.endswith("E"):
                right_z = sorted(
                    -(float(line.split()[4]) - lz) * SCALE
                    for line in vlines
                    if line.startswith("1 ")
                    and norm_key(" ".join(line.split()[14:])) == "2723.dat"
                    and (float(line.split()[2]) - lx) * SCALE > 1.5
                )
                for idx in range(len(right_z) - 1):
                    hex_slots.append(
                        {
                            "x": 6.0,
                            "y": 0.0,
                            "z": round((right_z[idx] + right_z[idx + 1]) * 0.5, 4),
                        }
                    )
            entry = {
                "model": f"assets/models/scaffolding/{glb_name}",
                "leftCount": l_cnt,
                "rightCount": r_cnt,
                "nextOffset": [next_dx, 0.0, next_dz],
                "hexSlots": hex_slots,
                "bounds": {
                    "minX": round((min_x - lx) * SCALE, 3),
                    "maxX": round((max_x - lx) * SCALE, 3),
                    "minZ": round(-(max_z - lz) * SCALE, 3),
                    "maxZ": round(-(min_z - lz) * SCALE, 3),
                },
            }
            if vkey.startswith("A") or vkey.endswith("E"):
                wing_conn, h_anchors, c_slots = extract_wing_and_harbor_meta(vlines, lx, lz, is_start_piece=vkey.startswith("A"))
                if wing_conn:
                    entry["wingConnectors"] = wing_conn
                if h_anchors:
                    entry["harborAnchors"] = h_anchors
                if c_slots:
                    entry["cornerSlots"] = c_slots
                print(
                    f"Exported {vkey:8s}: nodes {l_cnt}->{r_cnt}, nextOffset=({next_dx:.3f}, {next_dz:.3f}), harborAnchors={len(h_anchors)}, corners={len(c_slots)}"
                )
            else:
                print(f"Exported {vkey:8s}: nodes {l_cnt}->{r_cnt}, nextOffset=({next_dx:.3f}, {next_dz:.3f})")
            strips_meta[vkey] = entry

    havens_src_dir = SCAFF_SRC_DIR / "Havens"
    if havens_src_dir.exists():
        haven_key_aliases = {
            "ClayhavenRight": "ClayHavenRight",
            "Wheat Haven Middle": "WheatHavenMiddle",
        }
        skip_haven_stems = {"AllHavens", "Watr Hexagon Example with MiddleHaven"}
        for io_path in sorted(havens_src_dir.glob("*.io")):
            stem = io_path.stem
            if stem in skip_haven_stems:
                continue
            hkey = haven_key_aliases.get(stem, stem)
            arch = LDrawArchive(io_path)
            leaf_lines = flip_road_bridge_plates_upright(flatten_archive_to_leaf_lines(arch))
            ax, az, bounds = extract_haven_anchor(leaf_lines, hkey)
            glb_name = f"{hkey}.glb"
            export_instanced_layout_glb(havens_out_dir / glb_name, arch, leaf_lines, ax, az)
            havens_meta[hkey] = {
                "model": f"assets/models/scaffolding/havens/{glb_name}",
                "bounds": bounds,
            }
            print(f"Exported haven  {hkey:20s}")

    meta = {
        "version": int(time.time()),
        "scale": SCALE,
        "strips": strips_meta,
        "borders": borders_meta,
        "havens": havens_meta,
    }
    (OUT_DATA_DIR / "scaffolding_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"Done! Exported {len(strips_meta)} strips, {len(borders_meta)} borders, {len(havens_meta)} havens")


if __name__ == "__main__":
    main()
