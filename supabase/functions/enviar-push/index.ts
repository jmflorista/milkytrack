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

// ---------- Resumen del día anterior (mismas reglas que la app) ----------
const MEDS_DEF = [{ k: "deltius", n: "Deltius", t: 1 }, { k: "aeronet", n: "AERO Net", t: 2 }];
async function leerMeds() {
  try {
    const r = await admin.from("ajustes").select("meds_cfg").eq("id", 1).maybeSingle();
    const c = (r.data as { meds_cfg?: unknown } | null)?.meds_cfg;
    if (Array.isArray(c)) {
      return c.filter((x) => x && typeof x.k === "string" && typeof x.n === "string" && Number(x.t) >= 1)
        .map((x) => ({ k: x.k as string, n: x.n as string, t: Math.round(Number(x.t)) }));
    }
  } catch (_) { /* usa la lista por defecto */ }
  return MEDS_DEF;
}
const pad = (n: number) => String(n).padStart(2, "0");
const mins = (h: string) => { const p = h.split(":").map(Number); return p[0] * 60 + p[1]; };
const dnum = (d: string) => { const p = d.split("-").map(Number); return Date.UTC(p[0], p[1] - 1, p[2]) / 864e5; };
const fecha = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);
const hm = (m: number) => Math.floor(Math.round(m) / 60) + ":" + pad(Math.round(m) % 60);
// Regla del día: desde las 23:00 una toma cuenta para el día siguiente
const eff = (it: { d: string; h: string }) => mins(it.h) < 1380 ? it.d : fecha(dnum(it.d) + 1);
// Día de medicación: de 02:00 a 01:59 (una dosis antes de las 02:00 cuenta para el día anterior)
const medDia = (x: { d: string; h: string }) => mins(x.h) < 120 ? fecha(dnum(x.d) - 1) : x.d;
type Toma = { d: string; h: string; q: number; id?: string };
type Biberon = { q: number; t: number; comp?: boolean; d: string; h: string };

// Una toma de 40 ml o menos pegada a otra (en 2 h) es un complemento del biberón anterior
function biberones(items: Toma[]): Biberon[] {
  const s = [...items].sort((a, b) => (a.d + a.h).localeCompare(b.d + b.h));
  const out: Biberon[] = [];
  for (const it of s) {
    const t = dnum(it.d) * 1440 + mins(it.h), prev = out[out.length - 1];
    if (prev && it.q <= 40 && t - prev.t <= 120) {
      if (eff(prev) === eff(it)) prev.q += it.q;
      else out.push({ d: it.d, h: it.h, q: it.q, t, comp: true });
    } else out.push({ d: it.d, h: it.h, q: it.q, t });
  }
  return out;
}

async function todo(tabla: string) {
  let out: Record<string, unknown>[] = [], from = 0;
  for (;;) {
    const r = await admin.from(tabla).select("*").order("id").range(from, from + 999);
    if (r.error) throw new Error(tabla + ": " + r.error.message);
    out = out.concat(r.data ?? []);
    if ((r.data ?? []).length < 1000) break;
    from += 1000;
  }
  return out;
}

async function construirResumen(dia: number) {
  const tomas = (await todo("tomas")) as unknown as Toma[];
  const medsDb = (await todo("meds")) as unknown as { d: string; h: string; med: string }[];
  const MEDS = await leerMeds();
  const g: Record<number, Biberon[]> = {};
  for (const b of biberones(tomas)) (g[Math.floor((b.t + 60) / 1440)] ??= []).push(b);
  const claves = Object.keys(g).map(Number).sort((a, b) => a - b);
  const primero = claves[0];
  const stats = (k: number) => {
    const l = g[k] ?? [], nb = l.filter((x) => !x.comp);
    const ml = l.reduce((s, x) => s + x.q, 0), gaps: number[] = [];
    for (let i = 1; i < nb.length; i++) { const d = nb[i].t - nb[i - 1].t; if (d <= 720) gaps.push(d); }
    return {
      ml, tomas: nb.length,
      media: nb.length ? ml / nb.length : 0,
      gapMedio: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
      gapMax: gaps.length ? Math.max(...gaps) : null,
    };
  };
  const etiqueta = new Date(dia * 864e5).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const lineas: string[] = [];
  const d = stats(dia);
  if (!d.tomas) lineas.push("🍼 No hay tomas registradas ese día.");
  else {
    lineas.push(`🍼 ${Math.round(d.ml)} ml en ${d.tomas} tomas (media ${Math.round(d.media)} ml)`);
    const prev = claves.filter((k) => k < dia && k >= dia - 7 && k > primero).map(stats).filter((x) => x.tomas > 0);
    if (prev.length) {
      const mlP = prev.reduce((s, x) => s + x.ml, 0) / prev.length, dif = Math.round(d.ml - mlP);
      const pc = mlP > 0 ? Math.round(100 * (d.ml - mlP) / mlP) : null;
      const sg = (v: number) => v > 0 ? "+" : v < 0 ? "−" : "";
      lineas.push(`📈 ${sg(dif)}${Math.abs(dif)} ml${pc != null ? ` (${sg(pc)}${Math.abs(pc)} %)` : ""} frente a los ${prev.length} días anteriores (${Math.round(mlP)} ml)`);
    }
    if (d.gapMedio != null) {
      const gp = prev_gaps(claves, g, dia, primero, stats);
      lineas.push(`⏱ Intervalo medio ${hm(d.gapMedio)}${gp != null ? ` (antes ${hm(gp)})` : ""} · máximo ${hm(d.gapMax!)}`);
    }
  }
  const ds = fecha(dia);
  const parts: string[] = []; let falta = false;
  for (const m of MEDS) {
    const n = medsDb.filter((x) => medDia(x) === ds && x.med === m.k).length;
    if (n < m.t) falta = true;
    parts.push(`${m.n} ${n}/${m.t}`);
  }
  if (parts.length) lineas.push(`💊 ${parts.join(" · ")}${falta ? " ⚠️" : ""}`);
  return { title: `Resumen del ${etiqueta}`, body: lineas.join("\n"), tag: "resumen-" + ds };
}
function prev_gaps(claves: number[], g: Record<number, Biberon[]>, dia: number, primero: number,
  stats: (k: number) => { gapMedio: number | null }) {
  const v = claves.filter((k) => k < dia && k >= dia - 7 && k > primero).map(stats).map((x) => x.gapMedio).filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

// ---------- Estado del día en curso (para widgets: Scriptable, Atajos…) ----------
async function construirEstado(d: string, h: string) {
  const tomas = (await todo("tomas")) as unknown as Toma[];
  const g: Record<number, Biberon[]> = {};
  const todos = biberones(tomas);
  for (const b of todos) (g[Math.floor((b.t + 60) / 1440)] ??= []).push(b);
  const ahora = dnum(d) * 1440 + mins(h);
  const k = Math.floor((ahora + 60) / 1440), desde = ahora + 60 - k * 1440; // minutos desde las 23:00
  const claves = Object.keys(g).map(Number).sort((a, b) => a - b), primero = claves[0];
  const hoy = (g[k] ?? []).filter((b) => b.t <= ahora), nb = hoy.filter((b) => !b.comp);
  const ml = hoy.reduce((s, b) => s + b.q, 0);
  const prev = claves.filter((x) => x < k && x >= k - 7 && x > primero);
  const hasta = prev.map((x) => (g[x] ?? []).filter((b) => b.t + 60 - x * 1440 <= desde).reduce((s, b) => s + b.q, 0));
  const dia = prev.map((x) => (g[x] ?? []).reduce((s, b) => s + b.q, 0));
  const media = (a: number[]) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
  const esperado = media(hasta), tipico = media(dia);
  const gaps: number[] = [];
  for (let i = 1; i < nb.length; i++) { const x = nb[i].t - nb[i - 1].t; if (x <= 720) gaps.push(x); }
  const ult = [...todos].filter((b) => b.t <= ahora).filter((b) => !b.comp).pop();
  let proxima: string | null = null;
  try {
    const r = await admin.from("ajustes").select("next_at,next_label").eq("id", 1).maybeSingle();
    const a = r.data as { next_at?: string; next_label?: string } | null;
    if (a?.next_at && new Date(a.next_at).getTime() > Date.now()) proxima = a.next_label ?? null;
  } catch (_) { /* sin próxima */ }
  const dif = esperado != null ? Math.round(ml - esperado) : null;
  const sg = (v: number) => v > 0 ? "+" : v < 0 ? "−" : "";
  const hace = ult ? Math.max(0, ahora - ult.t) : null;
  const lineas = [`${Math.round(ml)} ml · ${nb.length} ${nb.length === 1 ? "toma" : "tomas"}`];
  if (esperado != null && dif != null) lineas.push(`A esta hora: ${Math.round(esperado)} ml (${sg(dif)}${Math.abs(dif)})`);
  if (ult) lineas.push(`Última ${ult.h} · ${Math.round(ult.q)} ml · hace ${hm(hace!)}`);
  return {
    ml: Math.round(ml), tomas: nb.length,
    esperado_ml: esperado != null ? Math.round(esperado) : null,
    dif_ml: dif,
    tipico_dia_ml: tipico != null ? Math.round(tipico) : null,
    gap_medio_min: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    ultima: ult ? { hora: ult.h, ml: Math.round(ult.q), hace_min: hace } : null,
    proxima,
    msg: lineas.join("\n"),
  };
}

function ahoraMadrid() {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  const h = g("hour") === "24" ? "00" : g("hour");
  return { d: `${g("year")}-${g("month")}-${g("day")}`, h: `${h}:${g("minute")}` };
}
function fechaHora(body: Record<string, unknown>) {
  const n = ahoraMadrid();
  const d = /^\d{4}-\d\d-\d\d$/.test(String(body.fecha ?? "")) ? String(body.fecha) : n.d;
  const h = /^\d\d:\d\d$/.test(String(body.hora ?? "")) ? String(body.hora) : n.h;
  return { d, h };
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
    if (body.action === "resumen") {
      const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
      const dia = body.fecha ? dnum(String(body.fecha)) : dnum(hoy) - 1;
      const r = await construirResumen(dia);
      if (body.solo_texto) return json(r);
      return json({ ...(await enviarATodos(c, r)), resumen: r });
    }
    // Estado del día en curso: { action:"estado", fecha?, hora? } → ml, tomas, comparación con la media a esta hora…
    if (body.action === "estado") {
      const { d, h } = fechaHora(body);
      return json(await construirEstado(d, h));
    }
    // Alta de una toma desde fuera de la app (Atajos de iOS): { action:"toma", ml:90, hora?:"HH:MM", fecha?:"AAAA-MM-DD" }
    if (body.action === "toma") {
      const q = Math.round(Number(body.ml));
      if (!(q > 0 && q <= 1000)) return json({ error: "ml no válidos", msg: "Cantidad no válida" }, 400);
      const { d, h } = fechaHora(body);
      const dup = await admin.from("tomas").select("id").eq("d", d).eq("h", h).eq("q", q).limit(1);
      if (dup.error) throw new Error("tomas: " + dup.error.message);
      if ((dup.data ?? []).length) return json({ ok: true, duplicada: true, msg: `Ya estaba guardada: ${q} ml · ${h}` });
      const id = "t" + Date.now();
      const r = await admin.from("tomas").insert({ id, d, h, q });
      if (r.error) throw new Error("tomas: " + r.error.message);
      return json({ ok: true, id, msg: `Toma de ${q} ml guardada · ${h}` });
    }
    // Alta de una dosis de medicación: { action:"med", med:"deltius", hora?, fecha? }
    if (body.action === "med") {
      const lista = await leerMeds();
      const m = lista.find((x) => x.k === String(body.med ?? ""));
      if (!m) return json({ error: "medicación desconocida", msg: "Medicación desconocida", validas: lista.map((x) => x.k) }, 400);
      const { d, h } = fechaHora(body);
      const dia = medDia({ d, h });
      const ya = await admin.from("meds").select("id,d,h").in("d", [d, fecha(dnum(d) - 1), fecha(dnum(d) + 1)]).eq("med", m.k);
      if (ya.error) throw new Error("meds: " + ya.error.message);
      if ((ya.data ?? []).some((x) => x.d === d && x.h === h)) return json({ ok: true, duplicada: true, msg: `Ya estaba guardada: ${m.n} · ${h}` });
      const id = "m" + Date.now() + m.k;
      const r = await admin.from("meds").insert({ id, d, h, med: m.k });
      if (r.error) throw new Error("meds: " + r.error.message);
      const n = (ya.data ?? []).filter((x) => medDia(x) === dia).length + 1;
      return json({ ok: true, id, msg: `${m.n} guardado · ${h} (${n}/${m.t} hoy${n > m.t ? ", ojo: de más" : ""})` });
    }
    return json({ error: "acción desconocida" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
