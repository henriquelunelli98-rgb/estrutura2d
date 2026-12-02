/* Estrutura 2D — assistente passo a passo (interface).
   Fluxo: Atividade → Geometria → Cargas → Critérios → Candidatos → Comparação → Resultados.
   Cada etapa precisa ser concluída para liberar a seguinte. A aba "Modelagem livre" continua disponível. */
(function () {
  'use strict';
  const FT = window.FT;
  const U = FT.units;
  const app = FT.ui;
  const S = app.state;
  const fmt = FT.fmt, fmtIn = FT.fmtIn, num = FT.parseNum;
  const WKEY = 'estrutura2d:wiz';
  const $ = (s) => document.querySelector(s);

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

  /* ---------------- estado ---------------- */
  function readLS() { try { return JSON.parse(localStorage.getItem(WKEY)); } catch (e) { return null; } }
  let W = FT.wizNormalize((S.model && S.model.wiz) || readLS());
  let CMP = null;               // resultado da comparação (só em memória)
  let building = false;         // true enquanto o próprio assistente carrega um modelo no editor
  let staleBanner = false;      // desenho alterado fora do assistente
  let needFit = true;
  let view = 'wizard';
  const UI = { showFail: false, fam: 'all', limit: 25 };
  const previews = [];          // redesenhos pendentes (canvas)
  FT.wizGet = () => W;

  const STEPS = [
    [1, 'Atividade', 'O que será simulado'],
    [2, 'Geometria', 'Medidas e apoios'],
    [3, 'Cargas', 'O que a estrutura carrega'],
    [4, 'Critérios', 'Segurança, flecha e flambagem'],
    [5, 'Candidatos', 'Perfis e materiais a testar'],
    [6, 'Comparação', 'Escolher o melhor'],
    [7, 'Resultados', 'Análise final'],
  ];

  function sig() { const m = Object.assign({}, S.model); delete m.wiz; delete m._nodeMap; return JSON.stringify(m); }
  function persist() { try { localStorage.setItem(WKEY, JSON.stringify(W)); } catch (e) { /* ignore */ } app.save(); }
  let toastT = null;
  function toast(msg, bad) {
    if (view === 'free') { app.toast(msg, bad); return; }
    let t = $('#wtoast');
    if (!t) { t = h('div', { id: 'wtoast', class: 'wtoast' }); document.body.appendChild(t); }
    t.textContent = msg; t.className = 'wtoast show' + (bad ? ' bad' : '');
    clearTimeout(toastT); toastT = setTimeout(() => (t.className = 'wtoast'), 3200);
  }
  const canGo = (k) => { for (let i = 1; i < k; i++) if (!W.done[i]) return false; return true; };
  const problems = (k) => FT.wizValidate(W, k, S.model);
  const matList = () => FT.defaultMaterials().concat(W.cand.customMats || []);

  /* Alterou algo na etapa `step`: ela deixa de estar concluída e a comparação/resultados perdem a validade. */
  function invalidate(step) {
    W.done[step] = false; W.done[6] = false; W.done[7] = false;
    if (step < 6) { W.chosen = null; CMP = null; }
    persist();
  }
  function afterEdit(step) { invalidate(step); refreshChrome(); }

  /* ---------------- estrutura da página ---------------- */
  const root = $('#wizard');
  root.appendChild(h('aside', { class: 'wsteps', id: 'wsteps' }));
  root.appendChild(h('div', { class: 'wmain' },
    h('div', { class: 'wscroll', id: 'wscroll' }, h('div', { class: 'wcard', id: 'wcard' })),
    h('div', { class: 'wnav', id: 'wnav' })));

  function renderStepper() {
    const el = $('#wsteps');
    el.innerHTML = '';
    el.appendChild(h('div', { class: 'wst-title' }, 'Etapas'));
    for (const [k, name, sub] of STEPS) {
      const locked = !canGo(k), done = !!W.done[k], cur = W.step === k;
      el.appendChild(h('button', {
        class: 'wst' + (cur ? ' cur' : '') + (done ? ' done' : '') + (locked ? ' locked' : ''),
        title: locked ? 'Conclua as etapas anteriores para liberar' : '',
        onclick: () => go(k),
      },
      h('span', { class: 'wst-n' }, done ? '✔' : locked ? '🔒' : String(k)),
      h('span', { class: 'wst-t' }, h('b', null, name), h('small', null, sub))));
    }
    const nDone = STEPS.filter(([k]) => W.done[k]).length;
    el.appendChild(h('div', { class: 'wst-bar' }, h('i', { style: `width:${(nDone / 7) * 100}%` })));
    el.appendChild(h('div', { class: 'wst-foot' }, `${nDone} de 7 etapas concluídas`));
    el.appendChild(h('button', { class: 'small wst-reset', onclick: resetAll }, 'Reiniciar assistente'));
    const fi = $('#flowInfo');
    if (fi) fi.textContent = `Etapa ${W.step} de 7 · ${STEPS[W.step - 1][1]}`;
  }

  function renderNav() {
    const el = $('#wnav');
    el.innerHTML = '';
    const k = W.step, p = problems(k);
    el.appendChild(h('button', { disabled: k === 1, onclick: () => go(k - 1) }, '← Voltar'));
    const msg = h('div', { class: 'wmsg' });
    if (k === 7) msg.appendChild(h('span', { class: 'okmsg' }, 'Etapa final: avalie os resultados e, se precisar, volte para ajustar.'));
    else if (p.length) { msg.classList.add('warn'); p.slice(0, 3).forEach((t) => msg.appendChild(h('div', null, '• ' + t))); }
    else msg.appendChild(h('span', { class: 'okmsg' }, W.done[k] ? '✔ Etapa concluída.' : '✔ Tudo preenchido. Clique em concluir para liberar a próxima etapa.'));
    el.appendChild(msg);
    if (k < 7) el.appendChild(h('button', { class: 'primary', disabled: p.length > 0, onclick: concludeStep }, k === 6 ? 'Concluir e ver resultados →' : 'Concluir etapa e continuar →'));
    else el.appendChild(h('button', { class: 'primary', onclick: () => app.openReport() }, 'Memorial / PDF'));
  }

  function refreshChrome() {
    renderStepper(); renderNav();
    previews.forEach((f) => f());
  }

  function go(k) {
    if (!canGo(k)) {
      const need = STEPS.find(([i]) => i < k && !W.done[i]);
      toast(`Conclua primeiro a etapa ${need[0]} · ${need[1]}.`, true);
      return;
    }
    W.step = k; persist(); render();
  }
  function concludeStep() {
    const k = W.step;
    if (problems(k).length) return;
    W.done[k] = true;
    if (k < 7) W.step = k + 1;
    persist(); render();
  }
  let resetArm = 0;
  function resetAll() {
    const embedded = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
    if (embedded) {
      // versão web (claude.ai): confirm() é bloqueado; confirma com um segundo clique
      if (Date.now() - resetArm > 5000) { resetArm = Date.now(); toast('Clique de novo em Reiniciar em até 5 s para confirmar (o desenho da Modelagem livre é mantido).'); return; }
    } else if (!confirm('Reiniciar o assistente? Todas as etapas voltam ao início (o desenho atual da Modelagem livre é mantido).')) return;
    W = FT.wizNormalize(null); CMP = null; staleBanner = false; W.sig = null;
    persist(); render();
  }

  function render() {
    previews.length = 0;
    renderStepper(); renderNav();
    const card = $('#wcard');
    card.innerHTML = '';
    if (staleBanner) {
      card.appendChild(staleBox());
      card.appendChild(note('Escolha uma das opções acima para continuar o assistente.'));
      return;
    }
    const fns = { 1: stepActivity, 2: stepGeometry, 3: stepLoads, 4: stepCriteria, 5: stepCandidates, 6: stepCompare, 7: stepResults };
    card.appendChild(fns[W.step]());
    $('#wscroll').scrollTop = 0;
    requestAnimationFrame(() => previews.forEach((f) => f()));
  }

  /* ---------------- componentes ---------------- */
  function head(n, title, sub) {
    return h('div', { class: 'whead' }, h('span', { class: 'wnum' }, String(n)), h('div', null, h('h2', null, title), h('p', null, sub)));
  }
  function row(label, ctrl, unit, hint) {
    return h('div', { class: 'wrow' }, h('label', null, label, hint ? h('small', null, hint) : null), h('div', { class: 'wctl' }, ctrl, unit ? h('span', { class: 'wunit' }, unit) : null));
  }
  function numField(get, set, o = {}) {
    const inp = h('input', { type: 'text', class: 'num', value: fmtIn(get()), placeholder: o.placeholder || '' });
    inp.addEventListener('change', () => {
      const v = num(inp.value);
      const bad = !Number.isFinite(v) || (o.positive && !(v > 0)) || (o.min != null && v < o.min);
      inp.classList.toggle('invalid', bad);
      if (bad) return;
      set(v);
      inp.value = fmtIn(get());
      (o.after || afterEdit)(o.step || W.step);
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
    return inp;
  }
  function selectField(opts, val, on) {
    const s = h('select', null, opts.map(([v, t]) => h('option', { value: v, selected: v === val }, t)));
    s.addEventListener('change', () => on(s.value));
    return s;
  }
  function checkField(label, val, on) {
    const c = h('input', { type: 'checkbox', checked: !!val });
    c.addEventListener('change', () => on(c.checked));
    return h('label', { class: 'wcheck' }, c, ' ', label);
  }
  function note(t, cls) { return h('p', { class: 'wnote ' + (cls || '') }, t); }

  /* Canvas de pré-visualização (usa o mesmo desenhista do editor). */
  function drawOn(cv, model, res, mode, hgt, o = {}) {
    const w = cv.parentElement.clientWidth || 400;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr);
    cv.style.width = w + 'px'; cv.style.height = hgt + 'px';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const v = { s: 0.1, ox: 0, oy: 0 };
    app.fitTo(v, w, hgt, model, o.margin == null ? 46 : o.margin);
    const bb = app.bbox(model);
    const size = bb ? Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0, 1) : 1;
    const ds = res && res.ok && res.maxDisp > 0 ? (0.1 * size) / res.maxDisp : 1;
    FT.draw(ctx, w, hgt, v, {
      model, res, mode, opts: { grid: false, values: o.values !== false, reactions: o.reactions !== false, loads: o.loads !== false, ids: false },
      sel: { nodes: new Set(), bars: new Set() }, hover: null, draft: null, snap: null, box: null, defScale: ds, gb: null, probes: [],
    });
  }
  function previewBox(hgt = 230, mode = 'model') {
    const cv = h('canvas');
    const msg = h('div', { class: 'pv-msg' });
    const box = h('div', { class: 'pv' }, cv, msg);
    previews.push(() => {
      if (!box.isConnected) return;
      let model = null, res = null;
      try { model = FT.wizBuild(W, S.model); } catch (e) { /* ignore */ }
      if (!model || !model.bars.length) { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); msg.textContent = 'Preencha os dados para ver o desenho.'; return; }
      model.bars.forEach((b) => { b.sec = model.sections[0].id; b.mat = model.materials[0].id; });
      try { res = FT.solve(model); } catch (e) { res = null; }
      msg.textContent = res && !res.ok && !res.empty ? '⚠ ' + res.error : '';
      msg.className = 'pv-msg' + (msg.textContent ? ' bad' : '');
      drawOn(cv, model, res && res.ok ? res : null, mode, hgt);
    });
    return box;
  }

  /* ---------------- Etapa 1: atividade ---------------- */
  const ICON = {
    simple: '<path d="M10 32H110" stroke-width="4"/><path d="M16 36l-8 12h16zM104 36l-8 12h16z"/><path d="M26 10v18m-3-4l3 4l3-4M44 10v18m-3-4l3 4l3-4M62 10v18m-3-4l3 4l3-4M80 10v18m-3-4l3 4l3-4M98 10v18m-3-4l3 4l3-4M24 10H100"/>',
    overhang: '<path d="M4 32H116" stroke-width="4"/><path d="M30 36l-8 12h16zM90 36l-8 12h16z"/><path d="M12 10v18m-3-4l3 4l3-4M60 10v18m-3-4l3 4l3-4M108 10v18m-3-4l3 4l3-4"/>',
    cant: '<path d="M22 32H112" stroke-width="4"/><path d="M22 10v44" stroke-width="5"/><path d="M12 16l10-6M12 26l10-6M12 36l10-6M12 46l10-6M12 56l10-6"/><path d="M108 8v20m-3-4l3 4l3-4"/>',
    lift: '<circle cx="60" cy="9" r="5"/><path d="M60 14v18M10 34H110" stroke-width="4"/><path d="M22 34v10M98 34v10"/><rect x="14" y="44" width="16" height="10"/><rect x="90" y="44" width="16" height="10"/>',
    chook: '<rect x="62" y="2" width="8" height="10" rx="3"/><path d="M66 12v6M30 18H94M30 18V50M30 50H104" stroke-width="5"/><path d="M58 40h40v10H58z" stroke-width="1.6"/><path d="M60 30v8M78 30v8M96 30v8" stroke-width="1.4"/>',
    lhook: '<rect x="62" y="2" width="8" height="10" rx="3"/><path d="M66 12v6M30 18H94M30 18V52" stroke-width="5"/><path d="M30 52l-5 6M30 52l5 6" stroke-width="2"/><path d="M48 40v14m-3-4l3 4l3-4" stroke-width="1.6"/><path d="M36 44a8 8 0 0 0 0 8" stroke-width="1.6"/>',
    column: '<path d="M60 14v34" stroke-width="6"/><path d="M44 52H76M44 52l-6 6M54 52l-6 6M64 52l-6 6M74 52l-6 6"/><path d="M60 2v10m-3-4l3 4l3-4"/>',
    portal: '<path d="M30 48V18H90V48" stroke-width="4"/><path d="M20 52H40M80 52H100"/><path d="M6 18h18m-4-3l4 3l-4 3"/>',
    free: '<path d="M14 46L46 14L74 36L106 10" stroke-width="3"/><rect x="42" y="10" width="8" height="8"/><rect x="70" y="32" width="8" height="8"/><rect x="10" y="42" width="8" height="8"/><rect x="102" y="6" width="8" height="8"/>',
  };
  function chooseAct(k) {
    if (W.act === k) return;
    W.act = k; W.loads = []; W.nextLoad = 1; W.sig = null; staleBanner = false; W.geo.sups = null;
    if (k === 'column') { W.geo.base = 'fix'; W.geo.top = 'free'; if (W.geo.H > 20000) W.geo.H = 3000; }
    if (k === 'portal') { W.geo.base = 'fix'; }
    if (k === 'chook') {
      // pré-pronto: gancho de 500 kg, garfo de 1000 mm, coluna de 500 mm, braço superior de 700 mm, olhal no CG,
      // peça (bobina / tubo) distribuída de 100 a 900 mm do eixo da coluna
      Object.assign(W.geo, { Lb: 1000, H: 500, Lt: 700, hookMode: 'auto', xh: 500 });
      W.loads = [{ id: W.nextLoad++, kind: 'dist', v: (500 * U.G) / 800, x1: 100, x2: 900 }];
      W.cand.fams.CH = true; // ganchos C costumam ser de chapa cortada
    }
    if (k === 'lhook') {
      // pré-pronto: mesma peça de 500 kg com CG a 500 mm do eixo da coluna (garfo não modelado)
      Object.assign(W.geo, { H: 500, Lt: 700, hookMode: 'auto', xh: 500 });
      W.loads = [{ id: W.nextLoad++, kind: 'point', v: 500 * U.G, x1: 500, dir: 'down' }];
      W.cand.fams.CH = true;
    }
    invalidate(1);
    render();
  }
  function stepActivity() {
    const cards = Object.entries(FT.wizTemplates).map(([k, t]) => h('button', { class: 'act' + (W.act === k ? ' sel' : ''), onclick: () => chooseAct(k) },
      h('span', { class: 'act-ico', html: `<svg viewBox="0 0 120 60" preserveAspectRatio="xMidYMid meet">${ICON[t.icon]}</svg>` }),
      h('b', null, t.title), h('span', null, t.desc)));
    const out = [head(1, 'Qual atividade você vai simular?', 'Escolha o tipo de estrutura mais parecido com o seu caso. As próximas etapas pedem só o que é necessário para ele.'),
      h('div', { class: 'acts' }, cards)];
    if (W.act === 'free') out.push(freeInfo());
    return h('div', null, out);
  }
  function freeInfo() {
    const m = S.model;
    return h('div', { class: 'wbox' },
      h('b', null, 'Modelo livre selecionado'),
      note(`Estrutura atual na Modelagem livre: ${m.nodes.length} nós e ${m.bars.length} barras. As etapas 2 e 3 vão apenas conferir o desenho (apoios e cargas). Para editar, abra a Modelagem livre.`),
      h('button', { onclick: () => showView('free') }, 'Abrir Modelagem livre'));
  }

  /* ---------------- Etapa 2: geometria ---------------- */
  /* Editor dos pontos fixos (apoios) das vigas: posição x + tipo. Ao editar, a lista padrão vira a lista do usuário. */
  function supsEditor() {
    const own = () => { if (!Array.isArray(W.geo.sups) || !W.geo.sups.length) W.geo.sups = FT.wizSupsDefault(W).map((q) => Object.assign({}, q)); return W.geo.sups; };
    const sups = FT.wizSups(W);
    const types = Object.entries(FT.wizSupTypes).map(([k, v]) => [k, v.label]);
    const rows = sups.map((q, i) => h('div', { class: 'ldrow suprow' },
      h('div', { class: 'ld-kind' }, h('b', null, `Apoio ${i + 1}`), h('small', null, 'ponto fixo')),
      h('div', { class: 'wctl' }, selectField(types, q.t, (v) => { own()[i].t = v; afterEdit(2); render(); })),
      h('div', { class: 'wctl' }, h('span', { class: 'wunit' }, 'posição x ='),
        numField(() => U.len(q.x), (v) => { own()[i].x = U.lenIn(v); }, { min: 0, step: 2, after: () => { afterEdit(2); render(); } }), h('span', { class: 'wunit' }, U.uL),
        h('button', { class: 'small', title: 'Na ponta esquerda', onclick: () => { own()[i].x = 0; afterEdit(2); render(); } }, 'início'),
        h('button', { class: 'small', title: 'Na ponta direita', onclick: () => { own()[i].x = W.geo.L; afterEdit(2); render(); } }, 'fim')),
      h('button', { class: 'small danger', title: 'Remover apoio', disabled: sups.length <= 1, onclick: () => { own().splice(i, 1); afterEdit(2); render(); } }, '✕')));
    return h('div', { class: 'wbox' },
      h('b', null, 'Pontos fixos (apoios)'),
      h('div', { class: 'ldlist' }, rows),
      h('div', { class: 'wadds' },
        h('button', { onclick: () => { own().push({ x: W.geo.L / 2, t: 'roller' }); afterEdit(2); render(); } }, '＋ Apoio'),
        Array.isArray(W.geo.sups) && W.geo.sups.length ? h('button', { class: 'small', onclick: () => { W.geo.sups = null; afterEdit(2); render(); } }, 'Voltar ao padrão da atividade') : null),
      note('Articulado fixo: segura horizontal e vertical, deixa girar. Rolete: segura só a vertical. Engaste: segura tudo, inclusive o giro. Posições medidas da ponta esquerda da viga.'));
  }
  function dirTxt(l) {
    if (l.dir === 'ang') return `a ${fmt(l.ang, 4)}°`;
    return { up: '↑ para cima', right: '→ para a direita', left: '← para a esquerda' }[l.dir] || '↓ para baixo';
  }
  function lenRow(label, key, hint) {
    return row(label, numField(() => U.len(W.geo[key]), (v) => (W.geo[key] = U.lenIn(v)), { positive: key !== 'a' && key !== 'b', min: 0 }), U.uL, hint);
  }
  function stepGeometry() {
    const t = FT.wizTemplates[W.act];
    const g = W.geo;
    const out = [head(2, 'Geometria e apoios', W.act === 'free' ? 'Confira o desenho feito na Modelagem livre.' : `Defina as medidas de: ${W.act === 'chook' || W.act === 'lhook' ? t.title : t.title.toLowerCase()}. Os valores usam as unidades escolhidas no topo da tela.`)];
    if (W.act === 'free') {
      out.push(freeInfo());
      const p = problems(2);
      out.push(p.length ? note(p[0], 'bad') : note('✔ O modelo livre tem barras e apoios. Confira o desenho abaixo e conclua a etapa.'));
      out.push(previewBox(300));
      return h('div', null, out);
    }
    const rows = [];
    if (t.geo.includes('L')) rows.push(lenRow(W.act === 'portal' ? 'Largura entre pilares' : W.act === 'overhang' ? 'Comprimento total da viga' : 'Comprimento / vão L', 'L'));
    if (t.geo.includes('sups')) rows.push(supsEditor());
    if (t.geo.includes('Lb')) rows.push(lenRow('Braço inferior (garfo)', 'Lb', 'do eixo da coluna até a ponta do garfo'));
    if (t.geo.includes('H')) rows.push(lenRow(W.act === 'column' ? 'Altura da coluna' : W.act === 'chook' || W.act === 'lhook' ? 'Coluna (altura entre os braços)' : 'Altura dos pilares', 'H', W.act === 'chook' || W.act === 'lhook' ? 'abertura útil do gancho, de eixo a eixo dos braços' : undefined));
    if (t.geo.includes('Lt')) rows.push(lenRow('Braço superior', 'Lt', 'do eixo da coluna até a ponta do braço do olhal'));
    if (t.geo.includes('hook')) {
      rows.push(row('Olhal de içamento', selectField([['auto', 'No centro de gravidade (gancho nivelado)'], ['fixed', 'Em posição fixa']], g.hookMode, (v) => { g.hookMode = v; afterEdit(2); render(); })));
      if (g.hookMode === 'fixed') rows.push(lenRow('Posição do olhal', 'xh', 'medida a partir do eixo da coluna'));
      rows.push(row('Raio interno dos cantos', numField(() => U.len(g.ri), (v) => (g.ri = U.lenIn(v)), { min: 0 }), U.uL, 'borda interna da curva entre garfo, coluna e braço (0 = canto vivo, não verificado)'));
    }
    if (t.geo.includes('base')) rows.push(row('Apoio da base', selectField([['fix', 'Engastada (impede giro)'], ['pin', 'Rotulada (articulada)']], g.base, (v) => { g.base = v; afterEdit(2); renderNav(); })));
    if (t.geo.includes('top')) rows.push(row('Topo da coluna', selectField([['free', 'Livre (balanço)'], ['guided', 'Travado lateralmente (escora)']], g.top, (v) => { g.top = v; afterEdit(2); })));
    const sup = {
      simple: 'Pontos fixos: escolha a posição (medida a partir da ponta esquerda) e o tipo de cada apoio. Padrão: articulado na esquerda e rolete na direita.',
      overhang: 'Pontos fixos: escolha a posição e o tipo de cada apoio. As partes da viga fora dos apoios ficam em balanço.',
      cant: 'Pontos fixos: padrão = engaste na ponta esquerda. Você pode mudar a posição, o tipo ou acrescentar apoios.', lift: 'Gancho único, posicionado automaticamente no centro de gravidade das cargas (etapa 3).',
      column: 'Escolha engaste ou rótula na base e se o topo é livre ou travado lateralmente.',
      lhook: 'Só a coluna e o braço superior. A peça pendurada no garfo entra na base da coluna como força F e momento F·e (etapa 3). O olhal fica no CG (nivelado) ou em posição fixa.',
      chook: 'O gancho fica pendurado pelo olhal. No centro de gravidade ele fica nivelado; em posição fixa fora do CG, ele inclinaria (o momento de desequilíbrio aparece nos resultados). Medidas pelos eixos das barras.', portal: 'Os dois pilares têm a mesma vinculação na base.',
    }[W.act];
    out.push(h('div', { class: 'wsplit' }, h('div', null, rows, note(sup)), previewBox(250)));
    return h('div', null, out);
  }

  /* ---------------- Etapa 3: cargas ---------------- */
  const KIND_UNIT = () => ({ dist: U.uQ, point: U.uF, axial: U.uF, lateral: U.uF, moment: U.uM });
  const toDisp = (kind, v) => (kind === 'dist' ? U.dist(v) : kind === 'moment' ? U.moment(v) : U.force(v));
  const toInt = (kind, v) => (kind === 'dist' ? U.distIn(v) : kind === 'moment' ? U.momentIn(v) : U.forceIn(v));
  const refLen = () => (W.act === 'column' ? W.geo.H : W.act === 'chook' ? W.geo.Lb : W.act === 'lhook' ? W.geo.Lt : W.geo.L);

  function addLoad(kind) {
    const L = refLen();
    const l = { id: W.nextLoad++, kind, v: null, x1: kind === 'dist' ? 0 : L / 2, x2: L };
    W.loads.push(l);
    invalidate(3); render();
  }
  function loadRow(l) {
    const k = FT.wizLoadKinds[l.kind];
    const L = refLen();
    const val = h('input', { type: 'text', class: 'num', value: l.v == null ? '' : fmtIn(toDisp(l.kind, l.v)), placeholder: 'valor' });
    val.addEventListener('change', () => {
      const v = num(val.value);
      if (!Number.isFinite(v) || (l.kind !== 'lateral' && l.kind !== 'moment' && v <= 0) || v === 0) { val.classList.add('invalid'); return; }
      val.classList.remove('invalid'); l.v = toInt(l.kind, v); val.value = fmtIn(toDisp(l.kind, l.v)); afterEdit(3); updateTotal();
    });
    val.addEventListener('keydown', (e) => { if (e.key === 'Enter') val.blur(); });
    const hookTxt = W.act === 'lhook' ? ['Peso da peça', 'x = distância do CG da peça ao eixo da coluna'] : W.act === 'chook' ? [k.label, l.kind === 'dist' ? 'peça apoiada no garfo (trecho a partir do eixo da coluna)' : 'peça no garfo, x a partir do eixo da coluna'] : null;
    const cells = [h('div', { class: 'ld-kind' }, h('b', null, hookTxt ? hookTxt[0] : k.label), h('small', null, hookTxt ? hookTxt[1] : k.hint)), h('div', { class: 'wctl' }, val, h('span', { class: 'wunit' }, KIND_UNIT()[l.kind]))];
    const lenIn = (key) => numField(() => U.len(l[key]), (v) => (l[key] = U.lenIn(v)), { min: 0, step: 3, after: () => { afterEdit(3); updateTotal(); } });
    if (l.kind === 'point') {
      const inp = lenIn('x1');
      const dirCtl = W.act === 'lift' || W.act === 'chook' || W.act === 'lhook' ? null : h('div', { class: 'wctl' }, h('span', { class: 'wunit' }, 'sentido'),
        selectField(Object.entries(FT.wizLoadDirs).map(([k, v]) => [k, v[0]]), l.dir || 'down', (v) => { l.dir = v; if (v === 'ang' && !Number.isFinite(l.ang)) l.ang = 270; afterEdit(3); render(); }),
        l.dir === 'ang' ? [numField(() => l.ang, (v) => (l.ang = v), { step: 3, after: () => { afterEdit(3); } }), h('span', { class: 'wunit', title: '0° = →, 90° = ↑, 180° = ←, 270° = ↓' }, '° (0° = →, 90° = ↑)')] : null);
      cells.push(h('div', { class: 'wctl' }, h('span', { class: 'wunit' }, 'posição x ='), inp, h('span', { class: 'wunit' }, U.uL),
        h('button', { class: 'small', title: 'No meio', onclick: () => { l.x1 = L / 2; inp.value = fmtIn(U.len(l.x1)); afterEdit(3); } }, 'meio')), dirCtl);
    } else if (l.kind === 'dist') {
      const a = lenIn('x1'), b = lenIn('x2');
      cells.push(h('div', { class: 'wctl' }, h('span', { class: 'wunit' }, 'de'), a, h('span', { class: 'wunit' }, 'até'), b, h('span', { class: 'wunit' }, U.uL),
        h('button', { class: 'small', title: 'Ao longo de todo o comprimento', onclick: () => { l.x1 = 0; l.x2 = L; a.value = fmtIn(U.len(l.x1)); b.value = fmtIn(U.len(l.x2)); afterEdit(3); updateTotal(); } }, 'tudo')));
    } else cells.push(h('div'));
    cells.push(h('button', { class: 'small danger', title: 'Remover', onclick: () => { W.loads = W.loads.filter((q) => q !== l); invalidate(3); render(); } }, '✕'));
    return h('div', { class: 'ldrow' + (cells.filter(Boolean).length > 4 ? ' ld5' : '') }, cells);
  }
  let totalEl = null;
  function updateTotal() {
    if (!totalEl) return;
    const tot = W.loads.reduce((s, l) => {
      if (!(l.v > 0)) return s;
      if (l.kind === 'point') return s - FT.wizLoadVec(l)[1];
      if (l.kind === 'axial') return s + l.v;
      if (l.kind === 'dist') return s + l.v * Math.max(0, (l.x2 || 0) - (l.x1 || 0));
      return s;
    }, 0);
    totalEl.textContent = tot > 0 ? `Carga vertical total informada: ${fmt(U.force(tot), 4)} ${U.uF}  (≈ ${fmt(tot / U.G, 4)} kgf)` : '';
  }
  function stepLoads() {
    const t = FT.wizTemplates[W.act];
    const out = [head(3, 'Cargas', W.act === 'free' ? 'Confira as cargas do desenho livre.' : 'Adicione as cargas que atuam na estrutura. Para cada força concentrada escolha a posição e o sentido (para baixo, para cima, horizontal ou um ângulo). Cargas distribuídas apontam para baixo. Dica: troque a unidade de força no topo (kgf, tf) para digitar direto em kgf.')];
    if (W.act === 'free') {
      out.push(freeInfo());
      const p = problems(3);
      out.push(p.length ? note(p[0], 'bad') : note('✔ Cargas encontradas no modelo livre.'));
      out.push(previewBox(300));
      return h('div', null, out);
    }
    const adds = t.loads.map((k) => h('button', { onclick: () => addLoad(k) }, '＋ ' + FT.wizLoadKinds[k].label));
    const list = W.loads.filter((l) => t.loads.includes(l.kind)).map(loadRow);
    totalEl = h('div', { class: 'wtotal' });
    out.push(h('div', { class: 'wsplit' },
      h('div', null, h('div', { class: 'wadds' }, adds), list.length ? h('div', { class: 'ldlist' }, list) : note('Nenhuma carga ainda. Use os botões acima para adicionar.', 'warn'), totalEl,
        note('O peso próprio do perfil e o fator dinâmico (ψ) são definidos na etapa 4. Perfil e material ainda não foram escolhidos: o desenho ao lado usa uma seção provisória só para mostrar o esquema.')),
      previewBox(260)));
    updateTotal();
    return h('div', null, out);
  }

  /* ---------------- Etapa 4: critérios ---------------- */
  function stepCriteria() {
    const c = W.crit;
    const f = (label, key, hint, o = {}) => row(label, numField(() => c[key], (v) => (c[key] = v), Object.assign({ positive: true }, o)), o.unit, hint);
    const preset = (name, vals) => h('button', { onclick: () => { Object.assign(c, vals); invalidate(4); render(); } }, name);
    return h('div', null,
      head(4, 'Critérios de verificação', 'Defina o quão rigorosa será a verificação. Os valores já vêm preenchidos com o padrão da planilha; confira e ajuste ao seu projeto.'),
      h('div', { class: 'wadds' }, h('span', { class: 'wunit' }, 'Atalhos:'),
        preset('Padrão da planilha (FS 3, ψ = 1,2, L/800, sem peso próprio)', { FS: 3, tauF: 0.577, deflN: 800, usePsi: true, psi: 1.2, selfWeight: false }),
        preset('Içamento com peso próprio (FS 3, ψ = 1,2)', { FS: 3, tauF: 0.577, deflN: 800, usePsi: true, psi: 1.2, selfWeight: true })),
      h('div', { class: 'wgrid2' },
        h('div', { class: 'wbox' }, h('b', null, 'Resistência e deformação'),
          f('Fator de segurança FS', 'FS', 'σadm = fy ÷ FS'),
          f('τadm / σadm', 'tauF', 'cisalhamento admissível (0,577 = von Mises)'),
          f('Flecha admissível: L /', 'deflN', 'L = vão do trecho (ou comprimento do balanço)')),
        h('div', { class: 'wbox' }, h('b', null, 'Cargas'),
          row('Peso próprio', checkField('Incluir o peso do perfil (ρ·A·g)', c.selfWeight, (v) => { c.selfWeight = v; afterEdit(4); })),
          row('Fator dinâmico', checkField('Multiplicar as cargas por ψ', c.usePsi, (v) => { c.usePsi = v; afterEdit(4); })),
          f('ψ', 'psi', 'usado se a caixa acima estiver marcada')),
        h('div', { class: 'wbox' }, h('b', null, 'Flambagem (barras comprimidas)'),
          row('ASME BTH-1', selectField([['A', 'Categoria A — Nd = 2,0'], ['B', 'Categoria B — Nd = 3,0']], c.bthCat, (v) => { c.bthCat = v; afterEdit(4); })),
          f('γf (NBR 8800 / EN 1993)', 'gammaF'),
          f('Q (flambagem local)', 'Qloc'),
          f('BLF mínimo (flambagem global)', 'blfMin', 'fator de carga crítica mínimo aceito'))),
      note('Verificações feitas: σeq = √(σ² + 3τ²) ≤ σadm, flecha, flambagem de barra (BTH-1) e global no plano, e esbeltez local das chapas (AISC 360). Não são feitas: flambagem lateral com torção, ligações e fadiga.'));
  }

  /* ---------------- Etapa 5: candidatos ---------------- */
  function famCount(k) {
    const w2 = JSON.parse(JSON.stringify(W));
    for (const f of Object.keys(w2.cand.fams)) w2.cand.fams[f] = f === k;
    w2.cand.hMax = 0; w2.cand.massMax = 0;
    return FT.wizCandidates(w2).length;
  }
  function stepCandidates() {
    const c = W.cand;
    const sumEl = h('div', { class: 'wtotal' });
    const upd = () => {
      const nC = FT.wizCandidates(W).length, nM = FT.wizSelectedMats(W).length;
      sumEl.textContent = `${nC} perfis × ${nM} materiais = ${nC * nM} combinações a verificar` +
        (FT.wizPerPartOn(W) ? ` + busca de altura por parte em ${c.plate.t.length} espessuras × ${nM} materiais` : '');
    };
    const fams = Object.entries(FT.wizFamilies).filter(([k, f]) => (k !== 'CUS' || c.custom.length) && !f.auto).map(([k, f]) => {
      const n = famCount(k);
      return h('label', { class: 'fam' + (c.fams[k] ? ' on' : '') },
        h('input', { type: 'checkbox', checked: !!c.fams[k], onchange: (e) => { c.fams[k] = e.target.checked; e.target.parentElement.classList.toggle('on', c.fams[k]); afterEdit(5); upd(); } }),
        h('span', null, h('b', null, f.label), h('small', null, `${n} opções` + (f.open ? ' · sem verificação de flambagem lateral' : ''))));
    });
    const mats = matList().map((m) => h('div', { class: 'mat' },
      h('label', { class: 'wcheck' }, h('input', { type: 'checkbox', checked: !!c.mats[m.id], onchange: (e) => { c.mats[m.id] = e.target.checked; afterEdit(5); upd(); } }), ' ', h('b', null, m.name)),
      h('span', { class: 'wunit' }, `fy ${fmt(m.fy, 4)} MPa · E ${fmt(m.E / 1000, 4)} GPa`),
      h('div', { class: 'wctl' }, h('span', { class: 'wunit' }, 'R$/kg'), numField(() => c.price[m.id] || '', (v) => (c.price[m.id] = v), { min: 0, placeholder: 'opcional', step: 5 }))));
    // material personalizado
    const nm = { name: '', fy: '', E: '205000', rho: '7850' };
    const mIn = (k, ph, w) => { const i = h('input', { type: 'text', placeholder: ph, value: nm[k], style: `width:${w}px` }); i.addEventListener('input', () => (nm[k] = i.value)); return i; };
    const addMat = () => {
      const fy = num(nm.fy), E = num(nm.E), rho = num(nm.rho);
      if (!nm.name.trim() || !(fy > 0) || !(E > 0) || !(rho > 0)) { toast('Preencha nome, fy, E e ρ do material.', true); return; }
      const id = 'u' + Date.now().toString(36);
      c.customMats.push({ id, name: nm.name.trim(), E, fy, rho }); c.mats[id] = true;
      invalidate(5); render();
    };
    // seção personalizada
    const cs = { type: 'tubeRect', dims: {} };
    const dimBox = h('span', { class: 'cs-dims' });
    const drawDims = () => {
      dimBox.innerHTML = '';
      for (const [k, lbl] of FT.sectionTypes[cs.type].dims) {
        const i = h('input', { type: 'text', placeholder: lbl + ' (mm)', title: lbl + ' (mm)', style: 'width:96px' });
        i.addEventListener('input', () => (cs.dims[k] = num(i.value)));
        dimBox.appendChild(i);
      }
    };
    const typeSel = selectField(['tubeRect', 'tubeRound', 'I', 'rect', 'round'].map((k) => [k, FT.sectionTypes[k].label]), cs.type, (v) => { cs.type = v; cs.dims = {}; drawDims(); });
    drawDims();
    const addSec = () => {
      const ds = FT.sectionTypes[cs.type].dims;
      if (!ds.every(([k]) => cs.dims[k] > 0)) { toast('Preencha todas as dimensões (mm).', true); return; }
      const sec = { type: cs.type, dims: Object.assign({}, cs.dims) };
      const p = FT.sectionProps(sec);
      if (!p.ok) { toast('Dimensões inválidas para esta seção.', true); return; }
      c.custom.push({ name: FT.sectionLabel(sec), type: cs.type, dims: sec.dims }); c.fams.CUS = true;
      invalidate(5); render();
    };
    // chapas cortadas: espessuras, nº de chapas e alturas
    const pl = c.plate;
    const tTxt = h('input', { type: 'text', value: pl.t.map((v) => fmtIn(v)).join('; '), style: 'width:100%', title: 'Espessuras em mm separadas por ponto e vírgula' });
    tTxt.addEventListener('change', () => {
      const arr = tTxt.value.split(/[;\s]+/).map((s) => num(s)).filter((v) => Number.isFinite(v) && v > 0);
      if (!arr.length) { tTxt.classList.add('invalid'); return; }
      pl.t = [...new Set(arr)].sort((a, b) => a - b); afterEdit(5); render();
    });
    const plateBox = c.fams.CH ? h('div', { class: 'wbox' }, h('b', null, 'Chapas a testar (seção retangular: espessura t × altura h)'),
      row('Espessuras disponíveis', tTxt, 'mm', 'separadas por ";" — ex.: 6,35; 9,5; 12,7; 19,05; 25,4'),
      W.act === 'chook' || W.act === 'lhook' ? row('Altura por parte', checkField(W.act === 'chook' ? 'Altura diferente para garfo, coluna e braço superior (mesma espessura)' : 'Altura diferente para coluna e braço superior (mesma espessura)', pl.perPart, (v) => { pl.perPart = v; afterEdit(5); render(); }), null, 'para cada espessura, acha a menor altura de cada parte que atende') : null,
      row('Chapas lado a lado', selectField([['1', '1 chapa'], ['2', '2 chapas unidas'], ['3', '3 chapas unidas']], String(pl.n || 1), (v) => { pl.n = +v; afterEdit(5); render(); }), null, 'espessura total = nº × t (chapas soldadas/parafusadas entre si)'),
      row('Altura h – de', numField(() => pl.hMin, (v) => (pl.hMin = v), { positive: true, after: () => { afterEdit(5); render(); } }), 'mm', 'altura da chapa no plano do gancho (direção da carga)'),
      row('Altura h – até', numField(() => pl.hMax, (v) => (pl.hMax = v), { positive: true, after: () => { afterEdit(5); render(); } }), 'mm'),
      row('Passo da altura', numField(() => pl.hStep, (v) => (pl.hStep = v), { positive: true, after: () => { afterEdit(5); render(); } }), 'mm', 'ex.: 10 mm testa 50, 60, 70…'),
      note('Para cada espessura o programa testa todas as alturas e indica a chapa mais leve que atende. Inclui a verificação de flambagem lateral de chapa alta e fina (AISC 360, F11).')) : null;
    const customs = c.custom.map((s, i) => h('span', { class: 'chip' }, s.name, h('button', { class: 'icon', onclick: () => { c.custom.splice(i, 1); invalidate(5); render(); } }, '✕')));
    const out = h('div', null,
      head(5, 'Candidatos a testar', 'Marque os formatos (tubo, viga I…) e materiais que você quer comparar. Na próxima etapa o programa verifica todas as combinações e mostra quais atendem.'),
      h('div', { class: 'wbox' }, h('b', null, 'Formatos de perfil'), h('div', { class: 'fams' }, fams),
        note('Perfis abertos (I, U, L) não têm a flambagem lateral com torção verificada: confirme o travamento lateral da mesa comprimida antes de adotá-los. Tubos são seções fechadas e menos sensíveis a esse fenômeno. Chapas cortadas têm a flambagem lateral verificada (AISC 360, F11).')),
      plateBox,
      h('div', { class: 'wbox' }, h('b', null, 'Materiais'), h('div', { class: 'mats' }, mats),
        h('div', { class: 'wctl wrap' }, h('span', { class: 'wunit' }, 'Novo material:'), mIn('name', 'Nome', 150), mIn('fy', 'fy (MPa)', 80), mIn('E', 'E (MPa)', 80), mIn('rho', 'ρ (kg/m³)', 80), h('button', { onclick: addMat }, 'Adicionar')),
        note('O material altera a resistência (fy). A flecha depende só da forma do perfil, pois o módulo E do aço é praticamente o mesmo em todos.')),
      h('div', { class: 'wgrid2' },
        h('div', { class: 'wbox' }, h('b', null, 'Limites e preferências (opcionais)'),
          row('Altura máxima do perfil', numField(() => c.hMax || '', (v) => (c.hMax = v), { min: 0, placeholder: 'sem limite', after: (s) => { afterEdit(s); upd(); } }), 'mm', 'espaço disponível'),
          row('Massa máxima por metro', numField(() => c.massMax || '', (v) => (c.massMax = v), { min: 0, placeholder: 'sem limite', after: (s) => { afterEdit(s); upd(); } }), 'kg/m'),
          row('Aproveitamento máximo aceito', numField(() => c.maxUtil, (v) => (c.maxUtil = v), { positive: true }), '%', '100 % = limite do critério; use menos para ter folga'),
          row('Critério de ordenação', selectField([['mass', 'Menor massa (mais leve)'], ['util', 'Maior folga (menor aproveitamento)'], ['defl', 'Menor flecha (mais rígido)'], ['h', 'Menor altura de perfil'], ['cost', 'Menor custo (usa R$/kg)']], W.obj, (v) => { W.obj = v; invalidate(5); }))),
        h('div', { class: 'wbox' }, h('b', null, 'Seção personalizada (opcional)'),
          h('div', { class: 'wctl wrap' }, typeSel, dimBox, h('button', { onclick: addSec }, 'Adicionar')),
          customs.length ? h('div', { class: 'chips2' }, customs) : note('Use para testar uma medida que não está no catálogo.'))),
      sumEl);
    upd();
    return out;
  }

  /* ---------------- Etapa 6: comparação ---------------- */
  async function runCompare() {
    if (CMP && CMP.running) return;
    const base = FT.wizBuild(W, S.model);
    CMP = { running: true, progress: 0 };
    renderCompareInto();
    const r = await FT.wizRun(W, base, (p) => { CMP.progress = p; const b = $('#cmpBar'); if (b) b.style.width = (p * 100) + '%'; }, S.model);
    if (r.error) { CMP = { error: r.error }; renderCompareInto(); return; }
    r.candByKey = new Map(FT.wizCandidates(W).concat(r.extraCands || []).map((c) => [c.key, c]));
    CMP = r;
    renderCompareInto();
    renderNav();
  }
  function renderCompareInto() { const el = $('#cmpBody'); if (!el) return; el.innerHTML = ''; el.appendChild(compareBody()); }
  function adopt(r) {
    const cand = CMP && CMP.candByKey && CMP.candByKey.get(r.candKey);
    if (!cand) return;
    W.chosen = { key: r.key, candKey: r.candKey, name: r.name, fam: r.fam, matId: r.matId, matName: r.matName, sec: cand.sec, parts: cand.parts || null, massParts: cand.massParts || null, mass: r.mass, massPerM: cand.massPerM };
    invalidate(6);
    renderCompareInto(); renderNav(); renderStepper();
    toast(`Adotado: ${r.name} · ${r.matName}`);
  }
  const pct = (v) => (Number.isFinite(v) ? fmt(v * 100, 3) + '%' : '—');
  const cellU = (v, lim = 1) => h('td', { class: v > lim ? 'bad' : v > 0.9 * lim ? 'warn' : '' }, pct(v));
  function resRow(r, rank) {
    const sel = W.chosen && W.chosen.key === r.key;
    return h('tr', { class: (sel ? 'chosen ' : '') + (r.ok ? '' : 'failrow') },
      h('td', null, rank), h('td', { class: 'nm' }, r.name), h('td', null, FT.wizFamilies[r.fam].label), h('td', null, r.matName),
      h('td', { class: 'n' }, fmt(r.mass, 4)), h('td', { class: 'n' }, r.h ? fmt(r.h, 4) : '—'),
      cellU(r.util), cellU(r.comp ? r.utilBuck : 0), cellU(r.utilDefl), cellU(r.utilLocal),
      h('td', { class: r.ok ? 'okc' : 'bad' }, r.ok ? '✔ ' + r.govern : '✘ ' + r.govern),
      h('td', null, h('button', { class: 'small' + (sel ? ' active' : ''), onclick: () => adopt(r) }, sel ? 'Adotado' : 'Adotar')));
  }
  function tableHead() {
    return h('tr', null, ['#', 'Perfil', 'Formato', 'Material', 'Massa [kg]', 'h [mm]', 'Tensão', 'Flambagem', 'Flecha', 'Esbeltez local', 'Resultado', ''].map((t) => h('th', null, t)));
  }
  function compareBody() {
    if (!CMP) return h('div', null, W.chosen ? chosenBox() : null, note('A comparação ainda não foi executada nesta sessão.'), h('button', { class: 'primary', onclick: runCompare }, 'Executar comparação'));
    if (CMP.running) return h('div', { class: 'wbox' }, h('b', null, 'Verificando combinações…'), h('div', { class: 'prog' }, h('i', { id: 'cmpBar', style: `width:${(CMP.progress || 0) * 100}%` })));
    if (CMP.error) return h('div', null, note('✘ ' + CMP.error, 'bad'), note('Corrija o problema (apoios, cargas) e execute novamente.'), h('button', { onclick: runCompare }, 'Tentar de novo'));
    const R = CMP.results, sm = CMP.summaries;
    const passing = FT.wizSort(R.filter((r) => r.ok), W);
    const bestFail = (pred) => R.filter(pred).sort((a, b) => a.utilAll - b.utilAll)[0];
    const famRows = sm.byFam.map((g) => {
      const lbl = FT.wizFamilies[g.key].label;
      if (!g.best) {
        const bf = bestFail((r) => r.fam === g.key);
        return h('tr', { class: 'failrow' }, h('td', { class: 'nm' }, lbl), h('td', { colspan: 7 }, `Nenhum atende (${g.total} combinações). Mais próximo: ${bf ? `${bf.name} em ${bf.matName}, aproveitamento ${pct(bf.utilAll)}, governa ${bf.govern}` : '—'}`), h('td'));
      }
      const r = g.best, sel = W.chosen && W.chosen.key === r.key;
      return h('tr', { class: sel ? 'chosen' : '' }, h('td', { class: 'nm' }, lbl), h('td', { class: 'nm' }, r.name), h('td', null, r.matName), h('td', { class: 'n' }, fmt(r.mass, 4)),
        cellU(r.utilAll), h('td', { class: 'n' }, fmt(r.defl, 3) + ' / ' + fmt(r.deflAdm, 3)), h('td', null, r.govern), h('td', { class: 'n' }, `${g.nPass}/${g.total}`),
        h('td', null, h('button', { class: 'small' + (sel ? ' active' : ''), onclick: () => adopt(r) }, sel ? 'Adotado' : 'Adotar')));
    });
    const matRows = sm.byMat.map((g) => {
      if (!g.best) return h('tr', { class: 'failrow' }, h('td', { class: 'nm' }, g.key), h('td', { colspan: 6 }, `Nenhum perfil testado atende com este material (${g.total} combinações).`), h('td'));
      const r = g.best, sel = W.chosen && W.chosen.key === r.key;
      return h('tr', { class: sel ? 'chosen' : '' }, h('td', { class: 'nm' }, g.key), h('td', { class: 'nm' }, r.name), h('td', null, FT.wizFamilies[r.fam].label), h('td', { class: 'n' }, fmt(r.mass, 4)),
        cellU(r.utilAll), h('td', null, r.govern), h('td', { class: 'n' }, `${g.nPass}/${g.total}`), h('td', null, h('button', { class: 'small' + (sel ? ' active' : ''), onclick: () => adopt(r) }, sel ? 'Adotado' : 'Adotar')));
    });
    let list = UI.showFail ? FT.wizSort(R, W) : passing;
    if (UI.fam !== 'all') list = list.filter((r) => r.fam === UI.fam);
    const shown = list.slice(0, UI.limit);
    const famOpts = [['all', 'Todos os formatos']].concat(Object.keys(FT.wizFamilies).filter((k) => R.some((r) => r.fam === k)).map((k) => [k, FT.wizFamilies[k].label]));
    const hasOpen = passing.slice(0, 15).some((r) => r.open);
    return h('div', null,
      chosenBox(),
      h('div', { class: 'wsummary' }, `${R.length} combinações verificadas · ${passing.length} atendem aos critérios · ordenado por: ${({ mass: 'menor massa', util: 'maior folga', defl: 'menor flecha', h: 'menor altura', cost: 'menor custo' })[W.obj]}.`,
        h('button', { class: 'small', onclick: runCompare }, 'Refazer')),
      passing.length === 0 ? note('Nenhuma combinação atende. Libere mais formatos/materiais, aumente o limite de altura ou relaxe os critérios (etapas 4 e 5). A tabela abaixo mostra as mais próximas.', 'bad') : null,
      hasOpen ? note('Atenção: entre os primeiros colocados há perfis abertos (I/U/L). A flambagem lateral com torção não foi verificada para eles.', 'warn') : null,
      h('h3', { class: 'wsub' }, 'Melhor opção de cada formato'),
      h('div', { class: 'wtblwrap' }, h('table', { class: 'wtbl' }, h('tr', null, ['Formato', 'Melhor perfil', 'Material', 'Massa [kg]', 'Aproveit.', 'Flecha / adm. [mm]', 'Governa', 'Aprovados', ''].map((t) => h('th', null, t))), famRows)),
      h('h3', { class: 'wsub' }, 'Melhor opção de cada material'),
      h('div', { class: 'wtblwrap' }, h('table', { class: 'wtbl' }, h('tr', null, ['Material', 'Melhor perfil', 'Formato', 'Massa [kg]', 'Aproveit.', 'Governa', 'Aprovados', ''].map((t) => h('th', null, t))), matRows)),
      h('h3', { class: 'wsub' }, 'Ranking completo'),
      h('div', { class: 'wfilters' }, selectField(famOpts, UI.fam, (v) => { UI.fam = v; renderCompareInto(); }),
        checkField('Mostrar também os reprovados', UI.showFail, (v) => { UI.showFail = v; renderCompareInto(); }),
        h('span', { class: 'wunit' }, `mostrando ${shown.length} de ${list.length}`),
        list.length > UI.limit ? h('button', { class: 'small', onclick: () => { UI.limit += 25; renderCompareInto(); } }, 'Ver mais') : null),
      h('div', { class: 'wtblwrap' }, h('table', { class: 'wtbl' }, tableHead(), shown.map((r, i) => resRow(r, i + 1)))),
      note('Tensão, flambagem, flecha e esbeltez local são razões entre o valor calculado e o admissível (acima de 100 % reprova). O desenho do passo a passo usa o mesmo solver da Modelagem livre.'));
  }
  function chosenBox() {
    const c = W.chosen;
    return h('div', { class: 'wchosen' + (c ? ' on' : '') }, c ? h('span', null, '★ Adotado: ', h('b', null, c.name), ' · ', c.matName, ` · ${fmt(c.mass, 4)} kg`) : 'Nenhum perfil adotado ainda. Escolha uma linha abaixo com o botão "Adotar".',
      c ? h('button', { class: 'small', onclick: () => { W.chosen = null; invalidate(6); renderCompareInto(); renderNav(); renderStepper(); } }, 'Limpar') : null);
  }
  function stepCompare() {
    const body = h('div', { id: 'cmpBody' });
    const out = h('div', null, head(6, 'Comparação e escolha', 'O programa testa cada perfil com cada material e mostra o que atende. Escolha o que quer adotar clicando em "Adotar" e depois conclua a etapa.'), body);
    body.appendChild(compareBody());
    if (!CMP && problems(5).length === 0) setTimeout(runCompare, 30);
    return out;
  }

  /* ---------------- Etapa 7: resultados ---------------- */
  function syncFinal() {
    const m = FT.wizFinalModel(W, S.model);
    building = true;
    try { app.pushUndo(); app.load(m); } finally { building = false; }
    W.sig = sig(); needFit = true;
    persist();
  }
  function stepResults() {
    if (!W.chosen) return h('div', null, head(7, 'Resultados', ''), note('Escolha um perfil na etapa 6.', 'bad'));
    syncFinal();
    const res = S.res, m = S.model;
    if (!res || !res.ok) return h('div', null, head(7, 'Resultados', ''), note('✘ ' + (res ? res.error : 'sem resultado'), 'bad'));
    const mat = matList().find((x) => x.id === W.chosen.matId);
    const cand = { key: W.chosen.candKey, fam: W.chosen.fam, name: W.chosen.name, sec: W.chosen.sec, parts: W.chosen.parts || null, h: 0, open: !!FT.wizFamilies[W.chosen.fam].open };
    const ev = FT.wizEvaluate(JSON.parse(JSON.stringify(m)), cand, mat, W.cand.maxUtil);
    const mt = ev.m;
    if (!mt) return h('div', null, head(7, 'Resultados', ''), note('✘ ' + (ev.error || 'falha ao verificar'), 'bad'));
    const gb = (() => { try { return app.globalBuck(); } catch (e) { return null; } })();
    const blfMin = W.crit.blfMin || 3;
    const gbBad = gb && gb.ok && Number.isFinite(gb.blf) && gb.blf < blfMin;
    const okAll = mt && mt.ok && !gbBad;
    const w = res.worst;
    let Mabs = 0, Vabs = 0, Ncomp = 0, Ntens = 0;
    res.els.forEach((e) => { Mabs = Math.max(Mabs, e.max.Mabs); Vabs = Math.max(Vabs, e.max.Vabs); Ncomp = Math.max(Ncomp, -e.max.Nmin); Ntens = Math.max(Ntens, e.max.Nmax); });
    const sp = w.sp;
    const bar = (label, v, detail, na) => {
      const cls = na ? 'na' : v > 1 ? 'bad' : v > 0.9 ? 'warn' : 'ok';
      return h('div', { class: 'ubar ' + cls }, h('div', { class: 'ub-l' }, h('b', null, label), h('small', null, detail)),
        h('div', { class: 'ub-t' }, h('i', { style: `width:${na ? 0 : Math.min(v, 1.3) / 1.3 * 100}%` }), h('u', { style: `left:${100 / 1.3}%` })),
        h('div', { class: 'ub-v' }, na ? '—' : pct(v)));
    };
    const reacts = res.nodes.filter((n) => n.hasR.some(Boolean));
    const diag = (title, mode) => { const cv = h('canvas'); const box = h('div', { class: 'pv small', title }, cv); previews.push(() => { if (box.isConnected) drawOn(cv, m, res, mode, 200, { margin: 66, reactions: false }); }); return box; };
    const alt = CMP ? FT.wizSort(CMP.results.filter((r) => r.ok && r.key !== W.chosen.key), W).slice(0, 5) : [];
    const lines = [];
    if (W.chosen && FT.wizFamilies[W.chosen.fam].open && Mabs > 0) lines.push(['warn', 'Flambagem lateral com torção NÃO verificada (perfil aberto). Confirme o travamento lateral da mesa comprimida.']);
    if (mt && mt.utilLocal > 0.9) lines.push([mt.utilLocal > 1 ? 'bad' : 'warn', `Esbeltez local próxima do limite (${mt.localWhat}: ${pct(mt.utilLocal)} do limite λr).`]);
    if (m._hookX != null) { const hk = res.nodes.reduce((s, n) => s + (n.hasR[2] ? Math.abs(n.mz) : 0), 0); const fixedEye = (W.act === 'chook' || W.act === 'lhook') && W.geo.hookMode === 'fixed';
      lines.push([fixedEye && Math.abs(hk) > 1 ? 'warn' : '', `Olhal / gancho a ${fmt(U.len(m._hookX), 4)} ${U.uL} ${m._hookRef || 'da ponta esquerda'}${fixedEye ? ' (posição fixa)' : ' (centro de gravidade das cargas)'}. Momento de desequilíbrio no olhal: ${fmt(U.moment(hk), 3)} ${U.uM}${fixedEye ? ' — diferente de zero, o gancho inclina até o CG ficar sob o olhal' : ' (≈ 0: gancho nivelado)'}.`]); }
    if (W.act === 'chook' || W.act === 'lhook') {
      lines.push([mt.cornerUnchecked ? 'warn' : '', mt.cornerUnchecked
        ? `Cantos curvos NÃO verificados: ${W.geo.ri > 0 ? 'a seção adotada não tem fórmula de viga curva (L, U ou genérica)' : 'raio interno = 0 (canto vivo, concentração de tensão)'}. Informe o raio na etapa 2 ou verifique à parte.`
        : `Cantos curvos verificados como viga curva (Winkler-Bach, raio interno ${fmt(U.len(W.geo.ri), 4)} ${U.uL}), com força e momento inteiros no canto, como a calculadora Ganchos (bloco C / Z). Aproveitamento do pior canto: ${pct(mt.utilCorner)}.`]);
      lines.push(['', 'O pórtico toma o momento da raiz do braço no eixo da coluna (a planilha mede na face da coluna: valor menor).']);
    }
    (res.warnings || []).forEach((t) => lines.push(['warn', t]));
    if (sp.warn) lines.push(['warn', sp.warn]);
    lines.push(['', 'Análise linear elástica de 1ª ordem, plano do pórtico. Não inclui ligações, fadiga nem combinações de cargas. Confira o resultado com o catálogo do fabricante e as normas aplicáveis.']);
    const dl = (k, v) => [h('dt', null, k), h('dd', null, v)];
    const geoTxt = W.act === 'free' ? `${m.nodes.length} nós, ${m.bars.length} barras (modelo livre)` : ({ simple: `vão ${fmt(U.len(W.geo.L), 4)} ${U.uL}`, overhang: `comprimento ${fmt(U.len(W.geo.L), 4)} ${U.uL}`, cant: `comprimento ${fmt(U.len(W.geo.L), 4)} ${U.uL}`,
      chook: `garfo ${fmt(U.len(W.geo.Lb), 4)} · coluna ${fmt(U.len(W.geo.H), 4)} · braço superior ${fmt(U.len(W.geo.Lt), 4)} ${U.uL}`,
      lhook: `coluna ${fmt(U.len(W.geo.H), 4)} · braço superior ${fmt(U.len(W.geo.Lt), 4)} ${U.uL} (garfo não modelado)`, lift: `comprimento ${fmt(U.len(W.geo.L), 4)} ${U.uL}`, column: `altura ${fmt(U.len(W.geo.H), 4)} ${U.uL}, base ${W.geo.base === 'pin' ? 'rotulada' : 'engastada'}, topo ${W.geo.top === 'free' ? 'livre' : 'travado'}`, portal: `${fmt(U.len(W.geo.L), 4)} × ${fmt(U.len(W.geo.H), 4)} ${U.uL}, base ${W.geo.base === 'pin' ? 'rotulada' : 'engastada'}` })[W.act];
    const c = W.crit;
    return h('div', null,
      head(7, 'Resultados', 'Análise final do perfil e material adotados. Use as abas do editor para ver os diagramas em tamanho grande e o memorial para imprimir.'),
      h('div', { class: 'wverdict ' + (okAll ? 'ok' : 'bad') },
        h('div', { class: 'big' }, okAll ? '✔ Atende aos critérios' : '✘ Não atende aos critérios'),
        h('div', null, h('b', null, W.chosen.name), ' · ', W.chosen.matName, ` · ${FT.wizFamilies[W.chosen.fam].label} · massa ${fmt(mt.mass, 4)} kg · σy = ${fmt(mat.fy, 4)} MPa · σadm = ${fmt(w.sAdm, 4)} MPa`)),
      h('h3', { class: 'wsub' }, 'Comparativo: calculado × limite admissível'),
      h('div', { class: 'wtblwrap limwrap' }, app.limitTable(FT.limitCompare(res, m, { blf: gb && gb.ok && Number.isFinite(gb.blf) ? gb.blf : null, blfMin, local: mt.localWhat ? { r: mt.utilLocal, what: mt.localWhat } : null }))),
      note(`Escoamento σy = ${fmt(mat.fy, 4)} MPa (${mat.name}); σadm = σy / FS = ${fmt(w.sAdm, 4)} MPa; τadm = ${fmt(c.tauF, 3)}·σadm = ${fmt(w.tAdm, 4)} MPa; flecha ≤ L/${fmt(c.deflN, 4)}. Aproveitamento = calculado ÷ admissível: até 100 % atende. FS real = σy ÷ tensão calculada (precisa ser ≥ ${fmt(c.FS, 3)}).`),
      h('div', { class: 'wsplit2' },
        h('div', null,
          h('h3', { class: 'wsub' }, 'Verificações (valor calculado ÷ admissível)'),
          bar('Tensão (σeq e τ)', mt.util, `σeq máx. ${fmt(w.max.seq, 4)} MPa · τ máx. ${fmt(w.max.tau, 3)} MPa`),
          bar('Flambagem de barra (BTH-1)', mt.utilBuck, mt.comp ? `compressão máx. ${fmt(U.force(Ncomp), 4)} ${U.uF}` : 'sem compressão', !mt.comp),
          bar('Flambagem global (BLF)', gb && gb.ok && Number.isFinite(gb.blf) ? blfMin / gb.blf : 0, gb && gb.ok && Number.isFinite(gb.blf) ? `BLF = ${fmt(gb.blf, 4)} (mínimo ${fmt(blfMin, 3)})` : 'sem compressão relevante', !(gb && gb.ok && Number.isFinite(gb.blf))),
          bar('Flecha', mt.utilDefl, `${fmt(mt.defl, 3)} mm de ${fmt(mt.deflAdm, 3)} mm admissíveis (L/${fmt(c.deflN, 4)})`),
          W.act === 'chook' || W.act === 'lhook' ? bar('Cantos curvos (viga curva)', mt.utilCorner, mt.cornerUnchecked ? 'não verificados (raio 0 ou seção sem fórmula)' : `raio interno ${fmt(U.len(W.geo.ri), 4)} ${U.uL}`, mt.cornerUnchecked) : null,
          bar('Esbeltez local das chapas', mt.utilLocal, mt.localWhat ? `crítica: ${mt.localWhat}` : 'perfil maciço/sem dados', !mt.localWhat),
          h('h3', { class: 'wsub' }, 'Valores máximos'),
          h('div', { class: 'wkv' },
            kv('Momento fletor máx.', `${fmt(U.moment(Mabs), 4)} ${U.uM}`), kv('Cortante máx.', `${fmt(U.force(Vabs), 4)} ${U.uF}`),
            kv('Compressão máx.', `${fmt(U.force(Ncomp), 4)} ${U.uF}`), kv('Tração máx.', `${fmt(U.force(Ntens), 4)} ${U.uF}`),
            kv('Deslocamento máx.', `${fmt(res.maxDisp, 4)} mm`), kv('Wx / A do perfil', `${fmt(sp.W / 1000, 4)} cm³ / ${fmt(sp.A / 100, 4)} cm²`)),
          h('h3', { class: 'wsub' }, 'Reações de apoio'),
          h('table', { class: 'wtbl' }, h('tr', null, ['Nó', `Rx [${U.uF}]`, `Ry [${U.uF}]`, `Mz [${U.uM}]`].map((t) => h('th', null, t))),
            reacts.map((n) => h('tr', null, h('td', null, 'N' + n.id), h('td', { class: 'n' }, n.hasR[0] ? fmt(U.force(n.rx), 4) : '—'), h('td', { class: 'n' }, n.hasR[1] ? fmt(U.force(n.ry), 4) : '—'), h('td', { class: 'n' }, n.hasR[2] ? fmt(U.moment(n.mz), 4) : '—')))),
          h('h3', { class: 'wsub' }, 'Avisos e limites desta análise'),
          h('ul', { class: 'wlist' }, lines.map(([cl, t]) => h('li', { class: cl }, t)))),
        h('div', null,
          h('h3', { class: 'wsub' }, 'Diagramas'),
          diag('Momento fletor M', 'M'), diag('Esforço cortante V', 'V'), diag('Deformada (ampliada)', 'deform'),
          h('div', { class: 'wadds' },
            h('button', { onclick: () => { showView('free'); app.setMode('M'); app.setTab('res'); } }, 'Abrir no editor (diagramas grandes)'),
            h('button', { onclick: () => app.openReport() }, 'Memorial / PDF'),
            h('button', { onclick: () => app.saveFile() }, 'Salvar modelo')),
          h('h3', { class: 'wsub' }, 'Dados adotados'),
          h('dl', { class: 'wdl' },
            dl('Atividade', FT.wizTemplates[W.act].title), dl('Geometria', geoTxt),
            FT.wizTemplates[W.act].geo.includes('sups') ? dl('Apoios', FT.wizSups(W).map((q) => `${({ pin: 'articulado', roller: 'rolete', fix: 'engaste' })[q.t]} em x = ${fmt(U.len(q.x), 4)} ${U.uL}`).join(' · ')) : null,
            W.loads.some((l) => l.kind === 'point') ? dl('Forças concentradas', W.loads.filter((l) => l.kind === 'point').map((l) => `${fmt(U.force(l.v || 0), 4)} ${U.uF} ${dirTxt(l)} em x = ${fmt(U.len(l.x1), 4)} ${U.uL}`).join(' · ')) : null,
            dl('Perfil / material', `${W.chosen.name} · ${W.chosen.matName} (fy ${fmt(mat.fy, 4)} MPa)`),
            dl('Critérios', `FS ${fmt(c.FS, 3)} · τ/σ ${fmt(c.tauF, 3)} · flecha L/${fmt(c.deflN, 4)} · ${c.usePsi ? `ψ = ${fmt(c.psi, 3)}` : 'sem ψ'} · ${c.selfWeight ? 'com peso próprio' : 'sem peso próprio'}`),
            dl('Flambagem', `BTH-1 cat. ${c.bthCat} · γf ${fmt(c.gammaF, 3)} · Q ${fmt(c.Qloc, 3)} · BLF mín. ${fmt(c.blfMin, 3)}`)),
          alt.length ? [h('h3', { class: 'wsub' }, 'Alternativas que também atendem'),
            h('table', { class: 'wtbl' }, h('tr', null, ['Perfil', 'Material', 'Massa [kg]', 'Aproveit.', ''].map((t) => h('th', null, t))),
              alt.map((r) => h('tr', null, h('td', { class: 'nm' }, r.name), h('td', null, r.matName), h('td', { class: 'n' }, fmt(r.mass, 4)), cellU(r.utilAll),
                h('td', null, h('button', { class: 'small', onclick: () => { adopt(r); W.done[6] = true; W.done[7] = true; persist(); render(); } }, 'Trocar')))))] : null)));
    function kv(k, v) { return h('div', null, h('small', null, k), h('b', null, v)); }
  }

  /* ---------------- desenho alterado fora do assistente ---------------- */
  function staleBox() {
    return h('div', { class: 'wstale' },
      h('div', null, h('b', null, 'O desenho foi alterado na Modelagem livre.'), ' Ele não corresponde mais aos dados do assistente.'),
      h('div', { class: 'wadds' },
        h('button', { onclick: () => { W.act = 'free'; W.sig = null; staleBanner = false; W.done = { 1: true }; W.chosen = null; CMP = null; W.step = 2; persist(); render(); } }, 'Usar o desenho alterado (passa a ser modelo livre)'),
        h('button', { onclick: () => { staleBanner = false; W.sig = null; W.step = Math.min(W.step, 3); W.done[6] = false; W.done[7] = false; W.chosen = null; CMP = null; building = true; try { app.pushUndo(); app.load(FT.wizFinalModel(W, S.model)); } finally { building = false; } W.sig = sig(); persist(); render(); } }, 'Descartar alterações e regenerar do assistente')));
  }
  function checkStale() {
    if (!W.sig || sig() === W.sig) return;
    if (W.act === 'free') {
      if (W.done[6] || W.done[7]) { W.done[6] = false; W.done[7] = false; W.chosen = null; CMP = null; if (W.step > 5) W.step = 5; toast('O desenho foi alterado: refaça a comparação.'); }
      W.sig = null; persist();
    } else staleBanner = true;
  }

  /* ---------------- alternância de telas ---------------- */
  function showView(v) {
    view = v;
    document.querySelectorAll('#flow [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $('#wizard').hidden = v !== 'wizard';
    $('#freeView').hidden = v !== 'free';
    if (v === 'free') {
      requestAnimationFrame(() => { app.resize(); if (needFit) { app.fitView(); needFit = false; } });
    } else {
      if (W.act === 'free' || !W.act) { /* modelo livre: nada a regenerar */ }
      checkStale();
      render();
    }
  }
  document.querySelectorAll('#flow [data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

  /* ---------------- integração com abrir arquivo ---------------- */
  FT.onLoad = (m) => {
    if (building) return;
    needFit = true;
    if (m.wiz) { W = FT.wizNormalize(m.wiz); CMP = null; staleBanner = false; W.sig = sig(); persist(); if (view === 'wizard') render(); }
  };

  /* ---------------- início ---------------- */
  if (W.sig) W.sig = sig(); // confia no modelo restaurado
  window.addEventListener('resize', () => previews.forEach((f) => f()));
  new ResizeObserver(() => previews.forEach((f) => f())).observe($('#wscroll'));
  showView('wizard');
})();
