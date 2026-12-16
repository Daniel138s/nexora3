const EXACT_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "web.push.apple.com",
  "push.vivaldi.com",
  "push.services.mozilla.com",
]);

const PUSH_HOST_SUFFIXES = [
  ".push.services.mozilla.com",
  ".notify.windows.com",
];

/**
 * Accept only known browser push-service hosts. A subscription endpoint is
 * user-controlled input, so allowing arbitrary HTTPS URLs would turn the
 * delivery worker into an SSRF primitive.
 */
export function isSupportedPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    if (url.port && url.port !== "443") return false;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    return EXACT_PUSH_HOSTS.has(hostname)
      || PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
  } catch {
    return false;
  }
}
