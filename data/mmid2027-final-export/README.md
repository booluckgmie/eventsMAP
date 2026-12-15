# MMID 2027 — final registration export (de-identified)

Snapshot of the `registrations` and `attendees` tables of the MMID 2027 Supabase project,
exported 15 Dec 2026, one row per delegate (registration fields repeated per delegate).

**Removed on purpose because this repository is public:** name, title, email, mobile and office phone,
institution, practice address, MDC number, NRIC/passport, QR hash, payment-slip images.
The full file including personal data is held privately by the organiser.

| Item | Value |
|---|---|
| Registrations | 9 (4 paid, 5 unpaid / awaiting payment) |
| Delegates | 29 |
| Paid total | RM 18,000.00 |
| Checked in | 0 |

Columns: reg_id, reg_mode, package_type, membership, tier_key, category_label, pax_count, total_amount,
payment_method, paid, paid_at, receipt_status, consent_tnc, consent_pdpa, registered_at, attendee_id,
is_primary, food_preference, checked_in.
