import { redirect } from 'next/navigation';

/** M22 fix (updated): /shop/printer was a dead placeholder; the canonical
 * printer surface is now the real inventory page /shop/printers. */
export default function LegacyPrinterRedirect() {
  redirect('/shop/printers');
}
