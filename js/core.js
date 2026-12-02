/* Estrutura 2D — núcleo: unidades, formatação, materiais e seções.
   Unidades internas do programa: N, mm, MPa (N/mm²), rad. */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  // g usado nos critérios da planilha (aba Calc Critérios): 9,81 m/s²
  const G = 9.81;

  const LEN = { m: 1000, cm: 10, mm: 1 };
  const FOR = { N: 1, kN: 1000, kgf: G, tf: 1000 * G };

  const units = {
    G,
    LEN,
    FOR,
    cur: { L: 'm', F: 'kN' },
    set(L, F) {
      if (LEN[L]) this.cur.L = L;
      if (FOR[F]) this.cur.F = F;
    },
    get fL() { return LEN[this.cur.L]; },
    get fF() { return FOR[this.cur.F]; },
    // interno -> exibição
    len(v) { return v / this.fL; },
    force(v) { return v / this.fF; },
    moment(v) { return v / (this.fF * this.fL); },
    dist(v) { return (v * this.fL) / this.fF; },
    kTrans(v) { return (v * this.fL) / this.fF; },
    // exibição -> interno
    lenIn(v) { return v * this.fL; },
    forceIn(v) { return v * this.fF; },
    momentIn(v) { return v * this.fF * this.fL; },
    distIn(v) { return (v * this.fF) / this.fL; },
    kTransIn(v) { return (v * this.fF) / this.fL; },
    // rótulos
    get uL() { return this.cur.L; },
    get uF() { return this.cur.F; },
    get uM() { return this.cur.F + '·' + this.cur.L; },
    get uQ() { return this.cur.F + '/' + this.cur.L; },
  };
  FT.units = units;

  /* Aceita vírgula decimal ("1,5") e ponto. */
  FT.parseNum = function (s) {
    if (typeof s === 'number') return s;
    if (s == null) return NaN;
    s = String(s).trim().replace(/\s+/g, '');
    if (s === '') return NaN;
    if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(',', '.');
    const v = Number(s);
    return Number.isFinite(v) ? v : NaN;
  };

  /* Formatação pt-BR com algarismos significativos. */
  FT.fmt = function (v, sig = 4) {
    if (v == null || !Number.isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a < 1e-9) return '0';
    const mag = Math.floor(Math.log10(a));
    const dec = Math.max(0, Math.min(6, sig - 1 - mag));
    const r = Number(v.toFixed(dec));
    if (r === 0) return '0';
    return r.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: dec });
  };
  /* Para campos editáveis: sem separador de milhar, para não confundir a leitura. */
  FT.fmtIn = function (v, sig = 6) {
    if (v == null || !Number.isFinite(v)) return '';
    if (Math.abs(v) < 1e-12) return '0';
    const r = Number(v.toPrecision(sig));
    return String(r).replace('.', ',');
  };

  /* ---------------- Materiais (aba Calc Critérios) ----------------
     E em MPa, fy em MPa, rho em kg/m³ */
  FT.defaultMaterials = function () {
    const E = 205000, rho = 7850;
    return [
      { id: 'm1', name: 'ASTM A36', E, fy: 250, rho },
      { id: 'm2', name: 'SAE 1020', E, fy: 250, rho },
      { id: 'm3', name: 'ASTM A572 Gr.50', E, fy: 345, rho },
      { id: 'm4', name: 'SAE 1045', E, fy: 345, rho },
      { id: 'm5', name: 'SAE 1045 temperado', E, fy: 550, rho },
      { id: 'm6', name: 'SAE 8620', E, fy: 345, rho },
      { id: 'm7', name: 'SAE 4340', E, fy: 475, rho },
      { id: 'm8', name: 'Strenx 700', E, fy: 700, rho },
    ];
  };

  /* ---------------- Seções ----------------
     Dimensões em mm. Flexão sempre em torno do eixo forte (x), no plano do pórtico.
     Fórmulas de Wx, Av e k conforme a planilha de cálculo (Calc Seções / Cisalhamento). */
  FT.sectionTypes = {
    catalog: { label: 'Perfil laminado (catálogo)', dims: [] },
    I: { label: 'Perfil I / H', dims: [['h', 'Altura h'], ['b', 'Mesa b'], ['tf', 'Esp. mesa tf'], ['tw', 'Esp. alma tw']] },
    tubeRect: { label: 'Tubo retangular', dims: [['H', 'Altura H'], ['B', 'Largura B'], ['t', 'Espessura t']] },
    box: { label: 'Viga caixão (chapas soldadas)', dims: [['H', 'Altura total H'], ['B', 'Largura total B'], ['tf', 'Esp. das mesas tf'], ['tw', 'Esp. das almas tw']] },
    tubeRound: { label: 'Tubo redondo', dims: [['D', 'Diâmetro ext. D'], ['t', 'Espessura t']] },
    rect: { label: 'Barra retangular / chata', dims: [['h', 'Altura h'], ['b', 'Largura b']] },
    round: { label: 'Barra redonda', dims: [['d', 'Diâmetro d']] },
    generic: { label: 'Genérica (A, I, W)', dims: [['A', 'Área A (cm²)'], ['I', 'Inércia Ix (cm⁴)'], ['W', 'Módulo Wx (cm³)'], ['Av', 'Área de cisalh. Av (cm²)'], ['k', 'Fator k de τ'], ['h', 'Altura h (mm)'], ['Iy', 'Inércia Iy (cm⁴) — flambagem']] },
  };

  /* Curva de flambagem EN 1993-1-1 sugerida por tipo de seção (mesmas sugestões da aba Calc Flambagem). */
  FT.ec3CurveFor = function (sec) {
    if (sec.type === 'I') return 'b';
    if (sec.type === 'catalog') { const p = FT.perfil && FT.perfil(sec.perfil); return p && p.fam === 'L' ? 'b' : p && (p.fam === 'U' || FT.isTubo(p)) ? 'c' : 'b'; }
    return 'c'; // tubo formado a frio e barra maciça
  };

  FT.perfil = function (name) { return (FT.perfis || []).find((p) => p.name === name) || null; };
  FT.isTubo = (p) => !!p && (p.fam === 'TQ' || p.fam === 'TR');
  /* Área de cisalhamento do catálogo (mm²): perfil = h·tw (alma); tubo TQ/TR = 2·e·H (2 paredes); null se faltar dado. */
  FT.perfilAv = (p) => (p && p.h && p.tw ? (FT.isTubo(p) ? 2 * p.tw * p.h : p.h * p.tw) : null);

  FT.sectionProps = function (sec) {
    const d = sec.dims || {};
    const P = Math.PI;
    let A, I, W, Av, k, h, Iy, warn = null, mass = null;
    switch (sec.type) {
      case 'catalog': {
        const p = FT.perfil(sec.perfil);
        if (!p) { A = I = W = Av = 0; k = 1; h = 0; Iy = 0; warn = 'Perfil não encontrado no catálogo.'; break; }
        A = p.A * 100; I = p.Ix * 1e4; W = p.Wx * 1e3; h = p.h || 0; k = 1; mass = p.mass;
        Iy = p.Iy != null ? p.Iy * 1e4 : p.ry != null ? (p.ry * 10) ** 2 * A : I;
        if (d.Av > 0) Av = d.Av * 100;
        else if (p.h && p.tw) Av = FT.perfilAv(p);
        else { Av = 0.4 * A; warn = 'Catálogo sem h·tw: Av estimado em 0,4·A. Informe Av manual para um valor exato.'; }
        break;
      }
      case 'I': {
        const { h: hh, b, tf, tw } = d;
        h = hh;
        A = 2 * b * tf + (hh - 2 * tf) * tw;
        I = (b * hh ** 3 - (b - tw) * (hh - 2 * tf) ** 3) / 12;
        Iy = (2 * tf * b ** 3) / 12 + ((hh - 2 * tf) * tw ** 3) / 12;
        W = (2 * I) / hh;
        Av = hh * tw; k = 1;
        break;
      }
      case 'tubeRect': {
        const { H, B, t } = d;
        const bi = B - 2 * t, hi = H - 2 * t;
        h = H;
        A = B * H - bi * hi;
        I = (B * H ** 3 - bi * hi ** 3) / 12;
        Iy = (H * B ** 3 - hi * bi ** 3) / 12;
        W = (2 * I) / H;
        Av = 2 * t * H; k = 1;
        if (2 * t >= Math.min(H, B)) warn = 'Espessura inválida.';
        break;
      }
      case 'box': {
        // viga caixão: 2 mesas (B × tf) + 2 almas (tw × (H − 2tf)), soldadas
        const { H, B, tf, tw } = d;
        const bi = B - 2 * tw, hi = H - 2 * tf;
        h = H;
        A = B * H - bi * hi;
        I = (B * H ** 3 - bi * hi ** 3) / 12;
        Iy = (H * B ** 3 - hi * bi ** 3) / 12;
        W = (2 * I) / H;
        Av = 2 * tw * hi; k = 1;
        if (2 * tf >= H || 2 * tw >= B) warn = 'Espessura inválida.';
        break;
      }
      case 'tubeRound': {
        const { D, t } = d;
        const di = D - 2 * t;
        h = D;
        A = (P * (D * D - di * di)) / 4;
        I = (P * (D ** 4 - di ** 4)) / 64; Iy = I;
        W = (2 * I) / D;
        Av = A; k = 2;
        if (2 * t >= D) warn = 'Espessura inválida.';
        break;
      }
      case 'rect': {
        const { h: hh, b } = d;
        h = hh;
        A = b * hh; I = (b * hh ** 3) / 12; W = (b * hh * hh) / 6; Iy = (hh * b ** 3) / 12;
        Av = A; k = 1.5;
        break;
      }
      case 'round': {
        const dd = d.d;
        h = dd;
        A = (P * dd * dd) / 4; I = (P * dd ** 4) / 64; W = (P * dd ** 3) / 32; Iy = I;
        Av = A; k = 4 / 3;
        break;
      }
      case 'generic':
      default: {
        A = (d.A || 0) * 100; I = (d.I || 0) * 1e4; W = (d.W || 0) * 1e3;
        Av = (d.Av || d.A || 0) * 100; k = d.k || 1; h = d.h || 0;
        Iy = d.Iy > 0 ? d.Iy * 1e4 : I;
      }
    }
    const ok = [A, I, W, Av].every((v) => Number.isFinite(v) && v > 0) && !(warn && warn.startsWith('Espessura')) && !(warn && warn.startsWith('Perfil'));
    const r = Math.sqrt(I / A), ry = Math.sqrt(Iy / A);
    if (mass == null) mass = (A / 100) * 0.785; // aço 7850 kg/m³
    return { A, I, W, Av, k, h, Iy, ok, r, ry, rmin: Math.min(r, ry), mass, warn, shape: sec.type, bRect: sec.type === 'rect' ? d.b : null };
  };

  FT.sectionLabel = function (sec) {
    const d = sec.dims || {}, f = (v) => FT.fmt(v, 4);
    switch (sec.type) {
      case 'I': return `I ${f(d.h)}×${f(d.b)}×${f(d.tf)}×${f(d.tw)}`;
      case 'tubeRect': return `Tubo ${f(d.H)}×${f(d.B)}×${f(d.t)}`;
      case 'box': return `Caixão ${f(d.H)}×${f(d.B)} (mesas ${f(d.tf)}, almas ${f(d.tw)})`;
      case 'tubeRound': return `Tubo Ø${f(d.D)}×${f(d.t)}`;
      case 'rect': return `Barra ${f(d.b)}×${f(d.h)}`;
      case 'round': return `Barra Ø${f(d.d)}`;
      case 'catalog': return sec.perfil || 'Perfil';
      default: return 'Genérica';
    }
  };

  FT.defaultSections = function () {
    return [
      { id: 's1', name: 'Tubo 150×100×6,3', type: 'tubeRect', dims: { H: 150, B: 100, t: 6.3 } },
      { id: 's2', name: 'Perfil I 200', type: 'I', dims: { h: 200, b: 100, tf: 8, tw: 5.6 } },
      { id: 's3', name: 'Tubo 80×80×5', type: 'tubeRect', dims: { H: 80, B: 80, t: 5 } },
      { id: 's4', name: 'Barra redonda Ø25', type: 'round', dims: { d: 25 } },
    ];
  };
})();
