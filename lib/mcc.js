// R33: which merchant category codes (MCC) a card issuer may treat as cash, so it can charge a cash advance fee.
// Pure: used by the API route, the MCC check popup and the tests.
// Why: on 27-Nov-2026 MPGS had production MID 20100000101 on 6536, and ADCB charged cash advance fees on two AED 1 refunds.
export const CASH_LIKE = {
  4829: 'Money transfer', 6010: 'Cash disbursement (counter)', 6011: 'Cash disbursement (ATM)', 6012: 'Financial institution',
  6050: 'Quasi-cash (financial institution)', 6051: 'Quasi-cash (merchant)', 6211: 'Securities and brokers', 6532: 'Payment transaction (financial institution)',
  6533: 'Payment transaction (merchant)', 6534: 'MoneySend', 6535: 'MoneySend', 6536: 'MoneySend, same country', 6537: 'MoneySend, other country',
  6538: 'MoneySend funding', 6540: 'Funding transaction, stored value', 7995: 'Gambling',
};

export function readMcc(json) {
  const raw = json?.order?.merchantCategoryCode ?? json?.merchantCategoryCode;
  const mcc = /^\d{4}$/.test(String(raw ?? '')) ? String(raw) : null;
  return { mcc, cashLike: !!mcc && mcc in CASH_LIKE, name: (mcc && CASH_LIKE[mcc]) || null };
}
