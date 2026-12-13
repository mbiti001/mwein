// Draws the authenticator setup QR code in the browser from the page's own otpauth link,
// so the private setup key is never sent to another service. Uses qrcode.js (MIT, Kazuhiko Arase).
(() => {
  const box = document.querySelector('[data-otpauth]');
  if (!box || typeof qrcode !== 'function') return;
  const qr = qrcode(0, 'M');
  qr.addData(box.dataset.otpauth);
  qr.make();
  const count = qr.getModuleCount(), margin = 4, size = count + margin * 2;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('width', '240');
  svg.setAttribute('height', '240');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code for setting up your authenticator app');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', size); bg.setAttribute('height', size); bg.setAttribute('fill', '#fff');
  let d = '';
  for (let r = 0; r < count; r += 1) for (let c = 0; c < count; c += 1) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d); path.setAttribute('fill', '#000');
  svg.append(bg, path);
  box.replaceChildren(svg);
  box.hidden = false;
})();
