-- ============================================================================
-- MAAD Lecture Series 2027 — "Under the Prostheses: Fixed and Removable"
-- Database schema (PostgreSQL / Supabase)
--
-- Run this ONCE in a NEW Supabase project created only for MAAD events:
--   Supabase dashboard -> SQL Editor -> New query -> paste -> Run.
-- Do not run it in the MAP "mmid2027-events" project.
-- ============================================================================

-- ---------- Registrations (one row per booking) -----------------------------
create table if not exists public.registrations (
  id              text primary key,                       -- e.g. MAAD27-K3F9QZ
  category        text not null
                    check (category in ('UG_GAP','PG_GDP','MDSA')),
  package_type    text not null
                    check (package_type in ('LECTURE','LECTURE_WORKSHOP')),
  membership      text not null
                    check (membership in ('MAAD_MEMBER','NON_MEMBER')),
  category_label  text not null,
  pax_count       integer not null default 1 check (pax_count = 1),
  total_amount    numeric(10,2) not null check (total_amount >= 0),
  payment_method  text not null
                    check (payment_method in ('BILLPLZ','MANUAL_RECEIPT')),
  paid            boolean not null default false,
  paid_at         timestamptz,
  bill_id         text,
  bill_url        text,
  receipt_data    text,                                   -- base64 of uploaded slip
  receipt_mime    text,
  receipt_filename text,
  receipt_status  text check (receipt_status in ('PENDING','APPROVED','REJECTED')),
  consent_tnc     boolean not null default false,
  consent_pdpa    boolean not null default false,
  registered_at   timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- MDSA rate is only for MAAD members
  constraint mdsa_requires_member
    check (category <> 'MDSA' or membership = 'MAAD_MEMBER')
);

create index if not exists registrations_status_idx
  on public.registrations (paid, payment_method, receipt_status);
create index if not exists registrations_registered_at_idx
  on public.registrations (registered_at desc);
create unique index if not exists registrations_bill_id_key
  on public.registrations (bill_id) where bill_id is not null;

-- ---------- Attendees (delegates; QR ticket per delegate) --------------------
create table if not exists public.attendees (
  id               bigint generated always as identity primary key,
  registration_id  text not null
                     references public.registrations(id) on delete cascade,
  is_primary       boolean not null default true,
  title            text not null default '',
  full_name        text not null,
  email            text not null,
  phone_mobile     text,
  phone_office     text,
  institution      text,
  address_practice text,
  mdc_no           text,
  food_preference  text not null default 'Non-vegetarian'
                     check (food_preference in ('Non-vegetarian','Vegetarian')),
  qr_hash          text not null unique,                  -- encoded in the ticket QR
  checked_in       boolean not null default false,
  ci_at            timestamptz,
  created_at       timestamptz not null default now()
);

create index if not exists attendees_registration_idx
  on public.attendees (registration_id);
create index if not exists attendees_email_idx
  on public.attendees (lower(email));

-- ---------- keep updated_at fresh -------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists registrations_touch on public.registrations;
create trigger registrations_touch before update on public.registrations
  for each row execute function public.touch_updated_at();

-- ---------- Workshop seats ---------------------------------------------------
-- A workshop seat is held by any non-rejected Lecture + Workshop registration that
-- is paid, is a manual transfer awaiting review, or is an unpaid online bill
-- created within the last 60 minutes.
create or replace function public.workshop_seats_taken()
returns integer language sql stable as $$
  select count(*)::int
  from public.registrations
  where package_type = 'LECTURE_WORKSHOP'
    and coalesce(receipt_status,'') <> 'REJECTED'
    and (paid
         or payment_method = 'MANUAL_RECEIPT'
         or registered_at > now() - interval '60 minutes');
$$;

-- ---------- Atomic registration insert (enforces the 10-seat workshop cap) ---
-- p_reg : jsonb with registrations columns
-- p_att : jsonb array of attendee objects
create or replace function public.create_registration(p_reg jsonb, p_att jsonb)
returns void language plpgsql as $$
declare taken integer; r public.registrations;
begin
  if p_reg->>'package_type' = 'LECTURE_WORKSHOP' then
    perform pg_advisory_xact_lock(hashtext('maad_workshop_seats'));
    taken := public.workshop_seats_taken();
    if taken >= 10 then
      raise exception 'WORKSHOP_FULL';
    end if;
  end if;

  r := jsonb_populate_record(null::public.registrations, p_reg);
  insert into public.registrations
    (id, category, package_type, membership, category_label, pax_count, total_amount,
     payment_method, paid, receipt_data, receipt_mime, receipt_filename, receipt_status,
     consent_tnc, consent_pdpa)
  values
    (r.id, r.category, r.package_type, r.membership, r.category_label,
     coalesce(r.pax_count,1), r.total_amount, r.payment_method, coalesce(r.paid,false),
     r.receipt_data, r.receipt_mime, r.receipt_filename, r.receipt_status,
     coalesce(r.consent_tnc,false), coalesce(r.consent_pdpa,false));

  insert into public.attendees
    (registration_id, is_primary, title, full_name, email, phone_mobile,
     phone_office, institution, address_practice, mdc_no, food_preference, qr_hash)
  select p_reg->>'id', coalesce(a.is_primary, true), coalesce(a.title,''), a.full_name,
         a.email, a.phone_mobile, a.phone_office, a.institution, a.address_practice,
         a.mdc_no, coalesce(a.food_preference,'Non-vegetarian'), a.qr_hash
  from jsonb_to_recordset(p_att) as a(
         is_primary boolean, title text, full_name text, email text,
         phone_mobile text, phone_office text, institution text,
         address_practice text, mdc_no text, food_preference text, qr_hash text);
end $$;

-- ---------- Security ---------------------------------------------------------
-- All access goes through the Vercel API using the service-role key, which
-- bypasses RLS. Enabling RLS with NO policies blocks the public anon key
-- from reading or writing anything.
alter table public.registrations enable row level security;
alter table public.attendees     enable row level security;

revoke all on function public.create_registration(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.workshop_seats_taken()           from public, anon, authenticated;
