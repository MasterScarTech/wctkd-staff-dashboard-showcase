// RETIRED Oct 5, 2026: the owner accepted his owner invite (9:24 PM CT). The deployed function is now this
// stub (HTTP 410) and can be deleted in Supabase > Edge Functions. The one-time secret has been removed.
// It previously generated the owner's invite link server-side (admin generateLink, no email) before SMTP existed.
Deno.serve(() => new Response(JSON.stringify({ error: "retired" }), { status: 410, headers: { "Content-Type": "application/json" } }));
