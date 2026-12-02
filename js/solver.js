/* Estrutura 2D — solver de pórtico plano (método da rigidez direta).
   Elemento de pórtico Euler-Bernoulli com rótulas nas extremidades (condensação estática).
   Unidades internas: N, mm, MPa.

   Convenções:
   - Eixos globais: X para a direita, Y para cima, giro anti-horário positivo.
   - Eixo local x do nó inicial (n1) para o final (n2); y local = x local girado 90° anti-horário.
   - N > 0 tração; M > 0 traciona a face de y local negativo ("embaixo" numa viga desenhada
     da esquerda para a direita); V = dM/dx. */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  function localStiff(E, A, I, L) {
    const a = (E * A) / L, b = (12 * E * I) / L ** 3, c = (6 * E * I) / L ** 2, d = (4 * E * I) / L, e = (2 * E * I) / L;
    return [
      [a, 0, 0, -a, 0, 0],
      [0, b, c, 0, -b, c],
      [0, c, d, 0, -c, e],
      [-a, 0, 0, a, 0, 0],
      [0, -b, -c, 0, b, -c],
      [0, c, e, 0, -c, d],
    ];
  }

  /* Libera um grau de liberdade (rótula) por condensação estática. */
  function condense(k, f, c) {
    const kcc = k[c][c];
    if (Math.abs(kcc) > 0) {
      for (let i = 0; i < 6; i++) {
        if (i === c) continue;
        const kic = k[i][c];
        if (kic === 0) continue;
        for (let j = 0; j < 6; j++) if (j !== c) k[i][j] -= (kic * k[c][j]) / kcc;
        f[i] -= (kic * f[c]) / kcc;
      }
    }
    for (let i = 0; i < 6; i++) { k[i][c] = 0; k[c][i] = 0; }
    f[c] = 0;
  }

  function hermite(xi, L) {
    const x2 = xi * xi, x3 = x2 * xi;
    return [1 - 3 * x2 + 2 * x3, L * (xi - 2 * x2 + x3), 3 * x2 - 2 * x3, L * (-x2 + x3)];
  }

  /* Cargas nodais equivalentes (= reações de engastamento perfeito com sinal trocado). */
  const GP = [[0.5 - 0.5 * Math.sqrt(0.6), 5 / 18], [0.5, 8 / 18], [0.5 + 0.5 * Math.sqrt(0.6), 5 / 18]];
  function eqLoads(L, dists, pts) {
    const f = [0, 0, 0, 0, 0, 0];
    for (const d of dists) {
      for (const [xi, w] of GP) {
        const px = d.p1x + (d.p2x - d.p1x) * xi;
        const py = d.p1y + (d.p2y - d.p1y) * xi;
        const H = hermite(xi, L), wl = w * L;
        f[0] += wl * px * (1 - xi); f[3] += wl * px * xi;
        f[1] += wl * py * H[0]; f[2] += wl * py * H[1];
        f[4] += wl * py * H[2]; f[5] += wl * py * H[3];
      }
    }
    for (const p of pts) {
      const xi = p.a / L, H = hermite(xi, L);
      f[0] += p.px * (1 - xi); f[3] += p.px * xi;
      f[1] += p.py * H[0]; f[2] += p.py * H[1]; f[4] += p.py * H[2]; f[5] += p.py * H[3];
    }
    return f;
  }

  function rotT(c, s) {
    return [
      [c, s, 0, 0, 0, 0],
      [-s, c, 0, 0, 0, 0],
      [0, 0, 1, 0, 0, 0],
      [0, 0, 0, c, s, 0],
      [0, 0, 0, -s, c, 0],
      [0, 0, 0, 0, 0, 1],
    ];
  }

  /* Gauss com pivoteamento parcial. Retorna {x} ou {singular: índice}. */
  function gaussSolve(A, b) {
    const n = b.length;
    let maxDiag = 0;
    for (let i = 0; i < n; i++) maxDiag = Math.max(maxDiag, Math.abs(A[i][i]));
    const tol = 1e-11 * (maxDiag || 1);
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let k = 0; k < n; k++) {
      let p = k, mx = Math.abs(A[k][k]);
      for (let i = k + 1; i < n; i++) { const v = Math.abs(A[i][k]); if (v > mx) { mx = v; p = i; } }
      if (mx < tol) return { singular: perm[k] };
      if (p !== k) { [A[p], A[k]] = [A[k], A[p]]; [b[p], b[k]] = [b[k], b[p]]; [perm[p], perm[k]] = [perm[k], perm[p]]; }
      const Ak = A[k], piv = Ak[k];
      for (let i = k + 1; i < n; i++) {
        const Ai = A[i], m = Ai[k] / piv;
        if (m === 0) continue;
        for (let j = k; j < n; j++) Ai[j] -= m * Ak[j];
        b[i] -= m * b[k];
      }
    }
    const x = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      const Ai = A[i];
      for (let j = i + 1; j < n; j++) s -= Ai[j] * x[j];
      x[i] = s / Ai[i];
    }
    return { x };
  }

  const DIR = ['X', 'Y', 'giro'];

  function solve(model) {
    const st = model.settings;
    const nodes = model.nodes, bars = model.bars;
    const res = { ok: false, warnings: [] };
    if (!bars.length) { res.error = 'Modelo vazio: desenhe barras para calcular.'; res.empty = true; return res; }

    const nIdx = new Map(nodes.map((n, i) => [n.id, i]));
    const nd = nodes.length * 3;
    const K = Array.from({ length: nd }, () => new Float64Array(nd));
    const Feq = new Float64Array(nd), P = new Float64Array(nd), Ks = new Float64Array(nd);
    const fixed = new Uint8Array(nd);
    const conn = new Uint16Array(nodes.length);
    const psi = st.usePsi ? st.psi : 1;
    const mats = new Map(model.materials.map((m) => [m.id, m]));
    const secs = new Map(model.sections.map((s) => [s.id, s]));
    const G = FT.units.G;
    const els = [];

    for (const b of bars) {
      const i = nIdx.get(b.n1), j = nIdx.get(b.n2);
      if (i == null || j == null) { res.error = `Barra ${b.id}: nó inexistente.`; return res; }
      conn[i]++; conn[j]++;
      const ni = nodes[i], nj = nodes[j];
      const dx = nj.x - ni.x, dy = nj.y - ni.y, L = Math.hypot(dx, dy);
      if (L < 1e-6) { res.error = `Barra ${b.id} tem comprimento nulo.`; return res; }
      const c = dx / L, s = dy / L;
      const mat = mats.get(b.mat), sec = secs.get(b.sec);
      if (!mat) { res.error = `Barra ${b.id}: material não definido.`; return res; }
      if (!sec) { res.error = `Barra ${b.id}: seção não definida.`; return res; }
      const sp = FT.sectionProps(sec);
      if (!sp.ok) { res.error = `Seção "${sec.name}" com propriedades inválidas (confira as dimensões).`; return res; }
      if (!(mat.E > 0)) { res.error = `Material "${mat.name}" com E inválido.`; return res; }

      const toLoc = (qx, qy) => [qx * c + qy * s, -qx * s + qy * c];
      const dists = [], pts = [];
      for (const d of b.dists || []) {
        const p1 = d.sys === 'L' ? [d.qx1, d.qy1] : toLoc(d.qx1, d.qy1);
        const p2 = d.sys === 'L' ? [d.qx2, d.qy2] : toLoc(d.qx2, d.qy2);
        dists.push({ p1x: p1[0] * psi, p1y: p1[1] * psi, p2x: p2[0] * psi, p2y: p2[1] * psi });
      }
      let selfW = 0;
      if (st.selfWeight) {
        selfW = mat.rho * sp.A * G * 1e-9; // N/mm
        const p = toLoc(0, -selfW * psi);
        dists.push({ p1x: p[0], p1y: p[1], p2x: p[0], p2y: p[1], self: true });
      }
      for (const p of b.pts || []) {
        const a = Math.min(Math.max(p.a, 0), L);
        const q = p.sys === 'L' ? [p.fx, p.fy] : toLoc(p.fx, p.fy);
        pts.push({ a, px: q[0] * psi, py: q[1] * psi });
      }

      const k = localStiff(mat.E, sp.A, sp.I, L);
      const f = eqLoads(L, dists, pts);
      if (b.hingeI) condense(k, f, 2);
      if (b.hingeJ) condense(k, f, 5);

      const T = rotT(c, s);
      const kg = Array.from({ length: 6 }, () => new Float64Array(6));
      for (let a = 0; a < 6; a++)
        for (let bb = 0; bb < 6; bb++) {
          let sum = 0;
          for (let p = 0; p < 6; p++) {
            const Tpa = T[p][a];
            if (Tpa === 0) continue;
            for (let q = 0; q < 6; q++) if (T[q][bb] !== 0) sum += Tpa * k[p][q] * T[q][bb];
          }
          kg[a][bb] = sum;
        }
      const fg = new Float64Array(6);
      for (let a = 0; a < 6; a++) { let sum = 0; for (let p = 0; p < 6; p++) sum += T[p][a] * f[p]; fg[a] = sum; }
      const dofs = [3 * i, 3 * i + 1, 3 * i + 2, 3 * j, 3 * j + 1, 3 * j + 2];
      for (let a = 0; a < 6; a++) {
        Feq[dofs[a]] += fg[a];
        for (let bb = 0; bb < 6; bb++) K[dofs[a]][dofs[bb]] += kg[a][bb];
      }
      els.push({ b, i, j, L, c, s, E: mat.E, sp, mat, sec, k, f, T, dofs, dists, pts, selfW });
    }

    nodes.forEach((n, i) => {
      const l = n.loads || {};
      P[3 * i] += (l.fx || 0) * psi; P[3 * i + 1] += (l.fy || 0) * psi; P[3 * i + 2] += (l.mz || 0) * psi;
      const sp = n.sup || {};
      if (sp.ux) fixed[3 * i] = 1; else if (sp.kx > 0) Ks[3 * i] = sp.kx;
      if (sp.uy) fixed[3 * i + 1] = 1; else if (sp.ky > 0) Ks[3 * i + 1] = sp.ky;
      if (sp.rz) fixed[3 * i + 2] = 1; else if (sp.kr > 0) Ks[3 * i + 2] = sp.kr;
    });

    // GLs sem rigidez: nós isolados e giro de nós onde todas as barras são rotuladas
    let maxDiag = 0;
    for (let d = 0; d < nd; d++) maxDiag = Math.max(maxDiag, Math.abs(K[d][d] + Ks[d]));
    const auto = new Uint8Array(nd);
    for (let d = 0; d < nd; d++) {
      if (fixed[d]) continue;
      const ni = (d / 3) | 0;
      if (Math.abs(K[d][d] + Ks[d]) <= 1e-14 * maxDiag) {
        if (conn[ni] === 0) { auto[d] = 1; continue; }
        if (d % 3 === 2 && Math.abs(P[d]) < 1e-12) { auto[d] = 1; continue; }
        res.error = `Estrutura instável (hipostática): o nó ${nodes[ni].id} não tem rigidez na direção ${DIR[d % 3]}. Confira apoios e rótulas.`;
        res.badNode = nodes[ni].id;
        return res;
      }
    }

    const free = [];
    for (let d = 0; d < nd; d++) if (!fixed[d] && !auto[d]) free.push(d);
    const nf = free.length;
    const Kf = Array.from({ length: nf }, () => new Float64Array(nf));
    const rhs = new Float64Array(nf);
    for (let a = 0; a < nf; a++) {
      const da = free[a];
      for (let bb = 0; bb < nf; bb++) Kf[a][bb] = K[da][free[bb]];
      Kf[a][a] += Ks[da];
      rhs[a] = P[da] + Feq[da];
    }
    const u = new Float64Array(nd);
    if (nf > 0) {
      const sol = gaussSolve(Kf, rhs);
      if (sol.singular != null) {
        const d = free[sol.singular], ni = (d / 3) | 0;
        res.error = `Estrutura instável (hipostática ou mecanismo). Verifique os apoios e as rótulas próximas ao nó ${nodes[ni].id} (direção ${DIR[d % 3]}).`;
        res.badNode = nodes[ni].id;
        return res;
      }
      free.forEach((d, a) => (u[d] = sol.x[a]));
    }

    // Reações (inclui força nas molas)
    const R = new Float64Array(nd);
    for (let d = 0; d < nd; d++) {
      if (!fixed[d] && !(Ks[d] > 0)) continue;
      let sum = 0;
      const Kd = K[d];
      for (let q = 0; q < nd; q++) sum += Kd[q] * u[q];
      R[d] = sum - Feq[d] - P[d];
    }

    res.nodes = nodes.map((n, i) => ({
      id: n.id,
      dx: u[3 * i], dy: u[3 * i + 1], rz: auto[3 * i + 2] ? NaN : u[3 * i + 2],
      rx: R[3 * i], ry: R[3 * i + 1], mz: R[3 * i + 2],
      hasR: [fixed[3 * i] || Ks[3 * i] > 0, fixed[3 * i + 1] || Ks[3 * i + 1] > 0, fixed[3 * i + 2] || Ks[3 * i + 2] > 0],
    }));

    // Verificação de equilíbrio global
    let sFx = 0, sFy = 0, sLoad = 0;
    for (let d = 0; d < nd; d += 3) { sFx += R[d] + P[d] + Feq[d]; sFy += R[d + 1] + P[d + 1] + Feq[d + 1]; sLoad += Math.abs(P[d]) + Math.abs(P[d + 1]) + Math.abs(Feq[d]) + Math.abs(Feq[d + 1]); }
    res.equilibrium = { fx: sFx, fy: sFy };
    if (sLoad > 0 && (Math.abs(sFx) + Math.abs(sFy)) > 1e-6 * sLoad) res.warnings.push('Equilíbrio global com resíduo numérico acima do esperado.');

    // Pós-processamento por barra
    const sAdmFac = 1 / (st.FS || 3);
    res.els = els.map((e) => postElement(e, u, st, sAdmFac));
    res.psi = psi;
    res.ok = true;

    computeSpans(res, nodes, bars, nIdx, fixed, Ks, st);
    res.els.forEach((r, k) => memberBuck(r, els[k], st, psi));
    // chapa / barra retangular alta: flambagem lateral (AISC F11) entra no aproveitamento da barra
    res.els.forEach((r) => { const p = plateLTB(r, st.FS || 3); if (p) { r.max.utilLtb = p.ratio; if (p.reduced) r.max.utilAll = Math.max(r.max.utilAll, p.ratio); } });

    let worst = null, maxD = 0;
    for (const r of res.els) {
      if (!worst || r.max.utilAll > worst.max.utilAll) worst = r;
      maxD = Math.max(maxD, r.max.disp);
    }
    res.worst = worst;
    res.maxDisp = maxD;
    return res;
  }

  /* Flecha por "trecho": barras colineares encadeadas por nós sem apoio e sem outras barras formam
     um trecho físico (ex.: viga dividida em várias barras). A flecha é medida em relação à corda entre
     as extremidades deslocadas do trecho; em balanço, em relação à tangente no engaste. Limite: Ltrecho/n. */
  function computeSpans(res, nodes, bars, nIdx, fixed, Ks, st) {
    const adj = nodes.map(() => []);
    bars.forEach((b, k) => { adj[nIdx.get(b.n1)].push(k); adj[nIdx.get(b.n2)].push(k); });
    const supported = (i) => fixed[3 * i] || fixed[3 * i + 1] || fixed[3 * i + 2] || Ks[3 * i] > 0 || Ks[3 * i + 1] > 0 || Ks[3 * i + 2] > 0;
    const dirOf = (k, fromIdx) => {
      const e = res.els[k];
      return nIdx.get(bars[k].n1) === fromIdx ? [e.c, e.s] : [-e.c, -e.s];
    };
    const passThrough = (i) => {
      if (adj[i].length !== 2 || supported(i)) return false;
      const [k1, k2] = adj[i];
      const d1 = dirOf(k1, i), d2 = dirOf(k2, i);
      return Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) < 1e-6 && d1[0] * d2[0] + d1[1] * d2[1] < 0;
    };
    const done = new Set();
    const n = st.deflN || 800;
    for (let k0 = 0; k0 < bars.length; k0++) {
      if (done.has(k0)) continue;
      // anda até uma extremidade do trecho
      let k = k0, from = nIdx.get(bars[k].n2);
      for (let guard = 0; guard < bars.length; guard++) {
        const other = nIdx.get(bars[k].n1) === from ? nIdx.get(bars[k].n2) : nIdx.get(bars[k].n1);
        if (!passThrough(other)) { from = other; break; }
        const nk = adj[other].find((q) => q !== k);
        k = nk; from = other;
      }
      // percorre o trecho a partir da extremidade 'from'
      const chain = [];
      let start = from, cur = from;
      for (let guard = 0; guard <= bars.length; guard++) {
        chain.push(k); done.add(k);
        const next = nIdx.get(bars[k].n1) === cur ? nIdx.get(bars[k].n2) : nIdx.get(bars[k].n1);
        cur = next;
        if (!passThrough(cur)) break;
        const nk = adj[cur].find((q) => q !== k);
        if (done.has(nk)) break;
        k = nk;
      }
      const end = cur;
      const A = nodes[start], B = nodes[end];
      const Lc = Math.hypot(B.x - A.x, B.y - A.y);
      const ux = (B.x - A.x) / Lc, uy = (B.y - A.y) / Lc;
      const dA = [res.nodes[start].dx, res.nodes[start].dy], dB = [res.nodes[end].dx, res.nodes[end].dy];
      const freeA = adj[start].length === 1 && !supported(start);
      const freeB = adj[end].length === 1 && !supported(end);
      let ref; // função posição -> deslocamento de referência
      if (freeA !== freeB) {
        const E = freeA ? end : start, PE = nodes[E], dE = [res.nodes[E].dx, res.nodes[E].dy];
        const th = Number.isFinite(res.nodes[E].rz) ? res.nodes[E].rz : 0;
        ref = (x, y) => [dE[0] - th * (y - PE.y), dE[1] + th * (x - PE.x)];
      } else {
        ref = (x, y) => { const s = ((x - A.x) * ux + (y - A.y) * uy) / Lc; return [dA[0] + (dB[0] - dA[0]) * s, dA[1] + (dB[1] - dA[1]) * s]; };
      }
      let dmax = 0;
      for (const q of chain) {
        const e = res.els[q], P0 = nodes[nIdx.get(bars[q].n1)];
        for (const s of e.stations) {
          const x = P0.x + e.c * s.x, y = P0.y + e.s * s.x;
          const r = ref(x, y);
          const rel = [s.dx - r[0], s.dy - r[1]];
          dmax = Math.max(dmax, Math.abs(-rel[0] * uy + rel[1] * ux));
        }
      }
      const adm = Lc / n;
      for (const q of chain) {
        const mx = res.els[q].max;
        mx.defl = dmax; mx.dispAdm = adm; mx.spanL = Lc; mx.cantilever = freeA !== freeB; mx.utilDefl = dmax / adm;
      }
    }
  }

  /* Flambagem da barra comprimida (aba Calc Flambagem). A força de compressão é tomada SEM o fator
     dinâmico ψ (cada norma já traz o seu fator), como na planilha. Verificação principal: ASME BTH-1.
     Flexo-compressão: interação simplificada na forma da BTH-1 (eq. 3-29) com Cm = 1 e Fb = σadm do critério. */
  function memberBuck(r, e, st, psi) {
    const mx = r.max;
    mx.utilBuck = 0;
    const comp = -mx.Nmin;
    const b = e.b, bk = b.buck || {};
    const autoCond = mx.cantilever ? 'e' : 'd';
    const cond = bk.cond && bk.cond !== 'auto' ? bk.cond : autoCond;
    const cs = FT.buckCases.find((c) => c[0] === cond) || FT.buckCases[3];
    const K = bk.K > 0 ? bk.K : cs[3];
    const Lb = bk.Lb > 0 ? bk.Lb : mx.spanL || r.L;
    r.buckCfg = { cond, condAuto: !(bk.cond && bk.cond !== 'auto'), K, Kauto: !(bk.K > 0), Lb, LbAuto: !(bk.Lb > 0) };
    if (!(comp > 1e-6 * (1 + Math.abs(mx.Nmax)))) { r.buck = null; mx.utilAll = Math.max(mx.util, 0); return; }
    const sp = r.sp, mat = e.mat;
    const curve = st.ec3Curve && st.ec3Curve !== 'auto' ? st.ec3Curve : FT.ec3CurveFor(e.sec);
    const Nd = FT.bthNd[st.bthCat || 'B'];
    const P = comp / psi;
    const o = FT.memberBuckling({ P, A: sp.A, r: sp.rmin, L: Lb, K, fy: mat.fy, E: mat.E, Nd, gf: st.gammaF || 1.4, Q: st.Qloc || 1, curve });
    // flexo-compressão (no plano: amplificação com o raio de giração do eixo de flexão)
    const lamX = (K * Lb) / sp.r;
    const Fe = (Math.PI ** 2 * mat.E) / (1.15 * Nd * lamX ** 2);
    const fa = P / sp.A, fb = mx.Mabs / psi / sp.W;
    const sAdm = r.sAdm;
    o.fa = fa; o.fb = fb; o.Fe = Fe; o.lamX = lamX;
    o.inter = fa >= Fe ? Infinity : fa / o.Fa + fb / ((1 - fa / Fe) * sAdm);
    o.weakAxis = sp.ry < sp.r;
    r.buck = o;
    mx.utilBuck = Math.max(o.utilBTH, mx.Mabs > 0 ? o.inter : 0);
    mx.lamFail = !o.lamOkBTH;
    mx.utilAll = Math.max(mx.util, mx.utilBuck, mx.lamFail ? 1.0001 : 0);
  }

  function postElement(e, u, st, sAdmFac) {
    const { L, c, s, E, sp, mat, dists, pts, k, f, T, dofs } = e;
    const ug = dofs.map((d) => u[d]);
    const ul = [0, 0, 0, 0, 0, 0];
    for (let a = 0; a < 6; a++) { let sum = 0; for (let q = 0; q < 6; q++) sum += T[a][q] * ug[q]; ul[a] = sum; }
    const F = [0, 0, 0, 0, 0, 0];
    for (let a = 0; a < 6; a++) { let sum = -f[a]; for (let q = 0; q < 6; q++) sum += k[a][q] * ul[q]; F[a] = sum; }

    /* Esforços internos exatos por equilíbrio do trecho [0, x]. right=true inclui carga concentrada em x. */
    function forces(x, right) {
      let nx = 0, vy = 0, my = 0;
      for (const d of dists) {
        const ddx = d.p2x - d.p1x, ddy = d.p2y - d.p1y;
        nx += d.p1x * x + (ddx * x * x) / (2 * L);
        vy += d.p1y * x + (ddy * x * x) / (2 * L);
        my += (d.p1y * x * x) / 2 + (ddy * x ** 3) / (6 * L);
      }
      for (const p of pts) {
        if (p.a < x || (right && p.a === x)) { nx += p.px; vy += p.py; my += p.py * (x - p.a); }
      }
      return { N: -F[0] - nx, V: F[1] + vy, M: -F[2] + F[1] * x + my };
    }

    // Deslocamentos ao longo da barra: v'' = M/EI, u' = N/EA (integração numérica fina)
    const nG = 240, h = L / nG;
    const EI = E * sp.I, EA = E * sp.A;
    const th = new Float64Array(nG + 1), w = new Float64Array(nG + 1), ua = new Float64Array(nG + 1);
    let kPrev = forces(0, true), cPrev = kPrev.M / EI, ePrev = kPrev.N / EA;
    for (let q = 1; q <= nG; q++) {
      const x = q === nG ? L : q * h;
      const fr = forces(x, q !== nG);
      const cv = fr.M / EI, ev = fr.N / EA;
      th[q] = th[q - 1] + ((cPrev + cv) / 2) * h;
      w[q] = w[q - 1] + ((th[q - 1] + th[q]) / 2) * h;
      ua[q] = ua[q - 1] + ((ePrev + ev) / 2) * h;
      cPrev = cv; ePrev = ev;
    }
    const cv = (ul[4] - ul[1] - w[nG]) / L;
    const cu = (ul[3] - ul[0] - ua[nG]) / L;
    function disp(x) {
      const t = Math.min(Math.max(x / h, 0), nG), q = Math.min(Math.floor(t), nG - 1), r = t - q;
      const wx = w[q] * (1 - r) + w[q + 1] * r;
      const uax = ua[q] * (1 - r) + ua[q + 1] * r;
      const vl = ul[1] + cv * x + wx;
      const ulx = ul[0] + cu * x + uax;
      return { u: ulx, v: vl, dx: ulx * c - vl * s, dy: ulx * s + vl * c };
    }

    const sAdm = mat.fy * sAdmFac;
    const tAdm = (st.tauF || 0.577) * sAdm;
    const dAdm = L / (st.deflN || 800);
    function stress(fr) {
      const sig = Math.abs(fr.N) / sp.A + Math.abs(fr.M) / sp.W;
      const tau = (sp.k * Math.abs(fr.V)) / sp.Av;
      const seq = Math.sqrt(sig * sig + 3 * tau * tau);
      return { sig, tau, seq, util: Math.max(seq / sAdm, tau / tAdm) };
    }
    function at(x, right = true) {
      const fr = forces(x, right && x < L);
      const dp = disp(x);
      return Object.assign({ x }, fr, dp, stress(fr));
    }

    // Estações: malha uniforme + posições de cargas concentradas (dos dois lados) + zeros de V
    const nS = 48;
    const keys = [];
    for (let q = 0; q <= nS; q++) keys.push([(q / nS) * L, true]);
    for (const p of pts) if (p.a > 0 && p.a < L) { keys.push([p.a, false]); keys.push([p.a, true]); }
    keys.sort((a, b) => a[0] - b[0] || (a[1] === b[1] ? 0 : a[1] ? 1 : -1));
    let stations = keys.map(([x, r]) => at(x, r));
    const extra = [];
    for (let q = 0; q < stations.length - 1; q++) {
      const A = stations[q], B = stations[q + 1];
      if (B.x - A.x < 1e-9) continue;
      if (A.V * B.V < 0) {
        let lo = A.x, hi = B.x, vlo = A.V;
        for (let it = 0; it < 50; it++) {
          const mid = (lo + hi) / 2, vm = forces(mid, true).V;
          if (vm * vlo <= 0) hi = mid; else { lo = mid; vlo = vm; }
        }
        extra.push(at((lo + hi) / 2, true));
      }
    }
    if (extra.length) stations = stations.concat(extra).sort((a, b) => a.x - b.x);

    const mx = { Nmax: -Infinity, Nmin: Infinity, Vabs: 0, Mmax: -Infinity, Mmin: Infinity, sig: 0, tau: 0, seq: 0, util: 0, disp: 0, xUtil: 0 };
    for (const p of stations) {
      mx.Nmax = Math.max(mx.Nmax, p.N); mx.Nmin = Math.min(mx.Nmin, p.N);
      mx.Vabs = Math.max(mx.Vabs, Math.abs(p.V));
      mx.Mmax = Math.max(mx.Mmax, p.M); mx.Mmin = Math.min(mx.Mmin, p.M);
      mx.sig = Math.max(mx.sig, p.sig); mx.tau = Math.max(mx.tau, p.tau);
      if (p.seq > mx.seq) mx.seq = p.seq;
      if (p.util > mx.util) { mx.util = p.util; mx.xUtil = p.x; }
      mx.disp = Math.max(mx.disp, Math.hypot(p.dx, p.dy));
    }
    mx.Mabs = Math.max(Math.abs(mx.Mmax), Math.abs(mx.Mmin));
    mx.utilAll = mx.util;
    mx.dispAdm = dAdm;
    mx.utilDefl = mx.disp / dAdm;

    return {
      id: e.b.id, n1: e.b.n1, n2: e.b.n2, L, c, s, F, ul,
      sAdm, tAdm, sp, mat: mat.name, E: mat.E, sec: e.sec.name, selfW: e.selfW,
      at, stations, max: mx,
    };
  }

  /* Quadro "calculado × admissível" (pior barra de cada critério), usado na aba Resultados, no assistente e no memorial.
     Critérios da planilha: σadm = σy/FS, τadm = razão·σadm, σeq = √(σ² + 3τ²) ≤ σadm, flecha ≤ L/n, flambagem BTH-1.
     extra: { blf, blfMin, local: { r, what } } (opcionais). Tensões em MPa, flecha em mm, forças em N. */
  /* Flambagem lateral de chapa / barra retangular fletida no plano da altura (AISC 360, seção F11, Cb = 1):
     λ = Lb·h/t²; se λ ≤ 1,9·E/fy não há redução (Mn ≥ My); acima, Fcr = 1,9·E/λ e a tensão de flexão admissível
     passa a ser Fcr/FS. Lb = comprimento do trecho (balanço: comprimento do balanço). t = espessura total (chapas unidas). */
  function plateLTB(e, FS) {
    const sp = e.sp;
    if (!sp || sp.shape !== 'rect' || !(sp.bRect > 0) || !(sp.h > sp.bRect)) return null;
    const Lb = e.max.spanL || e.L, t = sp.bRect, E = e.E || 205000;
    const fy = e.sAdm * FS, lam = (Lb * sp.h) / (t * t), Fcr = (1.9 * E) / lam;
    const adm = Math.min(fy, Fcr) / FS, calc = e.max.Mabs / sp.W;
    return { lam, lamLim: (1.9 * E) / fy, Fcr, adm, calc, ratio: calc / adm, Lb, reduced: Fcr < fy };
  }
  FT.plateLTB = plateLTB;

  /* Viga curva (Winkler-Bach) — canto com raio interno ri. Retorna a geometria da seção curva:
     A, rn = A / ∫dA/r (linha neutra), rc (centroide), ro = ri + h, e = rc − rn. h = altura no plano da curva. */
  function curvedSection(sec, ri) {
    if (!sec || !(ri > 0)) return null;
    const d = sec.dims || {}, P = Math.PI, ln = Math.log;
    let h, A, I1;
    const rectBand = (b, r1, r2) => b * ln(r2 / r1); // ∫dA/r de uma faixa retangular de largura b entre r1 e r2
    const circ = (c, rc) => 2 * P * (rc - Math.sqrt(rc * rc - c * c)); // ∫dA/r de um círculo de raio c com centro em rc
    let g = sec.type, p = null;
    if (g === 'catalog') {
      p = FT.perfil(sec.perfil);
      if (!p || !(p.h > 0) || !(p.bf > 0) || !(p.tw > 0)) return null;
      if (FT.isTubo(p)) g = 'tubeRectP'; else if (p.tf > 0 && /^(W|HP|H|I)$/.test(p.fam)) g = 'IP'; else return null;
    }
    switch (g) {
      case 'rect': h = d.h; A = d.b * d.h; I1 = rectBand(d.b, ri, ri + h); break;
      case 'round': h = d.d; A = (P * h * h) / 4; I1 = circ(h / 2, ri + h / 2); break;
      case 'tubeRound': { h = d.D; const c1 = h / 2, c2 = h / 2 - d.t, rc = ri + h / 2; A = P * (c1 * c1 - c2 * c2); I1 = circ(c1, rc) - circ(c2, rc); break; }
      case 'tubeRect': case 'tubeRectP': {
        const H = g === 'tubeRect' ? d.H : p.h, B = g === 'tubeRect' ? d.B : p.bf, t = g === 'tubeRect' ? d.t : p.tw;
        h = H; A = B * H - (B - 2 * t) * (H - 2 * t); I1 = rectBand(B, ri, ri + H) - rectBand(B - 2 * t, ri + t, ri + H - t); break;
      }
      case 'box': {
        const H = d.H, B = d.B, tf = d.tf, tw = d.tw;
        h = H; A = B * H - (B - 2 * tw) * (H - 2 * tf);
        I1 = rectBand(B, ri, ri + tf) + rectBand(2 * tw, ri + tf, ri + H - tf) + rectBand(B, ri + H - tf, ri + H); break;
      }
      case 'I': case 'IP': {
        const hh = g === 'I' ? d.h : p.h, b = g === 'I' ? d.b : p.bf, tf = g === 'I' ? d.tf : p.tf, tw = g === 'I' ? d.tw : p.tw;
        h = hh; A = 2 * b * tf + (hh - 2 * tf) * tw;
        I1 = rectBand(b, ri, ri + tf) + rectBand(tw, ri + tf, ri + hh - tf) + rectBand(b, ri + hh - tf, ri + hh); break;
      }
      default: return null;
    }
    if (!(h > 0) || !(A > 0) || !(I1 > 0)) return null;
    const rn = A / I1, rc = ri + h / 2;
    return { h, A, rn, rc, ro: ri + h, e: rc - rn, ri };
  }
  FT.curvedSection = curvedSection;

  /* Cantos curvos do gancho C / L invertido (model.corners = [{ node, name }], model.cornerR = raio interno).
     Como a Calc Gancho (bloco C / Z): força e momento inteiros na seção do canto (conservador):
     σi = |N|/A + |M|·(rn − ri)/(A·e·ri)  (borda interna, tração)   σo = |N|/A − |M|·(ro − rn)/(A·e·ro)  (borda externa).
     N e M = maiores valores das barras que chegam ao nó; verifica com a seção de cada barra e fica com a pior. */
  function cornerChecks(res, model) {
    const out = [];
    if (!res || !res.ok || !Array.isArray(model.corners) || !model.corners.length) return out;
    const ri = model.cornerR;
    for (const c of model.corners) {
      const ends = [];
      for (const e of res.els) {
        if (e.n1 !== c.node && e.n2 !== c.node) continue;
        const f = e.at(e.n1 === c.node ? 0 : e.L, e.n1 === c.node);
        ends.push({ e, N: Math.abs(f.N), M: Math.abs(f.M) });
      }
      if (!ends.length) continue;
      const N = Math.max(...ends.map((q) => q.N)), M = Math.max(...ends.map((q) => q.M));
      if (!(ri > 0)) { out.push({ name: c.name, node: c.node, sharp: true, N, M }); continue; }
      let best = null;
      for (const q of ends) {
        const bar = model.bars.find((b) => b.id === q.e.id), sec = model.sections.find((s) => s.id === bar.sec);
        const g = curvedSection(sec, ri);
        if (!g) continue;
        const si = N / g.A + (M * (g.rn - ri)) / (g.A * g.e * ri), so = N / g.A - (M * (g.ro - g.rn)) / (g.A * g.e * g.ro);
        const sig = Math.max(Math.abs(si), Math.abs(so)), adm = q.e.sAdm;
        const r = { name: c.name, node: c.node, N, M, si, so, sig, adm, ratio: sig / adm, fy: adm * ((model.settings && model.settings.FS) || 3), bar: q.e.id, ri, rn: g.rn, e: g.e, h: g.h, A: g.A };
        if (!best || r.ratio > best.ratio) best = r;
      }
      out.push(best || { name: c.name, node: c.node, unsupported: true, N, M });
    }
    return out;
  }
  FT.cornerChecks = cornerChecks;

  function limitCompare(res, model, extra) {
    extra = extra || {};
    if (!res || !res.ok || !res.els.length) return [];
    const st = model.settings || {}, FS = st.FS || 3, n = st.deflN || 800;
    const worst = (f) => { let best = null; for (const e of res.els) { const v = f(e); if (v && Number.isFinite(v.ratio) && (!best || v.ratio > best.ratio)) best = Object.assign({ bar: e.id }, v); } return best; };
    const fyOf = (e) => e.sAdm * FS;
    const rows = [];
    const push = (key, label, formula, v, unit, admLabel, o = {}) => {
      if (!v) return;
      rows.push(Object.assign({ key, label, formula, unit, admLabel, calc: v.calc, adm: v.adm, ratio: v.ratio, bar: v.bar, ok: v.ratio <= 1 + 1e-9, fy: v.fy, fsReal: v.fsReal, extra: v.extra }, o));
    };
    push('flex', 'Tensão de flexão', 'σf = |M| / Wx', worst((e) => { const s = e.max.Mabs / e.sp.W; return { calc: s, adm: e.sAdm, ratio: s / e.sAdm, fy: fyOf(e), fsReal: s > 0 ? fyOf(e) / s : Infinity }; }), 'MPa', 'σadm = σy / FS');
    push('normal', 'Tensão normal (flexão + axial)', 'σ = |N|/A + |M|/Wx', worst((e) => ({ calc: e.max.sig, adm: e.sAdm, ratio: e.max.sig / e.sAdm, fy: fyOf(e), fsReal: e.max.sig > 0 ? fyOf(e) / e.max.sig : Infinity })), 'MPa', 'σadm = σy / FS');
    push('tau', 'Cisalhamento', 'τ = k·V / Av', worst((e) => ({ calc: e.max.tau, adm: e.tAdm, ratio: e.max.tau / e.tAdm, fy: fyOf(e) * (st.tauF || 0.577), fsReal: e.max.tau > 0 ? (fyOf(e) * (st.tauF || 0.577)) / e.max.tau : Infinity })), 'MPa', 'τadm = razão · σadm');
    push('vm', 'Tensão equivalente de von Mises', 'σeq = √(σ² + 3τ²)', worst((e) => ({ calc: e.max.seq, adm: e.sAdm, ratio: e.max.seq / e.sAdm, fy: fyOf(e), fsReal: e.max.seq > 0 ? fyOf(e) / e.max.seq : Infinity })), 'MPa', 'σadm = σy / FS');
    push('yield', 'Margem ao escoamento', 'σeq ≤ σy (FS real = σy / σeq ≥ FS)', worst((e) => ({ calc: e.max.seq, adm: fyOf(e), ratio: (e.max.seq * FS) / fyOf(e), fy: fyOf(e), fsReal: e.max.seq > 0 ? fyOf(e) / e.max.seq : Infinity })), 'MPa', `σy (exigido FS ≥ ${FS})`);
    push('defl', 'Flecha', `δ ≤ L / ${n} (por trecho)`, worst((e) => (e.max.dispAdm > 0 && e.max.defl != null ? { calc: e.max.defl, adm: e.max.dispAdm, ratio: e.max.defl / e.max.dispAdm, extra: { L: e.max.spanL, cant: e.max.cantilever } } : null)), 'mm', `L / ${n}`);
    push('ltb', 'Flambagem lateral da chapa (AISC 360 F11)', 'σf ≤ min(fy, Fcr)/FS · Fcr = 1,9·E/(Lb·h/t²)', worst((e) => { const p = plateLTB(e, FS); return p ? { calc: p.calc, adm: p.adm, ratio: p.ratio, extra: { lamTxt: `Lb·h/t² = ${FT.fmt(p.lam, 4)} (limite ${FT.fmt(p.lamLim, 4)})${p.reduced ? ' — reduz' : ' — sem redução'}` } } : null; }), 'MPa', 'min(fy, Fcr) / FS');
    push('buck', 'Flambagem da barra (ASME BTH-1)', 'P ≤ Pa = Fa · A (compressão sem ψ)', worst((e) => (e.buck ? { calc: e.buck.P, adm: e.buck.Pa, ratio: e.buck.utilBTH, extra: { lam: e.buck.lam } } : null)), 'N', 'Pa');
    push('lam', 'Esbeltez da barra comprimida', 'λ = K·L / r ≤ 120 (BTH-1)', worst((e) => (e.buck ? { calc: e.buck.lam, adm: 120, ratio: e.buck.lam / 120 } : null)), '–', '120');
    push('inter', 'Flexo-compressão (interação BTH-1)', 'fa/Fa + fb/((1 − fa/F′e)·σadm) ≤ 1', worst((e) => (e.buck && e.max.Mabs > 0 ? { calc: e.buck.inter, adm: 1, ratio: e.buck.inter } : null)), '–', '1');
    for (const c of cornerChecks(res, model)) {
      const base = { key: 'corner', label: `Canto curvo – ${c.name}`, formula: 'σi = N/A + M·(rn − ri)/(A·e·ri) (viga curva, Winkler-Bach)', unit: 'MPa', admLabel: 'σadm = σy / FS', bar: c.bar };
      if (c.sharp || c.unsupported) {
        rows.push(Object.assign(base, { calc: null, adm: null, ratio: NaN, ok: null, extra: { lamTxt: c.sharp ? 'canto vivo (raio 0): concentração de tensão — informe o raio interno' : 'seção sem fórmula de viga curva (L, U, genérica): verificar à parte' } }));
        continue;
      }
      rows.push(Object.assign(base, { calc: c.sig, adm: c.adm, ratio: c.ratio, ok: c.ratio <= 1 + 1e-9, fy: c.fy, fsReal: c.sig > 0 ? c.fy / c.sig : Infinity,
        extra: { lamTxt: `ri = ${FT.fmt(c.ri, 4)} mm · h = ${FT.fmt(c.h, 4)} mm · rn = ${FT.fmt(c.rn, 5)} · e = ${FT.fmt(c.e, 4)} mm · σi = ${FT.fmt(c.si, 4)} · σo = ${FT.fmt(c.so, 4)} MPa` } }));
    }
    if (extra.blf != null && Number.isFinite(extra.blf)) rows.push({ key: 'blf', label: 'Flambagem global (fator de carga crítica)', formula: 'BLF ≥ mínimo', unit: '–', admLabel: 'BLF mínimo', calc: extra.blf, adm: extra.blfMin || st.blfMin || 3, ratio: (extra.blfMin || st.blfMin || 3) / extra.blf, ok: extra.blf >= (extra.blfMin || st.blfMin || 3), inverse: true });
    if (extra.local && extra.local.r > 0) rows.push({ key: 'local', label: 'Esbeltez local das chapas (AISC 360)', formula: `λ / λr (${extra.local.what || 'chapa'})`, unit: '–', admLabel: 'λr', calc: extra.local.r, adm: 1, ratio: extra.local.r, ok: extra.local.r <= 1 });
    return rows;
  }
  FT.limitCompare = limitCompare;

  FT.solve = solve;
  FT._internals = { localStiff, eqLoads, condense, gaussSolve };
})();
