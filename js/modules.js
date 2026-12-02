/* Estrutura 2D — abas de trabalho (módulos):
   Viga · Pórtico · Treliça · Perfil L · Gancho C · Chapa com furos · Modelagem livre.
   Cada aba estrutural gera o modelo a partir de parâmetros (medidas, apoios, forças com sentido, seções por parte)
   e o mostra no editor (estilo Ftool), onde pode ser ajustado à mão. Inclui o "Dimensionar" (perfil mais leve que
   atende) por parte e por barra selecionada. Unidades internas: N, mm, MPa. Critérios: os da planilha (FS 3, ψ 1,2…). */
(function () {
  'use strict';
  const FT = window.FT, U = FT.units, ui = FT.ui, S = ui.state;
  const h = ui.h, fmt = FT.fmt, fmtIn = FT.fmtIn, num = FT.parseNum;
  const $ = (s) => document.querySelector(s);
  const MKEY = 'estrutura2d:mods';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const rad = (d) => (d * Math.PI) / 180;

  /* ================= seções ================= */
  const KINDS = [
    ['TQ', 'Tubo quadrado (catálogo)'], ['TR', 'Tubo retangular (catálogo)'], ['tubeRound', 'Tubo redondo'],
    ['rect', 'Chapa (seção retangular)'], ['box', 'Viga caixão (chapas soldadas)'], ['W', 'Perfil W / H / I (catálogo)'], ['round', 'Barra redonda maciça'],
  ];
  const KIND_DIMS = {
    tubeRound: [['D', 'Diâmetro externo D'], ['t', 'Espessura t']],
    rect: [['h', 'Altura h (no plano)'], ['b', 'Espessura da chapa t']],
    box: [['H', 'Altura total H'], ['B', 'Largura total B'], ['tf', 'Esp. mesas tf'], ['tw', 'Esp. almas tw']],
    round: [['d', 'Diâmetro d']],
  };
  const catOf = (kind) => (FT.perfis || []).filter((p) => (kind === 'W' ? /^(W|HP|H|I)$/.test(p.fam) : p.fam === kind));
  function secOf(spec) {
    if (!spec) return null;
    if (spec.kind === 'TQ' || spec.kind === 'TR' || spec.kind === 'W') return { type: 'catalog', perfil: spec.perfil, dims: {}, name: spec.perfil };
    const sec = { type: spec.kind, dims: Object.assign({}, spec.dims) };
    sec.name = FT.sectionLabel(sec);
    if (spec.kind === 'rect') sec.name = `Chapa ${fmt(spec.dims.b, 4)} × ${fmt(spec.dims.h, 4)}`;
    return sec;
  }
  const specName = (spec) => (secOf(spec) || {}).name || '—';
  FT.specToSection = secOf;

  /* ---------- candidatos para dimensionar ---------- */
  const ROUND_D = [21.3, 26.9, 33.7, 42.4, 48.3, 60.3, 76.1, 88.9, 101.6, 114.3, 141.3, 168.3, 219.1, 273.1, 323.9];
  const ROUND_T = [2, 2.6, 3, 3.2, 4, 4.8, 5.6, 6.3, 8, 10, 12.5];
  const PLATES = [4.75, 6.35, 8, 9.5, 12.7, 16, 19.05, 22.2, 25.4, 31.75, 38.1, 44.45, 50.8];
  function candidates(kind, spec) {
    const out = [];
    const add = (s) => { const sec = secOf(s); const sp = FT.sectionProps(sec); if (sp.ok) out.push({ spec: s, sec, mass: sp.mass, h: sp.h }); };
    if (kind === 'TQ' || kind === 'TR' || kind === 'W') catOf(kind).forEach((p) => add({ kind, perfil: p.name }));
    else if (kind === 'tubeRound') { for (const D of ROUND_D) for (const t of ROUND_T) if (t <= D / 4 && D / t <= 120) add({ kind, dims: { D, t } }); }
    else if (kind === 'round') { for (let d = 10; d <= 160; d += 5) add({ kind, dims: { d } }); }
    else if (kind === 'rect') {
      const ts = spec && spec.keepT && spec.dims && spec.dims.b > 0 ? [spec.dims.b] : PLATES;
      for (const t of ts) for (let hh = 30; hh <= 600; hh += 10) if (hh > t) add({ kind, dims: { h: hh, b: t }, keepT: spec && spec.keepT });
    } else if (kind === 'box') {
      for (let H = 100; H <= 800; H += 20) for (const f of [0.5, 0.75, 1]) for (const t of [4.75, 6.35, 8, 9.5, 12.7, 16]) {
        const B = Math.max(60, Math.round((H * f) / 10) * 10);
        if (2 * t < Math.min(H, B) / 2) add({ kind, dims: { H, B, tf: t, tw: t } });
      }
    }
    return out.sort((a, b) => a.mass - b.mass || (a.h || 0) - (b.h || 0));
  }

  /* Aproveitamento das barras `ids` (tensões, flecha, flambagem, chapa, cantos que tocam essas barras). */
  function groupUtil(model, res, ids) {
    const set = new Set(ids);
    let u = 0, gov = '';
    for (const e of res.els) {
      if (!set.has(e.id)) continue;
      const c = [[e.max.util, 'tensão'], [e.max.utilBuck || 0, 'flambagem'], [e.max.lamFail ? 1.0001 : 0, 'esbeltez λ'], [e.max.utilDefl || 0, 'flecha'], [e.max.utilLtb || 0, 'flambagem lateral (chapa)']];
      for (const [v, g] of c) if (v > u) { u = v; gov = g; }
    }
    if (FT.cornerChecks) for (const cc of FT.cornerChecks(res, model)) if (set.has(cc.bar) && cc.ratio > u) { u = cc.ratio; gov = 'canto curvo'; }
    return { u, gov };
  }
  /* Testa as seções da família, da mais leve para a mais pesada, nas barras `ids`; devolve as primeiras que atendem. */
  FT.sizeBars = function (model, ids, kind, spec, o = {}) {
    const lim = (o.maxUtil > 0 ? o.maxUtil : 100) / 100, want = o.count || 6, cap = o.cap || 1500;
    const found = [];
    let n = 0;
    for (const c of candidates(kind, spec)) {
      if (n++ >= cap) break;
      const m = clone(model);
      m.sections = m.sections.filter((s) => s.id !== '__dim').concat([Object.assign({}, c.sec, { id: '__dim' })]);
      m.bars.forEach((b) => { if (ids.includes(b.id)) b.sec = '__dim'; });
      let r;
      try { r = FT.solve(m); } catch (e) { continue; }
      if (!r.ok) continue;
      const g = groupUtil(m, r, ids);
      if (g.u <= lim + 1e-9) { found.push(Object.assign({}, c, { util: g.u, gov: g.gov })); if (found.length >= want) break; }
    }
    return found;
  };

  /* Tabela de opções + "Aplicar" */
  function sizingTable(list, onApply) {
    if (!list.length) return h('p', { class: 'note bad' }, 'Nenhuma seção desta família atende. Tente outra família, outro material ou reveja as cargas.');
    return h('table', { class: 'grid sizing' },
      h('tr', null, h('th', null, 'Seção'), h('th', null, 'kg/m'), h('th', null, 'Aprov.'), h('th', null, 'Governa'), h('th', null, '')),
      list.map((c, i) => h('tr', { class: i === 0 ? 'best' : '' },
        h('td', null, specName(c.spec)), h('td', { class: 'n' }, fmt(c.mass, 4)), h('td', { class: 'n' }, fmt(c.util * 100, 3) + '%'), h('td', null, c.gov || '—'),
        h('td', null, h('button', { class: 'small' + (i === 0 ? ' primary' : ''), onclick: () => onApply(c) }, 'Aplicar')))));
  }
  function kindOfSection(sec) {
    if (!sec) return 'TQ';
    if (sec.type === 'catalog') { const p = FT.perfil(sec.perfil); return p ? (p.fam === 'TQ' || p.fam === 'TR' ? p.fam : 'W') : 'W'; }
    if (sec.type === 'tubeRect') return 'TR';
    return { tubeRound: 'tubeRound', rect: 'rect', box: 'box', round: 'round', I: 'W' }[sec.type] || 'TQ';
  }

  /* "Dimensionar" no painel da barra (Modelagem livre e todas as abas) */
  let barSizing = { key: '', kind: null, list: null, maxUtil: 100 };
  FT.barSizingPanel = function (bars) {
    const ids = bars.map((b) => b.id), key = ids.join(',');
    const sec0 = S.model.sections.find((s) => s.id === bars[0].sec);
    if (barSizing.key !== key) barSizing = { key, kind: kindOfSection(sec0), list: null, maxUtil: 100 };
    const out = h('div', { class: 'sec sizebox' }, h('h3', null, 'Dimensionar ' + (ids.length > 1 ? 'estas barras' : 'esta barra')));
    out.appendChild(ui.select(KINDS.map(([k, t]) => [k, t]), barSizing.kind, (v) => { barSizing.kind = v; barSizing.list = null; ui.renderPanel(); }));
    out.appendChild(ui.field('Aproveitamento máx.', barSizing.maxUtil, '%', (v) => { barSizing.maxUtil = v; }, { positive: true, title: '100 % = limite do critério; use menos para ter folga' }));
    out.appendChild(h('button', { class: 'primary', onclick: () => {
      if (!S.res || !S.res.ok) { ui.toast('Calcule o modelo primeiro (apoios e cargas).', true); return; }
      ui.toast('Procurando a seção mais leve que atende…');
      setTimeout(() => { barSizing.list = FT.sizeBars(S.model, ids, barSizing.kind, null, { maxUtil: barSizing.maxUtil }); ui.renderPanel(); }, 20);
    } }, 'Buscar a mais leve que atende'));
    if (barSizing.list) out.appendChild(sizingTable(barSizing.list, (c) => {
      ui.mutate(() => {
        const id = 's' + Date.now().toString(36);
        S.model.sections.push(Object.assign({}, c.sec, { id }));
        S.model.bars.forEach((b) => { if (ids.includes(b.id)) b.sec = id; });
      });
      barSizing.list = null; ui.toast('Seção aplicada: ' + specName(c.spec));
    }));
    out.appendChild(h('p', { class: 'note' }, 'Testa a família inteira, da seção mais leve para a mais pesada, recalculando a estrutura com cada uma. Considera tensões, cisalhamento, von Mises, flecha, flambagem, chapa (flambagem lateral) e cantos curvos dessas barras.'));
    return out;
  };

  /* ================= helpers de resultado ================= */
  const els = (res, model, part) => res.els.filter((e) => { const b = model.bars.find((q) => q.id === e.id); return b && b.part === part; });
  function endForces(res, nodeId) {
    const out = [];
    for (const e of res.els) {
      if (e.n1 !== nodeId && e.n2 !== nodeId) continue;
      const f = e.at(e.n1 === nodeId ? 0 : e.L, e.n1 === nodeId);
      out.push({ id: e.id, N: f.N, V: f.V, M: f.M });
    }
    return out;
  }
  const nodeM = (res, id) => Math.max(0, ...endForces(res, id).map((q) => Math.abs(q.M)));
  const nodeR = (res, id) => res.nodes.find((n) => n.id === id);
  const fF = (v) => `${fmt(U.force(v), 5)} ${U.uF}`, fM = (v) => `${fmt(U.moment(v), 5)} ${U.uM}`, fL = (v) => `${fmt(U.len(v), 5)} ${U.uL}`;
  const psiOf = () => (S.model.settings.usePsi ? S.model.settings.psi : 1);

  /* ================= editores ================= */
  function lenField(lbl, get, set, o = {}) { return ui.field(lbl, U.len(get()), U.uL, (v) => set(U.lenIn(v)), Object.assign({ min: 0 }, o)); }
  function secEditor(spec, onChange) {
    const box = h('div', { class: 'seced' });
    box.appendChild(ui.select(KINDS.map(([k, t]) => [k, t]), spec.kind, (v) => {
      const nw = { kind: v };
      if (v === 'TQ' || v === 'TR' || v === 'W') nw.perfil = catOf(v)[Math.min(10, catOf(v).length - 1)].name;
      else nw.dims = { tubeRound: { D: 114.3, t: 6.3 }, rect: { h: 150, b: 12.7 }, box: { H: 200, B: 120, tf: 8, tw: 6.35 }, round: { d: 50 } }[v];
      onChange(nw);
    }));
    if (spec.kind === 'TQ' || spec.kind === 'TR' || spec.kind === 'W') {
      box.appendChild(ui.select(catOf(spec.kind).map((p) => [p.name, `${p.name} · ${fmt(p.mass, 3)} kg/m`]), spec.perfil, (v) => onChange({ kind: spec.kind, perfil: v })));
    } else {
      for (const [k, lbl] of KIND_DIMS[spec.kind]) box.appendChild(ui.field(lbl, spec.dims[k], 'mm', (v) => onChange({ kind: spec.kind, dims: Object.assign({}, spec.dims, { [k]: v }), keepT: spec.keepT }), { positive: true }));
    }
    const sp = FT.sectionProps(secOf(spec));
    box.appendChild(h('p', { class: 'note' }, sp.ok ? `A ${fmt(sp.A / 100, 4)} cm² · Ix ${fmt(sp.I / 1e4, 4)} cm⁴ · Wx ${fmt(sp.W / 1000, 4)} cm³ · ${fmt(sp.mass, 4)} kg/m` : '⚠ Medidas inválidas'));
    return box;
  }
  const DIRS = [['270', '↓ para baixo'], ['90', '↑ para cima'], ['0', '→ para a direita'], ['180', '← para a esquerda'], ['ang', '∠ ângulo']];
  function loadsEditor(P, cfg) {
    // cfg: { kinds: ['P','q','M'], len: () => comprimento de referência, posLabel }
    const out = h('div', { class: 'ldbox' });
    P.loads.forEach((l, i) => {
      const row = h('div', { class: 'ldr' });
      const kindLbl = { P: 'Força concentrada', q: 'Carga distribuída (↓)', M: 'Momento concentrado' }[l.k];
      row.appendChild(h('div', { class: 'ldr-h' }, h('b', null, `${i + 1}. ${kindLbl}`), h('button', { class: 'small danger', onclick: () => { P.loads.splice(i, 1); rebuild(); } }, '✕')));
      if (l.k === 'P') {
        row.appendChild(ui.field('Valor F', U.force(l.F), U.uF, (v) => { l.F = U.forceIn(Math.abs(v)); rebuild(); }, { positive: true }));
        row.appendChild(lenField(cfg.posLabel || 'Posição x', () => l.x, (v) => { l.x = v; rebuild(); }));
        const dirVal = [270, 90, 0, 180].includes(l.ang) ? String(l.ang) : 'ang';
        row.appendChild(h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Sentido'), ui.select(DIRS, dirVal, (v) => { l.ang = v === 'ang' ? (dirVal === 'ang' ? l.ang : 300) : +v; rebuild(); })));
        if (dirVal === 'ang') row.appendChild(ui.field('Ângulo (0° = →, 90° = ↑)', l.ang, '°', (v) => { l.ang = v; rebuild(); }));
      } else if (l.k === 'q') {
        row.appendChild(ui.field('Valor q', U.dist(l.q), U.uQ, (v) => { l.q = U.distIn(Math.abs(v)); rebuild(); }, { positive: true }));
        row.appendChild(lenField('De x =', () => l.x1, (v) => { l.x1 = v; rebuild(); }));
        row.appendChild(lenField('Até x =', () => l.x2, (v) => { l.x2 = v; rebuild(); }));
      } else if (l.k === 'M') {
        row.appendChild(ui.field('Momento (anti-horário +)', U.moment(l.M), U.uM, (v) => { l.M = U.momentIn(v); rebuild(); }));
        row.appendChild(lenField(cfg.posLabel || 'Posição x', () => l.x, (v) => { l.x = v; rebuild(); }));
      }
      out.appendChild(row);
    });
    const L = cfg.len();
    out.appendChild(h('div', { class: 'adds' },
      cfg.kinds.includes('P') ? h('button', { class: 'small', onclick: () => { P.loads.push({ k: 'P', F: 1000 * U.G, x: L / 2, ang: 270 }); rebuild(); } }, '＋ Força') : null,
      cfg.kinds.includes('q') ? h('button', { class: 'small', onclick: () => { P.loads.push({ k: 'q', q: 1 * U.G, x1: 0, x2: L }); rebuild(); } }, '＋ Distribuída') : null,
      cfg.kinds.includes('M') ? h('button', { class: 'small', onclick: () => { P.loads.push({ k: 'M', M: 1e6, x: L / 2 }); rebuild(); } }, '＋ Momento') : null));
    return out;
  }
  const SUP = { pin: { ux: true, uy: true }, roller: { uy: true }, fix: { ux: true, uy: true, rz: true } };
  const SUP_OPTS = [['pin', 'Articulado fixo (X e Y)'], ['roller', 'Rolete (só Y)'], ['fix', 'Engaste (X, Y e giro)']];
  function supsEditor(P) {
    const out = h('div', { class: 'ldbox' });
    P.sups.forEach((s, i) => {
      out.appendChild(h('div', { class: 'ldr' },
        h('div', { class: 'ldr-h' }, h('b', null, `Apoio ${i + 1}`), P.sups.length > 1 ? h('button', { class: 'small danger', onclick: () => { P.sups.splice(i, 1); rebuild(); } }, '✕') : null),
        h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Tipo'), ui.select(SUP_OPTS, s.t, (v) => { s.t = v; rebuild(); })),
        lenField('Posição x', () => s.x, (v) => { s.x = v; rebuild(); })));
    });
    out.appendChild(h('div', { class: 'adds' }, h('button', { class: 'small', onclick: () => { P.sups.push({ x: P.L / 2, t: 'roller' }); rebuild(); } }, '＋ Apoio')));
    return out;
  }

  /* ================= construção de modelos ================= */
  function newModel(name, P) {
    const m = FT.newModel();
    m.name = name;
    m.settings.units = { L: U.cur.L, F: U.cur.F };
    m.materials = FT.defaultMaterials();
    m.sections = [];
    for (const [k, spec] of Object.entries(P.secs)) m.sections.push(Object.assign(secOf(spec), { id: 'g_' + k }));
    m.defaults = { mat: P.mat, sec: m.sections[0].id };
    return m;
  }
  function node(m, x, y, sup) {
    let n = m.nodes.find((q) => Math.abs(q.x - x) < 0.01 && Math.abs(q.y - y) < 0.01);
    if (!n) { n = { id: m.nextNode++, x, y, sup: {}, loads: {} }; m.nodes.push(n); }
    if (sup) n.sup = Object.assign({}, sup);
    return n;
  }
  function bar(m, a, b, part, mat, o) {
    const r = Object.assign({ id: m.nextBar++, n1: a.id, n2: b.id, mat, sec: 'g_' + part, hingeI: false, hingeJ: false, dists: [], pts: [], part }, o || {});
    m.bars.push(r); return r;
  }
  const vec = (F, ang) => { const c = Math.cos(rad(ang)), s = Math.sin(rad(ang)); return [Math.abs(c) < 1e-12 ? 0 : F * c, Math.abs(s) < 1e-12 ? 0 : F * s]; };
  /* Linha horizontal de x0 a x0+L na altura y, quebrada nos pontos de carga/apoio; aplica forças, momentos e distribuídas. */
  function line(m, x0, y, L, loads, extra, part, mat) {
    const xs = [0, L];
    for (const l of loads) { if (l.k === 'P' || l.k === 'M') xs.push(l.x); if (l.k === 'q') xs.push(l.x1, l.x2); }
    (extra || []).forEach((x) => xs.push(x));
    const u = [...new Set(xs.filter((x) => Number.isFinite(x) && x >= -0.01 && x <= L + 0.01).map((x) => Math.round(Math.min(Math.max(x, 0), L) * 1000) / 1000))].sort((a, b) => a - b);
    const nodes = u.map((x) => node(m, x0 + x, y));
    const at = (x) => nodes[u.findIndex((q) => Math.abs(q - Math.min(Math.max(x, 0), L)) < 0.01)];
    for (const l of loads) {
      if (l.k === 'P') { const n = at(l.x); if (!n) continue; const [fx, fy] = vec(l.F, l.ang); n.loads.fx = (n.loads.fx || 0) + fx; n.loads.fy = (n.loads.fy || 0) + fy; }
      if (l.k === 'M') { const n = at(l.x); if (n) n.loads.mz = (n.loads.mz || 0) + l.M; }
    }
    const bars = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      const b = bar(m, nodes[i], nodes[i + 1], part, mat);
      for (const l of loads) if (l.k === 'q' && l.x1 <= u[i] + 0.01 && l.x2 >= u[i + 1] - 0.01) b.dists.push({ sys: 'G', qx1: 0, qy1: -l.q, qx2: 0, qy2: -l.q });
      bars.push(b);
    }
    return { nodes, at, bars, xs: u };
  }

  /* ================= definição das abas ================= */
  const kgf = U.G; // 1 kgf em N
  const MODS = {
    viga: {
      title: 'Viga', desc: 'Viga reta com apoios (pontos fixos) e forças onde você quiser.',
      groups: [['viga', 'Viga']],
      defaults: () => ({ L: 4500, sups: [{ x: 0, t: 'pin' }, { x: 4500, t: 'roller' }], loads: [{ k: 'P', F: 1000 * kgf, x: 2250, ang: 270 }], secs: { viga: { kind: 'W', perfil: 'W 250 x 17,9' } }, mat: 'm2' }),
      build(P) {
        const m = newModel('Viga', P);
        const r = line(m, 0, 0, P.L, P.loads, P.sups.map((s) => s.x), 'viga', P.mat);
        P.sups.forEach((s) => { const n = r.at(s.x); if (n) n.sup = Object.assign({}, SUP[s.t]); });
        return m;
      },
      form(P) {
        return [ui.section('Geometria', lenField('Comprimento L', () => P.L, (v) => { P.L = v; rebuild(); }, { positive: true })),
          ui.section('Apoios (pontos fixos)', supsEditor(P)),
          ui.section('Cargas', loadsEditor(P, { kinds: ['P', 'q', 'M'], len: () => P.L }))];
      },
      key(P, m, res) {
        let Mx = 0, xM = 0;
        for (const e of res.els) for (const s of e.stations) if (Math.abs(s.M) > Math.abs(Mx)) { Mx = s.M; xM = m.nodes.find((n) => n.id === e.n1).x + s.x; }
        const rows = [['Momento fletor máximo', `${fM(Math.abs(Mx))} em x = ${fL(xM)}`, true],
          ['Cortante máximo', fF(Math.max(...res.els.map((e) => e.max.Vabs)))],
          ['Flecha máxima (por trecho)', `${fmt(Math.max(...res.els.map((e) => e.max.defl || 0)), 4)} mm`]];
        P.sups.forEach((s, i) => { const n = m.nodes.find((q) => Math.abs(q.x - s.x) < 0.01); const r = n && nodeR(res, n.id); if (r) rows.push([`Reação no apoio ${i + 1} (x = ${fL(s.x)})`, `Ry ${fF(r.ry)}${r.hasR[0] ? ` · Rx ${fF(r.rx)}` : ''}${r.hasR[2] ? ` · M ${fM(r.mz)}` : ''}`]); });
        const hand = [];
        const ps = P.loads.filter((l) => l.k === 'P'), qs = P.loads.filter((l) => l.k === 'q'), ms = P.loads.filter((l) => l.k === 'M');
        const two = P.sups.length === 2 && P.sups.some((s) => Math.abs(s.x) < 0.01) && P.sups.some((s) => Math.abs(s.x - P.L) < 0.01) && P.sups.every((s) => s.t !== 'fix');
        const psi = psiOf();
        if (two && ps.length === 1 && !qs.length && !ms.length && ps[0].ang === 270) {
          const a = ps[0].x, b = P.L - a, F = ps[0].F * psi;
          hand.push(`Biapoiada, 1 força: M = F·a·b/L = ${fmt(U.force(F), 5)} × ${fmt(U.len(a), 5)} × ${fmt(U.len(b), 5)} / ${fmt(U.len(P.L), 5)} = ${fM((F * a * b) / P.L)}  (F já com ψ = ${fmt(psi, 3)})`);
        }
        if (two && qs.length === 1 && !ps.length && !ms.length && qs[0].x1 < 0.01 && Math.abs(qs[0].x2 - P.L) < 0.01) {
          const q = qs[0].q * psi;
          hand.push(`Biapoiada, distribuída em todo o vão: M = q·L²/8 = ${fmt(U.dist(q), 5)} × ${fmt(U.len(P.L), 5)}² / 8 = ${fM((q * P.L * P.L) / 8)}`);
        }
        const fix = P.sups.length === 1 && P.sups[0].t === 'fix';
        if (fix && !ms.length) {
          const x0 = P.sups[0].x;
          let M = 0; const parts = [];
          ps.forEach((l) => { const [, fy] = vec(l.F * psi, l.ang); M += -fy * Math.abs(l.x - x0); parts.push(`${fmt(U.force(-fy), 5)}×${fmt(U.len(Math.abs(l.x - x0)), 5)}`); });
          qs.forEach((l) => { const W = l.q * psi * (l.x2 - l.x1); const d = Math.abs((l.x1 + l.x2) / 2 - x0); M += W * d; parts.push(`${fmt(U.force(W), 5)}×${fmt(U.len(d), 5)}`); });
          hand.push(`Balanço: M no engaste = Σ F·L = ${parts.join(' + ')} = ${fM(Math.abs(M))}`);
        }
        return { rows, hand };
      },
    },

    portico: {
      title: 'Pórtico', desc: 'Pórtico simples: 2 pilares e viga superior, com cargas verticais, horizontais e distribuídas.',
      groups: [['pilar', 'Pilares'], ['viga', 'Viga superior']],
      defaults: () => ({ L: 6000, H: 3000, base: 'fix', loads: [{ k: 'q', q: 1.5 * kgf, x1: 0, x2: 6000 }, { k: 'P', F: 1000 * kgf, x: 0, ang: 0, top: true }], secs: { pilar: { kind: 'W', perfil: 'W 200 x 22,5' }, viga: { kind: 'W', perfil: 'W 250 x 25,3' } }, mat: 'm1' }),
      build(P) {
        const m = newModel('Pórtico', P);
        const top = line(m, 0, P.H, P.L, P.loads, [], 'viga', P.mat);
        const A = node(m, 0, 0, SUP[P.base]), D = node(m, P.L, 0, SUP[P.base]);
        bar(m, A, top.nodes[0], 'pilar', P.mat); bar(m, D, top.nodes[top.nodes.length - 1], 'pilar', P.mat);
        m._joints = [[top.nodes[0].id, 'nó superior esquerdo'], [top.nodes[top.nodes.length - 1].id, 'nó superior direito'], [A.id, 'base esquerda'], [D.id, 'base direita']];
        return m;
      },
      form(P) {
        return [ui.section('Geometria', lenField('Vão L (entre eixos dos pilares)', () => P.L, (v) => { P.L = v; rebuild(); }, { positive: true }), lenField('Altura H', () => P.H, (v) => { P.H = v; rebuild(); }, { positive: true }),
          h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Base dos pilares'), ui.select([['fix', 'Engastada'], ['pin', 'Articulada']], P.base, (v) => { P.base = v; rebuild(); }))),
          ui.section('Cargas na viga (x a partir do pilar esquerdo)', loadsEditor(P, { kinds: ['P', 'q', 'M'], len: () => P.L }))];
      },
      key(P, m, res) {
        const rows = m._joints.map(([id, nm]) => [`Momento no ${nm}`, fM(nodeM(res, id)), nm.startsWith('nó')]);
        m._joints.slice(2).forEach(([id, nm]) => { const r = nodeR(res, id); rows.push([`Reações na ${nm}`, `Rx ${fF(r.rx)} · Ry ${fF(r.ry)}${r.hasR[2] ? ` · M ${fM(r.mz)}` : ''}`]); });
        rows.push(['Deslocamento horizontal no topo', `${fmt(Math.abs(nodeR(res, m._joints[0][0]).dx), 4)} mm`]);
        return { rows, hand: [] };
      },
    },

    trelica: {
      title: 'Treliça', desc: 'Treliça plana (Pratt, Howe ou Warren) com barras birrotuladas e cargas nos nós.',
      groups: [['banzo', 'Banzos (superior e inferior)'], ['diag', 'Diagonais e montantes']],
      defaults: () => ({ type: 'pratt', L: 8000, H: 1500, n: 4, Pn: 500 * kgf, where: 'top', secs: { banzo: { kind: 'TQ', perfil: 'TQ 80 x 80 x 4,75' }, diag: { kind: 'TQ', perfil: 'TQ 50 x 50 x 3' } }, mat: 'm1' }),
      build(P) {
        const m = newModel('Treliça ' + P.type, P);
        const n = Math.max(2, Math.round(P.n)), dx = P.L / n, tr = { hingeI: true, hingeJ: true };
        const bot = [], top = [];
        for (let i = 0; i <= n; i++) bot.push(node(m, i * dx, 0, i === 0 ? SUP.pin : i === n ? SUP.roller : null));
        const loadNode = (nd) => { nd.loads.fy = (nd.loads.fy || 0) - P.Pn; };
        if (P.type === 'warren') {
          for (let i = 0; i < n; i++) top.push(node(m, (i + 0.5) * dx, P.H));
          for (let i = 0; i < n; i++) { bar(m, bot[i], bot[i + 1], 'banzo', P.mat, tr); bar(m, bot[i], top[i], 'diag', P.mat, tr); bar(m, top[i], bot[i + 1], 'diag', P.mat, tr); }
          for (let i = 0; i < n - 1; i++) bar(m, top[i], top[i + 1], 'banzo', P.mat, tr);
          (P.where === 'top' ? top : bot.slice(1, -1)).forEach(loadNode);
        } else {
          for (let i = 1; i < n; i++) top.push(node(m, i * dx, P.H));
          for (let i = 0; i < n; i++) bar(m, bot[i], bot[i + 1], 'banzo', P.mat, tr);
          for (let i = 0; i < top.length - 1; i++) bar(m, top[i], top[i + 1], 'banzo', P.mat, tr);
          bar(m, bot[0], top[0], 'banzo', P.mat, tr); bar(m, top[top.length - 1], bot[n], 'banzo', P.mat, tr);
          for (let i = 0; i < top.length; i++) bar(m, bot[i + 1], top[i], 'diag', P.mat, tr); // montantes
          const half = n / 2;
          for (let i = 1; i < n - 1; i++) {
            const goesUp = P.type === 'pratt' ? i < half : i >= half; // Pratt: diagonais tracionadas; Howe: comprimidas
            if (goesUp) bar(m, top[i - 1], bot[i + 1], 'diag', P.mat, tr); else bar(m, bot[i], top[i], 'diag', P.mat, tr);
          }
          (P.where === 'top' ? top : bot.slice(1, -1)).forEach(loadNode);
        }
        return m;
      },
      form(P) {
        return [ui.section('Geometria',
          h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Tipo'), ui.select([['pratt', 'Pratt'], ['howe', 'Howe'], ['warren', 'Warren']], P.type, (v) => { P.type = v; rebuild(); })),
          lenField('Vão L', () => P.L, (v) => { P.L = v; rebuild(); }, { positive: true }), lenField('Altura H', () => P.H, (v) => { P.H = v; rebuild(); }, { positive: true }),
          ui.field('Nº de painéis', P.n, '', (v) => { P.n = Math.max(2, Math.round(v)); rebuild(); }, { positive: true })),
          ui.section('Cargas', ui.field('Força em cada nó (↓)', U.force(P.Pn), U.uF, (v) => { P.Pn = U.forceIn(Math.abs(v)); rebuild(); }, { positive: true }),
            h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Nós carregados'), ui.select([['top', 'Banzo superior'], ['bot', 'Banzo inferior']], P.where, (v) => { P.where = v; rebuild(); })))];
      },
      key(P, m, res) {
        const t = res.els.reduce((a, e) => (e.max.Nmax > a.max.Nmax ? e : a)), c = res.els.reduce((a, e) => (e.max.Nmin < a.max.Nmin ? e : a));
        const R = res.nodes.filter((n) => n.hasR[1]);
        const nLoaded = m.nodes.filter((n) => n.loads.fy).length;
        return { rows: [['Maior tração', `${fF(t.max.Nmax)} (barra ${t.id})`, true], ['Maior compressão', `${fF(-c.max.Nmin)} (barra ${c.id})`, true],
          ['Reações verticais', R.map((n) => fF(n.ry)).join(' · ')]],
          hand: [`Reação de cada apoio (simétrica) = nº de nós carregados × F × ψ / 2 = ${nLoaded} × ${fmt(U.force(P.Pn), 5)} × ${fmt(psiOf(), 3)} / 2 = ${fF((nLoaded * P.Pn * psiOf()) / 2)}`] };
      },
    },

    perfilL: {
      title: 'Perfil L', desc: 'L invertido: tubo/chapa vertical e braço horizontal em cima. Momento na união e P·L do braço.',
      groups: [['vert', 'Parte vertical'], ['horiz', 'Braço horizontal']],
      defaults: () => ({ H: 1500, L: 1000, base: 'fix', ri: 0, loads: [{ k: 'P', F: 500 * kgf, x: 1000, ang: 270 }], secs: { vert: { kind: 'TQ', perfil: 'TQ 100 x 100 x 6,35' }, horiz: { kind: 'TQ', perfil: 'TQ 100 x 100 x 6,35' } }, mat: 'm1' }),
      build(P) {
        const m = newModel('Perfil L invertido', P);
        if (P.base === 'hook') {
          // pendurado pelo olhal no braço (no CG das cargas); as cargas ficam penduradas na base da coluna a x do eixo
          let tot = 0, mom = 0; P.loads.filter((l) => l.k === 'P').forEach((l) => { tot += l.F; mom += l.F * l.x; });
          const xh = Math.min(Math.max(tot > 0 ? mom / tot : P.L / 2, 0), P.L);
          const B = node(m, 0, 0);
          const top = line(m, 0, P.H, P.L, [], [xh], 'horiz', P.mat);
          bar(m, B, top.nodes[0], 'vert', P.mat);
          P.loads.filter((l) => l.k === 'P').forEach((l) => { B.loads.fy = (B.loads.fy || 0) - l.F; B.loads.mz = (B.loads.mz || 0) - l.F * l.x; });
          top.at(xh).sup = Object.assign({}, SUP.fix);
          m._union = top.nodes[0].id; m._base = B.id; m._hookX = xh;
          m.corners = [{ node: B.id, name: 'inferior (coluna–garfo)' }, { node: top.nodes[0].id, name: 'união (vertical–horizontal)' }];
        } else {
          const A = node(m, 0, 0, SUP[P.base]);
          const top = line(m, 0, P.H, P.L, P.loads, [], 'horiz', P.mat);
          bar(m, A, top.nodes[0], 'vert', P.mat);
          m._union = top.nodes[0].id; m._base = A.id;
          m.corners = [{ node: top.nodes[0].id, name: 'união (vertical–horizontal)' }];
        }
        m.cornerR = P.ri;
        if (!(P.ri > 0)) delete m.corners;
        return m;
      },
      form(P) {
        return [ui.section('Geometria',
          lenField('Altura da parte vertical H', () => P.H, (v) => { P.H = v; rebuild(); }, { positive: true }),
          lenField('Comprimento do braço L', () => P.L, (v) => { P.L = v; rebuild(); }, { positive: true }),
          h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Apoio'), ui.select([['fix', 'Base engastada (poste / coluna)'], ['hook', 'Pendurado pelo olhal no braço (dispositivo de içamento)']], P.base, (v) => { P.base = v; rebuild(); })),
          lenField('Raio interno na união (0 = união soldada a 90°)', () => P.ri, (v) => { P.ri = v; rebuild(); }),
          h('p', { class: 'note' }, P.base === 'hook' ? 'Pendurado: o olhal vai para o centro de gravidade das cargas; cada carga fica pendurada na base da coluna a x do eixo (como o L invertido do gancho C).' : 'x das forças = distância a partir do eixo da parte vertical, ao longo do braço.')),
          ui.section('Cargas', loadsEditor(P, { kinds: P.base === 'hook' ? ['P'] : ['P', 'q', 'M'], len: () => P.L, posLabel: 'x (a partir do eixo vertical)' }))];
      },
      key(P, m, res) {
        const psi = psiOf();
        const rows = [['Momento na união vertical–horizontal', fM(nodeM(res, m._union)), true]];
        const hand = [];
        if (P.base === 'hook') {
          rows.push(['Olhal (no CG) a', fL(m._hookX)]);
          rows.push(['Momento na base da coluna', fM(nodeM(res, m._base)), true]);
          const ps = P.loads.filter((l) => l.k === 'P');
          hand.push(`M na coluna = Σ F·ψ·e = ${ps.map((l) => `${fmt(U.force(l.F * psi), 5)}×${fmt(U.len(l.x), 5)}`).join(' + ')} = ${fM(ps.reduce((s, l) => s + l.F * psi * l.x, 0))} (igual na união e na base)`);
        } else {
          let Mu = 0, Mb = 0; const pu = [];
          P.loads.forEach((l) => {
            if (l.k === 'P') { const [fx, fy] = vec(l.F * psi, l.ang); Mu += -fy * l.x; Mb += -fy * l.x + fx * P.H; pu.push(`${fmt(U.force(-fy), 5)}×${fmt(U.len(l.x), 5)}`); }
            if (l.k === 'q') { const W = l.q * psi * (l.x2 - l.x1), d = (l.x1 + l.x2) / 2; Mu += W * d; Mb += W * d; pu.push(`${fmt(U.force(W), 5)}×${fmt(U.len(d), 5)}`); }
            if (l.k === 'M') { Mu += -l.M * psi; Mb += -l.M * psi; pu.push(`M ${fmt(U.moment(l.M * psi), 5)}`); }
          });
          if (P.base === 'fix') rows.push(['Momento na base (engaste)', fM(Math.abs(nodeR(res, m._base).mz)), true]);
          const r = nodeR(res, m._base);
          rows.push(['Reações na base', `Rx ${fF(r.rx)} · Ry ${fF(r.ry)}`]);
          hand.push(`P·L na união = Σ Fvertical·x = ${pu.join(' + ') || '0'} = ${fM(Math.abs(Mu))}  (forças já com ψ = ${fmt(psi, 3)})`);
          if (P.base === 'fix') hand.push(`M na base = P·L + Fhorizontal·H = ${fM(Math.abs(Mb))}`);
        }
        const tip = els(res, m, 'horiz');
        rows.push(['Flecha do braço', `${fmt(Math.max(...tip.map((e) => e.max.defl || 0)), 4)} mm (adm. ${fmt(Math.max(...tip.map((e) => e.max.dispAdm || 0)), 4)} mm)`]);
        return { rows, hand };
      },
    },

    ganchoC: {
      title: 'Gancho C', desc: 'Estrutura do gancho C: garfo, coluna e braço superior com olhal; cantos curvos verificados.',
      groups: [['fork', 'Garfo (braço inferior)'], ['col', 'Coluna'], ['top', 'Braço superior']],
      defaults: () => ({ Lb: 1000, H: 500, Lt: 700, hookMode: 'auto', xh: 500, ri: 60, loads: [{ k: 'q', q: (500 * kgf) / 800, x1: 100, x2: 900 }], secs: { fork: { kind: 'rect', dims: { h: 170, b: 9.5 } }, col: { kind: 'rect', dims: { h: 170, b: 9.5 } }, top: { kind: 'rect', dims: { h: 170, b: 9.5 } } }, mat: 'm3' }),
      build(P) {
        const W = FT.wizNormalize(null); W.act = 'chook';
        Object.assign(W.geo, { Lb: P.Lb, H: P.H, Lt: P.Lt, hookMode: P.hookMode, xh: P.xh, ri: P.ri });
        W.crit.selfWeight = false; W.crit.usePsi = true;
        W.loads = P.loads.map((l, i) => (l.k === 'q' ? { id: i + 1, kind: 'dist', v: l.q, x1: l.x1, x2: l.x2 } : { id: i + 1, kind: 'point', v: l.F, x1: l.x, dir: 'down' }));
        const m = FT.wizBuild(W, null, {});
        const mat = FT.defaultMaterials().find((x) => x.id === P.mat);
        const parts = {}; for (const k of ['fork', 'col', 'top']) parts[k] = secOf(P.secs[k]);
        FT.wizApply(m, { sec: parts.fork, parts }, mat);
        m.name = 'Gancho C'; m.settings.units = { L: U.cur.L, F: U.cur.F };
        m.bars.forEach((b) => { b.sec = { fork: 'c1', col: 'c2', top: 'c3' }[b.part]; });
        m.sections.forEach((s) => { s.id = { c1: 'g_fork', c2: 'g_col', c3: 'g_top' }[s.id]; });
        m.bars.forEach((b) => { b.sec = 'g_' + b.part; });
        return m;
      },
      form(P) {
        return [ui.section('Geometria',
          lenField('Garfo (braço inferior)', () => P.Lb, (v) => { P.Lb = v; rebuild(); }, { positive: true }),
          lenField('Coluna (entre eixos dos braços)', () => P.H, (v) => { P.H = v; rebuild(); }, { positive: true }),
          lenField('Braço superior', () => P.Lt, (v) => { P.Lt = v; rebuild(); }, { positive: true }),
          h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Olhal'), ui.select([['auto', 'No centro de gravidade (nivelado)'], ['fixed', 'Em posição fixa']], P.hookMode, (v) => { P.hookMode = v; rebuild(); })),
          P.hookMode === 'fixed' ? lenField('Posição do olhal', () => P.xh, (v) => { P.xh = v; rebuild(); }) : null,
          lenField('Raio interno dos cantos', () => P.ri, (v) => { P.ri = v; rebuild(); })),
          ui.section('Peça no garfo (x a partir do eixo da coluna)', loadsEditor(P, { kinds: ['P', 'q'], len: () => P.Lb, posLabel: 'x' }))];
      },
      key(P, m, res) {
        const psi = psiOf();
        let tot = 0, mom = 0; P.loads.forEach((l) => { if (l.k === 'P') { tot += l.F; mom += l.F * l.x; } else { const w = l.q * (l.x2 - l.x1); tot += w; mom += (w * (l.x1 + l.x2)) / 2; } });
        const e = tot > 0 ? mom / tot : 0;
        const rows = [['Olhal a', `${fL(m._hookX)} do eixo da coluna`], ['Carga total (com ψ)', fF(tot * psi)],
          ['Momento nos cantos / coluna', fM(nodeM(res, m.corners[0].node)), true]];
        for (const c of FT.cornerChecks(res, m)) if (c.si != null) rows.push([`Canto ${c.name}: σi`, `${fmt(c.si, 4)} MPa (${fmt(c.ratio * 100, 3)} % de σadm)`, c.ratio > 1]);
        return { rows, hand: [`M = F·ψ·e = ${fmt(U.force(tot), 5)} × ${fmt(psi, 3)} × ${fmt(U.len(e), 5)} = ${fM(tot * psi * e)}  (e = CG da peça)`] };
      },
    },
  };

  /* ================= estado e aba ativa ================= */
  let ST;
  try { ST = JSON.parse(localStorage.getItem(MKEY)) || {}; } catch (e) { ST = {}; }
  ST.params = ST.params || {};
  const saveST = () => { try { localStorage.setItem(MKEY, JSON.stringify(ST)); } catch (e) { /* ignore */ } };
  const params = (id) => { if (!ST.params[id]) ST.params[id] = MODS[id].defaults(); return ST.params[id]; };
  let sizing = {}; // resultados do "Dimensionar" por parte
  // assinatura do desenho gerado: se mudar, o usuário editou à mão
  const sigOf = (m) => JSON.stringify([m.nodes.map((n) => [n.x, n.y, n.sup, n.loads]), m.bars.map((b) => [b.n1, b.n2, b.sec, b.dists, b.pts, b.hingeI, b.hingeJ]), m.sections]);

  function rebuild(fit) {
    const id = ST.cur, D = MODS[id];
    if (!D) return;
    const P = params(id);
    let m;
    try { m = D.build(P); } catch (e) { console.error(e); ui.toast('Parâmetros inválidos: ' + e.message, true); return; }
    m._mod = id;
    ui.pushUndo();
    ui.load(m, !!fit);
    sizing = {};
    ST.sig = sigOf(S.model);
    saveST();
    if (S.tab !== 'mod') S.tab = 'mod';
    ui.renderPanel();
  }
  FT.modRebuild = rebuild;

  /* Painel "Parâmetros" da aba */
  FT.modPanel = function () {
    const id = ST.cur, D = MODS[id];
    if (!D) return h('div', null, h('p', { class: 'note' }, 'Modelagem livre: desenhe com a ferramenta Barra. Use as abas do topo para começar de um modelo pronto.'));
    const P = params(id), res = S.res, m = S.model;
    const out = [h('div', { class: 'panel-title' }, h('span', { class: 'badge bar' }, D.title.toUpperCase()), D.desc)];
    const stale = !m || m._mod !== id || sigOf(m) !== ST.sig;
    if (stale) out.push(h('div', { class: 'stalebox' }, 'O desenho foi alterado à mão (ou é de outra aba): os resultados abaixo não valem para os parâmetros. ', h('button', { class: 'small', onclick: () => rebuild(true) }, 'Recriar a partir dos parâmetros')));
    // resultados-chave
    if (res && res.ok && m && !stale) {
      let k = null; try { k = D.key(P, m, res); } catch (e) { console.error(e); }
      if (k) {
        const lim = FT.limitCompare(res, m, {});
        const ok = lim.every((r) => r.ok !== false);
        out.push(h('div', { class: 'summary ' + (ok ? 'ok' : 'bad') }, h('div', { class: 'big' }, ok ? '✔ Atende aos critérios' : '✘ Não atende'),
          h('div', null, `Aproveitamento máximo: ${fmt(Math.max(...lim.filter((r) => Number.isFinite(r.ratio) && !r.inverse).map((r) => r.ratio)) * 100, 3)} %`)));
        out.push(ui.section('Resultados principais', h('table', { class: 'grid keyres' }, k.rows.map(([a, b, hi]) => h('tr', { class: hi ? 'hl' : '' }, h('td', null, a), h('td', null, b))))));
        if (k.hand.length) out.push(ui.section('Conferência à mão', k.hand.map((t) => h('p', { class: 'hand' }, t))));
      }
    } else if (res && !res.ok) out.push(h('p', { class: 'note bad' }, '⚠ ' + res.error));
    // parâmetros
    out.push(...D.form(P));
    // seções por parte + dimensionar
    const mats = FT.defaultMaterials();
    out.push(ui.section('Material', ui.select(mats.map((x) => [x.id, `${x.name} (σy ${x.fy} MPa)`]), P.mat, (v) => { P.mat = v; rebuild(); })));
    for (const [g, lbl] of D.groups) {
      const sz = sizing[g] || { kind: P.secs[g].kind };
      const box = ui.section('Seção – ' + lbl, secEditor(P.secs[g], (nw) => { P.secs[g] = nw; rebuild(); }));
      const ctl = h('div', { class: 'sizebox' },
        h('div', { class: 'row2' }, ui.select(KINDS, sz.kind, (v) => { sizing[g] = { kind: v }; ui.renderPanel(); }),
          h('button', { class: 'primary small', onclick: () => {
            if (!S.res || !S.res.ok) { ui.toast('O modelo precisa calcular primeiro.', true); return; }
            const ids = S.model.bars.filter((b) => b.part === g).map((b) => b.id);
            ui.toast('Dimensionando ' + lbl.toLowerCase() + '…');
            setTimeout(() => { sizing[g] = { kind: sz.kind, list: FT.sizeBars(S.model, ids, sz.kind, P.secs[g].kind === sz.kind ? P.secs[g] : null) }; ui.renderPanel(); }, 20);
          } }, 'Dimensionar')));
      if (sz.list) ctl.appendChild(sizingTable(sz.list, (c) => { P.secs[g] = c.spec; delete sizing[g]; rebuild(); ui.toast(`${lbl}: ${specName(c.spec)}`); }));
      box.appendChild(ctl);
      out.push(box);
    }
    out.push(h('p', { class: 'note' }, 'Alterar um parâmetro recria o desenho. Para ajustes finos, edite o desenho com as ferramentas (os parâmetros ficam guardados). Veja N, V, M e a deformada nos botões acima do desenho e o quadro completo em Resultados.'));
    return h('div', null, out);
  };

  /* ================= Chapa com furos ================= */
  function chapaDefaults() { return { matC: 'm1', matP: 'm4', kg: 1200, t: 15.88, w: 50, e: 18, d: 12, folga: 0, n: 2, nf: 1, fb: 1 }; }
  function chapaCalc(C) {
    const mats = FT.defaultMaterials(), FS = 3, tauF = 0.577;
    const mc = mats.find((x) => x.id === C.matC), mp = mats.find((x) => x.id === C.matP);
    const sC = mc.fy / FS, tC = sC * tauF, tP = (mp.fy / FS) * tauF;
    const F = C.kg * U.G * 1.2, dh = C.d + (C.folga || 0);
    const r = {
      F, dh, sC, tC, tP,
      tpin: F / (C.n * Math.PI * C.d * C.d / 4),
      sb: F / (C.d * C.t),
      sn: F / ((C.w - C.nf * dh) * C.t),
      tr: F / (2 * C.t * (C.e - dh / 2)),
    };
    r.checks = [
      ['Corte do pino', 'τ = F / (n·π·d²/4)', r.tpin, tP, 'τadm pino'],
      ['Esmagamento (pino × chapa)', 'σb = F / (d·t)', r.sb, C.fb * sC, 'fator × σadm chapa'],
      ['Tração na seção líquida', `σ = F / ((w − ${C.nf}·dfuro)·t)`, r.sn, sC, 'σadm chapa'],
      ['Rasgamento (borda)', 'τ = F / (2·t·(e − dfuro/2))', r.tr, tC, 'τadm chapa'],
    ].map(([a, f, v, adm, al]) => ({ a, f, v, adm, al, ratio: v / adm, ok: v <= adm && v > 0 && Number.isFinite(v) }));
    r.bad = C.w - C.nf * dh <= 0 || C.e <= dh / 2;
    return r;
  }
  function chapaSVG(C) {
    const W = 360, Hh = 330, sc = Math.min(220 / Math.max(C.w, 1), 160 / Math.max(C.e * 2.4, 1));
    const cx = W / 2, cy = 110, w = C.w * sc, dh = (C.d + (C.folga || 0)) * sc, e = C.e * sc;
    const holes = [];
    const nf = Math.max(1, Math.round(C.nf));
    for (let i = 0; i < nf; i++) holes.push(cx - w / 2 + (w / (nf + 1)) * (i + 1));
    return `<svg viewBox="0 0 ${W} ${Hh}" class="chapa-svg">
      <path d="M${cx - w / 2} ${cy + 150} V${cy} A${w / 2} ${e} 0 0 1 ${cx + w / 2} ${cy} V${cy + 150} Z" fill="#e7f1fc" stroke="#155fa8" stroke-width="2"/>
      ${holes.map((x) => `<circle cx="${x}" cy="${cy}" r="${dh / 2}" fill="#fff" stroke="#155fa8" stroke-width="2"/>`).join('')}
      <circle cx="${holes[0]}" cy="${cy}" r="${(C.d * sc) / 2}" fill="#868e96" opacity=".55"/>
      <path d="M${cx} ${cy - e - 40} V${cy - e - 6}" stroke="#e67700" stroke-width="3" marker-end="url(#ar)"/>
      <defs><marker id="ar" markerWidth="10" markerHeight="10" refX="5" refY="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#e67700"/></marker></defs>
      <text x="${cx + 6}" y="${cy - e - 24}" font-size="12" fill="#e67700">F (pino puxa)</text>
      <path d="M${cx - w / 2} ${cy + 165} H${cx + w / 2}" stroke="#495057"/><text x="${cx}" y="${cy + 180}" font-size="12" text-anchor="middle">w = ${fmt(C.w, 4)} mm</text>
      <path d="M${cx + w / 2 + 14} ${cy} V${cy - e}" stroke="#495057"/><text x="${cx + w / 2 + 18}" y="${cy - e / 2}" font-size="12">e = ${fmt(C.e, 4)}</text>
      <text x="${cx}" y="${cy + 4}" font-size="11" text-anchor="middle" fill="#155fa8">Ø ${fmt(C.d + (C.folga || 0), 4)}</text>
      <text x="10" y="${Hh - 6}" font-size="11" fill="#5b6680">espessura t = ${fmt(C.t, 4)} mm · ${nf} furo(s) na seção</text></svg>`;
  }
  function renderChapa() {
    const view = $('#chapaView');
    ST.chapa = Object.assign(chapaDefaults(), ST.chapa || {});
    const C = ST.chapa, mats = FT.defaultMaterials();
    const redo = () => { saveST(); renderChapa(); };
    const f = (lbl, k, unit, o = {}) => ui.field(lbl, C[k], unit, (v) => { C[k] = v; redo(); }, Object.assign({ positive: true }, o));
    const r = chapaCalc(C);
    view.innerHTML = '';
    const form = h('div', { class: 'chapa-form' },
      h('h2', null, 'Chapa com furos (olhal / ligação por pino)'),
      h('p', { class: 'note' }, 'Mesmas fórmulas da planilha (Calc Cisalhamento Pino, bloco B). Carga de cálculo F = kg × 9,81 × 1,2 (ψ); σadm = σy/3; τadm = 0,577·σadm.'),
      h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Material da chapa'), ui.select(mats.map((x) => [x.id, x.name]), C.matC, (v) => { C.matC = v; redo(); })),
      h('label', { class: 'field wide2' }, h('span', { class: 'lbl' }, 'Material do pino'), ui.select(mats.map((x) => [x.id, x.name]), C.matP, (v) => { C.matP = v; redo(); })),
      f('Carga', 'kg', 'kg'), f('t – espessura que apoia no pino', 't', 'mm'), f('w – largura da chapa no furo', 'w', 'mm'),
      f('e – centro do furo à borda', 'e', 'mm'), f('d – diâmetro do pino', 'd', 'mm'), f('Folga do furo (dfuro = d + folga)', 'folga', 'mm', { positive: false, min: 0 }),
      f('n – planos de corte do pino', 'n', ''), f('Furos na seção transversal', 'nf', ''), f('Fator de esmagamento (× σadm)', 'fb', ''));
    const res = h('div', { class: 'chapa-res' },
      h('div', { class: 'chapa-draw', html: chapaSVG(C) }),
      h('table', { class: 'grid lim' }, h('tr', null, h('th', null, 'Verificação'), h('th', null, 'Calculado'), h('th', null, 'Admissível'), h('th', null, 'Aprov.'), h('th', null, '')),
        r.checks.map((c) => h('tr', { class: c.ok ? '' : 'badrow' }, h('td', null, h('b', null, c.a), h('small', null, c.f)), h('td', { class: 'n' }, `${fmt(c.v, 4)} MPa`),
          h('td', { class: 'n' }, `${fmt(c.adm, 4)} MPa`, h('small', null, c.al)), h('td', { class: 'n ' + (c.ok ? (c.ratio > 0.9 ? 'warn' : 'ok') : 'bad') }, `${fmt(c.ratio * 100, 3)} %`), h('td', { class: c.ok ? 'ok' : 'bad' }, c.ok ? '✔' : '✘')))),
      h('div', { class: 'summary ' + (r.checks.every((c) => c.ok) && !r.bad ? 'ok' : 'bad') }, h('div', { class: 'big' }, r.checks.every((c) => c.ok) && !r.bad ? '✔ Atende' : '✘ Não atende'),
        h('div', null, `F = ${fmt(C.kg, 5)} × 9,81 × 1,2 = ${fmt(r.F, 5)} N · dfuro = ${fmt(r.dh, 4)} mm`)),
      h('div', { class: 'hand' }, `Conta à mão: τpino = ${fmt(r.F, 5)} / (${C.n} × π × ${fmt(C.d, 4)}²/4) = ${fmt(r.tpin, 4)} · σb = ${fmt(r.F, 5)} / (${fmt(C.d, 4)} × ${fmt(C.t, 4)}) = ${fmt(r.sb, 4)} · σlíq = ${fmt(r.F, 5)} / ((${fmt(C.w, 4)} − ${C.nf}×${fmt(r.dh, 4)}) × ${fmt(C.t, 4)}) = ${fmt(r.sn, 4)} · τrasg = ${fmt(r.F, 5)} / (2 × ${fmt(C.t, 4)} × (${fmt(C.e, 4)} − ${fmt(r.dh, 4)}/2)) = ${fmt(r.tr, 4)} MPa`),
      r.bad ? h('p', { class: 'note bad' }, 'Geometria inválida: a largura líquida ou a borda ficaram ≤ 0.') : null,
      h('p', { class: 'note' }, 'Fórmulas simplificadas da planilha (sem concentração de tensão). Para olhais críticos, confira também a ASME BTH-1 (ligação por pino).'));
    view.appendChild(form); view.appendChild(res);
  }
  FT.chapaCalc = chapaCalc;

  /* ================= navegação entre abas ================= */
  const NAV = [['viga', 'Viga'], ['portico', 'Pórtico'], ['trelica', 'Treliça'], ['perfilL', 'Perfil L'], ['ganchoC', 'Gancho C'], ['chapa', 'Chapa com furos'], ['livre', 'Modelagem livre']];
  function go(id) {
    ST.cur = id; saveST();
    document.querySelectorAll('#flow [data-mod]').forEach((b) => b.classList.toggle('active', b.dataset.mod === id));
    const chapa = id === 'chapa';
    $('#freeView').hidden = chapa; $('#chapaView').hidden = !chapa;
    const modTab = $('.tabs [data-tab="mod"]');
    if (modTab) { modTab.hidden = id === 'livre' || chapa; modTab.textContent = MODS[id] ? 'Parâmetros' : ''; }
    $('#flowInfo').textContent = MODS[id] ? MODS[id].desc : chapa ? 'Olhal / chapa com furo para pino' : 'Desenhe qualquer estrutura (estilo Ftool)';
    if (chapa) { renderChapa(); return; }
    ui.resize && ui.resize();
    if (MODS[id]) { rebuild(true); ui.setMode('M'); }
    else { if (S.tab === 'mod') S.tab = 'props'; ui.renderPanel(); }
  }
  FT.modGo = go;
  const flow = $('#flow');
  flow.innerHTML = '';
  NAV.forEach(([id, t]) => flow.appendChild(h('button', { 'data-mod': id, onclick: () => go(id) }, t)));
  flow.appendChild(h('span', { class: 'flow-info', id: 'flowInfo' }));
  FT.modDefs = MODS; FT.modParams = params;
  // primeira vez: unidades da planilha (mm e kgf)
  if (!ST.unitsInit) { U.set('mm', 'kgf'); ST.unitsInit = true; saveST(); }
  go(ST.cur || 'viga');
})();
