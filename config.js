// Paste the web app URL from Google Apps Script between the quotes (see HOW-TO.txt).
// It looks like https://script.google.com/macros/s/AKfy.../exec
const SITE_CONFIG = {
  bookingEndpoint: '',
  contactEmail: 'gcave1707@gmail.com',
};

// Used by the booking form and the contact page. Always resolves to { ok, error? }.
async function sendToTeam(data) {
  const { bookingEndpoint, contactEmail } = SITE_CONFIG;
  if (!bookingEndpoint) {
    return {
      ok: false,
      error: `Online requests aren’t switched on yet, so nothing was sent. Please email ${contactEmail}.`,
    };
  }
  try {
    // A plain-text body keeps this a simple request, which Apps Script requires.
    const response = await fetch(bookingEndpoint, {
      method: 'POST',
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(45000),
    });
    return await response.json();
  } catch (error) {
    console.warn('Request could not be confirmed.', error);
    return {
      ok: false,
      error: `We couldn’t confirm that this was sent. Check your connection and try again, or email ${contactEmail}.`,
    };
  }
}
