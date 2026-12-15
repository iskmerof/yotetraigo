import { EmailMessage } from 'cloudflare:email';
import { createMimeMessage } from 'mimetext';
// git-deploy-test: verifying Cloudflare Workers Builds git integration

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/leads' && request.method === 'POST') {
      return handleLeadSubmission(request, env);
    }

    if (url.pathname === '/api/referrers' && request.method === 'POST') {
      return handleReferrerSignup(request, env);
    }

    if (url.pathname === '/api/referral-events' && request.method === 'POST') {
      return handleReferralEvent(request, env);
    }

    // Static assets handled by Wrangler assets binding
    return new Response('Not Found', { status: 404 });
  },
};

async function handleLeadSubmission(request, env) {
  try {
    const data = await request.json();

    if (data.website) return jsonResponse({ success: true }); // honeypot: bots fill hidden fields, say nothing

    const { account_type, name, email, phone, city, company_name, industry } = data;
    const message = typeof data.message === 'string' ? data.message.slice(0, 2000) : data.message;
    const ref = cleanCode(data.ref);

    if (!name || !account_type || (!email && !phone)) {
      return jsonResponse({ error: 'name, account_type, and email or phone are required' }, 400);
    }

    const result = await env.DB.prepare(
      `INSERT INTO leads (account_type, name, email, phone, city, company_name, industry, message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(account_type, name, email || '', phone || null, city || null, company_name || null, industry || null, message || null)
      .run();

    // Tie the lead to its referrer. Never fail the lead if this part breaks.
    let referrer = null;
    if (ref) {
      try {
        referrer = await recordReferralEvent(env, ref, 'register', name, phone || email);
      } catch (err) {
        console.error('Referral attribution error:', err);
      }
    }

    // Send email notification
    await sendNotificationEmail(env, { account_type, name, email, phone, city, company_name, industry, message, ref, referrer });

    return jsonResponse({ success: true, id: result.meta.last_row_id });
  } catch (err) {
    console.error('Lead submission error:', err);
    return jsonResponse({ error: 'Failed to save lead' }, 500);
  }
}

async function sendNotificationEmail(env, lead) {
  try {
    const msg = createMimeMessage();
    msg.setSender({ name: 'YoTeTraigo', addr: 'no-reply@yotetraigo.com' });
    msg.setRecipient('matt@word.me');
    const isQuote = lead.account_type === 'quote';
    msg.setSubject(
      isQuote
        ? `New Quote Request (${lead.industry || 'item'}): ${lead.name}`
        : `New ${lead.account_type === 'business' ? 'Business' : 'Individual'} Lead: ${lead.name}`
    );

    const lines = [
      `New lead submitted on YoTeTraigo.com`,
      ``,
      `Type: ${isQuote ? `Quote request - ${lead.industry || 'item'}` : lead.account_type === 'business' ? 'Business / Commercial' : 'Individual'}`,
      `Name: ${lead.name}`,
      `WhatsApp: ${lead.phone || 'N/A'}`,
      `Email: ${lead.email || 'N/A'}`,
      `City: ${lead.city || 'N/A'}`,
    ];

    if (lead.account_type === 'business') {
      lines.push(`Company: ${lead.company_name || 'N/A'}`);
      lines.push(`Industry: ${lead.industry || 'N/A'}`);
      lines.push(`Message: ${lead.message || 'N/A'}`);
    }

    if (isQuote) {
      lines.push(``, `Details:`, lead.message || 'N/A');
    }

    if (lead.ref) {
      lines.push(``, `Referred by: ${lead.ref}${lead.referrer ? ` (${lead.referrer.name}, ${lead.referrer.whatsapp})` : ' (code not found)'}`);
    }

    msg.addMessage({ contentType: 'text/plain', data: lines.join('\n') });

    const email = new EmailMessage('no-reply@yotetraigo.com', 'matt@word.me', msg.asRaw());
    await env.EMAIL.send(email);
  } catch (err) {
    console.error('Email send error:', err);
  }
}

/* ---------- Referral program ($2.25 per package sent) ---------- */

const CODE_PATTERN = /^[A-Z]{1,10}-[A-Z0-9]{4}$/;
const EVENT_TYPES = ['visit', 'whatsapp', 'email', 'contact'];

let referralSchemaReady = false;
async function ensureReferralSchema(env) {
  if (referralSchemaReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS referrers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      whatsapp TEXT NOT NULL,
      email TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS referral_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT,
      contact TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_referral_events_code ON referral_events(code)'),
  ]);
  referralSchemaReady = true;
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '';
}

function cleanCode(value) {
  const code = cleanText(value, 20).toUpperCase();
  return CODE_PATTERN.test(code) ? code : '';
}

function makeCode(name) {
  const prefix = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/)[0]
    .replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 10) || 'YTT';
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
  const suffix = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => alphabet[b % alphabet.length]).join('');
  return `${prefix}-${suffix}`;
}

// Stores an event only for codes that exist; returns the referrer (or null).
async function recordReferralEvent(env, code, type, name, contact) {
  await ensureReferralSchema(env);
  const referrer = await env.DB.prepare('SELECT name, whatsapp FROM referrers WHERE code = ?').bind(code).first();
  if (!referrer) return null;
  await env.DB.prepare('INSERT INTO referral_events (code, type, name, contact) VALUES (?, ?, ?, ?)')
    .bind(code, type, cleanText(name, 80) || null, cleanText(contact, 120) || null)
    .run();
  return referrer;
}

async function handleReferrerSignup(request, env) {
  try {
    const data = await request.json();
    if (data.website) return jsonResponse({ error: 'invalid' }, 400); // honeypot field

    const name = cleanText(data.name, 80);
    const whatsapp = cleanText(data.whatsapp, 30).replace(/[^\d+]/g, '');
    const email = cleanText(data.email, 120);
    if (!name || whatsapp.replace(/\D/g, '').length < 7) {
      return jsonResponse({ error: 'name and a valid whatsapp number are required' }, 400);
    }

    await ensureReferralSchema(env);

    // Same person signing up again gets the same code back
    const existing = await env.DB.prepare('SELECT code FROM referrers WHERE whatsapp = ? AND lower(name) = lower(?)')
      .bind(whatsapp, name).first();
    if (existing) return jsonResponse({ success: true, code: existing.code });

    let code = '';
    for (let attempt = 0; attempt < 5 && !code; attempt++) {
      const candidate = makeCode(name);
      const result = await env.DB.prepare('INSERT OR IGNORE INTO referrers (code, name, whatsapp, email) VALUES (?, ?, ?, ?)')
        .bind(candidate, name, whatsapp, email || null).run();
      if (result.meta.changes === 1) code = candidate;
    }
    if (!code) throw new Error('could not allocate a referral code');

    await sendReferrerEmail(env, { code, name, whatsapp, email });
    return jsonResponse({ success: true, code });
  } catch (err) {
    console.error('Referrer signup error:', err);
    return jsonResponse({ error: 'Failed to create referral code' }, 500);
  }
}

async function handleReferralEvent(request, env) {
  try {
    const data = await request.json();
    const code = cleanCode(data.ref);
    if (!code || !EVENT_TYPES.includes(data.type)) return jsonResponse({ error: 'invalid event' }, 400);
    const referrer = await recordReferralEvent(env, code, data.type, data.name, data.contact);
    return jsonResponse({ success: Boolean(referrer) });
  } catch (err) {
    console.error('Referral event error:', err);
    return jsonResponse({ error: 'Failed to record event' }, 500);
  }
}

async function sendReferrerEmail(env, referrer) {
  try {
    const msg = createMimeMessage();
    msg.setSender({ name: 'YoTeTraigo', addr: 'no-reply@yotetraigo.com' });
    msg.setRecipient('matt@word.me');
    msg.setSubject(`New referrer: ${referrer.name} (${referrer.code})`);
    msg.addMessage({
      contentType: 'text/plain',
      data: [
        'New referral agent signed up on YoTeTraigo.com',
        '',
        `Code: ${referrer.code}`,
        `Name: ${referrer.name}`,
        `WhatsApp: ${referrer.whatsapp}`,
        `Email: ${referrer.email || 'N/A'}`,
        `Link: https://yotetraigo.com/referido?ref=${referrer.code}`,
      ].join('\n'),
    });
    await env.EMAIL.send(new EmailMessage('no-reply@yotetraigo.com', 'matt@word.me', msg.asRaw()));
  } catch (err) {
    console.error('Email send error:', err);
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
