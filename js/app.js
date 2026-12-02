/* Estrutura 2D — aplicação: estado, edição, interação e painéis. */
(function () {
  'use strict';
  const FT = window.FT;
  const U = FT.units;
  const fmt = FT.fmt, fmtIn = FT.fmtIn, num = FT.parseNum;
  const TOL = 0.01; // mm
  const STORE = 'estrutura2d:model';

  /* ---------------- utilidades DOM ---------------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'value') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (c) => {
      if (c == null || c === false) return;
      if (Array.isArray(c)) c.forEach(add);
      else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    };
    kids.forEach(add);
    return el;
  }
  const $ = (s) => document.querySelector(s);

  /* ---------------- estado ---------------- */
  const S = (FT.app = {
    model: null, res: null, mode: 'model', tool: 'select', tab: 'props',
    sel: { nodes: new Set(), bars: new Set() },
    view: { s: 0.1, ox: 80, oy: 400 },
    opts: { grid: true, values: true, reactions: true, loads: true, ids: false, lengths: true },
    defMul: 1, hover: null, draft: null, snap: null, box: null,
    undo: [], redo: [], drag: null, pan: null, space: false, cursor: null, probes: [], gb: null,
  });

  const canvas = $('#cv');
  const ctx = canvas.getContext('2d');
  let W = 800, H = 600, dpr = 1;

  const nodeMap = () => new Map(S.model.nodes.map((n) => [n.id, n]));
  const nodeOf = (id) => S.model.nodes.find((n) => n.id === id);
  const barOf = (id) => S.model.bars.find((b) => b.id === id);
  const toW = (sx, sy) => [(sx - S.view.ox) / S.view.s, (S.view.oy - sy) / S.view.s];
  const toS = (x, y) => [S.view.ox + x * S.view.s, S.view.oy - y * S.view.s];

  /* ---------------- modelo: carregar / histórico ---------------- */
  function normalize(m) {
    m.nodes = m.nodes || []; m.bars = m.bars || [];
    m.materials = m.materials && m.materials.length ? m.materials : FT.defaultMaterials();
    m.sections = m.sections && m.sections.length ? m.sections : FT.defaultSections();
    const d = FT.newModel();
    const legacy = m.settings && !m.settings.critVer;
    m.settings = Object.assign({}, d.settings, m.settings || {});
    if (legacy) {
      // modelos salvos antes de 29/11/2026: o padrão era ψ desligado; a planilha aplica ψ = 1,2 e não soma peso próprio
      const st = m.settings, changed = !st.usePsi || st.selfWeight;
      st.usePsi = true; st.selfWeight = false; st.critVer = 2;
      if (changed) setTimeout(() => FT.ui && FT.ui.toast && FT.ui.toast('Critérios ajustados ao padrão da planilha: ψ = 1,2 aplicado e sem peso próprio (aba Critérios).'), 400);
    }
    m.defaults = Object.assign({ mat: m.materials[0].id, sec: m.sections[0].id }, m.defaults || {});
    m.nextNode = Math.max(m.nextNode || 1, ...m.nodes.map((n) => n.id + 1), 1);
    m.nextBar = Math.max(m.nextBar || 1, ...m.bars.map((b) => b.id + 1), 1);
    for (const n of m.nodes) { n.sup = n.sup || {}; n.loads = n.loads || {}; }
    for (const b of m.bars) { b.dists = b.dists || []; b.pts = b.pts || []; }
    delete m._nodeMap;
    return m;
  }
  function serialize() {
    const m = Object.assign({}, S.model);
    if (FT.wizGet) m.wiz = FT.wizGet(); // estado do assistente acompanha o arquivo salvo
    delete m._nodeMap;
    return JSON.stringify(m);
  }
  function load(m, fit = true) {
    S.model = normalize(m);
    U.set(S.model.settings.units.L, S.model.settings.units.F);
    S.sel.nodes.clear(); S.sel.bars.clear(); S.draft = null;
    syncUnitsUI();
    solve();
    if (fit) fitView();
    renderPanel(); draw(); save();
    if (FT.onLoad) FT.onLoad(S.model);
  }
  function pushUndo() {
    S.undo.push(serialize());
    if (S.undo.length > 200) S.undo.shift();
    S.redo = [];
  }
  function mutate(fn, keepPanel) {
    pushUndo();
    fn();
    after(keepPanel);
  }
  function after(keepPanel) {
    const ids = new Set(S.model.nodes.map((n) => n.id)), bids = new Set(S.model.bars.map((b) => b.id));
    for (const id of [...S.sel.nodes]) if (!ids.has(id)) S.sel.nodes.delete(id);
    for (const id of [...S.sel.bars]) if (!bids.has(id)) S.sel.bars.delete(id);
    solve();
    if (!keepPanel) renderPanel();
    draw(); save(); updateUndoButtons();
  }
  function undo() {
    if (!S.undo.length) return;
    S.redo.push(serialize());
    S.model = normalize(JSON.parse(S.undo.pop()));
    after(); toast('Desfeito');
  }
  function redo() {
    if (!S.redo.length) return;
    S.undo.push(serialize());
    S.model = normalize(JSON.parse(S.redo.pop()));
    after(); toast('Refeito');
  }
  function updateUndoButtons() {
    $('#btnUndo').disabled = !S.undo.length;
    $('#btnRedo').disabled = !S.redo.length;
  }
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(STORE, serialize()); } catch (e) { /* ignore */ } }, 300);
  }

  /* ---------------- análise ---------------- */
  function solve() {
    try { S.res = FT.solve(S.model); } catch (e) { console.error(e); S.res = { ok: false, error: 'Erro interno no cálculo: ' + e.message }; }
    const pill = $('#status');
    const banner = $('#banner');
    S.gb = null; // flambagem global recalculada sob demanda
    if (S.res.ok) {
      const cs = FT.cornerChecks ? FT.cornerChecks(S.res, S.model) : [];
      const u = Math.max(S.res.worst ? S.res.worst.max.utilAll : 0, ...cs.map((c) => (c.ratio > 0 ? c.ratio : 0)));
      const okAll = S.res.els.every((e) => e.max.utilAll <= 1 && e.max.utilDefl <= 1) && cs.every((c) => !(c.ratio > 1));
      pill.className = 'pill ' + (okAll ? 'ok' : 'warn');
      pill.textContent = okAll ? `✔ Calculado · aproveitamento máx. ${fmt(u * 100, 3)} %` : `⚠ Calculado · verificação não atende`;
      banner.hidden = true;
    } else {
      pill.className = 'pill ' + (S.res.empty ? '' : 'bad');
      pill.textContent = S.res.empty ? 'Sem estrutura' : '✘ Não calculado';
      banner.hidden = !!S.res.empty;
      banner.textContent = S.res.error || '';
    }
  }

  /* ---------------- geometria / edição ---------------- */
  function findNodeAt(x, y, tol = TOL) {
    let best = null, bd = tol;
    for (const n of S.model.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d <= bd) { bd = d; best = n; } }
    return best;
  }
  function projOnBar(b, x, y) {
    const a = nodeOf(b.n1), c = nodeOf(b.n2);
    const dx = c.x - a.x, dy = c.y - a.y, L2 = dx * dx + dy * dy;
    const t = L2 ? ((x - a.x) * dx + (y - a.y) * dy) / L2 : 0;
    const tc = Math.min(Math.max(t, 0), 1);
    const px = a.x + dx * tc, py = a.y + dy * tc;
    return { t, tc, px, py, d: Math.hypot(px - x, py - y), L: Math.sqrt(L2) };
  }
  function newNode(x, y) {
    const n = { id: S.model.nextNode++, x, y, sup: {}, loads: {} };
    S.model.nodes.push(n);
    return n;
  }
  function splitBar(b, t) {
    const a = nodeOf(b.n1), c = nodeOf(b.n2);
    const L = Math.hypot(c.x - a.x, c.y - a.y);
    const n = newNode(a.x + (c.x - a.x) * t, a.y + (c.y - a.y) * t);
    const b2 = JSON.parse(JSON.stringify(b));
    b2.id = S.model.nextBar++;
    b2.n1 = n.id; b2.hingeI = false;
    b.n2 = n.id; b.hingeJ = false;
    b2.dists = b.dists.map((d) => {
      const mid = { qx: d.qx1 + (d.qx2 - d.qx1) * t, qy: d.qy1 + (d.qy2 - d.qy1) * t };
      const d2 = Object.assign({}, d, { qx1: mid.qx, qy1: mid.qy });
      d.qx2 = mid.qx; d.qy2 = mid.qy;
      return d2;
    });
    const aSplit = t * L;
    b2.pts = b.pts.filter((p) => p.a > aSplit).map((p) => Object.assign({}, p, { a: p.a - aSplit }));
    const moved = b.pts.filter((p) => Math.abs(p.a - aSplit) < TOL);
    b.pts = b.pts.filter((p) => p.a < aSplit - TOL);
    for (const p of moved) { // carga exatamente no ponto de divisão vira carga nodal
      let fx = p.fx, fy = p.fy;
      if (p.sys === 'L') { const cx = (c.x - a.x) / L, sx = (c.y - a.y) / L; const tx = fx * cx - fy * sx, ty = fx * sx + fy * cx; fx = tx; fy = ty; }
      n.loads.fx = (n.loads.fx || 0) + fx; n.loads.fy = (n.loads.fy || 0) + fy;
    }
    S.model.bars.splice(S.model.bars.indexOf(b) + 1, 0, b2);
    return n;
  }
  /* Retorna nó existente, divide barra se o ponto cair sobre ela, ou cria nó novo. */
  function ensureNode(x, y) {
    const ex = findNodeAt(x, y);
    if (ex) return ex;
    for (const b of S.model.bars) {
      const p = projOnBar(b, x, y);
      if (p.d < TOL && p.t > 1e-9 && p.t < 1 - 1e-9) return splitBar(b, p.t);
    }
    return newNode(x, y);
  }
  function segIntersect(p, q, a, c) {
    const r = [q[0] - p[0], q[1] - p[1]], s = [c.x - a.x, c.y - a.y];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) return null;
    const w = [a.x - p[0], a.y - p[1]];
    const t = (w[0] * s[1] - w[1] * s[0]) / den, u = (w[0] * r[1] - w[1] * r[0]) / den;
    return { t, u };
  }
  /* Cria barra(s) de P a Q, dividindo nos nós e cruzamentos existentes. */
  function addBar(P, Q) {
    const Lpq = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    if (Lpq < TOL) return [];
    const na = ensureNode(P[0], P[1]), nb = ensureNode(Q[0], Q[1]);
    const pts = [{ t: 0, n: na }, { t: 1, n: nb }];
    const eps = TOL / Lpq;
    for (const b of [...S.model.bars]) {
      const a = nodeOf(b.n1), c = nodeOf(b.n2);
      const it = segIntersect(P, Q, a, c);
      if (!it) continue;
      const Lb = Math.hypot(c.x - a.x, c.y - a.y), ebu = TOL / Lb;
      if (it.t > eps && it.t < 1 - eps && it.u > ebu && it.u < 1 - ebu) pts.push({ t: it.t, n: splitBar(b, it.u) });
    }
    for (const n of S.model.nodes) {
      if (n === na || n === nb) continue;
      const dx = Q[0] - P[0], dy = Q[1] - P[1];
      const t = ((n.x - P[0]) * dx + (n.y - P[1]) * dy) / (Lpq * Lpq);
      if (t <= eps || t >= 1 - eps) continue;
      const d = Math.hypot(P[0] + dx * t - n.x, P[1] + dy * t - n.y);
      if (d < TOL) pts.push({ t, n });
    }
    pts.sort((a, b) => a.t - b.t);
    const created = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const n1 = pts[i].n, n2 = pts[i + 1].n;
      if (n1 === n2) continue;
      if (S.model.bars.some((b) => (b.n1 === n1.id && b.n2 === n2.id) || (b.n1 === n2.id && b.n2 === n1.id))) continue;
      const b = { id: S.model.nextBar++, n1: n1.id, n2: n2.id, mat: S.model.defaults.mat, sec: S.model.defaults.sec, hingeI: false, hingeJ: false, dists: [], pts: [] };
      S.model.bars.push(b); created.push(b);
    }
    return created;
  }
  function deleteSelection() {
    if (!S.sel.nodes.size && !S.sel.bars.size) return;
    mutate(() => {
      const delN = new Set(S.sel.nodes);
      const touched = new Set();
      S.model.bars = S.model.bars.filter((b) => {
        const del = S.sel.bars.has(b.id) || delN.has(b.n1) || delN.has(b.n2);
        if (del) { touched.add(b.n1); touched.add(b.n2); }
        return !del;
      });
      const used = new Set(); S.model.bars.forEach((b) => { used.add(b.n1); used.add(b.n2); });
      S.model.nodes = S.model.nodes.filter((n) => !delN.has(n.id) && !(touched.has(n.id) && !used.has(n.id)));
      S.sel.nodes.clear(); S.sel.bars.clear();
    });
  }

  /* ---------------- vista ---------------- */
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = Math.max(100, r.width); H = Math.max(100, r.height);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    draw();
  }
  function bbox(model) {
    if (!model.nodes.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of model.nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    return { x0, y0, x1, y1 };
  }
  function fitTo(view, w, hgt, model, margin) {
    if (margin == null) margin = Math.max(40, Math.min(125, 0.16 * Math.min(w, hgt)));
    const bb = bbox(model);
    if (!bb) { view.s = w / 12000; view.ox = w * 0.12; view.oy = hgt * 0.7; return; }
    const bw = Math.max(bb.x1 - bb.x0, 1), bh = Math.max(bb.y1 - bb.y0, 1);
    const s = Math.min((w - 2 * margin) / bw, (hgt - 2 * margin) / bh);
    view.s = Math.min(Math.max(s, 1e-4), 50);
    view.ox = w / 2 - ((bb.x0 + bb.x1) / 2) * view.s;
    view.oy = hgt / 2 + ((bb.y0 + bb.y1) / 2) * view.s;
  }
  function fitView() { fitTo(S.view, W, H, S.model); draw(); }

  function defScaleFor(view, model, res) {
    if (!res || !res.ok || !(res.maxDisp > 0)) return 1;
    const bb = bbox(model);
    const size = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0, 1);
    return ((0.08 * size) / res.maxDisp) * S.defMul;
  }
  function globalBuck() {
    if (!S.gb && S.res && S.res.ok) {
      try { S.gb = FT.globalBuckling(S.model, S.res); } catch (e) { console.error(e); S.gb = { ok: false, msg: 'Erro na flambagem global: ' + e.message }; }
    }
    return S.gb;
  }
  function draw() {
    if (!S.model) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    FT.draw(ctx, W, H, S.view, {
      model: S.model, res: S.res, mode: S.mode, opts: S.opts, sel: S.sel, hover: S.hover,
      draft: S.draft && S.draft.b ? S.draft : null, snap: S.snap, box: S.box, defScale: defScaleFor(S.view, S.model, S.res),
      gb: S.mode === 'buckle' ? globalBuck() : null, probes: S.probes,
    });
  }

  /* ---------------- snap ---------------- */
  function snapAt(sx, sy, ortho) {
    let [x, y] = toW(sx, sy);
    const g = S.model.settings.grid;
    const start = S.draft && S.draft.a;
    if (ortho && start) {
      if (Math.abs(x - start[0]) >= Math.abs(y - start[1])) y = start[1]; else x = start[0];
    }
    // nós
    let best = null, bd = 11;
    for (const n of S.model.nodes) {
      const [nx, ny] = toS(n.x, n.y);
      const d = Math.hypot(nx - sx, ny - sy);
      if (d < bd) { bd = d; best = n; }
    }
    if (best && !(ortho && start)) return { p: [best.x, best.y], type: 'node', node: best.id };
    if (best && ortho && start && (Math.abs(best.x - start[0]) < TOL || Math.abs(best.y - start[1]) < TOL)) return { p: [best.x, best.y], type: 'node', node: best.id };
    if (!ortho) {
      // meio de barra / sobre barra
      for (const b of S.model.bars) {
        const a = nodeOf(b.n1), c = nodeOf(b.n2);
        const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2;
        const [msx, msy] = toS(mx, my);
        if (Math.hypot(msx - sx, msy - sy) < 10) return { p: [mx, my], type: 'mid', bar: b.id };
      }
      for (const b of S.model.bars) {
        const p = projOnBar(b, x, y);
        if (p.d * S.view.s < 7 && p.t > 0 && p.t < 1) {
          if (S.model.settings.snapGrid && g > 0) {
            const gx = Math.round(x / g) * g, gy = Math.round(y / g) * g;
            const pg = projOnBar(b, gx, gy);
            if (pg.d < TOL && pg.t > 0 && pg.t < 1 && Math.hypot(...toS(gx, gy).map((v, i) => v - [sx, sy][i])) < 14) return { p: [gx, gy], type: 'bar', bar: b.id };
          }
          return { p: [p.px, p.py], type: 'bar', bar: b.id };
        }
      }
    }
    if (S.model.settings.snapGrid && g > 0) {
      if (ortho && start) {
        if (y === start[1]) x = start[0] + Math.round((x - start[0]) / g) * g; else y = start[1] + Math.round((y - start[1]) / g) * g;
        return { p: [x, y], type: 'grid' };
      }
      return { p: [Math.round(x / g) * g, Math.round(y / g) * g], type: 'grid' };
    }
    return { p: [x, y], type: 'free' };
  }

  /* ---------------- hit test ---------------- */
  function hitNode(sx, sy, r = 9) {
    let best = null, bd = r;
    for (const n of S.model.nodes) { const [x, y] = toS(n.x, n.y); const d = Math.hypot(x - sx, y - sy); if (d < bd) { bd = d; best = n; } }
    return best;
  }
  function hitBar(sx, sy, r = 7) {
    const [x, y] = toW(sx, sy);
    let best = null, bd = r;
    for (const b of S.model.bars) { const p = projOnBar(b, x, y); const d = p.d * S.view.s; if (d < bd) { bd = d; best = { b, p }; } }
    return best;
  }

  /* ---------------- ferramentas ---------------- */
  const TOOL_HINT = {
    select: 'Clique para selecionar · Shift soma à seleção · arraste em vazio para seleção em janela · arraste um nó para movê-lo',
    bar: 'Clique no ponto inicial; aponte a direção e DIGITE O COMPRIMENTO + Enter (ou clique o próximo ponto) · Shift = ortogonal · Esc encerra',
    node: 'Clique sobre uma barra para dividi-la, ou em qualquer ponto para criar um nó',
    probe: 'Sonda: clique numa barra para fixar N, V, M, δ e σeq daquele ponto · clique numa sonda para removê-la · Esc limpa todas',
  };
  function setTool(t) {
    S.tool = t; S.draft = null; S.snap = null;
    document.querySelectorAll('.tools [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
    $('#hint').textContent = TOOL_HINT[t] || '';
    canvas.style.cursor = t === 'select' ? 'default' : 'crosshair';
    draw();
  }
  function setMode(m) {
    S.mode = m;
    document.querySelectorAll('.modes [data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    $('#defScaleBox').hidden = m !== 'deform';
    if (m !== 'model' && S.res && !S.res.ok && !S.res.empty) toast('Resultados indisponíveis: ' + S.res.error, true);
    draw();
  }

  /* ---------------- mouse ---------------- */
  function evPos(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const [sx, sy] = evPos(e);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && S.space)) {
      S.pan = { sx, sy, ox: S.view.ox, oy: S.view.oy, moved: false, button: e.button };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    if (S.tool === 'select') {
      const n = hitNode(sx, sy);
      if (n) {
        if (e.shiftKey) { S.sel.nodes.has(n.id) ? S.sel.nodes.delete(n.id) : S.sel.nodes.add(n.id); }
        else if (!S.sel.nodes.has(n.id)) { S.sel.nodes.clear(); S.sel.bars.clear(); S.sel.nodes.add(n.id); }
        S.drag = { sx, sy, moved: false, node: n.id, before: serialize(), orig: new Map([...S.sel.nodes].map((id) => { const q = nodeOf(id); return [id, [q.x, q.y]]; })) };
        renderPanel(); draw();
        return;
      }
      const hb = hitBar(sx, sy);
      if (hb) {
        if (e.shiftKey) { S.sel.bars.has(hb.b.id) ? S.sel.bars.delete(hb.b.id) : S.sel.bars.add(hb.b.id); }
        else { S.sel.nodes.clear(); S.sel.bars.clear(); S.sel.bars.add(hb.b.id); }
        renderPanel(); draw();
        return;
      }
      S.box = { x0: sx, y0: sy, x1: sx, y1: sy, add: e.shiftKey };
      return;
    }
    if (S.tool === 'bar') {
      const sn = snapAt(sx, sy, e.shiftKey);
      if (!S.draft) { S.draft = { a: sn.p, b: sn.p }; draw(); return; }
      const a = S.draft.a;
      if (Math.hypot(sn.p[0] - a[0], sn.p[1] - a[1]) < TOL) return;
      mutate(() => { addBar(a, sn.p); }, true);
      S.draft = { a: sn.p, b: sn.p };
      renderPanel(); draw();
      return;
    }
    if (S.tool === 'probe') {
      if (!S.res || !S.res.ok) { toast('Sem resultados para sondar.', true); return; }
      if (S.mode === 'model') setMode('M');
      const hb = hitBar(sx, sy, 10);
      if (!hb) return;
      const near = S.probes.findIndex((p) => p.bar === hb.b.id && Math.abs(p.t - hb.p.tc) * hb.p.L * S.view.s < 8);
      if (near >= 0) S.probes.splice(near, 1); else S.probes.push({ bar: hb.b.id, t: hb.p.tc });
      draw();
      return;
    }
    if (S.tool === 'node') {
      const sn = snapAt(sx, sy, false);
      let nid;
      mutate(() => { nid = ensureNode(sn.p[0], sn.p[1]).id; }, true);
      S.sel.nodes.clear(); S.sel.bars.clear(); S.sel.nodes.add(nid);
      renderPanel(); draw();
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const [sx, sy] = evPos(e);
    S.cursor = [sx, sy];
    const [wx, wy] = toW(sx, sy);
    $('#coord').textContent = `X ${fmt(U.len(wx), 5)}   Y ${fmt(U.len(wy), 5)}  ${U.uL}`;
    if (S.pan) {
      S.view.ox = S.pan.ox + sx - S.pan.sx; S.view.oy = S.pan.oy + sy - S.pan.sy;
      if (Math.hypot(sx - S.pan.sx, sy - S.pan.sy) > 3) S.pan.moved = true;
      draw(); return;
    }
    if (S.drag) {
      if (!S.drag.moved && Math.hypot(sx - S.drag.sx, sy - S.drag.sy) < 4) return;
      S.drag.moved = true;
      const o = S.drag.orig.get(S.drag.node);
      const [x0, y0] = toW(S.drag.sx, S.drag.sy);
      let tx = o[0] + wx - x0, ty = o[1] + wy - y0;
      const g = S.model.settings.grid;
      if (S.model.settings.snapGrid && g > 0) { tx = Math.round(tx / g) * g; ty = Math.round(ty / g) * g; }
      const ddx = tx - o[0], ddy = ty - o[1];
      for (const [id, p] of S.drag.orig) { const n = nodeOf(id); n.x = p[0] + ddx; n.y = p[1] + ddy; }
      solve(); draw(); return;
    }
    if (S.box) { S.box.x1 = sx; S.box.y1 = sy; draw(); return; }
    if (S.tool === 'bar' || S.tool === 'node') {
      S.snap = snapAt(sx, sy, e.shiftKey && S.tool === 'bar');
      if (S.draft) S.draft.b = S.snap.p;
      draw(); return;
    }
    // hover
    const n = hitNode(sx, sy);
    const hb = n ? null : hitBar(sx, sy);
    const prev = S.hover;
    S.hover = hb ? { bar: hb.b.id } : n ? { node: n.id } : null;
    const tip = $('#tip');
    if (hb && S.res && S.res.ok && S.mode !== 'model') {
      const er = S.res.els.find((r) => r.id === hb.b.id);
      const x = hb.p.tc * er.L;
      const v = er.at(x);
      const a = nodeOf(hb.b.n1);
      S.hover.point = [a.x + er.c * x, a.y + er.s * x];
      tip.innerHTML = `<b>Barra ${er.id}</b> · x = ${fmt(U.len(x), 4)} ${U.uL}<br>` +
        `N = ${fmt(U.force(v.N), 4)} ${U.uF}<br>V = ${fmt(U.force(v.V), 4)} ${U.uF}<br>M = ${fmt(U.moment(v.M), 4)} ${U.uM}<br>` +
        `δ = ${fmt(Math.hypot(v.dx, v.dy), 4)} mm<br>σeq = ${fmt(v.seq, 4)} MPa · ${fmt(v.util * 100, 3)} %`;
      tip.style.left = sx + 16 + 'px'; tip.style.top = sy + 12 + 'px';
      tip.hidden = false;
    } else tip.hidden = true;
    canvas.style.cursor = S.space ? 'grab' : n || hb ? 'pointer' : 'default';
    if (prev || S.hover) draw();
  });

  canvas.addEventListener('pointerup', (e) => {
    const [sx, sy] = evPos(e);
    if (S.pan) {
      const p = S.pan; S.pan = null;
      canvas.style.cursor = S.tool === 'select' ? 'default' : 'crosshair';
      if (p.button === 2 && !p.moved && S.tool === 'bar' && S.draft) { S.draft = null; draw(); }
      return;
    }
    if (S.drag) {
      const d = S.drag; S.drag = null;
      if (d.moved) { S.undo.push(d.before); S.redo = []; after(); }
      return;
    }
    if (S.box) {
      const b = S.box; S.box = null;
      if (Math.hypot(b.x1 - b.x0, b.y1 - b.y0) < 4) { if (!b.add) { S.sel.nodes.clear(); S.sel.bars.clear(); } }
      else {
        const [ax, ay] = toW(Math.min(b.x0, b.x1), Math.max(b.y0, b.y1)), [bx, by] = toW(Math.max(b.x0, b.x1), Math.min(b.y0, b.y1));
        const inside = (n) => n.x >= ax && n.x <= bx && n.y >= ay && n.y <= by;
        if (!b.add) { S.sel.nodes.clear(); S.sel.bars.clear(); }
        const crossing = b.x1 < b.x0; // janela da direita p/ esquerda seleciona barras que cruzam
        for (const bar of S.model.bars) {
          const n1 = nodeOf(bar.n1), n2 = nodeOf(bar.n2);
          if (crossing ? inside(n1) || inside(n2) : inside(n1) && inside(n2)) S.sel.bars.add(bar.id);
        }
        if (!S.sel.bars.size) for (const n of S.model.nodes) if (inside(n)) S.sel.nodes.add(n.id);
      }
      renderPanel(); draw();
    }
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [sx, sy] = evPos(e);
    const f = Math.exp(-e.deltaY * 0.0015);
    const [wx, wy] = toW(sx, sy);
    S.view.s = Math.min(Math.max(S.view.s * f, 1e-5), 100);
    S.view.ox = sx - wx * S.view.s; S.view.oy = sy + wy * S.view.s;
    draw();
  }, { passive: false });
  /* Toque (celular/tablet): 2 dedos = pinça (zoom) e arrastar; 1 dedo em área vazia com Selecionar = mover a vista. */
  const touches = new Map();
  let pinch = null;
  const pinchState = () => { const [a, b] = [...touches.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 }; };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, evPos(e));
    if (touches.size === 2) {
      S.box = null; S.pan = null; S.draft = null;
      if (S.drag) { if (S.drag.moved) { S.model = normalize(JSON.parse(S.drag.before)); solve(); } S.drag = null; }
      const p = pinchState();
      pinch = { d0: p.d, s0: S.view.s, wx: (p.mx - S.view.ox) / S.view.s, wy: (S.view.oy - p.my) / S.view.s };
      e.stopImmediatePropagation(); draw(); return;
    }
    if (touches.size === 1 && S.tool === 'select') {
      const [sx, sy] = evPos(e);
      if (!hitNode(sx, sy, 16) && !hitBar(sx, sy, 14)) { S.pan = { sx, sy, ox: S.view.ox, oy: S.view.oy, moved: false, button: 0 }; e.stopImmediatePropagation(); }
    }
  }, { capture: true });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
    touches.set(e.pointerId, evPos(e));
    if (pinch && touches.size >= 2) {
      const p = pinchState();
      S.view.s = Math.min(Math.max(pinch.s0 * (p.d / pinch.d0), 1e-5), 100);
      S.view.ox = p.mx - pinch.wx * S.view.s; S.view.oy = p.my + pinch.wy * S.view.s;
      e.stopImmediatePropagation(); draw();
    }
  }, { capture: true });
  const touchEnd = (e) => {
    if (e.pointerType !== 'touch') return;
    touches.delete(e.pointerId);
    if (pinch) { if (touches.size < 2) { pinch = null; touches.clear(); } e.stopImmediatePropagation(); }
  };
  canvas.addEventListener('pointerup', touchEnd, { capture: true });
  canvas.addEventListener('pointercancel', (e) => { touchEnd(e); S.pan = null; S.box = null; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', (e) => {
    if (S.tool === 'bar') { S.draft = null; draw(); }
  });
  canvas.addEventListener('pointerleave', () => { $('#tip').hidden = true; S.hover = null; S.snap = null; draw(); });

  /* ---------------- teclado ---------------- */
  window.addEventListener('keydown', (e) => {
    const ov = $('#reportOverlay') || $('#calcOverlay');
    if (ov) { if (e.key === 'Escape') ov.remove(); return; }
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'select' || tag === 'textarea';
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (k === 'y' && !typing) { e.preventDefault(); redo(); }
      else if (k === 's') { e.preventDefault(); saveFile(); }
      else if (k === 'o') { e.preventDefault(); $('#fileIn').click(); }
      else if (k === 'a' && !typing) { e.preventDefault(); S.model.bars.forEach((b) => S.sel.bars.add(b.id)); renderPanel(); draw(); }
      return;
    }
    if (typing) { if (e.key === 'Escape') e.target.blur(); return; }
    if (e.key === ' ') { S.space = true; canvas.style.cursor = 'grab'; e.preventDefault(); return; }
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      if (S.draft) S.draft = null;
      else if (S.tool === 'probe' && S.probes.length) S.probes = [];
      else if (S.tool !== 'select') setTool('select');
      else { S.sel.nodes.clear(); S.sel.bars.clear(); renderPanel(); }
      draw();
    } else if (k === 'delete' || k === 'backspace') deleteSelection();
    else if (k === 'v') setTool('select');
    else if (k === 'b') setTool('bar');
    else if (k === 'n') setTool('node');
    else if (k === 'p') setTool('probe');
    else if (k === 'f') fitView();
    else if (k === 'g') { S.model.settings.snapGrid = !S.model.settings.snapGrid; toast('Snap na grade: ' + (S.model.settings.snapGrid ? 'ligado' : 'desligado')); syncToggles(); save(); }
    else if ('1234567'.includes(k)) setMode(['model', 'deform', 'N', 'V', 'M', 'util', 'buckle'][+k - 1]);
    else if (k === 'enter' || /^[-@0-9.,]$/.test(e.key)) { const c = $('#cmd'); c.focus(); if (k !== 'enter') { c.value = e.key; e.preventDefault(); } }
  });
  window.addEventListener('keyup', (e) => { if (e.key === ' ') { S.space = false; canvas.style.cursor = S.tool === 'select' ? 'default' : 'crosshair'; } });

  /* ---------------- linha de comando de coordenadas ---------------- */
  function parsePoint(txt, ref) {
    txt = txt.trim();
    if (!txt) return null;
    let rel = false;
    if (txt[0] === '@') { rel = true; txt = txt.slice(1).trim(); }
    if (txt.includes('<')) {
      const [l, a] = txt.split('<').map(num);
      if (!Number.isFinite(l) || !Number.isFinite(a)) return null;
      const L = U.lenIn(l), r = (a * Math.PI) / 180;
      const o = ref || [0, 0];
      return [o[0] + L * Math.cos(r), o[1] + L * Math.sin(r)];
    }
    const parts = txt.split(/[;\s]+/).filter(Boolean);
    if (parts.length !== 2) return null;
    const x = num(parts[0]), y = num(parts[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const p = [U.lenIn(x), U.lenIn(y)];
    if (rel) { const o = ref || [0, 0]; return [o[0] + p[0], o[1] + p[1]]; }
    return p;
  }
  $('#cmd').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const c = e.target;
    const ref = S.draft ? S.draft.a : S.lastPoint;
    let p = null;
    if (S.draft && /^\s*[0-9]+([.,][0-9]+)?\s*$/.test(c.value)) {
      // só um número: comprimento da barra na direção em que o mouse aponta (Shift = ortogonal, já aplicado ao rascunho)
      const Lw = U.lenIn(num(c.value)), a = S.draft.a, b = S.draft.b;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ux = d > 1e-9 ? (b[0] - a[0]) / d : 1, uy = d > 1e-9 ? (b[1] - a[1]) / d : 0;
      if (Lw > 0) p = [a[0] + Lw * ux, a[1] + Lw * uy];
    } else p = parsePoint(c.value, ref);
    if (!p) { c.classList.add('invalid'); toast(S.draft ? 'Digite o comprimento (ex.: 1500) ou "x y", "@dx dy", "@L<ângulo"' : 'Formato: "x y", "@dx dy" ou "@L<ângulo" (vírgula decimal)', true); return; }
    c.classList.remove('invalid'); c.value = '';
    S.lastPoint = p;
    if (S.tool !== 'bar') setTool('bar');
    if (!S.draft) { S.draft = { a: p, b: p }; toast('Ponto inicial definido. Digite o próximo ponto.'); draw(); return; }
    const a = S.draft.a;
    mutate(() => addBar(a, p), true);
    S.draft = { a: p, b: p };
    renderPanel(); draw();
  });

  /* ---------------- campos ---------------- */
  let keySeq = 0;
  function field(lbl, value, unit, onCommit, o = {}) {
    const key = o.key || 'f' + keySeq++;
    const inp = h('input', { type: 'text', class: 'num', 'data-key': key, value: value === null || (o.blankZero && value === 0) ? '' : fmtIn(value), placeholder: o.placeholder || (value === null ? 'vários' : ''), title: o.title });
    inp.addEventListener('change', () => {
      const raw = inp.value.trim();
      if (raw === '' && value === null) return;
      const v = raw === '' ? 0 : num(raw);
      if (!Number.isFinite(v) || (o.min != null && v < o.min) || (o.positive && v <= 0)) { inp.classList.add('invalid'); toast('Valor inválido', true); return; }
      onCommit(v);
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
    return h('label', { class: 'field' + (o.cls ? ' ' + o.cls : '') }, h('span', { class: 'lbl' }, lbl), inp, h('span', { class: 'unit' }, unit || ''));
  }
  function textField(lbl, value, onCommit, key) {
    const inp = h('input', { type: 'text', 'data-key': key, value });
    inp.addEventListener('change', () => onCommit(inp.value));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
    return h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, lbl), inp);
  }
  function check(lbl, checked, onChange, o = {}) {
    const inp = h('input', { type: 'checkbox', checked: !!checked, 'data-key': o.key });
    if (o.indeterminate) inp.indeterminate = true;
    inp.addEventListener('change', () => onChange(inp.checked));
    return h('label', { class: 'check', title: o.title }, inp, h('span', null, lbl));
  }
  function select(options, value, onChange, o = {}) {
    const s = h('select', { 'data-key': o.key }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
    if (value === null) s.prepend(h('option', { value: '', selected: true, disabled: true }, '— vários —'));
    s.addEventListener('change', () => onChange(s.value));
    return s;
  }
  function section(title, ...kids) { return h('div', { class: 'sec' }, h('h3', null, title), ...kids); }
  function kv(rows) {
    return h('table', { class: 'kv' }, rows.filter(Boolean).map(([k, v, cls]) => h('tr', { class: cls || '' }, h('td', null, k), h('td', null, v))));
  }
  const same = (arr, f) => { if (!arr.length) return null; const v0 = f(arr[0]); return arr.every((x) => f(x) === v0) ? v0 : null; };

  /* ---------------- painel ---------------- */
  function renderPanel() {
    const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    const body = $('#panelBody');
    const scroll = body.scrollTop;
    body.innerHTML = '';
    keySeq = 0;
    document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.tab));
    const fn = { props: panelProps, lib: panelLib, crit: panelCrit, res: panelRes, mod: () => (FT.modPanel ? FT.modPanel() : h('div')) }[S.tab] || panelProps;
    body.appendChild(fn());
    body.scrollTop = scroll;
    if (active) {
      const el = body.querySelector(`[data-key="${active}"]`);
      if (el) { el.focus(); if (el.select) el.select(); }
    }
  }
  // re-render diferido para que o foco no próximo campo (Tab) seja preservado
  function later(fn) { mutate(fn, true); setTimeout(renderPanel, 0); }

  function panelProps() {
    const nodes = [...S.sel.nodes].map(nodeOf).filter(Boolean);
    const bars = [...S.sel.bars].map(barOf).filter(Boolean);
    if (bars.length) return panelBars(bars);
    if (nodes.length) return panelNodes(nodes);
    return panelEmpty();
  }

  function panelEmpty() {
    const m = S.model;
    const matOpts = m.materials.map((x) => [x.id, x.name]), secOpts = m.sections.map((x) => [x.id, x.name]);
    return h('div', null,
      section('Modelo',
        textField('Nome', m.name || '', (v) => later(() => (m.name = v)), 'mname'),
        kv([['Nós', m.nodes.length], ['Barras', m.bars.length], ['Unidades', `${U.uL}, ${U.uF}, ${U.uM}`]])),
      section('Padrão para novas barras',
        h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'Material'), select(matOpts, m.defaults.mat, (v) => later(() => (m.defaults.mat = v)))),
        h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'Seção'), select(secOpts, m.defaults.sec, (v) => later(() => (m.defaults.sec = v))))),
      section('Como usar',
        h('ol', { class: 'guide' },
          h('li', null, h('b', null, 'Desenhe'), ' com a ferramenta Barra (', h('kbd', null, 'B'), '): clique ponto a ponto ou digite coordenadas na barra inferior (ex.: ', h('code', null, '0 0'), ', ', h('code', null, '@6 0'), ', ', h('code', null, '@3<45'), ').'),
          h('li', null, h('b', null, 'Selecione'), ' (', h('kbd', null, 'V'), ') um nó para definir apoio e cargas nodais, ou uma barra para seção, rótulas e cargas distribuídas.'),
          h('li', null, 'O cálculo é ', h('b', null, 'automático'), ' a cada alteração. Veja os resultados nas abas acima do desenho (', h('kbd', null, '1'), '–', h('kbd', null, '6'), ').'),
          h('li', null, 'Passe o mouse sobre uma barra nos modos de resultado para ler N, V, M, δ e σ em qualquer ponto.'),
          h('li', null, 'Navegação: roda do mouse = zoom · botão do meio/direito ou espaço+arrastar = mover · ', h('kbd', null, 'F'), ' = enquadrar.'))));
  }

  const SUPPORTS = [
    ['free', 'Livre', {}],
    ['rollY', 'Rolete (Y)', { uy: true }],
    ['rollX', 'Rolete (X)', { ux: true }],
    ['pin', 'Articulado', { ux: true, uy: true }],
    ['fix', 'Engaste', { ux: true, uy: true, rz: true }],
    ['slide', 'Engaste deslizante', { uy: true, rz: true }],
  ];
  function supKey(sp) {
    for (const [k, , s] of SUPPORTS) if (!!sp.ux === !!s.ux && !!sp.uy === !!s.uy && !!sp.rz === !!s.rz) return k;
    return 'custom';
  }

  function panelNodes(nodes) {
    const one = nodes.length === 1 ? nodes[0] : null;
    const title = one ? `Nó ${one.id}` : `${nodes.length} nós selecionados`;
    const sk = same(nodes, (n) => supKey(n.sup));
    const setAll = (f) => later(() => nodes.forEach(f));
    const supBtns = h('div', { class: 'sup-grid' }, SUPPORTS.map(([k, t, s]) =>
      h('button', { class: 'sup-btn' + (sk === k ? ' active' : ''), title: t, onclick: () => setAll((n) => { n.sup = Object.assign({}, s, { kx: n.sup.kx, ky: n.sup.ky, kr: n.sup.kr }); }) },
        h('span', { class: 'sup-ico', html: supIcon(k) }), h('span', null, t))));
    const flag = (f, lbl) => {
      const v = same(nodes, (n) => !!n.sup[f]);
      return check(lbl, v === true, (c) => setAll((n) => (n.sup[f] = c)), { indeterminate: v === null });
    };
    const val = (f) => same(nodes, f);
    const out = [
      h('div', { class: 'panel-title' }, h('span', { class: 'badge node' }, 'NÓ'), title),
    ];
    if (one) out.push(section('Posição',
      h('div', { class: 'row2' },
        field('X', U.len(one.x), U.uL, (v) => later(() => (one.x = U.lenIn(v)))),
        field('Y', U.len(one.y), U.uL, (v) => later(() => (one.y = U.lenIn(v)))))));
    out.push(section('Apoio', supBtns,
      h('div', { class: 'row3' }, flag('ux', 'Restringe X'), flag('uy', 'Restringe Y'), flag('rz', 'Restringe giro')),
      h('details', { class: 'adv', open: nodes.some((n) => n.sup.kx > 0 || n.sup.ky > 0 || n.sup.kr > 0) },
        h('summary', null, 'Apoio elástico (molas)'),
        field('Mola kx', val((n) => U.kTrans(n.sup.kx || 0)), `${U.uF}/${U.uL}`, (v) => setAll((n) => (n.sup.kx = U.kTransIn(v))), { min: 0 }),
        field('Mola ky', val((n) => U.kTrans(n.sup.ky || 0)), `${U.uF}/${U.uL}`, (v) => setAll((n) => (n.sup.ky = U.kTransIn(v))), { min: 0 }),
        field('Mola kθ', val((n) => U.moment(n.sup.kr || 0)), `${U.uM}/rad`, (v) => setAll((n) => (n.sup.kr = U.momentIn(v))), { min: 0 }),
        h('p', { class: 'note' }, 'A mola só atua na direção que não estiver restringida.'))));
    out.push(section('Carga no nó',
      h('div', { class: 'quick' },
        h('span', null, 'Atalho: '),
        field('↓ Peso', null, U.uF, (v) => setAll((n) => { n.loads.fy = -Math.abs(U.forceIn(v)); }), { placeholder: 'valor', title: 'Digite o valor da carga vertical para baixo' })),
      h('div', { class: 'dir-btns' }, h('span', null, 'Sentido: '),
        [['↓', 270, 'Para baixo'], ['↑', 90, 'Para cima'], ['→', 0, 'Para a direita'], ['←', 180, 'Para a esquerda']].map(([t, a, ti]) =>
          h('button', { class: 'small', title: ti + ' (mantém o módulo)', onclick: () => setAll((n) => { const F = Math.hypot(n.loads.fx || 0, n.loads.fy || 0); const r = (a * Math.PI) / 180; n.loads.fx = Math.abs(Math.cos(r)) < 1e-12 ? 0 : F * Math.cos(r); n.loads.fy = Math.abs(Math.sin(r)) < 1e-12 ? 0 : F * Math.sin(r); }) }, t))),
      h('div', { class: 'row2' },
        field('|F| módulo', val((n) => U.force(Math.hypot(n.loads.fx || 0, n.loads.fy || 0))), U.uF, (v) => setAll((n) => {
          const F = Math.abs(U.forceIn(v)), cur = Math.hypot(n.loads.fx || 0, n.loads.fy || 0);
          const a = cur > 0 ? Math.atan2(n.loads.fy || 0, n.loads.fx || 0) : -Math.PI / 2;
          n.loads.fx = Math.abs(Math.cos(a)) < 1e-12 ? 0 : F * Math.cos(a); n.loads.fy = Math.abs(Math.sin(a)) < 1e-12 ? 0 : F * Math.sin(a);
        }), { title: 'Intensidade da força concentrada (o sentido segue o ângulo)' }),
        field('Ângulo', val((n) => { const fx = n.loads.fx || 0, fy = n.loads.fy || 0; if (!fx && !fy) return 270; let a = (Math.atan2(fy, fx) * 180) / Math.PI; if (a < 0) a += 360; return a; }), '°', (v) => setAll((n) => {
          const F = Math.hypot(n.loads.fx || 0, n.loads.fy || 0), r = (v * Math.PI) / 180;
          n.loads.fx = Math.abs(Math.cos(r)) < 1e-12 ? 0 : F * Math.cos(r); n.loads.fy = Math.abs(Math.sin(r)) < 1e-12 ? 0 : F * Math.sin(r);
        }), { title: 'Medido a partir do eixo X, anti-horário: 0° = →, 90° = ↑, 180° = ←, 270° = ↓' })),
      field('Fx', val((n) => U.force(n.loads.fx || 0)), U.uF, (v) => setAll((n) => (n.loads.fx = U.forceIn(v)))),
      field('Fy', val((n) => U.force(n.loads.fy || 0)), U.uF, (v) => setAll((n) => (n.loads.fy = U.forceIn(v)))),
      field('Mz', val((n) => U.moment(n.loads.mz || 0)), U.uM, (v) => setAll((n) => (n.loads.mz = U.momentIn(v)))),
      h('p', { class: 'note' }, 'Sinais: X → direita, Y ↑ para cima, momento anti-horário positivo. Ângulo a partir do eixo X, anti-horário (270° = para baixo). Para pôr uma força no meio de uma barra, crie um nó com a ferramenta Nó (N) no ponto desejado ou use "Carga concentrada" no painel da barra.')));
    if (one && S.res && S.res.ok) {
      const r = S.res.nodes.find((q) => q.id === one.id);
      const rows = [
        ['Desloc. X', `${fmt(r.dx, 4)} mm`], ['Desloc. Y', `${fmt(r.dy, 4)} mm`],
        ['Giro', Number.isFinite(r.rz) ? `${fmt(r.rz, 4)} rad (${fmt((r.rz * 180) / Math.PI, 3)}°)` : '— (nó rotulado)'],
      ];
      if (r.hasR[0]) rows.push(['Reação Rx', `${fmt(U.force(r.rx), 4)} ${U.uF}`, 'hl']);
      if (r.hasR[1]) rows.push(['Reação Ry', `${fmt(U.force(r.ry), 4)} ${U.uF}`, 'hl']);
      if (r.hasR[2]) rows.push(['Reação Mz', `${fmt(U.moment(r.mz), 4)} ${U.uM}`, 'hl']);
      out.push(section('Resultados', kv(rows)));
    }
    out.push(h('div', { class: 'actions' }, h('button', { class: 'danger', onclick: deleteSelection }, 'Excluir nó(s)')));
    return h('div', null, out);
  }

  function panelBars(bars) {
    const m = S.model;
    const one = bars.length === 1 ? bars[0] : null;
    const setAll = (f) => later(() => bars.forEach(f));
    const matOpts = m.materials.map((x) => [x.id, x.name]), secOpts = m.sections.map((x) => [x.id, `${x.name}`]);
    const out = [h('div', { class: 'panel-title' }, h('span', { class: 'badge bar' }, 'BARRA'), one ? `Barra ${one.id}` : `${bars.length} barras selecionadas`)];
    if (one) {
      const a = nodeOf(one.n1), c = nodeOf(one.n2);
      const L = Math.hypot(c.x - a.x, c.y - a.y), ang = (Math.atan2(c.y - a.y, c.x - a.x) * 180) / Math.PI;
      out.push(kv([['Nós', `N${one.n1} → N${one.n2}`]]));
      // comprimento e ângulo editáveis: move o nó final (N2) mantendo o inicial (N1)
      const moveEnd = (Lnew, angDeg) => later(() => {
        const r = (angDeg * Math.PI) / 180;
        c.x = a.x + Lnew * Math.cos(r); c.y = a.y + Lnew * Math.sin(r);
        if (Math.abs(c.x) < 1e-9) c.x = 0; if (Math.abs(c.y) < 1e-9) c.y = 0;
      });
      out.push(h('div', { class: 'row2' },
        field('Comprimento', U.len(L), U.uL, (v) => { if (v > 0) moveEnd(U.lenIn(v), ang); }, { min: 0, title: 'Altera o comprimento movendo o nó final N' + one.n2 }),
        field('Ângulo', ang, '°', (v) => moveEnd(L, v), { title: '0° = horizontal para a direita, 90° = vertical para cima (move o nó final)' })),
        h('p', { class: 'note' }, `Alterar comprimento ou ângulo move o nó N${one.n2} (as barras ligadas a ele acompanham).`));
    }
    const hi = same(bars, (b) => !!b.hingeI), hj = same(bars, (b) => !!b.hingeJ);
    out.push(section('Material e seção',
      h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'Material'), select(matOpts, same(bars, (b) => b.mat), (v) => setAll((b) => (b.mat = v)))),
      h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'Seção'), select(secOpts, same(bars, (b) => b.sec), (v) => setAll((b) => (b.sec = v)))),
      h('div', { class: 'links' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); S.tab = 'lib'; renderPanel(); } }, 'Editar / criar seções e materiais →'))));
    out.push(section('Ligações nas extremidades',
      h('div', { class: 'row2' },
        check('Rótula no início' + (one ? ` (N${one.n1})` : ''), hi === true, (c) => setAll((b) => (b.hingeI = c)), { indeterminate: hi === null }),
        check('Rótula no fim' + (one ? ` (N${one.n2})` : ''), hj === true, (c) => setAll((b) => (b.hingeJ = c)), { indeterminate: hj === null })),
      h('div', { class: 'btnrow' },
        h('button', { onclick: () => setAll((b) => { b.hingeI = true; b.hingeJ = true; }) }, 'Treliça (birrotulada)'),
        h('button', { onclick: () => setAll((b) => { b.hingeI = false; b.hingeJ = false; }) }, 'Engastar nas duas pontas'))));

    // cargas distribuídas
    const distBox = h('div', { class: 'loads' });
    if (one) {
      one.dists.forEach((d, i) => distBox.appendChild(distEditor(one, d, i)));
      if (!one.dists.length) distBox.appendChild(h('p', { class: 'note' }, 'Nenhuma carga distribuída.'));
    } else {
      const n = bars.reduce((s, b) => s + b.dists.length, 0);
      distBox.appendChild(h('p', { class: 'note' }, `${n} carga(s) distribuída(s) nas barras selecionadas.`));
    }
    const qAdd = Number(U.dist(-10).toPrecision(2)); // valor inicial ≈ 10 kN/m para baixo, na unidade atual
    const addQ = (sys) => setAll((b) => b.dists.push({ sys, uniform: true, qx1: 0, qy1: U.distIn(qAdd), qx2: 0, qy2: U.distIn(qAdd) }));
    out.push(section('Cargas distribuídas', distBox,
      h('div', { class: 'btnrow' },
        h('button', { class: 'primary', onclick: () => addQ('G') }, '+ Uniforme (global)'),
        h('button', { onclick: () => addQ('L') }, '+ Uniforme (local)'),
        !one && h('button', { class: 'danger', onclick: () => setAll((b) => (b.dists = [])) }, 'Remover todas'))));

    if (one) {
      const ptBox = h('div', { class: 'loads' });
      one.pts.forEach((p, i) => ptBox.appendChild(ptEditor(one, p, i)));
      if (!one.pts.length) ptBox.appendChild(h('p', { class: 'note' }, 'Nenhuma carga concentrada sobre a barra.'));
      const a = nodeOf(one.n1), c = nodeOf(one.n2), L = Math.hypot(c.x - a.x, c.y - a.y);
      out.push(section('Cargas concentradas na barra', ptBox,
        h('div', { class: 'btnrow' }, h('button', { class: 'primary', onclick: () => later(() => one.pts.push({ a: L / 2, sys: 'G', fx: 0, fy: U.forceIn(Number(U.force(-10000).toPrecision(2))) })) }, '+ Carga concentrada'))));
    }

    // flambagem (aba Calc Flambagem)
    const rr = one && S.res && S.res.ok ? S.res.els.find((q) => q.id === one.id) : null;
    const cfg = rr && rr.buckCfg;
    const condOpts = [['auto', 'Automático' + (cfg && cfg.condAuto ? ` (${FT.buckCases.find((c) => c[0] === cfg.cond)[1]})` : ' (d, ou e em balanço)')]].concat(FT.buckCases.map((c) => [c[0], `${c[1]} — K = ${fmt(c[3], 3)}`]));
    out.push(section('Flambagem (barra comprimida)',
      h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'Apoios'), select(condOpts, same(bars, (b) => (b.buck && b.buck.cond) || 'auto'), (v) => setAll((b) => { b.buck = Object.assign({}, b.buck, { cond: v }); }))),
      field('K manual', same(bars, (b) => (b.buck && b.buck.K) || 0), '', (v) => setAll((b) => { b.buck = Object.assign({}, b.buck, { K: v > 0 ? v : null }); }), { min: 0, blankZero: true, placeholder: cfg ? `auto ${fmt(cfg.K, 3)}` : 'auto', title: '0 = usa o K recomendado da condição de apoio' }),
      field('Comprimento destravado', same(bars, (b) => (b.buck && b.buck.Lb ? U.len(b.buck.Lb) : 0)), U.uL, (v) => setAll((b) => { b.buck = Object.assign({}, b.buck, { Lb: v > 0 ? U.lenIn(v) : null }); }), { min: 0, blankZero: true, placeholder: cfg ? `auto ${fmt(U.len(cfg.Lb), 4)}` : 'auto', title: '0 = comprimento do trecho (barras colineares entre apoios ou ligações)' }),
      h('p', { class: 'note' }, 'Automático: K = 1,0 (rotulada–rotulada) ou 2,1 em balanço; comprimento = trecho. Ajuste conforme os travamentos reais.')));

    if (rr) out.push(barResults(rr));
    if (FT.barSizingPanel) { try { out.push(FT.barSizingPanel(bars)); } catch (e) { console.error(e); } }
    out.push(h('div', { class: 'actions' }, h('button', { class: 'danger', onclick: deleteSelection }, 'Excluir barra(s)')));
    return h('div', null, out);
  }

  function distEditor(b, d, i) {
    const qx = (v) => U.dist(v), qin = (v) => U.distIn(v);
    const uniform = d.uniform !== false && d.qx1 === d.qx2 && d.qy1 === d.qy2;
    const set = (f) => later(f);
    const box = h('div', { class: 'load-card' },
      h('div', { class: 'load-head' },
        h('b', null, `q${i + 1}`),
        select([['G', 'Global (X, Y)'], ['L', 'Local (x, y da barra)']], d.sys, (v) => set(() => (d.sys = v))),
        check('Uniforme', uniform, (c) => set(() => { d.uniform = c; if (c) { d.qx2 = d.qx1; d.qy2 = d.qy1; } })),
        h('button', { class: 'icon danger', title: 'Remover', onclick: () => set(() => b.dists.splice(i, 1)) }, '✕')),
      uniform
        ? h('div', { class: 'row2' },
          field(d.sys === 'L' ? 'qx' : 'qX', qx(d.qx1), U.uQ, (v) => set(() => { d.qx1 = d.qx2 = qin(v); })),
          field(d.sys === 'L' ? 'qy' : 'qY', qx(d.qy1), U.uQ, (v) => set(() => { d.qy1 = d.qy2 = qin(v); })))
        : h('div', null,
          h('div', { class: 'row2' },
            field('qx início', qx(d.qx1), U.uQ, (v) => set(() => (d.qx1 = qin(v)))),
            field('qy início', qx(d.qy1), U.uQ, (v) => set(() => (d.qy1 = qin(v))))),
          h('div', { class: 'row2' },
            field('qx fim', qx(d.qx2), U.uQ, (v) => set(() => (d.qx2 = qin(v)))),
            field('qy fim', qx(d.qy2), U.uQ, (v) => set(() => (d.qy2 = qin(v)))))));
    return box;
  }
  function ptEditor(b, p, i) {
    const set = (f) => later(f);
    return h('div', { class: 'load-card' },
      h('div', { class: 'load-head' },
        h('b', null, `P${i + 1}`),
        select([['G', 'Global (X, Y)'], ['L', 'Local (x, y)']], p.sys, (v) => set(() => (p.sys = v))),
        h('button', { class: 'icon danger', title: 'Remover', onclick: () => set(() => b.pts.splice(i, 1)) }, '✕')),
      field('Dist. do início', U.len(p.a), U.uL, (v) => set(() => (p.a = U.lenIn(v))), { min: 0 }),
      h('div', { class: 'row2' },
        field('Fx', U.force(p.fx), U.uF, (v) => set(() => (p.fx = U.forceIn(v)))),
        field('Fy', U.force(p.fy), U.uF, (v) => set(() => (p.fy = U.forceIn(v))))));
  }

  function verdict(u) { return u <= 1 ? h('span', { class: 'ok' }, `✔ ${fmt(u * 100, 3)} %`) : h('span', { class: 'bad' }, `✘ ${fmt(u * 100, 3)} %`); }
  function barResults(r) {
    const st = S.model.settings;
    const mx = r.max;
    return section('Resultados da barra',
      kv([
        ['N máx (tração)', `${fmt(U.force(Math.max(mx.Nmax, 0)), 4)} ${U.uF}`],
        ['N mín (compressão)', `${fmt(U.force(Math.min(mx.Nmin, 0)), 4)} ${U.uF}`],
        ['|V| máx', `${fmt(U.force(mx.Vabs), 4)} ${U.uF}`],
        ['M máx (+)', `${fmt(U.moment(Math.max(mx.Mmax, 0)), 4)} ${U.uM}`],
        ['M mín (−)', `${fmt(U.moment(Math.min(mx.Mmin, 0)), 4)} ${U.uM}`],
        ['σ = |N|/A + |M|/W', `${fmt(mx.sig, 4)} MPa`],
        ['τ = k·V/Av', `${fmt(mx.tau, 4)} MPa`],
        ['σeq = √(σ²+3τ²)', `${fmt(mx.seq, 4)} MPa`],
        ['σadm = fy/FS', `${fmt(r.sAdm, 4)} MPa`],
        ['FS real = fy/σeq', mx.seq > 0 ? fmt(r.sAdm * st.FS / mx.seq, 3) : '—'],
        ['Aproveitamento (tensões)', verdict(mx.util), 'hl'],
        [mx.cantilever ? 'Flecha do balanço' : 'Flecha do trecho', `${fmt(mx.defl, 4)} mm`],
        [`δ adm = L/${fmt(st.deflN, 4)} (L = ${fmt(U.len(mx.spanL), 4)} ${U.uL})`, `${fmt(mx.dispAdm, 4)} mm`],
        ['Flecha', verdict(mx.utilDefl), 'hl'],
        ['Desloc. absoluto máx.', `${fmt(mx.disp, 4)} mm`],
        r.selfW ? ['Peso próprio', `${fmt((r.selfW * 1000) / U.G, 4)} kg/m`] : null,
      ]),
      buckResults(r));
  }
  function buckResults(r) {
    const o = r.buck, cfg = r.buckCfg;
    if (!o) return h('p', { class: 'note' }, 'Barra sem compressão: flambagem não se aplica.');
    const g = U.G;
    const rows = h('div', null,
      h('h3', { class: 'sub' }, 'Flambagem — ASME BTH-1 (Nd = ' + fmt(o.Nd, 2) + ')'),
      kv([
        ['Compressão P (sem ψ)', `${fmt(o.P / g, 5)} kgf · ${fmt(U.force(o.P), 4)} ${U.uF}`],
        ['K · L', `${fmt(cfg.K, 3)} × ${fmt(U.len(cfg.Lb), 4)} ${U.uL}` + (cfg.Kauto && cfg.LbAuto ? ' (auto)' : '')],
        ['r mín. (eixo ' + (o.weakAxis ? 'fraco, fora do plano' : 'de flexão') + ')', `${fmt(o.r / 10, 4)} cm`],
        ['λ = K·L/r', `${fmt(o.lam, 4)}` + (o.lamOkBTH ? '' : ' > 120 ✘')],
        ['Fa', `${fmt(o.Fa, 4)} MPa (${o.inelastic ? 'inelástico' : 'elástico'})`],
        ['Pa = Fa·A', `${fmt(o.Pa / g, 5)} kgf`],
        ['P / Pa', verdict(o.utilBTH), 'hl'],
        r.max.Mabs > 0 ? ['Flexo-compressão fa/Fa + fb/((1−fa/F′e)·σadm)', verdict(o.inter), 'hl'] : null,
        ['Euler Pcr (sem FS)', `${fmt(o.Pcr / g, 5)} kgf`],
        ['NBR 8800: γf·P / Nc,Rd', `${fmt(o.utilNBR * 100, 3)} %`],
        ['EN 1993 (curva ' + o.curve + '): γf·P / Nb,Rd', `${fmt(o.utilEC * 100, 3)} %`],
      ]),
      h('details', { class: 'adv' }, h('summary', null, 'Ver cálculo completo (como na aba Calc Flambagem)'), calcTable(FT.buckRows(o, null, { g }, cfg.K, FT.buckCases.find((c) => c[0] === cfg.cond)))),
      h('p', { class: 'note' }, 'Interação de flexo-compressão: forma da BTH-1 (eq. 3-29) com Cm = 1 e Fb = σadm do critério. Não cobre flambagem lateral com torção nem flambagem local.'));
    return rows;
  }
  /* Tabela de resultados no formato das calculadoras */
  function calcTable(rows) {
    const t = h('table', { class: 'calc-out' });
    for (const r of rows) {
      if (!r) continue;
      if (r.h) { t.appendChild(h('tr', { class: 'ch' }, h('td', { colspan: 3 }, r.h))); continue; }
      if (r.note && r.label == null) { t.appendChild(h('tr', { class: 'cn' }, h('td', { colspan: 3, class: r.cls || '' }, r.note))); continue; }
      if (r.verdict !== undefined) {
        const txt = r.verdict == null ? 'REVISAR DADOS' : r.verdict ? 'APROVADO' : 'REPROVADO';
        t.appendChild(h('tr', { class: 'cv' }, h('td', null, r.label), h('td', { colspan: 2, class: r.verdict ? 'ok' : 'bad' }, txt)));
        continue;
      }
      if (r.check !== undefined) {
        t.appendChild(h('tr', { class: 'cc' }, h('td', null, r.label), h('td', { class: r.check == null ? 'warn' : r.check ? 'ok' : 'bad' }, r.check == null ? 'VERIFICAR' : r.check ? 'OK' : 'NÃO PASSA'), h('td', { class: 'cnote' }, r.note || '')));
        continue;
      }
      const val = typeof r.value === 'number' && Number.isFinite(r.value) ? fmt(r.value, 5) : r.value == null || typeof r.value === 'number' ? '–' : r.value;
      t.appendChild(h('tr', { class: r.main ? 'cm' : '' }, h('td', null, r.label), h('td', { class: 'cval' }, val, ' ', h('span', { class: 'cunit' }, r.unit || '')), h('td', { class: 'cnote' }, r.note || '')));
    }
    return t;
  }

  /* ---------------- biblioteca ---------------- */
  function panelLib() {
    const m = S.model;
    const usedM = new Set(m.bars.map((b) => b.mat)), usedS = new Set(m.bars.map((b) => b.sec));
    const selBars = [...S.sel.bars];
    const mats = m.materials.map((mt) => h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('input', { type: 'text', class: 'title-input', value: mt.name, 'data-key': 'mn' + mt.id, onchange: (e) => later(() => (mt.name = e.target.value)) }),
        h('button', { class: 'icon danger', title: usedM.has(mt.id) ? 'Em uso por barras' : 'Excluir', disabled: usedM.has(mt.id) || m.materials.length < 2, onclick: () => later(() => { m.materials = m.materials.filter((x) => x !== mt); if (m.defaults.mat === mt.id) m.defaults.mat = m.materials[0].id; }) }, '✕')),
      h('div', { class: 'row2' },
        field('E', mt.E, 'MPa', (v) => later(() => (mt.E = v)), { positive: true, key: 'mE' + mt.id }),
        field('fy', mt.fy, 'MPa', (v) => later(() => (mt.fy = v)), { positive: true, key: 'mF' + mt.id })),
      h('div', { class: 'row2' },
        field('ρ', mt.rho, 'kg/m³', (v) => later(() => (mt.rho = v)), { min: 0, key: 'mR' + mt.id }),
        h('div', { class: 'derived' }, `σadm = ${fmt(mt.fy / m.settings.FS, 4)} MPa`)),
      selBars.length ? h('button', { class: 'small', onclick: () => later(() => selBars.forEach((id) => (barOf(id).mat = mt.id))) }, `Aplicar às ${selBars.length} barra(s) selecionada(s)`) : null));
    const secs = m.sections.map((sc) => {
      const T = FT.sectionTypes[sc.type];
      const p = FT.sectionProps(sc);
      return h('div', { class: 'card' },
        h('div', { class: 'card-head' },
          h('input', { type: 'text', class: 'title-input', value: sc.name, 'data-key': 'sn' + sc.id, onchange: (e) => later(() => (sc.name = e.target.value)) }),
          h('button', { class: 'icon danger', title: usedS.has(sc.id) ? 'Em uso por barras' : 'Excluir', disabled: usedS.has(sc.id) || m.sections.length < 2, onclick: () => later(() => { m.sections = m.sections.filter((x) => x !== sc); if (m.defaults.sec === sc.id) m.defaults.sec = m.sections[0].id; }) }, '✕')),
        h('div', { class: 'sec-body' },
          h('div', { class: 'sec-pic', html: sectionIcon(sc.type) }),
          h('div', { class: 'sec-fields' },
            select(Object.entries(FT.sectionTypes).map(([k, t]) => [k, t.label]), sc.type, (v) => later(() => { sc.type = v; sc.dims = defaultDims(v, p); if (v === 'catalog' && !sc.perfil) { sc.perfil = 'W 200 x 22,5'; sc.name = sc.perfil; } })),
            sc.type === 'catalog' ? perfilSelect(sc.perfil, (v) => later(() => { if (sc.name === sc.perfil || !sc.name || sc.name === 'Nova seção') sc.name = v; sc.perfil = v; })) : null,
            sc.type === 'catalog' ? field('Av manual (opcional)', sc.dims.Av || 0, 'cm²', (v) => later(() => (sc.dims.Av = v > 0 ? v : undefined)), { min: 0, blankZero: true, placeholder: 'h·tw', key: `sdAv${sc.id}` }) : null,
            T.dims.map(([k, lbl]) => field(lbl, sc.dims[k], sc.type === 'generic' ? '' : 'mm', (v) => later(() => (sc.dims[k] = v)), { positive: !(sc.type === 'generic' && k === 'Iy'), min: 0, key: `sd${sc.id}${k}` })))),
        p.ok
          ? h('div', { class: 'props' },
            h('span', null, `A = ${fmt(p.A / 100, 4)} cm²`), h('span', null, `massa = ${fmt(p.mass, 4)} kg/m`),
            h('span', null, `Ix = ${fmt(p.I / 1e4, 4)} cm⁴`), h('span', null, `Iy = ${fmt(p.Iy / 1e4, 4)} cm⁴`),
            h('span', null, `Wx = ${fmt(p.W / 1000, 4)} cm³`), h('span', null, `Av = ${fmt(p.Av / 100, 4)} cm² (k ${fmt(p.k, 3)})`),
            h('span', null, `rx = ${fmt(p.r / 10, 4)} cm`), h('span', null, `ry = ${fmt(p.ry / 10, 4)} cm`))
          : h('p', { class: 'note bad' }, p.warn || 'Dimensões inválidas.'),
        p.ok && p.warn ? h('p', { class: 'note warn' }, p.warn) : null,
        h('div', { class: 'btnrow' },
          selBars.length ? h('button', { class: 'small', onclick: () => later(() => selBars.forEach((id) => (barOf(id).sec = sc.id))) }, `Aplicar às ${selBars.length} barra(s)`) : null,
          h('button', { class: 'small' + (m.defaults.sec === sc.id ? ' active' : ''), onclick: () => later(() => (m.defaults.sec = sc.id)) }, m.defaults.sec === sc.id ? '★ Padrão' : 'Tornar padrão')));
    });
    const newId = (arr, p) => { let i = arr.length + 1; while (arr.some((x) => x.id === p + i)) i++; return p + i; };
    return h('div', null,
      section('Seções', h('p', { class: 'note' }, 'Flexão no plano do pórtico, em torno do eixo forte (x). Propriedades calculadas pelas dimensões (sem raios de canto).'), secs,
        h('button', { class: 'primary', onclick: () => later(() => m.sections.push({ id: newId(m.sections, 's'), name: 'Nova seção', type: 'tubeRect', dims: { H: 100, B: 50, t: 4.75 } })) }, '+ Nova seção')),
      section('Materiais', mats,
        h('button', { class: 'primary', onclick: () => later(() => m.materials.push({ id: newId(m.materials, 'm'), name: 'Novo material', E: 205000, fy: 250, rho: 7850 })) }, '+ Novo material')));
  }
  function perfilSelect(value, onChange) {
    const s = h('select', { class: 'perfil-sel' });
    const fams = [...new Set((FT.perfis || []).map((p) => p.fam))];
    for (const f of fams) {
      const g = h('optgroup', { label: { W: 'W (abas paralelas)', HP: 'HP', I: 'I (padrão americano)', U: 'U', L: 'L (cantoneira)', H: 'H' }[f] || f });
      for (const p of FT.perfis.filter((q) => q.fam === f)) g.appendChild(h('option', { value: p.name, selected: p.name === value }, p.name));
      s.appendChild(g);
    }
    s.addEventListener('change', () => onChange(s.value));
    return s;
  }
  function defaultDims(type, p) {
    switch (type) {
      case 'catalog': return {};
      case 'I': return { h: 200, b: 100, tf: 8, tw: 5.6 };
      case 'tubeRect': return { H: 100, B: 50, t: 4.75 };
      case 'tubeRound': return { D: 88.9, t: 5 };
      case 'rect': return { h: 100, b: 25 };
      case 'round': return { d: 50 };
      default: return { A: +(p.A / 100).toPrecision(4) || 10, I: +(p.I / 1e4).toPrecision(4) || 100, W: +(p.W / 1000).toPrecision(4) || 20, Av: +(p.Av / 100).toPrecision(4) || 5, k: 1, h: +(p.h || 100).toPrecision(4) };
    }
  }

  /* ---------------- critérios ---------------- */
  function panelCrit() {
    const st = S.model.settings;
    const set = (f) => later(f);
    const m0 = S.model;
    return h('div', null,
      Array.isArray(m0.corners) && m0.corners.length ? section('Cantos curvos do gancho',
        field('Raio interno dos cantos', U.len(m0.cornerR || 0), U.uL, (v) => set(() => (m0.cornerR = U.lenIn(v))), { min: 0, title: 'Raio da borda interna da curva (0 = canto vivo, não verificado)' }),
        h('p', { class: 'note' }, `Cantos verificados como viga curva (Winkler-Bach), como a calculadora Ganchos bloco C/Z: ${m0.corners.map((c) => c.name + ' (N' + c.node + ')').join(', ')}.`)) : null,
      section('Critérios de verificação',
        field('Fator de segurança FS', st.FS, '', (v) => set(() => (st.FS = v)), { positive: true, title: 'σadm = fy / FS (sobre o escoamento)' }),
        field('τadm / σadm', st.tauF, '', (v) => set(() => (st.tauF = v)), { positive: true }),
        field('Flecha admissível L /', st.deflN, '', (v) => set(() => (st.deflN = v)), { positive: true }),
        h('p', { class: 'note' }, 'σ = |N|/A + |M|/W  ·  τ = k·V/Av  ·  σeq = √(σ² + 3τ²) ≤ σadm  ·  τ ≤ τadm  ·  flecha ≤ L/n. Combinação conservadora: σ e τ máximos considerados no mesmo ponto da seção.'),
        h('p', { class: 'note' }, 'Flecha: medida por trecho (barras colineares entre apoios ou ligações), em relação à linha entre as extremidades deslocadas; em balanço, em relação à tangente no engaste. L = comprimento do trecho.')),
      section('Cargas',
        check('Aplicar fator dinâmico ψ em todas as cargas', st.usePsi, (c) => set(() => (st.usePsi = c))),
        field('ψ', st.psi, '', (v) => set(() => (st.psi = v)), { positive: true }),
        check('Incluir peso próprio das barras (ρ·A·g)', st.selfWeight, (c) => set(() => (st.selfWeight = c))),
        h('p', { class: 'note' }, `g = ${fmt(U.G, 3)} m/s² · 1 kgf = ${fmt(U.G, 3)} N.`)),
      section('Flambagem',
        h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'BTH-1'), select([['A', 'Categoria A — Nd = 2,0'], ['B', 'Categoria B — Nd = 3,0']], st.bthCat || 'B', (v) => set(() => (st.bthCat = v)))),
        field('γf (NBR 8800 / EN 1993)', st.gammaF || 1.4, '', (v) => set(() => (st.gammaF = v)), { positive: true }),
        field('Q (flambagem local)', st.Qloc || 1, '', (v) => set(() => (st.Qloc = v)), { positive: true }),
        h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'Curva EN'), select([['auto', 'Automática pelo tipo de seção'], ['a0', 'a0'], ['a', 'a'], ['b', 'b'], ['c', 'c'], ['d', 'd']], st.ec3Curve || 'auto', (v) => set(() => (st.ec3Curve = v)))),
        field('BLF mínimo (flambagem global)', st.blfMin || 3, '', (v) => set(() => (st.blfMin = v)), { positive: true, title: 'Fator de carga crítica mínimo aceito na flambagem global' }),
        h('p', { class: 'note' }, 'Verificação principal das barras comprimidas: ASME BTH-1 (P ≤ Pa), com a compressão SEM o fator dinâmico ψ, como na aba Calc Flambagem. NBR 8800 e EN 1993 aparecem como referência. Flambagem global: autovalor (K + λ·Kg)·φ = 0 no plano do pórtico.')),
      section('Desenho',
        field('Espaçamento da grade', U.len(st.grid), U.uL, (v) => set(() => (st.grid = U.lenIn(v))), { positive: true }),
        check('Snap na grade (G)', st.snapGrid, (c) => set(() => (st.snapGrid = c)))),
      section('Limitações desta versão',
        h('ul', { class: 'guide' },
          h('li', null, 'Análise linear elástica de 1ª ordem (pequenos deslocamentos), teoria de Euler-Bernoulli (sem deformação por cortante).'),
          h('li', null, 'Flambagem: barra a barra (BTH-1, NBR 8800, EN 1993, com o menor raio de giração) e global no plano. Não cobre flambagem lateral com torção nem flambagem local.'),
          h('li', null, 'Ligações (pino, olhal, parafuso) ficam nas Calculadoras, separadas do pórtico.'),
          h('li', null, 'Um único caso de carga (ainda sem combinações).'))));
  }

  /* ---------------- resultados ---------------- */
  function panelRes() {
    const r = S.res;
    if (!r || !r.ok) return h('div', null, section('Resultados', h('p', { class: 'note bad' }, r ? r.error : 'Sem resultados.')));
    const sel = (id) => { S.sel.nodes.clear(); S.sel.bars.clear(); S.sel.bars.add(id); S.tab = 'props'; renderPanel(); draw(); };
    const w = r.worst;
    const gb = globalBuck();
    const blfMin = S.model.settings.blfMin || 3;
    const corners = FT.cornerChecks(r, S.model);
    const okAll = r.els.every((e) => e.max.utilAll <= 1 && e.max.utilDefl <= 1) && !(gb && gb.ok && gb.blf < blfMin) && corners.every((c) => !(c.ratio > 1));
    let sumX = 0, sumY = 0;
    r.nodes.forEach((n) => { if (n.hasR[0]) sumX += n.rx; if (n.hasR[1]) sumY += n.ry; });
    const reactRows = r.nodes.filter((n) => n.hasR.some(Boolean)).map((n) => h('tr', null,
      h('td', null, 'N' + n.id), h('td', null, n.hasR[0] ? fmt(U.force(n.rx), 4) : '—'), h('td', null, n.hasR[1] ? fmt(U.force(n.ry), 4) : '—'), h('td', null, n.hasR[2] ? fmt(U.moment(n.mz), 4) : '—')));
    const barRows = r.els.map((e) => h('tr', { class: 'click' + (e.max.utilAll > 1 || e.max.utilDefl > 1 ? ' badrow' : ''), onclick: () => sel(e.id) },
      h('td', null, e.id), h('td', null, fmt(U.force(e.max.Nmax > -e.max.Nmin ? e.max.Nmax : e.max.Nmin), 4)),
      h('td', null, fmt(U.moment(Math.abs(e.max.Mmax) > Math.abs(e.max.Mmin) ? e.max.Mmax : e.max.Mmin), 4)), h('td', null, fmt(e.max.seq, 4)),
      h('td', { class: e.max.util > 1 ? 'bad' : '' }, fmt(e.max.util * 100, 3) + '%'),
      h('td', { class: e.max.utilBuck > 1 || e.max.lamFail ? 'bad' : '', title: e.buck ? `λ = ${fmt(e.buck.lam, 3)} · P/Pa BTH-1` : 'sem compressão' }, e.buck ? fmt(e.max.utilBuck * 100, 3) + '%' : '—'),
      h('td', { class: e.max.utilDefl > 1 ? 'bad' : '', title: `admissível ${fmt(e.max.dispAdm, 3)} mm` }, fmt(e.max.defl, 3))));
    const nodeRows = r.nodes.map((n) => h('tr', null, h('td', null, 'N' + n.id), h('td', null, fmt(n.dx, 4)), h('td', null, fmt(n.dy, 4)), h('td', null, Number.isFinite(n.rz) ? fmt(n.rz, 4) : '—')));
    return h('div', null,
      h('div', { class: 'summary ' + (okAll ? 'ok' : 'bad') },
        h('div', { class: 'big' }, okAll ? '✔ Atende aos critérios' : '✘ Não atende'),
        h('div', null, `Barra mais solicitada: ${w.id} · ${fmt(w.max.utilAll * 100, 3)} % (σeq = ${fmt(w.max.seq, 4)} MPa${w.max.utilBuck > w.max.util ? ', governa a flambagem' : ''})`),
        h('div', null, `Deslocamento máximo: ${fmt(r.maxDisp, 4)} mm`),
        gb && gb.ok ? h('div', { class: gb.blf < blfMin ? 'bad' : '' }, Number.isFinite(gb.blf) ? `Flambagem global (no plano): BLF = ${fmt(gb.blf, 4)} ${gb.blf < blfMin ? `< ${fmt(blfMin, 3)} ✘` : `≥ ${fmt(blfMin, 3)} ✔`}` : 'Flambagem global: sem compressão relevante') : null,
        r.psi !== 1 ? h('div', null, `Cargas multiplicadas por ψ = ${fmt(r.psi, 3)}`) : null,
        S.model.settings.selfWeight ? h('div', null, 'Peso próprio incluído') : null),
      section('Comparativo com os limites admissíveis (pior barra de cada item)',
        limitTable(FT.limitCompare(r, S.model, { blf: gb && gb.ok && Number.isFinite(gb.blf) ? gb.blf : null, blfMin })),
        h('p', { class: 'note' }, `σy = escoamento do material; σadm = σy / FS (FS = ${fmt(S.model.settings.FS, 3)}); τadm = ${fmt(S.model.settings.tauF, 3)}·σadm; flecha ≤ L/${fmt(S.model.settings.deflN, 4)} por trecho. Aproveitamento = calculado ÷ admissível (até 100 % atende). FS real = σy ÷ tensão calculada.`)),
      section('Reações de apoio',
        h('table', { class: 'grid' }, h('tr', null, h('th', null, 'Nó'), h('th', null, `Rx [${U.uF}]`), h('th', null, `Ry [${U.uF}]`), h('th', null, `Mz [${U.uM}]`)), reactRows,
          h('tr', { class: 'sum' }, h('td', null, 'Σ'), h('td', null, fmt(U.force(sumX), 4)), h('td', null, fmt(U.force(sumY), 4)), h('td', null, '')))),
      section('Barras (clique para selecionar)',
        h('table', { class: 'grid' }, h('tr', null, h('th', null, '#'), h('th', null, `N [${U.uF}]`), h('th', null, `M [${U.uM}]`), h('th', null, 'σeq [MPa]'), h('th', null, 'Tensão'), h('th', null, 'Flamb.'), h('th', null, 'Flecha [mm]')), barRows)),
      section('Deslocamentos nodais',
        h('table', { class: 'grid' }, h('tr', null, h('th', null, 'Nó'), h('th', null, 'dx [mm]'), h('th', null, 'dy [mm]'), h('th', null, 'θ [rad]')), nodeRows)),
      r.warnings.length ? section('Avisos', r.warnings.map((t) => h('p', { class: 'note warn' }, t))) : null);
  }

  /* Quadro calculado × admissível (linhas de FT.limitCompare). */
  function limitVal(row, v) {
    if (v == null || !Number.isFinite(v)) return '—';
    if (row.unit === 'N') return `${fmt(U.force(v), 4)} ${U.uF}`;
    if (row.unit === '–') return fmt(v, 3);
    return `${fmt(v, 4)} ${row.unit}`;
  }
  function limitTable(rows) {
    if (!rows.length) return h('p', { class: 'note' }, 'Sem resultados.');
    const pct = (r) => (r.inverse ? (r.calc > 0 ? r.adm / r.calc : Infinity) : r.ratio);
    return h('table', { class: 'grid lim' },
      h('tr', null, h('th', null, 'Verificação'), h('th', null, 'Calculado'), h('th', null, 'Admissível'), h('th', null, 'Aprov.'), h('th', null, '')),
      rows.map((r) => {
        const p = pct(r), cls = r.ok == null ? 'warn' : r.ok ? (p > 0.9 ? 'warn' : 'ok') : 'bad';
        const sub = [r.bar != null ? `barra ${r.bar}` : null, r.fsReal != null && Number.isFinite(r.fsReal) && r.unit === 'MPa' ? `FS real ${fmt(r.fsReal, 3)}` : null,
          r.extra && r.extra.L ? `trecho L = ${fmt(U.len(r.extra.L), 4)} ${U.uL}${r.extra.cant ? ' (balanço)' : ''}` : null,
          r.extra && r.extra.lamTxt ? r.extra.lamTxt : null].filter(Boolean).join(' · ');
        return h('tr', { class: r.ok === false ? 'badrow' : '' },
          h('td', { title: r.formula }, h('b', null, r.label), h('small', { class: 'fx' }, r.formula), sub ? h('small', null, sub) : null),
          h('td', { class: 'n' }, limitVal(r, r.calc)),
          h('td', { class: 'n' }, limitVal(r, r.adm), h('small', null, r.admLabel)),
          h('td', { class: 'n ' + cls }, Number.isFinite(p) ? fmt(p * 100, 3) + ' %' : '—'),
          h('td', { class: cls, title: r.ok == null ? 'verificar à parte' : '' }, r.ok == null ? '!' : r.ok ? '✔' : '✘'));
      }));
  }

  /* ---------------- ícones ---------------- */
  function supIcon(k) {
    const s = (inner) => `<svg viewBox="0 0 32 28" width="32" height="28" fill="none" stroke="currentColor" stroke-width="1.6">${inner}</svg>`;
    const dot = '<rect x="14" y="5" width="4" height="4" fill="currentColor" stroke="none"/>';
    const hatch = (y) => `<path d="M5 ${y}h22M8 ${y}l-3 4M13 ${y}l-3 4M18 ${y}l-3 4M23 ${y}l-3 4M28 ${y}l-3 4" stroke-width="1.2"/>`;
    switch (k) {
      case 'free': return s(dot);
      case 'rollY': return s(`${dot}<path d="M16 7l-7 11h14z"/><circle cx="12" cy="20.5" r="2"/><circle cx="20" cy="20.5" r="2"/>`);
      case 'rollX': return s(`<g transform="rotate(90 16 14)">${dot}<path d="M16 7l-7 11h14z"/><circle cx="12" cy="20.5" r="2"/><circle cx="20" cy="20.5" r="2"/></g>`);
      case 'pin': return s(`${dot}<path d="M16 7l-7 11h14z"/>${hatch(18)}`);
      case 'fix': return s(`<path d="M16 2v12" stroke-width="2.4"/>${hatch(14).replace('stroke-width="1.2"', 'stroke-width="1.4"')}`);
      case 'slide': return s(`<path d="M16 2v6"/><rect x="10" y="8" width="12" height="8"/><circle cx="12" cy="18.5" r="2"/><circle cx="20" cy="18.5" r="2"/>${hatch(21)}`);
    }
    return '';
  }
  function sectionIcon(t) {
    const s = (inner) => `<svg viewBox="0 0 48 48" width="48" height="48" fill="#dfe6f3" stroke="#44506a" stroke-width="1.5">${inner}</svg>`;
    switch (t) {
      case 'I': return s('<path d="M10 6h28v6H27v24h11v6H10v-6h11V12H10z"/>');
      case 'tubeRect': return s('<path fill-rule="evenodd" d="M12 4h24v40H12zM16 8v32h16V8z"/>');
      case 'tubeRound': return s('<path fill-rule="evenodd" d="M24 4a20 20 0 1 1 0 40a20 20 0 1 1 0-40zM24 10a14 14 0 1 0 0 28a14 14 0 1 0 0-28z"/>');
      case 'rect': return s('<rect x="16" y="4" width="16" height="40"/>');
      case 'round': return s('<circle cx="24" cy="24" r="18"/>');
      default: return s('<text x="24" y="30" font-size="16" text-anchor="middle" fill="#44506a" stroke="none">A,I</text>');
    }
  }

  /* ---------------- arquivo ---------------- */
  /* Versão publicada (dentro de um frame do claude.ai): o navegador bloqueia download, impressão e confirm(). */
  const EMBED = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
  function transferDialog() {
    const old = $('#xferOverlay'); if (old) old.remove();
    const ta = h('textarea', { class: 'xfer-text', spellcheck: 'false' });
    ta.value = JSON.stringify(JSON.parse(serialize()));
    const close = () => ov.remove();
    const ov = h('div', { id: 'xferOverlay', class: 'overlay', onclick: (e) => { if (e.target === ov) close(); } },
      h('div', { class: 'report-box xfer-box' },
        h('div', { class: 'report-bar' }, h('b', null, 'Salvar / transferir modelo'), h('span', { class: 'note' }, ''), h('button', { onclick: close }, 'Fechar')),
        h('div', { class: 'xfer-body' },
          h('p', null, 'Na versão web o navegador não deixa baixar arquivos. O modelo já fica guardado neste navegador automaticamente. Para levar para outro aparelho: ',
            h('b', null, 'Copiar'), ', cole num e-mail ou bloco de notas e, no outro aparelho, cole aqui e toque em ', h('b', null, 'Carregar texto colado'), '. No computador, a versão local (index.html) salva arquivo .e2d.json normalmente.'),
          ta,
          h('div', { class: 'xfer-btns' },
            h('button', { class: 'primary', onclick: async () => { try { await navigator.clipboard.writeText(ta.value); toast('Modelo copiado.'); } catch (e) { ta.focus(); ta.select(); toast('Selecione o texto e copie (Ctrl+C / Copiar).', true); } } }, 'Copiar'),
            h('button', { onclick: () => { try { const m = JSON.parse(ta.value); pushUndo(); load(m); close(); toast('Modelo carregado.'); } catch (e) { toast('Texto inválido: cole o modelo completo.', true); } } }, 'Carregar texto colado')))));
    document.body.appendChild(ov);
  }
  function saveFile() {
    if (EMBED) { transferDialog(); return; }
    const name = (S.model.name || 'modelo').replace(/[\\/:*?"<>|]+/g, '_');
    const blob = new Blob([JSON.stringify(JSON.parse(serialize()), null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: name + '.e2d.json' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Modelo salvo: ' + name + '.e2d.json');
  }
  $('#fileIn').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const m = JSON.parse(rd.result);
        if (!Array.isArray(m.nodes) || !Array.isArray(m.bars)) throw new Error('arquivo não é um modelo do Estrutura 2D');
        pushUndo(); load(m); toast('Modelo aberto: ' + f.name);
      } catch (err) { toast('Não foi possível abrir: ' + err.message, true); }
    };
    rd.readAsText(f);
    e.target.value = '';
  });

  /* ---------------- relatório ---------------- */
  function snapshot(mode, w = 1000, hh = 560) {
    const c = document.createElement('canvas');
    const k = 2; c.width = w * k; c.height = hh * k;
    const cx = c.getContext('2d'); cx.setTransform(k, 0, 0, k, 0, 0);
    const v = { s: 1, ox: 0, oy: 0 };
    fitTo(v, w, hh, S.model, 80);
    FT.draw(cx, w, hh, v, { model: S.model, res: S.res, mode, opts: Object.assign({}, S.opts, { grid: false, ids: true, values: true, reactions: true }), sel: { nodes: new Set(), bars: new Set() }, defScale: defScaleFor(v, S.model, S.res), gb: mode === 'buckle' ? globalBuck() : null });
    return c.toDataURL('image/png');
  }
  function openReport() {
    const r = S.res, m = S.model, st = m.settings;
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const tbl = (head, rows) => `<table><tr>${head.map((x) => `<th>${x}</th>`).join('')}</tr>${rows.map((row) => `<tr>${row.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</table>`;
    const imgs = r && r.ok
      ? [['model', 'Modelo'], ['deform', 'Deslocamentos (deformada)'], ['N', 'Esforço normal'], ['V', 'Esforço cortante'], ['M', 'Momento fletor'], ['util', 'Aproveitamento']].concat(r.els.some((e) => e.buck) ? [['buckle', 'Flambagem global no plano (1º modo)']] : [])
      : [['model', 'Modelo']];
    const secRows = m.sections.filter((s) => m.bars.some((b) => b.sec === s.id)).map((s) => { const p = FT.sectionProps(s); return [esc(s.name), esc(FT.sectionLabel(s)), fmt(p.A / 100, 4), fmt(p.I / 1e4, 4), fmt(p.W / 1000, 4), fmt(p.Av / 100, 4), fmt(p.k, 3)]; });
    const matRows = m.materials.filter((x) => m.bars.some((b) => b.mat === x.id)).map((x) => [esc(x.name), fmt(x.E, 6), fmt(x.fy, 4), fmt(x.fy / st.FS, 4), fmt(x.rho, 4)]);
    const nodeLoads = m.nodes.filter((n) => n.loads.fx || n.loads.fy || n.loads.mz).map((n) => ['N' + n.id, fmt(U.force(n.loads.fx || 0), 4), fmt(U.force(n.loads.fy || 0), 4), fmt(U.moment(n.loads.mz || 0), 4)]);
    let html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Memorial — ${esc(m.name || 'modelo')}</title>
<style>body{font:13px/1.45 "Segoe UI",system-ui,sans-serif;color:#1d2433;margin:28px auto;max-width:1000px}h1{font-size:22px;margin:0}h2{font-size:16px;border-bottom:2px solid #1c7ed6;padding-bottom:3px;margin-top:26px}
table{border-collapse:collapse;width:100%;margin:6px 0}td,th{border:1px solid #d5dbe6;padding:3px 7px;text-align:right}th{background:#eef2f8}td:first-child,th:first-child{text-align:left}
img{width:100%;border:1px solid #d5dbe6;margin:4px 0 2px}.cap{color:#5b6680;font-size:12px;margin-bottom:12px}.ok{color:#2b8a3e;font-weight:600}.bad{color:#c62828;font-weight:600}
.meta{color:#5b6680}.toolbar{position:sticky;top:0;background:#fff;padding:6px 0;text-align:right}.toolbar button{font:inherit;padding:6px 14px}@media print{.toolbar{display:none}h2{break-after:avoid}img{break-inside:avoid}}</style></head><body>
<div class="toolbar"><button onclick="print()">Imprimir / salvar PDF</button></div>
<h1>Memorial de cálculo — ${esc(m.name || 'modelo')}</h1><div class="meta">Estrutura 2D · pórtico plano · ${new Date().toLocaleString('pt-BR')}</div>
<h2>1. Critérios</h2>${tbl(['Parâmetro', 'Valor'], [['Fator de segurança FS (sobre o escoamento)', fmt(st.FS, 3)], ['τadm/σadm', fmt(st.tauF, 3)], ['Flecha admissível', 'L/' + fmt(st.deflN, 4)], ['Fator dinâmico ψ', st.usePsi ? fmt(st.psi, 3) + ' (aplicado em todas as cargas)' : 'não aplicado'], ['Peso próprio', st.selfWeight ? 'incluído' : 'não incluído'], ['Unidades', `${U.uL}, ${U.uF}, ${U.uM}; tensões em MPa; deslocamentos em mm`]])}
<p>Verificação por barra: σ = |N|/A + |M|/W; τ = k·V/Av; σeq = √(σ²+3τ²) ≤ σadm = fy/FS; τ ≤ τadm; flecha do trecho ≤ L/n (relativa às extremidades do trecho; em balanço, à tangente no engaste). Análise linear elástica de 1ª ordem. Flambagem das barras comprimidas: ASME BTH-1 (categoria ${esc(st.bthCat || 'B')}, Nd = ${fmt(FT.bthNd[st.bthCat || 'B'], 2)}) com a compressão sem ψ, mais NBR 8800 (γf = ${fmt(st.gammaF || 1.4, 3)}) e EN 1993-1-1 como referência; flambagem global no plano por autovalor (BLF mínimo ${fmt(st.blfMin || 3, 3)}). <b>Não inclui</b> flambagem lateral com torção, flambagem local nem ligações.</p>
<h2>2. Materiais</h2>${tbl(['Material', 'E [MPa]', 'fy [MPa]', 'σadm [MPa]', 'ρ [kg/m³]'], matRows)}
<h2>3. Seções</h2>${tbl(['Nome', 'Descrição [mm]', 'A [cm²]', 'Ix [cm⁴]', 'Wx [cm³]', 'Av [cm²]', 'k'], secRows)}
<h2>4. Geometria</h2>${tbl(['Nó', `X [${U.uL}]`, `Y [${U.uL}]`, 'Apoio'], m.nodes.map((n) => ['N' + n.id, fmt(U.len(n.x), 6), fmt(U.len(n.y), 6), [n.sup.ux && 'X', n.sup.uy && 'Y', n.sup.rz && 'giro', n.sup.kx > 0 && 'mola X', n.sup.ky > 0 && 'mola Y', n.sup.kr > 0 && 'mola giro'].filter(Boolean).join(', ') || '—']))}
${tbl(['Barra', 'Nós', `L [${U.uL}]`, 'Material', 'Seção', 'Rótulas'], m.bars.map((b) => { const a = nodeOf(b.n1), c = nodeOf(b.n2); return [b.id, `N${b.n1}–N${b.n2}`, fmt(U.len(Math.hypot(c.x - a.x, c.y - a.y)), 5), esc((m.materials.find((x) => x.id === b.mat) || {}).name || '?'), esc((m.sections.find((x) => x.id === b.sec) || {}).name || '?'), [b.hingeI && 'início', b.hingeJ && 'fim'].filter(Boolean).join(', ') || '—']; }))}
<h2>5. Carregamento</h2>${nodeLoads.length ? tbl(['Nó', `Fx [${U.uF}]`, `Fy [${U.uF}]`, `Mz [${U.uM}]`], nodeLoads) : '<p>Sem cargas nodais.</p>'}
${(() => { const rows = []; m.bars.forEach((b) => { b.dists.forEach((d) => rows.push([b.id, 'distribuída ' + (d.sys === 'L' ? 'local' : 'global'), `(${fmt(U.dist(d.qx1), 4)}; ${fmt(U.dist(d.qy1), 4)}) → (${fmt(U.dist(d.qx2), 4)}; ${fmt(U.dist(d.qy2), 4)}) ${U.uQ}`])); b.pts.forEach((p) => rows.push([b.id, 'concentrada ' + (p.sys === 'L' ? 'local' : 'global') + ` a ${fmt(U.len(p.a), 4)} ${U.uL}`, `(${fmt(U.force(p.fx), 4)}; ${fmt(U.force(p.fy), 4)}) ${U.uF}`])); }); return rows.length ? tbl(['Barra', 'Tipo', 'Valor (X; Y)'], rows) : '<p>Sem cargas nas barras.</p>'; })()}
<h2>6. Figuras</h2>`;
    for (const [mode, t] of imgs) html += `<img src="${snapshot(mode)}"><div class="cap">${t}</div>`;
    if (r && r.ok) {
      {
        const gb0 = globalBuck();
        const lrows = FT.limitCompare(r, m, { blf: gb0 && gb0.ok && Number.isFinite(gb0.blf) ? gb0.blf : null, blfMin: st.blfMin || 3 });
        html += `<h2>Resumo: calculado × limite admissível (pior barra de cada verificação)</h2>${tbl(['Verificação', 'Fórmula', 'Barra', 'Calculado', 'Admissível', 'Aproveitamento', 'FS real', 'Situação'],
          lrows.map((q) => { const p = q.inverse ? q.adm / q.calc : q.ratio; return [q.label, q.formula, q.bar != null ? q.bar : '—', limitVal(q, q.calc), `${limitVal(q, q.adm)} (${q.admLabel})`, Number.isFinite(p) ? fmt(p * 100, 3) + ' %' : '—', q.unit === 'MPa' && Number.isFinite(q.fsReal) ? fmt(q.fsReal, 3) : '—', q.ok == null ? `<span class="bad">verificar</span>${q.extra && q.extra.lamTxt ? ' — ' + q.extra.lamTxt : ''}` : q.ok ? '<span class="ok">atende</span>' : '<span class="bad">não atende</span>']; }))}
<p>σy = escoamento do material; σadm = σy / FS (FS = ${fmt(st.FS, 3)}); τadm = ${fmt(st.tauF, 3)}·σadm; flecha ≤ L/${fmt(st.deflN, 4)} por trecho. FS real = σy ÷ tensão calculada.</p>`;
      }
      html += `<h2>7. Reações de apoio</h2>${tbl(['Nó', `Rx [${U.uF}]`, `Ry [${U.uF}]`, `Mz [${U.uM}]`], r.nodes.filter((n) => n.hasR.some(Boolean)).map((n) => ['N' + n.id, n.hasR[0] ? fmt(U.force(n.rx), 5) : '—', n.hasR[1] ? fmt(U.force(n.ry), 5) : '—', n.hasR[2] ? fmt(U.moment(n.mz), 5) : '—']))}
<h2>8. Esforços e verificação por barra</h2>${tbl(['Barra', `N+ [${U.uF}]`, `N− [${U.uF}]`, `|V| [${U.uF}]`, `M+ [${U.uM}]`, `M− [${U.uM}]`, 'σ [MPa]', 'τ [MPa]', 'σeq [MPa]', 'σadm [MPa]', 'Aprov.', 'Flecha [mm]', 'Flecha adm [mm]', 'Situação'],
        r.els.map((e) => { const x = e.max; const ok = x.utilAll <= 1 && x.utilDefl <= 1; return [e.id, fmt(U.force(Math.max(x.Nmax, 0)), 4), fmt(U.force(Math.min(x.Nmin, 0)), 4), fmt(U.force(x.Vabs), 4), fmt(U.moment(Math.max(x.Mmax, 0)), 4), fmt(U.moment(Math.min(x.Mmin, 0)), 4), fmt(x.sig, 4), fmt(x.tau, 4), fmt(x.seq, 4), fmt(e.sAdm, 4), fmt(x.util * 100, 3) + ' %', fmt(x.defl, 3), fmt(x.dispAdm, 3), ok ? '<span class="ok">atende</span>' : '<span class="bad">não atende</span>']; }))}
<h2>9. Deslocamentos nodais</h2>${tbl(['Nó', 'dx [mm]', 'dy [mm]', 'θ [rad]'], r.nodes.map((n) => ['N' + n.id, fmt(n.dx, 4), fmt(n.dy, 4), Number.isFinite(n.rz) ? fmt(n.rz, 4) : '—']))}`;
      const comp = r.els.filter((e) => e.buck);
      if (comp.length) {
        const g = U.G;
        html += `<h2>10. Flambagem das barras comprimidas</h2>${tbl(['Barra', 'P sem ψ [kgf]', 'K', `Lb [${U.uL}]`, 'r mín [cm]', 'λ', 'Fa [MPa]', 'Pa [kgf]', 'P/Pa', 'Flexo-compr.', 'NBR 8800', 'EN 1993', 'Situação'],
          comp.map((e) => { const o = e.buck, c = e.buckCfg, ok = o.utilBTH <= 1 && o.lamOkBTH && !(e.max.Mabs > 0 && o.inter > 1); return [e.id, fmt(o.P / g, 5), fmt(c.K, 3), fmt(U.len(c.Lb), 4), fmt(o.r / 10, 4), fmt(o.lam, 4) + (o.lamOkBTH ? '' : ' (&gt;120)'), fmt(o.Fa, 4), fmt(o.Pa / g, 5), fmt(o.utilBTH * 100, 3) + ' %', e.max.Mabs > 0 ? fmt(o.inter * 100, 3) + ' %' : '—', fmt(o.utilNBR * 100, 3) + ' %', fmt(o.utilEC * 100, 3) + ' %', ok ? '<span class="ok">atende</span>' : '<span class="bad">não atende</span>']; }))}
<p>ASME BTH-1 cap. 3: λ ≤ Cc → Fa = [1 − λ²/(2Cc²)]·fy / (Nd·[1 + 9λ/(40Cc) − 3λ³/(40Cc³)]); λ &gt; Cc → Fa = π²E/(1,15·Nd·λ²); Cc = √(2π²E/fy); λ ≤ 120. Flexo-compressão: fa/Fa + fb/((1 − fa/F′e)·σadm) ≤ 1, F′e = π²E/(1,15·Nd·λx²), Cm = 1 (forma da eq. 3-29, simplificada).</p>`;
        const gb = globalBuck();
        if (gb && gb.ok && Number.isFinite(gb.blf)) html += `<p>Flambagem global no plano (autovalor): <b>BLF = ${fmt(gb.blf, 4)}</b> ${gb.blf >= (st.blfMin || 3) ? '<span class="ok">≥ ' + fmt(st.blfMin || 3, 3) + '</span>' : '<span class="bad">&lt; ' + fmt(st.blfMin || 3, 3) + '</span>'} (a estrutura flamba com ${fmt(gb.blf, 4)} vezes as cargas aplicadas).</p>`;
      }
    } else html += `<p class="bad">${esc(r ? r.error : 'Sem resultados')}</p>`;
    html += '</body></html>';
    showReport(html, (m.name || 'memorial').replace(/[\\/:*?"<>|]+/g, '_'));
  }
  function showReport(html, name) {
    const old = $('#reportOverlay'); if (old) old.remove();
    const frame = h('iframe', { class: 'report-frame' });
    frame.srcdoc = html.replace('<div class="toolbar"><button onclick="print()">Imprimir / salvar PDF</button></div>', '');
    const close = () => ov.remove();
    const ov = h('div', { id: 'reportOverlay', class: 'overlay', onclick: (e) => { if (e.target === ov) close(); } },
      h('div', { class: 'report-box' },
        h('div', { class: 'report-bar' },
          h('b', null, 'Memorial de cálculo'),
          h('span', { class: 'note' }, EMBED ? 'Versão web: a impressão é bloqueada pelo navegador. Para PDF, abra o app no computador (index.html) e use Imprimir / PDF.' : 'Para PDF, escolha "Salvar como PDF" na janela de impressão.'),
          EMBED ? null : h('button', { class: 'primary', onclick: () => frame.contentWindow.print() }, 'Imprimir / PDF'),
          EMBED ? null : h('button', { onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([html], { type: 'text/html' })), download: name + ' - memorial.html' }); document.body.appendChild(a); a.click(); a.remove(); } }, 'Baixar HTML'),
          h('button', { onclick: close }, 'Fechar')),
        frame));
    document.body.appendChild(ov);
  }

  /* ---------------- calculadoras (abas Calc da planilha) ---------------- */
  const CALC_STORE = 'estrutura2d:calcs';
  function calcState() { try { return JSON.parse(localStorage.getItem(CALC_STORE)) || {}; } catch (e) { return {}; } }
  function calcSave(s) { try { localStorage.setItem(CALC_STORE, JSON.stringify(s)); } catch (e) { /* ignore */ } }
  function calcCtx(v) {
    const st = S.model.settings;
    const mats = S.model.materials;
    const m = (name) => {
      const mt = mats.find((x) => x.name === name) || mats[0];
      const sAdm = mt.fy / st.FS;
      return { name: mt.name, fy: mt.fy, E: mt.E, sAdm, tAdm: sAdm * st.tauF };
    };
    const firstMat = v && (v.mat || v.matC || v.matP);
    return { m, mats: mats.map((x) => x.name), g: U.G, psi: st.psi, FS: st.FS, tau: st.tauF, n: st.deflN, E: firstMat ? m(firstMat).E : 205000 };
  }
  function openCalcs(startId) {
    const old = $('#calcOverlay'); if (old) old.remove();
    const store = calcState();
    let cur = startId || store.last || FT.calcs[0].id;
    const list = h('div', { class: 'calc-list' });
    const body = h('div', { class: 'calc-body' });
    const close = () => ov.remove();
    const ov = h('div', { id: 'calcOverlay', class: 'overlay', onclick: (e) => { if (e.target === ov) close(); } },
      h('div', { class: 'report-box calc-box' },
        h('div', { class: 'report-bar' }, h('b', null, 'Calculadoras'), h('span', { class: 'note' }, 'Mesmas fórmulas e critérios das abas Calc da planilha DESENVOLVIMENTO (g, ψ, FS, τ/σ e n vêm da aba Critérios; materiais da biblioteca).'), h('button', { onclick: close }, 'Fechar')),
        h('div', { class: 'calc-main' }, list, body)));
    function renderList() {
      list.innerHTML = '';
      let grp = null;
      for (const c of FT.calcs) {
        if (c.group !== grp) { grp = c.group; list.appendChild(h('div', { class: 'calc-grp' }, grp)); }
        list.appendChild(h('button', { class: 'calc-item' + (c.id === cur ? ' active' : ''), onclick: () => { cur = c.id; store.last = cur; calcSave(store); renderList(); renderCalc(); } }, c.title));
      }
    }
    function renderCalc() {
      const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
      const c = FT.calcs.find((x) => x.id === cur);
      const vals = Object.assign({}, store[c.id] || {});
      const matNames = S.model.materials.map((x) => x.name);
      for (const inp of c.inputs) if (vals[inp.k] === undefined) vals[inp.k] = inp.t === 'mat' ? (matNames.includes(inp.def) ? inp.def : matNames[0]) : inp.def;
      if (c.inputs.some((i) => i.t === 'mat')) for (const inp of c.inputs) if (inp.t === 'mat' && !matNames.includes(vals[inp.k])) vals[inp.k] = matNames[0];
      const commit = (k, val) => { store[c.id] = Object.assign({}, vals, { [k]: val }); calcSave(store); renderCalc(); };
      const form = h('div', { class: 'calc-in' });
      for (const inp of c.inputs) {
        if (inp.show && !inp.show(vals)) continue;
        const lbl = typeof inp.label === 'function' ? inp.label(vals) : inp.label;
        if (inp.t === 'sel' || inp.t === 'mat') {
          const opts = inp.t === 'mat' ? matNames : inp.opts;
          form.appendChild(h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, lbl), select(opts.map((o) => [o, o]), vals[inp.k], (v) => commit(inp.k, v), { key: 'c' + inp.k })));
        } else if (inp.t === 'perfil') {
          form.appendChild(h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, lbl), perfilSelect(vals[inp.k], (v) => commit(inp.k, v))));
        } else {
          form.appendChild(field(lbl, vals[inp.k], inp.unit || '', (v) => commit(inp.k, v), { key: 'c' + inp.k }));
        }
      }
      if (c.id === 'flamb') {
        const bid = [...S.sel.bars][0], er = bid && S.res && S.res.ok ? S.res.els.find((e) => e.id === bid) : null;
        form.appendChild(h('button', {
          class: 'small', disabled: !(er && er.buck), title: 'Selecione uma barra comprimida no desenho',
          onclick: () => {
            const o = er.buck, cfg = er.buckCfg, mt = S.model.materials.find((x) => x.id === S.model.bars.find((b) => b.id === bid).mat);
            store[c.id] = Object.assign({}, vals, { mat: mt.name, cond: FT.buckCases.find((x) => x[0] === cfg.cond)[1], K: cfg.Kauto ? 0 : cfg.K, L: cfg.Lb, A: o.A / 100, r: o.r / 10, kg: o.P / U.G, curve: o.curve, cat: S.model.settings.bthCat || 'B', gf: S.model.settings.gammaF || 1.4 });
            calcSave(store); renderCalc();
          },
        }, er && er.buck ? `Usar dados da barra ${bid} selecionada` : 'Usar barra selecionada (nenhuma comprimida selecionada)'));
      }
      if (c.id === 'mfletor' || c.id === 'predim') {
        const bid = [...S.sel.bars][0], er = bid && S.res && S.res.ok ? S.res.els.find((e) => e.id === bid) : null;
        form.appendChild(h('button', {
          class: 'small', disabled: !er, title: 'Selecione uma barra no desenho (modelo calculado)',
          onclick: () => {
            const Mx = Math.max(Math.abs(er.max.Mmax), Math.abs(er.max.Mmin));
            store[c.id] = Object.assign({}, vals, c.id === 'mfletor' ? { MFm: Math.round(Mx) } : { MF: Math.round(Mx) });
            calcSave(store); renderCalc();
          },
        }, er ? `Usar o momento máximo da barra ${bid} (${fmt(Math.max(Math.abs(er.max.Mmax), Math.abs(er.max.Mmin)) / 1000, 4)} N·m)` : 'Usar momento da barra selecionada (selecione uma barra)'));
      }
      let rows;
      try { rows = c.run(vals, calcCtx(vals)); } catch (e) { console.error(e); rows = [{ note: 'Confira os dados: ' + e.message, cls: 'bad' }]; }
      body.innerHTML = '';
      body.appendChild(h('div', { class: 'calc-head' }, h('h2', null, c.title), h('span', { class: 'note' }, 'Planilha: aba ' + c.sheet)));
      body.appendChild(h('div', { class: 'calc-cols' }, form, h('div', { class: 'calc-res' }, calcTable(rows))));
      if (active) { const el = body.querySelector(`[data-key="${active}"]`); if (el) { el.focus(); if (el.select) el.select(); } }
    }
    renderList(); renderCalc();
    document.body.appendChild(ov);
  }
  $('#btnCalcs').addEventListener('click', () => openCalcs());

  /* ---------------- topo / toolbar ---------------- */
  function syncUnitsUI() { $('#uL').value = U.cur.L; $('#uF').value = U.cur.F; }
  function syncToggles() {
    document.querySelectorAll('[data-opt]').forEach((b) => b.classList.toggle('active', !!S.opts[b.dataset.opt]));
  }
  $('#uL').addEventListener('change', (e) => { U.set(e.target.value, null); S.model.settings.units.L = U.cur.L; save(); renderPanel(); draw(); });
  $('#uF').addEventListener('change', (e) => { U.set(null, e.target.value); S.model.settings.units.F = U.cur.F; save(); renderPanel(); draw(); });
  document.querySelectorAll('.tools [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('.modes [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('[data-opt]').forEach((b) => b.addEventListener('click', () => { S.opts[b.dataset.opt] = !S.opts[b.dataset.opt]; syncToggles(); draw(); }));
  document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; renderPanel(); }));
  $('#btnFit').addEventListener('click', fitView);
  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);
  $('#btnSave').addEventListener('click', saveFile);
  $('#btnOpen').addEventListener('click', () => $('#fileIn').click());
  $('#btnReport').addEventListener('click', openReport);
  $('#btnNew').addEventListener('click', () => {
    if (S.model.bars.length && !EMBED && !confirm('Começar um modelo novo? (o atual pode ser recuperado com Desfazer)')) return;
    pushUndo(); load(FT.newModel()); setTool('bar'); toast('Modelo novo. Desenhe a primeira barra.');
  });
  $('#defScale').addEventListener('input', (e) => { S.defMul = Math.pow(10, +e.target.value); $('#defScaleVal').textContent = '×' + fmt(S.defMul, 2); draw(); });
  const exMenu = $('#exMenu');
  for (const [k, ex] of Object.entries(FT.examples)) exMenu.appendChild(h('button', { onclick: () => { exMenu.hidden = true; pushUndo(); load(ex.make()); setTool('select'); toast('Exemplo carregado: ' + ex.title); } }, ex.title));
  $('#btnEx').addEventListener('click', (e) => { e.stopPropagation(); exMenu.hidden = !exMenu.hidden; });
  document.addEventListener('click', () => (exMenu.hidden = true));

  let toastT = null;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toastT); toastT = setTimeout(() => (t.className = 'toast'), 3200);
  }

  /* ---------------- início ---------------- */
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();
  let initial = null;
  try { const s = localStorage.getItem(STORE); if (s) initial = JSON.parse(s); } catch (e) { /* ignore */ }
  load(initial && initial.nodes ? initial : FT.examples.viga.make());
  setTool('select'); setMode('model'); syncToggles(); updateUndoButtons();
  /* ---------------- Ajuda: o que cada área calcula ---------------- */
  const CALC_HELP = {
    secao: ['Área, inércia Ix, módulo Wx, raio de giração e massa de 8 formatos; σ = MF/Wx se informar o momento.', 'Formato e dimensões (mm), material, MF opcional.'],
    predim: ['σadm = TR/FS, Wx necessário = MF/σadm e tensão de tração/compressão σ = F/A comparada com todos os materiais.', 'Material ou TR manual, MF (ex.: do Ftool), força e área.'],
    mfletor: ['Momento e cortante dos 6 casos de carga, Wx e Ix necessários e o perfil mais leve e o de menor altura de cada família (W, W(H), I, U, TQ, TR).', 'Caso de carga, carga (kg), vão, posição a, ψ, MF manual (ou o da barra selecionada).'],
    viga: ['Viga dos 6 casos: reações, M, V, σ = M/Wx, τ = k·V/Av, von Mises, flecha × L/800 e veredito.', 'Material, caso, carga (kg), vão, seção (perfil, tubo, barra ou manual).'],
    travX: ['Travessão em cruz: 4 braços em balanço, flexão, cisalhamento, von Mises, parede compacta, flecha (2L/800), solda no cubo (BTH-1) e cargas para olhais.', 'Capacidade, A, B, nº de pontos efetivos, seção do braço, solda.'],
    travXP: ['Travessão em X com viga passante e meios-braços unidos por mesas: tubo na ponta da mesa, seção composta, força nas mesas, soldas.', 'Capacidade, A, B, seção das vigas, mesas (tp, bp, ap), soldas.'],
    travR: ['Travessão retangular: longarinas e viga central em balanço, flexão, cisalhamento, von Mises, parede e flecha; cargas nas ligações.', 'Capacidade, A, B, cabeceiras, seção das longarinas e da viga central.'],
    gancho: ['Gancho curvo (viga curva de Winkler-Bach: bordas interna e externa, fundo, haste) e gancho C/Z (coluna, braço, cantos).', 'Material, carga, seção (chapa ou barra), raios e dimensões.'],
    tenaz: ['Tenaz tesoura: força de aperto, escorregamento (2μN ≥ S·W), braço com furo, esmagamento, pino central, elos e pressão nas garras.', 'Capacidade, μ, S, geometria (h1, b1, α, h2, b2), braço, pino e elos.'],
    cisal: ['Cisalhamento puro τ = F/(n·A) numa seção.', 'Material, carga, nº de planos, formato e dimensões.'],
    pino: ['Pino e chapa com furo: corte do pino, esmagamento, tração na seção líquida e rasgamento.', 'Materiais, carga, diâmetro, espessura, largura, borda.'],
    parafuso: ['Parafusos ISO 898-1 (8.8, 10.9, 12.9): tração, cisalhamento e tensão combinada; carga de prova.', 'Classe, bitola, nº de parafusos, cargas, planos de corte.'],
    eslinga: ['Tração em cada perna de eslinga (pernas iguais e com ângulos diferentes).', 'Carga, ângulos, nº de pernas.'],
    decomp: ['Componentes de uma força, resultante e plano inclinado.', 'Força e ângulos (kgf).'],
    alavanca: ['Alavancas das 3 classes, força inclinada e reações de viga com balanço.', 'Cargas e braços.'],
    flamb: ['Flambagem de barra comprimida: λ, Euler, ASME BTH-1, NBR 8800 / AISC 360 e EN 1993-1-1.', 'Material, condição de apoio (K), comprimento, área, menor raio de giração, carga.'],
    torque: ['Torque F·d, motorredutor, torção de eixo, torque de aperto de parafuso e giro de carga excêntrica.', 'Força e braço, potência e rotação, eixo, parafuso, peso e excentricidade.'],
  };
  function openHelp() {
    const old = $('#helpOverlay'); if (old) old.remove();
    const st = S.model.settings;
    const close = () => ov.remove();
    const T = (head, rows) => h('table', { class: 'help-t' }, h('tr', null, head.map((x) => h('th', null, x))), rows.map((r) => h('tr', null, r.map((x) => h('td', null, x)))));
    const sec = (t, ...kids) => h('section', { class: 'help-s' }, h('h2', null, t), kids);
    const P = (t) => h('p', null, t);
    const body = h('div', { class: 'help-body' },
      sec('Como o programa está organizado',
        P('Abas no topo, uma para cada tipo de estrutura. Todas usam os critérios da planilha DESENVOLVIMENTO: σadm = σy/FS (FS 3), τadm = 0,577·σadm, von Mises, flecha L/800, ψ = 1,2 e g = 9,81.'),
        T(['Aba', 'Para que serve'], [
          ['Viga', 'Viga reta com apoios (articulado, rolete, engaste) e forças onde quiser, com sentido (↓ ↑ → ← ou ângulo), distribuídas e momentos.'],
          ['Pórtico', '2 pilares e viga superior: momentos nos nós (uniões pilar–viga) e nas bases, reações e deslocamento no topo.'],
          ['Treliça', 'Pratt, Howe ou Warren com barras birrotuladas: maior tração, maior compressão (com flambagem) e reações.'],
          ['Perfil L', 'L invertido (vertical + braço horizontal): MOMENTO NA UNIÃO e P·L do braço, momento na base; base engastada ou pendurado pelo olhal.'],
          ['Gancho C', 'Garfo + coluna + braço superior com olhal: momentos, cantos curvos (viga curva), seções por parte.'],
          ['Chapa com furos', 'Olhal / chapa com furo para pino: corte do pino, esmagamento, seção líquida e rasgamento (Calc Cisalhamento Pino).'],
          ['Modelagem livre', 'Desenhar qualquer estrutura plana (estilo Ftool) e ajustar à mão os modelos das outras abas.']])),
      sec('Como trabalhar em uma aba',
        T(['Passo', 'O que fazer'], [
          ['1 Parâmetros', 'Aba "Parâmetros" do painel direito: medidas, apoios, cargas (com sentido), material e a SEÇÃO DE CADA PARTE (tubo quadrado, retangular, redondo, chapa, viga caixão, perfil W, barra).'],
          ['2 Ver os esforços', 'Botões acima do desenho: Deformada, Normal N, Cortante V, Momento M, Verificação σ, Flambagem.'],
          ['3 Resultados principais', 'No topo da aba Parâmetros: momentos nas uniões, P·L, reações e a CONFERÊNCIA À MÃO (fórmula com os números).'],
          ['4 Dimensionar', 'Em cada parte, escolha a família e clique em Dimensionar: o programa testa da seção mais leve para a mais pesada e lista as que atendem. "Aplicar" adota a escolhida. Na Modelagem livre, selecione a barra e use "Dimensionar esta barra".'],
          ['5 Ajustar à mão', 'Edite o desenho com as ferramentas (comprimentos e ângulos editáveis, nós, forças). Para voltar ao gerado, use "Recriar a partir dos parâmetros".'],
          ['6 Registrar', 'Resultados (quadro calculado × admissível) e Memorial / PDF.']])),
      sec('Modelagem livre (editor)',
        h('h3', null, 'Ferramentas (barra da esquerda)'),
        T(['Ferramenta', 'Uso'], [
          ['Selecionar (V)', 'Clique num nó ou barra para editar no painel. Arraste nós. Janela para selecionar vários.'],
          ['Barra (B)', 'Clique o ponto inicial, aponte a direção e DIGITE O COMPRIMENTO + Enter (ou clique o próximo ponto). Também aceita "x y", "@dx dy" e "@L<ângulo". Shift = ortogonal.'],
          ['Nó (N)', 'Cria um ponto em qualquer lugar de uma barra: use para colocar um apoio (ponto fixo) ou uma força concentrada nesse ponto.'],
          ['Sonda (P)', 'Clique numa barra para fixar N, V, M, δ e σeq daquele ponto no desenho.'],
          ['Enquadrar (F)', 'Ajusta o zoom para mostrar tudo.']]),
        h('h3', null, 'Modos de resultado (acima do desenho)'),
        T(['Modo', 'Mostra'], [
          ['Modelo', 'Barras, apoios, cargas e os COMPRIMENTOS de cada barra (botão Comprimentos).'],
          ['Deformada', 'Forma deformada colorida pelo deslocamento, com dx e dy em cada nó.'],
          ['Normal N / Cortante V / Momento M', 'Diagramas de esforços, com valores nas pontas e nos máximos (momento do lado tracionado).'],
          ['Verificação σ', 'Aproveitamento de cada barra: σeq ÷ σadm (verde até vermelho, acima de 100 % não atende).'],
          ['Flambagem', 'Primeiro modo de flambagem global e o fator de carga crítica BLF.']]),
        h('h3', null, 'Painel da direita'),
        T(['Aba / seleção', 'Campos e o que calculam'], [
          ['Propriedades · nó', 'Posição X/Y; APOIO (livre, articulado, rolete, engaste, molas); FORÇA no nó: módulo e ângulo ou botões de sentido ↓ ↑ → ←, ou Fx/Fy/Mz. Mostra deslocamentos e reações.'],
          ['Propriedades · barra', 'COMPRIMENTO e ângulo (editáveis), material, seção, rótulas nas pontas, cargas distribuídas e concentradas na barra, dados de flambagem (K, comprimento destravado). Mostra N, V, M, tensões, flecha e flambagem da barra.'],
          ['Seções e materiais', 'Cadastro de seções (catálogo de 222 perfis, tubos, barras, I, genérica) e materiais (σy, E).'],
          ['Critérios', `FS (${fmt(st.FS, 3)}), τ/σ, flecha L/n, ψ, peso próprio, parâmetros de flambagem.`],
          ['Resultados', 'Veredito, QUADRO CALCULADO × ADMISSÍVEL (pior barra de cada verificação, com FS real), reações com conferência do equilíbrio, tabela por barra e deslocamentos.']])),
      sec('Calculadoras (botão Calculadoras)',
        T(['Calculadora', 'O que calcula', 'O que você informa', 'Aba da planilha'], (FT.calcs || []).map((c) => [h('b', null, c.title), (CALC_HELP[c.id] || ['—'])[0], (CALC_HELP[c.id] || ['', '—'])[1], c.sheet]))),
      sec('Limites usados na verificação',
        T(['Verificação', 'Fórmula', 'Limite admissível'], [
          ['Tensão de flexão', 'σf = |M| / Wx', 'σadm = σy / FS'],
          ['Tensão normal', 'σ = |N|/A + |M|/Wx', 'σadm'],
          ['Cisalhamento', 'τ = k·V / Av', 'τadm = 0,577·σadm'],
          ['von Mises', 'σeq = √(σ² + 3τ²)', 'σadm'],
          ['Escoamento', 'FS real = σy / σeq', `≥ FS (${fmt(st.FS, 3)})`],
          ['Flecha', 'δ por trecho (balanço: em relação ao engaste)', `L / ${fmt(st.deflN, 4)}`],
          ['Flambagem da barra', 'P ≤ Pa (ASME BTH-1), λ ≤ 120', 'Pa = Fa·A'],
          ['Flambagem global', 'autovalor (K + λ·Kg)·φ = 0', `BLF ≥ ${fmt(st.blfMin || 3, 3)}`],
          ['Cantos curvos do gancho C / L invertido', 'σi = N/A + M·(rn − ri)/(A·e·ri), σo = N/A − M·(ro − rn)/(A·e·ro) (viga curva, Winkler-Bach; N e M inteiros no canto, como a Calc Gancho C/Z)', 'σadm; raio 0 = canto vivo, verificar à parte'],
          ['Flambagem lateral de chapa (seção retangular)', 'λ = Lb·h/t²; se λ > 1,9·E/fy: Fcr = 1,9·E/λ (AISC 360 F11, Cb = 1)', 'σf ≤ min(fy, Fcr) / FS']]),
        P('Não calcula: flambagem lateral com torção de perfis abertos, combinações de carga, análise de 2ª ordem, fadiga, ligações dentro do pórtico (use as calculadoras) e 3D.')));
    const ov = h('div', { id: 'helpOverlay', class: 'overlay', onclick: (e) => { if (e.target === ov) close(); } },
      h('div', { class: 'report-box help-box' },
        h('div', { class: 'report-bar' }, h('b', null, 'Ajuda — o que cada área calcula'), h('span', { class: 'note' }, ''), h('button', { onclick: close }, 'Fechar')),
        body));
    document.body.appendChild(ov);
  }
  { const b = $('#btnHelp'); if (b) b.addEventListener('click', openHelp); }

  FT.ui = {
    load, solve, setMode, setTool, fitView, openReport, addBar, state: S, limitTable, openHelp,
    pushUndo, save, renderPanel, draw, toast, resize, globalBuck, saveFile, fitTo, bbox, serialize,
    setTab(t) { S.tab = t; renderPanel(); },
    h, field, check, select, section, kv, mutate, later, nodeOf,
  };
  if (FT.onReady) FT.onReady();
})();
