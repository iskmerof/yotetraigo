/* GA4: send a `whatsapp_click` event for every click on a WhatsApp link (wa.me).
   Mark `whatsapp_click` as a key event in GA4 (Admin > Events) to count it as a conversion.
   Loaded with <script src="/wa-track.js" defer></script> right after the gtag snippet. */
(function () {
  var SELECTOR = 'a[href*="wa.me/"], a[href*="api.whatsapp.com/"], a[href*="whatsapp.com/send"]';

  function placement(a) {
    if (a.getAttribute('data-wa-placement')) return a.getAttribute('data-wa-placement');
    try {
      if (window.getComputedStyle(a).position === 'fixed') return 'float';
    } catch (err) {}
    if (a.closest('footer')) return 'footer';
    if (a.closest('header, nav')) return 'nav';
    return 'content';
  }

  /* Referral attribution: ?ref=CODE is remembered in this browser (the first referrer keeps the client)
     and added to every later WhatsApp message and email. */
  var REF_PATTERN = /^[A-Z]{1,10}-[A-Z0-9]{4}$/;
  function storedRef() {
    var fromUrl = (new URLSearchParams(location.search).get('ref') || '').toUpperCase();
    try {
      var saved = localStorage.getItem('ytt_ref');
      if (saved && REF_PATTERN.test(saved)) return saved;
      if (REF_PATTERN.test(fromUrl)) localStorage.setItem('ytt_ref', fromUrl);
    } catch (err) {}
    return REF_PATTERN.test(fromUrl) ? fromUrl : '';
  }
  var ref = storedRef();
  window.yttRef = ref;

  function logRef(type) {
    try {
      fetch('/api/referral-events', {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: ref, type: type })
      }).catch(function () {});
    } catch (err) {}
  }

  // add "Ref: CODE" to a WhatsApp message or email before the link opens
  function tag(a, param, fallback) {
    var url = new URL(a.href);
    var value = url.searchParams.get(param) || fallback;
    if (value.indexOf(ref) !== -1 || (url.searchParams.get('body') || '').indexOf(ref) !== -1) return;
    var parts = [param + '=' + encodeURIComponent(value + ' (Ref: ' + ref + ')')];
    url.searchParams.forEach(function (v, k) { if (k !== param) parts.push(k + '=' + encodeURIComponent(v)); });
    a.href = a.href.split('?')[0] + '?' + parts.join('&');
  }

  function track(e) {
    if (!e.target || !e.target.closest) return;
    // agents sharing their own link are not customer conversions: leave those links alone
    if (e.target.closest('a[data-wa-share]')) return;
    var mail = e.target.closest('a[href^="mailto:"]');
    if (mail && ref) { tag(mail, 'subject', 'Consulta YoTeTraigo'); logRef('email'); return; }

    var a = e.target.closest(SELECTOR);
    if (!a) return;
    if (ref) { tag(a, 'text', 'Hola!'); logRef('whatsapp'); }
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', 'whatsapp_click', {
      link_url: a.href,
      link_text: ((a.textContent || '').replace(/\s+/g, ' ').trim() || 'icon').slice(0, 60),
      placement: placement(a),
      page_path: location.pathname,
      transport_type: 'beacon'
    });
  }

  // capture phase so it fires even if another handler stops propagation; auxclick = middle-click
  document.addEventListener('click', track, true);
  document.addEventListener('auxclick', function (e) { if (e.button === 1) track(e); }, true);
})();
