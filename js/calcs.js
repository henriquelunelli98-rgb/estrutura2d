/* Estrutura 2D — calculadoras que reproduzem as abas "Calc" da planilha DESENVOLVIMENTO v7.
   Unidades como na planilha: entrada de carga em kg/kgf, comprimentos em mm, tensões em MPa, forças em N.
   Critérios (g, ψ, FS, τ/σ, E, n) vêm da aba Critérios do app; materiais da biblioteca do modelo.
   O fator dinâmico ψ é aplicado só nos blocos em que a planilha aplica (indicado em cada bloco). */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});
  const PI = Math.PI, rad = (d) => (d * PI) / 180, deg = (r) => (r * 180) / PI;

  // linhas de resultado
  const H = (t) => ({ h: t });
  const R = (label, value, unit, o = {}) => Object.assign({ label, value, unit }, o);
  const OK = (label, ok, note) => ({ label, check: ok, note });
  const NOTE = (t, cls) => ({ note: t, cls });
  const V = (label, ok) => ({ label, verdict: ok });

  /* Seções simples (Calc Seções I-W). dims em mm -> A mm², I mm⁴, c mm (fibra), W mm³ */
  const SHAPES = {
    'Barra redonda': { dims: ['D – diâmetro'], f: ([D]) => ({ A: (PI * D * D) / 4, I: (PI * D ** 4) / 64, c: D / 2 }) },
    'Tubo redondo': { dims: ['D – diâmetro externo', 'e – espessura'], f: ([D, e]) => { const d = D - 2 * e; return { A: (PI * (D * D - d * d)) / 4, I: (PI * (D ** 4 - d ** 4)) / 64, c: D / 2, bad: 2 * e >= D }; } },
    'Barra quadrada': { dims: ['a – lado'], f: ([a]) => ({ A: a * a, I: a ** 4 / 12, c: a / 2 }) },
    'Tubo quadrado': { dims: ['a – lado externo', 'e – espessura'], f: ([a, e]) => { const a2 = a - 2 * e; return { A: a * a - a2 * a2, I: (a ** 4 - a2 ** 4) / 12, c: a / 2, bad: 2 * e >= a }; } },
    'Barra retangular': { dims: ['b – base', 'h – altura (direção da carga)'], f: ([b, h]) => ({ A: b * h, I: (b * h ** 3) / 12, c: h / 2 }) },
    'Tubo retangular': { dims: ['B – base externa', 'H – altura externa (direção da carga)', 'e – espessura'], f: ([B, Hh, e]) => { const b = B - 2 * e, h = Hh - 2 * e; return { A: B * Hh - b * h, I: (B * Hh ** 3 - b * h ** 3) / 12, c: Hh / 2, bad: 2 * e >= Math.min(B, Hh) }; } },
    'Triângulo': { dims: ['b – base', 'h – altura'], f: ([b, h]) => ({ A: (b * h) / 2, I: (b * h ** 3) / 36, c: (2 * h) / 3 }) },
    'Hexágono regular': { dims: ['a – lado'], f: ([a]) => ({ A: (3 * Math.sqrt(3) * a * a) / 2, I: (5 * Math.sqrt(3) * a ** 4) / 16, c: (a * Math.sqrt(3)) / 2 }) },
  };

  const CASES = [
    '1 – Bi-apoiada, carga central',
    "2 – Bi-apoiada, carga a 'a' do apoio A",
    '3 – Bi-apoiada, carga distribuída',
    '4 – Em balanço, carga na ponta',
    '5 – Em balanço, carga distribuída',
    "6 – Bi-apoiada, 2 cargas iguais a 'a' dos apoios",
  ];
  function caseResults(n, F, L, a, EI) {
    const b = Math.min(a, L - a);
    const M = [F * L / 4, (F * a * (L - a)) / L, (F * L) / 8, F * L, (F * L) / 2, F * a][n - 1];
    const V = [F / 2, Math.max((F * (L - a)) / L, (F * a) / L), F / 2, F, F, F][n - 1];
    const RA = [F / 2, (F * (L - a)) / L, F / 2, F, F, F][n - 1];
    const RB = [F / 2, (F * a) / L, F / 2, 0, 0, F][n - 1];
    const d = EI ? [F * L ** 3 / (48 * EI), (F * b * (L * L - b * b) ** 1.5) / (9 * Math.sqrt(3) * EI * L), (5 * F * L ** 3) / (384 * EI), (F * L ** 3) / (3 * EI), (F * L ** 3) / (8 * EI), (F * a * (3 * L * L - 4 * a * a)) / (24 * EI)][n - 1] : null;
    return { M, V, RA, RB, d };
  }

  const BOLT_CLASSES = { '8.8': { Rm: 800, Rp: 640, Sp: 580, HRC: '22–32' }, '10.9': { Rm: 1040, Rp: 940, Sp: 830, HRC: '32–39' }, '12.9': { Rm: 1220, Rp: 1100, Sp: 970, HRC: '39–44' } };
  const BOLTS = { M6: [6, 1], M8: [8, 1.25], M10: [10, 1.5], M12: [12, 1.75], M14: [14, 2], M16: [16, 2], M18: [18, 2.5], M20: [20, 2.5], M22: [22, 2.5], M24: [24, 3], M27: [27, 3], M30: [30, 3.5], M33: [33, 3.5], M36: [36, 4], M39: [39, 4], M42: [42, 4.5], M48: [48, 5] };
  const As = (d, p) => (PI / 4) * (d - 0.9382 * p) ** 2;

  /* Tipos de seção da Calc Viga Flecha */
  const VIGA_SEC = ['Perfil laminado (lista)', 'Tubo quadrado', 'Tubo retangular', 'Tubo redondo', 'Barra redonda maciça', 'Barra retangular maciça', 'Manual (Ix e Wx)'];

  const num = { t: 'num' };
  const MAT = (k, label, def) => ({ k, label, t: 'mat', def });

  /* ---- Seção dos travessões (mesmos 7 tipos e fórmulas das abas Calc Travessão X / X Passante / Retangular) ---- */
  const D1L = ['B – largura, só p/ solda (se o perfil não tiver bf)', 'a – lado externo', 'B – base externa', 'D – diâmetro externo', 'D – diâmetro', 'b – base', 'B – largura, só para a solda'];
  const D2L = ['H – altura, só p/ solda (se o perfil não tiver h)', '', 'H – altura externa (direção da carga)', '', '', 'h – altura (direção da carga)', 'H – altura, só para a solda'];
  function secInputs(p, title, d) {
    const t = (v) => VIGA_SEC.indexOf(v[p + 'sec']);
    return [
      { k: p + 'sec', label: title, t: 'sel', opts: VIGA_SEC, def: d.sec },
      { k: p + 'perfil', label: 'Perfil (catálogo)', t: 'perfil', def: d.perfil || 'W 200 x 22,5', show: (v) => t(v) === 0 },
      { k: p + 'd1', label: (v) => D1L[t(v)], unit: 'mm', def: d.d1 },
      { k: p + 'd2', label: (v) => D2L[t(v)], unit: 'mm', def: d.d2, show: (v) => [0, 2, 5, 6].includes(t(v)) },
      { k: p + 'd3', label: 'e – espessura da parede', unit: 'mm', def: d.d3, show: (v) => t(v) >= 1 && t(v) <= 3 },
      { k: p + 'Ix', label: 'Ix manual', unit: 'cm⁴', def: 0, show: (v) => t(v) === 6 },
      { k: p + 'Wx', label: 'Wx manual (fibra mais afastada)', unit: 'cm³', def: 0, show: (v) => t(v) === 6 },
      { k: p + 'Av', label: 'Av manual (perfil sem h·tw, ou Manual)', unit: 'cm²', def: 0, show: (v) => t(v) === 0 || t(v) === 6 },
      { k: p + 'mass', label: 'Peso linear manual (0 = ignora)', unit: 'kg/m', def: 0, show: (v) => t(v) === 6 },
    ];
  }
  /* Retorna A, I, W, Av (mm), k, massa (kg/m), H, B, espessura de referência p/ solda e esbeltez da parede. */
  function secCalc(v, p) {
    const t = VIGA_SEC.indexOf(v[p + 'sec']) + 1, d1 = +v[p + 'd1'] || 0, d2 = +v[p + 'd2'] || 0, e = +v[p + 'd3'] || 0;
    const s = { t, k: [1, 1, 1, 2, 4 / 3, 1.5, 1][t - 1], A: null, tref: null, wall: null, wallRound: false, round: t === 4 || t === 5, open: false };
    if (t === 1) {
      const pf = FT.perfil(v[p + 'perfil']);
      if (!pf) return { err: 'Selecione o perfil.' };
      Object.assign(s, { A: pf.A * 100, I: pf.Ix * 1e4, W: pf.Wx * 1e3, mass: pf.mass, Av: FT.perfilAv(pf) || (v[p + 'Av'] > 0 ? v[p + 'Av'] * 100 : 0) });
      s.H = pf.h > 0 ? pf.h : d2; s.B = pf.bf > 0 ? pf.bf : d1;
      s.tref = pf.tw > 0 ? Math.min(pf.tw, pf.tf > 0 ? pf.tf : Infinity) : null;
      if (FT.isTubo(pf)) s.wall = (Math.max(pf.h, pf.bf) - 3 * pf.tw) / pf.tw; else s.open = true;
      s.name = pf.name;
    } else if (t === 7) {
      if (!(v[p + 'Ix'] > 0 && v[p + 'Wx'] > 0)) return { err: 'Preencha Ix e Wx manuais.' };
      Object.assign(s, { I: v[p + 'Ix'] * 1e4, W: v[p + 'Wx'] * 1e3, Av: v[p + 'Av'] > 0 ? v[p + 'Av'] * 100 : 0, mass: +v[p + 'mass'] || 0, H: d2, B: d1 });
    } else {
      if (!(d1 > 0) || ((t === 3 || t === 6) && !(d2 > 0))) return { err: 'Preencha as dimensões.' };
      if (t <= 4 && !(e > 0)) return { err: 'Informe a espessura.' };
      if ((t === 2 && 2 * e >= d1) || (t === 3 && 2 * e >= Math.min(d1, d2)) || (t === 4 && 2 * e >= d1)) return { err: 'ESPESSURA INVÁLIDA' };
      if (t === 2) { const a = d1 - 2 * e; Object.assign(s, { A: d1 * d1 - a * a, I: (d1 ** 4 - a ** 4) / 12, Av: 2 * e * d1, H: d1, B: d1, tref: e, wall: (d1 - 3 * e) / e }); }
      if (t === 3) { const b = d1 - 2 * e, h = d2 - 2 * e; Object.assign(s, { A: d1 * d2 - b * h, I: (d1 * d2 ** 3 - b * h ** 3) / 12, Av: 2 * e * d2, H: d2, B: d1, tref: e, wall: (Math.max(d1, d2) - 3 * e) / e }); }
      if (t === 4) { const d = d1 - 2 * e; Object.assign(s, { A: (PI / 4) * (d1 * d1 - d * d), I: (PI / 64) * (d1 ** 4 - d ** 4), H: d1, B: d1, tref: e, wall: d1 / e, wallRound: true }); s.Av = s.A; }
      if (t === 5) { Object.assign(s, { A: (PI * d1 * d1) / 4, I: (PI * d1 ** 4) / 64, H: d1, B: d1 }); s.Av = s.A; }
      if (t === 6) { Object.assign(s, { A: d1 * d2, I: (d1 * d2 ** 3) / 12, H: d2, B: d1 }); s.Av = s.A; }
      s.W = s.I / (s.H / 2);
      s.mass = (s.A / 100) * 0.785;
    }
    return s;
  }
  function secRows(s) {
    return [s.A ? R('Área A', s.A / 100, 'cm²') : null, R('Peso linear', s.mass, 'kg/m', { note: s.t === 1 ? 'catálogo' : s.t === 7 ? 'manual' : 'aço 7.850 kg/m³' }),
      R('Ix', s.I / 1e4, 'cm⁴'), R('Wx', s.W / 1000, 'cm³'), R('Av – área de cisalhamento', s.Av / 100, 'cm²'), R('k (τ = k·V/Av)', s.k, '–'),
      s.H ? R('H – altura (direção da carga)', s.H, 'mm') : null];
  }
  /* Flexão, cisalhamento, von Mises e parede compacta (AISC 360) de uma viga com M e V. */
  function beamVerif(s, m, c, M, V, fyWall) {
    const sig = M / s.W, tau = s.Av > 0 ? (s.k * V) / s.Av : null, seq = tau == null ? null : Math.hypot(sig, Math.sqrt(3) * tau);
    const ok = { flex: sig <= m.sAdm, tau: tau == null ? null : tau <= m.tAdm, vm: seq == null ? null : seq <= m.sAdm, wall: true };
    const rows = [R('σ = M/Wx', sig, 'MPa', { main: true }), R('σadm = σy/FS', m.sAdm, 'MPa'),
      R('Utilização σ/σadm', sig / m.sAdm, '–', { note: `FS real (σy/σ) = ${FT.fmt(m.fy / sig, 3)} | FS exigido = ${FT.fmt(c.FS, 3)}` }), OK('Verificação de flexão', ok.flex),
      R('Wx necessário = M/σadm', M / m.sAdm / 1000, 'cm³')];
    if (tau == null) rows.push(NOTE('Informe Av: cisalhamento e von Mises não verificados (REVISAR DADOS).', 'bad'));
    else rows.push(R('τ = k·V/Av', tau, 'MPa'), R('τadm = razão·σadm', m.tAdm, 'MPa'), OK('Verificação de cisalhamento', ok.tau),
      R('σeq = √(σ² + 3τ²)', seq, 'MPa', { main: true, note: 'conservador: σ e τ máximos no mesmo ponto' }), OK('Verificação von Mises (σeq ≤ σadm)', ok.vm));
    const fy = fyWall || m.fy;
    if (s.wall != null) {
      const lim = s.wallRound ? (0.07 * c.E) / fy : 1.12 * Math.sqrt(c.E / fy);
      ok.wall = s.wall <= lim;
      rows.push(R(s.wallRound ? 'Esbeltez da parede D/e' : 'Esbeltez da parede b/t = (lado − 3e)/e', s.wall, '–', { note: s.wallRound ? `≤ 0,07·E/fy = ${FT.fmt(lim, 3)} (AISC 360, tubo redondo compacto)` : `≤ 1,12·√(E/fy) = ${FT.fmt(lim, 3)} (AISC 360, tubo compacto)` }),
        OK('Flambagem local da parede', ok.wall));
    } else if (s.open) rows.push(NOTE('Perfil aberto: verificar flambagem lateral com torção (não coberto).', 'warn'));
    return { rows, ok, sig, tau, seq };
  }
  /* Flecha de balanço com carga na ponta P e peso próprio q: δ = P·L³/(3EI) + q·L⁴/(8EI); admissível 2·L/n. */
  function cantDefl(s, c, P, q, L) {
    const d = (P * L ** 3) / (3 * c.E * s.I) + (q * L ** 4) / (8 * c.E * s.I), dAdm = (2 * L) / c.n;
    return { d, dAdm, ok: d <= dAdm, rows: [R('δ = P·L³/(3EI) + q·L⁴/(8EI)', d, 'mm', { main: true }), R(`δadm (balanço: vão equivalente 2·L) = 2·L/${FT.fmt(c.n, 4)}`, dAdm, 'mm'),
      OK('Verificação de flecha', d <= dAdm), R('Ix necessário para a flecha', (s.I / 1e4) * (d / dAdm), 'cm⁴')] };
  }
  const allOk = (...a) => (a.some((x) => x == null) ? null : a.every(Boolean));
  const CASE_KD = (n, L, a) => { const b = Math.min(a, L - a); return [L ** 3 / 48, (b * (L * L - b * b) ** 1.5) / (9 * Math.sqrt(3) * L), (5 * L ** 3) / 384, L ** 3 / 3, L ** 3 / 8, (a * (3 * L * L - 4 * a * a)) / 24][n - 1]; };
  /* Altura do perfil para a busca "menor altura": h do banco ou, se faltar, polegadas do nome (U10" = 254 mm). */
  const perfilH = (p) => { if (p.h > 0) return p.h; const mt = /^[A-Z]+\s*([\d.,]+)"/.exec(p.name); return mt ? parseFloat(mt[1].replace(',', '.')) * 25.4 : null; };
  const FAMS = [['W (sem H)', (p) => p.fam === 'W' && !/\(H\)/i.test(p.name)], ['W (H) – aba larga', (p) => p.fam === 'W' && /\(H\)/i.test(p.name)], ['I', (p) => p.fam === 'I'], ['U', (p) => p.fam === 'U'], ['Tubo quadrado (TQ)', (p) => p.fam === 'TQ'], ['Tubo retangular (TR)', (p) => p.fam === 'TR']];
  FT._calcHelpers = { secCalc, perfilH, CASE_KD };

  FT.calcs = [
    /* ---------------- Calc Seções I-W ---------------- */
    {
      id: 'secao', group: 'Seções', title: 'Propriedades de seção (8 formatos)', sheet: 'Calc Seções I-W',
      inputs: [
        { k: 'tipo', label: 'Formato', t: 'sel', opts: Object.keys(SHAPES), def: 'Tubo retangular' },
        { k: 'd1', label: (v) => SHAPES[v.tipo].dims[0], unit: 'mm', def: 100, show: () => true },
        { k: 'd2', label: (v) => SHAPES[v.tipo].dims[1] || '', unit: 'mm', def: 150, show: (v) => SHAPES[v.tipo].dims.length > 1 },
        { k: 'd3', label: (v) => SHAPES[v.tipo].dims[2] || '', unit: 'mm', def: 5, show: (v) => SHAPES[v.tipo].dims.length > 2 },
        MAT('mat', 'Material (σadm)'),
        { k: 'MF', label: 'MF – momento fletor (opcional)', unit: 'N·mm', def: 0 },
      ],
      run(v, c) {
        const S = SHAPES[v.tipo], p = S.f([v.d1, v.d2, v.d3]);
        if (p.bad) return [NOTE('Espessura inválida: 2·e deve ser menor que a dimensão externa.', 'bad')];
        const W = p.I / p.c, r = Math.sqrt(p.I / p.A), m = c.m(v.mat);
        const out = [H('Propriedades'),
          R('Área A', p.A / 100, 'cm²'), R('Inércia Ix', p.I / 1e4, 'cm⁴'), R('Fibra mais distante c', p.c, 'mm'),
          R('Módulo resistente Wx = Ix/c', W / 1000, 'cm³', { main: true }), R('Raio de giração r', r / 10, 'cm'),
          R('Massa (aço 7.850 kg/m³)', (p.A / 100) * 0.785, 'kg/m'),
          H('Flexão'), R('σadm = σy/FS', m.sAdm, 'MPa'), R('MF admissível = σadm·Wx', m.sAdm * W, 'N·mm')];
        if (v.MF > 0) {
          const s = v.MF / W;
          out.push(R('σ = MF/Wx', s, 'MPa', { main: true }), R('Wx necessário = MF/σadm', v.MF / m.sAdm / 1000, 'cm³'), OK('Verificação (σ ≤ σadm)', s <= m.sAdm, `FS real = ${FT.fmt(m.fy / s, 3)}`));
        }
        out.push(NOTE('Sem raio de canto (tubos ficam alguns % acima do catálogo). Triângulo: Ix centroidal paralelo à base. Hexágono: a = lado, Wx entre faces.'));
        return out;
      },
    },
    /* ---------------- Tensão Adm. - M. Flet. - M. Res ---------------- */
    {
      id: 'predim', group: 'Seções', title: 'Tensão admissível, Wx necessário e força sobre área (F/A)', sheet: 'Tensão Adm. - M. Flet. - M. Res',
      inputs: [
        MAT('mat', 'Material', 'SAE 1045'),
        { k: 'TR', label: 'TR manual (opcional, substitui σy)', unit: 'MPa', def: 0 },
        { k: 'MF', label: 'MF – momento fletor (ex.: do Ftool)', unit: 'N·mm', def: 6000000 },
        { k: 'Fkg', label: 'F – força de tração/compressão', unit: 'kgf', def: 2000 },
        { k: 'Area', label: 'A – área da seção resistente', unit: 'mm²', def: 476.4 },
      ],
      run(v, c) {
        const m = c.m(v.mat), TR = v.TR > 0 ? v.TR : m.fy, sAdm = TR / c.FS;
        const out = [H('A) Tensão admissível: σadm = TR/FS'), R('σy do material', m.fy, 'MPa'), R('TR – tensão de referência usada', TR, 'MPa', { note: v.TR > 0 ? 'manual' : 'σy do material' }),
          R('σadm = TR/FS', sAdm, 'MPa', { main: true }), R('τadm = razão·σadm', sAdm * c.tau, 'MPa')];
        if (v.MF > 0) out.push(H('B) Módulo resistente necessário: Wx = MF/σadm'), R('Wx necessário', v.MF / sAdm, 'mm³'), R('Wx necessário', v.MF / sAdm / 1000, 'cm³', { main: true, note: 'Escolha uma seção com Wx ≥ este valor (catálogo ou Propriedades de seção).' }));
        if (v.Fkg > 0 && v.Area > 0) {
          const F = v.Fkg * c.g, s = F / v.Area;
          out.push(H('D) Força sobre área: σ = F/A'), R('F = kgf·g', F, 'N'), R('σ = F/A', s, 'MPa', { main: true }), R('σ = F/A', v.Fkg / v.Area, 'kgf/mm²'), H('Verificação por material (σ ≤ σadm | área mínima = F/σadm)'));
          for (const name of c.mats) { const mm = c.m(name); out.push(OK(`${name}: σadm ${FT.fmt(mm.sAdm, 4)} MPa`, s <= mm.sAdm, `área mínima ${FT.fmt(F / mm.sAdm, 4)} mm²`)); }
        }
        out.push(NOTE('Os 6 casos de momento fletor passaram para a calculadora Momento fletor e pré-dimensionamento. Esta aba NÃO aplica ψ (inclua em F se for o caso). Compressão: ver Flambagem.'));
        return out;
      },
    },
    /* ---------------- Calc Momento Fletor ---------------- */
    {
      id: 'mfletor', group: 'Seções', title: 'Momento fletor e pré-dimensionamento (perfil mais leve e de menor altura)', sheet: 'Calc Momento Fletor',
      inputs: [
        MAT('mat', 'Material', 'SAE 1020'),
        { k: 'caso', label: 'Caso de carga', t: 'sel', opts: CASES, def: CASES[0] },
        { k: 'kg', label: (v) => ['P – carga central', 'P – carga aplicada', 'W – carga TOTAL distribuída (q·L)', 'P – carga na ponta', 'W – carga TOTAL distribuída', 'P – valor de CADA carga'][CASES.indexOf(v.caso)], unit: 'kg', def: 1000 },
        { k: 'L', label: 'L – vão (ou comprimento do balanço)', unit: 'mm', def: 4500 },
        { k: 'a', label: 'a – distância da carga ao apoio (casos 2 e 6)', unit: 'mm', def: 500 },
        { k: 'psi', label: 'Aplicar o fator dinâmico ψ?', t: 'sel', opts: ['Sim', 'Não'], def: 'Sim' },
        { k: 'MFm', label: 'MF manual – Ftool / modelo (opcional)', unit: 'N·mm', def: 0 },
        { k: 'TR', label: 'TR manual (opcional, substitui σy)', unit: 'MPa', def: 0 },
      ],
      run(v, c) {
        const m = c.m(v.mat), n = CASES.indexOf(v.caso) + 1;
        if ((n === 2 || n === 6) && (!(v.a > 0) || v.a >= v.L)) return [NOTE('a fora do vão.', 'bad')];
        if (n === 6 && v.a > v.L / 2) return [NOTE('Caso 6: a ≤ L/2.', 'bad')];
        const F = v.kg * c.g * (v.psi === 'Sim' ? c.psi : 1), cr = caseResults(n, F, v.L, v.a);
        const MF = v.MFm > 0 ? v.MFm : cr.M, TR = v.TR > 0 ? v.TR : m.fy, sAdm = TR / c.FS;
        const Wn = MF / sAdm / 1000, Kd = CASE_KD(n, v.L, v.a), dAdm = v.L / c.n, In = (F * Kd) / (c.E * dAdm) / 1e4;
        const out = [H('B) Esforços'), R(`F = carga·g${v.psi === 'Sim' ? '·ψ' : ''}`, F, 'N'),
          R('MF do caso', cr.M, 'N·mm', { note: ['P·L/4', 'P·a·(L−a)/L', 'W·L/8', 'P·L', 'W·L/2', 'P·a'][n - 1] }),
          R('MF usado', MF, 'N·mm', { main: true, note: v.MFm > 0 ? 'valor manual (Ftool / modelo)' : 'valor do caso' }), R('MF usado', MF / c.g / 1000, 'kgf·m'), R('V – cortante máximo', cr.V, 'N'),
          H('C) Tensão admissível e seção necessária'), R('σy do material', m.fy, 'MPa'), R('TR usada', TR, 'MPa'), R('σadm = TR/FS', sAdm, 'MPa'),
          R('Wx necessário = MF/σadm', Wn, 'cm³', { main: true }), R('Fator de flecha do caso Kd (δ = F·Kd/(E·I))', Kd, 'mm³'),
          R(`Flecha admissível L/${FT.fmt(c.n, 4)}`, dAdm, 'mm'), R('Ix necessário para a flecha', In, 'cm⁴', { main: true, note: v.MFm > 0 ? 'a flecha continua pelo caso escolhido' : 'sem peso próprio' })];
        const info = (p) => { const s = MF / (p.Wx * 1000); return `Wx ${FT.fmt(p.Wx, 4)} cm³ | Ix ${FT.fmt(p.Ix, 4)} cm⁴ (folga ${FT.fmt((p.Ix / In - 1) * 100, 2)} %) | σ = ${FT.fmt(s, 3)} MPa (${FT.fmt((s / sAdm) * 100, 2)} %) | δ = ${FT.fmt((F * Kd) / (c.E * p.Ix * 1e4), 3)} mm`; };
        const ok = (FT.perfis || []).filter((p) => p.Wx >= Wn && p.Ix >= In);
        out.push(H('D) Perfil mais leve de cada família que atende (Wx e Ix)'));
        const light = {};
        for (const [fn, f] of FAMS) {
          const c2 = ok.filter(f).sort((a, b) => a.mass - b.mass)[0]; light[fn] = c2;
          out.push(c2 ? R(`${fn}: ${c2.name}`, c2.mass, 'kg/m', { note: info(c2) }) : R(fn, 'nenhum atende', ''));
        }
        out.push(H('E) Perfil de menor altura de cada família que atende'));
        for (const [fn, f] of FAMS) {
          const c2 = ok.filter(f).filter((p) => perfilH(p) != null).sort((a, b) => perfilH(a) - perfilH(b) || a.mass - b.mass)[0];
          out.push(c2 ? R(`${fn}: ${c2.name}`, perfilH(c2), 'mm', { note: `massa ${FT.fmt(c2.mass, 4)} kg/m${light[fn] ? ` (+${FT.fmt((c2.mass / light[fn].mass - 1) * 100, 2)} % sobre o mais leve)` : ''} | ${info(c2)}` }) : R(fn, 'nenhum atende', ''));
        }
        out.push(NOTE('Critério: Wx ≥ Wx necessário E Ix ≥ Ix necessário (banco Calc Perfis: laminados e tubos sem raio de canto). Peso próprio não incluído. Perfis I/U sem h: altura nominal do nome. Para a verificação completa (cisalhamento, von Mises), use Viga / travessão.'));
        return out;
      },
    },
    /* ---------------- Calc Viga Flecha ---------------- */
    {
      id: 'viga', group: 'Vigas', title: 'Viga / travessão: 6 casos (tensão, cisalhamento, von Mises e flecha)', sheet: 'Calc Travessão (antiga Calc Viga Flecha)',
      inputs: [
        MAT('mat', 'Material'),
        { k: 'caso', label: 'Caso de carga', t: 'sel', opts: CASES, def: CASES[0] },
        { k: 'kg', label: 'Carga (kg)', unit: 'kg', def: 1000 },
        { k: 'L', label: 'Vão L', unit: 'mm', def: 4500 },
        { k: 'a', label: 'Distância a (casos 2 e 6)', unit: 'mm', def: 0 },
        { k: 'sec', label: 'Tipo de seção', t: 'sel', opts: VIGA_SEC, def: VIGA_SEC[0] },
        { k: 'perfil', label: 'Perfil laminado', t: 'perfil', def: 'W 200 x 22,5', show: (v) => v.sec === VIGA_SEC[0] },
        { k: 'd1', label: (v) => ['', 'a – lado externo', 'B – base externa', 'D – diâmetro externo', 'D – diâmetro', 'b – base', ''][VIGA_SEC.indexOf(v.sec)], unit: 'mm', def: 70, show: (v) => [1, 2, 3, 4, 5].includes(VIGA_SEC.indexOf(v.sec)) },
        { k: 'd2', label: 'H / h – altura (direção da carga)', unit: 'mm', def: 150, show: (v) => [2, 5].includes(VIGA_SEC.indexOf(v.sec)) },
        { k: 'd3', label: 'e – espessura da parede', unit: 'mm', def: 5, show: (v) => [1, 2, 3].includes(VIGA_SEC.indexOf(v.sec)) },
        { k: 'Ix', label: 'Ix manual', unit: 'cm⁴', def: 0, show: (v) => v.sec === VIGA_SEC[6] },
        { k: 'Wx', label: 'Wx manual', unit: 'cm³', def: 0, show: (v) => v.sec === VIGA_SEC[6] },
        { k: 'Av', label: 'Av manual (perfis I/U/L e Manual)', unit: 'cm²', def: 0, show: (v) => v.sec === VIGA_SEC[6] || v.sec === VIGA_SEC[0] },
      ],
      run(v, c) {
        const m = c.m(v.mat), n = CASES.indexOf(v.caso) + 1, t = VIGA_SEC.indexOf(v.sec) + 1;
        const [d1, d2, e] = [v.d1, v.d2, v.d3];
        let A, I, W, Av, k = [1, 1, 1, 2, 4 / 3, 1.5, 1][t - 1], mass;
        if ((n === 2 || n === 6) && (!(v.a > 0) || v.a >= v.L)) return [NOTE('a deve estar entre 0 e L.', 'bad')];
        if (n === 6 && v.a > v.L / 2) return [NOTE('Caso 6: a deve ser menor ou igual a L/2.', 'bad')];
        if (t === 1) {
          const p = FT.perfil(v.perfil);
          if (!p) return [NOTE('Selecione o perfil laminado.', 'bad')];
          A = p.A * 100; I = p.Ix * 1e4; W = p.Wx * 1e3; mass = p.mass;
          Av = FT.perfilAv(p) || (v.Av > 0 ? v.Av * 100 : null);
        } else if (t === 2) { const a2 = d1 - 2 * e; A = d1 * d1 - a2 * a2; I = (d1 ** 4 - a2 ** 4) / 12; W = I / (d1 / 2); Av = 2 * e * d1; if (2 * e >= d1) return [NOTE('ESPESSURA INVÁLIDA', 'bad')]; }
        else if (t === 3) { const b = d1 - 2 * e, h = d2 - 2 * e; A = d1 * d2 - b * h; I = (d1 * d2 ** 3 - b * h ** 3) / 12; W = I / (d2 / 2); Av = 2 * e * d2; if (2 * e >= Math.min(d1, d2)) return [NOTE('ESPESSURA INVÁLIDA', 'bad')]; }
        else if (t === 4) { const d = d1 - 2 * e; A = (PI * (d1 * d1 - d * d)) / 4; I = (PI * (d1 ** 4 - d ** 4)) / 64; W = I / (d1 / 2); Av = A; if (2 * e >= d1) return [NOTE('ESPESSURA INVÁLIDA', 'bad')]; }
        else if (t === 5) { A = (PI * d1 * d1) / 4; I = (PI * d1 ** 4) / 64; W = (PI * d1 ** 3) / 32; Av = A; }
        else if (t === 6) { A = d1 * d2; I = (d1 * d2 ** 3) / 12; W = (d1 * d2 * d2) / 6; Av = A; }
        else { if (!(v.Ix > 0 && v.Wx > 0)) return [NOTE('Preencha Ix e Wx manuais.', 'bad')]; I = v.Ix * 1e4; W = v.Wx * 1e3; Av = v.Av > 0 ? v.Av * 100 : null; A = null; }
        if (mass == null && A) mass = (A / 100) * 0.785;
        const F = v.kg * c.g * c.psi;
        const cr = caseResults(n, F, v.L, v.a, c.E * I);
        const s = cr.M / W, dAdm = v.L / c.n;
        const out = [H('Propriedades da seção'), A ? R('Área A', A / 100, 'cm²') : null, mass ? R('Peso linear', mass, 'kg/m') : null, R('Ix', I / 1e4, 'cm⁴'), R('Wx', W / 1000, 'cm³'),
          H('Resultados'), R('Força de cálculo F = kg·g·ψ', F, 'N'), R('Momento fletor máximo', cr.M, 'N·mm', { main: true }), R('Esforço cortante máximo', cr.V, 'N'),
          R('Reação em A (em balanço: engaste)', cr.RA, 'N'), R('Reação em B', cr.RB, 'N'),
          R('σmáx = Mmáx/Wx', s, 'MPa', { main: true }), R('σadm = σy/FS', m.sAdm, 'MPa'), R('Utilização σ/σadm', s / m.sAdm, '–', { note: `FS real = ${FT.fmt(m.fy / s, 3)} | FS exigido = ${FT.fmt(c.FS, 3)}` }),
          OK('Verificação de tensão', s <= m.sAdm), R('Wx necessário', cr.M / m.sAdm / 1000, 'cm³'),
          R('Flecha máxima δ', cr.d, 'mm', { main: true }), R(`Flecha admissível L/${FT.fmt(c.n, 4)}`, dAdm, 'mm'), OK('Verificação de flecha', cr.d <= dAdm), R('Ix necessário para a flecha', (I / 1e4) * (cr.d / dAdm), 'cm⁴')];
        let okTau = null, okVM = null;
        out.push(H('Cisalhamento e von Mises'));
        if (!Av) out.push(NOTE('Informe Av (área da alma) para este perfil.', 'bad'));
        else {
          const tau = (k * cr.V) / Av, seq = Math.sqrt(s * s + 3 * tau * tau);
          okTau = tau <= m.tAdm; okVM = seq <= m.sAdm;
          out.push(R('Área de cisalhamento Av', Av / 100, 'cm²'), R('Fator de forma k', k, '–'), R('τmáx = k·V/Av', tau, 'MPa'), R('τadm', m.tAdm, 'MPa'), OK('Verificação de cisalhamento', okTau),
            R('σeq = √(σ² + 3τ²)', seq, 'MPa', { main: true }), R('Utilização σeq/σadm', seq / m.sAdm, '–'), OK('Verificação von Mises', okVM));
        }
        out.push(V('VERIFICAÇÃO GERAL', okTau == null ? null : s <= m.sAdm && cr.d <= dAdm && okTau && okVM));
        out.push(NOTE(`Aplica o fator dinâmico ψ = ${FT.fmt(c.psi, 3)}. Peso próprio da viga não incluído. Para geometrias diferentes destes 6 casos, use o modelo de pórtico.`));
        return out.filter(Boolean);
      },
    },
    /* ---------------- Calc Travessão X ---------------- */
    {
      id: 'travX', group: 'Vigas', title: 'Travessão em X (cruz): 4 braços em balanço, solda no cubo', sheet: 'Calc Travessão X',
      inputs: [
        MAT('mat', 'Material do braço', 'SAE 1020'),
        { k: 'kg', label: 'Capacidade (carga útil)', unit: 'kg', def: 2000 },
        { k: 'A', label: 'A – distância entre pegas no comprimento', unit: 'mm', def: 1200 },
        { k: 'B', label: 'B – distância entre pegas na largura', unit: 'mm', def: 800 },
        { k: 'np', label: 'Nº de pontos de pega que dividem a carga', unit: '–', def: 3 },
        { k: 'r', label: 'r – centro até a seção crítica (0 = conservador)', unit: 'mm', def: 0 },
        ...secInputs('', 'Seção do braço', { sec: 'Tubo quadrado', d1: 120, d2: 150, d3: 6.35 }),
        { k: 'z', label: 'z – perna do filete (solda no cubo)', unit: 'mm', def: 6 },
        { k: 'FEXX', label: 'FEXX – metal de solda', unit: 'MPa', def: 482 },
        { k: 'Nd', label: 'Nd – fator de projeto BTH-1 (A = 2 | B = 3)', unit: '–', def: 3 },
      ],
      run(v, c) {
        const m = c.m(v.mat), s = secCalc(v, '');
        if (s.err) return [NOTE(s.err, 'bad')];
        const Lb = Math.hypot(v.A / 2, v.B / 2), Lc = Lb - v.r, th = deg(Math.atan(v.B / v.A)), mass4 = (4 * Lb / 1000) * s.mass;
        const F = v.kg * c.g * c.psi, P = F / v.np, q = (s.mass * c.g * c.psi) / 1000;
        const M = P * Lc + (q * Lc * Lc) / 2, Vb = P + q * Lc;
        const bv = beamVerif(s, m, c, M, Vb), df = cantDefl(s, c, P, q, Lc);
        const a = 0.707 * v.z, Sw = s.round ? (PI * s.H * s.H) / 4 : s.B * s.H + (s.H * s.H) / 3;
        const fb = s.H > 0 && Sw > 0 ? M / (Sw * a) : null, fv = s.H > 0 ? (s.round ? (2 * Vb) / (PI * s.H * a) : Vb / (2 * s.H * a)) : null;
        const fr = fb != null && fv != null ? Math.hypot(fb, fv) : null, Fw = (0.6 * v.FEXX) / (1.2 * v.Nd);
        const okZ = s.tref == null || v.z <= s.tref, okW = fr == null ? null : fr <= Fw;
        const out = [H('C) Geometria do X'), R('Lb = √((A/2)² + (B/2)²)', Lb, 'mm'), R('Lc = Lb − r', Lc, 'mm'), R('θ = atan(B/A)', th, '°', { note: `ângulos entre braços: ${FT.fmt(2 * th, 4)}° (lado B) e ${FT.fmt(180 - 2 * th, 4)}° (lado A)` }),
          R('Massa dos 4 braços', mass4, 'kg', { note: 'tara parcial: falta cubo, olhais e chapas' }),
          H('D) Seção'), ...secRows(s),
          H('E) Esforços em cada braço (balanço engastado no centro)'), R('F = kg·g·ψ', F, 'N'), R('P = F / nº de pontos', P, 'N', { note: `${FT.fmt(P / c.g, 5)} kgf por ponta (com ψ)` }), R('q – peso próprio·g·ψ', q, 'N/mm'),
          R('M = P·Lc + q·Lc²/2', M, 'N·mm', { main: true, note: `${FT.fmt(M / c.g / 1000, 5)} kgf·m` }), R('V = P + q·Lc', Vb, 'N'),
          H('F) Verificação do braço'), ...bv.rows, ...df.rows,
          H('G) Solda do braço no cubo (filete no contorno) – ASME BTH-1'), OK(`Perna z ≤ espessura de referência${s.tref != null ? ` (${FT.fmt(s.tref, 3)} mm)` : ''}`, okZ),
          R('a = 0,707·z (garganta)', a, 'mm'), R(s.round ? 'Sw = π·D²/4' : 'Sw = B·H + H²/3', Sw, 'mm²')];
        if (fr == null) out.push(NOTE('Informe H e B da seção para verificar a solda.', 'bad'));
        else out.push(R('fb = M/(Sw·a)', fb, 'MPa'), R(s.round ? 'fv = 2V/(π·D·a)' : 'fv = V/(2·H·a)', fv, 'MPa'), R('fr = √(fb² + fv²)', fr, 'MPa', { main: true }),
          R('Fv adm = 0,6·FEXX/(1,2·Nd)', Fw, 'MPa', { note: 'ASME BTH-1, 3-3.4 (conferir na edição vigente)' }), OK('Verificação da solda', okW), R('z mínimo para passar', (v.z * fr) / Fw, 'mm'));
        out.push(H('H) Cargas para olhais, pinos e acessórios'), R('Olhal / manilha CENTRAL', v.kg + mass4, 'kg', { note: 'capacidade + braços; some cubo, olhais e chapas. Use em Pino e olhal (aplica ψ).' }),
          R('Olhal / manilha de cada PONTA', v.kg / v.np, 'kg', { note: 'capacidade / nº de pontos efetivos' }),
          V('RESULTADO (braço + solda)', allOk(bv.ok.flex, bv.ok.tau, bv.ok.vm, bv.ok.wall, df.ok, okW, okZ)),
          NOTE('Hipóteses: correntes a prumo (sem compressão no braço), CG no centro, 4 braços iguais em balanço. Não coberto: cubo central, olhais, carga excêntrica (reduza o nº de pontos), pernas inclinadas, torção e flambagem lateral de perfis abertos.'));
        return out.filter(Boolean);
      },
    },
    /* ---------------- Calc Travessão X Passante ---------------- */
    {
      id: 'travXP', group: 'Vigas', title: 'Travessão em X passante: viga inteira + 2 meios-braços com mesas', sheet: 'Calc Travessão X Passante',
      inputs: [
        MAT('mat', 'Material das vigas', 'SAE 1020'),
        { k: 'kg', label: 'Capacidade (carga útil)', unit: 'kg', def: 2000 },
        { k: 'A', label: 'A – distância entre pegas no comprimento', unit: 'mm', def: 1200 },
        { k: 'B', label: 'B – distância entre pegas na largura', unit: 'mm', def: 800 },
        { k: 'np', label: 'Nº de pontos de pega que dividem a carga', unit: '–', def: 3 },
        ...secInputs('', 'Seção das vigas (passante e meios-braços)', { sec: 'Tubo quadrado', d1: 100, d2: 150, d3: 6.35 }),
        MAT('matP', 'Material das mesas', 'ASTM A36'),
        { k: 'tp', label: 'tp – espessura de cada mesa', unit: 'mm', def: 6.35 },
        { k: 'bp', label: 'bp – largura da mesa sobre cada braço', unit: 'mm', def: 250 },
        { k: 'ap', label: 'ap – avanço da mesa a partir do centro', unit: 'mm', def: 250 },
        { k: 'zp', label: 'zp – filete mesa × viga', unit: 'mm', def: 6 },
        { k: 'zc', label: 'zc – filete do topo do meio-braço', unit: 'mm', def: 6 },
        { k: 'FEXX', label: 'FEXX – metal de solda', unit: 'MPa', def: 482 },
        { k: 'Nd', label: 'Nd – fator de projeto BTH-1', unit: '–', def: 3 },
      ],
      run(v, c) {
        const m = c.m(v.mat), mp = c.m(v.matP), s = secCalc(v, '');
        if (s.err) return [NOTE(s.err, 'bad')];
        const Lb = Math.hypot(v.A / 2, v.B / 2), th = deg(Math.atan(v.B / v.A)), s0 = s.B / 2 / Math.sin(rad(2 * th)), Lm = Lb - s0, Lc = Lb - v.ap;
        const okAp = v.ap > s0 + 10;
        const massV = ((2 * Lb + 2 * Lm) / 1000) * s.mass, massP = (2 * (2 * v.ap) ** 2 * v.tp * 7.85) / 1e6;
        const F = v.kg * c.g * c.psi, P = F / v.np, q = (s.mass * c.g * c.psi) / 1000;
        const M1 = P * Lc + (q * Lc * Lc) / 2, Vt = P + q * Lb, M2 = P * Lb + (q * Lb * Lb) / 2, M3 = P * Lm + (q * Lm * Lm) / 2, Vr = P + q * Lm;
        const bv = beamVerif(s, m, c, M1, Vt), df = cantDefl(s, c, P, q, Lb);
        const Ic = s.I + 2 * ((v.bp * v.tp ** 3) / 12 + v.bp * v.tp * ((s.H + v.tp) / 2) ** 2), Wc = Ic / (s.H / 2 + v.tp), sc = M2 / Wc, sAc = Math.min(m.sAdm, mp.sAdm);
        const T = M3 / (s.H + v.tp), sm = T / (v.bp * v.tp), aba = Math.max(0, (v.bp - s.B) / 2) / v.tp, abaLim = 0.56 * Math.sqrt(c.E / mp.fy);
        const okZp = v.zp <= Math.min(v.tp, s.tref != null ? s.tref : Infinity);
        const Fw = (0.6 * v.FEXX) / (1.2 * v.Nd), Lw = v.ap - s0, Lt = 2 * Lw + Math.min(v.bp, s.B), fw = T / (Lt * 0.707 * v.zp), LwMin = Math.max(0, (T / (Fw * 0.707 * v.zp) - Math.min(v.bp, s.B)) / 2);
        const fvc = Vr / (2 * s.H * 0.707 * v.zc);
        const ok = [sc <= sAc, sm <= mp.sAdm, aba <= abaLim, okZp, fw <= Fw, fvc <= Fw];
        return [H('D) Geometria'), R('Lb – cada braço', Lb, 'mm'), R('Viga passante = 2·Lb', 2 * Lb, 'mm'), R('θ = atan(B/A)', th, '°'),
          R('s0 = (B seção/2)/sen(2θ)', s0, 'mm', { note: 'do centro até a face da viga passante' }), R('Meio-braço ≈ Lb − s0', Lm, 'mm'), R('Lc = Lb − ap (tubo sozinho)', Lc, 'mm'),
          OK('ap > s0 (a mesa avança sobre o meio-braço)', okAp, okAp ? '' : 'Aumente ap'), R('Massa das vigas', massV, 'kg'), R('Massa das 2 mesas (aprox.)', massP, 'kg'),
          H('E) Seção'), ...secRows(s),
          H('F) Esforços'), R('F = kg·g·ψ', F, 'N'), R('P = F / nº de pontos', P, 'N'), R('q – peso próprio·g·ψ', q, 'N/mm'),
          R('M1 – ponta da mesa = P·Lc + q·Lc²/2', M1, 'N·mm'), R('V no tubo = P + q·Lb', Vt, 'N'), R('M2 – centro da passante = P·Lb + q·Lb²/2', M2, 'N·mm'),
          R('M3 – raiz do meio-braço', M3, 'N·mm'), R('Vr – cortante na raiz do meio-braço', Vr, 'N'),
          H('G) Tubo na ponta da mesa (tubo sozinho)'), ...bv.rows, ...df.rows.map((x) => (x.label && x.label.startsWith('δ =') ? Object.assign({}, x, { note: 'tubo sozinho em todo Lb (conservador)' }) : x)),
          H('H) Seção composta no centro (viga + 2 mesas)'), R('Ic = Ix + 2·[bp·tp³/12 + bp·tp·((H+tp)/2)²]', Ic / 1e4, 'cm⁴'), R('Wc = Ic/(H/2 + tp)', Wc / 1000, 'cm³'),
          R('σ = M2/Wc', sc, 'MPa', { main: true }), R('σadm (menor entre viga e mesa)', sAc, 'MPa'), OK('Verificação da seção composta', ok[0]),
          H('I) Momento do braço dividido passado pelas mesas'), R('T = M3/(H + tp)', T, 'N'), R('σ na mesa = T/(bp·tp)', sm, 'MPa'), OK('Verificação da mesa', ok[1]),
          R('Aba livre da mesa = ((bp − B)/2)/tp', aba, '–', { note: `≤ 0,56·√(E/fy) = ${FT.fmt(abaLim, 3)}` }), OK('Aba livre da mesa comprimida', ok[2]),
          OK('zp ≤ menor espessura', ok[3]), R('Fv adm da solda = 0,6·FEXX/(1,2·Nd)', Fw, 'MPa'), R('Lw = ap − s0 (por borda)', Lw, 'mm'), R('Comprimento de solda = 2·Lw + transversal', Lt, 'mm'),
          R('fw = T/(comprimento·0,707·zp)', fw, 'MPa', { main: true }), OK('Verificação da solda das mesas', ok[4]), R('Lw mínimo por borda', LwMin, 'mm'),
          H('J) Cortante do meio-braço na lateral da passante'), R('fv = Vr/(2·H·0,707·zc)', fvc, 'MPa'), OK('Verificação da solda de cortante', ok[5]),
          H('K) Cargas para olhais'), R('Olhal / manilha CENTRAL', v.kg + massV + massP, 'kg'), R('Olhal / manilha de cada PONTA', v.kg / v.np, 'kg'),
          V('RESULTADO (vigas + mesas + soldas)', okAp ? allOk(bv.ok.flex, bv.ok.tau, bv.ok.vm, bv.ok.wall, df.ok, ...ok) : null),
          NOTE('Mecanismo: o momento de um meio-braço passa ao outro como binário T / −T nas mesas; o cortante vai pela solda do topo. Não coberto: olhal na mesa superior, flexão local da mesa, esmagamento da parede lateral da passante, carga excêntrica, pernas inclinadas.')].filter(Boolean);
      },
    },
    /* ---------------- Calc Travessão Retangular ---------------- */
    {
      id: 'travR', group: 'Vigas', title: 'Travessão retangular: 2 longarinas + viga central', sheet: 'Calc Travessão Retangular',
      inputs: [
        MAT('mat', 'Material', 'SAE 1020'),
        { k: 'kg', label: 'Capacidade (carga útil)', unit: 'kg', def: 2000 },
        { k: 'A', label: 'A – distância entre pegas no comprimento (longarinas)', unit: 'mm', def: 2000 },
        { k: 'B', label: 'B – distância entre longarinas (vão da viga central)', unit: 'mm', def: 1000 },
        { k: 'np', label: 'Nº de pontos de pega que dividem a carga', unit: '–', def: 3 },
        { k: 'rL', label: 'rL – meia largura da viga central na ligação', unit: 'mm', def: 0 },
        { k: 'rC', label: 'rC – meia largura do cubo / chapa do olhal central', unit: 'mm', def: 0 },
        { k: 'cab', label: 'Cabeceiras nas pontas (mesma seção da longarina)?', t: 'sel', opts: ['Sim', 'Não'], def: 'Sim' },
        ...secInputs('L', 'Seção das longarinas (e cabeceiras)', { sec: 'Tubo retangular', d1: 100, d2: 150, d3: 6.35, perfil: 'W 200 x 22,5' }),
        ...secInputs('C', 'Seção da viga central', { sec: 'Tubo retangular', d1: 100, d2: 200, d3: 6.35, perfil: 'W 250 x 25,3' }),
      ],
      run(v, c) {
        const m = c.m(v.mat), sL = secCalc(v, 'L'), sC = secCalc(v, 'C');
        if (sL.err) return [NOTE('Longarina: ' + sL.err, 'bad')];
        if (sC.err) return [NOTE('Viga central: ' + sC.err, 'bad')];
        const La = v.A / 2 - v.rL, Lb = v.B / 2 - v.rC, cab = v.cab === 'Sim';
        const mL = (2 * v.A / 1000) * sL.mass, mCab = cab ? (2 * v.B / 1000) * sL.mass : 0, mC = (v.B / 1000) * sC.mass, mT = mL + mCab + mC;
        const F = v.kg * c.g * c.psi, P = F / v.np, qL = (sL.mass * c.g * c.psi) / 1000, Pc = cab ? (qL * v.B) / 2 : 0;
        const ML = (P + Pc) * La + (qL * La * La) / 2, VL = P + Pc + qL * La;
        const bL = beamVerif(sL, m, c, ML, VL), dL = cantDefl(sL, c, P + Pc, qL, La);
        const Rr = 2 * (P + Pc) + qL * v.A, qC = (sC.mass * c.g * c.psi) / 1000, MC = Rr * Lb + (qC * Lb * Lb) / 2, VC = Rr + qC * Lb;
        const bC = beamVerif(sC, m, c, MC, VC), dC = cantDefl(sC, c, Rr, qC, Lb);
        return [H('D) Geometria e massa'), R('La – balanço da longarina = A/2 − rL', La, 'mm'), R('Lb – balanço da viga central = B/2 − rC', Lb, 'mm'),
          R('Massa das 2 longarinas', mL, 'kg'), R('Massa das 2 cabeceiras', mCab, 'kg'), R('Massa da viga central', mC, 'kg'), R('Massa da estrutura (tara parcial)', mT, 'kg'),
          H('E) Seção – longarina'), ...secRows(sL), H('F) Seção – viga central'), ...secRows(sC),
          H('G) Longarinas (2 balanços de A/2 apoiados na viga central)'), R('F = kg·g·ψ', F, 'N'), R('P = F / nº de pontos', P, 'N'), R('qL – peso próprio·g·ψ', qL, 'N/mm'),
          R('Pcab – meia cabeceira em cada canto = qL·B/2', Pc, 'N'), R('M = (P + Pcab)·L + q·L²/2', ML, 'N·mm', { main: true, note: `${FT.fmt(ML / c.g / 1000, 5)} kgf·m` }), R('V = (P + Pcab) + q·L', VL, 'N'),
          ...bL.rows, ...dL.rows,
          H('H) Viga central (2 balanços de B/2 a partir do olhal)'), R('R – carga de cada longarina = 2·(P + Pcab) + qL·A', Rr, 'N'), R('qC – peso próprio·g·ψ', qC, 'N/mm'),
          R('M = R·L + q·L²/2', MC, 'N·mm', { main: true, note: `${FT.fmt(MC / c.g / 1000, 5)} kgf·m` }), R('V = R + q·L', VC, 'N'), ...bC.rows, ...dC.rows,
          H('I) Cargas para olhais, pinos e ligações'), R('Olhal / manilha CENTRAL', v.kg + mT, 'kg'), R('Olhal / manilha de cada PONTA', v.kg / v.np, 'kg'),
          R('Ligação longarina / viga central – força vertical', Rr / c.g, 'kgf'), R('Ligação – momento (se a longarina for emendada no apoio)', ML / c.g / 1000, 'kgf·m'),
          V('RESULTADO (longarinas + viga central)', allOk(bL.ok.flex, bL.ok.tau, bL.ok.vm, bL.ok.wall, dL.ok, bC.ok.flex, bC.ok.tau, bC.ok.vm, bC.ok.wall, dC.ok)),
          NOTE('Hipóteses: correntes a prumo, CG no centro, pegas nos cantos, longarina contínua apoiada na viga central. Não coberto: soldas e ligações (use as cargas do bloco I), olhais, flambagem lateral de perfil aberto, torção por carga excêntrica.')].filter(Boolean);
      },
    },
    /* ---------------- Calc Gancho ---------------- */
    {
      id: 'gancho', group: 'Ganchos e tenazes', title: 'Ganchos: curvo (Winkler-Bach) e tipo C / Z', sheet: 'Calc Gancho',
      inputs: [
        MAT('mat', 'Material do gancho', 'SAE 1045'),
        { k: 'kg', label: 'Carga de trabalho', unit: 'kg', def: 2000 },
        { k: 'sec', label: 'B) Gancho curvo: seção', t: 'sel', opts: ['Retangular (chapa)', 'Circular (barra)'], def: 'Retangular (chapa)' },
        { k: 'ri', label: 'B) ri – raio interno da curva (≈ abertura/2)', unit: 'mm', def: 35 },
        { k: 't', label: 'B) t – espessura da chapa', unit: 'mm', def: 25.4, show: (v) => v.sec.startsWith('Ret') },
        { k: 'h', label: 'B) h – altura radial da seção crítica', unit: 'mm', def: 90, show: (v) => v.sec.startsWith('Ret') },
        { k: 'd', label: 'B) d – diâmetro da barra', unit: 'mm', def: 25.4, show: (v) => !v.sec.startsWith('Ret') },
        { k: 'hs', label: 'B) Haste: largura da chapa (ou Ø da barra)', unit: 'mm', def: 50 },
        { k: 'secC', label: 'C) Gancho C / Z: seção', t: 'sel', opts: ['Retangular (chapa)', 'Circular (barra)', 'Manual (A e W)'], def: 'Retangular (chapa)' },
        { k: 'dC', label: 'C) d – eixo da coluna até a linha da carga', unit: 'mm', def: 250 },
        { k: 'bC', label: 'C) b – largura no plano do gancho (ou Ø)', unit: 'mm', def: 150 },
        { k: 'tC', label: 'C) t – espessura da chapa', unit: 'mm', def: 25.4, show: (v) => v.secC.startsWith('Ret') },
        { k: 'AC', label: 'C) A manual', unit: 'mm²', def: 0, show: (v) => v.secC.startsWith('Man') },
        { k: 'WC', label: 'C) W manual (no plano do gancho)', unit: 'mm³', def: 0, show: (v) => v.secC.startsWith('Man') },
        { k: 'riC', label: 'C) ri – raio interno dos cantos (0 = canto vivo)', unit: 'mm', def: 60 },
      ],
      run(v, c) {
        const m = c.m(v.mat), F = v.kg * c.g * c.psi;
        const curved = (rect, A, hh, ri, M) => {
          const ro = ri + hh, rc = ri + hh / 2, rn = rect ? hh / Math.log(ro / ri) : (rc + Math.sqrt(rc * rc - (hh / 2) ** 2)) / 2, e = rc - rn;
          return { ro, rc, rn, e, si: F / A + (M * (rn - ri)) / (A * e * ri), so: F / A - (M * (ro - rn)) / (A * e * ro) };
        };
        const rect = v.sec.startsWith('Ret'), A = rect ? v.h * v.t : (PI * v.d * v.d) / 4, hh = rect ? v.h : v.d, rc0 = v.ri + hh / 2, M = F * rc0;
        const k = curved(rect, A, hh, v.ri, M);
        const I = rect ? (v.t * v.h ** 3) / 12 : (PI * v.d ** 4) / 64, sStr = F / A + (M * (hh / 2)) / I, Ki = (k.si - F / A) / (sStr - F / A);
        const tau = (rect ? 1.5 : 4 / 3) * F / A, sh = F / (rect ? v.hs * v.t : (PI * v.hs * v.hs) / 4);
        const okB = [k.si <= m.sAdm, Math.abs(k.so) <= m.sAdm, tau <= m.tAdm, sh <= m.sAdm];
        const tC = ['Retangular (chapa)', 'Circular (barra)', 'Manual (A e W)'].indexOf(v.secC) + 1;
        const AC = [v.bC * v.tC, (PI * v.bC * v.bC) / 4, +v.AC][tC - 1], WC = [(v.tC * v.bC * v.bC) / 6, (PI * v.bC ** 3) / 32, +v.WC][tC - 1];
        const out = [R('F = kg·g·ψ', F, 'N'), R('σy', m.fy, 'MPa'), R('σadm = σy/FS', m.sAdm, 'MPa'), R('τadm', m.tAdm, 'MPa'),
          H('B) Gancho curvo – viga curva (Winkler-Bach)'), R('A – seção crítica', A, 'mm²'), R('ro = ri + h', k.ro, 'mm'), R('rc = ri + h/2', k.rc, 'mm'),
          R('rn – linha neutra', k.rn, 'mm', { note: rect ? 'h / ln(ro/ri)' : '[rc + √(rc² − c²)] / 2' }), R('e = rc − rn', k.e, 'mm'), R('M = F·rc', M, 'N·mm'),
          R('σi – borda interna (tração)', k.si, 'MPa', { main: true, note: `utilização ${FT.fmt((k.si / m.sAdm) * 100, 3)} % | FS real ${FT.fmt(m.fy / k.si, 3)}` }), OK('Borda interna (σi ≤ σadm)', okB[0]),
          R('σo – borda externa (compressão)', k.so, 'MPa'), OK('Borda externa (|σo| ≤ σadm)', okB[1]),
          R('σ pela viga reta (comparação)', sStr, 'MPa', { note: `fator de curvatura Ki = ${FT.fmt(Ki, 3)}` }),
          R('τ no fundo da curva = k·F/A', tau, 'MPa', { note: rect ? 'k = 1,5' : 'k = 4/3' }), OK('Fundo da curva', okB[2]),
          R('σ na haste = F/A haste', sh, 'MPa'), OK('Haste (olhal da haste: ver Pino e olhal)', okB[3]), V('RESULTADO GANCHO CURVO', okB.every(Boolean))];
        if (!(AC > 0 && WC > 0)) out.push(H('C) Gancho tipo C / Z'), NOTE('Informe A e W.', 'bad'));
        else {
          const MC = F * v.dC, sc = F / AC + MC / WC, sb = (F * Math.max(0, v.dC - v.bC / 2)) / WC, tb = (tC === 2 ? 4 / 3 : 1.5) * F / AC;
          let si = null;
          if (tC !== 3 && v.riC > 0) { const A2 = tC === 1 ? v.bC * v.tC : (PI * v.bC * v.bC) / 4; si = curved(tC === 1, A2, v.bC, v.riC, MC); }
          const okC = [sc <= m.sAdm, sb <= m.sAdm && tb <= m.tAdm, si ? si.si <= m.sAdm : null];
          out.push(H('C) Gancho tipo C / Z (carga deslocada da coluna)'), R('A', AC, 'mm²'), R('W no plano', WC, 'mm³'), R('M = F·d', MC, 'N·mm'),
            R('σ na coluna = F/A + M/W', sc, 'MPa', { main: true, note: `utilização ${FT.fmt((sc / m.sAdm) * 100, 3)} %` }), OK('Coluna', okC[0]),
            R('σ na raiz do braço = F·(d − b/2)/W', sb, 'MPa'), R('τ no braço = k·F/A', tb, 'MPa'), OK('Braço', okC[1]),
            si ? R('σi no canto (viga curva, M e F inteiros)', si.si, 'MPa', { note: `rn = ${FT.fmt(si.rn, 4)} mm | e = ${FT.fmt(si.e, 4)} mm` }) : NOTE('Canto vivo ou seção manual: verificar o canto à parte.', 'warn'),
            OK('Cantos', okC[2]),
            V('RESULTADO GANCHO C / Z', okC[0] === false || okC[1] === false || okC[2] === false ? false : okC[2] == null ? null : true));
        }
        out.push(NOTE(`Aplica ψ = ${FT.fmt(c.psi, 3)}. Carga passando pelo centro de curvatura. Não coberto: seção trapezoidal, ganchos forjados padronizados (DIN 15401: selecionar pelo catálogo), fadiga, trava de segurança, deformação.`));
        return out;
      },
    },
    /* ---------------- Calc Tenaz ---------------- */
    {
      id: 'tenaz', group: 'Ganchos e tenazes', title: 'Tenaz tipo tesoura (atrito): aperto, escorregamento, braço, pino e elos', sheet: 'Calc Tenaz',
      inputs: [
        MAT('mat', 'Material dos braços (e elos)', 'SAE 1045'),
        { k: 'kg', label: 'W – capacidade (peso da peça)', unit: 'kg', def: 1000 },
        { k: 'psi', label: 'Aplicar ψ nas verificações estruturais?', t: 'sel', opts: ['Sim', 'Não'], def: 'Sim' },
        { k: 'mu', label: 'μ – atrito garra / peça', unit: '–', def: 0.35 },
        { k: 'S', label: 'S – fator de segurança ao escorregamento', unit: '–', def: 2 },
        { k: 'h1', label: 'h1 – pino central até a articulação superior', unit: 'mm', def: 300 },
        { k: 'b1', label: 'b1 – eixo até a articulação superior', unit: 'mm', def: 150 },
        { k: 'al', label: 'α – elo superior com a vertical', unit: '°', def: 30 },
        { k: 'h2', label: 'h2 – pino central até o contato das garras', unit: 'mm', def: 100 },
        { k: 'b2', label: 'b2 – eixo até a face de contato (meia largura da peça)', unit: 'mm', def: 250 },
        { k: 't', label: 'Braço: t – espessura da chapa', unit: 'mm', def: 25.4 },
        { k: 'Hb', label: 'Braço: Hb – altura na seção do pino', unit: 'mm', def: 120 },
        { k: 'dh', label: 'Braço: dh – furo do pino central', unit: 'mm', def: 41 },
        MAT('matP', 'Material do pino', 'SAE 1045'),
        { k: 'd', label: 'Pino: d – diâmetro', unit: 'mm', def: 40 },
        { k: 'n', label: 'Pino: n – planos de corte', unit: '–', def: 1 },
        { k: 'ne', label: 'Elo: nº de chapas', unit: '–', def: 2 },
        { k: 'te', label: 'Elo: te – espessura de cada chapa', unit: 'mm', def: 12.7 },
        { k: 'we', label: 'Elo: we – largura no furo', unit: 'mm', def: 60 },
        { k: 'de', label: 'Elo: de – diâmetro do furo', unit: 'mm', def: 26 },
        { k: 'Ac', label: 'Garra: Ac – área de contato', unit: 'mm²', def: 3000 },
      ],
      run(v, c) {
        if (!(v.h2 > 0)) return [NOTE('Informe h2.', 'bad')];
        const m = c.m(v.mat), mp = c.m(v.matP), Wc = v.kg * c.g * (v.psi === 'Sim' ? c.psi : 1), a = rad(v.al);
        const T = Wc / (2 * Math.cos(a)), Th = T * Math.sin(a), N = (Wc / (2 * v.h2)) * (v.b1 + v.b2 + v.h1 * Math.tan(a));
        const fs = (2 * v.mu * N) / Wc, Rp = N + Th, M = (Wc / 2) * v.b1 + Th * v.h1;
        const Wn = (v.t * (v.Hb ** 3 - v.dh ** 3)) / (6 * v.Hb), sb = M / Wn, sbr = Rp / (v.dh * v.t);
        const tp = Rp / (v.n * PI * v.d * v.d / 4), se = (v.we - v.de) * v.te * v.ne > 0 ? T / (v.ne * (v.we - v.de) * v.te) : null;
        const ok = [fs >= v.S, sb <= m.sAdm, sbr <= m.sAdm, tp <= mp.tAdm, se != null && se <= m.sAdm];
        return [H('C) Esforços (equilíbrio de cada braço em torno do pino central)'), R(`Wc = kg·g${v.psi === 'Sim' ? '·ψ' : ''}`, Wc, 'N'),
          R('T – tração em cada elo = Wc/(2·cos α)', T, 'N'), R('Th = T·sen α', Th, 'N'),
          R('N – aperto em cada garra = (Wc/2h2)·(b1 + b2 + h1·tg α)', N, 'N', { main: true, note: `${FT.fmt(N / c.g, 5)} kgf por garra` }),
          R('Relação de aperto N/(Wc/2)', N / (Wc / 2), '–', { note: 'só depende da geometria' }),
          R('Fator ao escorregamento = 2·μ·N/Wc', fs, '–', { main: true, note: `μ mínimo para S: ${FT.fmt((v.S * Wc) / (2 * N), 3)}` }), OK(`Escorregamento (≥ S = ${FT.fmt(v.S, 3)})`, ok[0]),
          R('R – força no pino central = N + Th', Rp, 'N', { note: `${FT.fmt(Rp / c.g, 5)} kgf (vertical nula por simetria)` }),
          R('M no braço (seção do pino) = Wc/2·b1 + Th·h1', M, 'N·mm', { note: `${FT.fmt(M / c.g / 1000, 5)} kgf·m | conferência N·h2 − Wc/2·b2 = ${FT.fmt((N * v.h2 - (Wc / 2) * v.b2) / c.g / 1000, 5)} kgf·m` }),
          H('D) Braço (chapa) no furo do pino'), R('Wn = t·(Hb³ − dh³)/(6·Hb)', Wn, 'mm³'), R('σ = M/Wn', sb, 'MPa', { main: true, note: `utilização ${FT.fmt((sb / m.sAdm) * 100, 3)} %` }),
          R('σadm', m.sAdm, 'MPa'), OK('Flexão do braço', ok[1]), R('Hb mínimo (sem furo) = √(6M/(t·σadm))', Math.sqrt((6 * M) / (v.t * m.sAdm)), 'mm'),
          R('σb – esmagamento no furo = R/(dh·t)', sbr, 'MPa'), OK('Esmagamento (≤ 1,0·σadm)', ok[2]),
          H('E) Pino central'), R('τ = R/(n·π·d²/4)', tp, 'MPa', { main: true }), R('τadm do pino', mp.tAdm, 'MPa'), OK('Pino', ok[3], `d mínimo = ${FT.fmt(Math.sqrt((4 * Rp) / (v.n * PI * mp.tAdm)), 3)} mm`),
          H('F) Elos superiores'), se == null ? NOTE('Confira os dados do elo.', 'bad') : R('σ na seção líquida = T/(nº·(we − de)·te)', se, 'MPa'), OK('Elo (pinos dos elos: Pino e olhal com a carga T)', ok[4]),
          H('G) Garras'), R('p – pressão de contato = N/Ac', v.Ac > 0 ? N / v.Ac : null, 'MPa', { note: 'compare com o que a peça aceita sem marcar' }),
          V('RESULTADO (escorregamento + braço + pino + elo)', ok.every(Boolean)),
          NOTE('Equilíbrio estático e atrito de Coulomb; tensões pelo escoamento (σy/FS). O escorregamento não depende de ψ (o aperto cresce com a carga). S não é valor de norma (ASME B30.20 / BTH-1). Não coberto: peso próprio da tenaz, flexão fora do plano, fadiga, trava, peças com faces inclinadas e variação de μ.')];
      },
    },
    /* ---------------- Calc Cisalhamento Pino ---------------- */
    {
      id: 'cisal', group: 'Ligações', title: 'A) Cisalhamento puro na seção', sheet: 'Calc Cisalhamento Pino',
      inputs: [
        MAT('mat', 'Material'), { k: 'kg', label: 'Carga', unit: 'kg', def: 600 }, { k: 'n', label: 'Nº de planos de corte', unit: '–', def: 1 },
        { k: 'tipo', label: 'Seção', t: 'sel', opts: ['CÍRCULO', 'RETANGULAR', 'QUADRADA', 'TRIÂNGULO', 'TUBO CIRCULAR', 'TUBO RETANGULAR', 'TUBO QUADRADO'], def: 'CÍRCULO' },
        { k: 'd1', label: (v) => ({ 'CÍRCULO': 'D – diâmetro', RETANGULAR: 'b – base', QUADRADA: 'a – lado', 'TRIÂNGULO': 'b – base', 'TUBO CIRCULAR': 'D – diâmetro externo', 'TUBO RETANGULAR': 'B – base externa', 'TUBO QUADRADO': 'a – lado externo' })[v.tipo], unit: 'mm', def: 50 },
        { k: 'd2', label: (v) => (v.tipo === 'TUBO RETANGULAR' ? 'H – altura externa' : 'h – altura'), unit: 'mm', def: 18, show: (v) => ['RETANGULAR', 'TRIÂNGULO', 'TUBO RETANGULAR'].includes(v.tipo) },
        { k: 'e', label: 'e – espessura da parede', unit: 'mm', def: 3, show: (v) => v.tipo.startsWith('TUBO') },
      ],
      run(v, c) {
        const m = c.m(v.mat), { d1, d2, e } = v;
        const A = { 'CÍRCULO': (PI * d1 * d1) / 4, RETANGULAR: d1 * d2, QUADRADA: d1 * d1, 'TRIÂNGULO': (d1 * d2) / 2, 'TUBO CIRCULAR': (PI / 4) * (d1 * d1 - (d1 - 2 * e) ** 2), 'TUBO RETANGULAR': d1 * d2 - (d1 - 2 * e) * (d2 - 2 * e), 'TUBO QUADRADO': d1 * d1 - (d1 - 2 * e) ** 2 }[v.tipo];
        const F = v.kg * c.g * c.psi, tau = F / (v.n * A);
        return [R('Área A', A, 'mm²'), R('Força de cálculo F = kg·g·ψ', F, 'N'), R('τ = F/(n·A)', tau, 'MPa', { main: true }), R('τadm', m.tAdm, 'MPa', { note: `σy = ${FT.fmt(m.fy, 4)} MPa` }),
          R('Utilização τ/τadm', tau / m.tAdm, '–', { note: `FS real = ${FT.fmt((m.fy * c.tau) / tau, 3)}` }), OK('Verificação', tau <= m.tAdm), R('Área mínima necessária', F / (v.n * m.tAdm), 'mm²'),
          NOTE(`Aplica ψ = ${FT.fmt(c.psi, 3)}.`)];
      },
    },
    {
      id: 'pino', group: 'Ligações', title: 'B) Pino e chapa com furo (olhal)', sheet: 'Calc Cisalhamento Pino',
      inputs: [
        MAT('matP', 'Material do pino'), MAT('matC', 'Material da chapa'), { k: 'kg', label: 'Carga', unit: 'kg', def: 1200 },
        { k: 'd', label: 'd – diâmetro do pino', unit: 'mm', def: 12 }, { k: 'n', label: 'n – planos de corte do pino', unit: '–', def: 2 },
        { k: 't', label: 't – espessura que apoia no pino', unit: 'mm', def: 15.88 }, { k: 'w', label: 'w – largura da chapa no furo', unit: 'mm', def: 50 },
        { k: 'e', label: 'e – centro do furo à borda', unit: 'mm', def: 18 }, { k: 'fb', label: 'Fator de esmagamento (× σadm)', unit: '–', def: 1 },
      ],
      run(v, c) {
        const mp = c.m(v.matP), mc = c.m(v.matC), F = v.kg * c.g * c.psi;
        const t1 = F / (v.n * PI * v.d * v.d / 4), sb = F / (v.d * v.t), sn = F / ((v.w - v.d) * v.t), tr = F / (2 * v.t * (v.e - v.d / 2));
        const ok = [t1 <= mp.tAdm, sb <= v.fb * mc.sAdm, sn <= mc.sAdm, tr <= mc.tAdm];
        return [R('Força de cálculo F = kg·g·ψ', F, 'N'), R('σadm da chapa', mc.sAdm, 'MPa'), R('τadm da chapa', mc.tAdm, 'MPa'), R('τadm do pino', mp.tAdm, 'MPa'),
          H('Verificações'),
          R('1) Corte do pino τ = F/(n·π·d²/4)', t1, 'MPa', { note: `FS real = ${FT.fmt((mp.fy * c.tau) / t1, 3)}` }), OK('verificação', ok[0]),
          R('2) Esmagamento σb = F/(d·t)', sb, 'MPa', { note: `FS real = ${FT.fmt(mc.fy / sb, 3)}` }), OK('verificação (≤ fator·σadm)', ok[1]),
          R('3) Tração na seção líquida σ = F/((w−d)·t)', sn, 'MPa', { note: `FS real = ${FT.fmt(mc.fy / sn, 3)} (sem concentração de tensão)` }), OK('verificação', ok[2]),
          R('4) Rasgamento τ = F/(2·t·(e − d/2))', tr, 'MPa', { note: `FS real = ${FT.fmt((mc.fy * c.tau) / tr, 3)} (simplificado)` }), OK('verificação', ok[3]),
          V('VERIFICAÇÃO GERAL (pino e chapa)', ok.every(Boolean)),
          NOTE(`Aplica ψ = ${FT.fmt(c.psi, 3)}. Fórmulas simplificadas, não as da ASME BTH-1 para ligação por pino (pendência conhecida).`)];
      },
    },
    {
      id: 'parafuso', group: 'Ligações', title: 'C) Parafusos ISO 898-1 (8.8, 10.9, 12.9)', sheet: 'Calc Cisalhamento Pino',
      inputs: [
        { k: 'cls', label: 'Classe de resistência', t: 'sel', opts: Object.keys(BOLT_CLASSES), def: '8.8' },
        { k: 'bit', label: 'Bitola (rosca métrica grossa)', t: 'sel', opts: Object.keys(BOLTS), def: 'M16' },
        { k: 'np', label: 'Nº de parafusos que dividem a carga', unit: '–', def: 1 },
        { k: 'kgT', label: 'Carga de tração total', unit: 'kg', def: 0 }, { k: 'kgV', label: 'Carga de cisalhamento total', unit: 'kg', def: 1000 },
        { k: 'pl', label: 'Nº de planos de corte por parafuso', unit: '–', def: 1 },
        { k: 'rosca', label: 'O plano de corte passa pela rosca?', t: 'sel', opts: ['Não', 'Sim'], def: 'Não' },
      ],
      run(v, c) {
        const cl = BOLT_CLASSES[v.cls], [d, p] = BOLTS[v.bit];
        const as = As(d, p), ah = (PI * d * d) / 4, Ac = v.rosca === 'Sim' ? as : ah;
        const sAdm = cl.Rp / c.FS, tAdm = sAdm * c.tau;
        const Ft = (v.kgT * c.g * c.psi) / v.np, Fv = (v.kgV * c.g * c.psi) / v.np;
        const s = Ft / as, t = Fv / (v.pl * Ac), seq = Math.sqrt(s * s + 3 * t * t);
        const ok = [s <= sAdm, t <= tAdm, seq <= sAdm];
        return [R('d – diâmetro nominal', d, 'mm'), R('P – passo', p, 'mm'), R('As = π/4·(d − 0,9382·P)²', as, 'mm²'), R('Área de corte usada', Ac, 'mm²'),
          R('Rp0,2 (escoamento mínimo)', cl.Rp, 'MPa', { note: `Rm = ${cl.Rm} MPa | ${cl.HRC} HRC` }), R('σadm = Rp0,2/FS', sAdm, 'MPa'), R('τadm = razão·σadm', tAdm, 'MPa'),
          R('Ft por parafuso = kg·g·ψ/n', Ft, 'N'), R('Fv por parafuso = kg·g·ψ/n', Fv, 'N'),
          H('Verificações'), R('1) Tração σ = Ft/As', s, 'MPa', { main: true }), OK('verificação', ok[0]),
          R('2) Cisalhamento τ = Fv/(planos·A)', t, 'MPa', { main: true }), OK('verificação', ok[1]),
          R('3) Combinada σeq = √(σ² + 3τ²)', seq, 'MPa', { main: true, note: seq > 0 ? `FS real = ${FT.fmt(cl.Rp / seq, 3)}` : '' }), OK('verificação', ok[2]),
          V('VERIFICAÇÃO GERAL (parafuso)', ok.every(Boolean)),
          R('Carga de prova Fp = Sp·As', cl.Sp * as, 'N', { note: `= ${FT.fmt((cl.Sp * as) / 9.80665, 5)} kgf (ensaio, não trabalho)` }),
          NOTE(`Aplica ψ = ${FT.fmt(c.psi, 3)}. Não considera pré-carga, fadiga, alavanca (prying) nem esmagamento da chapa. 12.9: evitar zincagem eletrolítica e solda.`)];
      },
    },
    /* ---------------- Calc Forças / Decomposição ---------------- */
    {
      id: 'eslinga', group: 'Forças', title: 'Eslinga / tirante: pernas iguais e diferentes', sheet: 'Calc Forças (A) e Calc Decomposição de Forças',
      inputs: [
        { k: 'kg', label: 'Carga vertical', unit: 'kg', def: 1000 }, { k: 'th', label: 'θ – ângulo a partir da horizontal', unit: '°', def: 60 },
        { k: 'n', label: 'Nº de pernas que dividem a carga', unit: '–', def: 2 },
        { k: 'th1', label: 'Duas pernas diferentes: θ1', unit: '°', def: 60 }, { k: 'th2', label: 'Duas pernas diferentes: θ2', unit: '°', def: 45 },
      ],
      run(v, c) {
        const F = v.kg * c.g * c.psi, T = F / (v.n * Math.sin(rad(v.th)));
        const W = v.kg * c.g, s12 = Math.sin(rad(v.th1 + v.th2));
        const T1 = (W * Math.cos(rad(v.th2))) / s12, T2 = (W * Math.cos(rad(v.th1))) / s12;
        return [H(`Pernas iguais (com ψ = ${FT.fmt(c.psi, 3)}, como a Calc Forças)`), R('Peso kg·g', W, 'N'), R('Força de cálculo F = kg·g·ψ', F, 'N'),
          R('Tração por perna T = F/(n·sen θ)', T, 'N', { main: true, note: `${FT.fmt(T / c.g, 5)} kgf | fator ${FT.fmt(1 / Math.sin(rad(v.th)), 3)}×` }),
          R('Horizontal por perna H = F/(n·tan θ)', F / (v.n * Math.tan(rad(v.th))), 'N', { note: 'Compressão no travessão / estrutura' }), R('Vertical por perna V = F/n', F / v.n, 'N'),
          v.th < 30 ? NOTE('Ângulo abaixo de 30°: evitar (força na perna dobra).', 'bad') : null,
          v.n >= 4 ? NOTE('Com 4 pernas, considere só 2 carregando (pernas nunca dividem por igual).', 'warn') : null,
          H('Duas pernas com ângulos diferentes (sem ψ, como a Decomposição)'),
          R('T1 = F·cos θ2 / sen(θ1+θ2)', T1, 'N', { note: `${FT.fmt(T1 / c.g, 5)} kgf` }), R('T2 = F·cos θ1 / sen(θ1+θ2)', T2, 'N', { note: `${FT.fmt(T2 / c.g, 5)} kgf` }),
          R('Horizontal H = T1·cos θ1', T1 * Math.cos(rad(v.th1)), 'N'), NOTE('A perna mais em pé (maior θ) carrega mais.')].filter(Boolean);
      },
    },
    {
      id: 'decomp', group: 'Forças', title: 'Decomposição, resultante e plano inclinado', sheet: 'Calc Decomposição de Forças',
      inputs: [
        { k: 'F', label: 'F – força', unit: 'kgf', def: 1000 }, { k: 'th', label: 'θ – ângulo com a horizontal', unit: '°', def: 30 },
        { k: 'Fx', label: 'Resultante: Fx', unit: 'kgf', def: 300 }, { k: 'Fy', label: 'Resultante: Fy', unit: 'kgf', def: 400 },
        { k: 'P', label: 'Plano inclinado: peso P', unit: 'kgf', def: 1000 }, { k: 'al', label: 'Plano inclinado: α', unit: '°', def: 20 }, { k: 'mu', label: 'Plano inclinado: atrito μ', unit: '–', def: 0.15 },
      ],
      run(v, c) {
        const R2 = Math.hypot(v.Fx, v.Fy), Fp = v.P * Math.sin(rad(v.al)), Nn = v.P * Math.cos(rad(v.al));
        return [H('Componentes'), R('Fx = F·cos θ', v.F * Math.cos(rad(v.th)), 'kgf'), R('Fy = F·sen θ', v.F * Math.sin(rad(v.th)), 'kgf'),
          H('Resultante'), R('R = √(Fx² + Fy²)', R2, 'kgf', { main: true, note: `${FT.fmt(R2 * c.g, 5)} N` }), R('θ = arctan(Fy/Fx)', deg(Math.atan2(v.Fy, v.Fx)), '°'),
          H('Plano inclinado'), R('Fp = P·sen α (paralela)', Fp, 'kgf'), R('N = P·cos α (normal)', Nn, 'kgf'),
          R('Para puxar para cima = Fp + μN', Fp + v.mu * Nn, 'kgf', { main: true }), R('Para segurar = Fp − μN (mín. 0)', Math.max(Fp - v.mu * Nn, 0), 'kgf'),
          NOTE('Não aplica o fator dinâmico ψ.')];
      },
    },
    {
      id: 'alavanca', group: 'Forças', title: 'Alavancas (3 classes), força inclinada e reações com balanço', sheet: 'Calc Forças (B a G)',
      inputs: [
        { k: 'cls', label: 'Classe', t: 'sel', opts: ['Interfixa (apoio no meio)', 'Inter-resistente (carga no meio)', 'Interpotente (força no meio)'], def: 'Interfixa (apoio no meio)' },
        { k: 'R', label: 'R – carga a vencer', unit: 'kgf', def: 500 }, { k: 'a', label: 'a – braço da força (apoio → F)', unit: 'mm', def: 1000 }, { k: 'b', label: 'b – braço da carga (apoio → R)', unit: 'mm', def: 100 },
        { k: 'Fi', label: 'Força inclinada: F', unit: 'kgf', def: 100 }, { k: 'Li', label: 'Força inclinada: L', unit: 'mm', def: 500 }, { k: 'be', label: 'Força inclinada: β (força × alavanca)', unit: '°', def: 60 },
        { k: 'P', label: 'Viga com balanço: carga P', unit: 'N', def: 2500 }, { k: 'Lab', label: 'Viga com balanço: distância A–B', unit: 'mm', def: 374 }, { k: 'x', label: 'Viga com balanço: posição da carga a partir de A', unit: 'mm', def: 806 },
      ],
      run(v, c) {
        const k = ['Interfixa (apoio no meio)', 'Inter-resistente (carga no meio)', 'Interpotente (força no meio)'].indexOf(v.cls);
        const F = (v.R * v.b) / v.a;
        const reac = [v.R + F, v.R - F, F - v.R][k];
        const MF = [v.R * v.b, F * Math.abs(v.a - v.b), v.R * Math.abs(v.b - v.a)][k] * c.g;
        const RB = (v.P * v.x) / v.Lab, RA = v.P - RB, Mm = v.x > v.Lab ? v.P * (v.x - v.Lab) : (v.P * v.x * (v.Lab - v.x)) / v.Lab;
        return [H('Alavanca: F·a = R·b (sem ψ)'), R('F = R·b/a (força necessária)', F, 'kgf', { main: true, note: `${FT.fmt(F * c.g, 5)} N` }), R('Reação no apoio', reac, 'kgf'),
          R('Vantagem mecânica a/b', v.a / v.b, '×'), R('Momento fletor máximo na alavanca', MF, 'N·mm', { note: ['no apoio', 'no ponto da carga', 'no ponto da força'][k] }),
          H('Força inclinada: M = F·L·sen β'), R('M', v.Fi * v.Li * Math.sin(rad(v.be)), 'kgf·mm', { note: `${FT.fmt((v.Fi * v.Li * Math.sin(rad(v.be)) * c.g) / 1000, 4)} N·m` }),
          R('Braço efetivo L·sen β', v.Li * Math.sin(rad(v.be)), 'mm'), R('Aproveitamento sen β', Math.sin(rad(v.be)), '–'),
          H('Reações em viga com carga concentrada (inclui balanço)'), R('RB = P·x/L', RB, 'N'), R('RA = P − RB', RA, 'N', { note: RA < 0 ? 'Negativo: A puxa para baixo' : '' }),
          R('Momento máximo', Mm, 'N·mm', { note: v.x > v.Lab ? 'no apoio B (balanço)' : 'sob a carga' })];
      },
    },
    /* ---------------- Calc Flambagem ---------------- */
    {
      id: 'flamb', group: 'Flambagem', title: 'Flambagem de barra comprimida (Euler, BTH-1, NBR 8800, EN 1993)', sheet: 'Calc Flambagem',
      inputs: [
        MAT('mat', 'Material'),
        { k: 'cond', label: 'Condição de apoio', t: 'sel', opts: FT.buckCases.map((c) => c[1]), def: FT.buckCases[0][1] },
        { k: 'K', label: 'K manual (opcional)', unit: '–', def: 0 },
        { k: 'L', label: 'L – comprimento destravado', unit: 'mm', def: 2000 }, { k: 'A', label: 'A – área da seção', unit: 'cm²', def: 15 },
        { k: 'r', label: 'r – MENOR raio de giração', unit: 'cm', def: 3.07 }, { k: 'kg', label: 'Carga de compressão (sem majorar)', unit: 'kg', def: 5000 },
        { k: 'cat', label: 'Categoria BTH-1', t: 'sel', opts: ['A', 'B'], def: 'B' }, { k: 'gf', label: 'γf – majoração (NBR/EN)', unit: '–', def: 1.4 },
        { k: 'Q', label: 'Q – flambagem local', unit: '–', def: 1 }, { k: 'curve', label: 'Curva EN 1993-1-1', t: 'sel', opts: ['a0', 'a', 'b', 'c', 'd'], def: 'c' },
      ],
      run(v, c) {
        const m = c.m(v.mat), cs = FT.buckCases.find((x) => x[1] === v.cond);
        const K = v.K > 0 ? v.K : cs[3], P = v.kg * c.g;
        const o = FT.memberBuckling({ P, A: v.A * 100, r: v.r * 10, L: v.L, K, fy: m.fy, E: c.E, Nd: FT.bthNd[v.cat], gf: v.gf, Q: v.Q, curve: v.curve });
        return buckRows(o, m, c, K, cs);
      },
    },
    /* ---------------- Calc Torque ---------------- */
    {
      id: 'torque', group: 'Torque', title: 'Torque, motorredutor, torção de eixo, aperto de parafuso e giro', sheet: 'Calc Torque',
      inputs: [
        { k: 'F', label: 'A) F – força', unit: 'kgf', def: 20 }, { k: 'd', label: 'A) d – braço', unit: 'mm', def: 300 },
        { k: 'P', label: 'B) Potência do motor', unit: 'cv', def: 2 }, { k: 'n', label: 'B) Rotação do motor', unit: 'rpm', def: 1750 }, { k: 'i', label: 'B) Redução i', unit: ':1', def: 40 }, { k: 'eta', label: 'B) Rendimento η', unit: '–', def: 0.9 },
        MAT('mat', 'C) Material do eixo'), { k: 'T', label: 'C) T – torque no eixo', unit: 'N·m', def: 500 }, { k: 'D', label: 'C) D – diâmetro externo', unit: 'mm', def: 50 },
        { k: 'di', label: 'C) d – diâmetro interno (0 = maciço)', unit: 'mm', def: 0 }, { k: 'Le', label: 'C) L – comprimento torcido', unit: 'mm', def: 1000 }, { k: 'G', label: 'C) G – módulo de cisalhamento', unit: 'MPa', def: 80000 },
        { k: 'cls', label: 'D) Classe do parafuso', t: 'sel', opts: Object.keys(BOLT_CLASSES), def: '8.8' }, { k: 'bit', label: 'D) Bitola', t: 'sel', opts: Object.keys(BOLTS), def: 'M16' },
        { k: 'Kt', label: 'D) K – fator de torque', unit: '–', def: 0.2 }, { k: 'pc', label: 'D) Pré-carga (% da carga de prova)', unit: '%', def: 75 },
        { k: 'Pg', label: 'E) Peso da carga que gira', unit: 'kgf', def: 2000 }, { k: 'ex', label: 'E) e – excentricidade do CG', unit: 'mm', def: 50 }, { k: 'fs', label: 'E) Fator de serviço', unit: '–', def: 1.5 },
      ],
      run(v, c) {
        const T = (v.F * v.d) / 1000, Pk = v.P * 0.7355, Tm = (9550 * Pk) / v.n, Ts = Tm * v.i * v.eta;
        const m = c.m(v.mat), J = (PI * (v.D ** 4 - v.di ** 4)) / 32, Wt = J / (v.D / 2), tau = (v.T * 1000) / Wt;
        const th = deg((v.T * 1000 * v.Le) / (v.G * J)), Dmin = ((16 * v.T * 1000) / (PI * m.tAdm)) ** (1 / 3);
        const cl = BOLT_CLASSES[v.cls], [db, pb] = BOLTS[v.bit], as = As(db, pb), Fp = cl.Sp * as, Fi = (v.pc / 100) * Fp, Ta = (v.Kt * db * Fi) / 1000;
        const Tg = (v.Pg * v.ex) / 1000, TgN = Tg * c.g;
        return [H('A) T = F·d'), R('T', T, 'kgf·m', { main: true }), R('T', T * c.g, 'N·m'), R('T', T * 100, 'kgf·cm'),
          H('B) T = 9.550·P/n'), R('P', Pk, 'kW'), R('T motor', Tm, 'N·m'), R('n saída = n/i', v.n / v.i, 'rpm'), R('T saída = T·i·η', Ts, 'N·m', { main: true, note: `${FT.fmt(Ts / c.g, 4)} kgf·m` }),
          H('C) Torção de eixo'), R('J = π(D⁴ − d⁴)/32', J, 'mm⁴'), R('Wt = J/(D/2)', Wt, 'mm³'), R('τ = T/Wt', tau, 'MPa', { main: true }), R('τadm', m.tAdm, 'MPa'),
          OK('verificação (τ ≤ τadm)', tau <= m.tAdm, `utilização ${FT.fmt(tau / m.tAdm, 3)}`), R('θ = T·L/(G·J)', th, 'graus', { note: `${FT.fmt(th / (v.Le / 1000), 3)} °/m` }), R('D mínimo (maciço)', Dmin, 'mm'),
          H('D) Aperto: T = K·d·Fi'), R('As', as, 'mm²'), R('Fp = Sp·As', Fp, 'N'), R('Fi = %·Fp', Fi, 'N', { note: `${FT.fmt(Fi / c.g, 5)} kgf` }), R('T de aperto', Ta, 'N·m', { main: true, note: `${FT.fmt(Ta / c.g, 4)} kgf·m` }),
          H('E) Giro de carga excêntrica: T = P·e'), R('T', Tg, 'kgf·m'), R('T', TgN, 'N·m'), R('T de projeto = T × fator de serviço', TgN * v.fs, 'N·m', { main: true }),
          NOTE('Não aplica ψ. Não cobre fadiga, chavetas, concentração de tensão, inércia de massas nem atrito calculado de mancais. Aperto: dispersão ≈ ±25% (junta crítica: VDI 2230).')];
      },
    },
  ];

  /* Linhas do resultado de flambagem (usado pela calculadora e pelo painel da barra). */
  function buckRows(o, m, c, K, cs) {
    const g = c.g;
    return [
      H('A) Dados'), R('K usado', K, '–', { note: cs ? `K teórico = ${FT.fmt(cs[2], 3)}; recomendado = ${FT.fmt(cs[3], 3)}` : '' }), R('λ = K·L/r', o.lam, '–', { main: true }), R('P (sem ψ)', o.P, 'N', { note: `${FT.fmt(o.P / g, 5)} kgf` }),
      H('B) Euler'), R('σcr = π²E/λ²', o.sigCr, 'MPa'), R('Pcr', o.Pcr, 'N', { note: `${FT.fmt(o.Pcr / g, 5)} kgf (sem fator de segurança)` }),
      R('Euler vale? (σcr ≤ 0,5·fy)', o.eulerValid ? 'Sim' : 'Não', '', { note: o.eulerValid ? 'barra esbelta' : 'barra curta/média: use as normas abaixo' }),
      H(`C) ASME BTH-1 (Nd = ${FT.fmt(o.Nd, 2)}) — verificação principal`), R('Cc = √(2π²E/fy)', o.Cc, '–'), R('Regime', o.inelastic ? 'Inelástico (λ ≤ Cc)' : 'Elástico (λ > Cc)', ''),
      R('Fa – tensão admissível', o.Fa, 'MPa'), R('Pa = Fa·A', o.Pa, 'N', { main: true, note: `${FT.fmt(o.Pa / g, 5)} kgf` }), R('Utilização P/Pa', o.utilBTH, '–', { main: true }),
      OK('esbeltez (λ ≤ 120)', o.lamOkBTH), OK('verificação (P ≤ Pa)', o.utilBTH <= 1),
      H(`D) NBR 8800 / AISC 360 (γf = ${FT.fmt(o.gf, 3)})`), R('λ0', o.lam0, '–'), R('χ', o.chi, '–'), R('Nc,Rd = χ·Q·A·fy/1,10', o.NcRd, 'N', { note: `${FT.fmt(o.NcRd / g, 5)} kgf` }),
      R('Nsd = γf·P', o.Nsd, 'N'), R('Utilização Nsd/Nc,Rd', o.utilNBR, '–'), OK('esbeltez (λ ≤ 200)', o.lamOkNBR), OK('verificação (Nsd ≤ Nc,Rd)', o.utilNBR <= 1),
      R('AISC 360 ASD: Pa = χ·A·fy/1,67', o.PaASD / g, 'kgf', { note: 'compare com a carga sem majorar' }),
      H(`E) EN 1993-1-1 (curva ${o.curve}, α = ${FT.fmt(o.alpha, 2)})`), R('λ̄', o.lamBar, '–'), R('Φ', o.Phi, '–'), R('χ', o.chiEC, '–'), R('Nb,Rd = χ·A·fy', o.NbRd, 'N', { note: `${FT.fmt(o.NbRd / g, 5)} kgf` }),
      R('Utilização γf·P/Nb,Rd', o.utilEC, '–'), OK('verificação', o.utilEC <= 1),
      NOTE('Não cobre flambagem lateral com torção, flambagem local, flambagem por torção de seções abertas. Fórmulas transcritas das normas: conferir com a edição vigente.'),
    ];
  }
  FT.buckRows = buckRows;
})();
