// The effort-sharing demo. engine.js solves the game, this file only draws it.
window.mountDemo = el => {
  const fr = el.dataset.l === 'fr';
  const t = fr ? {
    target: 'Baisse visée en 2050', start: "Début de l'effort", budget: "Aide de l'État sur 25 ans",
    G: ' Md€', opt: "Partage calculé", base: 'Partage selon la richesse',
    cost: 'Coût total', region: "Baisse demandée à chaque région", pick: 'Touchez une région pour voir comment elle répond.',
    traits: { lumerie: 'dense, riche, chauffée au gaz', grisombre: 'froide, modeste, maisons mal isolées', soledane: 'ensoleillée, modeste, surtout électrique', hautecime: 'montagne, aisée, au fioul', ormelie: 'rurale, grandes maisons anciennes', marelune: 'côte douce, logements récents' },
    lev: ['isolation', 'chauffage', 'thermostat'], levT: n => `${n}, réponse au partage calculé`, levY: 'part du levier utilisée',
    say: (a, b, same) => same ? "Ici, les deux partages coûtent presque la même chose." : `Même cap, même aide : le partage calculé coûte ${a} de moins, et on a un peu moins froid (confort préservé à ${b[0]}, contre ${b[1]}).`,
    check: (r, ms) => `Résolu dans cette page en ${ms} ms. Écart maximal aux conditions KKT : ${r}.`, dec: ',', reset: 'Remettre au départ',
  } : {
    target: 'Cut targeted for 2050', start: 'Start of the effort', budget: 'State support over 25 years',
    G: ' bn€', opt: 'Computed split', base: 'Split by wealth',
    cost: 'Total cost', region: 'Cut asked of each region', pick: 'Tap a region to see how it responds.',
    traits: { lumerie: 'dense, rich, heated with gas', grisombre: 'cold, modest, badly insulated houses', soledane: 'sunny, modest, mostly electric', hautecime: 'mountains, well-off, on fuel oil', ormelie: 'rural, large old houses', marelune: 'mild coast, recent homes' },
    lev: ['insulation', 'heating', 'thermostat'], levT: n => `${n}, response to the computed split`, levY: 'share of the lever used',
    say: (a, b, same) => same ? 'Here, both splits cost almost the same.' : `Same target, same support: the computed split costs ${a} less, and people are slightly less cold (comfort kept at ${b[0]}, against ${b[1]}).`,
    check: (r, ms) => `Solved in this page in ${ms} ms. Largest gap to the KKT conditions: ${r}.`, dec: '.', reset: 'Back to the start',
  };
  const id = k => `${el.dataset.l}-${k}`;
  const num = (v, d = 0) => v.toFixed(d).replace('.', t.dec), pct = (v, d = 0) => num(v * 100, d) + (fr ? '\u00a0%' : '%');
  const first = { target: 80, start: 2025, budget: 40 };
  const p = { ...first };
  let sel = 'grisombre', last;
  el.innerHTML = `
<div class="knobs">
<label for="${id('target')}"><span>${t.target}</span><output></output><input type="range" id="${id('target')}" name="target" min="55" max="85" step="5"></label>
<label for="${id('start')}"><span>${t.start}</span><output></output><input type="range" id="${id('start')}" name="start" min="2025" max="2040" step="5"></label>
<label for="${id('budget')}"><span>${t.budget}</span><output></output><input type="range" id="${id('budget')}" name="budget" min="0" max="70" step="10"></label>
</div>
<div class="costs"><h3>${t.cost}</h3><div class="bar pen-bar"><i></i><span></span></div><div class="bar pencil-bar"><i></i><span></span></div><p class="say" aria-live="polite"></p></div>
<h3>${t.region}</h3><p class="hint">${t.pick}</p>
<div class="regions"></div>
<div class="levers"><h3></h3><svg role="img"></svg></div>
<p class="check"></p>`;
  const $ = s => el.querySelector(s);
  const list = $('.regions');
  list.innerHTML = Partage.regions.map(r => `<button type="button" data-r="${r.id}"><b>${r.name}</b><small>${t.traits[r.id]}</small><span class="track"><i class="pencil"></i><i class="ink"></i></span><span class="val"></span></button>`).join('');
  const levers = () => {
    const r = last.optimum.regions.find(x => x.id === sel), box = $('.levers'), svg = $('.levers svg');
    $('.levers h3').textContent = t.levT(r.name);
    const W = Math.max(280, box.clientWidth), H = 220, L = 52, R = 92, T = 14, B = 30, ys = last.years;
    const x = i => L + (W - L - R) * i / 5, y = v => T + (H - T - B) * (1 - v);
    const s = [r.insulation, r.heating, r.sobriety], dash = ['', '7 5', '2 5'];
    let g = [0, .5, 1].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 8}" y="${y(v) + 5}" text-anchor="end">${pct(v)}</text>`).join('');
    g += [0, ...(W < 420 ? [] : [1, 2, 3, 4]), 5].map(i => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i ? (i === 5 ? 'end' : 'middle') : 'start'}">${ys[i]}</text>`).join('');
    // End labels pushed apart so they never overlap.
    const lab = s.map((a, i) => ({ i, y: y(a[5]) })).sort((a, b) => a.y - b.y);
    for (let k = 1; k < 3; k++) lab[k].y = Math.max(lab[k].y, lab[k - 1].y + 19);
    const over = lab[2].y - (H - B + 4); if (over > 0) for (let k = 2, lim = H - B + 4; k >= 0; k--) { lab[k].y = Math.min(lab[k].y, lim); lim = lab[k].y - 19; }
    s.forEach((a, i) => { g += `<path d="M${a.map((v, j) => `${x(j).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}" class="line" stroke-dasharray="${dash[i]}"/>`; });
    lab.forEach(l => { g += `<text x="${W - R + 8}" y="${l.y + 5}" class="lab">${t.lev[l.i]}</text>`; });
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
    svg.setAttribute('aria-label', `${t.levT(r.name)}. ${t.levY}, 2050: ${t.lev.map((n, i) => `${n} ${pct(s[i][5])}`).join(', ')}.`);
    svg.innerHTML = g;
  };
  const draw = () => {
    const t0 = performance.now();
    last = Partage.solve({ target: p.target / 100, start: p.start, budget: p.budget });
    const ms = performance.now() - t0, a = last.optimum, b = last.baseline;
    el.querySelectorAll('.knobs input').forEach(i => { i.value = p[i.name]; const o = i.previousElementSibling, v = p[i.name]; o.textContent = i.name === 'target' ? pct(-v / 100).replace('-', '−') : i.name === 'start' ? v : v + t.G; i.setAttribute('aria-valuetext', o.textContent); });
    const max = Math.max(a.cost, b.cost) * 1.0;
    [['.pen-bar', a, t.opt], ['.pencil-bar', b, t.base]].forEach(([q, s, n]) => { $(q + ' i').style.width = 100 * s.cost / max + '%'; $(q + ' span').textContent = `${n}${fr ? '\u00a0' : ''}: ${num(s.cost)}${t.G}`; });
    $('.say').textContent = t.say(num(b.cost - a.cost) + t.G, [pct(a.service, 1), pct(b.service, 1)], b.cost - a.cost < 1 || a.service <= b.service);
    last.optimum.regions.forEach((r, i) => {
      const btn = list.children[i], c = b.cuts[i];
      btn.querySelector('.ink').style.left = 100 * r.cut + '%'; btn.querySelector('.pencil').style.left = 100 * c + '%';
      btn.querySelector('.val').innerHTML = `<b>${pct(-r.cut).replace('-', '−')}</b> <span>${pct(-c).replace('-', '−')}</span>`;
      btn.setAttribute('aria-pressed', r.id === sel);
      btn.setAttribute('aria-label', `${r.name}, ${t.traits[r.id]}. ${t.opt}: ${pct(-r.cut)}. ${t.base}: ${pct(-c)}.`);
    });
    const k = Math.max(...['stationarity', 'feasibility', 'complementarity', 'dualSign'].map(q => a.kkt[q])), e = Math.ceil(Math.log10(Math.max(k, 1e-15)));
    $('.check').innerHTML = t.check(`moins de 10<sup>${e}</sup>`.replace('moins de', fr ? 'moins de' : 'under'), num(Math.max(ms, .1), 1));
    levers();
  };
  el.querySelectorAll('.knobs input').forEach(i => i.addEventListener('input', () => { p[i.name] = +i.value; draw(); }));
  list.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { sel = b.dataset.r; draw(); } });
  Partage.solve({});
  draw();
  new ResizeObserver(() => levers()).observe($('.levers'));
};
