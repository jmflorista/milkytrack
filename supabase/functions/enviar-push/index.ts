// Edge Function "enviar-push": envía notificaciones web a los móviles registrados.
// Se despliega en Supabase con "Enforce JWT verification" DESACTIVADO (la propia función comprueba el acceso).
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

async function leerCfg() {
  const q = () => admin.from("push_cfg").select("*").eq("id", 1).maybeSingle();
  let { data, error } = await q();
  if (error) throw new Error("push_cfg: " + error.message);
  if (!data) throw new Error("Falta ejecutar el SQL de avisos (tabla push_cfg vacía)");
  if (!data.vapid_public || !data.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    const u = await admin.from("push_cfg")
      .update({ vapid_public: k.publicKey, vapid_private: k.privateKey })
      .eq("id", 1).is("vapid_public", null);
    if (u.error) throw new Error("push_cfg: " + u.error.message);
    ({ data } = await q());
  }
  return data!;
}

async function enviarATodos(c: { vapid_public: string; vapid_private: string },
  payload: { title: string; body: string; tag?: string }) {
  webpush.setVapidDetails("https://jmflorista.github.io/milkytrack/", c.vapid_public, c.vapid_private);
  const { data: subs, error } = await admin.from("push_subs").select("*");
  if (error) throw new Error("push_subs: " + error.message);
  let sent = 0, removed = 0, failed = 0;
  const msg = JSON.stringify({ ...payload, url: "./" });
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        msg,
        { TTL: 900, urgency: "high" },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {
        await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
        removed++;
      } else {
        failed++;
        console.error("push error", code, (e as Error).message);
      }
    }
  }));
  return { sent, removed, failed, devices: (subs ?? []).length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const c = await leerCfg();
    const secret = req.headers.get("x-cron-secret");
    let autorizado = !!secret && secret === c.cron_secret;
    if (!autorizado) {
      const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (tok) {
        const { data, error } = await admin.auth.getUser(tok);
        autorizado = !error && !!data?.user;
      }
    }
    if (!autorizado) return json({ error: "no autorizado" }, 401);

    if (body.action === "clave") return json({ publicKey: c.vapid_public });
    if (body.action === "prueba") {
      return json(await enviarATodos(c, {
        title: "Milky Track",
        body: "🍼 Aviso de prueba. Si lo lees, las notificaciones funcionan.",
        tag: "prueba-" + Date.now(),
      }));
    }
    if (body.action === "enviar") {
      return json(await enviarATodos(c, {
        title: String(body.title ?? "Milky Track"),
        body: String(body.body ?? ""),
        tag: body.tag ? String(body.tag) : undefined,
      }));
    }
    return json({ error: "acción desconocida" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
