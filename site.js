// Three small things: the ink, the views (single-file version only), and the EDF demo.
{
  const root = document.documentElement;
  const keep = (k, v) => { try { v === undefined || localStorage.setItem(k, v); return localStorage.getItem(k); } catch { return null; } };
  const setInk = k => {
    root.dataset.ink = k;
    document.querySelectorAll('.inks button').forEach(b => b.setAttribute('aria-pressed', b.dataset.ink === k));
    dispatchEvent(new Event('ink'));
  };
  document.querySelectorAll('.inks button').forEach(b => b.addEventListener('click', () => { setInk(b.dataset.ink); keep('ink', b.dataset.ink); }));
  const saved = keep('ink');
  if (['blue', 'black', 'green', 'red'].includes(saved)) setInk(saved);

  const views = [...document.querySelectorAll('[data-view]')];
  const mount = el => { const d = el && el.querySelector('.demo:not([data-on])'); if (d && window.mountDemo) { d.dataset.on = 1; window.mountDemo(d); } };
  if (views.length) {
    const show = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const start = (navigator.language || '').toLowerCase().startsWith('fr') ? 'fr-home' : 'en-home';
      const v = views.find(x => x.dataset.view === id) || views.find(x => x.dataset.view === start);
      views.forEach(x => { x.hidden = x !== v; });
      root.lang = v.lang;
      mount(v);
      scrollTo(0, 0);
    };
    addEventListener('hashchange', show);
    show();
  } else mount(document);
}
