import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Pragma": "no-cache",
};

const fail = () => new Response(
  JSON.stringify({ error: "Identifiants incorrects." }),
  { status: 401, headers: corsHeaders },
);

const unavailable = () => new Response(
  JSON.stringify({ error: "Service momentanément indisponible." }),
  { status: 503, headers: corsHeaders },
);

const normalizeName = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("fr-CM");

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: corsHeaders });

  try {
    const body = await req.json();
    const nom = typeof body?.nom === "string" ? body.nom : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const normalizedName = normalizeName(nom);
    if (!normalizedName || normalizedName.length > 160 || !password || password.length > 256) return fail();

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !serviceKey || !anonKey) {
      console.error("Member login function is missing required Supabase environment variables.");
      return unavailable();
    }

    // Supabase Edge Functions forward the caller address in these platform headers.
    // Never accept an IP address from the JSON body.
    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "")
      .split(",")[0].trim();
    if (!ip) {
      console.error("Member login request has no forwarded client IP.");
      return unavailable();
    }

    // Store only SHA-256 keys, never raw IP addresses or member names.
    // The database RPC applies both a per-IP and a per-IP+member fixed-window limit.
    const [ipKey, identityKey] = await Promise.all([
      sha256("ip:" + ip),
      sha256("identity:" + ip + ":" + normalizedName),
    ]);
    const rate = await fetch(url + "/rest/v1/rpc/fabama_limite_connexion", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
      },
      body: JSON.stringify({ p_ip_key: ipKey, p_identity_key: identityKey }),
    });
    if (!rate.ok) {
      console.error("Member login rate-limit check failed:", rate.status);
      return unavailable();
    }
    if (await rate.json() !== true) {
      return new Response(JSON.stringify({ error: "Trop de tentatives. Réessayez dans 15 minutes." }), {
        status: 429,
        headers: { ...corsHeaders, "Retry-After": "900" },
      });
    }

    // Resolve names server-side after canonicalization. The private RPC returns
    // at most two candidates so duplicate names (including case/space variants)
    // are rejected without disclosing member codes to the browser.
    const lookup = await fetch(url + "/rest/v1/rpc/fabama_resoudre_membre_connexion", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
      },
      body: JSON.stringify({ p_nom: normalizedName }),
    });
    if (!lookup.ok) {
      console.error("Member lookup failed:", lookup.status);
      return unavailable();
    }
    const rows = await lookup.json();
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

    // Do not return the internal Auth email or the full Auth user object.
    // The client only needs the user ID to perform the authenticated profile check.
    return new Response(JSON.stringify({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: session.expires_in,
      token_type: session.token_type,
      user: { id: session.user.id },
    }), { status: 200, headers: corsHeaders });
  } catch (error) {
    console.error("Member login failed unexpectedly:", error instanceof Error ? error.message : "unknown error");
    return fail();
  }
});
