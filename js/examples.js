/* Estrutura 2D — modelos de exemplo (unidades internas: N, mm). */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});
  const kgf = 9.81;

  function base(name, units) {
    return {
      app: 'Estrutura2D', version: 1, name,
      nextNode: 1, nextBar: 1, nodes: [], bars: [],
      materials: FT.defaultMaterials(), sections: FT.defaultSections(),
      settings: { units: units || { L: 'm', F: 'kN' }, FS: 3, tauF: 0.577, deflN: 800, psi: 1.2, usePsi: true, selfWeight: false, critVer: 2, grid: 500, snapGrid: true, bthCat: 'B', gammaF: 1.4, Qloc: 1, ec3Curve: 'auto', blfMin: 3 },
      defaults: { mat: 'm1', sec: 's1' },
    };
  }
  function node(m, x, y, sup, loads) { const n = { id: m.nextNode++, x, y, sup: sup || {}, loads: loads || {} }; m.nodes.push(n); return n.id; }
  function bar(m, a, b, o) {
    const r = Object.assign({ id: m.nextBar++, n1: a, n2: b, mat: m.defaults.mat, sec: m.defaults.sec, hingeI: false, hingeJ: false, dists: [], pts: [] }, o || {});
    m.bars.push(r); return r.id;
  }
  const PIN = { ux: true, uy: true }, ROL = { uy: true }, FIX = { ux: true, uy: true, rz: true };
  const uq = (q) => ({ sys: 'G', qx1: 0, qy1: q, qx2: 0, qy2: q });

  FT.newModel = function () { return base('Novo modelo'); };

  FT.examples = {
    viga: {
      title: 'Viga biapoiada com carga distribuída',
      make() {
        const m = base('Viga biapoiada');
        m.defaults.sec = 's2';
        const a = node(m, 0, 0, PIN), b = node(m, 6000, 0, ROL);
        bar(m, a, b, { dists: [uq(-10)] });
        return m;
      },
    },
    continua: {
      title: 'Viga contínua com balanço',
      make() {
        const m = base('Viga contínua');
        m.defaults.sec = 's2';
        const a = node(m, 0, 0, PIN), b = node(m, 5000, 0, ROL), c = node(m, 10000, 0, ROL), d = node(m, 12000, 0, {}, { fy: -15000 });
        bar(m, a, b, { dists: [uq(-12)] }); bar(m, b, c, { dists: [uq(-12)] }); bar(m, c, d, { dists: [uq(-5)] });
        return m;
      },
    },
    portico: {
      title: 'Pórtico engastado com cargas vertical e de vento',
      make() {
        const m = base('Pórtico simples');
        m.defaults.sec = 's2';
        const a = node(m, 0, 0, FIX), b = node(m, 0, 4000, {}, { fx: 10000 }), c = node(m, 6000, 4000), d = node(m, 6000, 0, FIX);
        bar(m, a, b); bar(m, b, c, { dists: [uq(-15)] }); bar(m, c, d);
        return m;
      },
    },
    trelica: {
      title: 'Treliça Pratt (barras birrotuladas)',
      make() {
        const m = base('Treliça Pratt');
        m.defaults.sec = 's3';
        m.settings.grid = 1000;
        const tr = { hingeI: true, hingeJ: true };
        const bot = [], top = [];
        for (let i = 0; i <= 4; i++) bot.push(node(m, i * 2000, 0, i === 0 ? PIN : i === 4 ? ROL : {}, i > 0 && i < 4 ? { fy: -20000 } : {}));
        for (let i = 1; i <= 3; i++) top.push(node(m, i * 2000, 2000));
        for (let i = 0; i < 4; i++) bar(m, bot[i], bot[i + 1], tr);
        for (let i = 0; i < 2; i++) bar(m, top[i], top[i + 1], tr);
        bar(m, bot[0], top[0], tr); bar(m, top[2], bot[4], tr);
        for (let i = 0; i < 3; i++) bar(m, bot[i + 1], top[i], tr);
        bar(m, top[0], bot[2], tr); bar(m, bot[2], top[2], tr);
        return m;
      },
    },
    travessao: {
      title: 'Travessão de içamento com eslingas (kgf, mm)',
      make() {
        const m = base('Travessão de içamento', { L: 'mm', F: 'kgf' });
        m.settings.grid = 250;
        m.sections.push({ id: 's5', name: 'Eslinga (barra Ø20 equiv.)', type: 'round', dims: { d: 20 } });
        m.sections.push({ id: 's6', name: 'Tubo 200×100×6,3', type: 'tubeRect', dims: { H: 200, B: 100, t: 6.3 } });
        m.defaults.sec = 's6';
        const P = 2000 * kgf;
        // gancho do guindaste articulado (H); restrição horizontal no olhal C só para impedir o giro de corpo rígido
        // em torno do gancho (reação = 0 com carga simétrica)
        // cargas penduradas nas pontas; olhais das eslingas a 750 mm das pontas
        const A = node(m, 0, 0, {}, { fy: -P });
        const C = node(m, 750, 0, { ux: true });
        const D = node(m, 2250, 0);
        const B = node(m, 3000, 0, {}, { fy: -P });
        const H = node(m, 1500, 1200, PIN);
        bar(m, A, C); bar(m, C, D); bar(m, D, B);
        bar(m, H, C, { sec: 's5', hingeI: true, hingeJ: true });
        bar(m, H, D, { sec: 's5', hingeI: true, hingeJ: true });
        return m;
      },
    },
    gancho_c: {
      title: 'Gancho C 500 kg (garfo + coluna + braço superior, kgf, mm)',
      make() {
        // garfo de 1000 mm com a peça (500 kgf) distribuída de 100 a 900 mm; coluna de 500 mm; braço superior de 700 mm;
        // olhal no centro de gravidade (x = 500 mm), engastado só para fixar o modelo (momento de reação ≈ 0 = nivelado)
        const m = base('Gancho C 500 kg', { L: 'mm', F: 'kgf' });
        m.settings.grid = 100;
        m.sections.push({ id: 's7', name: 'Tubo 120×80×6,3', type: 'tubeRect', dims: { H: 120, B: 80, t: 6.3 } });
        m.defaults.sec = 's7';
        const W = 500 * kgf, q = -W / 800;
        const f0 = node(m, 0, 0), f1 = node(m, 100, 0), f2 = node(m, 900, 0), f3 = node(m, 1000, 0);
        const t0 = node(m, 0, 500), eye = node(m, 500, 500, FIX), t2 = node(m, 700, 500);
        bar(m, f0, f1); bar(m, f1, f2, { dists: [uq(q)] }); bar(m, f2, f3);
        bar(m, f0, t0);
        bar(m, t0, eye); bar(m, eye, t2);
        m.corners = [{ node: f0, name: 'inferior (garfo–coluna)' }, { node: t0, name: 'superior (coluna–braço)' }];
        m.cornerR = 60; // raio interno dos cantos (editável na aba Critérios)
        return m;
      },
    },
    l_invertido: {
      title: 'L invertido 500 kg (coluna + braço superior; peça com CG a 500 mm)',
      make() {
        // só a coluna e o braço superior do gancho C; a peça no garfo entra na base como F = 500 kgf e M = F·e (e = 500 mm)
        const m = base('L invertido 500 kg', { L: 'mm', F: 'kgf' });
        m.settings.grid = 100;
        m.sections.push({ id: 's7', name: 'Tubo 120×80×6,3', type: 'tubeRect', dims: { H: 120, B: 80, t: 6.3 } });
        m.defaults.sec = 's7';
        const W = 500 * kgf, e = 500;
        const b0 = node(m, 0, 0, {}, { fy: -W, mz: -W * e });
        const t0 = node(m, 0, 500), eye = node(m, 500, 500, FIX), t2 = node(m, 700, 500);
        bar(m, b0, t0); bar(m, t0, eye); bar(m, eye, t2);
        m.corners = [{ node: b0, name: 'inferior (coluna–garfo)' }, { node: t0, name: 'superior (coluna–braço)' }];
        m.cornerR = 60;
        return m;
      },
    },
  };
})();
