// Shared by send-email-reminders + email-unsubscribe. Pure functions (no network), so they can be
// unit-tested with a stub transport.
export const FROM_ADDR = "owner@example.com";
export const FROM = `World Class Staff <${FROM_ADDR}>`;

const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// One-click unsubscribe token: HMAC-SHA256(UNSUB_SECRET, "unsub:" + profile id), base64url.
export async function unsubToken(secret: string, profileId: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode("unsub:" + profileId)));
}

// Constant-time string compare.
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function unsubUrl(supabaseUrl: string, profileId: string, token: string): string {
  return `${supabaseUrl}/functions/v1/email-unsubscribe?u=${encodeURIComponent(profileId)}&t=${encodeURIComponent(token)}`;
}

// The message exactly as it goes out: plain text only (the queue never holds note text, so feedback
// emails can't leak private notes), plus RFC 8058 one-click unsubscribe headers.
export function buildMessage(row: { id: number; email: string; subject: string; body: string }, unsub: string) {
  const text = `${row.body}\n\n--\nYou get this because you turned on email reminders in World Class Staff.\n` +
    `Stop all reminder emails with one click: ${unsub}\n(or turn them off any time on your Profile page in the app)\n`;
  return {
    from: FROM,
    to: row.email,
    subject: row.subject,
    text,
    headers: {
      "List-Unsubscribe": `<${unsub}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "X-WCS-Outbox-Id": String(row.id),
      "Auto-Submitted": "auto-generated",
    },
  };
}

export const mask = (email: string) => email.replace(/^(.).*(@.*)$/, "$1***$2");
