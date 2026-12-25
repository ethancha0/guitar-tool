/** "this Mac", "this phone": what to call where someone is, in a sentence. */
export function thisDevice(): string {
  if (typeof navigator === "undefined") return "this computer";
  const ua = navigator.userAgent;
  if (/iPhone|iPod|Android.*Mobile/.test(ua)) return "this phone";
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "this iPad";
  return /Macintosh/.test(ua) ? "this Mac" : "this computer";
}
