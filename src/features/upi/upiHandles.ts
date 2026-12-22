/**
 * UPI handles (the part after @) offered in the UPI ID handle dropdown (VROAM-15).
 *
 * Choosing a handle here only helps the user type their UPI ID. It is NOT verification: it
 * doesn't show the ID exists, belongs to the user or can receive money (docs/UPI_VALIDATION.md).
 * Any handle not listed can still be entered under "Other".
 *
 * Last checked: 2026-12-23. Sources (each entry names the one that confirms it):
 * - `sebi`: SEBI, "Mobile applications for UPI" (registered intermediaries, "as on" 7 Mar 2025),
 *   https://www.sebi.gov.in/sebiweb/other/OtherAction.do?doRecognisedFpi=yes&intmId=43
 *   (rows 1–25 of 42; the second page could not be retrieved).
 * - `phonepe`: PhonePe press releases "PhonePe partners with ICICI Bank on UPI Multi-Bank"
 *   (26 Jun 2020, @ybl and @ibl) and "PhonePe partners with Axis Bank on UPI Multi-Bank"
 *   (8 Feb 2021, @axl), https://www.phonepe.com/press/
 * - `paytm`: Paytm, "Enhancing your UPI payment experience with new UPI IDs" (last updated
 *   16 Sep 2025), https://paytm.com/blog/payments/upi/enhancing-your-upi-payment-experience-with-new-upi-ids
 *
 * NPCI's third-party apps page (https://npci.org.in/what-we-do/upi/3rd-party-apps) could not be
 * read when this list was checked (it redirects to a page built in the browser), so no entry
 * relies on it. Handles that could not be confirmed from a primary source are left out; see
 * "UPI handle list" in docs/UPI_VALIDATION.md.
 */

export type UpiHandleSource = 'sebi' | 'phonepe' | 'paytm';

export interface UpiHandle {
  /** Lower-case handle without the @. */
  handle: string;
  /** App the handle is used in, as the source names it. */
  app: string;
  /** Bank behind the handle, where the source or the handle itself names it. */
  bank?: string;
  /** Shown first in the dropdown (Google Pay, PhonePe, Paytm, BHIM). */
  featured?: true;
  source: UpiHandleSource;
}

export const UPI_HANDLES_LAST_CHECKED = '2026-12-23';

/**
 * Featured apps first, in the order the product asked for (Google Pay, PhonePe, Paytm, BHIM;
 * Amazon Pay's handles could not be confirmed, see the docs), then the rest by app name.
 */
export const UPI_HANDLES: readonly UpiHandle[] = [
  { handle: 'okaxis', app: 'Google Pay', bank: 'Axis Bank', featured: true, source: 'sebi' },
  { handle: 'okhdfcbank', app: 'Google Pay', bank: 'HDFC Bank', featured: true, source: 'sebi' },
  { handle: 'okicici', app: 'Google Pay', bank: 'ICICI Bank', featured: true, source: 'sebi' },
  {
    handle: 'oksbi',
    app: 'Google Pay',
    bank: 'State Bank of India',
    featured: true,
    source: 'sebi',
  },
  { handle: 'ybl', app: 'PhonePe', bank: 'Yes Bank', featured: true, source: 'phonepe' },
  { handle: 'ibl', app: 'PhonePe', bank: 'ICICI Bank', featured: true, source: 'phonepe' },
  { handle: 'axl', app: 'PhonePe', bank: 'Axis Bank', featured: true, source: 'phonepe' },
  { handle: 'ptyes', app: 'Paytm', bank: 'Yes Bank', featured: true, source: 'paytm' },
  { handle: 'ptaxis', app: 'Paytm', bank: 'Axis Bank', featured: true, source: 'paytm' },
  { handle: 'pthdfc', app: 'Paytm', bank: 'HDFC Bank', featured: true, source: 'paytm' },
  { handle: 'ptsbi', app: 'Paytm', bank: 'State Bank of India', featured: true, source: 'paytm' },
  { handle: 'upi', app: 'BHIM', featured: true, source: 'sebi' },

  { handle: 'aubank', app: 'BHIM AUPay', bank: 'AU Small Finance Bank', source: 'sebi' },
  { handle: 'abfspay', app: 'Bajaj Finserv', bank: 'Bajaj Finance', source: 'sebi' },
  { handle: 'barodampay', app: 'BHIM Baroda Pay', bank: 'Bank of Baroda', source: 'sebi' },
  { handle: 'bandhan', app: 'BHIM Bandhan UPI', bank: 'Bandhan Bank', source: 'sebi' },
  { handle: 'dlb', app: 'BHIM DLB UPI, DhanSmart', bank: 'Dhanlaxmi Bank', source: 'sebi' },
  { handle: 'indus', app: 'BHIM IndusPay', bank: 'IndusInd Bank', source: 'sebi' },
  { handle: 'kbl', app: 'BHIM KBL UPI', bank: 'Karnataka Bank', source: 'sebi' },
  { handle: 'federal', app: 'BHIM Lotza UPI', bank: 'Federal Bank', source: 'sebi' },
  { handle: 'pnb', app: 'BHIM PNB', bank: 'Punjab National Bank', source: 'sebi' },
  { handle: 'sbi', app: 'BHIM SBIPay', bank: 'State Bank of India', source: 'sebi' },
  { handle: 'uco', app: 'BHIM UCO UPI', bank: 'UCO Bank', source: 'sebi' },
  { handle: 'citi', app: 'Citi Mobile', bank: 'Citibank', source: 'sebi' },
  { handle: 'citigold', app: 'Citi Mobile', bank: 'Citibank', source: 'sebi' },
  { handle: 'dbs', app: 'digibank', bank: 'DBS Bank', source: 'sebi' },
  { handle: 'freecharge', app: 'Freecharge', source: 'sebi' },
  { handle: 'yesg', app: 'Groww Pay', source: 'sebi' },
  { handle: 'hsbc', app: 'HSBC Simply Pay', bank: 'HSBC', source: 'sebi' },
  { handle: 'idbi', app: 'IDBI Bank GO Mobile+, BHIM PayWiz', bank: 'IDBI Bank', source: 'sebi' },
  { handle: 'icici', app: 'iMobile', bank: 'ICICI Bank', source: 'sebi' },
  { handle: 'inhdfc', app: 'INDmoney', source: 'sebi' },
  { handle: 'indianbank', app: 'IndOASIS', bank: 'Indian Bank', source: 'sebi' },
  { handle: 'allbank', app: 'IndOASIS', bank: 'Indian Bank', source: 'sebi' },
  { handle: 'indie', app: 'IndusInd Bank app', bank: 'IndusInd Bank', source: 'sebi' },
];
