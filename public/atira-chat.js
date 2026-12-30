// Self-contained click-to-chat link. No cookies, trackers or network requests on page load.
(function () {
  const script = document.currentScript;
  if (!script || !script.dataset.atira) return;
  let config;
  try {
    config = JSON.parse(decodeURIComponent(script.dataset.atira));
  } catch {
    return;
  }
  if (
    !config ||
    !/^\d{7,15}$/.test(config.phone) ||
    !/^#[0-9a-f]{6}$/i.test(config.color) ||
    !Array.isArray(config.rules)
  )
    return;
  function mount() {
    if (document.getElementById('atira-chat-link')) return;
    const el = document.createElement('a');
    el.id = 'atira-chat-link';
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    el.referrerPolicy = 'no-referrer';
    el.textContent = String(config.label || 'Chat on WhatsApp').slice(0, 50);
    const rgb = config.color
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const dark = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 0.179;
    Object.assign(el.style, {
      position: 'fixed',
      bottom: 'calc(20px + env(safe-area-inset-bottom))',
      [config.side === 'left' ? 'left' : 'right']: '20px',
      zIndex: '2147483000',
      display: 'inline-block',
      maxWidth: 'calc(100vw - 40px)',
      boxSizing: 'border-box',
      overflowWrap: 'anywhere',
      padding: '14px 20px',
      borderRadius: '30px',
      font: '600 15px/20px system-ui,sans-serif',
      textDecoration: 'none',
      color: dark ? '#000' : '#fff',
      backgroundColor: config.color,
      boxShadow: '0 4px 20px #0003',
    });
    function update() {
      const rule = config.rules
        .filter(
          (r) =>
            r &&
            /^\/[a-z0-9/_-]{0,90}$/i.test(r.path) &&
            (location.pathname === r.path ||
              location.pathname.startsWith(r.path + '/'))
        )
        .sort((a, b) => b.path.length - a.path.length)[0];
      const url = new URL('https://wa.me/' + config.phone);
      // Only the page label explicitly configured by the merchant can enter the draft.
      const message = String(rule?.message || config.message || '')
        .trim()
        .slice(0, 180);
      if (message) url.searchParams.set('text', message);
      el.href = url.href;
    }
    update();
    el.addEventListener('click', update);
    el.addEventListener('pointerdown', update);
    document.body.appendChild(el);
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})();
