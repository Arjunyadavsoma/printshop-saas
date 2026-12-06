/**
 * Shared localStorage keys for the shopkeeper onboarding flow.
 *
 * These were previously duplicated as string literals in
 * /shop/qr-poster (writer) and /shop/setup (reader). Keeping them in one
 * place prevents drift: if a key ever changes, the checklist step that
 * reads it breaks silently (setup would show "Print your QR poster" as
 * undone forever), so the coupling must be visible in a single file.
 */

/** Set to '1' when the shopkeeper opens the QR poster page — marks the
 *  setup checklist step "Print your QR poster" as done. */
export const QR_POSTER_DONE_KEY = 'printshop:qr-poster-done';
