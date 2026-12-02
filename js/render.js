/* Estrutura 2D — desenho do modelo e dos resultados no canvas. */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});
  const U = () => FT.units;
  const fmt = (v, s) => FT.fmt(v, s);

  const C = {
    grid: '#dfe4ee', gridMajor: '#c9d1df', axis: '#9aa7bd',
    bar: '#2b3a55', barSel: '#1c7ed6', barHover: '#4dabf7', node: '#1f2a3d',
    support: '#56657f', load: '#e8590c', react: '#2b8a3e',
    N: ['#1971c2', '#e03131'], V: ['#0c8599', '#e8590c'], M: ['#7048e8', '#7048e8'],
    deform: '#1c7ed6', ghost: '#c3cad8', text: '#1d2433', bad: '#e03131',
  };
  FT.colors = C;

  function toS(v, x, y) { return [v.ox + x * v.s, v.oy - y * v.s]; }

  function label(ctx, txt, x, y, color, align = 'center', base = 'middle', bold = false) {
    ctx.font = `${bold ? '600 ' : ''}12px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = align; ctx.textBaseline = base;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 4;
    ctx.strokeText(txt, x, y);
    ctx.fillStyle = color || C.text;
    ctx.fillText(txt, x, y);
  }

  function arrow(ctx, x1, y1, x2, y2, color, w = 2, head = 9) {
    const a = Math.atan2(y2 - y1, x2 - x1);
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - Math.cos(a) * head * 0.6, y2 - Math.sin(a) * head * 0.6); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(a - 0.38), y2 - head * Math.sin(a - 0.38));
    ctx.lineTo(x2 - head * Math.cos(a + 0.38), y2 - head * Math.sin(a + 0.38));
    ctx.closePath(); ctx.fill();
  }

  function momentArrow(ctx, x, y, val, color, r = 15) {
    // anti-horário positivo (na tela, y para baixo: sentido inverso)
    const ccw = val > 0;
    const a0 = Math.PI * 0.75, a1 = Math.PI * 0.75 + Math.PI * 1.5;
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, -a1, -a0, false);
    ctx.stroke();
    const end = ccw ? -a0 : -a1;
    const ex = x + r * Math.cos(end), ey = y + r * Math.sin(end);
    const tang = end + (ccw ? -Math.PI / 2 : Math.PI / 2);
    ctx.beginPath(); ctx.moveTo(ex + 8 * Math.cos(tang), ey + 8 * Math.sin(tang));
    ctx.lineTo(ex + 4 * Math.cos(tang + 2.2), ey + 4 * Math.sin(tang + 2.2));
    ctx.lineTo(ex + 4 * Math.cos(tang - 2.2), ey + 4 * Math.sin(tang - 2.2));
    ctx.closePath(); ctx.fill();
  }

  function drawGrid(ctx, W, H, v, grid) {
    let g = grid > 0 ? grid : 1000;
    while (g * v.s < 12) g *= 2;
    while (g * v.s > 120) g /= 2;
    const x0 = Math.floor((0 - v.ox) / v.s / g) * g, x1 = (W - v.ox) / v.s;
    const y0 = Math.floor((v.oy - H) / v.s / g) * g, y1 = v.oy / v.s;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.strokeStyle = C.grid;
    for (let x = x0; x <= x1; x += g) { const sx = Math.round(v.ox + x * v.s) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, H); }
    for (let y = y0; y <= y1; y += g) { const sy = Math.round(v.oy - y * v.s) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(W, sy); }
    ctx.stroke();
    ctx.beginPath(); ctx.strokeStyle = C.axis; ctx.lineWidth = 1;
    const ax = Math.round(v.ox) + 0.5, ay = Math.round(v.oy) + 0.5;
    ctx.moveTo(ax, 0); ctx.lineTo(ax, H); ctx.moveTo(0, ay); ctx.lineTo(W, ay); ctx.stroke();
    // indicador de eixos
    arrow(ctx, 18, H - 18, 52, H - 18, '#7a879c', 1.5, 7);
    arrow(ctx, 18, H - 18, 18, H - 52, '#7a879c', 1.5, 7);
    label(ctx, 'X', 60, H - 18, '#7a879c'); label(ctx, 'Y', 18, H - 60, '#7a879c');
  }

  function nodeAway(model, node) {
    let ax = 0, ay = 0;
    for (const b of model.bars) {
      let o = null;
      if (b.n1 === node.id) o = b.n2; else if (b.n2 === node.id) o = b.n1; else continue;
      const n = model._nodeMap.get(o);
      const dx = n.x - node.x, dy = n.y - node.y, L = Math.hypot(dx, dy) || 1;
      ax += dx / L; ay += dy / L;
    }
    const L = Math.hypot(ax, ay);
    return L < 1e-6 ? [0, -1] : [-ax / L, -ay / L];
  }

  function hatch(ctx, half, y) {
    ctx.beginPath(); ctx.moveTo(-half, y); ctx.lineTo(half, y); ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -half + 3; x <= half; x += 6) { ctx.moveTo(x, y); ctx.lineTo(x - 6, y + 6); }
    ctx.stroke();
  }

  /* Glifos desenhados "abaixo" do nó e girados conforme a orientação. */
  function drawSupport(ctx, model, node, v) {
    const sp = node.sup || {};
    const [sx, sy] = toS(v, node.x, node.y);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.strokeStyle = C.support; ctx.fillStyle = '#eef1f6'; ctx.lineWidth = 1.6;
    const full = sp.ux && sp.uy && sp.rz;
    if (full) {
      const [dx, dy] = nodeAway(model, node);
      // gira o glifo "para baixo" (0,1) até a direção oposta às barras (dx,-dy na tela)
      ctx.rotate(Math.atan2(-dx, -dy));
      ctx.lineWidth = 2.4; hatch(ctx, 16, 0);
    } else if (sp.ux || sp.uy) {
      if (sp.ux && !sp.uy) ctx.rotate(Math.PI / 2);
      const tri = () => { ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-10, 16); ctx.lineTo(10, 16); ctx.closePath(); ctx.fill(); ctx.stroke(); };
      if (sp.rz) {
        ctx.beginPath(); ctx.rect(-10, 0, 20, 14); ctx.fill(); ctx.stroke();
        ctx.lineWidth = 1.6; hatch(ctx, 14, 20);
      } else if (sp.ux && sp.uy) {
        tri(); ctx.lineWidth = 1.6; hatch(ctx, 14, 16);
      } else {
        tri();
        ctx.beginPath(); ctx.arc(-5, 19.5, 3, 0, 7); ctx.arc(5, 19.5, 3, 0, 7); ctx.fill(); ctx.stroke();
        ctx.lineWidth = 1.6; hatch(ctx, 14, 23);
      }
    } else if (sp.rz) {
      ctx.beginPath(); ctx.rect(-6, -6, 12, 12); ctx.stroke();
    }
    ctx.restore();
    // molas
    const spring = (k, rot) => {
      if (!(k > 0)) return;
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(rot);
      ctx.strokeStyle = C.support; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 6);
      for (let i = 0; i < 6; i++) ctx.lineTo(i % 2 ? -6 : 6, 8 + i * 3.5);
      ctx.lineTo(0, 30); ctx.lineTo(0, 34); ctx.stroke();
      ctx.lineWidth = 1.6; hatch(ctx, 10, 34);
      ctx.restore();
    };
    if (!sp.uy) spring(sp.ky, 0);
    if (!sp.ux) spring(sp.kx, Math.PI / 2);
    if (!sp.rz && sp.kr > 0) {
      ctx.save(); ctx.strokeStyle = C.support; ctx.lineWidth = 1.5; ctx.beginPath();
      for (let t = 0; t < 4 * Math.PI; t += 0.2) { const r = 3 + t * 1.1; const px = sx + r * Math.cos(t), py = sy + r * Math.sin(t); t === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); }
      ctx.stroke(); ctx.restore();
    }
  }

  function loadText(v, kind) {
    const u = U();
    if (kind === 'F') return `${fmt(Math.abs(u.force(v)), 4)} ${u.uF}`;
    if (kind === 'M') return `${fmt(Math.abs(u.moment(v)), 4)} ${u.uM}`;
    if (kind === 'q') return `${fmt(Math.abs(u.dist(v)), 4)} ${u.uQ}`;
    return '';
  }

  function drawNodalLoads(ctx, node, v) {
    const l = node.loads || {};
    const [sx, sy] = toS(v, node.x, node.y);
    const Lp = 44, gap = 4;
    if (l.fx) {
      const d = Math.sign(l.fx);
      const x1 = sx - d * (Lp + gap), x2 = sx - d * gap;
      arrow(ctx, x1, sy, x2, sy, C.load, 2.2);
      label(ctx, loadText(l.fx, 'F'), x1 - d * 4, sy - 10, C.load, d > 0 ? 'right' : 'left');
    }
    if (l.fy) {
      const d = Math.sign(l.fy); // y para cima
      const y1 = sy + d * (Lp + gap), y2 = sy + d * gap;
      arrow(ctx, sx, y1, sx, y2, C.load, 2.2);
      label(ctx, loadText(l.fy, 'F'), sx + 6, y1 + d * 8, C.load, 'left');
    }
    if (l.mz) {
      momentArrow(ctx, sx, sy, l.mz, C.load, 16);
      label(ctx, loadText(l.mz, 'M'), sx + 20, sy - 18, C.load, 'left');
    }
  }

  function barGeom(model, b) {
    const a = model._nodeMap.get(b.n1), c = model._nodeMap.get(b.n2);
    const dx = c.x - a.x, dy = c.y - a.y, L = Math.hypot(dx, dy) || 1;
    return { a, c, dx, dy, L, cx: dx / L, sx: dy / L };
  }

  function distGlobal(d, g) {
    if (d.sys !== 'L') return [[d.qx1, d.qy1], [d.qx2, d.qy2]];
    const tg = (qx, qy) => [qx * g.cx - qy * g.sx, qx * g.sx + qy * g.cx];
    return [tg(d.qx1, d.qy1), tg(d.qx2, d.qy2)];
  }

  function drawBarLoads(ctx, model, v, qMax) {
    for (const b of model.bars) {
      const g = barGeom(model, b);
      const lenPx = g.L * v.s;
      let stack = 0;
      for (const d of b.dists || []) {
        const [q1, q2] = distGlobal(d, g);
        const m1 = Math.hypot(...q1), m2 = Math.hypot(...q2);
        if (m1 + m2 === 0) continue;
        const nArr = Math.max(2, Math.min(14, Math.round(lenPx / 28)));
        const scale = 34 / (qMax || 1);
        const off = 4 + stack * 6;
        const tails = [];
        for (let k = 0; k <= nArr; k++) {
          const t = k / nArr;
          const qx = q1[0] + (q2[0] - q1[0]) * t, qy = q1[1] + (q2[1] - q1[1]) * t;
          const m = Math.hypot(qx, qy);
          const [px, py] = toS(v, g.a.x + g.dx * t, g.a.y + g.dy * t);
          const ux = qx / (m || 1), uy = -qy / (m || 1); // tela
          const tip = [px - ux * off, py - uy * off];
          const len = Math.max(m * scale, 0);
          const tail = [tip[0] - ux * len, tip[1] - uy * len];
          tails.push(tail);
          if (len > 6) arrow(ctx, tail[0], tail[1], tip[0], tip[1], C.load, 1.3, 7);
        }
        ctx.strokeStyle = C.load; ctx.lineWidth = 1.3; ctx.beginPath();
        tails.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke();
        const mid = tails[Math.floor(tails.length / 2)];
        const same = Math.abs(m1 - m2) < 1e-9 * (m1 + m2);
        const txt = same ? loadText(m1, 'q') : `${fmt(U().dist(m1), 3)} → ${loadText(m2, 'q')}`;
        label(ctx, txt + (d.sys === 'L' ? ' (local)' : ''), mid[0], mid[1] - 9, C.load);
        stack++;
      }
      for (const p of b.pts || []) {
        let fx = p.fx, fy = p.fy;
        if (p.sys === 'L') { const tx = fx * g.cx - fy * g.sx, ty = fx * g.sx + fy * g.cx; fx = tx; fy = ty; }
        const m = Math.hypot(fx, fy);
        if (!m) continue;
        const t = Math.min(Math.max(p.a / g.L, 0), 1);
        const [px, py] = toS(v, g.a.x + g.dx * t, g.a.y + g.dy * t);
        const ux = fx / m, uy = -fy / m;
        const tip = [px - ux * 3, py - uy * 3], tail = [tip[0] - ux * 46, tip[1] - uy * 46];
        arrow(ctx, tail[0], tail[1], tip[0], tip[1], C.load, 2.2);
        label(ctx, loadText(m, 'F'), tail[0], tail[1] - 9, C.load);
      }
    }
  }

  function drawReactions(ctx, model, res, v) {
    const u = U();
    for (const nr of res.nodes) {
      const node = model._nodeMap.get(nr.id);
      const [sx, sy] = toS(v, node.x, node.y);
      const tiny = 1e-6 * (1 + Math.abs(nr.rx) + Math.abs(nr.ry));
      if (nr.hasR[0] && Math.abs(nr.rx) > tiny) {
        const d = Math.sign(nr.rx);
        const x2 = sx - d * 30, x1 = x2 - d * 42;
        arrow(ctx, x1, sy + 0.5, x2, sy + 0.5, C.react, 2.4);
        label(ctx, `${fmt(Math.abs(u.force(nr.rx)), 4)} ${u.uF}`, x1, sy + 14, C.react, 'center', 'middle', true);
      }
      if (nr.hasR[1] && Math.abs(nr.ry) > tiny) {
        const d = Math.sign(nr.ry);
        const y2 = sy + d * 32, y1 = y2 + d * 42;
        arrow(ctx, sx, y1, sx, y2, C.react, 2.4);
        label(ctx, `${fmt(Math.abs(u.force(nr.ry)), 4)} ${u.uF}`, sx + 8, y1, C.react, 'left', 'middle', true);
      }
      if (nr.hasR[2] && Math.abs(nr.mz) > tiny) {
        momentArrow(ctx, sx, sy, nr.mz, C.react, 24);
        label(ctx, `${fmt(Math.abs(u.moment(nr.mz)), 4)} ${u.uM}`, sx - 28, sy - 26, C.react, 'right', 'middle', true);
      }
    }
  }

  function utilColor(u) {
    if (u > 1) return '#c2255c';
    const stops = [[0, [47, 158, 68]], [0.6, [130, 201, 30]], [0.8, [250, 176, 5]], [1, [240, 62, 62]]];
    for (let i = 1; i < stops.length; i++) {
      if (u <= stops[i][0]) {
        const [a, ca] = stops[i - 1], [b, cb] = stops[i];
        const t = (u - a) / (b - a);
        const c = ca.map((x, k) => Math.round(x + (cb[k] - x) * t));
        return `rgb(${c[0]},${c[1]},${c[2]})`;
      }
    }
    return '#f03e3e';
  }
  FT.utilColor = utilColor;

  function diagValue(st, key) { return st[key]; }

  function drawDiagram(ctx, model, res, v, key, showVals) {
    const u = U();
    let mx = 0;
    for (const e of res.els) for (const st of e.stations) mx = Math.max(mx, Math.abs(st[key]));
    if (mx < 1e-9) { return; }
    // altura máxima do diagrama: proporcional ao comprimento médio das barras na tela (entre 18 e 64 px)
    let sumL = 0;
    for (const e of res.els) sumL += e.L * v.s;
    const hPx = Math.min(64, Math.max(18, (0.28 * sumL) / res.els.length));
    const k = hPx / mx; // px por unidade
    const sideSign = key === 'M' ? -1 : 1; // M desenhado do lado tracionado
    const col = C[key];
    const conv = key === 'M' ? (x) => u.moment(x) : (x) => u.force(x);
    const unit = key === 'M' ? u.uM : u.uF;
    const labelSeen = [];
    for (const e of res.els) {
      const n1 = model._nodeMap.get(e.n1);
      const nx = -e.s, ny = e.c; // y local em coordenadas globais
      const pts = e.stations.map((st) => {
        const gx = n1.x + e.c * st.x, gy = n1.y + e.s * st.x;
        const [bx, by] = toS(v, gx, gy);
        const off = sideSign * diagValue(st, key) * k;
        return { bx, by, px: bx + nx * off, py: by - ny * off, val: st[key] };
      });
      for (let i = 0; i < pts.length - 1; i++) {
        const A = pts[i], B = pts[i + 1];
        const mid = (A.val + B.val) / 2;
        ctx.fillStyle = (mid >= 0 ? col[0] : col[1]) + '33';
        ctx.beginPath(); ctx.moveTo(A.bx, A.by); ctx.lineTo(A.px, A.py); ctx.lineTo(B.px, B.py); ctx.lineTo(B.bx, B.by); ctx.closePath(); ctx.fill();
      }
      ctx.lineWidth = 1.8;
      for (let i = 0; i < pts.length - 1; i++) {
        const A = pts[i], B = pts[i + 1];
        ctx.strokeStyle = (A.val + B.val) / 2 >= 0 ? col[0] : col[1];
        ctx.beginPath(); ctx.moveTo(A.px, A.py); ctx.lineTo(B.px, B.py); ctx.stroke();
      }
      ctx.strokeStyle = col[0] + '88'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pts[0].bx, pts[0].by); ctx.lineTo(pts[0].px, pts[0].py);
      ctx.moveTo(pts.at(-1).bx, pts.at(-1).by); ctx.lineTo(pts.at(-1).px, pts.at(-1).py); ctx.stroke();

      if (!showVals) continue;
      const tol = 1e-3 * mx;
      const lab = (p) => {
        if (Math.abs(p.val) < tol) return;
        const off = Math.sign(sideSign * p.val) || 1;
        label(ctx, fmt(conv(p.val), 4), p.px + nx * off * 12, p.py - ny * off * 12, (p.val >= 0 ? col[0] : col[1]), 'center', 'middle', true);
      };
      const constant = pts.every((p) => Math.abs(p.val - pts[0].val) < tol);
      if (constant) { // valor constante: um rótulo só, no meio da barra
        const p = pts[Math.floor(pts.length / 2)];
        if (!labelSeen.some((q) => q.t === fmt(conv(p.val), 4) && Math.hypot(q.x - p.px, q.y - p.py) < 140)) {
          labelSeen.push({ t: fmt(conv(p.val), 4), x: p.px, y: p.py }); lab(p);
        }
        continue;
      }
      const chosen = [pts[0], pts.at(-1)];
      // extremos internos e saltos
      let iMax = 0;
      pts.forEach((p, i) => { if (Math.abs(p.val) > Math.abs(pts[iMax].val)) iMax = i; });
      const cand = pts[iMax];
      if (iMax > 0 && iMax < pts.length - 1 && Math.abs(cand.val) > 1.01 * Math.max(Math.abs(pts[0].val), Math.abs(pts.at(-1).val))) chosen.push(cand);
      for (let i = 1; i < pts.length - 1; i++) {
        const A = pts[i], B = pts[i + 1];
        if (Math.hypot(A.bx - B.bx, A.by - B.by) < 0.01 && Math.abs(A.val - B.val) > tol) { chosen.push(A); chosen.push(B); }
      }
      if (key === 'M') {
        // extremos locais de M (ex.: vão de viga contínua)
        for (let i = 1; i < pts.length - 1; i++) {
          const a = pts[i - 1].val, b = pts[i].val, c = pts[i + 1].val;
          if (((b > a && b >= c) || (b < a && b <= c)) && Math.abs(b) > 0.05 * mx && !chosen.includes(pts[i])) chosen.push(pts[i]);
        }
      }
      for (const p of chosen) {
        const t = fmt(conv(p.val), 4);
        if (labelSeen.some((q) => Math.hypot(q.x - p.px, q.y - p.py) < (q.t === t ? 70 : 26))) continue;
        labelSeen.push({ t, x: p.px, y: p.py }); lab(p);
      }
    }
    label(ctx, `${key === 'N' ? 'Esforço normal' : key === 'V' ? 'Esforço cortante' : 'Momento fletor'} [${unit}]`, 12, 16, col[0], 'left', 'middle', true);
    if (key === 'N') label(ctx, 'azul = tração · vermelho = compressão', 12, 34, C.text, 'left');
    if (key === 'M') label(ctx, 'desenhado do lado tracionado', 12, 34, C.text, 'left');
  }

  /* Escala de cores tipo "arco-íris" usada pelo SolidWorks Simulation / ANSYS (azul → vermelho). */
  function rainbow(t) {
    t = Math.min(Math.max(t, 0), 1);
    const stops = [[0, [0, 0, 255]], [0.25, [0, 170, 255]], [0.5, [0, 210, 80]], [0.75, [255, 210, 0]], [1, [230, 0, 0]]];
    for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i], u = (t - a) / (b - a);
      return `rgb(${ca.map((x, k) => Math.round(x + (cb[k] - x) * u)).join(',')})`;
    }
    return 'rgb(230,0,0)';
  }
  FT.rainbow = rainbow;
  /* Legenda horizontal no canto superior esquerdo, abaixo do título. */
  function legend(ctx, W, title, vmax, unit) {
    const x = 12, y = 30, w = 220, hgt = 10;
    for (let i = 0; i < w; i++) { ctx.fillStyle = rainbow(i / w); ctx.fillRect(x + i, y, 1, hgt); }
    ctx.strokeStyle = '#8b97ad'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w, hgt);
    for (let k = 0; k <= 4; k++) {
      const xx = x + (w * k) / 4;
      ctx.beginPath(); ctx.moveTo(xx + 0.5, y + hgt); ctx.lineTo(xx + 0.5, y + hgt + 4); ctx.stroke();
      label(ctx, fmt((vmax * k) / 4, 3), xx, y + hgt + 12, C.text, 'center');
    }
    label(ctx, `${title} [${unit}]`, x + w + 10, y + hgt / 2, C.text, 'left');
  }

  function drawDeformed(ctx, model, res, v, scale, showVals, W) {
    let worst = null;
    const dmax = res.maxDisp || 1;
    ctx.lineWidth = 3.2;
    for (const e of res.els) {
      const n1 = model._nodeMap.get(e.n1);
      let prev = null;
      for (const st of e.stations) {
        const gx = n1.x + e.c * st.x + st.dx * scale, gy = n1.y + e.s * st.x + st.dy * scale;
        const [px, py] = toS(v, gx, gy);
        const d = Math.hypot(st.dx, st.dy);
        if (prev) { ctx.strokeStyle = rainbow((d + prev.d) / 2 / dmax); ctx.beginPath(); ctx.moveTo(prev.px, prev.py); ctx.lineTo(px, py); ctx.stroke(); }
        prev = { px, py, d };
        if (!worst || d > worst.d) worst = { d, px, py };
      }
    }
    // deslocamentos nodais (como no Ftool)
    if (showVals) {
      const seen = [];
      for (const nr of res.nodes) {
        const n = model._nodeMap.get(nr.id);
        if (!n) continue;
        const [px, py] = toS(v, n.x + nr.dx * scale, n.y + nr.dy * scale);
        ctx.fillStyle = '#1d2433'; ctx.beginPath(); ctx.arc(px, py, 2.5, 0, 7); ctx.fill();
        if (Math.hypot(nr.dx, nr.dy) < 1e-6 * dmax) continue;
        if (seen.some((q) => Math.hypot(q[0] - px, q[1] - py) < 30)) continue;
        seen.push([px, py]);
        label(ctx, `dx ${fmt(nr.dx, 3)} · dy ${fmt(nr.dy, 3)} mm`, px + 8, py + 14, '#44506a', 'left');
      }
    }
    if (showVals && worst && worst.d > 0) {
      ctx.fillStyle = '#e60000'; ctx.beginPath(); ctx.arc(worst.px, worst.py, 4.5, 0, 7); ctx.fill();
      label(ctx, `δmáx = ${fmt(worst.d, 4)} mm`, worst.px + 8, worst.py - 12, '#c00000', 'left', 'middle', true);
    }
    label(ctx, `Deslocamento resultante (deformada ×${fmt(scale, 3)})`, 12, 16, C.text, 'left', 'middle', true);
    legend(ctx, W, 'δ', dmax, 'mm');
  }

  function drawBuckle(ctx, model, gb, v, W) {
    if (!gb) return;
    if (!gb.ok || !gb.bars) {
      label(ctx, gb.msg || 'Flambagem global indisponível', 12, 16, gb.ok ? C.text : C.bad, 'left', 'middle', true);
      return;
    }
    const bb = model.nodes.reduce((a, n) => ({ x0: Math.min(a.x0, n.x), x1: Math.max(a.x1, n.x), y0: Math.min(a.y0, n.y), y1: Math.max(a.y1, n.y) }), { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });
    const size = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0, 1), sc = 0.12 * size;
    ctx.lineWidth = 3.2;
    for (const b of gb.bars) {
      for (let i = 1; i < b.pts.length; i++) {
        const A = b.pts[i - 1], B = b.pts[i];
        const [ax, ay] = toS(v, A.x + A.dx * sc, A.y + A.dy * sc), [bx, by] = toS(v, B.x + B.dx * sc, B.y + B.dy * sc);
        ctx.strokeStyle = rainbow((Math.hypot(A.dx, A.dy) + Math.hypot(B.dx, B.dy)) / 2);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
    }
    const ok = gb.blf >= (model.settings.blfMin || 3);
    label(ctx, `1º modo de flambagem global no plano · fator de carga crítica BLF = ${fmt(gb.blf, 4)}`, 12, 16, ok ? C.text : C.bad, 'left', 'middle', true);
    label(ctx, `A estrutura flamba com ${fmt(gb.blf, 4)} × as cargas atuais (forma do modo normalizada, sem escala real)`, 12, 66, C.text, 'left');
    legend(ctx, W, 'amplitude do modo', 1, 'relativa');
  }

  function drawProbes(ctx, model, res, v, probes) {
    if (!probes || !res || !res.ok) return;
    const u = U();
    for (const p of probes) {
      const er = res.els.find((e) => e.id === p.bar);
      if (!er) continue;
      const x = Math.min(p.t, 1) * er.L, st = er.at(x), n1 = model._nodeMap.get(er.n1);
      const [px, py] = toS(v, n1.x + er.c * x, n1.y + er.s * x);
      const lines = [`B${er.id} x=${fmt(u.len(x), 4)} ${u.uL}`, `N ${fmt(u.force(st.N), 4)}  V ${fmt(u.force(st.V), 4)} ${u.uF}`, `M ${fmt(u.moment(st.M), 4)} ${u.uM}`, `δ ${fmt(Math.hypot(st.dx, st.dy), 4)} mm · σeq ${fmt(st.seq, 4)} MPa`];
      ctx.font = '11px "Segoe UI", system-ui, sans-serif';
      const w = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 12, hh = lines.length * 14 + 8;
      const bx = px + 14, by = py - hh - 14;
      ctx.strokeStyle = '#1d2433'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(bx, by + hh); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fillRect(bx, by, w, hh); ctx.strokeRect(bx + 0.5, by + 0.5, w, hh);
      ctx.fillStyle = '#1d2433'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      lines.forEach((t, i) => ctx.fillText(t, bx + 6, by + 5 + i * 14));
      ctx.fillStyle = '#e8590c'; ctx.beginPath(); ctx.arc(px, py, 4, 0, 7); ctx.fill();
    }
  }

  function drawUtil(ctx, model, res, v, showVals) {
    for (const e of res.els) {
      const n1 = model._nodeMap.get(e.n1);
      ctx.lineWidth = 7; ctx.lineCap = 'butt';
      for (let i = 0; i < e.stations.length - 1; i++) {
        const A = e.stations[i], B = e.stations[i + 1];
        const [ax, ay] = toS(v, n1.x + e.c * A.x, n1.y + e.s * A.x);
        const [bx, by] = toS(v, n1.x + e.c * B.x, n1.y + e.s * B.x);
        ctx.strokeStyle = utilColor(Math.max(A.util, B.util));
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
      ctx.lineCap = 'round';
      if (showVals) {
        const x = e.max.xUtil;
        const [px, py] = toS(v, n1.x + e.c * x, n1.y + e.s * x);
        const u = e.max.util, ub = e.max.utilBuck || 0;
        const txt = `${fmt(u * 100, 3)} %` + (e.buck ? ` · flamb. ${fmt(ub * 100, 3)} %` : '');
        label(ctx, txt, px - e.s * 16, py - e.c * 16, Math.max(u, ub) > 1 || e.max.lamFail ? '#c2255c' : C.text, 'center', 'middle', true);
      }
    }
    label(ctx, 'Aproveitamento σeq/σadm (máx. com τ/τadm)', 12, 16, C.text, 'left', 'middle', true);
    // legenda
    const x0 = 12, y0 = 30, w = 160;
    for (let i = 0; i <= w; i++) { ctx.fillStyle = utilColor((i / w) * 1.0); ctx.fillRect(x0 + i, y0, 1, 8); }
    ctx.fillStyle = '#c2255c'; ctx.fillRect(x0 + w + 4, y0, 18, 8);
    label(ctx, '0', x0, y0 + 18, C.text, 'left'); label(ctx, '100 %', x0 + w, y0 + 18, C.text, 'right'); label(ctx, '>100', x0 + w + 14, y0 + 18, '#c2255c');
  }

  /* Desenho completo. st = { model, res, mode, opts, sel, hover, draft, snap, box, defScale } */
  FT.draw = function (ctx, W, H, v, st) {
    const { model, res, mode, opts } = st;
    model._nodeMap = new Map(model.nodes.map((n) => [n.id, n]));
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fbfcfe'; ctx.fillRect(0, 0, W, H);
    if (opts.grid !== false) drawGrid(ctx, W, H, v, model.settings.grid);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    const hasRes = res && res.ok;
    const resultMode = hasRes && mode !== 'model';
    const sel = st.sel || { nodes: new Set(), bars: new Set() };

    // barras
    for (const b of model.bars) {
      const g = barGeom(model, b);
      const [x1, y1] = toS(v, g.a.x, g.a.y), [x2, y2] = toS(v, g.c.x, g.c.y);
      const isSel = sel.bars.has(b.id), isHov = st.hover && st.hover.bar === b.id;
      if (isSel) { ctx.strokeStyle = 'rgba(28,126,214,0.25)'; ctx.lineWidth = 11; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
      ctx.strokeStyle = resultMode ? (isSel ? C.barSel : C.ghost) : isSel ? C.barSel : isHov ? C.barHover : C.bar;
      ctx.lineWidth = resultMode ? 2 : 3;
      if (mode === 'util' && hasRes) ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      // rótulas
      const ux = (x2 - x1) / (Math.hypot(x2 - x1, y2 - y1) || 1), uy = (y2 - y1) / (Math.hypot(x2 - x1, y2 - y1) || 1);
      ctx.lineWidth = 1.8; ctx.strokeStyle = isSel ? C.barSel : C.bar; ctx.fillStyle = '#fff';
      if (b.hingeI) { ctx.beginPath(); ctx.arc(x1 + ux * 9, y1 + uy * 9, 4.5, 0, 7); ctx.fill(); ctx.stroke(); }
      if (b.hingeJ) { ctx.beginPath(); ctx.arc(x2 - ux * 9, y2 - uy * 9, 4.5, 0, 7); ctx.fill(); ctx.stroke(); }
      if (opts.ids) {
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#8b97ad'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(mx, my, 9, 0, 7); ctx.fill(); ctx.stroke();
        label(ctx, String(b.id), mx, my + 0.5, '#44506a');
      }
      // cota de comprimento (modo Modelo), afastada da barra para o lado esquerdo do sentido N1 → N2
      if (opts.lengths && !resultMode && Math.hypot(x2 - x1, y2 - y1) > 34) {
        const Lw = Math.hypot(g.c.x - g.a.x, g.c.y - g.a.y);
        const mx = (x1 + x2) / 2 + uy * 13, my = (y1 + y2) / 2 - ux * 13;
        let ang = Math.atan2(y2 - y1, x2 - x1);
        if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
        ctx.save(); ctx.translate(mx, my); ctx.rotate(ang);
        label(ctx, `${fmt(U().len(Lw), 5)} ${U().uL}`, 0, 0, '#0b7285', 'center', 'middle', false);
        ctx.restore();
      }
    }

    // resultados
    if (hasRes) {
      if (mode === 'deform') drawDeformed(ctx, model, res, v, st.defScale, opts.values, W);
      else if (mode === 'N' || mode === 'V' || mode === 'M') drawDiagram(ctx, model, res, v, mode, opts.values);
      else if (mode === 'util') drawUtil(ctx, model, res, v, opts.values);
      else if (mode === 'buckle') drawBuckle(ctx, model, st.gb, v, W);
    }

    // apoios e nós
    for (const n of model.nodes) drawSupport(ctx, model, n, v);
    for (const n of model.nodes) {
      const [sx, sy] = toS(v, n.x, n.y);
      const isSel = sel.nodes.has(n.id);
      ctx.fillStyle = isSel ? C.barSel : C.node;
      const r = isSel ? 4.5 : 3.2;
      ctx.fillRect(sx - r, sy - r, 2 * r, 2 * r);
      if (isSel) { ctx.strokeStyle = 'rgba(28,126,214,0.35)'; ctx.lineWidth = 6; ctx.strokeRect(sx - 7, sy - 7, 14, 14); }
      if (opts.ids) label(ctx, 'N' + n.id, sx - 8, sy - 10, '#6b7890', 'right');
      if (res && !res.ok && res.badNode === n.id) { ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(sx, sy, 14, 0, 7); ctx.stroke(); }
    }

    // cargas
    if (opts.loads !== false && (!resultMode || opts.loadsOnResults)) {
      let qMax = 0;
      for (const b of model.bars) for (const d of b.dists || []) qMax = Math.max(qMax, Math.hypot(d.qx1, d.qy1), Math.hypot(d.qx2, d.qy2));
      drawBarLoads(ctx, model, v, qMax);
      for (const n of model.nodes) drawNodalLoads(ctx, n, v);
    }
    if (hasRes && opts.reactions && mode !== 'model') drawReactions(ctx, model, res, v);

    if (resultMode) drawProbes(ctx, model, res, v, st.probes);

    // hover em resultados
    if (st.hover && st.hover.point) {
      const [px, py] = toS(v, st.hover.point[0], st.hover.point[1]);
      ctx.fillStyle = C.barSel; ctx.beginPath(); ctx.arc(px, py, 4, 0, 7); ctx.fill();
    }

    // rascunho de barra
    if (st.draft) {
      const [x1, y1] = toS(v, st.draft.a[0], st.draft.a[1]), [x2, y2] = toS(v, st.draft.b[0], st.draft.b[1]);
      ctx.setLineDash([7, 5]); ctx.strokeStyle = C.barSel; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
      const dx = st.draft.b[0] - st.draft.a[0], dy = st.draft.b[1] - st.draft.a[1];
      const Ld = Math.hypot(dx, dy);
      if (Ld > 0) {
        const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
        label(ctx, `L = ${fmt(U().len(Ld), 5)} ${U().uL}   ∠ ${fmt(ang, 4)}°`, x2 + 14, y2 + 20, C.barSel, 'left', 'middle', true);
      }
    }
    if (st.snap) {
      const [px, py] = toS(v, st.snap.p[0], st.snap.p[1]);
      ctx.strokeStyle = st.snap.type === 'node' ? '#f08c00' : st.snap.type === 'bar' || st.snap.type === 'mid' ? '#0ca678' : C.barSel;
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (st.snap.type === 'node') ctx.rect(px - 7, py - 7, 14, 14);
      else if (st.snap.type === 'mid') { ctx.moveTo(px, py - 8); ctx.lineTo(px + 8, py + 6); ctx.lineTo(px - 8, py + 6); ctx.closePath(); }
      else if (st.snap.type === 'bar') { ctx.moveTo(px - 7, py - 7); ctx.lineTo(px + 7, py + 7); ctx.moveTo(px + 7, py - 7); ctx.lineTo(px - 7, py + 7); }
      else { ctx.arc(px, py, 5, 0, 7); }
      ctx.stroke();
    }
    if (st.box) {
      const { x0, y0, x1, y1 } = st.box;
      ctx.fillStyle = 'rgba(28,126,214,0.08)'; ctx.strokeStyle = C.barSel; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.setLineDash([]);
    }
  };

  FT.toScreen = toS;
})();
