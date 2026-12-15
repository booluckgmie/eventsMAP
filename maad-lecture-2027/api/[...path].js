// Single serverless entry point for every /api/* route (Vercel, Node runtime).
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const QRCode = require('qrcode');
const { FEES, WORKSHOP_CAP, publicEvent } = require('./_config');

const env = process.env;
let _sb;
const sb = () => (_sb ||= createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }));

// ───────────────────────── helpers ─────────────────────────
const send = (res, code, body) => res.status(code).json(body);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (v, max = 255) => String(v ?? '').trim().slice(0, max);
const siteUrl = () => (env.SITE_URL || '').replace(/\/$/, '');
const money = n => 'RM ' + Number(n).toFixed(2);
const PKG_LABEL = { LECTURE: 'Lecture', LECTURE_WORKSHOP: 'Lecture + Workshop' };

function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function isAdmin(req) {
  if (!env.ADMIN_KEY) return false;
  const q = new URL(req.url, 'http://x').searchParams.get('key');
  return safeEqual(req.headers['x-admin-key'] || q, env.ADMIN_KEY);
}
function statusOf(r) {
  if (r.paid) return 'PAID';
  if (r.payment_method === 'MANUAL_RECEIPT') return r.receipt_status === 'REJECTED' ? 'REJECTED' : 'PENDING';
  return 'AWAITING_PAYMENT';
}
const newId = () => 'MAAD27-' + crypto.randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6).padEnd(6, '7');

// ───────────────────────── email (Resend) ─────────────────────────
async function sendMail({ to, subject, html, attachments }) {
  if (!env.RESEND_API_KEY) return { skipped: true };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EVENT_FROM_EMAIL, to: [to], subject, html, attachments }),
  });
  if (!r.ok) console.error('Resend error', r.status, await r.text());
  return { ok: r.ok };
}
const shell = body => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#2a2127">
  <div style="background:#5a2239;color:#fff;padding:18px 22px;border-radius:14px 14px 0 0"><b style="font-size:22px;letter-spacing:.02em">MAAD</b>
  <span style="margin-left:10px;font-size:12px;letter-spacing:.05em;text-transform:uppercase">Lecture Series / 2027</span></div>
  <div style="border:1px solid #e3cfd0;border-top:0;padding:22px;border-radius:0 0 14px 14px">${body}
  <p style="font-size:12px;color:#6f5f66;margin-top:22px">Under the Prostheses: Fixed and Removable · Saturday, 9 January 2027 · Wisma MDA, Petaling Jaya</p></div></div>`;

async function sendTickets(regId) {
  const { data: reg } = await sb().from('registrations').select('*, attendees(*)').eq('id', regId).single();
  if (!reg) return;
  for (const a of reg.attendees) await sendTicketEmail(reg, a);
}
async function sendTicketEmail(reg, a) {
  const png = await QRCode.toBuffer(a.qr_hash, { width: 320, margin: 1 });
  const html = shell(`<h2 style="color:#5a2239;margin-top:0">You're registered</h2>
    <p>Dear ${esc(a.title)} ${esc(a.full_name)},</p>
    <p>Your registration is confirmed. Please show this QR code at the registration desk on <b>9 January 2027</b> (9.00 am).</p>
    <p><img src="cid:ticket-qr" width="200" height="200" alt="Ticket QR"></p>
    <table style="font-size:14px"><tr><td style="color:#6f5f66;padding-right:12px">Reference</td><td><b>${esc(reg.id)}</b></td></tr>
    <tr><td style="color:#6f5f66">Package</td><td>${esc(PKG_LABEL[reg.package_type])}</td></tr>
    <tr><td style="color:#6f5f66">Amount</td><td>${money(reg.total_amount)}</td></tr></table>
    <p style="font-size:13px;color:#6f5f66">Registrations are non-transferable and non-refundable.</p>`);
  return sendMail({
    to: a.email, subject: `MAAD Lecture Series 2027 — your ticket (${reg.id})`, html,
    attachments: [{ filename: 'ticket-qr.png', content: png.toString('base64'), content_id: 'ticket-qr' }],
  });
}

// ───────────────────────── Billplz ─────────────────────────
const billplzBase = () => (env.BILLPLZ_BASE || 'https://www.billplz.com/api/v3').replace(/\/$/, '');
const billplzAuth = () => 'Basic ' + Buffer.from((env.BILLPLZ_API_KEY || '') + ':').toString('base64');

async function createBill(reg, att) {
  if (!env.BILLPLZ_API_KEY || !env.BILLPLZ_COLLECTION_ID) throw new Error('BILLPLZ_NOT_CONFIGURED');
  const body = new URLSearchParams({
    collection_id: env.BILLPLZ_COLLECTION_ID,
    email: att.email, name: att.full_name.slice(0, 255),
    amount: String(Math.round(reg.total_amount * 100)),
    description: `MAAD Lecture Series 2027 — ${PKG_LABEL[reg.package_type]}`.slice(0, 200),
    callback_url: siteUrl() + '/api/billplz/callback',
    redirect_url: siteUrl() + '/?ref=' + reg.id,
    reference_1_label: 'Ref', reference_1: reg.id,
  });
  if (att.phone_mobile) body.set('mobile', att.phone_mobile.replace(/[^\d+]/g, ''));
  const r = await fetch(billplzBase() + '/bills', { method: 'POST', headers: { Authorization: billplzAuth() }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error('BILLPLZ_ERROR ' + JSON.stringify(j).slice(0, 200));
  return { id: j.id, url: j.url };
}

function verifyBillplzSignature(p) {
  const key = env.BILLPLZ_XSIGNATURE_KEY;
  if (!key || !p.x_signature) return false;
  const str = Object.keys(p).filter(k => k !== 'x_signature').sort().map(k => k + p[k]).join('|');
  const sig = crypto.createHmac('sha256', key).update(str).digest('hex');
  return safeEqual(sig, p.x_signature);
}

// Marks paid exactly once; returns true if this call changed it.
async function markPaid(regId) {
  const { data } = await sb().from('registrations')
    .update({ paid: true, paid_at: new Date().toISOString() })
    .eq('id', regId).eq('paid', false).select('id');
  return !!(data && data.length);
}

// ───────────────────────── route handlers ─────────────────────────
async function getEvent(req, res) {
  let seatsLeft = null;
  try {
    const { data } = await sb().rpc('workshop_seats_taken');
    if (typeof data === 'number') seatsLeft = Math.max(0, WORKSHOP_CAP - data);
  } catch (e) { /* leave null */ }
  send(res, 200, { ...publicEvent(), seatsLeft });
}

async function register(req, res) {
  const b = req.body || {};
  const p = b.primary || {};
  const errors = [];

  const fee = FEES[b.category];
  if (!fee) errors.push('Invalid registration category.');
  if (!['LECTURE', 'LECTURE_WORKSHOP'].includes(b.packageType)) errors.push('Invalid package.');
  if (!['MAAD_MEMBER', 'NON_MEMBER'].includes(b.membership)) errors.push('Invalid membership.');
  const amount = fee && fee[b.packageType] && fee[b.packageType][b.membership];
  if (fee && amount === undefined) errors.push('This category requires MAAD membership.');
  if (!['BILLPLZ', 'MANUAL_RECEIPT'].includes(b.paymentMethod)) errors.push('Invalid payment method.');

  const att = {
    is_primary: true,
    title: clean(p.title, 20),
    full_name: clean(p.fullName).toUpperCase(),
    email: clean(p.email).toLowerCase(),
    phone_mobile: clean(p.phoneMobile, 30),
    phone_office: clean(p.phoneOffice, 30) || null,
    institution: clean(p.institution) || null,
    address_practice: clean(p.addressPractice, 500),
    mdc_no: clean(p.mdcNo, 40) || null,
    food_preference: p.foodPreference === 'Vegetarian' ? 'Vegetarian' : 'Non-vegetarian',
    qr_hash: crypto.randomBytes(16).toString('hex'),
  };
  if (!att.full_name) errors.push('Full name is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(att.email)) errors.push('A valid email address is required.');
  if (!att.phone_mobile) errors.push('Mobile phone is required.');
  if (!att.address_practice) errors.push('Address of practice is required.');
  if (b.consent !== true) errors.push('You must accept the Terms and Conditions.');

  let receipt = null;
  if (b.paymentMethod === 'MANUAL_RECEIPT') {
    const r = b.receipt || {};
    const okMime = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(r.mime);
    const raw = typeof r.data === 'string' ? r.data : '';
    if (!okMime || !raw) errors.push('Proof of payment is required (JPG, PNG, WEBP or PDF).');
    else if (Buffer.byteLength(raw, 'base64') > 3 * 1024 * 1024) errors.push('Proof of payment exceeds the 3MB limit.');
    else receipt = { mime: r.mime, name: clean(r.filename, 120) || 'receipt', data: raw };
  }
  if (errors.length) return send(res, 400, { error: 'Please correct the form.', details: errors });

  const reg = {
    id: newId(), category: b.category, package_type: b.packageType, membership: b.membership,
    category_label: fee.label, pax_count: 1, total_amount: amount,
    payment_method: b.paymentMethod, paid: false,
    receipt_data: receipt?.data || null, receipt_mime: receipt?.mime || null,
    receipt_filename: receipt?.name || null, receipt_status: receipt ? 'PENDING' : null,
    consent_tnc: true, consent_pdpa: true,
  };

  const { error } = await sb().rpc('create_registration', { p_reg: reg, p_att: [att] });
  if (error) {
    if (/WORKSHOP_FULL/.test(error.message)) {
      return send(res, 409, { error: 'The hands-on workshop is full. Please choose the Lecture package.' });
    }
    console.error('create_registration', error);
    return send(res, 500, { error: 'Could not save your registration. Please try again.' });
  }

  if (reg.payment_method === 'BILLPLZ') {
    try {
      const bill = await createBill(reg, att);
      await sb().from('registrations').update({ bill_id: bill.id, bill_url: bill.url }).eq('id', reg.id);
      return send(res, 201, { id: reg.id, billUrl: bill.url, message: 'Redirecting to the payment page…' });
    } catch (e) {
      console.error(e);
      await sb().from('registrations').delete().eq('id', reg.id); // release the seat
      const msg = /NOT_CONFIGURED/.test(e.message)
        ? 'Online payment is not available right now. Please use bank transfer.'
        : 'Could not create the payment bill. Please try again or use bank transfer.';
      return send(res, 502, { error: msg });
    }
  }

  await sendMail({
    to: att.email, subject: `MAAD Lecture Series 2027 — registration received (${reg.id})`,
    html: shell(`<h2 style="color:#5a2239;margin-top:0">Registration received</h2>
      <p>Dear ${esc(att.title)} ${esc(att.full_name)}, thank you for registering. Your payment slip is being verified; your ticket will be emailed once it is approved.</p>
      <p>Reference: <b>${esc(reg.id)}</b><br>Amount: <b>${money(reg.total_amount)}</b></p>`),
  });
  return send(res, 201, { id: reg.id, message: 'Your payment slip has been received. MAAD will verify it and email your ticket once approved.' });
}

async function billplzCallback(req, res) {
  const p = req.body || {};
  if (!verifyBillplzSignature(p)) return send(res, 401, { error: 'Bad signature' });
  const { data: reg } = await sb().from('registrations').select('id').eq('bill_id', p.id).maybeSingle();
  if (reg && String(p.paid) === 'true' && (await markPaid(reg.id))) await sendTickets(reg.id);
  send(res, 200, { ok: true });
}

async function listParticipants(req, res) {
  const cols = 'id,category,package_type,membership,category_label,pax_count,total_amount,payment_method,paid,paid_at,bill_id,bill_url,receipt_filename,receipt_mime,receipt_status,registered_at,attendees(*)';
  const { data, error } = await sb().from('registrations').select(cols).order('registered_at', { ascending: false });
  if (error) return send(res, 500, { error: error.message });
  send(res, 200, data.map(r => ({ ...r, status: statusOf(r), has_receipt: !!r.receipt_filename })));
}

async function getReceipt(req, res, id) {
  const { data } = await sb().from('registrations').select('receipt_data,receipt_mime,receipt_filename').eq('id', id).maybeSingle();
  if (!data || !data.receipt_data) return send(res, 404, { error: 'No receipt on file.' });
  res.setHeader('Content-Type', data.receipt_mime);
  res.setHeader('Content-Disposition', `inline; filename="${String(data.receipt_filename).replace(/[^\w.\-]/g, '_')}"`);
  res.status(200).send(Buffer.from(data.receipt_data, 'base64'));
}

async function reviewReceipt(req, res, id) {
  const approve = !!(req.body && req.body.approved);
  const { data: reg } = await sb().from('registrations').select('id,payment_method,paid').eq('id', id).maybeSingle();
  if (!reg || reg.payment_method !== 'MANUAL_RECEIPT') return send(res, 404, { error: 'Manual receipt registration not found.' });
  if (approve) {
    await sb().from('registrations').update({ receipt_status: 'APPROVED' }).eq('id', id);
    if (await markPaid(id)) await sendTickets(id);
    return send(res, 200, { ok: true, status: 'PAID' });
  }
  await sb().from('registrations').update({ receipt_status: 'REJECTED', paid: false, paid_at: null }).eq('id', id);
  const { data: a } = await sb().from('attendees').select('email,full_name,title').eq('registration_id', id).eq('is_primary', true).maybeSingle();
  if (a) await sendMail({ to: a.email, subject: `MAAD Lecture Series 2027 — payment slip not accepted (${id})`,
    html: shell(`<p>Dear ${esc(a.title)} ${esc(a.full_name)}, we could not verify the payment slip for registration <b>${esc(id)}</b>. Please contact the organisers${env.CONTACT_EMAIL ? ' at ' + esc(env.CONTACT_EMAIL) : ''}.</p>`) });
  send(res, 200, { ok: true, status: 'REJECTED' });
}

async function verifyPayment(req, res, id) {
  const { data: reg } = await sb().from('registrations').select('id,bill_id,paid,payment_method').eq('id', id).maybeSingle();
  if (!reg || reg.payment_method !== 'BILLPLZ' || !reg.bill_id) return send(res, 404, { error: 'No Billplz bill for this registration.' });
  if (reg.paid) return send(res, 200, { paid: true, changed: false });
  const r = await fetch(`${billplzBase()}/bills/${reg.bill_id}`, { headers: { Authorization: billplzAuth() } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return send(res, 502, { error: 'Could not reach Billplz.' });
  let changed = false;
  if (j.paid === true && (await markPaid(id))) { changed = true; await sendTickets(id); }
  send(res, 200, { paid: j.paid === true, changed, state: j.state });
}

async function resendTicket(req, res, attendeeId) {
  const { data: a } = await sb().from('attendees').select('*, registrations(*)').eq('id', attendeeId).maybeSingle();
  if (!a) return send(res, 404, { error: 'Attendee not found.' });
  if (!a.registrations.paid) return send(res, 409, { error: 'Registration is not paid yet.' });
  const r = await sendTicketEmail(a.registrations, a);
  send(res, r.skipped ? 503 : 200, r.skipped ? { error: 'Email is not configured (RESEND_API_KEY).' } : { ok: true });
}

async function remind(req, res) {
  if (!env.RESEND_API_KEY) return send(res, 503, { error: 'Email is not configured (RESEND_API_KEY).' });
  const { data } = await sb().from('attendees').select('email,full_name,title,registrations!inner(paid,package_type)').eq('registrations.paid', true);
  let sent = 0;
  for (const a of data || []) {
    const ws = a.registrations.package_type === 'LECTURE_WORKSHOP' ? '<p>Please arrive by 9.00 am; the hands-on workshop starts at 1.15 pm.</p>' : '<p>Registration opens at 9.00 am.</p>';
    const r = await sendMail({ to: a.email, subject: 'Reminder — MAAD Lecture Series 2027, Saturday 9 January',
      html: shell(`<p>Dear ${esc(a.title)} ${esc(a.full_name)},</p><p>This is a reminder that <b>Under the Prostheses: Fixed and Removable</b> takes place on <b>Saturday, 9 January 2027</b> at Wisma MDA, Petaling Jaya. Please bring the QR ticket from your confirmation email.</p>${ws}`) });
    if (r.ok) sent++;
  }
  send(res, 200, { sent });
}

async function checkIn(req, res, attendeeId) {
  const on = !!(req.body && req.body.checkedIn);
  const { data: a } = await sb().from('attendees').select('id, registrations(paid)').eq('id', attendeeId).maybeSingle();
  if (!a) return send(res, 404, { error: 'Attendee not found.' });
  if (on && !a.registrations.paid) return send(res, 409, { error: 'Registration is not paid yet.' });
  const { error } = await sb().from('attendees').update({ checked_in: on, ci_at: on ? new Date().toISOString() : null }).eq('id', attendeeId);
  if (error) return send(res, 500, { error: error.message });
  send(res, 200, { ok: true });
}

async function deleteRegistration(req, res, id) {
  const { error } = await sb().from('registrations').delete().eq('id', id);
  if (error) return send(res, 500, { error: error.message });
  send(res, 200, { ok: true });
}

// ───────────────────────── router ─────────────────────────
module.exports = async function handler(req, res) {
  try {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return send(res, 500, { error: 'Server is not configured (Supabase env vars).' });
    const seg = new URL(req.url, 'http://x').pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const m = req.method;
    const [a, b, c] = seg;

    // public
    if (m === 'GET' && a === 'event' && !b) return getEvent(req, res);
    if (m === 'POST' && a === 'register' && !b) return register(req, res);
    if (m === 'POST' && a === 'billplz' && b === 'callback') return billplzCallback(req, res);

    // admin
    if (a === 'participants') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Unauthorized' });
      if (m === 'GET' && !b) return listParticipants(req, res);
      if (m === 'POST' && b === 'remind') return remind(req, res);
      if (m === 'POST' && b === 'checkin' && c) return checkIn(req, res, c);
      if (m === 'POST' && b === 'resend-ticket' && c) return resendTicket(req, res, c);
      if (b && c === 'receipt' && m === 'GET') return getReceipt(req, res, b);
      if (b && c === 'receipt' && (m === 'PATCH' || m === 'POST')) return reviewReceipt(req, res, b);
      if (b && c === 'verify-payment') return verifyPayment(req, res, b);
      if (b && !c && m === 'DELETE') return deleteRegistration(req, res, b);
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'Unexpected server error.' });
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: '4mb' } } };
