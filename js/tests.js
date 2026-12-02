/* Testes de validação do solver contra soluções analíticas clássicas.
   Abrir tests.html no navegador. */
(function () {
  'use strict';
  const FT = window.FT;
  const out = [];
  let pass = 0, fail = 0;

  function model(nodes, bars, sec) {
    return {
      nodes, bars,
      materials: [{ id: 'm', name: 'Aço', E: 205000, fy: 250, rho: 7850 }],
      sections: [sec || { id: 's', name: 'Ret 50x100', type: 'rect', dims: { b: 50, h: 100 } }],
      settings: { FS: 3, tauF: 0.577, deflN: 800, psi: 1.2, usePsi: false, selfWeight: false },
    };
  }
  const N = (id, x, y, sup = {}, loads = {}) => ({ id, x, y, sup, loads });
  const B = (id, n1, n2, o = {}) => Object.assign({ id, n1, n2, mat: 'm', sec: 's', hingeI: false, hingeJ: false, dists: [], pts: [] }, o);
  const q = (qy, sys = 'G') => ({ sys, qx1: 0, qy1: qy, qx2: 0, qy2: qy });
  const PIN = { ux: true, uy: true }, ROL = { uy: true }, FIX = { ux: true, uy: true, rz: true };

  function check(name, got, exp, tol = 1e-3) {
    const err = Math.abs(got - exp) / Math.max(Math.abs(exp), 1e-9);
    const ok = err <= tol || Math.abs(got - exp) < 1e-6;
    ok ? pass++ : fail++;
    out.push({ name, got, exp, err, ok });
  }
  function group(t) { out.push({ group: t }); }
  function maxBy(res, f) { let m = 0; for (const e of res.els) for (const s of e.stations) m = Math.max(m, Math.abs(f(s))); return m; }

  const E = 205000, b = 50, h = 100, I = (b * h ** 3) / 12, A = b * h;
  const L = 6000, qv = -10; // 10 N/mm = 10 kN/m para baixo
  const w = 10;

  // 1. Viga biapoiada, carga distribuída (dividida em 3 barras para testar continuidade)
  group('1. Viga biapoiada, carga distribuída q = 10 kN/m, L = 6 m');
  {
    const m = model([N(1, 0, 0, PIN), N(2, 2000, 0), N(3, 4000, 0), N(4, 6000, 0, ROL)],
      [B(1, 1, 2, { dists: [q(qv)] }), B(2, 2, 3, { dists: [q(qv)] }), B(3, 3, 4, { dists: [q(qv)] })]);
    const r = FT.solve(m);
    check('Reação vertical A = qL/2 (N)', r.nodes[0].ry, (w * L) / 2);
    check('Momento máximo = qL²/8 (N·mm)', maxBy(r, (s) => s.M), (w * L * L) / 8);
    check('Flecha central = 5qL⁴/384EI (mm)', maxBy(r, (s) => s.dy), (5 * w * L ** 4) / (384 * E * I));
    check('Cortante no apoio = qL/2 (N)', Math.abs(r.els[0].stations[0].V), (w * L) / 2);
    check('Flecha do trecho (3 barras = 1 trecho) = 5qL⁴/384EI', r.els[1].max.defl, (5 * w * L ** 4) / (384 * E * I));
    check('Comprimento do trecho = 6 m', r.els[0].max.spanL, L);
  }

  group('1b. Flecha relativa: viga sobre apoios elásticos que recalcam igualmente');
  {
    const k = 50; // N/mm, molas verticais iguais nos dois apoios
    const m = model([N(1, 0, 0, { ux: true, ky: k }), N(2, L, 0, { ky: k })], [B(1, 1, 2, { dists: [q(qv)] })]);
    const r = FT.solve(m);
    check('Recalque das molas = qL/2k', -r.nodes[0].dy, (w * L) / 2 / k);
    check('Flecha relativa ao recalque = 5qL⁴/384EI', r.els[0].max.defl, (5 * w * L ** 4) / (384 * E * I));
  }

  group('1c. Flecha de balanço (tangente no engaste) em viga com balanço');
  {
    const a = 2000, P = 5000;
    const m = model([N(1, 0, 0, PIN), N(2, L, 0, ROL), N(3, L + a, 0, {}, { fy: -P })], [B(1, 1, 2), B(2, 2, 3)]);
    const r = FT.solve(m);
    check('Flecha do balanço relativa à tangente = Pa³/3EI', r.els[1].max.defl, (P * a ** 3) / (3 * E * I));
  }

  // 2. Balanço com carga na ponta
  group('2. Balanço, carga P = 5 kN na ponta, L = 2 m');
  {
    const P = -5000, Lb = 2000;
    const m = model([N(1, 0, 0, FIX), N(2, Lb, 0, {}, { fy: P })], [B(1, 1, 2)]);
    const r = FT.solve(m);
    check('Momento no engaste = PL', r.nodes[0].mz, -P * Lb);
    check('Flecha na ponta = PL³/3EI', -r.nodes[1].dy, (-P * Lb ** 3) / (3 * E * I));
    check('Giro na ponta = PL²/2EI', -r.nodes[1].rz, (-P * Lb ** 2) / (2 * E * I));
  }

  // 3. Biapoiada com carga concentrada fora do centro (carga sobre a barra)
  group('3. Biapoiada, P = 8 kN a 1,5 m do apoio, L = 5 m (carga sobre a barra)');
  {
    const P = 8000, Lb = 5000, a = 1500, bb = Lb - a;
    const m = model([N(1, 0, 0, PIN), N(2, Lb, 0, ROL)], [B(1, 1, 2, { pts: [{ a, sys: 'G', fx: 0, fy: -P }] })]);
    const r = FT.solve(m);
    check('Mmáx = P·a·b/L', maxBy(r, (s) => s.M), (P * a * bb) / Lb);
    const bm = Math.min(a, bb);
    check('Flecha máx = P·b·(L²−b²)^1,5/(9√3·EIL)', maxBy(r, (s) => s.dy), (P * bm * (Lb * Lb - bm * bm) ** 1.5) / (9 * Math.sqrt(3) * E * I * Lb), 2e-3);
    check('Reação B = P·a/L', r.nodes[1].ry, (P * a) / Lb);
  }

  // 4. Biengastada com carga distribuída
  group('4. Biengastada, q = 10 kN/m, L = 6 m');
  {
    const m = model([N(1, 0, 0, FIX), N(2, L, 0, FIX)], [B(1, 1, 2, { dists: [q(qv)] })]);
    const r = FT.solve(m);
    check('Momento no engaste = qL²/12', Math.abs(r.nodes[0].mz), (w * L * L) / 12);
    check('Momento no meio = qL²/24', r.els[0].at(L / 2).M, (w * L * L) / 24);
    check('Flecha central = qL⁴/384EI', -r.els[0].at(L / 2).dy, (w * L ** 4) / (384 * E * I));
  }

  // 5. Engastada-apoiada
  group('5. Engastada-apoiada, q = 10 kN/m, L = 6 m (hiperestática)');
  {
    const m = model([N(1, 0, 0, FIX), N(2, L, 0, ROL)], [B(1, 1, 2, { dists: [q(qv)] })]);
    const r = FT.solve(m);
    check('Reação no apoio simples = 3qL/8', r.nodes[1].ry, (3 * w * L) / 8);
    check('Momento no engaste = qL²/8', Math.abs(r.nodes[0].mz), (w * L * L) / 8);
    check('M positivo máx = 9qL²/128', maxBy(r, (s) => Math.max(s.M, 0)), (9 * w * L * L) / 128);
  }

  // 6. Viga contínua de 2 vãos iguais
  group('6. Viga contínua 2 × 6 m, q = 10 kN/m');
  {
    const m = model([N(1, 0, 0, PIN), N(2, L, 0, ROL), N(3, 2 * L, 0, ROL)],
      [B(1, 1, 2, { dists: [q(qv)] }), B(2, 2, 3, { dists: [q(qv)] })]);
    const r = FT.solve(m);
    check('Momento no apoio central = qL²/8', -r.els[0].at(L).M, (w * L * L) / 8);
    check('Reação central = 5qL/4', r.nodes[1].ry, (5 * w * L) / 4);
    check('Reação extrema = 3qL/8', r.nodes[0].ry, (3 * w * L) / 8);
  }

  // 7. Treliça triangular (barras birrotuladas)
  group('7. Treliça triangular, vão 4 m, altura 3 m, P = 12 kN no topo');
  {
    const P = 12000;
    const tr = { hingeI: true, hingeJ: true };
    const m = model([N(1, 0, 0, PIN), N(2, 4000, 0, ROL), N(3, 2000, 3000, {}, { fy: -P })],
      [B(1, 1, 2, tr), B(2, 1, 3, tr), B(3, 2, 3, tr)]);
    const r = FT.solve(m);
    const Ld = Math.hypot(2000, 3000);
    const Fd = -(P / 2) * (Ld / 3000); // compressão nas diagonais
    const Fb = (P / 2) * (2000 / 3000); // tração no banzo
    check('Força na diagonal (compressão)', r.els[1].stations[5].N, Fd);
    check('Força no banzo inferior (tração)', r.els[0].stations[5].N, Fb);
    check('Momento nas barras = 0', maxBy(r, (s) => s.M), 0);
  }

  // 8. Pórtico triarticulado (isostático) com carga horizontal
  group('8. Pórtico triarticulado (rótula no topo), H = 10 kN no nó superior esquerdo');
  {
    const H = 10000, hh = 4000, Lp = 6000;
    const m = model([N(1, 0, 0, PIN), N(2, 0, hh, {}, { fx: H }), N(3, Lp / 2, hh), N(4, Lp, hh), N(5, Lp, 0, PIN)],
      [B(1, 1, 2), B(2, 2, 3, { hingeJ: true }), B(3, 3, 4), B(4, 4, 5)]);
    const r = FT.solve(m);
    // Vertical: ΣM no apoio esquerdo: V5·L = H·h  → V5 = H·h/L ; Horizontal pela rótula: H5·h = V5·L/2
    const V5 = (H * hh) / Lp, H5 = (V5 * (Lp / 2)) / hh;
    check('Reação vertical direita = H·h/L', r.nodes[4].ry, V5);
    check('Reação horizontal direita (rótula)', -r.nodes[4].rx, H5);
    check('Momento na rótula = 0', r.els[1].at(r.els[1].L).M, 0);
  }

  // 9. Apoio elástico (mola) no meio de uma biapoiada
  group('9. Biapoiada L = 6 m com mola k no meio, P = 10 kN no meio');
  {
    const P = 10000, k = 2000; // N/mm
    const kb = (48 * E * I) / L ** 3;
    const m = model([N(1, 0, 0, PIN), N(2, L / 2, 0, { ky: k }, { fy: -P }), N(3, L, 0, ROL)], [B(1, 1, 2), B(2, 2, 3)]);
    const r = FT.solve(m);
    check('Força na mola = P·k/(k + 48EI/L³)', r.nodes[1].ry, (P * k) / (k + kb));
    check('Flecha = P/(k + 48EI/L³)', -r.nodes[1].dy, P / (k + kb));
  }

  // 10. Barra inclinada com carga global e carga linear (trapezoidal)
  group('10. Barra inclinada 30°, carga vertical global e carga triangular');
  {
    const Lb = 4000, ang = Math.PI / 6, x2 = Lb * Math.cos(ang), y2 = Lb * Math.sin(ang);
    const m = model([N(1, 0, 0, PIN), N(2, x2, y2, ROL)], [B(1, 1, 2, { dists: [q(-5)] })]);
    const r = FT.solve(m);
    const W = 5 * Lb;
    check('Reação vertical B = W/2 (carga por comprimento de barra)', r.nodes[1].ry, W / 2);
    // triangular: q de 0 a q0 numa biapoiada horizontal: Mmáx = q0L²/(9√3)
    const q0 = 12, Lh = 6000;
    const m2 = model([N(1, 0, 0, PIN), N(2, Lh, 0, ROL)], [B(1, 1, 2, { dists: [{ sys: 'G', qx1: 0, qy1: 0, qx2: 0, qy2: -q0 }] })]);
    const r2 = FT.solve(m2);
    check('Triangular: Mmáx = q0·L²/(9√3)', maxBy(r2, (s) => s.M), (q0 * Lh * Lh) / (9 * Math.sqrt(3)), 1e-4);
    check('Triangular: reação B = q0·L/3', r2.nodes[1].ry, (q0 * Lh) / 3);
  }

  // 11. Mecanismo deve ser detectado
  group('11. Detecção de estrutura instável');
  {
    const m = model([N(1, 0, 0, ROL), N(2, 3000, 0, ROL)], [B(1, 1, 2)]);
    const r = FT.solve(m);
    out.push({ name: 'Viga só com roletes verticais → erro de instabilidade', ok: !r.ok, got: r.error || 'sem erro', exp: 'erro' });
    r.ok ? fail++ : pass++;
  }

  // 12. Propriedades de seção (fórmulas da planilha)
  group('12. Propriedades de seção');
  {
    const t = FT.sectionProps({ type: 'tubeRect', dims: { H: 80, B: 80, t: 5 } });
    check('Tubo 80×80×5: A = 1500 mm²', t.A, 1500);
    check('Tubo 80×80×5: Ix = (80⁴−70⁴)/12', t.I, (80 ** 4 - 70 ** 4) / 12);
    const rd = FT.sectionProps({ type: 'round', dims: { d: 20 } });
    check('Barra Ø20: Wx = πd³/32', rd.W, (Math.PI * 8000) / 32);
  }

  // 13. Flambagem de barra: valores da aba Calc Flambagem (planilha v7, exemplo atual)
  group('13. Flambagem de barra — planilha Calc Flambagem (tubo 80×80×5, A = 15 cm², r = 3,07 cm, L = 2 m, K = 0,65, 5.000 kg, A36)');
  {
    const P = 5000 * 9.81;
    const o = FT.memberBuckling({ P, A: 1500, r: 30.7, L: 2000, K: 0.65, fy: 250, E: 205000, Nd: 3, gf: 1.4, Q: 1, curve: 'c' });
    check('λ = 42,3', o.lam, 42.345, 1e-3);
    check('σcr Euler = 1.128,3 MPa', o.sigCr, 1128.3, 1e-4);
    check('BTH-1 Fa = 73,42 MPa', o.Fa, 73.42, 1e-4);
    check('BTH-1 Pa = 11.227 kgf', o.Pa / 9.81, 11227, 1e-4);
    check('BTH-1 utilização = 0,45', o.utilBTH, 49050 / 110133, 1e-4);
    check('NBR 8800 χ = 0,911', o.chi, 0.911, 1e-3);
    check('NBR 8800 Nc,Rd = 310.716 N', o.NcRd, 310716, 1e-4);
    check('AISC ASD Pa = 20.863 kgf', o.PaASD / 9.81, 20863, 1e-4);
    check('EN 1993 χ = 0,859', o.chiEC, 0.859, 1e-3);
    check('EN 1993 Nb,Rd = 322.211 N', o.NbRd, 322211, 1e-4);
  }
  group('13b. Flambagem — exemplo da skill (mesmo tubo, K = 1): λ = 65,1; Fa = 65,52 MPa; Nb,Rd = 266.130 N');
  {
    const o = FT.memberBuckling({ P: 1, A: 1500, r: 30.7, L: 2000, K: 1, fy: 250, E: 205000, Nd: 3, gf: 1.4, Q: 1, curve: 'c' });
    check('λ = 65,15', o.lam, 2000 / 30.7, 1e-6);
    check('BTH-1 Fa = 65,52 MPa', o.Fa, 65.52, 1e-3);
    check('NBR 8800 Nc,Rd = 273.725 N', o.NcRd, 273725, 1e-3);
    check('EN 1993 Nb,Rd = 266.130 N', o.NbRd, 266130, 1e-3);
  }

  // 14. Flambagem global (autovalor) contra Euler
  group('14. Flambagem global (autovalor) — coluna de 3 m, Pcr de Euler');
  {
    const Lc = 3000, P = 10000;
    const Imin = (h * b ** 3) / 12; // irrelevante: no plano usa Ix
    const Pe = (Math.PI ** 2 * E * I) / Lc ** 2;
    const col = (supBase, supTop) => model([N(1, 0, 0, supBase), N(2, 0, Lc, supTop, { fy: -P })], [B(1, 1, 2)]);
    let m = col(PIN, { ux: true });
    let r = FT.solve(m), g = FT.globalBuckling(m, r);
    check('Rotulada–rotulada: Pcr = π²EI/L²', g.blf * P, Pe, 1e-3);
    m = col(FIX, {});
    r = FT.solve(m); g = FT.globalBuckling(m, r);
    check('Engastada–livre: Pcr = π²EI/(4L²)', g.blf * P, Pe / 4, 1e-3);
    m = col(FIX, { ux: true, rz: true });
    r = FT.solve(m); g = FT.globalBuckling(m, r);
    check('Engastada–engastada (topo desliza em Y): Pcr = 4π²EI/L²', g.blf * P, 4 * Pe, 2e-3);
    m = col(FIX, { ux: true });
    r = FT.solve(m); g = FT.globalBuckling(m, r);
    check('Engastada–rotulada: Pcr = 2,0457·π²EI/L²', g.blf * P, 2.0457 * Pe, 2e-3);
    void Imin;
  }

  group('14b. Flambagem global com tirante esbelto tracionado no mesmo modelo (caso do travessão)');
  {
    const Lc = 3000, P = 10000, Pe = (Math.PI ** 2 * E * I) / Lc ** 2;
    const rod = { id: 'r', name: 'Ø10', type: 'round', dims: { d: 10 } };
    const m = model([N(1, 0, 0, PIN), N(2, 0, Lc, { ux: true }, { fy: -P }), N(3, 2000, 0, PIN), N(4, 2000, 1500, { ux: true }, { fy: 60000 })],
      [B(1, 1, 2), B(2, 3, 4, { sec: 'r', hingeI: true, hingeJ: true })]);
    m.sections.push(rod);
    const r = FT.solve(m), g = FT.globalBuckling(m, r);
    check('BLF = Pcr da coluna / P (tirante tracionado não interfere)', g.blf * P, Pe, 1e-3);
  }

  group('15. Flambagem na análise do pórtico (barra comprimida)');
  {
    const P = 49050;
    const sec = { id: 's', name: 'Tubo 80x80x5', type: 'tubeRect', dims: { H: 80, B: 80, t: 5 } };
    const m = model([N(1, 0, 0, PIN), N(2, 0, 2000, { ux: true }, { fy: -P })], [B(1, 1, 2, { buck: { cond: 'a' } })], sec);
    const r = FT.solve(m);
    const sp = FT.sectionProps(sec);
    const o = FT.memberBuckling({ P, A: sp.A, r: sp.rmin, L: 2000, K: 0.65, fy: 250, E: 205000, Nd: 3, gf: 1.4, Q: 1, curve: 'c' });
    check('Pa da barra no pórtico = Pa da calculadora', r.els[0].buck.Pa, o.Pa, 1e-9);
    check('Comprimento de flambagem automático = trecho', r.els[0].buckCfg.Lb, 2000, 1e-9);
  }

  /* 16. Calculadoras das abas novas contra os valores atuais da planilha (17/11/2026) */
  if (FT.calcs) {
    const mats = FT.defaultMaterials();
    const ctx = { m: (n) => { const mt = mats.find((x) => x.name === n); const s = mt.fy / 3; return { name: n, fy: mt.fy, E: 205000, sAdm: s, tAdm: s * 0.577 }; }, mats: mats.map((x) => x.name), g: 9.81, psi: 1.2, FS: 3, tau: 0.577, n: 800, E: 205000 };
    const run = (id, over) => {
      const c = FT.calcs.find((x) => x.id === id), v = {};
      for (const i of c.inputs) v[i.k] = i.t === 'mat' ? i.def : i.def;
      return c.run(Object.assign(v, over || {}), ctx);
    };
    const val = (rows, start, nth = 0) => { const r = rows.filter((x) => x && x.label && x.label.startsWith(start))[nth]; return r ? (r.value !== undefined ? r.value : r.verdict) : NaN; };
    const verdict = (rows) => rows.find((x) => x && x.verdict !== undefined).verdict;

    group('16a. Calc Momento Fletor (SAE 1020, caso 1, 1000 kg, L = 4500, ψ)');
    let r = run('mfletor');
    check('MF usado [N·mm]', val(r, 'MF usado'), 13243500);
    check('Wx necessário [cm³]', val(r, 'Wx necessário'), 158.922);
    check('Ix necessário [cm⁴]', val(r, 'Ix necessário'), 1938.07);
    const names = r.filter((x) => x && x.label && x.label.includes(': ')).map((x) => x.label.split(': ')[1]);
    const expL = ['W 250 x 17,9', 'W 200 x 35,9 (H)', 'I8" x 4" x 27,38', 'U10" x 2.½ x 22,8', 'TQ 200 x 200 x 6,35', 'TR 200 x 150 x 6,35', 'W 200 x 22,5', 'W 150 x 37,1 (H)', 'I8" x 4" x 27,38', 'U10" x 2.½ x 22,8', 'TQ 200 x 200 x 6,35'];
    expL.forEach((n, i) => check(`Perfil escolhido ${i + 1}: ${n}`, names[i] === n ? 1 : 0, 1));

    group('16b. Calc Travessão X (tubo 120×6,35, 2000 kg, A 1200, B 800, 3 pontos)');
    r = run('travX');
    check('M [N·mm]', val(r, 'M = P·Lc'), 5.72863e6); check('σ = M/Wx', val(r, 'σ = M/Wx'), 55.1388); check('τ', val(r, 'τ = k·V/Av'), 5.27583);
    check('σeq', val(r, 'σeq'), 55.8909); check('Esbeltez da parede', val(r, 'Esbeltez'), 15.8976); check('δ ponta', val(r, 'δ ='), 0.774672);
    check('fb solda', val(r, 'fb ='), 70.3362); check('fv solda', val(r, 'fv ='), 7.89758); check('fr solda', val(r, 'fr ='), 70.7782);
    check('Olhal central [kg]', val(r, 'Olhal / manilha CENTRAL'), 2065.36); check('Resultado APROVADO', verdict(r) ? 1 : 0, 1);

    group('16c. Calc Travessão X Passante (tubo 100×6,35, mesas 6,35 × 250, ap 250)');
    r = run('travXP');
    check('s0', val(r, 's0'), 54.1667); check('M1', val(r, 'M1'), 3.72167e6); check('σ tubo', val(r, 'σ = M/Wx'), 53.2733); check('τ tubo', val(r, 'τ = k·V/Av'), 6.30434);
    check('δ tubo em Lb', val(r, 'δ ='), 1.38028); check('Ic [cm⁴]', val(r, 'Ic ='), 1248.12); check('σ centro', val(r, 'σ = M2/Wc'), 25.8084);
    check('T nas mesas', val(r, 'T = M3'), 49676.2); check('σ mesa', val(r, 'σ na mesa'), 31.2921); check('fw solda mesas', val(r, 'fw ='), 23.8181);
    check('fv solda cortante', val(r, 'fv = Vr'), 9.42316); check('Olhal central [kg]', val(r, 'Olhal / manilha CENTRAL'), 2076.76); check('Resultado APROVADO', verdict(r) ? 1 : 0, 1);

    group('16d. Calc Travessão Retangular (TR 100×150 e 100×200 ×6,35, A 2000, B 1000)');
    r = run('travR');
    check('M longarina', val(r, 'M = (P + Pcab)'), 8.1265e6); check('σ longarina', val(r, 'σ = M/Wx', 0), 65.5698); check('τ longarina', val(r, 'τ = k·V/Av', 0), 4.33897);
    check('Parede longarina', val(r, 'Esbeltez', 0), 20.622); check('δ longarina', val(r, 'δ =', 0), 1.41548); check('R na viga central', val(r, 'R – carga'), 16531.5);
    check('M viga central', val(r, 'M = R·L'), 8.30789e6); check('σ viga central', val(r, 'σ = M/Wx', 1), 44.0395); check('τ viga central', val(r, 'τ = k·V/Av', 1), 6.57484);
    check('δ viga central', val(r, 'δ =', 1), 0.178795); check('Olhal central [kg]', val(r, 'Olhal / manilha CENTRAL'), 2170.59); check('Resultado APROVADO', verdict(r) ? 1 : 0, 1);

    group('16e. Calc Gancho (SAE 1045, 2000 kg)');
    r = run('gancho');
    check('rn curvo', val(r, 'rn'), 70.701); check('σi borda interna', val(r, 'σi – borda'), 100.679); check('σo borda externa', val(r, 'σo'), -28.1902);
    check('σ viga reta', val(r, 'σ pela viga reta'), 65.2283); check('τ fundo', val(r, 'τ no fundo'), 15.4488); check('σ haste', val(r, 'σ na haste'), 18.5386);
    check('σ coluna C/Z', val(r, 'σ na coluna'), 67.9748); check('σ raiz do braço', val(r, 'σ na raiz'), 43.2567); check('τ braço', val(r, 'τ no braço'), 9.26929);
    check('σi canto', val(r, 'σi no canto'), 106.94);
    check('Circular: rn = (√ro + √ri)²/4', FT._calcHelpers ? 1 : 0, 1);
    r = run('gancho', { sec: 'Circular (barra)', d: 40, ri: 30 });
    check('rn circular (fórmula alternativa)', val(r, 'rn'), (Math.sqrt(70) + Math.sqrt(30)) ** 2 / 4);

    group('16f. Calc Tenaz (SAE 1045, 1000 kg, μ 0,35)');
    r = run('tenaz');
    check('N aperto', val(r, 'N – aperto'), 33738.9); check('Fator ao escorregamento', val(r, 'Fator ao escorregamento'), 2.00622); check('R pino', val(r, 'R – força'), 37137.1);
    check('M braço', val(r, 'M no braço'), 1.90239e6); check('Wn', val(r, 'Wn'), 58528.6); check('σ braço', val(r, 'σ = M/Wn'), 32.5035);
    check('σb esmagamento', val(r, 'σb'), 35.6608); check('τ pino', val(r, 'τ = R/'), 29.5528); check('σ elo', val(r, 'σ na seção líquida'), 7.87004);
    check('p garra', val(r, 'p – pressão'), 11.2463); check('Resultado APROVADO', verdict(r) ? 1 : 0, 1);

    group('16g. Banco de perfis: tubos importados');
    const tq = FT.perfil('TQ 200 x 200 x 6,35');
    check('TQ 200×200×6,35 Ix [cm⁴]', tq.Ix, 3077.53); check('Av do tubo = 2·e·H [mm²]', FT.perfilAv(tq), 2 * 6.35 * 200, 1e-9);
    check('Nº de perfis no banco', FT.perfis.length, 222, 1e-9);
  }

  /* 17. Flecha do pórtico e do assistente com os critérios PADRÃO = flecha da planilha (Calc Travessão / Momento Fletor):
     δ = F·Kd/(E·I), F = kg·g·ψ (ψ = 1,2), sem peso próprio. */
  if (FT.newModel) {
    group('17. Flecha com os critérios padrão = planilha (W 250 x 17,9, SAE 1020, 1000 kg, ψ = 1,2)');
    const st0 = FT.newModel().settings;
    check('Padrão do modelo: ψ ligado', st0.usePsi ? 1 : 0, 1, 1e-9);
    check('Padrão do modelo: sem peso próprio', st0.selfWeight ? 0 : 1, 1, 1e-9);
    const Ix = 2291e4, Ee = 205000, F = 1000 * 9.81 * 1.2, Lb = 4500, a = 1000;
    const sec = { id: 's', name: 'W', type: 'catalog', perfil: 'W 250 x 17,9', dims: {} };
    const mats = FT.defaultMaterials(), mat = mats.find((x) => x.name === 'SAE 1020').id;
    const run = (nodes, bars) => FT.solve({ nodes, bars, materials: mats, sections: [sec], settings: Object.assign({}, st0) });
    const Bb = (id, n1, n2, o) => Object.assign({ id, n1, n2, mat, sec: 's', hingeI: false, hingeJ: false, dists: [], pts: [] }, o || {});
    const W1 = 1000 * 9.81; // carga sem ψ (o ψ entra pelo critério)
    const cases = [
      ['1 – bi-apoiada, carga central', Lb ** 3 / 48, [N(1, 0, 0, PIN), N(2, Lb / 2, 0, {}, { fy: -W1 }), N(3, Lb, 0, ROL)], [Bb(1, 1, 2), Bb(2, 2, 3)]],
      ['2 – bi-apoiada, carga a 1000 do apoio A', (a * (Lb * Lb - a * a) ** 1.5) / (9 * Math.sqrt(3) * Lb), [N(1, 0, 0, PIN), N(2, a, 0, {}, { fy: -W1 }), N(3, Lb, 0, ROL)], [Bb(1, 1, 2), Bb(2, 2, 3)]],
      ['3 – bi-apoiada, distribuída W total', (5 * Lb ** 3) / 384, [N(1, 0, 0, PIN), N(2, Lb, 0, ROL)], [Bb(1, 1, 2, { dists: [q(-W1 / Lb)] })]],
      ['4 – balanço, carga na ponta', Lb ** 3 / 3, [N(1, 0, 0, FIX), N(2, Lb, 0, {}, { fy: -W1 })], [Bb(1, 1, 2)]],
      ['5 – balanço, distribuída W total', Lb ** 3 / 8, [N(1, 0, 0, FIX), N(2, Lb, 0)], [Bb(1, 1, 2, { dists: [q(-W1 / Lb)] })]],
      ['6 – bi-apoiada, 2 cargas a 1000 dos apoios', (a * (3 * Lb * Lb - 4 * a * a)) / 24, [N(1, 0, 0, PIN), N(2, a, 0, {}, { fy: -W1 }), N(3, Lb - a, 0, {}, { fy: -W1 }), N(4, Lb, 0, ROL)], [Bb(1, 1, 2), Bb(2, 2, 3), Bb(3, 3, 4)]],
    ];
    for (const [nm, Kd, nodes, bars] of cases) {
      const r = run(nodes, bars);
      check(`Caso ${nm}: δ app = F·Kd/(E·I)`, r.els[0].max.defl, (F * Kd) / (Ee * Ix), 2e-3);
    }
    check('Caso 1 = Calc Momento Fletor (δ = 4,76 mm)', run(cases[0][2], cases[0][3]).els[0].max.defl, 4.7585, 1e-3);
    if (FT.wizNormalize) {
      const Wz = FT.wizNormalize(null);
      check('Assistente: padrão com ψ', Wz.crit.usePsi ? 1 : 0, 1, 1e-9);
      check('Assistente: padrão sem peso próprio', Wz.crit.selfWeight ? 0 : 1, 1, 1e-9);
      Wz.act = 'simple'; Wz.geo.L = Lb; Wz.loads = [{ id: 1, kind: 'point', v: W1, x1: Lb / 2 }];
      const m = FT.wizBuild(Wz, null, {});
      FT.wizApply(m, { sec }, mats.find((x) => x.id === mat));
      check('Assistente, viga biapoiada: δ = planilha', FT.solve(m).els[0].max.defl, 4.7585, 1e-3);
      const old = FT.wizNormalize({ v: 1, crit: { usePsi: false, selfWeight: true }, step: 7, maxStep: 7, done: { 1: true, 4: true, 6: true } });
      check('Assistente salvo antigo é migrado (ψ ligado, sem peso próprio, refazer da etapa 4)', old.crit.usePsi && !old.crit.selfWeight && old.maxStep === 4 && !old.done[6] ? 1 : 0, 1, 1e-9);
    }
  }

  /* 18. Assistente: apoios em posições escolhidas, sentido das forças; quadro calculado × admissível */
  if (FT.wizNormalize && FT.limitCompare) {
    group('18. Apoios e forças definidos pelo usuário; quadro calculado × admissível');
    const mats = FT.defaultMaterials(), sec = { id: 's', name: 'W', type: 'catalog', perfil: 'W 250 x 17,9', dims: {} };
    const mk = (W) => { const m = FT.wizBuild(W, null, {}); FT.wizApply(m, { sec }, mats.find((x) => x.name === 'SAE 1020')); return m; };
    const W = FT.wizNormalize(null); W.act = 'simple'; W.geo.L = 5000;
    W.geo.sups = [{ x: 1000, t: 'pin' }, { x: 4000, t: 'roller' }];
    W.loads = [{ id: 1, kind: 'point', v: 9810, x1: 2500, dir: 'down' }];
    let m = mk(W), r = FT.solve(m);
    const R = (x) => r.nodes.find((n) => Math.abs(m.nodes.find((q) => q.id === n.id).x - x) < 1e-6);
    check('Apoios em x = 1000 e 4000: Ry de cada = P·ψ/2', R(1000).ry, 9810 * 1.2 / 2, 1e-6);
    check('Apoio em x = 4000 (rolete) recebe a outra metade', R(4000).ry, 9810 * 1.2 / 2, 1e-6);
    check('Balanço (x = 0 a 1000) sem carga: momento nulo na ponta', Math.abs(r.els[0].max.Mabs) < 1e-6 ? 1 : 0, 1, 1e-9);
    W.loads = [{ id: 1, kind: 'point', v: 9810, x1: 2500, dir: 'ang', ang: 300 }]; // 300° = para baixo e para a direita
    m = mk(W); r = FT.solve(m);
    check('Força a 300°: reação horizontal no articulado = −F·cos300°·ψ', R(1000).rx, -9810 * Math.cos((300 * Math.PI) / 180) * 1.2, 1e-6);
    check('Força a 300°: soma das reações verticais = F·sen60°·ψ', R(1000).ry + R(4000).ry, 9810 * Math.sin((60 * Math.PI) / 180) * 1.2, 1e-6);
    W.loads = [{ id: 1, kind: 'point', v: 9810, x1: 2500, dir: 'up' }];
    m = mk(W); r = FT.solve(m);
    check('Força para cima: reações invertidas', R(1000).ry, -9810 * 1.2 / 2, 1e-6);
    W.geo.sups = [{ x: 0, t: 'roller' }, { x: 5000, t: 'roller' }];
    check('Só roletes: assistente acusa falta de apoio em X', FT.wizValidate(W, 2).some((t) => /direção X/.test(t)) ? 1 : 0, 1, 1e-9);
    W.geo.sups = [{ x: 2500, t: 'pin' }];
    check('Um só articulado: assistente acusa instabilidade', FT.wizValidate(W, 2).some((t) => /girar/.test(t)) ? 1 : 0, 1, 1e-9);
    W.geo.sups = null; W.loads = [{ id: 1, kind: 'point', v: 9810, x1: 2500 }];
    m = mk(W); r = FT.solve(m);
    const rows = FT.limitCompare(r, m, { blf: 10, blfMin: 3 });
    const row = (k) => rows.find((x) => x.key === k);
    const e = r.els.reduce((a, b) => (b.max.seq > a.max.seq ? b : a));
    check('Quadro: von Mises calculado = σeq máx.', row('vm').calc, e.max.seq, 1e-12);
    check('Quadro: von Mises admissível = σy/FS = 250/3', row('vm').adm, 250 / 3, 1e-9);
    check('Quadro: FS real = σy / σeq', row('yield').fsReal, 250 / e.max.seq, 1e-9);
    check('Quadro: flexão = M/W da planilha (P·ψ·L/4 / Wx)', row('flex').calc, (9810 * 1.2 * 5000) / 4 / 182.6e3, 1e-3);
    check('Quadro: flecha admissível = L/800', row('defl').adm, 5000 / 800, 1e-9);
    check('Quadro: BLF 10 ≥ 3 atende', row('blf').ok ? 1 : 0, 1, 1e-9);
  }

  /* 19. Gancho C e L invertido = Calc Gancho bloco C (C / Z): 2000 kg, SAE 1045, d = 250 mm, chapa 150 × 25,4 mm (ψ = 1,2).
     Planilha: σ coluna = F/A + F·d/W = 67,9748 MPa; τ braço = 1,5·F/A = 9,26929 MPa. */
  if (FT.wizNormalize && FT.wizTemplates.chook) {
    group('19. Gancho C e L invertido × Calc Gancho (bloco C / Z)');
    const mats = FT.defaultMaterials(), mat = mats.find((x) => x.name === 'SAE 1045');
    const sec = { id: 's', name: 'Chapa 150×25,4', type: 'rect', dims: { h: 150, b: 25.4 } };
    const vert = (m, r) => r.els.find((e) => { const b = m.bars.find((q) => q.id === e.id); const a = m.nodes.find((n) => n.id === b.n1), c = m.nodes.find((n) => n.id === b.n2); return Math.abs(a.x - c.x) < 1e-6; });
    for (const act of ['chook', 'lhook']) {
      const W = FT.wizNormalize(null); W.act = act;
      Object.assign(W.geo, { Lb: 500, H: 400, Lt: 400, hookMode: 'auto' });
      W.loads = [{ id: 1, kind: 'point', v: 2000 * 9.81, x1: 250 }];
      const m = FT.wizBuild(W, null, {}); FT.wizApply(m, { sec }, mat);
      const r = FT.solve(m), col = vert(m, r);
      const nm = act === 'chook' ? 'Gancho C' : 'L invertido';
      check(`${nm}: olhal no CG (x = 250 mm)`, m._hookX, 250, 1e-9);
      check(`${nm}: σ na coluna = planilha (67,9748 MPa)`, col.max.sig, 67.9748, 1e-4);
      check(`${nm}: momento de desequilíbrio no olhal ≈ 0`, Math.abs(r.nodes.reduce((s, n) => s + (n.hasR[2] ? n.mz : 0), 0)) < 1e-3 ? 1 : 0, 1, 1e-9);
      if (act === 'chook') {
        const fork = r.els.reduce((a, e) => (e.max.tau > a.max.tau ? e : a));
        check('Gancho C: τ no garfo = planilha (9,26929 MPa)', fork.max.tau, 9.26929, 1e-4);
      }
      const rows = FT.limitCompare(r, m, {});
      check(`${nm}: quadro, tensão normal governante = σ coluna`, rows.find((x) => x.key === 'normal').calc, 67.9748, 1e-4);
    }
    const W2 = FT.wizNormalize(null); W2.act = 'chook'; Object.assign(W2.geo, { Lb: 1000, H: 500, Lt: 300, hookMode: 'auto' });
    W2.loads = [{ id: 1, kind: 'point', v: 9810, x1: 800 }];
    check('Gancho C: CG além do braço superior é acusado', FT.wizValidate(W2, 3).some((t) => /além do braço superior/.test(t)) ? 1 : 0, 1, 1e-9);
    const ex = FT.examples.gancho_c.make(), rx = FT.solve(ex);
    check('Exemplo Gancho C 500 kg calcula e fica nivelado', rx.ok && Math.abs(rx.nodes.reduce((s, n) => s + (n.hasR[2] ? n.mz : 0), 0)) < 1 ? 1 : 0, 1, 1e-9);
    const el = FT.examples.l_invertido.make(), rl = FT.solve(el);
    check('Exemplo L invertido: mesma σ na coluna que o Gancho C', vert(el, rl).max.sig, vert(ex, rx).max.sig, 1e-6);
  }

  /* 20. Chapa cortada (seção retangular) no assistente + flambagem lateral de chapa (AISC 360 F11) */
  if (FT.plateLTB && FT.wizCandidates) {
    group('20. Chapa cortada: candidatos e flambagem lateral (AISC 360 F11)');
    const W = FT.wizNormalize(null); W.act = 'chook';
    for (const k of Object.keys(W.cand.fams)) W.cand.fams[k] = false;
    W.cand.fams.CH = true; W.cand.plate = { t: [12.7], n: 1, hMin: 50, hMax: 100, hStep: 10 };
    let cs = FT.wizCandidates(W);
    check('12,7 mm, alturas 50 a 100 de 10 em 10: 6 chapas', cs.length, 6, 1e-9);
    check('Seção retangular b = t, h = altura', cs[0].sec.dims.b === 12.7 && cs[0].sec.dims.h === 50 ? 1 : 0, 1, 1e-9);
    W.cand.plate.n = 2; cs = FT.wizCandidates(W);
    check('2 chapas unidas: espessura total = 2·t', cs[0].sec.dims.b, 25.4, 1e-9);
    check('Nome indica as 2 chapas', /^2× Chapa 12,7 × 50/.test(cs[0].name) ? 1 : 0, 1, 1e-9);
    // balanço de 2000 mm em chapa 300 × 6,35 (alta e fina): λ = Lb·h/t² muito acima de 1,9E/fy → Fcr reduz
    const mats = FT.defaultMaterials(), mat = mats.find((x) => x.name === 'ASTM A36');
    const mk = (h, b) => ({ nodes: [N(1, 0, 0, FIX), N(2, 2000, 0, {}, { fy: -500 })], bars: [{ id: 1, n1: 1, n2: 2, mat: mat.id, sec: 's', hingeI: false, hingeJ: false, dists: [], pts: [] }],
      materials: mats, sections: [{ id: 's', name: 'Chapa', type: 'rect', dims: { h, b } }], settings: Object.assign({}, FT.newModel().settings) });
    let r = FT.solve(mk(300, 6.35)), p = FT.plateLTB(r.els[0], 3);
    const lam = (2000 * 300) / 6.35 ** 2, Fcr = (1.9 * 205000) / lam;
    check('Chapa 300 × 6,35, Lb 2000: λ = Lb·h/t²', p.lam, lam, 1e-9);
    check('Fcr = 1,9·E/λ (reduz, abaixo de fy)', p.Fcr, Fcr, 1e-9);
    check('Aproveitamento = σf / (Fcr/FS)', p.ratio, (r.els[0].max.Mabs / ((6.35 * 300 * 300) / 6)) / (Fcr / 3), 1e-9);
    check('Entra no aproveitamento da barra (utilAll)', r.els[0].max.utilAll >= p.ratio - 1e-12 ? 1 : 0, 1, 1e-9);
    r = FT.solve(mk(100, 25.4)); p = FT.plateLTB(r.els[0], 3);
    check('Chapa 100 × 25,4 (robusta): sem redução, aproveitamento = σf/σadm', p.ratio, (r.els[0].max.Mabs / ((25.4 * 100 * 100) / 6)) / (250 / 3), 1e-9);
    check('Chapa robusta: reduced = falso', p.reduced ? 0 : 1, 1, 1e-9);
    const rows = FT.limitCompare(FT.solve(mk(300, 6.35)), mk(300, 6.35), {});
    check('Quadro traz a linha de flambagem lateral da chapa', rows.some((x) => x.key === 'ltb') ? 1 : 0, 1, 1e-9);
  }

  /* 21. Gancho C / L invertido em chapa com altura diferente por parte */
  if (FT.wizSizeParts) {
    group('21. Chapa com altura por parte (garfo / coluna / braço superior)');
    const mats = FT.defaultMaterials(), mat = mats.find((x) => x.name === 'ASTM A36');
    const partWorst = (W, parts) => {
      const m = FT.wizBuild(W, null, {}); FT.wizApply(m, { sec: parts[Object.keys(parts)[0]], parts }, mat);
      const r = FT.solve(m), pm = new Map(m.bars.map((b) => [b.id, b.part])), w = {};
      for (const e of r.els) { const p = pm.get(e.id); w[p] = Math.max(w[p] || 0, e.max.utilAll, e.max.utilDefl || 0, e.max.utilLtb || 0); }
      if (FT.cornerChecks) for (const c of FT.cornerChecks(r, m)) { const p = pm.get(c.bar); if (p && c.ratio > (w[p] || 0)) w[p] = c.ratio; }
      return { w, m, r };
    };
    for (const act of ['chook', 'lhook']) {
      const W = FT.wizNormalize(null); W.act = act;
      Object.assign(W.geo, { Lb: 1000, H: 500, Lt: 700, hookMode: 'auto' });
      W.loads = act === 'chook' ? [{ id: 1, kind: 'dist', v: (500 * 9.81) / 800, x1: 100, x2: 900 }] : [{ id: 1, kind: 'point', v: 500 * 9.81, x1: 500 }];
      W.cand.fams.CH = true; W.cand.plate = { t: [9.5], n: 1, hMin: 50, hMax: 400, hStep: 10, perPart: true };
      const s = FT.wizSizeParts(W, 9.5, mat, null);
      const nm = act === 'chook' ? 'Gancho C' : 'L invertido';
      check(`${nm}: encontrou alturas por parte`, s ? 1 : 0, 1, 1e-9);
      if (!s) continue;
      const parts = s.cand.parts, keys = Object.keys(parts);
      check(`${nm}: ${keys.length} partes com seção própria`, keys.length, act === 'chook' ? 3 : 2, 1e-9);
      const ok = partWorst(W, parts);
      check(`${nm}: todas as partes atendem (aprov. ≤ 100 %)`, Math.max(...Object.values(ok.w)) <= 1 + 1e-9 ? 1 : 0, 1, 1e-9);
      check(`${nm}: modelo final tem uma seção por parte`, ok.m.sections.length, keys.length, 1e-9);
      for (const p of keys) {
        const less = JSON.parse(JSON.stringify(parts)); less[p].dims.h -= 10;
        if (less[p].dims.h <= 9.5) continue;
        check(`${nm}: ${p} com 10 mm a menos não atende (altura mínima)`, partWorst(W, less).w[p] > 1 ? 1 : 0, 1, 1e-9);
      }
      const hMaxP = Math.max(...keys.map((p) => parts[p].dims.h));
      const uni = {}; keys.forEach((p) => (uni[p] = Object.assign({}, parts[p], { dims: { h: hMaxP, b: 9.5 } })));
      check(`${nm}: massa por parte ≤ massa com altura única`, s.m.mass <= partWorst(W, uni).r.els.reduce((a, e) => a + (e.L / 1000) * e.sp.mass, 0) + 1e-9 ? 1 : 0, 1, 1e-9);
    }
  }

  /* 22. Cantos curvos (Winkler-Bach) = Calc Gancho bloco C/Z: 2000 kg, SAE 1045, d = 250, chapa b = 150 × t = 25,4,
     ri = 60 mm → σi no canto = 106,94 MPa (rn = 119,735; e = 15,2647). Barra redonda: rn = (√ro + √ri)²/4. */
  if (FT.cornerChecks) {
    group('22. Cantos curvos do gancho C × Calc Gancho (σi no canto)');
    const g = FT.curvedSection({ type: 'rect', dims: { h: 150, b: 25.4 } }, 60);
    check('Chapa: rn = h / ln(ro/ri) = 119,735', g.rn, 119.735, 1e-5);
    check('Chapa: e = rc − rn = 15,2647', g.e, 15.2647, 1e-4);
    const gr = FT.curvedSection({ type: 'round', dims: { d: 40 } }, 30);
    check('Barra redonda: rn = (√ro + √ri)²/4', gr.rn, (Math.sqrt(70) + Math.sqrt(30)) ** 2 / 4, 1e-9);
    const gt = FT.curvedSection({ type: 'tubeRect', dims: { H: 150, B: 25.4, t: 12.7 } }, 60);
    check('Tubo com parede = metade da largura equivale à chapa cheia', gt.rn, g.rn, 1e-9);
    const mats = FT.defaultMaterials(), mat = mats.find((x) => x.name === 'SAE 1045');
    const sec = { id: 's', name: 'Chapa 150×25,4', type: 'rect', dims: { h: 150, b: 25.4 } };
    for (const act of ['chook', 'lhook']) {
      const W = FT.wizNormalize(null); W.act = act;
      Object.assign(W.geo, { Lb: 500, H: 400, Lt: 400, hookMode: 'auto', ri: 60 });
      W.loads = [{ id: 1, kind: 'point', v: 2000 * 9.81, x1: 250 }];
      const m = FT.wizBuild(W, null, {}); FT.wizApply(m, { sec }, mat);
      const r = FT.solve(m), cs = FT.cornerChecks(r, m);
      const nm = act === 'chook' ? 'Gancho C' : 'L invertido';
      check(`${nm}: 2 cantos verificados`, cs.length, 2, 1e-9);
      check(`${nm}: σi canto inferior = planilha (106,94 MPa)`, cs[0].si, 106.94, 1e-4);
      check(`${nm}: σi canto superior = planilha (106,94 MPa)`, cs[1].si, 106.94, 1e-4);
      const row = FT.limitCompare(r, m, {}).filter((x) => x.key === 'corner');
      check(`${nm}: quadro traz os 2 cantos`, row.length, 2, 1e-9);
      m.cornerR = 0;
      check(`${nm}: raio 0 = canto vivo, marcado para verificar`, FT.cornerChecks(r, m).every((c) => c.sharp) && FT.limitCompare(r, m, {}).filter((x) => x.key === 'corner').every((x) => x.ok === null) ? 1 : 0, 1, 1e-9);
    }
    const W = FT.wizNormalize(null); W.act = 'chook'; Object.assign(W.geo, { Lb: 500, H: 400, Lt: 400, hookMode: 'auto', ri: 10 });
    W.loads = [{ id: 1, kind: 'point', v: 2000 * 9.81, x1: 250 }];
    const m = FT.wizBuild(W, null, {}), ev = FT.wizEvaluate(m, { key: 'x', fam: 'CH', name: 'Chapa', sec, h: 150 }, mat, 100);
    check('Raio pequeno (10 mm): canto governa e reprova no assistente', ev.m.govern === 'canto curvo' && !ev.m.ok ? 1 : 0, 1, 1e-9);
  }

  /* 23. Viga caixão e Perfil L (P·L na união e na base) */
  {
    group('23. Viga caixão e Perfil L invertido (P·L)');
    const bx = FT.sectionProps({ type: 'box', dims: { H: 300, B: 200, tf: 12.7, tw: 8 } });
    const A = 300 * 200 - (200 - 16) * (300 - 25.4), I = (200 * 300 ** 3 - (200 - 16) * (300 - 25.4) ** 3) / 12;
    check('Caixão 300×200 (mesas 12,7, almas 8): A = B·H − b·h', bx.A, A, 1e-12);
    check('Caixão: Ix = (B·H³ − b·h³)/12', bx.I, I, 1e-12);
    check('Caixão: Av = 2·tw·(H − 2tf)', bx.Av, 2 * 8 * (300 - 25.4), 1e-12);
    const gb = FT.curvedSection({ type: 'box', dims: { H: 150, B: 25.4, tf: 0.0001, tw: 12.7 } }, 60);
    check('Caixão com almas = chapa cheia: rn igual ao da chapa (viga curva)', gb.rn, FT.curvedSection({ type: 'rect', dims: { h: 150, b: 25.4 } }, 60).rn, 1e-4);
    // Perfil L engastado: H 1500, braço 1000, 500 kgf na ponta (ψ 1,2) → M união = M base = 600 kgf × 1000 mm
    const st = Object.assign({}, FT.newModel().settings);
    const sec = { id: 's', name: 'TQ', type: 'catalog', perfil: 'TQ 100 x 100 x 6,35', dims: {} };
    const mats = FT.defaultMaterials();
    const m = { nodes: [N(1, 0, 0, FIX), N(2, 0, 1500), N(3, 1000, 1500, {}, { fy: -500 * 9.81 })], bars: [{ id: 1, n1: 1, n2: 2, mat: mats[0].id, sec: 's', hingeI: false, hingeJ: false, dists: [], pts: [] }, { id: 2, n1: 2, n2: 3, mat: mats[0].id, sec: 's', hingeI: false, hingeJ: false, dists: [], pts: [] }], materials: mats, sections: [sec], settings: st };
    const r = FT.solve(m);
    const PL = 500 * 9.81 * 1.2 * 1000;
    check('Perfil L: M na união = P·L (P com ψ)', Math.abs(r.els[1].at(0, true).M), PL, 1e-9);
    check('Perfil L: M na base = P·L', Math.abs(r.nodes[0].mz), PL, 1e-9);
    check('Perfil L: flecha do braço = P·L³/(3EI) (só o braço, em relação à união)', r.els[1].max.defl, (500 * 9.81 * 1.2 * 1000 ** 3) / (3 * 205000 * FT.sectionProps(sec).I), 2e-3);
    m.nodes[2].loads = { fx: 300 * 9.81 }; // força horizontal na ponta: M base = Fh·H, M união = 0
    const r2 = FT.solve(m);
    check('Perfil L, força horizontal: M na base = Fh·ψ·H', Math.abs(r2.nodes[0].mz), 300 * 9.81 * 1.2 * 1500, 1e-9);
  }

  // Relatório
  const el = document.getElementById('out');
  const rows = out.map((o) => {
    if (o.group) return `<tr class="g"><td colspan="5">${o.group}</td></tr>`;
    const f = (v) => (typeof v === 'number' ? v.toPrecision(7) : v);
    return `<tr class="${o.ok ? 'ok' : 'bad'}"><td>${o.ok ? '✔' : '✘'}</td><td>${o.name}</td><td>${f(o.got)}</td><td>${f(o.exp)}</td><td>${o.err != null ? (o.err * 100).toFixed(4) + ' %' : ''}</td></tr>`;
  });
  el.innerHTML = `<h2 class="${fail ? 'bad' : 'ok'}">${pass} aprovados, ${fail} reprovados</h2>
  <table><tr><th></th><th>Teste</th><th>Calculado</th><th>Analítico</th><th>Erro</th></tr>${rows.join('')}</table>`;
  window.TEST_RESULT = { pass, fail };
})();
