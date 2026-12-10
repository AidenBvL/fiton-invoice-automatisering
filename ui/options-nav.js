/* Settings: one section at a time, chosen in the sidebar and kept in the
   address (#expected, #carriers, …), so a link from the panel lands on the
   right one. The save bar belongs to the settings options.js saves; the
   rates sections have their own save buttons. */

(function () {
  'use strict';

  const PAGES = ['general', 'expected', 'carriers', 'creditors', 'learned', 'codes', 'dashboard', 'gemini', 'updates', 'advanced'];
  const WITH_SAVEBAR = ['general', 'dashboard', 'updates', 'advanced'];

  function show(page) {
    if (!PAGES.includes(page)) page = 'general';
    document.querySelectorAll('section.page').forEach(s => s.classList.toggle('is-active', s.dataset.page === page));
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('is-active', a.dataset.page === page));
    document.getElementById('savebar').classList.toggle('is-shown', WITH_SAVEBAR.includes(page));
    window.scrollTo({ top: 0 });
  }

  const fromHash = () => (location.hash || '').replace(/^#/, '').split('?')[0];
  window.addEventListener('hashchange', () => show(fromHash()));
  show(fromHash());
})();
