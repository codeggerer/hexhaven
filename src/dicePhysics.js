/* ============================================================================
   Hexhaven — Realistische 2W6-Würfelphysik, Lederbecher & Holzbrett-Renderer
   ============================================================================ */
// Adaptiert vom 240-Hz-PGS Rigid-Body-Solver für 2 Spiel-Würfel (Rot & Gelb).
  // --- Physical Constants ---------------------------------------------------
  const H = 0.33;            // half-extent of one wooden die
  const BEVEL = 0.072;       // rounded bevel radius
  const C_CORE = H - BEVEL;  // 0.258 inner box half-extent
  const INV_M = 1.0;
  const INV_I = 1.0 / ((2 / 3) * H * H);
  const GRAVITY = -32.0;

  const R_FELT = 3.55;       // green felt floor radius
  const R_RIM_OUT = 4.22;    // outer turned wood rim radius
  const H_RIM = 0.74;        // turned wooden tray height

  const R_CUP_TOP = 1.62;    // cup inner radius (roomy enough for 5 dice to settle & tumble freely)
  const R_CUP_BOT = 1.38;    // cup bottom outer radius
  const H_CUP = 2.25;        // cup height (framed cleanly inside canvas)

  const HOLD_Y = -5.12;      // centered front held-dice row with clean gap below wooden rim & bottom margin
  const HOLD_SPACING = 1.12; // airy horizontal spacing in held-dice row (zero ring overlap)

  const DT = 1 / 240;

  // Standard Western / Kniffel die mapping (opposite faces sum to 7)
  // +Z: 1, -Z: 6, +Y: 2, -Y: 5, +X: 3, -X: 4
  const FACE_DEFS = [
    { val: 1, n: [ 0,  0,  1], u: [ 1,  0,  0], v: [ 0,  1,  0] },
    { val: 6, n: [ 0,  0, -1], u: [ 1,  0,  0], v: [ 0, -1,  0] },
    { val: 2, n: [ 0,  1,  0], u: [ 1,  0,  0], v: [ 0,  0, -1] },
    { val: 5, n: [ 0, -1,  0], u: [ 1,  0,  0], v: [ 0,  0,  1] },
    { val: 3, n: [ 1,  0,  0], u: [ 0,  1,  0], v: [ 0,  0,  1] },
    { val: 4, n: [-1,  0,  0], u: [ 0, -1,  0], v: [ 0,  0,  1] },
  ];

  const PIP_LAYOUTS = {
    1: [[0, 0]],
    2: [[-0.54, 0.54], [0.54, -0.54]],
    3: [[-0.56, 0.56], [0, 0], [0.56, -0.56]],
    4: [[-0.54, 0.54], [0.54, 0.54], [-0.54, -0.54], [0.54, -0.54]],
    5: [[-0.56, 0.56], [0.56, 0.56], [0, 0], [-0.56, -0.56], [0.56, -0.56]],
    6: [[-0.54, 0.58], [0.54, 0.58], [-0.54, 0], [0.54, 0], [-0.54, -0.58], [0.54, -0.58]],
  };

  const CORNERS = [
    [-1, -1, -1], [ 1, -1, -1], [-1,  1, -1], [ 1,  1, -1],
    [-1, -1,  1], [ 1, -1,  1], [-1,  1,  1], [ 1,  1,  1],
  ];

  // --- Vector & Quaternion Math ---------------------------------------------
  function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  function cross(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  }

  function norm3(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  function qNorm(q) {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  }

  function qMul(a, b) {
    return [
      a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
      a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
      a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
      a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
    ];
  }

  function qConj(q) {
    return [q[0], -q[1], -q[2], -q[3]];
  }

  function createSeededRng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function qRandom(rng = Math.random) {
    const u1 = rng();
    const u2 = rng() * 2 * Math.PI;
    const u3 = rng() * 2 * Math.PI;
    const s1 = Math.sqrt(1 - u1);
    const s2 = Math.sqrt(u1);
    return [
      s1 * Math.sin(u2),
      s1 * Math.cos(u2),
      s2 * Math.sin(u3),
      s2 * Math.cos(u3),
    ];
  }

  function qFromAxisAngle(ax, ay, az, angle) {
    const ha = angle * 0.5;
    const s = Math.sin(ha);
    const l = Math.hypot(ax, ay, az) || 1;
    return [Math.cos(ha), (ax / l) * s, (ay / l) * s, (az / l) * s];
  }

  function qSlerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    let bx = b[0], by = b[1], bz = b[2], bw = b[3];
    if (d < 0) {
      d = -d; bx = -bx; by = -by; bz = -bz; bw = -bw;
    }
    if (d > 0.9995) {
      return qNorm([
        a[0] + (bx - a[0]) * t,
        a[1] + (by - a[1]) * t,
        a[2] + (bz - a[2]) * t,
        a[3] + (bw - a[3]) * t,
      ]);
    }
    const theta0 = Math.acos(d);
    const theta = theta0 * t;
    const s0 = Math.cos(theta) - d * Math.sin(theta) / Math.sin(theta0);
    const s1 = Math.sin(theta) / Math.sin(theta0);
    return qNorm([
      s0 * a[0] + s1 * bx,
      s0 * a[1] + s1 * by,
      s0 * a[2] + s1 * bz,
      s0 * a[3] + s1 * bw,
    ]);
  }

  function qIntegrate(q, w, dt) {
    const mag = Math.hypot(w[0], w[1], w[2]);
    if (mag < 1e-8) return q;
    const dq = qFromAxisAngle(w[0], w[1], w[2], mag * dt);
    return qNorm(qMul(dq, q));
  }

  function qDiffAngVel(qPrev, qCurr, dt) {
    const dq = qMul(qCurr, qConj(qPrev));
    const w = dq[0] < 0 ? -dq[0] : dq[0];
    const vx = dq[0] < 0 ? -dq[1] : dq[1];
    const vy = dq[0] < 0 ? -dq[2] : dq[2];
    const vz = dq[0] < 0 ? -dq[3] : dq[3];
    const mag = Math.hypot(vx, vy, vz);
    if (mag < 1e-9) return [0, 0, 0];
    const ang = 2 * Math.atan2(mag, w);
    const scale = ang / (mag * dt);
    return [vx * scale, vy * scale, vz * scale];
  }

  function qRotate(q, v) {
    const qw = q[0], qx = q[1], qy = q[2], qz = q[3];
    const vx = v[0], vy = v[1], vz = v[2];
    const tx = 2 * (qy * vz - qz * vy);
    const ty = 2 * (qz * vx - qx * vz);
    const tz = 2 * (qx * vy - qy * vx);
    return [
      vx + qw * tx + (qy * tz - qz * ty),
      vy + qw * ty + (qz * tx - qx * tz),
      vz + qw * tz + (qx * ty - qy * tx),
    ];
  }

  function qRotateInv(q, v) {
    return qRotate(qConj(q), v);
  }

  function getTopFace(q) {
    let bestVal = 1;
    let bestDot = -2;
    for (const f of FACE_DEFS) {
      const wn = qRotate(q, f.n);
      if (wn[2] > bestDot) {
        bestDot = wn[2];
        bestVal = f.val;
      }
    }
    return { val: bestVal, dot: bestDot };
  }

  // Quaternion placing a specific value (1..6) face-up with desired yaw
  function qForFaceAndYaw(val, yaw) {
    let baseQ = [1, 0, 0, 0];
    if (val === 6) baseQ = qFromAxisAngle(1, 0, 0, Math.PI);
    else if (val === 2) baseQ = qFromAxisAngle(1, 0, 0, Math.PI / 2);
    else if (val === 5) baseQ = qFromAxisAngle(1, 0, 0, -Math.PI / 2);
    else if (val === 3) baseQ = qFromAxisAngle(0, 1, 0, -Math.PI / 2);
    else if (val === 4) baseQ = qFromAxisAngle(0, 1, 0, Math.PI / 2);
    const yawQ = qFromAxisAngle(0, 0, 1, yaw);
    return qNorm(qMul(yawQ, baseQ));
  }

  // --- Collision Detection & Unified PGS Rigid-Body Solver ------------------
  function collectPairContact(a, b, contacts, rest, mu) {
    const dx = b.pos[0] - a.pos[0];
    const dy = b.pos[1] - a.pos[1];
    const dz = b.pos[2] - a.pos[2];
    const distSq = dx * dx + dy * dy + dz * dz;
    const maxR = H * Math.SQRT2 * 2 + 0.04;
    if (distSq > maxR * maxR) return;

    let maxPen = 0;
    let bestNormal = null; // A -> B
    let bestContact = null;

    function checkCorners(src, dst, sign) {
      for (const c of CORNERS) {
        const wp = qRotate(src.q, [c[0] * C_CORE, c[1] * C_CORE, c[2] * C_CORE]);
        wp[0] += src.pos[0]; wp[1] += src.pos[1]; wp[2] += src.pos[2];
        const pl = qRotateInv(dst.q, [wp[0] - dst.pos[0], wp[1] - dst.pos[1], wp[2] - dst.pos[2]]);
        const cx = Math.max(-C_CORE, Math.min(C_CORE, pl[0]));
        const cy = Math.max(-C_CORE, Math.min(C_CORE, pl[1]));
        const cz = Math.max(-C_CORE, Math.min(C_CORE, pl[2]));
        const vx = pl[0] - cx, vy = pl[1] - cy, vz = pl[2] - cz;
        const dCore = Math.hypot(vx, vy, vz);
        const minGap = 2 * BEVEL;
        if (dCore > 1e-6 && dCore < minGap) {
          const pen = minGap - dCore;
          if (pen > maxPen) {
            maxPen = pen;
            const nDstLocal = [vx / dCore, vy / dCore, vz / dCore];
            const nw = qRotate(dst.q, nDstLocal);
            bestNormal = sign > 0 ? [-nw[0], -nw[1], -nw[2]] : nw;
            const cp = qRotate(dst.q, [
              cx + nDstLocal[0] * BEVEL,
              cy + nDstLocal[1] * BEVEL,
              cz + nDstLocal[2] * BEVEL,
            ]);
            bestContact = [dst.pos[0] + cp[0], dst.pos[1] + cp[1], dst.pos[2] + cp[2]];
          }
        } else if (dCore <= 1e-6) {
          const dxF = C_CORE - Math.abs(pl[0]);
          const dyF = C_CORE - Math.abs(pl[1]);
          const dzF = C_CORE - Math.abs(pl[2]);
          let nl, penIn;
          if (dxF <= dyF && dxF <= dzF) { nl = [pl[0] >= 0 ? 1 : -1, 0, 0]; penIn = dxF + 2 * BEVEL; }
          else if (dyF <= dzF) { nl = [0, pl[1] >= 0 ? 1 : -1, 0]; penIn = dyF + 2 * BEVEL; }
          else { nl = [0, 0, pl[2] >= 0 ? 1 : -1]; penIn = dzF + 2 * BEVEL; }
          if (penIn > maxPen) {
            maxPen = penIn;
            const nw = qRotate(dst.q, nl);
            bestNormal = sign > 0 ? [-nw[0], -nw[1], -nw[2]] : nw;
            bestContact = [0.5 * (wp[0] + dst.pos[0]), 0.5 * (wp[1] + dst.pos[1]), 0.5 * (wp[2] + dst.pos[2])];
          }
        }
      }
    }

    checkCorners(a, b, 1);
    checkCorners(b, a, -1);

    const dist = Math.sqrt(distSq) || 1e-6;
    const minSph = 2.0 * H;
    if (dist < minSph && (minSph - dist > maxPen || !bestNormal)) {
      maxPen = minSph - dist;
      bestNormal = [dx / dist, dy / dist, dz / dist];
      bestContact = [a.pos[0] + dx * 0.5, a.pos[1] + dy * 0.5, a.pos[2] + dz * 0.5];
    }

    if (bestNormal && maxPen > 0) {
      if (maxPen > 0.02) {
        const hard = (maxPen - 0.02) * 0.5;
        a.pos[0] -= bestNormal[0] * hard; a.pos[1] -= bestNormal[1] * hard; a.pos[2] -= bestNormal[2] * hard;
        b.pos[0] += bestNormal[0] * hard; b.pos[1] += bestNormal[1] * hard; b.pos[2] += bestNormal[2] * hard;
      }
      contacts.push({
        a, b, p: bestContact, n: bestNormal, pen: Math.min(maxPen, 0.02),
        rest, mu, surfVel: [0, 0, 0], kind: 'die',
      });
    }
  }

  function solveContactsPGS(contacts, iters, onImpact) {
    if (!contacts.length) return;
    for (const c of contacts) {
      c.ra = [c.p[0] - c.a.pos[0], c.p[1] - c.a.pos[1], c.p[2] - c.a.pos[2]];
      const wa = cross(c.a.angVel, c.ra);
      if (c.b) {
        c.rb = [c.p[0] - c.b.pos[0], c.p[1] - c.b.pos[1], c.p[2] - c.b.pos[2]];
        const wb = cross(c.b.angVel, c.rb);
        const vRel = [
          (c.b.vel[0] + wb[0]) - (c.a.vel[0] + wa[0]),
          (c.b.vel[1] + wb[1]) - (c.a.vel[1] + wa[1]),
          (c.b.vel[2] + wb[2]) - (c.a.vel[2] + wa[2]),
        ];
        c.vn0 = dot(vRel, c.n);
        c.targetVn = c.vn0 < -0.65 ? -c.rest * c.vn0 : 0.0;
        const rna = cross(c.ra, c.n);
        const rnb = cross(c.rb, c.n);
        c.effM = 1 / (2 * INV_M + (dot(rna, rna) + dot(rnb, rnb)) * INV_I);
      } else {
        const vRel = [
          c.a.vel[0] + wa[0] - c.surfVel[0],
          c.a.vel[1] + wa[1] - c.surfVel[1],
          c.a.vel[2] + wa[2] - c.surfVel[2],
        ];
        c.vn0 = dot(vRel, c.n);
        c.targetVn = c.vn0 < -0.65 ? -c.rest * c.vn0 : 0.0;
        const rna = cross(c.ra, c.n);
        c.effM = 1 / (INV_M + dot(rna, rna) * INV_I);
      }

      const up = Math.abs(c.n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const t1 = cross(up, c.n);
      const l1 = Math.hypot(t1[0], t1[1], t1[2]) || 1;
      c.t1 = [t1[0] / l1, t1[1] / l1, t1[2] / l1];
      c.t2 = cross(c.n, c.t1);

      const rt1a = cross(c.ra, c.t1);
      const rt2a = cross(c.ra, c.t2);
      if (c.b) {
        const rt1b = cross(c.rb, c.t1);
        const rt2b = cross(c.rb, c.t2);
        c.effT1 = 1 / (2 * INV_M + (dot(rt1a, rt1a) + dot(rt1b, rt1b)) * INV_I);
        c.effT2 = 1 / (2 * INV_M + (dot(rt2a, rt2a) + dot(rt2b, rt2b)) * INV_I);
      } else {
        c.effT1 = 1 / (INV_M + dot(rt1a, rt1a) * INV_I);
        c.effT2 = 1 / (INV_M + dot(rt2a, rt2a) * INV_I);
      }
      c.jn = 0; c.jt1 = 0; c.jt2 = 0;
    }

    for (let it = 0; it < iters; it++) {
      for (const c of contacts) {
        const a = c.a, b = c.b;
        const wa = cross(a.angVel, c.ra);
        let vRel;
        if (b) {
          const wb = cross(b.angVel, c.rb);
          vRel = [
            (b.vel[0] + wb[0]) - (a.vel[0] + wa[0]),
            (b.vel[1] + wb[1]) - (a.vel[1] + wa[1]),
            (b.vel[2] + wb[2]) - (a.vel[2] + wa[2]),
          ];
        } else {
          vRel = [
            a.vel[0] + wa[0] - c.surfVel[0],
            a.vel[1] + wa[1] - c.surfVel[1],
            a.vel[2] + wa[2] - c.surfVel[2],
          ];
        }
        const vn = dot(vRel, c.n);
        let djn = (c.targetVn - vn) * c.effM;
        const oldJn = c.jn;
        c.jn = Math.max(0, oldJn + djn);
        djn = c.jn - oldJn;
        if (djn !== 0) {
          const jx = c.n[0] * djn, jy = c.n[1] * djn, jz = c.n[2] * djn;
          if (b) {
            a.vel[0] -= jx * INV_M; a.vel[1] -= jy * INV_M; a.vel[2] -= jz * INV_M;
            b.vel[0] += jx * INV_M; b.vel[1] += jy * INV_M; b.vel[2] += jz * INV_M;
            const ta = cross(c.ra, [-jx, -jy, -jz]);
            const tb = cross(c.rb, [jx, jy, jz]);
            a.angVel[0] += ta[0] * INV_I; a.angVel[1] += ta[1] * INV_I; a.angVel[2] += ta[2] * INV_I;
            b.angVel[0] += tb[0] * INV_I; b.angVel[1] += tb[1] * INV_I; b.angVel[2] += tb[2] * INV_I;
          } else {
            a.vel[0] += jx * INV_M; a.vel[1] += jy * INV_M; a.vel[2] += jz * INV_M;
            const ta = cross(c.ra, [jx, jy, jz]);
            a.angVel[0] += ta[0] * INV_I; a.angVel[1] += ta[1] * INV_I; a.angVel[2] += ta[2] * INV_I;
          }
        }

        const wa2 = cross(a.angVel, c.ra);
        let vRel2;
        if (b) {
          const wb2 = cross(b.angVel, c.rb);
          vRel2 = [
            (b.vel[0] + wb2[0]) - (a.vel[0] + wa2[0]),
            (b.vel[1] + wb2[1]) - (a.vel[1] + wa2[1]),
            (b.vel[2] + wb2[2]) - (a.vel[2] + wa2[2]),
          ];
        } else {
          vRel2 = [
            a.vel[0] + wa2[0] - c.surfVel[0],
            a.vel[1] + wa2[1] - c.surfVel[1],
            a.vel[2] + wa2[2] - c.surfVel[2],
          ];
        }
        const vt1 = dot(vRel2, c.t1);
        const vt2 = dot(vRel2, c.t2);
        const maxF = c.mu * c.jn;
        let djt1 = -vt1 * c.effT1;
        let djt2 = -vt2 * c.effT2;
        let n1 = c.jt1 + djt1, n2 = c.jt2 + djt2;
        const mag = Math.hypot(n1, n2);
        if (mag > maxF && mag > 1e-8) { n1 *= maxF / mag; n2 *= maxF / mag; }
        djt1 = n1 - c.jt1; djt2 = n2 - c.jt2;
        c.jt1 = n1; c.jt2 = n2;
        if (djt1 !== 0 || djt2 !== 0) {
          const fx = c.t1[0] * djt1 + c.t2[0] * djt2;
          const fy = c.t1[1] * djt1 + c.t2[1] * djt2;
          const fz = c.t1[2] * djt1 + c.t2[2] * djt2;
          if (b) {
            a.vel[0] -= fx * INV_M; a.vel[1] -= fy * INV_M; a.vel[2] -= fz * INV_M;
            b.vel[0] += fx * INV_M; b.vel[1] += fy * INV_M; b.vel[2] += fz * INV_M;
            const ta = cross(c.ra, [-fx, -fy, -fz]);
            const tb = cross(c.rb, [fx, fy, fz]);
            a.angVel[0] += ta[0] * INV_I; a.angVel[1] += ta[1] * INV_I; a.angVel[2] += ta[2] * INV_I;
            b.angVel[0] += tb[0] * INV_I; b.angVel[1] += tb[1] * INV_I; b.angVel[2] += tb[2] * INV_I;
          } else {
            a.vel[0] += fx * INV_M; a.vel[1] += fy * INV_M; a.vel[2] += fz * INV_M;
            const ta = cross(c.ra, [fx, fy, fz]);
            a.angVel[0] += ta[0] * INV_I; a.angVel[1] += ta[1] * INV_I; a.angVel[2] += ta[2] * INV_I;
          }
        }
      }
    }

    if (onImpact) {
      for (const c of contacts) {
        if (c.vn0 < -2.2 && c.jn > 1.0) {
          onImpact(c.kind, Math.min(1, (-c.vn0 - 2.0) / 14));
        }
      }
    }

    const unaryMax = new Map();
    for (const c of contacts) {
      if (c.pen > 0.001) {
        if (c.b) {
          const sep = Math.min(c.pen * 0.35, 0.025);
          c.a.pos[0] -= c.n[0] * sep; c.a.pos[1] -= c.n[1] * sep; c.a.pos[2] -= c.n[2] * sep;
          c.b.pos[0] += c.n[0] * sep; c.b.pos[1] += c.n[1] * sep; c.b.pos[2] += c.n[2] * sep;
        } else {
          const cur = unaryMax.get(c.a);
          if (!cur || c.pen > cur.pen) unaryMax.set(c.a, c);
        }
      }
    }
    for (const [d, c] of unaryMax.entries()) {
      const push = Math.min(c.pen * 0.4, 0.02);
      d.pos[0] += c.n[0] * push; d.pos[1] += c.n[1] * push; d.pos[2] += c.n[2] * push;
    }
  }

  // --- Chamfered Rounded-Cube Mesh Builder (built once) ---------------------
  function projectRoundedBoxPoint(px, py, pz) {
    const c = C_CORE / H; // ~0.782
    const r = BEVEL / H;  // ~0.218
    const cx = Math.max(-c, Math.min(c, px));
    const cy = Math.max(-c, Math.min(c, py));
    const cz = Math.max(-c, Math.min(c, pz));
    const vx = px - cx, vy = py - cy, vz = pz - cz;
    const d = Math.hypot(vx, vy, vz);
    let nx, ny, nz;
    if (d > 1e-6) {
      nx = vx / d; ny = vy / d; nz = vz / d;
    } else {
      // Flat face
      const ax = Math.abs(px), ay = Math.abs(py), az = Math.abs(pz);
      if (ax >= ay && ax >= az) { nx = Math.sign(px); ny = 0; nz = 0; }
      else if (ay >= az) { nx = 0; ny = Math.sign(py); nz = 0; }
      else { nx = 0; ny = 0; nz = Math.sign(pz); }
    }
    return {
      p: [(cx + nx * r) * H, (cy + ny * r) * H, (cz + nz * r) * H],
      n: [nx, ny, nz],
    };
  }

  function buildDieMesh() {
    const facets = [];
    const c = C_CORE / H;
    const mid = (1 + c) * 0.5;
    // Grid splits along each face (flat center [-c, c]^2 is 1 large quad!)
    const splits = [-1, -mid, -c, c, mid, 1];

    for (const fd of FACE_DEFS) {
      const n = fd.n, u = fd.u, v = fd.v;
      // Ensure (u x v) matches outward face normal n for consistent winding
      const uxv = cross(u, v);
      const flip = dot(uxv, n) < 0;
      const uVec = flip ? [-u[0], -u[1], -u[2]] : u;

      for (let i = 0; i < splits.length - 1; i++) {
        for (let j = 0; j < splits.length - 1; j++) {
          const u0 = splits[i], u1 = splits[i + 1];
          const v0 = splits[j], v1 = splits[j + 1];
          const isFlatCenter = (i === 2 && j === 2);

          const cornersUV = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
          const pts = [];
          let avgN = [0, 0, 0];
          let avgP = [0, 0, 0];
          for (const [cu, cv] of cornersUV) {
            const raw = [
              n[0] + uVec[0] * cu + v[0] * cv,
              n[1] + uVec[1] * cu + v[1] * cv,
              n[2] + uVec[2] * cu + v[2] * cv,
            ];
            const rb = projectRoundedBoxPoint(raw[0], raw[1], raw[2]);
            pts.push(rb.p);
            avgN[0] += rb.n[0]; avgN[1] += rb.n[1]; avgN[2] += rb.n[2];
            avgP[0] += rb.p[0]; avgP[1] += rb.p[1]; avgP[2] += rb.p[2];
          }
          avgN = norm3(avgN);
          avgP = [avgP[0] * 0.25, avgP[1] * 0.25, avgP[2] * 0.25];
          facets.push({
            pts,
            center: avgP,
            normal: avgN,
            isFlatCenter,
            faceVal: fd.val,
            faceDef: fd,
          });
        }
      }
    }
    return facets;
  }

  const DIE_FACETS = buildDieMesh();

  // --- Perspective Camera & Lighting ----------------------------------------
  const CAM_POS = [0, -9.6, 8.2];
  const CAM_TARGET = [0, -0.35, 0.58];
  const CAM_FWD = norm3([
    CAM_TARGET[0] - CAM_POS[0],
    CAM_TARGET[1] - CAM_POS[1],
    CAM_TARGET[2] - CAM_POS[2],
  ]);
  const CAM_RIGHT = norm3(cross(CAM_FWD, [0, 0, 1]));
  const CAM_UP = norm3(cross(CAM_RIGHT, CAM_FWD));
  // Light from upper-right-front so shadows fall cleanly bottom-left on green felt (as in photo)
  const LIGHT_DIR = norm3([0.52, 0.36, 0.77]);
  const VIEW_DIR = norm3([-CAM_FWD[0], -CAM_FWD[1], -CAM_FWD[2]]);
  const HALF_VEC = norm3([
    LIGHT_DIR[0] + VIEW_DIR[0],
    LIGHT_DIR[1] + VIEW_DIR[1],
    LIGHT_DIR[2] + VIEW_DIR[2],
  ]);

  function makeProjector(width, height) {
    // Same exact perspective angle; mini corner badge zooms slightly & centers since no cup/hold row appears
    const isMini = width < 220;
    const focal = isMini ? Math.min(width * 1.58, height * 1.58) : Math.min(width * 1.44, height * 1.38);
    const cx = width * 0.5;
    const cy = isMini ? height * 0.5 : height * 0.46;
    return function project(p) {
      const rx = p[0] - CAM_POS[0];
      const ry = p[1] - CAM_POS[1];
      const rz = p[2] - CAM_POS[2];
      const xc = rx * CAM_RIGHT[0] + ry * CAM_RIGHT[1] + rz * CAM_RIGHT[2];
      const yc = rx * CAM_UP[0] + ry * CAM_UP[1] + rz * CAM_UP[2];
      const zc = rx * CAM_FWD[0] + ry * CAM_FWD[1] + rz * CAM_FWD[2];
      const invZ = zc > 0.2 ? focal / zc : focal / 0.2;
      return {
        x: cx + xc * invZ,
        y: cy - yc * invZ,
        z: zc,
        scale: invZ,
      };
    };
  }

  // --- Procedural Textures & Cached Wooden Tray -----------------------------
  let feltPatternCanvas = null;
  function getFeltNoisePattern(ctx) {
    if (!feltPatternCanvas) {
      const c = document.createElement('canvas');
      c.width = 96; c.height = 96;
      const g = c.getContext('2d');
      const img = g.createImageData(96, 96);
      // Deterministic cozy wool felt speckles
      let s = 1337;
      for (let i = 0; i < img.data.length; i += 4) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const n = (s >>> 24) & 255;
        img.data[i] = 20 + (n % 22);
        img.data[i + 1] = 56 + (n % 26);
        img.data[i + 2] = 30 + (n % 18);
        img.data[i + 3] = n % 2 === 0 ? 34 : 18;
      }
      g.putImageData(img, 0, 0);
      feltPatternCanvas = c;
    }
    return ctx.createPattern(feltPatternCanvas, 'repeat');
  }

  function shadeBoardDieColor(dieId, b, spec) {
    const k = Math.max(0, Math.min(1.18, b));
    if (dieId === 0) {
      // Classic ruby-red die
      const r = Math.min(255, Math.round(118 + k * 108 + spec * 46));
      const g = Math.min(255, Math.round(12 + k * 24 + spec * 34));
      const bl = Math.min(255, Math.round(10 + k * 20 + spec * 28));
      return `rgb(${r},${g},${bl})`;
    }
    // Classic warm gold-yellow die
    const r = Math.min(255, Math.round(145 + k * 102 + spec * 44));
    const g = Math.min(255, Math.round(98 + k * 92 + spec * 40));
    const bl = Math.min(255, Math.round(10 + k * 24 + spec * 28));
    return `rgb(${r},${g},${bl})`;
  }

  function shadeWoodColor(b, spec, staveBias, isDie = false, dieId = 0) {
    if (isDie) return shadeBoardDieColor(dieId, b, spec);
    const k = Math.max(0, Math.min(1.18, b + staveBias));
    // Turned rubberwood / beechwood rim segments matching photo
    const r = Math.min(255, Math.round(98 + k * 134 + spec * 44));
    const g = Math.min(255, Math.round(64 + k * 108 + spec * 36));
    const bl = Math.min(255, Math.round(36 + k * 74 + spec * 22));
    return `rgb(${r},${g},${bl})`;
  }

  function buildTrayCaches(width, height, dpr, isLight) {
    const back = document.createElement('canvas');
    back.width = Math.max(1, Math.round(width * dpr));
    back.height = Math.max(1, Math.round(height * dpr));
    const bCtx = back.getContext('2d');
    bCtx.scale(dpr, dpr);

    const front = document.createElement('canvas');
    front.width = back.width;
    front.height = back.height;
    const fCtx = front.getContext('2d');
    fCtx.scale(dpr, dpr);

    const project = makeProjector(width, height);

    // 1. Tabletop contact drop shadow under the wooden bowl
    const shadowPoly = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const sx = Math.cos(a) * (R_RIM_OUT + 0.16) - 0.34;
      const sy = Math.sin(a) * (R_RIM_OUT + 0.16) - 0.28;
      shadowPoly.push(project([sx, sy, -0.02]));
    }
    bCtx.save();
    bCtx.beginPath();
    shadowPoly.forEach((p, idx) => (idx === 0 ? bCtx.moveTo(p.x, p.y) : bCtx.lineTo(p.x, p.y)));
    bCtx.closePath();
    bCtx.fillStyle = isLight ? 'rgba(30, 18, 8, 0.24)' : 'rgba(0, 0, 0, 0.56)';
    bCtx.shadowColor = isLight ? 'rgba(30, 18, 8, 0.32)' : 'rgba(0, 0, 0, 0.72)';
    bCtx.shadowBlur = 22;
    bCtx.fill();
    bCtx.restore();

    // 2. Green felt floor disk (inside R_FELT + 0.04 so no edge gaps under rim)
    const feltRing = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      feltRing.push(project([Math.cos(a) * (R_FELT + 0.05), Math.sin(a) * (R_FELT + 0.05), 0]));
    }
    const pCenter = project([0, 0, 0]);
    const pLit = project([1.4, 0.9, 0]);
    const feltGrad = bCtx.createRadialGradient(pLit.x, pLit.y, 12, pCenter.x, pCenter.y, width * 0.52);
    feltGrad.addColorStop(0, '#326B45');
    feltGrad.addColorStop(0.55, '#255233');
    feltGrad.addColorStop(1, '#183822');

    bCtx.save();
    bCtx.beginPath();
    feltRing.forEach((p, idx) => (idx === 0 ? bCtx.moveTo(p.x, p.y) : bCtx.lineTo(p.x, p.y)));
    bCtx.closePath();
    bCtx.fillStyle = feltGrad;
    bCtx.fill();

    // Subtle wool felt noise texture
    bCtx.clip();
    const pat = getFeltNoisePattern(bCtx);
    if (pat) {
      bCtx.fillStyle = pat;
      bCtx.fillRect(0, 0, width, height);
    }

    // Inner ambient occlusion shadow cast by the raised wooden rim onto the green felt
    const rimShadowGrad = bCtx.createRadialGradient(
      pCenter.x - 16, pCenter.y + 8, width * 0.26,
      pCenter.x, pCenter.y, width * 0.48
    );
    rimShadowGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    rimShadowGrad.addColorStop(0.76, 'rgba(0, 0, 0, 0.06)');
    rimShadowGrad.addColorStop(1, 'rgba(5, 16, 8, 0.56)');
    bCtx.fillStyle = rimShadowGrad;
    bCtx.fillRect(0, 0, width, height);
    bCtx.restore();

    // 3. Turned beechwood rim split into Back/Side (drawn behind dice) and Front (occludes foreground dice)
    const prof = [
      { r: R_RIM_OUT - 0.14, z: 0.00, nr:  0.80, nz: -0.60 },
      { r: R_RIM_OUT,        z: 0.34, nr:  0.98, nz:  0.18 },
      { r: R_RIM_OUT - 0.09, z: 0.63, nr:  0.55, nz:  0.84 },
      { r: R_FELT + 0.30,    z: 0.74, nr:  0.00, nz:  1.00 },
      { r: R_FELT + 0.06,    z: 0.65, nr: -0.78, nz:  0.62 },
      { r: R_FELT,           z: 0.00, nr: -0.98, nz:  0.16 },
    ];

    const N_ANG = 96;
    const N_STAVES = 10;
    const backQuads = [];
    const frontQuads = [];
    for (let i = 0; i < N_ANG; i++) {
      const a0 = (i / N_ANG) * Math.PI * 2;
      const a1 = ((i + 1) / N_ANG) * Math.PI * 2;
      const aMid = 0.5 * (a0 + a1);
      const staveIdx = Math.floor((aMid / (Math.PI * 2)) * N_STAVES);
      const staveOffsets = [-0.07, 0.05, -0.03, 0.08, -0.06, 0.03, 0.07, -0.05, 0.04, -0.04];
      const staveBias = staveOffsets[staveIdx % staveOffsets.length];

      const ca0 = Math.cos(a0), sa0 = Math.sin(a0);
      const ca1 = Math.cos(a1), sa1 = Math.sin(a1);
      const cm = Math.cos(aMid), sm = Math.sin(aMid);
      const isFrontRim = sm < -0.04;

      for (let k = 0; k < prof.length - 1; k++) {
        const pA = prof[k], pB = prof[k + 1];
        const v00 = [ca0 * pA.r, sa0 * pA.r, pA.z];
        const v10 = [ca1 * pA.r, sa1 * pA.r, pA.z];
        const v11 = [ca1 * pB.r, sa1 * pB.r, pB.z];
        const v01 = [ca0 * pB.r, sa0 * pB.r, pB.z];

        const midR = 0.5 * (pA.r + pB.r);
        const midZ = 0.5 * (pA.z + pB.z);
        const midWorld = [cm * midR, sm * midR, midZ];
        const nr = 0.5 * (pA.nr + pB.nr);
        const nz = 0.5 * (pA.nz + pB.nz);
        const nWorld = norm3([cm * nr, sm * nr, nz]);

        const toCam = norm3([
          CAM_POS[0] - midWorld[0],
          CAM_POS[1] - midWorld[1],
          CAM_POS[2] - midWorld[2],
        ]);
        if (dot(nWorld, toCam) < -0.15) continue;

        const diff = Math.max(0, dot(nWorld, LIGHT_DIR));
        const b = 0.26 + diff * 0.74;
        const spec = Math.pow(Math.max(0, dot(nWorld, HALF_VEC)), 22) * 0.45;
        const distSq =
          (midWorld[0] - CAM_POS[0]) ** 2 +
          (midWorld[1] - CAM_POS[1]) ** 2 +
          (midWorld[2] - CAM_POS[2]) ** 2;

        const qObj = {
          pts: [project(v00), project(v10), project(v11), project(v01)],
          color: shadeWoodColor(b, spec, staveBias, false),
          distSq,
        };
        if (isFrontRim) frontQuads.push(qObj);
        else backQuads.push(qObj);
      }
    }

    const drawQuadList = (c, list) => {
      list.sort((a, b) => b.distSq - a.distSq);
      for (const q of list) {
        c.beginPath();
        c.moveTo(q.pts[0].x, q.pts[0].y);
        c.lineTo(q.pts[1].x, q.pts[1].y);
        c.lineTo(q.pts[2].x, q.pts[2].y);
        c.lineTo(q.pts[3].x, q.pts[3].y);
        c.closePath();
        c.fillStyle = q.color;
        c.fill();
        c.lineWidth = 0.7;
        c.strokeStyle = q.color;
        c.stroke();
      }
    };
    drawQuadList(bCtx, backQuads);
    drawQuadList(fCtx, frontQuads);

    return { back, front };
  }

  // --- Main DicePhysicsEngine Class -----------------------------------------
  export class DicePhysicsEngine {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.diceCount = Math.max(1, opts.diceCount || 2);
      this.holdEnabled = !!opts.holdEnabled;
      this.onRollSettled = opts.onRollSettled || (() => {});
      this.onDieToggleHold = opts.onDieToggleHold || (() => {});
      this.onTrayClick = opts.onTrayClick || (() => {});
      this.onImpact = opts.onImpact || (() => {});
      this.onCupStateChange = opts.onCupStateChange || (() => {});
      this.onCupDragSync = opts.onCupDragSync || (() => {});
      this._lastDragSyncTs = 0;
      this._onceSettledCbs = [];

      this.width = 300;
      this.height = 220;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.isLight = false;
      this.trayCache = null;

      // Mode: 'idle' | 'interactive_cup' | 'shaking' | 'spilling'
      this.mode = 'idle';
      this.simTime = 0;
      this.shakeTimer = 0;
      this.spillTimer = 0;
      this.accumDt = 0;
      this.lastFrameTs = 0;
      this.lastRattleTs = 0;
      this.rafId = null;
      this.dragState = null;
      this.celebrateTimer = 0;

      // Cup pose & animation
      this.cupPos = [2.4, 1.3, 1.55];
      this.cupVel = [0, 0, 0];
      this.cupAngVel = [0, 0, 0];
      this.cupQ = qFromAxisAngle(1, 0, 0, -0.04);
      this.cupVisible = false;
      this.cupAlpha = 0;
      this.approachAngle = 0.55;
      this.spillStartCup = [2.4, 1.3, 1.55];
      this.spillStartQ = this.cupQ.slice();
      this.spillStartPivot = [2.4, 1.3, 2.45];
      this.spillOpenSteps = 0;

      // Initialize 2 physical dice resting nicely on the felt tray
      this.dice = [];
      const initCoords = [
        [-0.82,  0.24],
        [ 0.86, -0.22],
        [ 0.18,  0.62],
        [ 0.88, -0.45],
        [ 1.48,  0.34],
      ];
      const initYaws = [0.28, -0.36, 0.58, -0.18, 0.34];
      const initVals = [3, 4, 3, 4, 5];
      for (let i = 0; i < this.diceCount; i++) {
        const initP = [initCoords[i][0], initCoords[i][1], H];
        const initQ = qForFaceAndYaw(initVals[i], initYaws[i]);
        this.dice.push({
          id: i,
          value: initVals[i],
          held: false,
          inCup: false,
          exitedCup: true,
          pos: initP.slice(),
          vel: [0, 0, 0],
          q: initQ.slice(),
          visRelQ: [1, 0, 0, 0],
          angVel: [0, 0, 0],
          dispPos: initP.slice(),
          dispQ: initQ.slice(),
          screenPoly: null,
          hover: false,
          tipSuggest: false,
        });
      }

      this.shakeEnv = 0;
      this.shakePhase = 0;
      this._inResize = false;
      this.rng = Math.random;
      this._targetValues = null;
      this._pendingSettledCb = null;
      this.interactionEnabled = true;
      this._hitPolys = [];
      this._bindInput();
      this.resize();
      if (typeof ResizeObserver === 'function') {
        this._resizeObserver = new ResizeObserver(() => this.resize());
        this._resizeObserver.observe(this.canvas);
      }
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => this.resize());
      }
      this.render();
    }

    setTheme(isLight) {
      this.isLight = !!isLight;
      this.trayCache = null;
      this.render();
    }

    setHeld(idx, held) {
      if (this.dice[idx]) {
        const next = !!held;
        if (this.dice[idx].held && !next) {
          this.dice[idx].held = false;
          this.dice[idx].inCup = false;
          this._ensureBoardSeparation();
        } else {
          this.dice[idx].held = next;
        }
        this._ensureLoop();
        this.render();
      }
    }

    setHeldMask(mask, immediate = false) {
      let unheldAny = false;
      for (let i = 0; i < this.diceCount; i++) {
        const nextHeld = !!mask[i];
        if (this.dice[i].held && !nextHeld) {
          unheldAny = true;
          this.dice[i].inCup = false;
        }
        this.dice[i].held = nextHeld;
        if (nextHeld) this.dice[i].inCup = false;
      }
      if (unheldAny) this._ensureBoardSeparation();
      if (immediate) {
        this._snapDisplayToTargets();
      } else {
        this._ensureLoop();
      }
      this.render();
    }

    triggerKniffelCelebration() {
      this.celebrateTimer = 2.8;
      this._ensureLoop();
      this.render();
    }

    _getHeldTargets() {
      const heldSorted = this.dice
        .filter((d) => d.held)
        .sort((a, b) => a.value - b.value || a.id - b.id);
      const map = new Map();
      const k = heldSorted.length;
      for (let idx = 0; idx < k; idx++) {
        const d = heldSorted[idx];
        const tx = (idx - (k - 1) * 0.5) * HOLD_SPACING;
        map.set(d.id, {
          pos: [tx, HOLD_Y, H],
          q: qForFaceAndYaw(d.value, 0),
        });
      }
      return map;
    }

    _snapDisplayToTargets() {
      const heldTargets = this._getHeldTargets();
      for (const d of this.dice) {
        const tgt = d.held ? heldTargets.get(d.id) : { pos: d.pos, q: d.q };
        d.dispPos = tgt.pos.slice();
        d.dispQ = d.visRelQ ? qNorm(qMul(tgt.q, d.visRelQ)) : tgt.q.slice();
      }
    }

    _isAnimatingDisplay() {
      if (this.celebrateTimer > 0) return true;
      const heldTargets = this._getHeldTargets();
      for (const d of this.dice) {
        if (d.inCup) continue;
        const tgtPos = d.held ? heldTargets.get(d.id).pos : d.pos;
        const dist = Math.hypot(
          tgtPos[0] - d.dispPos[0],
          tgtPos[1] - d.dispPos[1],
          tgtPos[2] - d.dispPos[2]
        );
        if (dist > 0.004) return true;
      }
      return false;
    }

    _advanceDisplayTweens(frameDt) {
      if (this.celebrateTimer > 0) {
        this.celebrateTimer = Math.max(0, this.celebrateTimer - frameDt);
      }
      const heldTargets = this._getHeldTargets();
      const alphaPos = 1 - Math.exp(-15 * frameDt);
      const alphaQ = 1 - Math.exp(-17 * frameDt);

      for (const d of this.dice) {
        if (d.inCup) {
          d.dispPos = d.pos.slice();
          d.dispQ = d.visRelQ ? qNorm(qMul(d.q, d.visRelQ)) : d.q.slice();
          continue;
        }
        if (!d.held && this.mode === 'spilling') {
          d.dispPos = d.pos.slice();
          d.dispQ = d.visRelQ ? qNorm(qMul(d.q, d.visRelQ)) : d.q.slice();
          continue;
        }
        const tgt = d.held ? heldTargets.get(d.id) : { pos: d.pos, q: d.q };
        const tgtQ = d.visRelQ ? qNorm(qMul(tgt.q, d.visRelQ)) : tgt.q;
        const horizDist = Math.hypot(tgt.pos[0] - d.dispPos[0], tgt.pos[1] - d.dispPos[1]);
        const arcZ = horizDist > 0.05 ? Math.min(0.45, horizDist * 0.13) : 0;
        d.dispPos[0] += (tgt.pos[0] - d.dispPos[0]) * alphaPos;
        d.dispPos[1] += (tgt.pos[1] - d.dispPos[1]) * alphaPos;
        d.dispPos[2] += (tgt.pos[2] + arcZ - d.dispPos[2]) * alphaPos;
        d.dispQ = qSlerp(d.dispQ, tgtQ, alphaQ);
      }
    }

    _ensureBoardSeparation() {
      const visible = this.dice.filter((d) => !d.held && !d.inCup);
      const minDist = 2.25 * H;
      for (let pass = 0; pass < 10; pass++) {
        let moved = false;
        for (let i = 0; i < visible.length; i++) {
          for (let j = i + 1; j < visible.length; j++) {
            const a = visible[i], b = visible[j];
            const dx = b.pos[0] - a.pos[0];
            const dy = b.pos[1] - a.pos[1];
            const dist = Math.hypot(dx, dy);
            if (dist < minDist) {
              const ang = dist > 1e-4 ? Math.atan2(dy, dx) : (i * 1.3 + j * 0.7);
              const push = (minDist - dist) * 0.55;
              a.pos[0] -= Math.cos(ang) * push;
              a.pos[1] -= Math.sin(ang) * push;
              b.pos[0] += Math.cos(ang) * push;
              b.pos[1] += Math.sin(ang) * push;
              moved = true;
            }
          }
          // Keep safely inside felt rim
          const d = visible[i];
          const r = Math.hypot(d.pos[0], d.pos[1]);
          const maxR = R_FELT - 1.55 * H;
          if (r > maxR && r > 1e-4) {
            d.pos[0] *= maxR / r;
            d.pos[1] *= maxR / r;
            moved = true;
          }
        }
        if (!moved) break;
      }
    }

    setTipSuggestion(mask) {
      for (let i = 0; i < this.diceCount; i++) {
        this.dice[i].tipSuggest = !!(mask && mask[i]);
      }
      this.render();
    }

    setSeed(seed) {
      this.rng = (typeof seed === 'number' && Number.isFinite(seed)) ? createSeededRng(seed) : Math.random;
    }

    setInteractiveEnabled(enabled) {
      this.interactionEnabled = !!enabled;
      if (!this.interactionEnabled) {
        let changed = false;
        for (const d of this.dice) {
          if (d.hover) { d.hover = false; changed = true; }
        }
        this.canvas.style.cursor = 'default';
        if (changed) this.render();
      }
    }

    getSettledSnapshot() {
      return {
        values: this.dice.map((d) => d.value),
        held: this.dice.map((d) => !!d.held),
        poses: this.dice.map((d) => ({
          pos: d.pos.slice(),
          q: d.q.slice(),
        })),
      };
    }

    applySettledSnapshot(values, heldMask, poses) {
      this._stopLoop();
      this.mode = 'idle';
      this.cupVisible = false;
      this.cupAlpha = 0;
      this.dragState = null;
      this._targetValues = null;
      this._pendingSettledCb = null;
      this._onceSettledCbs = [];
      for (let i = 0; i < this.diceCount; i++) {
        const d = this.dice[i];
        d.inCup = false;
        d.exitedCup = true;
        d.vel = [0, 0, 0];
        d.angVel = [0, 0, 0];
        d.visRelQ = [1, 0, 0, 0];
        if (heldMask) d.held = !!heldMask[i];
        if (poses && poses[i]) {
          d.pos = poses[i].pos.slice();
          d.q = poses[i].q.slice();
        }
        if (values && values[i]) d.value = values[i];
      }
      this._snapDisplayToTargets();
      this.render();
    }

    getCupSnapshot() {
      return {
        mode: this.mode,
        simTime: this.simTime,
        shakeTimer: this.shakeTimer,
        shakeEnv: this.shakeEnv,
        shakePhase: this.shakePhase,
        approachAngle: this.approachAngle,
        cupPos: this.cupPos.slice(),
        cupVel: this.cupVel.slice(),
        cupAngVel: this.cupAngVel.slice(),
        cupQ: this.cupQ.slice(),
        cupVisible: !!this.cupVisible,
        cupAlpha: this.cupAlpha,
        dice: this.dice.map((d) => ({
          held: !!d.held,
          inCup: !!d.inCup,
          exitedCup: !!d.exitedCup,
          pos: d.pos.slice(),
          vel: d.vel.slice(),
          q: d.q.slice(),
          angVel: d.angVel.slice(),
        })),
      };
    }

    applyCupSnapshot(cupSnap, targetMode = 'interactive_cup', silent = false) {
      if (!cupSnap || !Array.isArray(cupSnap.dice)) return;
      const prevMode = this.mode;
      this.dragState = null;
      this.accumDt = 0;
      this._targetValues = null;
      this.mode = targetMode;
      if (typeof cupSnap.simTime === 'number') this.simTime = cupSnap.simTime;
      if (typeof cupSnap.shakeTimer === 'number') this.shakeTimer = cupSnap.shakeTimer;
      if (typeof cupSnap.shakeEnv === 'number') this.shakeEnv = cupSnap.shakeEnv;
      if (typeof cupSnap.shakePhase === 'number') this.shakePhase = cupSnap.shakePhase;
      if (typeof cupSnap.approachAngle === 'number') this.approachAngle = cupSnap.approachAngle;
      if (Array.isArray(cupSnap.cupPos)) this.cupPos = cupSnap.cupPos.slice();
      if (Array.isArray(cupSnap.cupVel)) this.cupVel = cupSnap.cupVel.slice();
      if (Array.isArray(cupSnap.cupAngVel)) this.cupAngVel = cupSnap.cupAngVel.slice();
      if (Array.isArray(cupSnap.cupQ)) this.cupQ = cupSnap.cupQ.slice();
      this.cupVisible = cupSnap.cupVisible !== undefined ? !!cupSnap.cupVisible : true;
      this.cupAlpha = typeof cupSnap.cupAlpha === 'number' ? cupSnap.cupAlpha : 1;
      for (let i = 0; i < this.diceCount; i++) {
        const sd = cupSnap.dice[i];
        const d = this.dice[i];
        if (!sd || !d) continue;
        d.held = !!sd.held;
        d.inCup = sd.inCup !== undefined ? !!sd.inCup : !d.held;
        d.exitedCup = sd.exitedCup !== undefined ? !!sd.exitedCup : d.held;
        d.tipSuggest = false;
        d.visRelQ = [1, 0, 0, 0];
        if (Array.isArray(sd.pos)) d.pos = sd.pos.slice();
        if (Array.isArray(sd.vel)) d.vel = sd.vel.slice();
        if (Array.isArray(sd.q)) d.q = sd.q.slice();
        if (Array.isArray(sd.angVel)) d.angVel = sd.angVel.slice();
        d.dispPos = d.pos.slice();
        d.dispQ = d.q.slice();
      }
      this._ensureLoop();
      if (!silent || prevMode !== this.mode) {
        this.onCupStateChange(this.mode);
      }
    }

    onceRollSettled(cb) {
      if (typeof cb !== 'function') return;
      if (this.mode === 'idle') {
        cb(this.dice.map((d) => d.value));
        return;
      }
      this._onceSettledCbs.push(cb);
    }

    // Load unheld dice into the cup with truly uniform random 3D angles relative to the cup
    loadCup(heldMask, initialValuesOnly = false, seed = null) {
      if (seed !== null) this.setSeed(seed);
      const rng = this.rng || Math.random;
      if (heldMask) {
        for (let i = 0; i < this.diceCount; i++) this.dice[i].held = !!heldMask[i];
      }

      this.approachAngle = (rng() - 0.5) * 0.65 + 0.12;
      const startR = 1.80;
      this.cupPos = [Math.cos(this.approachAngle) * startR, Math.sin(this.approachAngle) * startR, 1.18];
      this.cupVel = [0, 0, 0];
      // Slight tilt away from camera so opaque cup keeps unrolled dice hidden inside
      this.cupQ = qFromAxisAngle(1, 0, 0, -0.04);
      this.cupVisible = true;
      this.cupAlpha = 1;
      this.shakeEnv = 0;
      this.shakePhase = 0;

      const cupOffsets = [
        [-0.48, -0.32, 0.44],
        [ 0.48,  0.28, 0.48],
        [ 0.00,  0.48, 0.50],
        [-0.38,  0.12, 1.12],
        [ 0.40,  0.10, 1.18],
      ];

      let slot = 0;
      for (let i = 0; i < this.diceCount; i++) {
        const d = this.dice[i];
        d.tipSuggest = false;
        d.visRelQ = [1, 0, 0, 0];
        if (d.held) {
          d.inCup = false;
          d.exitedCup = true;
          d.vel = [0, 0, 0];
          d.angVel = [0, 0, 0];
        } else {
          d.inCup = true;
          d.exitedCup = false;
          const off = cupOffsets[slot % cupOffsets.length];
          slot++;
          const wp = qRotate(this.cupQ, off);
          d.pos = [this.cupPos[0] + wp[0], this.cupPos[1] + wp[1], this.cupPos[2] + wp[2]];
          d.vel = [(rng() - 0.5) * 2.2, (rng() - 0.5) * 2.2, (rng() - 0.5) * 1.2];
          d.q = qNorm(qMul(this.cupQ, qRandom(rng)));
          d.angVel = [(rng() - 0.5) * 18, (rng() - 0.5) * 18, (rng() - 0.5) * 18];
        }
      }

      if (!initialValuesOnly) {
        this.mode = 'interactive_cup';
        this.shakeTimer = 0.42; // vigorous initial shake inside cup
        this.simTime = 0;
        this._ensureLoop();
        this.onCupStateChange('interactive_cup');
      }
      this.onImpact('cup', 0.5);
    }

    // Add an extra physical shake burst while the cup is active
    shakeCup(durationSec = 0.52, seed = null) {
      if (seed !== null) this.setSeed(seed);
      const rng = this.rng || Math.random;
      if (this.mode !== 'interactive_cup' && this.mode !== 'shaking') {
        this.loadCup();
      }
      this.shakeTimer = Math.max(this.shakeTimer, durationSec);
      this.mode = 'interactive_cup';
      for (const d of this.dice) {
        if (d.inCup) {
          d.vel[0] += (rng() - 0.5) * 2.0;
          d.vel[1] += (rng() - 0.5) * 2.0;
          d.vel[2] += 0.6 + rng() * 0.9;
          const sp = Math.hypot(d.vel[0], d.vel[1], d.vel[2]);
          if (sp > 4.5) {
            const k = 4.5 / sp;
            d.vel[0] *= k; d.vel[1] *= k; d.vel[2] *= k;
          }
          d.angVel[0] += (rng() - 0.5) * 10;
          d.angVel[1] += (rng() - 0.5) * 10;
          d.angVel[2] += (rng() - 0.5) * 10;
        }
      }
      this.onImpact('cup', 0.8);
      this._ensureLoop();
      this.onCupStateChange('interactive_cup');
    }

    // Pour / spread the cup's dice onto the green felt using real cup tilt & inertia (no wall tunneling)
    throwCup(onSettled, seed = null, targetValues = null, preserveRng = false) {
      const effectiveSeed = typeof seed === 'number' ? seed : ((Math.random() * 0xFFFFFFFF) >>> 0);
      if (!preserveRng) {
        this.setSeed(effectiveSeed);
        this._targetValues =
          Array.isArray(targetValues) && targetValues.length >= this.diceCount
            ? targetValues.slice(0, this.diceCount)
            : null;
      }
      this.dragState = null;
      this.accumDt = 0;
      if (!preserveRng) {
        this._pendingSettledCb = onSettled || null;
        this._onceSettledCbs = [];
      } else if (onSettled) {
        this._pendingSettledCb = onSettled;
      }
      if (this.mode !== 'interactive_cup' && this.mode !== 'shaking') {
        this.loadCup(null, false, effectiveSeed);
      }

      this.mode = 'spilling';
      this.spillPhase = 'pouring';
      this.holdSteps = 0;
      this.retractSteps = 0;
      this.spillTimer = 0;
      this.spillOpenSteps = 0;
      this.cupVisible = true;
      this.cupAlpha = 1;
      this.spillStartCup = this.cupPos.slice();
      this.spillStartQ = this.cupQ.slice();
      const pivOff = qRotate(this.spillStartQ, [0, 0, 0.85]);
      this.spillStartPivot = [
        this.spillStartCup[0] + pivOff[0],
        this.spillStartCup[1] + pivOff[1],
        this.spillStartCup[2] + pivOff[2],
      ];

      for (const d of this.dice) {
        if (d.inCup) {
          d.inCup = false;
          d.exitedCup = false;
          d.vel[0] *= 0.35;
          d.vel[1] *= 0.35;
          d.vel[2] = Math.min(0, d.vel[2] * 0.25);
        }
      }

      if (Array.isArray(targetValues) && targetValues.length >= this.diceCount) {
        this._alignRollToTargetValues(targetValues, effectiveSeed);
      }

      this.onCupStateChange('spilling');
      this._ensureLoop();
    }

    // Convenience one-shot roll: load unheld dice into cup -> vigorous shake -> spill onto tray
    quickRoll(heldMask, shakeDurationSec = 0.45, onSettled, seed = null, targetValues = null) {
      const effectiveSeed = typeof seed === 'number' ? seed : ((Math.random() * 0xFFFFFFFF) >>> 0);
      this.dragState = null;
      this.accumDt = 0;
      this._pendingSettledCb = onSettled || null;
      this._onceSettledCbs = [];
      this._targetValues =
        Array.isArray(targetValues) && targetValues.length >= this.diceCount
          ? targetValues.slice(0, this.diceCount)
          : null;
      this.loadCup(heldMask, false, effectiveSeed);
      this.mode = 'shaking';
      this.shakeTimer = shakeDurationSec;
      this.simTime = 0;
      if (Array.isArray(targetValues) && targetValues.length >= this.diceCount) {
        this._alignRollToTargetValues(targetValues, effectiveSeed);
      }
      this.onCupStateChange('shaking');
      this._ensureLoop();
    }

    // Führt exakt denselben Physik-Ablauf lautlos im Voraus aus und dreht die Anfangs-Würfel
    // über eine exakte 90°-Würfelsymmetrie so vor, dass sie physikalisch identisch auf targetValues landen.
    _alignRollToTargetValues(targetValues, seed) {
      const snap = {
        mode: this.mode,
        simTime: this.simTime,
        shakeTimer: this.shakeTimer,
        spillTimer: this.spillTimer,
        spillPhase: this.spillPhase,
        holdSteps: this.holdSteps,
        retractSteps: this.retractSteps,
        spillOpenSteps: this.spillOpenSteps,
        cupPos: this.cupPos.slice(),
        cupVel: this.cupVel.slice(),
        cupAngVel: this.cupAngVel.slice(),
        cupQ: this.cupQ.slice(),
        cupVisible: this.cupVisible,
        cupAlpha: this.cupAlpha,
        approachAngle: this.approachAngle,
        spillStartCup: this.spillStartCup.slice(),
        spillStartQ: this.spillStartQ.slice(),
        spillStartPivot: this.spillStartPivot.slice(),
        shakeEnv: this.shakeEnv,
        shakePhase: this.shakePhase,
        dice: this.dice.map((d) => ({
          held: d.held,
          inCup: d.inCup,
          exitedCup: d.exitedCup,
          pos: d.pos.slice(),
          vel: d.vel.slice(),
          q: d.q.slice(),
          angVel: d.angVel.slice(),
        })),
      };

      const savedOnImpact = this.onImpact;
      const savedOnCupStateChange = this.onCupStateChange;
      this.onImpact = () => {};
      this.onCupStateChange = () => {};
      this.setSeed(seed);

      // Lautlos vorwärts simulieren bis die Würfel liegen
      let steps = 0;
      while (steps++ < 1500) {
        if (this.mode === 'shaking') {
          this._stepCupShake();
          this.shakeTimer = Math.max(0, this.shakeTimer - DT);
          if (this.shakeTimer <= 0) {
            this.mode = 'spilling';
            this.spillPhase = 'pouring';
            this.holdSteps = 0;
            this.retractSteps = 0;
            this.spillTimer = 0;
            this.spillOpenSteps = 0;
            this.spillStartCup = this.cupPos.slice();
            this.spillStartQ = this.cupQ.slice();
            const pivOff = qRotate(this.spillStartQ, [0, 0, 0.85]);
            this.spillStartPivot = [
              this.spillStartCup[0] + pivOff[0],
              this.spillStartCup[1] + pivOff[1],
              this.spillStartCup[2] + pivOff[2],
            ];
            for (const d of this.dice) {
              if (d.inCup) {
                d.inCup = false;
                d.exitedCup = false;
                d.vel[0] *= 0.35;
                d.vel[1] *= 0.35;
                d.vel[2] = Math.min(0, d.vel[2] * 0.25);
              }
            }
          }
        } else if (this.mode === 'spilling') {
          if (this._stepSpill()) break;
        } else {
          break;
        }
      }

      const landedVals = this.dice.map((d) => getTopFace(d.q).val);

      // Snapshot exakt wiederherstellen & Würfel um exakte 90°-Symmetrie vordrehen
      this.onImpact = savedOnImpact;
      this.onCupStateChange = savedOnCupStateChange;
      this.mode = snap.mode;
      this.simTime = snap.simTime;
      this.shakeTimer = snap.shakeTimer;
      this.spillTimer = snap.spillTimer;
      this.spillPhase = snap.spillPhase;
      this.holdSteps = snap.holdSteps;
      this.retractSteps = snap.retractSteps;
      this.spillOpenSteps = snap.spillOpenSteps;
      this.cupPos = snap.cupPos;
      this.cupVel = snap.cupVel;
      this.cupAngVel = snap.cupAngVel;
      this.cupQ = snap.cupQ;
      this.cupVisible = snap.cupVisible;
      this.cupAlpha = snap.cupAlpha;
      this.approachAngle = snap.approachAngle;
      this.spillStartCup = snap.spillStartCup;
      this.spillStartQ = snap.spillStartQ;
      this.spillStartPivot = snap.spillStartPivot;
      this.shakeEnv = snap.shakeEnv;
      this.shakePhase = snap.shakePhase;
      this.setSeed(seed);

      for (let i = 0; i < this.diceCount; i++) {
        const s = snap.dice[i];
        const d = this.dice[i];
        d.held = s.held;
        d.inCup = s.inCup;
        d.exitedCup = s.exitedCup;
        d.pos = s.pos;
        d.vel = s.vel;
        d.q = s.q;
        d.angVel = s.angVel;

        if (!d.held) {
          const fromN = FACE_DEFS.find((f) => f.val === (targetValues[i] || 1)).n;
          const toN = FACE_DEFS.find((f) => f.val === landedVals[i]).n;
          const dDot = dot(fromN, toN);
          let qFix = [1, 0, 0, 0];
          if (dDot < -0.99) {
            const perp = Math.abs(fromN[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
            const ax = norm3(cross(fromN, perp));
            qFix = qFromAxisAngle(ax[0], ax[1], ax[2], Math.PI);
          } else if (dDot < 0.99) {
            const ax = norm3(cross(fromN, toN));
            qFix = qFromAxisAngle(ax[0], ax[1], ax[2], Math.PI * 0.5);
          }
          d.visRelQ = qNorm(qFix);
        } else {
          d.visRelQ = [1, 0, 0, 0];
        }
      }
    }

    // Immediate reset for a new round / clean visual board
    resetBoard(values = [3, 4]) {
      this._stopLoop();
      this.mode = 'idle';
      this.cupVisible = false;
      this.cupAlpha = 0;
      this.dragState = null;
      this._targetValues = null;
      this._pendingSettledCb = null;
      this._onceSettledCbs = [];
      const coords = [
        [-0.82,  0.24],
        [ 0.86, -0.22],
        [ 0.18,  0.62],
        [ 0.88, -0.45],
        [ 1.48,  0.34],
      ];
      const yaws = [0.28, -0.36, 0.58, -0.18, 0.34];
      for (let i = 0; i < this.diceCount; i++) {
        const d = this.dice[i];
        d.held = false;
        d.inCup = false;
        d.exitedCup = true;
        d.tipSuggest = false;
        d.value = values[i] || (i === 0 ? 3 : 4);
        d.pos = [coords[i][0], coords[i][1], H];
        d.vel = [0, 0, 0];
        d.q = qForFaceAndYaw(d.value, yaws[i]);
        d.visRelQ = [1, 0, 0, 0];
        d.angVel = [0, 0, 0];
        d.dispPos = d.pos.slice();
        d.dispQ = d.q.slice();
      }
      this.celebrateTimer = 0;
      this.onCupStateChange('idle');
      this.render();
    }

    resize() {
      if (this._inResize) return;
      this._inResize = true;
      try {
        const rect = this.canvas.getBoundingClientRect();
        const w = Math.max(64, Math.round(this.canvas.clientWidth || rect.width || 138));
        const h = Math.max(64, Math.round(this.canvas.clientHeight || rect.height || Math.round(w * 0.8)));
        const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.round(w * nextDpr);
        const bh = Math.round(h * nextDpr);
        if (w === this.width && h === this.height && nextDpr === this.dpr && this.canvas.width === bw && this.canvas.height === bh) {
          return;
        }
        this.dpr = nextDpr;
        this.width = w;
        this.height = h;
        this.canvas.width = bw;
        this.canvas.height = bh;
        this.trayCache = null;
        this.render();
      } finally {
        this._inResize = false;
      }
    }

    // --- Pointer / Touch Interaction (click 3D die to hold, drag cup to shake!) ---
    _bindInput() {
      const getPt = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const cw = this.canvas.clientWidth;
        const ch = this.canvas.clientHeight;
        if (cw > 120 && ch > 120 && (Math.abs(cw - this.width) > 1 || Math.abs(ch - this.height) > 1)) {
          this.resize();
        }
        const scaleX = rect.width ? (this.width / rect.width) : 1;
        const scaleY = rect.height ? (this.height / rect.height) : 1;
        return {
          x: (e.clientX - rect.left) * scaleX,
          y: (e.clientY - rect.top) * scaleY,
        };
      };

      const pointInExpandedPoly = (x, y, poly, pad = 6) => {
        if (!poly || poly.length < 3) return false;
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const xi = poly[i].x, yi = poly[i].y;
          const xj = poly[j].x, yj = poly[j].y;
          const intersect = ((yi > y) !== (yj > y)) &&
            (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-6) + xi);
          if (intersect) inside = !inside;
        }
        if (inside) return true;
        // Forgiving radial hit-padding for touch fingers around die edges
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const ax = poly[i].x, ay = poly[i].y;
          const bx = poly[j].x, by = poly[j].y;
          const dx = bx - ax, dy = by - ay;
          const l2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
          if (Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= pad) return true;
        }
        return false;
      };

      const findHitDie = (x, y, pad = 10) => {
        // 1. Check strict full-3D die silhouette front-to-back
        for (let k = this._hitPolys.length - 1; k >= 0; k--) {
          if (pointInExpandedPoly(x, y, this._hitPolys[k].poly, 0)) {
            return this._hitPolys[k].id;
          }
        }
        // 2. Check generous side/edge cushion picking nearest projected die center
        let bestId = -1;
        let bestDist = Infinity;
        for (let k = this._hitPolys.length - 1; k >= 0; k--) {
          const hp = this._hitPolys[k];
          if (pointInExpandedPoly(x, y, hp.poly, pad)) {
            const dist = Math.hypot(x - hp.cx, y - hp.cy);
            if (dist < bestDist) {
              bestDist = dist;
              bestId = hp.id;
            }
          }
        }
        return bestId;
      };

      this.canvas.addEventListener('pointerdown', (e) => {
        if (!this.interactionEnabled) return;
        const p = getPt(e);
        if (this.mode === 'interactive_cup') {
          this.dragState = {
            lastX: p.x,
            lastY: p.y,
            moved: 0,
            vx: 0,
            vy: 0,
          };
          this.canvas.setPointerCapture && this.canvas.setPointerCapture(e.pointerId);
          return;
        }
        if (this.mode === 'idle') {
          if (this.holdEnabled) {
            const hitId = findHitDie(p.x, p.y, 12);
            if (hitId >= 0) this.onDieToggleHold(hitId);
          } else {
            this.onTrayClick();
          }
        }
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (!this.interactionEnabled) {
          this.canvas.style.cursor = 'default';
          return;
        }
        const p = getPt(e);
        if (this.dragState && this.mode === 'interactive_cup') {
          const dx = p.x - this.dragState.lastX;
          const dy = p.y - this.dragState.lastY;
          this.dragState.lastX = p.x;
          this.dragState.lastY = p.y;
          const dist = Math.hypot(dx, dy);
          this.dragState.moved += dist;
          if (dist > 2) {
            // Physically shake cup using actual user drag velocity
            const scale = 0.015;
            this.cupPos[0] = Math.max(-1.8, Math.min(2.6, this.cupPos[0] + dx * scale));
            this.cupPos[1] = Math.max(-1.6, Math.min(2.2, this.cupPos[1] - dy * scale));
            this.cupPos[2] = 1.20 + Math.min(0.28, dist * 0.011);
            this.cupQ = qNorm(qMul(
              qFromAxisAngle(0, 1, 0, Math.max(-0.4, Math.min(0.4, dx * 0.02))),
              qFromAxisAngle(1, 0, 0, 0.14 + Math.max(-0.4, Math.min(0.4, dy * 0.02)))
            ));
            this.shakeTimer = Math.max(this.shakeTimer, 0.14);
            for (const d of this.dice) {
              if (d.inCup) {
                d.vel[0] += dx * 0.11;
                d.vel[1] -= dy * 0.11;
                d.vel[2] += Math.min(1.6, dist * 0.09);
                const sp = Math.hypot(d.vel[0], d.vel[1], d.vel[2]);
                if (sp > 5.5) {
                  const k = 5.5 / sp;
                  d.vel[0] *= k; d.vel[1] *= k; d.vel[2] *= k;
                }
                const rng = this.rng || Math.random;
                d.angVel[0] += (rng() - 0.5) * 6;
                d.angVel[1] += (rng() - 0.5) * 6;
              }
            }
            const now = performance.now();
            if (now - this.lastRattleTs > 85) {
              this.lastRattleTs = now;
              this.onImpact('cup', Math.min(0.9, dist / 24));
            }
            if (now - this._lastDragSyncTs >= 55) {
              this._lastDragSyncTs = now;
              this.onCupDragSync(this.getCupSnapshot(), false);
            }
          }
          return;
        }

        // Hover cursor over settled dice or clickable tray
        if (this.mode === 'idle') {
          if (this.holdEnabled) {
            const hitId = findHitDie(p.x, p.y, 10);
            let changed = false;
            for (const d of this.dice) {
              const h = d.id === hitId;
              if (d.hover !== h) { d.hover = h; changed = true; }
            }
            this.canvas.style.cursor = hitId >= 0 ? 'pointer' : 'default';
            if (changed) this.render();
          } else {
            this.canvas.style.cursor = 'pointer';
          }
        } else if (this.mode === 'interactive_cup') {
          this.canvas.style.cursor = 'grab';
        } else {
          this.canvas.style.cursor = 'default';
        }
      });

      const endDrag = () => {
        if (this.dragState) {
          const moved = this.dragState.moved > 2;
          this.dragState = null;
          if (moved && this.mode === 'interactive_cup') {
            this._lastDragSyncTs = performance.now();
            this.onCupDragSync(this.getCupSnapshot(), true);
          }
        }
      };
      this.canvas.addEventListener('pointerup', endDrag);
      this.canvas.addEventListener('pointercancel', endDrag);
    }

    // --- Physics Stepping Loop ------------------------------------------------
    _ensureLoop() {
      if (this.rafId) return;
      this.lastFrameTs = performance.now();
      this._lastBgStepTs = this.lastFrameTs;
      const tick = (now) => {
        const frameDt = Math.min(0.04, (now - this.lastFrameTs) / 1000);
        this.lastFrameTs = now;
        this._lastBgStepTs = now;
        this._advance(frameDt);
        this._advanceDisplayTweens(frameDt);
        this.render();
        if (this.mode !== 'idle' || this._isAnimatingDisplay()) {
          this.rafId = requestAnimationFrame(tick);
        } else {
          this.rafId = null;
        }
      };
      this.rafId = requestAnimationFrame(tick);
    }

    stepBackground() {
      const now = performance.now();
      const prev = this._lastBgStepTs || this.lastFrameTs || now;
      this._lastBgStepTs = now;
      if (this.mode === 'idle' && !this._isAnimatingDisplay()) return;
      let rem = Math.min(0.4, Math.max(0.016, (now - prev) / 1000));
      let guard = 12;
      while (rem > 0.001 && guard-- > 0 && (this.mode !== 'idle' || this._isAnimatingDisplay())) {
        const dt = Math.min(0.04, rem);
        rem -= dt;
        this._advance(dt);
        this._advanceDisplayTweens(dt);
      }
    }

    _stopLoop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _advance(frameDt) {
      this.accumDt += frameDt;
      let maxSub = 14;
      while (this.accumDt >= DT && maxSub-- > 0) {
        this.accumDt -= DT;
        this.simTime += DT;

        if (this.mode === 'interactive_cup' || this.mode === 'shaking') {
          this._stepCupShake();
          this.shakeTimer = Math.max(0, this.shakeTimer - DT);
          if (this.mode === 'shaking' && this.shakeTimer <= 0) {
            this.throwCup(this._pendingSettledCb, null, null, true);
          }
        } else if (this.mode === 'spilling') {
          const settled = this._stepSpill();
          if (settled) {
            this._finishRoll();
            break;
          }
        }
      }
    }

    _stepCupShake() {
      const prevCupPos = this.cupPos.slice();
      const prevCupQ = this.cupQ.slice();
      const targetEnv = this.shakeTimer > 0 ? 1 : 0;
      if (this.shakeEnv < targetEnv) {
        this.shakeEnv = Math.min(targetEnv, this.shakeEnv + 6.5 * DT);
      } else if (this.shakeEnv > targetEnv) {
        this.shakeEnv = Math.max(targetEnv, this.shakeEnv - 5.5 * DT);
      }
      if (this.shakeEnv <= 1e-4 && targetEnv === 0) {
        this.shakePhase = 0;
      } else {
        this.shakePhase += DT;
      }
      const amp = this.shakeEnv;
      const sp = this.shakePhase;

      if (!this.dragState) {
        const baseR = 1.80;
        const bx = Math.cos(this.approachAngle) * baseR;
        const by = Math.sin(this.approachAngle) * baseR;
        const shakeX = Math.sin(sp * 26.0) * 0.34 * amp;
        const shakeY = Math.sin(sp * 20.0) * 0.26 * amp;
        const shakeZ = (1 - Math.cos(sp * 26.0)) * 0.11 * amp;
        this.cupPos = [bx + shakeX, by + shakeY, 1.18 + shakeZ];
        this.cupQ = qNorm(qMul(
          qFromAxisAngle(0, 1, 0, Math.sin(sp * 26.0) * 0.20 * amp),
          qFromAxisAngle(1, 0, 0, -0.04 + Math.sin(sp * 20.0) * 0.16 * amp)
        ));
      }

      this.cupVel = [
        (this.cupPos[0] - prevCupPos[0]) / DT,
        (this.cupPos[1] - prevCupPos[1]) / DT,
        (this.cupPos[2] - prevCupPos[2]) / DT,
      ];
      this.cupAngVel = qDiffAngVel(prevCupQ, this.cupQ, DT);

      const inCupDice = this.dice.filter((d) => d.inCup);
      for (const d of inCupDice) {
        d.vel[2] += GRAVITY * DT;
        d.pos[0] += d.vel[0] * DT;
        d.pos[1] += d.vel[1] * DT;
        d.pos[2] += d.vel[2] * DT;
        d.q = qIntegrate(d.q, d.angVel, DT);
      }

      const contacts = [];
      for (let i = 0; i < inCupDice.length; i++) {
        for (let j = i + 1; j < inCupDice.length; j++) {
          collectPairContact(inCupDice[i], inCupDice[j], contacts, 0.55, 0.22);
        }
      }
      for (const d of inCupDice) {
        for (const c of CORNERS) {
          const wOff = qRotate(d.q, [c[0] * C_CORE, c[1] * C_CORE, c[2] * C_CORE]);
          const wp = [d.pos[0] + wOff[0], d.pos[1] + wOff[1], d.pos[2] + wOff[2]];
          const rel = [wp[0] - this.cupPos[0], wp[1] - this.cupPos[1], wp[2] - this.cupPos[2]];
          const svCup = cross(this.cupAngVel, rel);
          const sv = [this.cupVel[0] + svCup[0], this.cupVel[1] + svCup[1], this.cupVel[2] + svCup[2]];
          const lp = qRotateInv(this.cupQ, rel);
          if (lp[2] < BEVEL) {
            contacts.push({
              a: d, b: null, p: wp, n: qRotate(this.cupQ, [0, 0, 1]),
              pen: BEVEL - lp[2], rest: 0.52, mu: 0.25, surfVel: sv, kind: 'cup',
            });
          }
          if (lp[2] > H_CUP - BEVEL) {
            contacts.push({
              a: d, b: null, p: wp, n: qRotate(this.cupQ, [0, 0, -1]),
              pen: lp[2] - (H_CUP - BEVEL), rest: 0.5, mu: 0.25, surfVel: sv, kind: 'cup',
            });
          }
          const r = Math.hypot(lp[0], lp[1]);
          const rAtZ = R_CUP_BOT + (R_CUP_TOP - R_CUP_BOT) * Math.max(0, Math.min(1, lp[2] / H_CUP));
          if (r > rAtZ - BEVEL && r > 1e-5) {
            contacts.push({
              a: d, b: null, p: wp, n: qRotate(this.cupQ, [-lp[0] / r, -lp[1] / r, 0]),
              pen: r - (rAtZ - BEVEL), rest: 0.52, mu: 0.22, surfVel: sv, kind: 'cup',
            });
          }
        }
      }

      solveContactsPGS(contacts, 6, (kind, intensity) => {
        const now = performance.now();
        if (now - this.lastRattleTs > 65) {
          this.lastRattleTs = now;
          this.onImpact(kind, intensity);
        }
      });

      for (const d of inCupDice) {
        d.vel[0] *= (1 - 0.5 * DT); d.vel[1] *= (1 - 0.5 * DT); d.vel[2] *= (1 - 0.5 * DT);
        d.angVel[0] *= (1 - 0.5 * DT); d.angVel[1] *= (1 - 0.5 * DT); d.angVel[2] *= (1 - 0.5 * DT);
      }
    }

    _stepSpill() {
      const POUR_STEPS = 104;
      const MIN_HOLD_STEPS = 18;
      const MAX_HOLD_STEPS = 120;
      const RETRACT_STEPS = 80;
      const PIVOT_Z = 0.85;
      const MAX_STEPS = 1100;
      const activeDice = this.dice.filter((d) => !d.held);

      this.spillTimer += DT;
      this.spillOpenSteps++;

      const dirX = -Math.cos(this.approachAngle);
      const dirY = -Math.sin(this.approachAngle);
      const tiltAx = -dirY, tiltAy = dirX;
      const prevCupPos = this.cupPos.slice();
      const prevCupQ = this.cupQ.slice();

      if (this.spillPhase === 'pouring') {
        const p = Math.min(1, this.spillOpenSteps / POUR_STEPS);
        const smooth = p * p * (3 - 2 * p);
        const sp = Math.min(1, p * 2.2);
        const smoothS = sp * sp * (3 - 2 * sp);
        const pivot = [
          this.spillStartPivot[0] + dirX * smooth * 0.90,
          this.spillStartPivot[1] + dirY * smooth * 0.90,
          this.spillStartPivot[2] + smooth * 0.84,
        ];
        const tiltQ = qFromAxisAngle(tiltAx, tiltAy, 0, smooth * 2.40);
        this.cupQ = qNorm(qMul(tiltQ, qSlerp(this.spillStartQ, [1, 0, 0, 0], smoothS)));
        const pivOff = qRotate(this.cupQ, [0, 0, PIVOT_Z]);
        this.cupPos = [pivot[0] - pivOff[0], pivot[1] - pivOff[1], pivot[2] - pivOff[2]];
        if (this.spillOpenSteps >= POUR_STEPS) {
          this.spillPhase = 'holding';
          this.holdSteps = 0;
        }
      } else if (this.spillPhase === 'holding') {
        this.holdSteps++;
        const tH = this.holdSteps * DT;
        this.cupPos[2] += Math.sin(tH * 26.0) * 0.24 * DT;
        // Gentle wrist shake if any die is still rolling across mouth gate
        if (this.holdSteps > 24) {
          this.cupPos[0] += dirX * Math.cos(tH * 30.0) * 0.34 * DT;
          this.cupPos[1] += dirY * Math.cos(tH * 30.0) * 0.34 * DT;
        }
      } else if (this.spillPhase === 'retracting') {
        this.retractSteps++;
        const q = Math.min(1, this.retractSteps / RETRACT_STEPS);
        this.cupPos = [
          this.cupPos[0] - dirX * 4.6 * DT,
          this.cupPos[1] - dirY * 4.6 * DT,
          this.cupPos[2] + (4.8 + q * 6.0) * DT,
        ];
        if (this.retractSteps >= RETRACT_STEPS) {
          this.spillPhase = 'done';
          this.cupVisible = false;
        }
      } else {
        this.cupVisible = false;
      }

      this.cupVel = [
        (this.cupPos[0] - prevCupPos[0]) / DT,
        (this.cupPos[1] - prevCupPos[1]) / DT,
        (this.cupPos[2] - prevCupPos[2]) / DT,
      ];
      this.cupAngVel = qDiffAngVel(prevCupQ, this.cupQ, DT);

      for (const d of activeDice) {
        d.vel[2] += GRAVITY * DT;
        d.pos[0] += d.vel[0] * DT;
        d.pos[1] += d.vel[1] * DT;
        d.pos[2] += d.vel[2] * DT;
        d.q = qIntegrate(d.q, d.angVel, DT);
      }

      const contacts = [];
      for (let i = 0; i < activeDice.length; i++) {
        for (let j = i + 1; j < activeDice.length; j++) {
          collectPairContact(activeDice[i], activeDice[j], contacts, 0.45, 0.28);
        }
      }

      const cupCollisionActive = this.spillPhase === 'pouring' || this.spillPhase === 'holding';
      const touchingFloor = new Set();
      for (const d of activeDice) {
        let minCornerZ = Infinity;
        for (const c of CORNERS) {
          const wOff = qRotate(d.q, [c[0] * C_CORE, c[1] * C_CORE, c[2] * C_CORE]);
          const wp = [d.pos[0] + wOff[0], d.pos[1] + wOff[1], d.pos[2] + wOff[2]];
          const rel = [wp[0] - this.cupPos[0], wp[1] - this.cupPos[1], wp[2] - this.cupPos[2]];
          const lp = qRotateInv(this.cupQ, rel);
          if (lp[2] - BEVEL < minCornerZ) minCornerZ = lp[2] - BEVEL;

          // Strict cup containment for every die that has not yet completely cleared the mouth gate plane
          if (!d.exitedCup && cupCollisionActive) {
            const svCup = cross(this.cupAngVel, rel);
            const sv = [this.cupVel[0] + svCup[0], this.cupVel[1] + svCup[1], this.cupVel[2] + svCup[2]];
            if (lp[2] < BEVEL) {
              contacts.push({
                a: d, b: null, p: wp, n: qRotate(this.cupQ, [0, 0, 1]),
                pen: BEVEL - lp[2], rest: 0.35, mu: 0.10, surfVel: sv, kind: 'cup',
              });
            }
            if (lp[2] <= H_CUP + 0.04) {
              const r = Math.hypot(lp[0], lp[1]);
              const tCone = Math.max(0, Math.min(1, lp[2] / H_CUP));
              const rAtZ = R_CUP_BOT + (R_CUP_TOP - R_CUP_BOT) * tCone;
              if (r > rAtZ - BEVEL && r > 1e-5) {
                // Smoothly guide upper lip corners inward + forward out the mouth rather than poking sideways
                const lipZ = lp[2] > H_CUP - 0.08 ? 0.24 : 0.0;
                const localN = norm3([-lp[0] / r, -lp[1] / r, lipZ]);
                contacts.push({
                  a: d, b: null, p: wp, n: qRotate(this.cupQ, localN),
                  pen: r - (rAtZ - BEVEL), rest: 0.35, mu: 0.08, surfVel: sv, kind: 'cup',
                });
              }
            }
          }

          if (wp[2] < BEVEL) {
            touchingFloor.add(d);
            contacts.push({
              a: d, b: null, p: [wp[0], wp[1], wp[2] - BEVEL], n: [0, 0, 1],
              pen: BEVEL - wp[2], rest: 0.30, mu: 0.48, surfVel: [0, 0, 0], kind: 'felt',
            });
          }

          const rXY = Math.hypot(wp[0], wp[1]);
          const maxR = R_FELT - BEVEL - 0.12;
          if (rXY > maxR && rXY > 1e-5) {
            const nx = -wp[0] / rXY, ny = -wp[1] / rXY, nz = wp[2] < 0.18 ? 0.12 : 0.0;
            const nl = Math.hypot(nx, ny, nz);
            contacts.push({
              a: d, b: null, p: wp, n: [nx / nl, ny / nl, nz / nl],
              pen: rXY - maxR, rest: 0.42, mu: 0.22, surfVel: [0, 0, 0], kind: 'rim',
            });
          }
        }

        // Invisible barrier gate at cup mouth: a die only exits once ALL 8 corners clear the mouth plane
        if (!d.exitedCup) {
          if (minCornerZ > H_CUP + 0.04) {
            d.exitedCup = true;
          } else if (cupCollisionActive) {
            // Hard cylinder containment clamp up through mouth lip so zero dice can pierce side wall
            const lc = qRotateInv(this.cupQ, [d.pos[0] - this.cupPos[0], d.pos[1] - this.cupPos[1], d.pos[2] - this.cupPos[2]]);
            let fix = false;
            if (lc[2] < H) { lc[2] = H; fix = true; }
            const rC = Math.hypot(lc[0], lc[1]);
            const rMaxC = (R_CUP_BOT + (R_CUP_TOP - R_CUP_BOT) * Math.max(0, Math.min(1, lc[2] / H_CUP))) - H * 0.96;
            if (lc[2] <= H_CUP + 0.05 && rC > rMaxC && rC > 1e-5) {
              lc[0] *= rMaxC / rC;
              lc[1] *= rMaxC / rC;
              fix = true;
            }
            if (fix) {
              const wc = qRotate(this.cupQ, lc);
              d.pos[0] = this.cupPos[0] + wc[0];
              d.pos[1] = this.cupPos[1] + wc[1];
              d.pos[2] = this.cupPos[2] + wc[2];
            }
          }
        }
      }

      // Only start cup retract animation AFTER all 5 active dice have completely exited the cup volume & mouth gate
      if (this.spillPhase === 'holding') {
        const allExited = activeDice.every((d) => d.exitedCup);
        if ((allExited && this.holdSteps >= MIN_HOLD_STEPS) || this.holdSteps >= MAX_HOLD_STEPS) {
          for (const d of activeDice) d.exitedCup = true;
          this.spillPhase = 'retracting';
          this.retractSteps = 0;
        }
      }

      solveContactsPGS(contacts, 8, (kind, intensity) => {
        const now = performance.now();
        if (now - this.lastRattleTs > 45) {
          this.lastRattleTs = now;
          this.onImpact(kind, intensity);
        }
      });

      let allAsleep = this.spillOpenSteps > 140 && activeDice.length > 0;
      if (activeDice.length === 0) allAsleep = true;

      for (const d of activeDice) {
        const floorDamp = touchingFloor.has(d) ? 3.2 : 0.45;
        const rotDamp = touchingFloor.has(d) ? 3.5 : 0.45;
        d.vel[0] *= (1 - floorDamp * DT);
        d.vel[1] *= (1 - floorDamp * DT);
        d.vel[2] *= (1 - 0.3 * DT);
        d.angVel[0] *= (1 - rotDamp * DT);
        d.angVel[1] *= (1 - rotDamp * DT);
        d.angVel[2] *= (1 - rotDamp * DT);

        const linSp = Math.hypot(d.vel[0], d.vel[1], d.vel[2]);
        const angSp = Math.hypot(d.angVel[0], d.angVel[1], d.angVel[2]);
        const top = getTopFace(d.q);

        if (this.spillOpenSteps > 220 && ((d.pos[2] > H + 0.08 && linSp < 0.25) || (top.dot < 0.98 && linSp < 0.12 && angSp < 0.35))) {
          const rng = this.rng || Math.random;
          const cr = Math.hypot(d.pos[0], d.pos[1]) || 1;
          d.vel[0] += (-d.pos[0] / cr) * 1.4 + (rng() - 0.5) * 0.6;
          d.vel[1] += (-d.pos[1] / cr) * 1.4 + (rng() - 0.5) * 0.6;
          d.angVel[0] += (rng() - 0.5) * 4.5;
          d.angVel[1] += (rng() - 0.5) * 4.5;
        }

        if (linSp > 0.045 || angSp > 0.14 || top.dot < 0.996 || d.pos[2] > H + 0.05) {
          allAsleep = false;
        }
      }

      return allAsleep || this.spillOpenSteps >= MAX_STEPS;
    }

    _finishRoll() {
      // Snap micro-tilt cleanly to exact vertical face while preserving yaw & physical position
      for (let i = 0; i < this.dice.length; i++) {
        const d = this.dice[i];
        if (!d.held) {
          if (d.visRelQ) {
            d.q = qNorm(qMul(d.q, d.visRelQ));
            d.visRelQ = [1, 0, 0, 0];
          }
          const top = getTopFace(d.q);
          const wantedVal = this._targetValues && this._targetValues[i];
          d.pos[2] = H;
          d.vel = [0, 0, 0];
          d.angVel = [0, 0, 0];
          const uWorld = qRotate(d.q, [1, 0, 0]);
          const yaw = Math.atan2(uWorld[1], uWorld[0]);
          if (wantedVal && top.val !== wantedVal) {
            d.q = qForFaceAndYaw(wantedVal, yaw);
          } else {
            const localUp = FACE_DEFS.find((f) => f.val === top.val).n;
            const curUpWorld = qRotate(d.q, localUp);
            const alignAxis = cross(curUpWorld, [0, 0, 1]);
            const alignSin = Math.hypot(alignAxis[0], alignAxis[1], alignAxis[2]);
            if (alignSin > 1e-4 && top.dot < 0.99999) {
              const alignAngle = Math.asin(Math.min(1, alignSin));
              d.q = qNorm(qMul(qFromAxisAngle(alignAxis[0], alignAxis[1], alignAxis[2], alignAngle), d.q));
            } else if (top.dot < 0.5) {
              d.q = qForFaceAndYaw(top.val, yaw);
            }
          }
          d.value = getTopFace(d.q).val;
        }
      }
      this._targetValues = null;
      this.mode = 'idle';
      this.cupVisible = false;
      this.cupAlpha = 0;
      this._snapDisplayToTargets();
      const values = this.dice.map((d) => d.value);
      const cb = this._pendingSettledCb;
      this._pendingSettledCb = null;
      const onceCbs = this._onceSettledCbs.splice(0);
      this.onCupStateChange('idle');
      if (cb) cb(values);
      for (const fn of onceCbs) fn(values);
      this.onRollSettled(values);
    }

    // --- 3D Canvas Rendering --------------------------------------------------
    render() {
      if (!this._inResize && this.canvas) {
        const cw = this.canvas.clientWidth;
        const ch = this.canvas.clientHeight;
        if (cw >= 60 && ch >= 60 && (Math.abs(Math.round(cw) - this.width) > 1 || Math.abs(Math.round(ch) - this.height) > 1)) {
          this.resize();
          return;
        }
      }
      const ctx = this.ctx;
      const w = this.width, h = this.height;
      if (!this.trayCache) {
        this.trayCache = buildTrayCaches(w, h, this.dpr, this.isLight);
      }

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      // 1. Back rim + green felt floor
      ctx.drawImage(this.trayCache.back, 0, 0);
      ctx.scale(this.dpr, this.dpr);

      const project = makeProjector(w, h);
      this._hitPolys = [];

      const boardDice = this.dice.filter((d) => !d.held && !d.inCup);
      const heldDice = this.dice.filter((d) => d.held);

      // 2. Shadows on the green felt (strictly clipped inside felt circle so rim stays clean!)
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const p = project([Math.cos(a) * R_FELT, Math.sin(a) * R_FELT, 0.002]);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.clip();

      if (this.cupVisible) {
        const cupFloorP = project([this.cupPos[0] - 0.55, this.cupPos[1] - 0.45, 0.004]);
        ctx.beginPath();
        ctx.ellipse(cupFloorP.x, cupFloorP.y, 1.35 * cupFloorP.scale, 0.80 * cupFloorP.scale, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(5, 14, 8, 0.30)';
        ctx.fill();
      }
      const visibleBoardDice = boardDice.filter((d) => {
        if (!this.cupVisible) return true;
        if (this.mode !== 'spilling') return false;
        if (d.exitedCup || this.spillPhase === 'retracting' || this.spillPhase === 'done') return true;
        // Only reveal a pouring die once its center reaches the mouth opening itself (never inside the barrel)
        const p = d.dispPos || d.pos;
        const lc = qRotateInv(this.cupQ, [p[0] - this.cupPos[0], p[1] - this.cupPos[1], p[2] - this.cupPos[2]]);
        return lc[2] > H_CUP - 0.04;
      });
      for (const d of visibleBoardDice) {
        this._drawDieShadow(ctx, d, project, false);
      }
      if (this.mode === 'idle') {
        for (const d of visibleBoardDice) {
          if (this.celebrateTimer > 0) {
            const pulse = 0.55 + 0.35 * Math.sin(this.celebrateTimer * 12);
            this._drawFloorHighlight(ctx, d, project, `rgba(255, 210, 96, ${pulse.toFixed(2)})`);
          } else if (d.tipSuggest || d.hover) {
            this._drawFloorHighlight(ctx, d, project, d.tipSuggest ? 'rgba(92, 214, 157, 0.78)' : 'rgba(240, 163, 92, 0.84)');
          }
        }
      }
      ctx.restore();

      const sortBackToFront = (arr) => {
        arr.sort((a, b) => {
          const ap = a.dispPos || a.pos;
          const bp = b.dispPos || b.pos;
          const da = (ap[0] - CAM_POS[0]) ** 2 + (ap[1] - CAM_POS[1]) ** 2 + (ap[2] - CAM_POS[2]) ** 2;
          const db = (bp[0] - CAM_POS[0]) ** 2 + (bp[1] - CAM_POS[1]) ** 2 + (bp[2] - CAM_POS[2]) ** 2;
          return db - da;
        });
      };

      // Split visible board dice into bowl-interior dice (occluded behind front wooden rim) and high/mouth dice
      const lowBoardDice = [];
      const highBoardDice = [];
      for (const d of visibleBoardDice) {
        const p = d.dispPos || d.pos;
        if (p[2] > H_RIM * 0.90 || (this.cupVisible && !d.exitedCup)) highBoardDice.push(d);
        else lowBoardDice.push(d);
      }

      // 3. Draw board dice inside the bowl BEFORE the front wooden rim
      sortBackToFront(lowBoardDice);
      for (const d of lowBoardDice) {
        this._drawDie3D(ctx, d, project);
      }

      // 4. Draw raised FRONT beechwood rim on top of bowl-interior dice for true 3D occlusion!
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.trayCache.front, 0, 0);
      ctx.restore();

      // 5. Draw 100% opaque leather cup interleaved per-quad in true 3D depth with high/emerging dice
      if (this.cupVisible) {
        this._drawCupOpaque(ctx, project, highBoardDice);
      } else {
        sortBackToFront(highBoardDice);
        for (const d of highBoardDice) this._drawDie3D(ctx, d, project);
      }

      // 6. Held 3D dice in centered sorted row directly below the wooden tray
      for (const d of heldDice) {
        this._drawDieShadow(ctx, d, project, true);
      }
      if (this.mode === 'idle') {
        for (const d of heldDice) {
          if (this.celebrateTimer > 0) {
            const pulse = 0.55 + 0.35 * Math.sin(this.celebrateTimer * 12);
            this._drawFloorHighlight(ctx, d, project, `rgba(255, 210, 96, ${pulse.toFixed(2)})`);
          } else if (d.tipSuggest || d.hover) {
            this._drawFloorHighlight(ctx, d, project, d.tipSuggest ? 'rgba(92, 214, 157, 0.78)' : 'rgba(240, 163, 92, 0.84)');
          } else {
            this._drawFloorHighlight(ctx, d, project, 'rgba(240, 163, 92, 0.36)');
          }
        }
      }
      sortBackToFront(heldDice);
      for (const d of heldDice) {
        this._drawDie3D(ctx, d, project);
      }

      ctx.restore();
    }

    _drawDieShadow(ctx, d, project, isTabletop = false) {
      const pPos = d.dispPos || d.pos;
      const pQ = d.dispQ || d.q;
      const zClear = Math.max(0, pPos[2] - H);
      const shiftScale = (pPos[2] / LIGHT_DIR[2]) * 0.78;
      const sx = pPos[0] - LIGHT_DIR[0] * shiftScale * 0.68;
      const sy = pPos[1] - LIGHT_DIR[1] * shiftScale * 0.68;

      const pts = [];
      for (const c of CORNERS) {
        const wOff = qRotate(pQ, [c[0] * H * 0.96, c[1] * H * 0.96, c[2] * H * 0.96]);
        const wx = pPos[0] + wOff[0];
        const wy = pPos[1] + wOff[1];
        const wz = Math.max(0, pPos[2] + wOff[2]);
        const projX = wx - (LIGHT_DIR[0] / LIGHT_DIR[2]) * wz * 0.85;
        const projY = wy - (LIGHT_DIR[1] / LIGHT_DIR[2]) * wz * 0.85;
        pts.push(project([projX, projY, 0.004]));
      }
      const hull = convexHull2D(pts);
      if (hull.length < 3) return;

      const pShadowC = project([sx, sy, 0.004]);
      ctx.save();
      ctx.beginPath();
      hull.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      const baseAlpha = isTabletop ? (this.isLight ? 0.24 : 0.46) : 0.44;
      const alpha = Math.max(0.14, baseAlpha - zClear * 0.14);
      ctx.fillStyle = isTabletop && this.isLight
        ? `rgba(28, 18, 10, ${alpha.toFixed(3)})`
        : `rgba(6, 18, 10, ${alpha.toFixed(3)})`;
      ctx.shadowColor = `rgba(5, 14, 8, ${(alpha * 0.85).toFixed(3)})`;
      ctx.shadowBlur = 4 + zClear * 6;
      ctx.fill();

      if (zClear < 0.25) {
        const pBase = project([pPos[0] - 0.04, pPos[1] - 0.03, 0.005]);
        const rx = H * 1.05 * pBase.scale;
        ctx.beginPath();
        ctx.ellipse(pBase.x, pBase.y, rx, rx * 0.72, 0, 0, Math.PI * 2);
        ctx.fillStyle = isTabletop && this.isLight ? 'rgba(28, 18, 10, 0.16)' : 'rgba(4, 12, 7, 0.28)';
        ctx.shadowBlur = 0;
        ctx.fill();
      }
      ctx.restore();
      void pShadowC;
    }

    _drawFloorHighlight(ctx, d, project, color) {
      const pPos = d.dispPos || d.pos;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        const p = project([pPos[0] + Math.cos(a) * (H * 1.38), pPos[1] + Math.sin(a) * (H * 1.38), 0.006]);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.6;
      ctx.fillStyle = color.replace(/[\d.]+\)$/, '0.16)');
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    _drawDie3D(ctx, d, project) {
      const pPos = d.dispPos || d.pos;
      const pQ = d.dispQ || d.q;
      const visible = [];
      const allProjPts = [];

      for (const f of DIE_FACETS) {
        const wn = qRotate(pQ, f.normal);
        const wc = qRotate(pQ, f.center);
        const worldC = [pPos[0] + wc[0], pPos[1] + wc[1], pPos[2] + wc[2]];
        const toCam = [CAM_POS[0] - worldC[0], CAM_POS[1] - worldC[1], CAM_POS[2] - worldC[2]];
        if (dot(wn, toCam) <= 0.01) continue;

        const screenPts = [];
        for (const v of f.pts) {
          const wv = qRotate(pQ, v);
          const sp = project([pPos[0] + wv[0], pPos[1] + wv[1], pPos[2] + wv[2]]);
          screenPts.push(sp);
          allProjPts.push(sp);
        }

        const diff = Math.max(0, dot(wn, LIGHT_DIR));
        const b = 0.24 + diff * 0.76;
        const spec = f.isFlatCenter ? 0.04 : Math.pow(Math.max(0, dot(wn, HALF_VEC)), 24) * 0.38;
        const distSq = toCam[0] * toCam[0] + toCam[1] * toCam[1] + toCam[2] * toCam[2];

        visible.push({
          pts: screenPts,
          color: shadeWoodColor(b, spec, 0, true, d.id),
          isFlatCenter: f.isFlatCenter,
          faceVal: f.faceVal,
          faceDef: f.faceDef,
          bright: b,
          distSq,
        });
      }

      if (!visible.length) return;

      const hull = convexHull2D(allProjPts);
      if (hull.length >= 3) {
        ctx.save();
        ctx.beginPath();
        hull.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.fillStyle = d.id === 0 ? '#8A120A' : '#B57D0B';
        ctx.fill();
        ctx.restore();
      }

      // Full 3D 8-corner silhouette hull so clicking/hovering any side, corner, or face registers
      const fullCornerPts = [];
      const hHit = H * 1.04;
      for (const c of CORNERS) {
        const wv = qRotate(pQ, [c[0] * hHit, c[1] * hHit, c[2] * hHit]);
        fullCornerPts.push(project([pPos[0] + wv[0], pPos[1] + wv[1], pPos[2] + wv[2]]));
      }
      const hitPoly = convexHull2D(fullCornerPts);
      const centerSc = project(pPos);
      if (hitPoly.length >= 3) {
        this._hitPolys.push({ id: d.id, poly: hitPoly, cx: centerSc.x, cy: centerSc.y });
      }

      visible.sort((a, b) => b.distSq - a.distSq);

      for (const vf of visible) {
        ctx.beginPath();
        ctx.moveTo(vf.pts[0].x, vf.pts[0].y);
        ctx.lineTo(vf.pts[1].x, vf.pts[1].y);
        ctx.lineTo(vf.pts[2].x, vf.pts[2].y);
        ctx.lineTo(vf.pts[3].x, vf.pts[3].y);
        ctx.closePath();
        ctx.fillStyle = vf.color;
        ctx.fill();
        ctx.lineWidth = 0.65;
        ctx.strokeStyle = vf.color;
        ctx.stroke();

        if (vf.isFlatCenter) {
          this._drawFaceGrainAndPips(ctx, pPos, pQ, vf.faceDef, vf.bright, project, d.id);
        }
      }
    }

    _drawFaceGrainAndPips(ctx, pPos, pQ, faceDef, bright, project, dieId = 0) {
      const nW = qRotate(pQ, faceDef.n);
      const uW = qRotate(pQ, faceDef.u);
      const vW = qRotate(pQ, faceDef.v);
      const faceCenter = [
        pPos[0] + nW[0] * (H + 0.002),
        pPos[1] + nW[1] * (H + 0.002),
        pPos[2] + nW[2] * (H + 0.002),
      ];

      // Subtle lacquered grain highlights on face
      ctx.save();
      ctx.strokeStyle = dieId === 0
        ? `rgba(85, 8, 6, ${(0.07 + bright * 0.03).toFixed(2)})`
        : `rgba(145, 92, 6, ${(0.07 + bright * 0.03).toFixed(2)})`;
      ctx.lineWidth = 0.7;
      for (const offsetV of [-0.42, 0.06, 0.48]) {
        const p0 = project([
          faceCenter[0] - uW[0] * C_CORE * 0.85 + vW[0] * C_CORE * offsetV,
          faceCenter[1] - uW[1] * C_CORE * 0.85 + vW[1] * C_CORE * offsetV,
          faceCenter[2] - uW[2] * C_CORE * 0.85 + vW[2] * C_CORE * offsetV,
        ]);
        const p1 = project([
          faceCenter[0] + uW[0] * C_CORE * 0.85 + vW[0] * C_CORE * (offsetV + 0.08),
          faceCenter[1] + uW[1] * C_CORE * 0.85 + vW[1] * C_CORE * (offsetV + 0.08),
          faceCenter[2] + uW[2] * C_CORE * 0.85 + vW[2] * C_CORE * (offsetV + 0.08),
        ]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }

      // True 3D perspective circular pips (12-vertex 3D ring on the face plane!)
      const pips = PIP_LAYOUTS[faceDef.val];
      const pipR = C_CORE * 0.215;
      for (const [pu, pv] of pips) {
        const pc = [
          faceCenter[0] + uW[0] * (pu * C_CORE) + vW[0] * (pv * C_CORE),
          faceCenter[1] + uW[1] * (pu * C_CORE) + vW[1] * (pv * C_CORE),
          faceCenter[2] + uW[2] * (pu * C_CORE) + vW[2] * (pv * C_CORE),
        ];
        ctx.beginPath();
        for (let k = 0; k < 12; k++) {
          const ang = (k / 12) * Math.PI * 2;
          const ca = Math.cos(ang) * pipR;
          const sa = Math.sin(ang) * pipR;
          const sp = project([
            pc[0] + uW[0] * ca + vW[0] * sa,
            pc[1] + uW[1] * ca + vW[1] * sa,
            pc[2] + uW[2] * ca + vW[2] * sa,
          ]);
          if (k === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        }
        ctx.closePath();
        ctx.fillStyle = dieId === 0
          ? (bright > 0.5 ? '#FFF9EE' : '#EAE0CE')
          : (bright > 0.5 ? '#540F0B' : '#330805');
        ctx.fill();
      }
      ctx.restore();
    }

    // 100% Opaque stitched leather dice cup — true 3D rolled leather rim with per-quad occlusion against high/emerging dice
    _drawCupOpaque(ctx, project, extraDice = []) {
      const N_SEG = 32;
      const rMid = (R_CUP_BOT + R_CUP_TOP) * 0.5;
      // Full closed-thickness 3D cross-section profile around the cup barrel, rolled lip, and interior velvet wall:
      // [r, z, nr, nz, material: 'outer' | 'collar' | 'inner']
      const profile = [
        { r: R_CUP_BOT,          z: 0.00,          nr:  0.98, nz: -0.18, mat: 'outer' },
        { r: rMid,               z: H_CUP * 0.48,  nr:  0.99, nz: -0.10, mat: 'outer' },
        { r: R_CUP_TOP - 0.01,   z: H_CUP - 0.09,  nr:  0.99, nz: -0.08, mat: 'outer' },
        { r: R_CUP_TOP + 0.045,  z: H_CUP - 0.03,  nr:  0.86, nz:  0.50, mat: 'collar' },
        { r: R_CUP_TOP + 0.015,  z: H_CUP + 0.035, nr:  0.15, nz:  0.98, mat: 'collar' },
        { r: R_CUP_TOP - 0.055,  z: H_CUP + 0.015, nr: -0.78, nz:  0.62, mat: 'collar' },
        { r: R_CUP_TOP - 0.075,  z: H_CUP - 0.06,  nr: -0.99, nz:  0.10, mat: 'inner' },
        { r: rMid - 0.07,        z: H_CUP * 0.48,  nr: -0.99, nz:  0.10, mat: 'inner' },
        { r: R_CUP_BOT - 0.07,   z: 0.04,          nr: -0.98, nz:  0.18, mat: 'inner' },
      ];

      const allQuads = [];

      for (let i = 0; i < N_SEG; i++) {
        const a0 = (i / N_SEG) * Math.PI * 2;
        const a1 = ((i + 1) / N_SEG) * Math.PI * 2;
        const aMid = 0.5 * (a0 + a1);
        const ca0 = Math.cos(a0), sa0 = Math.sin(a0);
        const ca1 = Math.cos(a1), sa1 = Math.sin(a1);
        const cm = Math.cos(aMid), sm = Math.sin(aMid);

        for (let k = 0; k < profile.length - 1; k++) {
          const pA = profile[k], pB = profile[k + 1];
          const lv00 = [ca0 * pA.r, sa0 * pA.r, pA.z];
          const lv10 = [ca1 * pA.r, sa1 * pA.r, pA.z];
          const lv11 = [ca1 * pB.r, sa1 * pB.r, pB.z];
          const lv01 = [ca0 * pB.r, sa0 * pB.r, pB.z];

          const nr = 0.5 * (pA.nr + pB.nr);
          const nz = 0.5 * (pA.nz + pB.nz);
          const nWorld = qRotate(this.cupQ, norm3([cm * nr, sm * nr, nz]));
          const midLocal = [cm * 0.5 * (pA.r + pB.r), sm * 0.5 * (pA.r + pB.r), 0.5 * (pA.z + pB.z)];
          const midW = qRotate(this.cupQ, midLocal);
          const cW = [this.cupPos[0] + midW[0], this.cupPos[1] + midW[1], this.cupPos[2] + midW[2]];
          const toCam = norm3([CAM_POS[0] - cW[0], CAM_POS[1] - cW[1], CAM_POS[2] - cW[2]]);
          if (dot(nWorld, toCam) < -0.12) continue;

          const pts = [lv00, lv10, lv11, lv01].map((lv) => {
            const wv = qRotate(this.cupQ, lv);
            return project([this.cupPos[0] + wv[0], this.cupPos[1] + wv[1], this.cupPos[2] + wv[2]]);
          });
          const distSq = (CAM_POS[0] - cW[0]) ** 2 + (CAM_POS[1] - cW[1]) ** 2 + (CAM_POS[2] - cW[2]) ** 2;

          let color;
          const mat = pB.mat === 'collar' || pA.mat === 'collar' ? 'collar' : pB.mat;
          if (mat === 'inner') {
            const depthShade = k >= 7 ? 0.55 : 0.90;
            const b = (0.16 + Math.max(0, dot(nWorld, LIGHT_DIR)) * 0.34) * depthShade;
            color = `rgb(${Math.round(22 + b * 48)},${Math.round(8 + b * 16)},${Math.round(10 + b * 18)})`;
          } else if (mat === 'collar') {
            // Subtle warm rolled saddle-leather lip without glowing neon contrast
            const b = 0.25 + Math.max(0, dot(nWorld, LIGHT_DIR)) * 0.75;
            const spec = Math.pow(Math.max(0, dot(nWorld, HALF_VEC)), 20) * 0.16;
            const rC = Math.min(255, Math.round(62 + b * 82 + spec * 36));
            const gC = Math.min(255, Math.round(37 + b * 52 + spec * 24));
            const bC = Math.min(255, Math.round(22 + b * 32 + spec * 14));
            color = `rgb(${rC},${gC},${bC})`;
          } else {
            const b = 0.24 + Math.max(0, dot(nWorld, LIGHT_DIR)) * 0.76;
            const spec = Math.pow(Math.max(0, dot(nWorld, HALF_VEC)), 18) * 0.22;
            const rC = Math.min(255, Math.round(48 + b * 74 + spec * 40));
            const gC = Math.min(255, Math.round(28 + b * 44 + spec * 26));
            const bC = Math.min(255, Math.round(18 + b * 28 + spec * 16));
            color = `rgb(${rC},${gC},${bC})`;
          }

          allQuads.push({ pts, color, distSq });
        }
      }

      // Interior dark floor cap & exterior solid leather bottom cap (each included only when facing camera)
      const nBottomExt = qRotate(this.cupQ, [0, 0, -1]);
      const toBot = norm3([CAM_POS[0] - this.cupPos[0], CAM_POS[1] - this.cupPos[1], CAM_POS[2] - this.cupPos[2]]);
      if (dot(nBottomExt, toBot) > 0) {
        const floorPts = [];
        for (let i = 0; i < N_SEG; i++) {
          const a = (i / N_SEG) * Math.PI * 2;
          const wv = qRotate(this.cupQ, [Math.cos(a) * R_CUP_BOT, Math.sin(a) * R_CUP_BOT, 0.0]);
          floorPts.push(project([this.cupPos[0] + wv[0], this.cupPos[1] + wv[1], this.cupPos[2] + wv[2]]));
        }
        const bExt = 0.24 + Math.max(0, dot(nBottomExt, LIGHT_DIR)) * 0.76;
        const botDistSq = (CAM_POS[0] - this.cupPos[0]) ** 2 + (CAM_POS[1] - this.cupPos[1]) ** 2 + (CAM_POS[2] - this.cupPos[2]) ** 2;
        allQuads.push({
          pts: floorPts,
          color: `rgb(${Math.round(44 + bExt * 68)},${Math.round(25 + bExt * 40)},${Math.round(16 + bExt * 26)})`,
          distSq: botDistSq,
        });
      } else {
        const innerFloorPts = [];
        for (let i = 0; i < N_SEG; i++) {
          const a = (i / N_SEG) * Math.PI * 2;
          const wv = qRotate(this.cupQ, [Math.cos(a) * (R_CUP_BOT - 0.07), Math.sin(a) * (R_CUP_BOT - 0.07), 0.04]);
          innerFloorPts.push(project([this.cupPos[0] + wv[0], this.cupPos[1] + wv[1], this.cupPos[2] + wv[2]]));
        }
        const botInDistSq = (CAM_POS[0] - this.cupPos[0]) ** 2 + (CAM_POS[1] - this.cupPos[1]) ** 2 + (CAM_POS[2] - this.cupPos[2]) ** 2;
        allQuads.push({
          pts: innerFloorPts,
          color: '#190809',
          distSq: botInDistSq,
        });
      }

      // Interleave visible emerging/airborne dice into unified back-to-front depth sort
      for (const d of extraDice) {
        const p = d.dispPos || d.pos;
        const distSq = (CAM_POS[0] - p[0]) ** 2 + (CAM_POS[1] - p[1]) ** 2 + (CAM_POS[2] - p[2]) ** 2;
        allQuads.push({ kind: 'die', d, distSq });
      }

      // Single unified back-to-front depth sort guarantees exact real-life occlusion of the lip, barrel & dice
      allQuads.sort((a, b) => b.distSq - a.distSq);

      ctx.save();
      ctx.globalAlpha = 1.0;
      for (const q of allQuads) {
        if (q.kind === 'die') {
          this._drawDie3D(ctx, q.d, project);
          continue;
        }
        ctx.beginPath();
        q.pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.fillStyle = q.color;
        ctx.fill();
        ctx.lineWidth = 0.65;
        ctx.strokeStyle = q.color;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // Monotone-chain 2D convex hull for projected die footprint & shadow
  function convexHull2D(points) {
    if (points.length <= 3) return points;
    const pts = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
    const cross2 = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }
export default DicePhysicsEngine;
