# MAAD Lecture Series 2027 — registration site, admin dashboard and API

*Under the Prostheses: Fixed and Removable* · Saturday, 9 January 2027 · Wisma MDA, Petaling Jaya

```
public/index.html      Public registration site (also runs in "preview mode" with no backend)
public/admin.html      Operations dashboard at /admin (needs ADMIN_KEY)
api/[...path].js       All /api/* routes (Vercel Node serverless function)
api/_config.js         Event details + fee table (server is the source of truth for prices)
supabase/schema.sql    Database schema for a NEW Supabase project used only by MAAD
.env.example           Every environment variable the project reads
```

> **Deploying from this repo:** this folder is a separate Vercel project from the MAP system at the repo root. In Vercel, create a new project from this repo and set **Root Directory = `maad-lecture-2027`**.

## 1. Database (Supabase)
1. Create a **new** Supabase project for MAAD events. Do not reuse the MAP `mmid2027-events` project.
2. SQL Editor → paste `supabase/schema.sql` → Run.
3. Settings → API: copy the Project URL and the **service_role** key (server only).

## 2. Deploy on Vercel (MAAD hosting)
1. Push this folder to a Git repo (or run `vercel` from it) and import it as a Vercel project. No build command; output is the `public/` folder served as-is, `api/` becomes functions.
2. Add every variable from `.env.example` in Project Settings → Environment Variables.
3. Set `SITE_URL` to the final public URL, e.g. `https://events.maad.com.my`.
4. Billplz: set the callback to `SITE_URL/api/billplz/callback` (the API also sends it per bill) and copy the X Signature key into `BILLPLZ_XSIGNATURE_KEY`.
5. Resend: verify the sender domain used in `EVENT_FROM_EMAIL`.
6. Open `/admin`, enter `ADMIN_KEY`.

## How it behaves
- Prices are recomputed on the server from `api/_config.js`; the browser cannot change them.
- Workshop capacity (10) is enforced inside the database function `create_registration()` with a lock, so two people cannot take the last seat.
- Online payments: a Billplz bill is created, the delegate is redirected, and the signed Billplz callback marks the registration paid and emails the QR ticket. Admin → Verify re-checks a stuck bill.
- Bank transfers: the slip (JPG/PNG/WEBP/PDF, **max 3MB** because Vercel limits request bodies to 4.5MB) is stored in the database; admin approves or rejects it. Approval emails the ticket.
- RLS is on with no policies, so the public Supabase anon key can read nothing. All access is through the API.

## Things to know
- Pricing, MDSA rate and workshop cap are taken from the posters. Change `FEES` / `WORKSHOP_CAP` in `api/_config.js` and the `10` in `create_registration()` and `workshop_seats_taken()` if they change.
- There is no group (5 pax) option because no group fees were provided.
- Receipts are kept as base64 text in Postgres. Fine for a one-day event; use Supabase Storage if volume grows.
- Check-in is a button per delegate in the Tickets dialog; there is no camera scanner yet.
- The original MAP admin page had a "Site usage" panel using the Vercel Analytics API. It is not included. Enable Vercel Web Analytics in the dashboard; the public page already loads its script.
