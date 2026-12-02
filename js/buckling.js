/* Estrutura 2D — flambagem.
   1) Verificação de barra comprimida, mesmas fórmulas da aba "Calc Flambagem" da planilha DESENVOLVIMENTO v7:
      Euler, ASME BTH-1 (cap. 3), ABNT NBR 8800 / AISC 360 (cap. E) e BS EN 1993-1-1 (6.3.1).
   2) Flambagem global do pórtico no plano (problema de autovalor (K + λ·Kg)·φ = 0), como o estudo de
      flambagem linear do SolidWorks Simulation / ANSYS: fornece o fator de carga crítica (BLF) e o modo.
   Unidades internas: N, mm, MPa. */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  /* Condições de apoio (aba Calc Flambagem, Q5:S10): [chave, rótulo, K teórico, K recomendado] */
  FT.buckCases = [
    ['a', 'a) Engastada – engastada', 0.5, 0.65],
    ['b', 'b) Engastada – rotulada', 0.7, 0.8],
    ['c', 'c) Engastada – topo desloca sem girar', 1.0, 1.2],
    ['d', 'd) Rotulada – rotulada', 1.0, 1.0],
    ['e', 'e) Engastada – livre (balanço)', 2.0, 2.1],
    ['f', 'f) Rotulada – topo desloca sem girar', 2.0, 2.0],
  ];
  FT.ec3Alpha = { a0: 0.13, a: 0.21, b: 0.34, c: 0.49, d: 0.76 };
  FT.bthNd = { A: 2.0, B: 3.0 };

  /* p = { P (N, compressão > 0), A (mm²), r (mm, menor raio), L (mm), K, fy, E, Nd, gf, Q, curve }
     Retorna todos os resultados intermediários, como na planilha. */
  FT.memberBuckling = function (p) {
    const { P, A, r, L, K, fy, E } = p;
    const Nd = p.Nd || 3, gf = p.gf || 1.4, Q = p.Q || 1, alpha = FT.ec3Alpha[p.curve || 'c'];
    const lam = (K * L) / r;
    const o = { lam, K, L, r, A, P };
    // Euler
    o.sigCr = (Math.PI ** 2 * E) / lam ** 2;
    o.Pcr = o.sigCr * A;
    o.eulerValid = o.sigCr <= 0.5 * fy;
    // ASME BTH-1
    o.Cc = Math.sqrt((2 * Math.PI ** 2 * E) / fy);
    o.inelastic = lam <= o.Cc;
    o.Fa = o.inelastic
      ? ((1 - lam ** 2 / (2 * o.Cc ** 2)) * fy) / (Nd * (1 + (9 * lam) / (40 * o.Cc) - (3 * lam ** 3) / (40 * o.Cc ** 3)))
      : (Math.PI ** 2 * E) / (1.15 * Nd * lam ** 2);
    o.Pa = o.Fa * A;
    o.utilBTH = P / o.Pa;
    o.lamOkBTH = lam <= 120;
    o.Nd = Nd;
    // NBR 8800 / AISC 360
    o.lam0 = (lam / Math.PI) * Math.sqrt((Q * fy) / E);
    o.chi = o.lam0 <= 1.5 ? 0.658 ** (o.lam0 ** 2) : 0.877 / o.lam0 ** 2;
    o.NcRd = (o.chi * Q * A * fy) / 1.1;
    o.Nsd = gf * P;
    o.utilNBR = o.Nsd / o.NcRd;
    o.lamOkNBR = lam <= 200;
    o.PaASD = (o.chi * Q * A * fy) / 1.67;
    o.gf = gf;
    // EN 1993-1-1
    o.curve = p.curve || 'c'; o.alpha = alpha;
    o.lamBar = (lam / Math.PI) * Math.sqrt(fy / E);
    o.Phi = 0.5 * (1 + alpha * (o.lamBar - 0.2) + o.lamBar ** 2);
    o.chiEC = Math.min(1, 1 / (o.Phi + Math.sqrt(o.Phi ** 2 - o.lamBar ** 2)));
    o.NbRd = o.chiEC * A * fy;
    o.utilEC = o.Nsd / o.NbRd;
    return o;
  };

  /* ------------ flambagem global (autovalor) ------------ */
  function kLocal(E, A, I, L) {
    const a = (E * A) / L, b = (12 * E * I) / L ** 3, c = (6 * E * I) / L ** 2, d = (4 * E * I) / L, e = (2 * E * I) / L;
    return [[a, 0, 0, -a, 0, 0], [0, b, c, 0, -b, c], [0, c, d, 0, -c, e], [-a, 0, 0, a, 0, 0], [0, -b, -c, 0, b, -c], [0, c, e, 0, -c, d]];
  }
  function kgLocal(N, L) {
    const f = N / (30 * L), L2 = L * L;
    return [
      [0, 0, 0, 0, 0, 0],
      [0, 36 * f, 3 * L * f, 0, -36 * f, 3 * L * f],
      [0, 3 * L * f, 4 * L2 * f, 0, -3 * L * f, -L2 * f],
      [0, 0, 0, 0, 0, 0],
      [0, -36 * f, -3 * L * f, 0, 36 * f, -3 * L * f],
      [0, 3 * L * f, -L2 * f, 0, -3 * L * f, 4 * L2 * f],
    ];
  }
  function rotate(k, c, s) {
    // T^T k T com T = rot(c,s) por nó
    const T = [[c, s, 0, 0, 0, 0], [-s, c, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0], [0, 0, 0, c, s, 0], [0, 0, 0, -s, c, 0], [0, 0, 0, 0, 0, 1]];
    const out = Array.from({ length: 6 }, () => new Float64Array(6));
    for (let a = 0; a < 6; a++)
      for (let b = 0; b < 6; b++) {
        let sum = 0;
        for (let p = 0; p < 6; p++) { const t = T[p][a]; if (!t) continue; for (let q = 0; q < 6; q++) if (T[q][b]) sum += t * k[p][q] * T[q][b]; }
        out[a][b] = sum;
      }
    return out;
  }
  function luFactor(A) {
    const n = A.length, piv = new Int32Array(n);
    let maxDiag = 0;
    for (let i = 0; i < n; i++) maxDiag = Math.max(maxDiag, Math.abs(A[i][i]));
    for (let k = 0; k < n; k++) {
      let p = k, mx = Math.abs(A[k][k]);
      for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > mx) { mx = Math.abs(A[i][k]); p = i; }
      if (mx < 1e-11 * maxDiag) return null;
      piv[k] = p;
      if (p !== k) [A[p], A[k]] = [A[k], A[p]];
      const Ak = A[k];
      for (let i = k + 1; i < n; i++) {
        const Ai = A[i], m = (Ai[k] /= Ak[k]);
        if (m === 0) continue;
        for (let j = k + 1; j < n; j++) Ai[j] -= m * Ak[j];
      }
    }
    return { A, piv };
  }
  function luSolve(F, b) {
    const { A, piv } = F, n = b.length, x = Float64Array.from(b);
    // as trocas de linha foram aplicadas às linhas inteiras (L junto): aplica todas em b antes da substituição
    for (let k = 0; k < n; k++) { const p = piv[k]; if (p !== k) { const t = x[p]; x[p] = x[k]; x[k] = t; } }
    for (let k = 0; k < n; k++) { const xk = x[k]; if (xk === 0) continue; for (let i = k + 1; i < n; i++) x[i] -= A[i][k] * xk; }
    for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    return x;
  }

  /* Autovalores/vetores de matriz simétrica: tridiagonalização de Householder + QL implícito
     (algoritmos tred2/tql2 do EISPACK, como na biblioteca JAMA). V recebe os autovetores em colunas. */
  function symEig(A) {
    const n = A.length;
    const V = A.map((r) => Float64Array.from(r));
    const d = new Float64Array(n), e = new Float64Array(n);
    for (let j = 0; j < n; j++) d[j] = V[n - 1][j];
    for (let i = n - 1; i > 0; i--) {
      let scale = 0, hh = 0;
      for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
      if (scale === 0) {
        e[i] = d[i - 1];
        for (let j = 0; j < i; j++) { d[j] = V[i - 1][j]; V[i][j] = 0; V[j][i] = 0; }
      } else {
        for (let k = 0; k < i; k++) { d[k] /= scale; hh += d[k] * d[k]; }
        let f = d[i - 1], g = Math.sqrt(hh);
        if (f > 0) g = -g;
        e[i] = scale * g; hh -= f * g; d[i - 1] = f - g;
        for (let j = 0; j < i; j++) e[j] = 0;
        for (let j = 0; j < i; j++) {
          f = d[j]; V[j][i] = f; g = e[j] + V[j][j] * f;
          for (let k = j + 1; k <= i - 1; k++) { g += V[k][j] * d[k]; e[k] += V[k][j] * f; }
          e[j] = g;
        }
        f = 0;
        for (let j = 0; j < i; j++) { e[j] /= hh; f += e[j] * d[j]; }
        const hh2 = f / (hh + hh);
        for (let j = 0; j < i; j++) e[j] -= hh2 * d[j];
        for (let j = 0; j < i; j++) {
          f = d[j]; g = e[j];
          for (let k = j; k <= i - 1; k++) V[k][j] -= f * e[k] + g * d[k];
          d[j] = V[i - 1][j]; V[i][j] = 0;
        }
      }
      d[i] = hh;
    }
    for (let i = 0; i < n - 1; i++) {
      V[n - 1][i] = V[i][i]; V[i][i] = 1;
      const hh = d[i + 1];
      if (hh !== 0) {
        for (let k = 0; k <= i; k++) d[k] = V[k][i + 1] / hh;
        for (let j = 0; j <= i; j++) {
          let g = 0;
          for (let k = 0; k <= i; k++) g += V[k][i + 1] * V[k][j];
          for (let k = 0; k <= i; k++) V[k][j] -= g * d[k];
        }
      }
      for (let k = 0; k <= i; k++) V[k][i + 1] = 0;
    }
    for (let j = 0; j < n; j++) { d[j] = V[n - 1][j]; V[n - 1][j] = 0; }
    V[n - 1][n - 1] = 1; e[0] = 0;
    // tql2
    for (let i = 1; i < n; i++) e[i - 1] = e[i];
    e[n - 1] = 0;
    let f = 0, tst1 = 0;
    const eps = 2 ** -52;
    for (let l = 0; l < n; l++) {
      tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
      let m = l;
      while (m < n) { if (Math.abs(e[m]) <= eps * tst1) break; m++; }
      if (m > l) {
        let iter = 0;
        do {
          iter++;
          let g = d[l], p = (d[l + 1] - g) / (2 * e[l]), r = Math.hypot(p, 1);
          if (p < 0) r = -r;
          d[l] = e[l] / (p + r); d[l + 1] = e[l] * (p + r);
          const dl1 = d[l + 1];
          let hh = g - d[l];
          for (let i = l + 2; i < n; i++) d[i] -= hh;
          f += hh;
          p = d[m];
          let c = 1, c2 = c, c3 = c, el1 = e[l + 1], s = 0, s2 = 0;
          for (let i = m - 1; i >= l; i--) {
            c3 = c2; c2 = c; s2 = s;
            g = c * e[i]; hh = c * p; r = Math.hypot(p, e[i]);
            e[i + 1] = s * r; s = e[i] / r; c = p / r; p = c * d[i] - s * g;
            d[i + 1] = hh + s * (c * g + s * d[i]);
            for (let k = 0; k < n; k++) { hh = V[k][i + 1]; V[k][i + 1] = s * V[k][i] + c * hh; V[k][i] = c * V[k][i] - s * hh; }
          }
          p = (-s * s2 * c3 * el1 * e[l]) / dl1;
          e[l] = s * p; d[l] = c * p;
        } while (Math.abs(e[l]) > eps * tst1 && iter < 60);
      }
      d[l] += f; e[l] = 0;
    }
    return { d, V };
  }
  FT._symEig = symEig;

  /* Retorna { ok, blf, bars:[{id, pts:[{x,y,dx,dy}]}], msg } ; res = resultado estático (FT.solve). */
  FT.globalBuckling = function (model, res, nsub) {
    if (!nsub) nsub = Math.max(2, Math.min(8, Math.floor(160 / Math.max(1, model.bars.length))));
    if (!res || !res.ok) return { ok: false, msg: 'Calcule a estrutura primeiro.' };
    const nodes = model.nodes, nIdx = new Map(nodes.map((n, i) => [n.id, i]));
    let nd = nodes.length * 3;
    const elems = [];
    const barSubs = [];
    const secs = new Map(model.sections.map((s) => [s.id, s])), mats = new Map(model.materials.map((m) => [m.id, m]));
    for (const er of res.els) {
      const b = model.bars.find((q) => q.id === er.id);
      const i = nIdx.get(b.n1), j = nIdx.get(b.n2);
      const sp = FT.sectionProps(secs.get(b.sec)), E = mats.get(b.mat).E;
      const L = er.L, h = L / nsub;
      // nós internos
      const inner = [];
      for (let k = 1; k < nsub; k++) { inner.push(nd); nd += 3; }
      const rotI = b.hingeI ? nd++ : 3 * i + 2;
      const rotJ = b.hingeJ ? nd++ : 3 * j + 2;
      const nodeDofs = (k) => {
        if (k === 0) return [3 * i, 3 * i + 1, rotI];
        if (k === nsub) return [3 * j, 3 * j + 1, rotJ];
        const base = inner[k - 1];
        return [base, base + 1, base + 2];
      };
      const sub = [];
      for (let k = 0; k < nsub; k++) {
        const N = er.at((k + 0.5) * h).N;
        const dofs = nodeDofs(k).concat(nodeDofs(k + 1));
        elems.push({ ke: rotate(kLocal(E, sp.A, sp.I, h), er.c, er.s), kg: rotate(kgLocal(N, h), er.c, er.s), dofs });
        sub.push(dofs);
      }
      barSubs.push({ er, n1: nodes[i], sub, h });
    }
    const K = Array.from({ length: nd }, () => new Float64Array(nd));
    const Kg = Array.from({ length: nd }, () => new Float64Array(nd));
    for (const e of elems)
      for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) { K[e.dofs[a]][e.dofs[b]] += e.ke[a][b]; Kg[e.dofs[a]][e.dofs[b]] += e.kg[a][b]; }
    const fixed = new Uint8Array(nd);
    nodes.forEach((n, i) => {
      const s = n.sup || {};
      if (s.ux) fixed[3 * i] = 1; else if (s.kx > 0) K[3 * i][3 * i] += s.kx;
      if (s.uy) fixed[3 * i + 1] = 1; else if (s.ky > 0) K[3 * i + 1][3 * i + 1] += s.ky;
      if (s.rz) fixed[3 * i + 2] = 1; else if (s.kr > 0) K[3 * i + 2][3 * i + 2] += s.kr;
    });
    let maxDiag = 0;
    for (let d = 0; d < nd; d++) maxDiag = Math.max(maxDiag, Math.abs(K[d][d]));
    const free = [];
    for (let d = 0; d < nd; d++) if (!fixed[d] && Math.abs(K[d][d]) > 1e-14 * maxDiag) free.push(d);
    const n = free.length;
    const Kf = Array.from({ length: n }, (_, a) => Float64Array.from(free, (d) => K[free[a]][d]));
    const Gf = Array.from({ length: n }, (_, a) => Float64Array.from(free, (d) => Kg[free[a]][d]));
    // K = L·Lᵀ (Cholesky). Problema padrão simétrico: C·ψ = μ·ψ, C = L⁻¹(−Kg)L⁻ᵀ, μ = 1/λ, φ = L⁻ᵀψ.
    const L = Kf.map((r) => Float64Array.from(r));
    for (let j = 0; j < n; j++) {
      let s = L[j][j];
      for (let k = 0; k < j; k++) s -= L[j][k] * L[j][k];
      if (!(s > 1e-14 * maxDiag)) return { ok: false, msg: 'Matriz de rigidez não é positiva definida (mecanismo).' };
      const ljj = Math.sqrt(s); L[j][j] = ljj;
      for (let i = j + 1; i < n; i++) {
        let t = L[i][j];
        for (let k = 0; k < j; k++) t -= L[i][k] * L[j][k];
        L[i][j] = t / ljj;
      }
    }
    const fwd = (b) => { const x = Float64Array.from(b); for (let i = 0; i < n; i++) { let s = x[i]; const Li = L[i]; for (let k = 0; k < i; k++) s -= Li[k] * x[k]; x[i] = s / Li[i]; } return x; };
    const bwd = (b) => { const x = Float64Array.from(b); for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; } return x; };
    // X = L⁻¹·(−G) por colunas (G simétrica) ; C = L⁻¹·Xᵀ
    const X = [];
    for (let c = 0; c < n; c++) X.push(fwd(Float64Array.from(Gf, (row) => -row[c])));
    const C = Array.from({ length: n }, () => new Float64Array(n));
    for (let c = 0; c < n; c++) { const col = fwd(Float64Array.from(X, (xr) => xr[c])); for (let r = 0; r < n; r++) C[r][c] = col[r]; }
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { const m = 0.5 * (C[a][b] + C[b][a]); C[a][b] = m; C[b][a] = m; }
    const { d: mus, V } = symEig(C);
    let kmax = 0;
    for (let k = 1; k < n; k++) if (mus[k] > mus[kmax]) kmax = k;
    const muMax = mus[kmax];
    let scaleMu = 0;
    for (let k = 0; k < n; k++) scaleMu = Math.max(scaleMu, Math.abs(mus[k]));
    if (!(muMax > 1e-9 * scaleMu) || !(muMax > 0)) return { ok: true, blf: Infinity, msg: 'Nenhuma barra comprimida o suficiente para flambar (estrutura tracionada).' };
    const mode = bwd(Float64Array.from(V, (row) => row[kmax]));
    // refinamento pelo quociente de Rayleigh: λ = φᵀKφ / (−φᵀKgφ)
    let num = 0, den = 0;
    for (let a = 0; a < n; a++) { let ka = 0, ga = 0; for (let b = 0; b < n; b++) { ka += Kf[a][b] * mode[b]; ga += Gf[a][b] * mode[b]; } num += mode[a] * ka; den -= mode[a] * ga; }
    const blf = den > 0 ? num / den : 1 / muMax;
    const phi = new Float64Array(nd);
    free.forEach((d, a) => (phi[d] = mode[a]));
    // forma do modo, normalizada para deslocamento máximo = 1
    let mx = 0;
    const bars = barSubs.map(({ er, n1, sub, h }) => {
      const pts = [];
      sub.forEach((dofs, k) => {
        const ug = dofs.map((d) => phi[d]);
        const ul = [er.c * ug[0] + er.s * ug[1], -er.s * ug[0] + er.c * ug[1], ug[2], er.c * ug[3] + er.s * ug[4], -er.s * ug[3] + er.c * ug[4], ug[5]];
        for (let q = k === 0 ? 0 : 1; q <= 4; q++) {
          const xi = q / 4, x2 = xi * xi, x3 = x2 * xi;
          const v = ul[1] * (1 - 3 * x2 + 2 * x3) + ul[2] * h * (xi - 2 * x2 + x3) + ul[4] * (3 * x2 - 2 * x3) + ul[5] * h * (-x2 + x3);
          const u = ul[0] * (1 - xi) + ul[3] * xi;
          const x = (k + xi) * h;
          const dx = u * er.c - v * er.s, dy = u * er.s + v * er.c;
          mx = Math.max(mx, Math.hypot(dx, dy));
          pts.push({ x: n1.x + er.c * x, y: n1.y + er.s * x, dx, dy });
        }
      });
      return { id: er.id, pts };
    });
    if (mx > 0) for (const b of bars) for (const p of b.pts) { p.dx /= mx; p.dy /= mx; }
    return { ok: true, blf, bars };
  };
})();
