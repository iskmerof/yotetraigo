/* Quote request forms: <form data-quote-form data-category="scooters"> ... </form>
   Posts to /api/leads as account_type "quote". Extra fields carry data-label and are added to the message. */
(function () {
  document.querySelectorAll('form[data-quote-form]').forEach(function (form) {
    var error = form.querySelector('[data-quote-error]');
    var button = form.querySelector('button[type="submit"]');
    var idle = button.textContent;
    var done = document.getElementById(form.getAttribute('data-done'));

    function fail(text) {
      error.textContent = text; error.hidden = false;
      button.disabled = false; button.textContent = idle;
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      error.hidden = true;
      var d = Object.fromEntries(new FormData(form));
      var name = (d.name || '').trim(), phone = (d.phone || '').trim(), email = (d.email || '').trim();
      if (!name || (!phone && !email)) return fail('Escribe tu nombre y tu WhatsApp o correo para poder responderte.');

      var lines = [];
      form.querySelectorAll('[data-label]').forEach(function (field) {
        var v = (field.value || '').trim();
        if (v) lines.push(field.getAttribute('data-label') + ': ' + v);
      });
      var category = form.getAttribute('data-category');
      button.disabled = true; button.textContent = 'Enviando...';

      fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_type: 'quote', industry: category, name: name, phone: phone, email: email,
          city: (d.city || '').trim(), message: lines.join('\n'), website: d.website || '', ref: window.yttRef || ''
        })
      }).then(function (res) {
        if (!res.ok) throw new Error('server');
        if (typeof gtag === 'function') gtag('event', 'generate_lead', { content_name: 'quote_' + category });
        if (typeof fbq === 'function') fbq('track', 'Lead', { content_name: 'quote_' + category });
        form.hidden = true;
        done.hidden = false;
        done.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }).catch(function () {
        fail('No pudimos enviar tu solicitud. Escribenos por WhatsApp al +1 347 529 5991 y te cotizamos directo.');
      });
    });
  });
})();
