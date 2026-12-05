// Cloudflare Pages Function: runs before page loads on this project (see site/_routes.json).
// Anything on the default Cloudflare address (staff-example.pages.dev, incl. preview URLs like
// <hash>.staff-example.pages.dev) gets a permanent redirect to the one real address, so there is a
// single origin for sign-ins, saved passwords and browser storage, and nothing duplicate to index.
// Local `wrangler pages dev` (127.0.0.1:8788) and the custom domain pass straight through.
const CANONICAL = 'https://staff.example.com';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const host = url.hostname.toLowerCase();
  if (host === 'staff-example.pages.dev' || host.endsWith('.staff-example.pages.dev')) {
    return new Response(null, {
      status: 301,
      headers: { Location: CANONICAL + url.pathname + url.search, 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'public, max-age=3600' },
    });
  }
  return context.next();
}
