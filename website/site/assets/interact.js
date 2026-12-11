/* Interactive helpers: live open status, care finder, WhatsApp visit request and FAQ search.
   Every feature enhances content that already works without JavaScript. */
(() => {
  const WHATSAPP = 'https://wa.me/254707711888';

  /* 1. Live open status and today's clinics, in clinic time (Africa/Nairobi). */
  const statusBoxes = document.querySelectorAll('[data-open-status]');
  if (statusBoxes.length) {
    const dayName = new Intl.DateTimeFormat('en-GB', {timeZone: 'Africa/Nairobi', weekday: 'long'});
    const swahili = {Monday: 'Jumatatu', Tuesday: 'Jumanne', Wednesday: 'Jumatano', Thursday: 'Alhamisi', Friday: 'Ijumaa', Saturday: 'Jumamosi', Sunday: 'Jumapili'};
    const order = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const render = () => {
      const today = dayName.format(new Date());
      const untilMonday = (7 - order.indexOf(today)) % 7;
      const clinics = ['Antenatal care', 'Ultrasound'];
      if (untilMonday === 0) clinics.push('Vaccinations');
      const next = untilMonday === 0 ? '' : untilMonday === 1 ? 'Next vaccinations: tomorrow (Monday).' : `Next vaccinations: Monday, in ${untilMonday} days.`;
      for (const box of statusBoxes) {
        box.querySelector('[data-open-day]').textContent = ` ${swahili[today]} · ${today}. `;
        box.querySelector('[data-open-clinics]').textContent = `Today: ${clinics.join(', ').toLowerCase().replace(/^./, c => c.toUpperCase())}.`;
        box.querySelector('[data-open-next]').textContent = next ? ' ' + next : '';
        box.hidden = false;
      }
    };
    render();
    setInterval(render, 300000);
  }

  /* 2. "What do you need?" finder: one panel at a time, chosen with toggle buttons. */
  for (const finder of document.querySelectorAll('[data-finder]')) {
    const buttons = [...finder.querySelectorAll('[data-finder-choice]')];
    const panels = [...finder.querySelectorAll('[data-finder-panel]')];
    const show = id => {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.finderChoice === id));
      for (const p of panels) p.hidden = p.id !== id;
    };
    for (const b of buttons) b.addEventListener('click', () => {
      show(b.dataset.finderChoice);
      const panel = finder.querySelector('#' + b.dataset.finderChoice);
      if (panel && window.matchMedia('(max-width: 760px)').matches) panel.scrollIntoView({behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest'});
    });
    finder.querySelector('[data-finder-choices]').hidden = false;
    finder.classList.add('is-interactive');
    show(buttons[0].dataset.finderChoice);
  }

  /* 4. WhatsApp visit request: builds the message and opens WhatsApp. Nothing is stored. */
  for (const form of document.querySelectorAll('[data-whatsapp-form]')) {
    const need = form.querySelector('[name="need"]');
    const preset = new URLSearchParams(location.search).get('need');
    if (preset && [...need.options].some(o => o.value === preset)) need.value = preset;
    form.hidden = false;
    form.addEventListener('submit', event => {
      event.preventDefault();
      const name = form.querySelector('[name="name"]');
      const error = form.querySelector('[data-form-error]');
      if (!name.value.trim()) {
        error.textContent = 'Please add your name so our team knows who is writing.';
        name.setAttribute('aria-invalid', 'true');
        name.focus();
        return;
      }
      name.removeAttribute('aria-invalid');
      error.textContent = '';
      const value = field => form.querySelector(`[name="${field}"]`).value.trim();
      const lines = [
        `Hello Mwein, my name is ${value('name')}.`,
        `I would like to visit for: ${value('need')}.`,
        `When: ${value('day')}, ${value('time').toLowerCase()}.`
      ];
      if (value('note')) lines.push(`Note: ${value('note')}`);
      lines.push('(Sent from mweinmedical.co.ke)');
      window.location.href = `${WHATSAPP}?text=${encodeURIComponent(lines.join('\n'))}`;
    });
  }

  /* 5. FAQ search, with a few Swahili and everyday words mapped to the answers' wording. */
  const search = document.querySelector('[data-faq-search]');
  if (search) {
    const input = search.querySelector('input');
    const count = search.querySelector('[data-faq-count]');
    const items = [...document.querySelectorAll('.faq-list details')];
    const synonyms = {
      mimba: 'pregnan', pregnant: 'pregnan', anc: 'antenatal', chanjo: 'vaccin', vaccine: 'vaccin', jab: 'vaccin',
      dawa: 'medicine', refill: 'refill', pesa: 'pay', mpesa: 'm-pesa', lipa: 'pay', cash: 'pay', money: 'pay',
      bima: 'cover', insurance: 'cover', nhif: 'sha', saa: 'open', hours: 'open', time: 'open', emergency: 'urgent',
      haraka: 'urgent', map: 'where', location: 'where', directions: 'where', appointment: 'appointment', booking: 'appointment'
    };
    const text = items.map(d => d.textContent.toLowerCase());
    const run = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean).map(w => synonyms[w] || w.replace(/s$/, ''));
      let shown = 0;
      items.forEach((d, i) => {
        const match = words.every(w => text[i].includes(w));
        d.hidden = !match;
        if (match) shown++;
        if (words.length) d.open = match; else d.open = false;
      });
      count.textContent = !words.length ? '' : shown ? `${shown} matching ${shown === 1 ? 'answer' : 'answers'}.` : 'No answer matches yet. Try another word, or send us a question below.';
      search.querySelector('[data-faq-empty]').hidden = !(words.length && !shown);
    };
    input.addEventListener('input', run);
    search.hidden = false;
  }
})();
