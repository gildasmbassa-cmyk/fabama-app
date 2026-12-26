import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const fail = () => new Response(
  JSON.stringify({ error: "Identifiants incorrects." }),
  { status: 401, headers: corsHeaders },
);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: corsHeaders });

  try {
    const body = await req.json();
    const nom = typeof body?.nom === "string" ? body.nom.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!nom || nom.length > 160 || !password || password.length > 256) return fail();

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !serviceKey || !anonKey) {
      console.error("Member login function is missing required Supabase environment variables.");
      return new Response(JSON.stringify({ error: "Service momentanément indisponible." }), { status: 500, headers: corsHeaders });
    }

    // Resolve the member's internal Auth email only on the server.
    // Never return code_membre or the derived email to the browser.
    const params = new URLSearchParams({
      select: "code_membre,user_id",
      nom: "eq." + nom,
      statut: "eq.actif",
      user_id: "not.is.null",
      limit: "2",
    });
    const lookup = await fetch(url + "/rest/v1/membres?" + params.toString(), {
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey },
    });
    if (!lookup.ok) return fail();
    const rows = await lookup.json();
    // Duplicate names are rejected rather than authenticating the wrong member.
    if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]?.code_membre || !rows[0]?.user_id) return fail();

    const email = String(rows[0].code_membre).toLowerCase() + "@membres.fabama.cm";
    const auth = await fetch(url + "/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: anonKey },
      body: JSON.stringify({ email, password }),
    });
    if (!auth.ok) return fail();

    const session = await auth.json();
    if (!session?.access_token || !session?.refresh_token || session.user?.id !== rows[0].user_id) return fail();

    return new Response(JSON.stringify(session), { status: 200, headers: corsHeaders });
  } catch {
    return fail();
  }
});
