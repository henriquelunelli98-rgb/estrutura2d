/* Estrutura 2D — assistente: lógica (modelos-base por atividade, candidatos, comparação).
   Sem DOM: pode ser testado em Node. Unidades internas: N, mm, MPa (como o resto do programa). */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const EPS = 0.5; // mm

  /* ---------------- atividades ---------------- */
  FT.wizTemplates = {
    simple: {
      title: 'Viga biapoiada', icon: 'simple',
      desc: 'Viga com apoios e forças onde você quiser (padrão: apoiada nas duas pontas). Caso típico de viga de piso, travessa, suporte de equipamento.',
      geo: ['L', 'sups'], loads: ['dist', 'point'],
    },
    overhang: {
      title: 'Viga com balanços', icon: 'overhang',
      desc: 'Viga biapoiada cujas extremidades passam dos apoios (balanços). Você define quanto sobra em cada lado.',
      geo: ['L', 'sups'], loads: ['dist', 'point'],
    },
    cant: {
      title: 'Viga em balanço', icon: 'cant',
      desc: 'Viga engastada numa extremidade e livre na outra: braço, lança, suporte em console.',
      geo: ['L', 'sups'], loads: ['dist', 'point'],
    },
    lift: {
      title: 'Viga de içamento (gancho no centro de gravidade)', icon: 'lift',
      desc: 'Viga içada por um gancho posicionado automaticamente no centro de gravidade das cargas penduradas nela (olhais, correntes, cintas).',
      geo: ['L'], loads: ['point'],
    },
    chook: {
      title: 'Gancho C (perfil em L invertido)', icon: 'chook',
      desc: 'Gancho em C para bobinas, tubos e chapas: braço inferior (garfo) que carrega a peça, coluna vertical e braço superior com o olhal de içamento, de preferência no centro de gravidade.',
      geo: ['Lb', 'H', 'Lt', 'hook'], loads: ['dist', 'point'],
    },
    lhook: {
      title: 'L invertido (coluna + braço superior do gancho C)', icon: 'lhook',
      desc: 'Só a parte vertical e o tubo superior do gancho C. O garfo não é modelado: o peso da peça entra na base da coluna como força F e momento F·e (e = distância do CG da peça ao eixo da coluna).',
      geo: ['H', 'Lt', 'hook'], loads: ['point'],
    },
    column: {
      title: 'Coluna ou escora', icon: 'column',
      desc: 'Barra vertical comprimida, com carga lateral opcional. A flambagem costuma governar a escolha do perfil.',
      geo: ['H', 'base', 'top'], loads: ['axial', 'lateral', 'moment'],
    },
    portal: {
      title: 'Pórtico simples', icon: 'portal',
      desc: 'Dois pilares e uma viga superior. Cargas verticais na viga e força horizontal (vento, frenagem) no topo.',
      geo: ['L', 'H', 'base'], loads: ['dist', 'point', 'lateral'],
    },
    free: {
      title: 'Modelo livre (desenho da aba Modelagem livre)', icon: 'free',
      desc: 'Use a estrutura que você desenhou na aba Modelagem livre (geometria, apoios e cargas). O assistente só compara perfis e materiais para ela.',
      geo: [], loads: [],
    },
  };

  FT.wizLoadKinds = {
    dist: { label: 'Carga distribuída', unit: 'q', hint: 'para baixo, ao longo do trecho' },
    point: { label: 'Força concentrada', unit: 'F', hint: 'posição e sentido à sua escolha' },
    axial: { label: 'Carga axial no topo (compressão)', unit: 'F', hint: 'para baixo, no topo da coluna' },
    lateral: { label: 'Carga horizontal', unit: 'F', hint: 'para a direita, no topo' },
    moment: { label: 'Momento no topo', unit: 'M', hint: 'anti-horário positivo' },
  };

  /* ---------------- famílias de perfis ---------------- */
  FT.wizFamilies = {
    TR: { label: 'Tubo retangular', open: false },
    TQ: { label: 'Tubo quadrado', open: false },
    TRD: { label: 'Tubo redondo', open: false },
    W: { label: 'Perfil I/H laminado (W, HP, H)', open: true },
    I: { label: 'Perfil I padrão americano', open: true },
    U: { label: 'Perfil U', open: true },
    L: { label: 'Cantoneira L', open: true },
    BR: { label: 'Barra redonda maciça', open: false },
    CH: { label: 'Chapa cortada (seção retangular t × h)', open: false },
    CHP: { label: 'Chapa com altura por parte (garfo / coluna / braço)', open: false, auto: true },
    CUS: { label: 'Seções personalizadas', open: false },
  };

  const ROUND_D = [21.3, 26.9, 33.7, 42.4, 48.3, 60.3, 76.1, 88.9, 101.6, 114.3, 141.3, 168.3, 219.1, 273.1, 323.9];
  const ROUND_T = [2, 2.6, 3, 3.2, 4, 4.8, 5.6, 6.3, 8, 10, 12.5];
  const BAR_D = [10, 12.5, 16, 20, 25, 32, 40, 50, 63.5, 75, 100];

  FT.wizDefaults = function () {
    const mats = {};
    FT.defaultMaterials().forEach((m, i) => (mats[m.id] = i < 3));
    return {
      v: 2, step: 1, maxStep: 1, done: {},
      act: null,
      geo: { L: 6000, a: 1000, b: 1000, H: 3000, base: 'fix', top: 'free', Lb: 1000, Lt: 700, hookMode: 'auto', xh: 350, ri: 60 },
      loads: [],
      nextLoad: 1,
      crit: { FS: 3, tauF: 0.577, deflN: 800, usePsi: true, psi: 1.2, selfWeight: false, bthCat: 'B', gammaF: 1.4, Qloc: 1, blfMin: 3 },
      cand: {
        fams: { TR: true, TQ: true, TRD: true, W: true, I: false, U: false, L: false, BR: false, CH: false, CUS: true },
        // chapas: espessuras comerciais (mm), nº de chapas lado a lado (unidas), alturas a testar (mm)
        plate: { t: [6.35, 8, 9.5, 12.7, 16, 19.05, 22.2, 25.4, 31.75, 38.1, 44.45, 50.8], n: 1, hMin: 50, hMax: 400, hStep: 10, perPart: true },
        mats, price: {}, hMax: 0, massMax: 0, maxUtil: 100,
        custom: [], customMats: [],
      },
      obj: 'mass',
      chosen: null,
    };
  };

  /* Mescla um estado salvo com os padrões (aceita arquivos antigos). */
  FT.wizNormalize = function (w) {
    const d = FT.wizDefaults();
    if (!w || typeof w !== 'object') return d;
    const o = Object.assign(d, w);
    o.geo = Object.assign(d.geo, w.geo || {});
    o.crit = Object.assign(d.crit, w.crit || {});
    o.cand = Object.assign(d.cand, w.cand || {});
    o.geo.sups = Array.isArray(w.geo && w.geo.sups) ? w.geo.sups : null;
    o.cand.fams = Object.assign(FT.wizDefaults().cand.fams, (w.cand && w.cand.fams) || {});
    o.cand.mats = Object.assign({}, (w.cand && w.cand.mats) || d.cand.mats);
    o.cand.plate = Object.assign(FT.wizDefaults().cand.plate, (w.cand && w.cand.plate) || {});
    o.cand.custom = (w.cand && w.cand.custom) || [];
    o.cand.customMats = (w.cand && w.cand.customMats) || [];
    o.cand.price = (w.cand && w.cand.price) || {};
    o.loads = Array.isArray(w.loads) ? w.loads : [];
    o.done = w.done || {};
    if (!(w.v >= 2)) {
      // estado salvo antes de 29/11/2026 (padrão sem ψ e com peso próprio): volta ao padrão da planilha
      o.crit.usePsi = true; o.crit.selfWeight = false; o.v = 2;
      for (const k of [4, 5, 6, 7]) delete o.done[k];
      o.chosen = null;
      if (o.maxStep > 4) o.maxStep = 4;
      if (o.step > 4) o.step = 4;
    }
    return o;
  };

  /* ---------------- modelo-base a partir da atividade ---------------- */
  function baseModel(W) {
    const m = FT.newModel();
    m.name = (FT.wizTemplates[W.act] || {}).title || 'Modelo';
    const c = W.crit;
    Object.assign(m.settings, {
      FS: c.FS, tauF: c.tauF, deflN: c.deflN, usePsi: !!c.usePsi, psi: c.psi, selfWeight: !!c.selfWeight, critVer: 2,
      bthCat: c.bthCat, gammaF: c.gammaF, Qloc: c.Qloc, ec3Curve: 'auto', blfMin: c.blfMin,
      units: { L: FT.units.cur.L, F: FT.units.cur.F },
    });
    m.materials = FT.defaultMaterials().concat(W.cand.customMats || []);
    return m;
  }
  const addNode = (m, x, y) => { const n = { id: m.nextNode++, x, y, sup: {}, loads: {} }; m.nodes.push(n); return n; };
  const addBar = (m, a, b) => {
    const r = { id: m.nextBar++, n1: a.id, n2: b.id, mat: m.defaults.mat, sec: m.defaults.sec, hingeI: false, hingeJ: false, dists: [], pts: [] };
    m.bars.push(r); return r;
  };
  const PIN = () => ({ ux: true, uy: true }), ROL = () => ({ uy: true }), FIX = () => ({ ux: true, uy: true, rz: true });

  /* Tipos de apoio que o usuário escolhe no assistente (pontos fixos da viga). */
  const SUP_TYPES = {
    pin: { label: 'Articulado fixo (segura X e Y, deixa girar)', sup: PIN },
    roller: { label: 'Rolete / móvel (segura só Y)', sup: ROL },
    fix: { label: 'Engaste (segura X, Y e o giro)', sup: FIX },
  };
  FT.wizSupTypes = SUP_TYPES;
  /* Apoios da viga: os escolhidos pelo usuário ou o padrão da atividade. */
  FT.wizSupsDefault = function (W) {
    const g = W.geo, L = g.L;
    if (W.act === 'overhang') return [{ x: g.a, t: 'pin' }, { x: L - g.b, t: 'roller' }];
    if (W.act === 'cant') return [{ x: 0, t: 'fix' }];
    return [{ x: 0, t: 'pin' }, { x: L, t: 'roller' }];
  };
  FT.wizSups = function (W) { return Array.isArray(W.geo.sups) && W.geo.sups.length ? W.geo.sups : FT.wizSupsDefault(W); };
  /* Gancho C: posição do olhal (x a partir do eixo da coluna). Automático = centro de gravidade da peça
     (+ peso próprio do gancho, se incluído), para o gancho ficar nivelado; ou posição fixa escolhida. */
  FT.wizHookX = function (W, massPerM) {
    const g = W.geo;
    if (g.hookMode === 'fixed') return g.xh;
    let tot = 0, mom = 0;
    for (const l of W.loads) {
      if (!(l.v > 0)) continue;
      if (l.kind === 'point') { tot += l.v; mom += l.v * l.x1; }
      if (l.kind === 'dist') { const w = l.v * Math.max(0, l.x2 - l.x1); tot += w; mom += (w * (l.x1 + l.x2)) / 2; }
    }
    const Lb = W.act === 'lhook' ? 0 : g.Lb; // no L invertido o garfo não é modelado
    // massPerM: kg/m (mesma seção) ou { fork, col, top } em kg/m (seção diferente por parte)
    const mp = typeof massPerM === 'object' && massPerM ? massPerM : { fork: massPerM, col: massPerM, top: massPerM };
    if (W.crit.selfWeight && (mp.fork > 0 || mp.col > 0 || mp.top > 0)) {
      const q = (k) => ((mp[k] || 0) / 1000) * FT.units.G; // N/mm
      tot += q('fork') * Lb + q('col') * g.H + q('top') * g.Lt;
      mom += (q('fork') * Lb * Lb) / 2 + (q('top') * g.Lt * g.Lt) / 2; // coluna em x = 0
    }
    return tot > 0 ? mom / tot : (Lb || g.Lt) / 2;
  };
  /* Sentido das forças concentradas: componentes (fx, fy) em N. Ângulo a partir do eixo X, anti-horário. */
  FT.wizLoadDirs = { down: ['↓ Para baixo', 270], up: ['↑ Para cima', 90], right: ['→ Para a direita', 0], left: ['← Para a esquerda', 180], ang: ['∠ Outro ângulo', null] };
  FT.wizLoadVec = function (l) {
    const d = l.dir || 'down';
    const deg = d === 'ang' ? (Number.isFinite(l.ang) ? l.ang : 270) : FT.wizLoadDirs[d] ? FT.wizLoadDirs[d][1] : 270;
    const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    return [Math.abs(c) < 1e-12 ? 0 : l.v * c, Math.abs(s) < 1e-12 ? 0 : l.v * s];
  };

  function breakpoints(L, list) {
    const xs = [0, L].concat(list.filter((v) => Number.isFinite(v)));
    xs.sort((a, b) => a - b);
    const out = [];
    for (const x of xs) if (x >= -EPS && x <= L + EPS && (!out.length || x - out[out.length - 1] > EPS)) out.push(Math.min(Math.max(x, 0), L));
    return out;
  }

  /* Cria uma linha horizontal de barras entre os pontos xs (altura y); aplica cargas pontuais/distribuídas. */
  function buildLine(m, y, L, loads, extraXs, x0 = 0) {
    const pts = loads.filter((l) => l.kind === 'point');
    const dis = loads.filter((l) => l.kind === 'dist');
    const xs = breakpoints(L, [].concat(extraXs || [], pts.map((l) => l.x1), dis.map((l) => l.x1), dis.map((l) => l.x2)));
    const nodes = xs.map((x) => addNode(m, x0 + x, y));
    const at = (x) => nodes[xs.findIndex((q) => Math.abs(q - x) <= EPS)];
    for (const l of pts) { const n = at(l.x1); if (n) { const [fx, fy] = FT.wizLoadVec(l); n.loads.fx = (n.loads.fx || 0) + fx; n.loads.fy = (n.loads.fy || 0) + fy; } }
    const bars = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      const b = addBar(m, nodes[i], nodes[i + 1]);
      for (const l of dis) {
        if (l.x1 <= xs[i] + EPS && l.x2 >= xs[i + 1] - EPS) b.dists.push({ sys: 'G', qx1: 0, qy1: -l.v, qx2: 0, qy2: -l.v });
      }
      bars.push(b);
    }
    return { nodes, bars, xs, at };
  }

  /* Constrói o modelo da atividade. `freeModel` é o modelo atual da aba livre (para act === 'free'). */
  FT.wizBuild = function (W, freeModel, o) {
    o = o || {};
    if (W.act === 'free') {
      const m = clone(freeModel);
      m.settings = Object.assign(m.settings || {}, {
        FS: W.crit.FS, tauF: W.crit.tauF, deflN: W.crit.deflN, usePsi: !!W.crit.usePsi, psi: W.crit.psi, selfWeight: !!W.crit.selfWeight, critVer: 2,
        bthCat: W.crit.bthCat, gammaF: W.crit.gammaF, Qloc: W.crit.Qloc, blfMin: W.crit.blfMin,
      });
      m.materials = FT.defaultMaterials().concat(W.cand.customMats || []);
      return m;
    }
    const m = baseModel(W);
    const g = W.geo, L = g.L;
    const loads = W.loads;
    switch (W.act) {
      case 'simple': case 'overhang': case 'cant': {
        // apoios nas posições escolhidas na etapa 2 (ou o padrão da atividade)
        const sups = FT.wizSups(W).filter((q) => q.x >= -EPS && q.x <= L + EPS);
        const r = buildLine(m, 0, L, loads, sups.map((q) => Math.min(Math.max(q.x, 0), L)));
        for (const q of sups) { const n = r.at(Math.min(Math.max(q.x, 0), L)); if (n) n.sup = (SUP_TYPES[q.t] || SUP_TYPES.pin).sup(); }
        break;
      }
      case 'lift': {
        loads.forEach((l) => { if (l.kind === 'point') l.dir = 'down'; }); // gancho no CG: cargas penduradas são verticais
        const pts = loads.filter((l) => l.kind === 'point');
        let tot = pts.reduce((s, l) => s + l.v, 0);
        let mom = pts.reduce((s, l) => s + l.v * l.x1, 0);
        if (W.crit.selfWeight && o.massPerM > 0) { // peso da própria viga (uniforme) age no meio do comprimento
          const wb = o.massPerM * (L / 1000) * FT.units.G;
          tot += wb; mom += wb * (L / 2);
        }
        const xcg = tot > 0 ? mom / tot : L / 2;
        const r = buildLine(m, 0, L, loads, [xcg]);
        r.at(xcg).sup = FIX(); // gancho; com as cargas equilibradas o momento de reação é ~0
        m._hookX = xcg;
        break;
      }
      case 'chook': {
        // Gancho C: braço inferior (garfo) em y = 0, de x = 0 (eixo da coluna) a Lb; coluna de 0 a H; braço superior de 0 a Lt.
        const Lb = g.Lb, H = g.H, Lt = g.Lt;
        loads.forEach((l) => { if (l.kind === 'point') l.dir = 'down'; }); // peça pendurada: cargas verticais
        const xh = FT.wizHookX(W, o.massParts || o.massPerM);
        const bot = buildLine(m, 0, Lb, loads);
        const top = buildLine(m, H, Lt, [], [Math.min(Math.max(xh, 0), Lt)]);
        bot.bars.forEach((b) => (b.part = 'fork')); top.bars.forEach((b) => (b.part = 'top'));
        addBar(m, bot.nodes[0], top.nodes[0]).part = 'col'; // coluna
        top.at(Math.min(Math.max(xh, 0), Lt)).sup = FIX(); // olhal de içamento; nivelado = momento de reação ≈ 0
        m._hookX = xh; m._hookRef = 'do eixo da coluna';
        m.corners = [{ node: bot.nodes[0].id, name: 'inferior (garfo–coluna)' }, { node: top.nodes[0].id, name: 'superior (coluna–braço)' }];
        m.cornerR = g.ri;
        break;
      }
      case 'lhook': {
        // L invertido: coluna de (0,0) a (0,H) + braço superior de 0 a Lt. A peça (no garfo, não modelado) chega na
        // base da coluna como força vertical F e momento F·e, com e = distância do CG da peça ao eixo da coluna.
        const H = g.H, Lt = g.Lt;
        const xh = FT.wizHookX(W, o.massParts || o.massPerM);
        const base = addNode(m, 0, 0);
        const top = buildLine(m, H, Lt, [], [Math.min(Math.max(xh, 0), Lt)]);
        top.bars.forEach((b) => (b.part = 'top'));
        addBar(m, base, top.nodes[0]).part = 'col'; // coluna
        for (const l of loads) {
          if (l.kind !== 'point' || !(l.v > 0)) continue;
          l.dir = 'down';
          base.loads.fy = (base.loads.fy || 0) - l.v;
          base.loads.mz = (base.loads.mz || 0) - l.v * l.x1; // carga à direita da coluna gira no sentido horário
        }
        top.at(Math.min(Math.max(xh, 0), Lt)).sup = FIX();
        m._hookX = xh; m._hookRef = 'do eixo da coluna';
        // canto inferior = ligação da coluna com o garfo (não modelado), onde chegam F e F·e
        m.corners = [{ node: base.id, name: 'inferior (coluna–garfo)' }, { node: top.nodes[0].id, name: 'superior (coluna–braço)' }];
        m.cornerR = g.ri;
        break;
      }
      case 'column': {
        const H = g.H;
        const a = addNode(m, 0, 0), b = addNode(m, 0, H);
        const bar = addBar(m, a, b);
        a.sup = g.base === 'pin' ? PIN() : FIX();
        if (g.top === 'guided') b.sup = { ux: true };
        for (const l of loads) {
          if (l.kind === 'axial') b.loads.fy = (b.loads.fy || 0) - l.v;
          if (l.kind === 'lateral') b.loads.fx = (b.loads.fx || 0) + l.v;
          if (l.kind === 'moment') b.loads.mz = (b.loads.mz || 0) + l.v;
        }
        const fixed = g.base !== 'pin';
        const cond = g.top === 'free' ? 'e' : fixed ? 'b' : 'd';
        bar.buck = { cond };
        break;
      }
      case 'portal': {
        const H = g.H;
        const top = buildLine(m, H, L, loads.filter((l) => l.kind === 'point' || l.kind === 'dist'));
        const B = top.nodes[0], C = top.nodes[top.nodes.length - 1];
        const A = addNode(m, 0, 0), D = addNode(m, L, 0);
        addBar(m, A, B); addBar(m, D, C);
        A.sup = g.base === 'pin' ? PIN() : FIX(); D.sup = g.base === 'pin' ? PIN() : FIX();
        for (const l of loads) if (l.kind === 'lateral') B.loads.fx = (B.loads.fx || 0) + l.v;
        break;
      }
      default: throw new Error('Atividade desconhecida');
    }
    return m;
  };

  /* ---------------- validação de cada etapa ---------------- */
  FT.wizValidate = function (W, step, freeModel) {
    const p = [];
    const pos = (v) => Number.isFinite(v) && v > 0;
    const g = W.geo;
    const free = W.act === 'free';
    if (step === 1) { if (!W.act) p.push('Escolha o tipo de atividade para continuar.'); }
    if (step === 2) {
      if (free) {
        if (!freeModel || !freeModel.bars.length) p.push('O modelo livre está vazio. Desenhe a estrutura na aba Modelagem livre.');
        else if (!freeModel.nodes.some((n) => n.sup && (n.sup.ux || n.sup.uy || n.sup.rz || n.sup.kx || n.sup.ky))) p.push('O modelo livre não tem nenhum apoio.');
      } else if (W.act) {
        const keys = FT.wizTemplates[W.act].geo;
        if (keys.includes('L') && !pos(g.L)) p.push('Informe um vão/largura maior que zero.');
        if (keys.includes('H') && !pos(g.H)) p.push('Informe uma altura maior que zero.');
        if (keys.includes('sups') && pos(g.L)) {
          const sups = FT.wizSups(W);
          if (!sups.length) p.push('Defina pelo menos um apoio.');
          sups.forEach((q, i) => { if (!(q.x >= 0 && q.x <= g.L + EPS)) p.push(`Apoio ${i + 1}: posição fora da viga (0 a ${FT.fmt(FT.units.len(g.L), 4)} ${FT.units.uL}).`); });
          const xs = sups.map((q) => q.x).sort((a, b) => a - b);
          for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] <= EPS) { p.push('Há dois apoios na mesma posição.'); break; }
          const holdX = sups.some((q) => q.t === 'pin' || q.t === 'fix'), hasFix = sups.some((q) => q.t === 'fix');
          if (sups.length && !holdX) p.push('Nenhum apoio segura a direção X (horizontal): use pelo menos um articulado fixo ou um engaste.');
          else if (sups.length && !hasFix && sups.length < 2) p.push('Um único apoio articulado deixa a viga girar: use um engaste ou pelo menos dois apoios.');
        }
        if (W.act === 'chook' || W.act === 'lhook') {
          if (W.act === 'chook' && !pos(g.Lb)) p.push('Informe o comprimento do braço inferior (garfo).');
          if (!pos(g.Lt)) p.push('Informe o comprimento do braço superior.');
          if (g.hookMode === 'fixed' && !(g.xh >= 0 && g.xh <= g.Lt)) p.push('O olhal precisa ficar sobre o braço superior (0 até o comprimento do braço superior).');
        }
        if (W.act === 'column' && g.base === 'pin' && g.top === 'free') p.push('Base rotulada com topo livre é um mecanismo (instável). Engaste a base ou trave o topo lateralmente.');
      }
    }
    if (step === 3) {
      if (free) {
        const n = freeModel ? freeModel.nodes.filter((q) => q.loads && (q.loads.fx || q.loads.fy || q.loads.mz)).length + freeModel.bars.reduce((s, b) => s + (b.dists || []).length + (b.pts || []).length, 0) : 0;
        if (!n && !W.crit.selfWeight) p.push('O modelo livre não tem cargas. Adicione cargas na aba Modelagem livre ou inclua o peso próprio.');
      } else if (W.act) {
        const kinds = FT.wizTemplates[W.act].loads;
        const mine = W.loads.filter((l) => kinds.includes(l.kind));
        if (!mine.length) p.push('Adicione pelo menos uma carga.');
        for (const l of mine) {
          const nm = FT.wizLoadKinds[l.kind].label;
          if (!(Number.isFinite(l.v) && l.v !== 0) || (l.kind !== 'moment' && l.kind !== 'lateral' && l.v < 0)) p.push(`${nm}: informe um valor válido${l.kind === 'lateral' || l.kind === 'moment' ? ' (diferente de zero)' : ' maior que zero'}.`);
          const Lb = W.act === 'column' ? g.H : W.act === 'chook' ? g.Lb : W.act === 'lhook' ? Infinity : g.L;
          if (l.kind === 'point' && l.dir === 'ang' && !Number.isFinite(l.ang)) p.push(`${nm}: informe o ângulo.`);
          if (l.kind === 'point' && !(l.x1 >= 0 && l.x1 <= Lb)) p.push(`${nm}: posição fora da viga (0 a ${FT.fmt(FT.units.len(Lb), 4)} ${FT.units.uL}).`);
          if (l.kind === 'dist' && !(l.x1 >= 0 && l.x2 <= Lb + EPS && l.x2 > l.x1 + EPS)) p.push(`${nm}: trecho inválido (início menor que o fim, dentro da viga).`);
        }
        if (W.act === 'lift' && mine.length && mine.reduce((s, l) => s + l.v, 0) <= 0) p.push('Informe as cargas penduradas na viga.');
        if ((W.act === 'chook' || W.act === 'lhook') && g.hookMode !== 'fixed' && mine.length) {
          const xh = FT.wizHookX(W, 0);
          if (xh > g.Lt + EPS) p.push(`O centro de gravidade da carga fica a ${FT.fmt(FT.units.len(xh), 4)} ${FT.units.uL} da coluna, além do braço superior (${FT.fmt(FT.units.len(g.Lt), 4)} ${FT.units.uL}): aumente o braço superior ou aproxime a carga da coluna.`);
        }
      }
    }
    if (step === 4) {
      const c = W.crit;
      if (!pos(c.FS)) p.push('Fator de segurança inválido.');
      if (!pos(c.tauF)) p.push('Relação τadm/σadm inválida.');
      if (!pos(c.deflN)) p.push('Limite de flecha inválido.');
      if (c.usePsi && !pos(c.psi)) p.push('Fator dinâmico ψ inválido.');
      if (!pos(c.gammaF) || !pos(c.Qloc) || !pos(c.blfMin)) p.push('Confira γf, Q e BLF mínimo.');
    }
    if (step === 5) {
      if (!FT.wizSelectedMats(W).length) p.push('Marque pelo menos um material.');
      if (!FT.wizCandidates(W).length) p.push('Nenhum perfil atende às famílias e filtros marcados. Libere mais famílias ou aumente os limites.');
    }
    if (step === 6) { if (!W.chosen) p.push('Escolha o perfil e o material a adotar na tabela de comparação.'); }
    return p;
  };

  /* ---------------- candidatos ---------------- */
  FT.wizSelectedMats = function (W) {
    const all = FT.defaultMaterials().concat(W.cand.customMats || []);
    return all.filter((m) => W.cand.mats[m.id]);
  };

  function famOfCatalog(p) {
    if (p.fam === 'W' || p.fam === 'HP' || p.fam === 'H') return 'W';
    return p.fam; // I, U, L, TQ, TR
  }

  /* Lista de seções a testar (já filtrada por família, altura e massa). */
  FT.wizCandidates = function (W) {
    const out = [];
    const f = W.cand.fams;
    const push = (fam, name, sec) => {
      const sp = FT.sectionProps(sec);
      if (!sp.ok) return;
      out.push({ key: fam + '|' + name, fam, name, sec, h: sp.h || 0, massPerM: sp.mass, A: sp.A, open: !!FT.wizFamilies[fam].open });
    };
    for (const p of FT.perfis || []) {
      const fam = famOfCatalog(p);
      if (!f[fam] || !FT.wizFamilies[fam]) continue;
      push(fam, p.name, { id: 'c1', name: p.name, type: 'catalog', perfil: p.name, dims: {} });
    }
    if (f.TRD) for (const D of ROUND_D) for (const t of ROUND_T) {
      if (t > D / 4 || D / t > 120) continue;
      const name = `Tubo Ø${String(D).replace('.', ',')}×${String(t).replace('.', ',')}`;
      push('TRD', name, { id: 'c1', name, type: 'tubeRound', dims: { D, t } });
    }
    if (f.BR) for (const d of BAR_D) {
      const name = `Barra Ø${String(d).replace('.', ',')}`;
      push('BR', name, { id: 'c1', name, type: 'round', dims: { d } });
    }
    if (f.CH) {
      const pl = W.cand.plate || {}, n = Math.max(1, Math.round(pl.n || 1));
      const step = pl.hStep > 0 ? pl.hStep : 10, h0 = pl.hMin > 0 ? pl.hMin : step, h1 = pl.hMax > h0 ? pl.hMax : h0;
      for (const t of (pl.t || []).filter((v) => v > 0)) {
        for (let hh = h0; hh <= h1 + 1e-9; hh += step) {
          if (hh <= n * t) continue; // a altura (no plano do gancho) precisa ser maior que a espessura
          const tt = String(+t.toFixed(2)).replace('.', ',');
          const name = `${n > 1 ? n + '× ' : ''}Chapa ${tt} × ${+hh.toFixed(1)}`;
          push('CH', name, { id: 'c1', name, type: 'rect', dims: { h: +hh.toFixed(3), b: n * t }, plate: { t, n } });
        }
      }
    }
    if (f.CUS) for (const c of W.cand.custom || []) push('CUS', c.name, { id: 'c1', name: c.name, type: c.type, dims: c.dims });
    const hMax = W.cand.hMax, mMax = W.cand.massMax;
    return out.filter((c) => (!(hMax > 0) || !c.h || c.h <= hMax) && (!(mMax > 0) || c.massPerM <= mMax));
  };

  /* ---------------- avaliação ---------------- */
  function applyCand(model, cand, mat) {
    if (!model.materials.find((m) => m.id === mat.id)) model.materials.push(mat);
    if (cand.parts) {
      // seção diferente por parte do gancho (garfo / coluna / braço superior)
      const ids = { fork: 'c1', col: 'c2', top: 'c3' }, names = { fork: 'garfo', col: 'coluna', top: 'braço superior' };
      model.sections = Object.keys(ids).filter((p) => cand.parts[p]).map((p) => Object.assign({}, cand.parts[p], { id: ids[p], name: `${cand.parts[p].name || 'Chapa'} (${names[p]})` }));
      for (const b of model.bars) { b.sec = cand.parts[b.part] ? ids[b.part] : model.sections[0].id; b.mat = mat.id; }
      model.defaults = Object.assign(model.defaults || {}, { sec: model.sections[0].id, mat: mat.id });
      return;
    }
    model.sections = [Object.assign({}, cand.sec, { id: 'c1' })];
    for (const b of model.bars) { b.sec = 'c1'; b.mat = mat.id; }
    model.defaults = Object.assign(model.defaults || {}, { sec: 'c1', mat: mat.id });
  }
  FT.wizApply = applyCand;

  /* Esbeltez local das chapas (AISC 360, Tab. B4.1: limite λr). Retorna razão λ/λr (>1 = chapa esbelta).
     Usa limites de compressão quando a barra tem compressão relevante e de flexão nos demais casos. */
  function localCheck(cand, mat, comp) {
    const sec = cand.sec, E = mat.E, fy = mat.fy, s = Math.sqrt(E / fy);
    let worst = 0, what = '';
    const take = (lam, lim, label) => {
      if (!(lam > 0) || !(lim > 0)) return;
      const r = lam / lim;
      if (r > worst) { worst = r; what = label; }
    };
    const rectTube = (H, B, t) => {
      take((B - 3 * t) / t, 1.4 * s, 'mesa do tubo');
      take((H - 3 * t) / t, comp ? 1.4 * s : 5.7 * s, 'alma do tubo');
    };
    const iSec = (h, b, tf, tw) => {
      take(b / (2 * tf), comp ? 0.56 * s : 1.0 * s, 'mesa do perfil');
      take((h - 2 * tf) / tw, comp ? 1.49 * s : 5.7 * s, 'alma do perfil');
    };
    if (sec.type === 'catalog') {
      const p = FT.perfil(sec.perfil);
      if (p && p.h > 0 && p.bf > 0 && p.tw > 0) {
        if (p.fam === 'TQ' || p.fam === 'TR') rectTube(p.h, p.bf, p.tw);
        else if (p.tf > 0 && (p.fam === 'W' || p.fam === 'HP' || p.fam === 'H' || p.fam === 'I')) iSec(p.h, p.bf, p.tf, p.tw);
      }
    } else if (sec.type === 'tubeRound') {
      take(sec.dims.D / sec.dims.t, comp ? (0.11 * E) / fy : (0.31 * E) / fy, 'parede do tubo');
    } else if (sec.type === 'tubeRect') rectTube(sec.dims.H, sec.dims.B, sec.dims.t);
    else if (sec.type === 'I') iSec(sec.dims.h, sec.dims.b, sec.dims.tf, sec.dims.tw);
    return { r: worst, what };
  }

  function metrics(model, res, cand, mat, maxUtil) {
    let u = 0, uB = 0, uD = 0, uA = 0, defl = 0, dAdm = Infinity, mass = 0, comp = false;
    for (const e of res.els) {
      u = Math.max(u, e.max.util); uB = Math.max(uB, e.max.utilBuck || 0);
      uD = Math.max(uD, e.max.utilDefl || 0); uA = Math.max(uA, e.max.utilAll);
      defl = Math.max(defl, e.max.defl || 0); dAdm = Math.min(dAdm, e.max.dispAdm || Infinity);
      mass += (e.L / 1000) * e.sp.mass;
      if (-e.max.Nmin > 1e-6 * (1 + Math.abs(e.max.Nmax))) comp = true;
    }
    // chapa / barra retangular: flambagem lateral (AISC F11) reduz a tensão de flexão admissível em chapas altas e finas
    let uL = 0, ltbRed = false;
    const FSm = (model.settings && model.settings.FS) || 3;
    for (const e of res.els) { const p = FT.plateLTB && FT.plateLTB(e, FSm); if (p && p.ratio > uL) { uL = p.ratio; ltbRed = p.reduced; } }
    // cantos curvos do gancho (Winkler-Bach); canto sem fórmula (L, U) ou raio 0 = não verificado (não reprova, avisa)
    let uC = 0;
    const corners = FT.cornerChecks ? FT.cornerChecks(res, model) : [];
    for (const c of corners) if (c.ratio > uC) uC = c.ratio;
    const uAll = Math.max(uA, uD, uL, uC);
    const loc = localCheck(cand, mat, comp);
    let govern = uC >= Math.max(uA, uD, uL) && uC > 0 ? 'canto curvo' : uD >= uA && uD >= uL ? 'flecha' : uL > uA && ltbRed ? 'flambagem lateral (chapa)' : uB >= u && uB > 0 ? 'flambagem' : 'tensão';
    const lim = (maxUtil > 0 ? maxUtil : 100) / 100;
    if (loc.r > 1 && loc.r > uAll) govern = 'esbeltez local';
    return {
      key: cand.key + '|' + mat.id, fy: mat.fy, candKey: cand.key, fam: cand.fam, name: cand.name, matId: mat.id, matName: mat.name,
      util: u, utilBuck: uB, utilDefl: uD, utilAll: uAll, defl, deflAdm: dAdm, mass, h: cand.h, open: cand.open, comp,
      utilLocal: loc.r, localWhat: loc.what, utilLtb: uL, utilCorner: uC, cornerUnchecked: corners.some((c) => c.sharp || c.unsupported),
      ok: uAll <= lim && loc.r <= 1, govern,
    };
  }

  FT.wizEvaluate = function (model, cand, mat, maxUtil) {
    const m = model;
    applyCand(m, cand, mat);
    let res;
    try { res = FT.solve(m); } catch (e) { return { error: e.message }; }
    if (!res.ok) return { error: res.error || 'Falha no cálculo.' };
    return { res, m: metrics(m, res, cand, mat, maxUtil) };
  };

  /* Critério de ordenação (menor é melhor). */
  FT.wizScore = function (r, W) {
    switch (W.obj) {
      case 'util': return r.utilAll;
      case 'defl': return r.defl;
      case 'h': return r.h || 1e9;
      case 'cost': { const p = W.cand.price[r.matId]; return r.mass * (p > 0 ? p : 1); }
      default: return r.mass;
    }
  };
  FT.wizSort = function (arr, W) {
    return arr.slice().sort((a, b) => FT.wizScore(a, W) - FT.wizScore(b, W) || a.mass - b.mass || (a.fy - b.fy) || a.utilAll - b.utilAll);
  };

  /* Resumo: melhor por família e por material (entre os que passam). */
  FT.wizSummaries = function (results, W) {
    const best = (keyFn) => {
      const groups = new Map();
      for (const r of results) {
        const k = keyFn(r);
        if (!groups.has(k)) groups.set(k, { key: k, pass: [], total: 0 });
        const g = groups.get(k); g.total++; if (r.ok) g.pass.push(r);
      }
      return [...groups.values()].map((g) => ({ key: g.key, total: g.total, nPass: g.pass.length, best: g.pass.length ? FT.wizSort(g.pass, W)[0] : null }))
        .sort((a, b) => (a.best ? FT.wizScore(a.best, W) : Infinity) - (b.best ? FT.wizScore(b.best, W) : Infinity));
    };
    return { byFam: best((r) => r.fam), byMat: best((r) => r.matName) };
  };

  /* Executa a comparação completa. Assíncrono em blocos para não travar a tela. */
  FT.wizRun = async function (W, base, onProgress, freeModelRef) {
    const cands = FT.wizCandidates(W), mats = FT.wizSelectedMats(W);
    if (!cands.length || !mats.length) return { error: 'Sem candidatos.' };
    const perCand = (W.act === 'lift' || ((W.act === 'chook' || W.act === 'lhook') && W.geo.hookMode !== 'fixed')) && W.crit.selfWeight; // gancho no CG depende do peso do perfil
    const modelFor = (c) => (perCand ? FT.wizBuild(W, freeModelRef, { massPerM: c.massPerM, massParts: c.massParts }) : clone(base));
    const m = clone(base);
    const extraCands = [];
    // teste de estabilidade da estrutura com o primeiro candidato
    const pre = FT.wizEvaluate(modelFor(cands[0]), cands[0], mats[0], W.cand.maxUtil);
    if (pre.error) return { error: pre.error };
    const results = [];
    const total = cands.length * mats.length;
    let n = 0;
    for (const c of cands) {
      for (const mat of mats) {
        const r = FT.wizEvaluate(perCand ? modelFor(c) : m, c, mat, W.cand.maxUtil);
        if (r.m) results.push(r.m);
        n++;
      }
      if (onProgress && n % 60 < mats.length) { onProgress(n / total); await new Promise((res) => setTimeout(res, 0)); }
    }
    // gancho C / L invertido em chapa: altura própria para garfo, coluna e braço superior (mesma espessura)
    if (FT.wizPerPartOn(W)) {
      for (const t of (W.cand.plate.t || []).filter((v) => v > 0)) {
        for (const mat of mats) {
          const s = FT.wizSizeParts(W, t, mat, freeModelRef);
          if (s) { extraCands.push(s.cand); results.push(s.m); }
        }
        await new Promise((res) => setTimeout(res, 0));
      }
    }
    // flambagem global (só nos melhores aprovados, pois é mais cara)
    const candByKey = new Map(cands.concat(extraCands).map((c) => [c.key, c]));
    const matById = new Map(mats.map((x) => [x.id, x]));
    const blfMin = W.crit.blfMin || 3;
    let checked = 0;
    for (const r of FT.wizSort(results.filter((x) => x.ok), W)) {
      if (checked >= 60) break;
      if (!r.comp) continue;
      checked++;
      const cc = candByKey.get(r.candKey);
      const mm = perCand ? modelFor(cc) : clone(base);
      const ev = FT.wizEvaluate(mm, cc, matById.get(r.matId), W.cand.maxUtil);
      try {
        const gb = ev.res && FT.globalBuckling ? FT.globalBuckling(mm, ev.res) : null;
        if (gb && gb.ok && Number.isFinite(gb.blf)) { r.blf = gb.blf; if (gb.blf < blfMin) { r.ok = false; r.govern = 'flambagem global'; } }
      } catch (e) { /* ignora */ }
    }
    return { results, cands: cands.length + extraCands.length, mats: mats.length, summaries: FT.wizSummaries(results, W), extraCands };
  };

  /* Altura por parte ligada? (gancho C / L invertido, família Chapa marcada e opção "altura por parte") */
  FT.wizPerPartOn = (W) => (W.act === 'chook' || W.act === 'lhook') && !!W.cand.fams.CH && !!(W.cand.plate && W.cand.plate.perPart);

  /* Para uma espessura t e um material, acha a MENOR altura de chapa de cada parte do gancho que atende a todas as
     verificações daquela parte (tensões, flambagem lateral da chapa, flecha). Com o olhal no CG a estrutura é
     isostática: os esforços de cada parte não dependem das seções das outras, então cada altura é buscada
     separadamente (sobe de passo em passo só nas partes que ainda não atendem). Retorna { cand, m } ou null. */
  FT.wizSizeParts = function (W, t, mat, freeModelRef) {
    const pl = W.cand.plate, n = Math.max(1, Math.round(pl.n || 1)), b = n * t;
    const step = pl.hStep > 0 ? pl.hStep : 10, hMax = pl.hMax > 0 ? pl.hMax : 400;
    let h0 = pl.hMin > 0 ? pl.hMin : step;
    while (h0 <= b) h0 += step; // altura maior que a espessura
    if (h0 > hMax + 1e-9) return null;
    const parts = W.act === 'chook' ? ['fork', 'col', 'top'] : ['col', 'top'];
    const hs = {}; parts.forEach((p) => (hs[p] = h0));
    const lim = (W.cand.maxUtil > 0 ? W.cand.maxUtil : 100) / 100;
    const tt = String(+t.toFixed(2)).replace('.', ',');
    const label = { fork: 'garfo', col: 'coluna', top: 'braço' };
    const mk = () => {
      const secs = {}, massParts = {};
      for (const p of parts) {
        const hh = +hs[p].toFixed(3), name = `${n > 1 ? n + '× ' : ''}Chapa ${tt} × ${+hh.toFixed(1)}`;
        secs[p] = { id: 'c1', name, type: 'rect', dims: { h: hh, b }, plate: { t, n } };
        massParts[p] = FT.sectionProps(secs[p]).mass;
      }
      const name = `${n > 1 ? n + '× ' : ''}Chapa ${tt} — ` + parts.map((p) => `${label[p]} ${+hs[p].toFixed(1)}`).join(' · ');
      const sp0 = FT.sectionProps(secs[parts[0]]);
      return { key: `CHP|${t}|${n}|` + parts.map((p) => hs[p]).join('|'), fam: 'CHP', name, sec: secs[parts[0]], parts: secs, massParts,
        massPerM: sp0.mass, h: Math.max(...parts.map((p) => hs[p])), A: sp0.A, open: false };
    };
    for (let it = 0; it < 400; it++) {
      const cand = mk();
      const model = FT.wizBuild(W, freeModelRef, { massPerM: cand.massPerM, massParts: cand.massParts });
      const ev = FT.wizEvaluate(model, cand, mat, W.cand.maxUtil);
      if (!ev.res) return null;
      const partOf = new Map(model.bars.map((q) => [q.id, q.part]));
      const worst = {}; parts.forEach((p) => (worst[p] = 0));
      for (const e of ev.res.els) {
        const p = partOf.get(e.id); if (!p || !(p in worst)) continue;
        worst[p] = Math.max(worst[p], e.max.utilAll || 0, e.max.utilDefl || 0, e.max.utilLtb || 0);
      }
      // canto curvo: conta para a parte cuja seção governa o canto (a mais fraca das duas que chegam nele)
      for (const c of FT.cornerChecks(ev.res, model)) { const p = partOf.get(c.bar); if (p && p in worst && c.ratio > worst[p]) worst[p] = c.ratio; }
      const bad = parts.filter((p) => worst[p] > lim + 1e-9);
      if (!bad.length) { ev.m.partUtil = worst; return { cand, m: ev.m }; }
      for (const p of bad) hs[p] += step;
      if (bad.some((p) => hs[p] > hMax + 1e-9)) return null; // não atende nem com a altura máxima
    }
    return null;
  };

  /* Aplica a escolha ao modelo (para a aba Resultados e o editor). */
  FT.wizFinalModel = function (W, freeModel) {
    const ch = W.chosen;
    const m = FT.wizBuild(W, freeModel, { massPerM: ch ? ch.massPerM || FT.sectionProps(ch.sec).mass : 0, massParts: ch && ch.massParts });
    if (!ch) return m;
    const mat = FT.defaultMaterials().concat(W.cand.customMats || []).find((x) => x.id === ch.matId);
    applyCand(m, { sec: ch.sec, parts: ch.parts }, mat || m.materials[0]);
    if (!ch.parts) m.sections[0].name = ch.name;
    return m;
  };
})();
