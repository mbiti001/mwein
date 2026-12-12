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
  /* 6. "Six kinds of care" slideshow: swipe or scroll, arrows, dots and gentle auto-play.
     Auto-play stops for reduced motion, on hover, focus or touch, and with the pause button. */
  for (const track of document.querySelectorAll('[data-slides]')) {
    const slides = [...track.children];
    if (slides.length < 2) continue;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const region = track.parentElement;
    region.setAttribute('role', 'region');
    region.setAttribute('aria-roledescription', 'carousel');
    track.classList.add('is-slides');
    track.setAttribute('tabindex', '0');
    slides.forEach((s, i) => { s.setAttribute('aria-roledescription', 'slide'); s.setAttribute('aria-label', `${i + 1} of ${slides.length}`); });
    const bar = document.createElement('div');
    bar.className = 'slide-controls';
    const mk = (label, cls, text) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.setAttribute('aria-label', label); b.textContent = text; return b; };
    const prev = mk('Previous service', 'slide-arrow', '\u2190');
    const next = mk('Next service', 'slide-arrow', '\u2192');
    const pause = mk('Pause the slideshow', 'slide-pause', 'Pause');
    const dots = document.createElement('div');
    dots.className = 'slide-dots';
    const dotButtons = slides.map((s, i) => { const d = mk(`Show service ${i + 1}: ${s.querySelector('h3').textContent}`, 'slide-dot', ''); d.addEventListener('click', () => { stop(true); go(i); }); dots.append(d); return d; });
    bar.append(prev, dots, next, pause);
    track.after(bar);
    let current = 0, timer = null, userPaused = reduce.matches;
    const go = i => {
      current = (i + slides.length) % slides.length;
      const left = slides[current].offsetLeft - slides[0].offsetLeft;
      track.scrollTo({left, behavior: reduce.matches ? 'auto' : 'smooth'});
    };
    const atEnd = () => track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
    const step = () => go(atEnd() ? 0 : current + 1);
    const start = () => { if (userPaused || timer || document.hidden) return; timer = setInterval(step, 5000); };
    const stop = byUser => { clearInterval(timer); timer = null; if (byUser) { userPaused = true; sync(); } };
    const sync = () => { pause.textContent = userPaused ? 'Play' : 'Pause'; pause.setAttribute('aria-label', userPaused ? 'Play the slideshow' : 'Pause the slideshow'); pause.setAttribute('aria-pressed', String(userPaused)); };
    const base = () => slides[0].offsetLeft;
    let raf = 0;
    const track_ = () => {
      raf = 0;
      const x = track.scrollLeft;
      let best = 0;
      slides.forEach((s, i) => { if (Math.abs(s.offsetLeft - base() - x) < Math.abs(slides[best].offsetLeft - base() - x)) best = i; });
      current = best;
      const active = atEnd() && x > 4 ? slides.length - 1 : current;
      dotButtons.forEach((d, i) => d.setAttribute('aria-current', String(i === active)));
    };
    track.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(track_); }, {passive: true});
    prev.addEventListener('click', () => { stop(true); go(current - 1); });
    next.addEventListener('click', () => { stop(true); go(atEnd() ? 0 : current + 1); });
    pause.addEventListener('click', () => { userPaused = !userPaused; sync(); if (userPaused) stop(); else start(); });
    track.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); stop(true); go(current + (e.key === 'ArrowRight' ? 1 : -1)); } });
    for (const ev of ['mouseenter', 'focusin']) region.addEventListener(ev, () => stop());
    for (const ev of ['mouseleave', 'focusout']) region.addEventListener(ev, () => { if (!region.contains(document.activeElement)) start(); });
    track.addEventListener('pointerdown', () => stop(true), {passive: true});
    track.addEventListener('touchstart', () => stop(true), {passive: true});
    document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
    reduce.addEventListener?.('change', () => { if (reduce.matches) { userPaused = true; stop(); sync(); } });
    track_();
    sync();
    start();
  }
})();
