// Event configuration. Fees are the single source of truth: the browser only
// displays them, the server recomputes the amount on every registration.
const FEES = {
  UG_GAP: {
    label: 'Undergraduate Dental Student / Graduate Awaiting Posting (GAP)',
    LECTURE:          { MAAD_MEMBER: 80,  NON_MEMBER: 100 },
    LECTURE_WORKSHOP: { MAAD_MEMBER: 200, NON_MEMBER: 250 },
  },
  PG_GDP: {
    label: 'Postgraduate Dental Student / General Dental Practitioner (GDP)',
    LECTURE:          { MAAD_MEMBER: 100, NON_MEMBER: 150 },
    LECTURE_WORKSHOP: { MAAD_MEMBER: 200, NON_MEMBER: 250 },
  },
  MDSA: {
    label: 'MDSA Member (must register as MAAD member)',
    LECTURE:          { MAAD_MEMBER: 50 },
    LECTURE_WORKSHOP: { MAAD_MEMBER: 200 },
  },
};

const WORKSHOP_CAP = 10; // keep in sync with create_registration() in schema.sql

function publicEvent() {
  const e = process.env;
  return {
    shortName: 'MAAD 2027',
    name: 'Under the Prostheses: Fixed and Removable',
    date: 'Saturday, 9 January 2027',
    time: '9.00 am – 4.15 pm',
    venue: 'Wisma Malaysian Dental Association (MDA), Petaling Jaya',
    email: e.CONTACT_EMAIL || '',
    workshopCap: WORKSHOP_CAP,
    fees: FEES,
    bank: {
      bankName: e.BANK_NAME || '',
      accountName: e.BANK_ACCOUNT_NAME || '',
      accountNumber: e.BANK_ACCOUNT_NUMBER || '',
      branch: e.BANK_BRANCH || '',
      swiftCode: e.BANK_SWIFT || '',
    },
  };
}

module.exports = { FEES, WORKSHOP_CAP, publicEvent };
