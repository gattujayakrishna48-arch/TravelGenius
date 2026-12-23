const ALLOWED_MAPS_HOSTS = new Set([
  'maps.google.com',
  'www.google.com',
  'google.com',
  'maps.app.goo.gl',
  'goo.gl',
]);

/**
 * Allow only HTTPS links pointing to verified Google Maps hosts.
 * Blocks javascript:, data:, http:, and arbitrary external redirect URLs.
 */
export function safeGoogleMapsUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_MAPS_HOSTS.has(host)) return null;
    if ((host === 'www.google.com' || host === 'google.com') && !parsed.pathname.startsWith('/maps')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}
