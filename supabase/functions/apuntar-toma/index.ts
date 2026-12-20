// Edge Function "apuntar-toma": registra un biberón desde el atajo de Siri del iPhone.
// Se despliega con "Enforce JWT verification" DESACTIVADO: la función comprueba la clave del atajo
// (columna ajustes.atajo_clave, ver supabase/atajo-siri.sql).
//
// Petición: POST con JSON {"clave": "...", "ml": 90} y opcional "hora": "HH:MM" (hora de Madrid, hoy).
// Respuesta: texto corto que Siri lee en voz alta.
import { createClient } from "npm:@supabase/supabase-js@2";

const txt = (t: string, status = 200) =>
  new Response(t, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const pad = (n: number) => String(n).padStart(2, "0");
// Fecha y hora de Madrid como texto ("2026-12-20", "16:30")
function ahoraMadrid() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { d: `${p.year}-${p.month}-${p.day}`, h: `${p.hour}:${p.minute}` };
}
// Minutos "de reloj" desde 1970 para comparar tomas (fecha y hora de Madrid)
const minutos = (d: string, h: string) => {
  const [y, m, dd] = d.split("-").map(Number), [hh, mm] = h.split(":").map(Number);
  return Date.UTC(y, m - 1, dd) / 60000 + hh * 60 + mm;
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return txt("Usa POST", 405);
  let body: { clave?: unknown; ml?: unknown; hora?: unknown } = {};
  try { body = await req.json(); } catch (_) { return txt("No entiendo la petición.", 400); }

  const { data: aj, error: e1 } = await admin.from("ajustes")
    .select("atajo_clave,next_at").eq("id", 1).maybeSingle();
  if (e1) return txt("Error leyendo ajustes: " + e1.message, 500);
  if (!aj?.atajo_clave || String(body.clave ?? "") !== aj.atajo_clave) return txt("Clave del atajo incorrecta.", 401);

  const ml = Math.round(Number(String(body.ml ?? "").replace(",", ".").replace(/[^\d.]/g, "")));
  if (!(ml > 0 && ml <= 400)) return txt("No he entendido los mililitros. Di un número entre 1 y 400.", 400);

  const now = ahoraMadrid();
  let { d, h } = now;
  if (typeof body.hora === "string" && /^\d{1,2}[:.]\d{2}$/.test(body.hora.trim())) {
    const [hh, mm] = body.hora.trim().split(/[:.]/).map(Number);
    if (hh > 23 || mm > 59) return txt("Hora no válida.", 400);
    h = `${pad(hh)}:${pad(mm)}`;
    // Una hora posterior a la actual se entiende como de ayer (p. ej. 23:50 dicho a las 00:10)
    if (minutos(d, h) > minutos(d, now.h)) {
      const y = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - 864e5);
      d = `${y.getUTCFullYear()}-${pad(y.getUTCMonth() + 1)}-${pad(y.getUTCDate())}`;
    }
  }
  const t = minutos(d, h);

  // Tomas recientes: evitar duplicados y saber si es complemento
  const { data: rec, error: e2 } = await admin.from("tomas").select("id,d,h,q")
    .gte("d", new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10));
  if (e2) return txt("Error leyendo tomas: " + e2.message, 500);
  const prev = (rec ?? []).map((r) => ({ ...r, t: minutos(r.d, r.h), q: Number(r.q) }))
    .filter((r) => r.t <= t).sort((a, b) => a.t - b.t);
  if (prev.some((r) => r.q === ml && t - r.t <= 3)) return txt(`Ya estaba apuntado: ${ml} ml a las ${h}.`);

  const id = "t" + Date.now();
  const { error: e3 } = await admin.from("tomas").insert({ id, d, h, q: ml });
  if (e3) return txt("No se pudo guardar: " + e3.message, 500);

  // Complemento: 40 ml o menos en las 2 h siguientes a otra toma (no cuenta como biberón)
  const last = prev[prev.length - 1];
  const complemento = ml <= 40 && !!last && t - last.t <= 120;

  // Próxima toma aproximada (para el aviso y el widget) hasta que se abra la app y la recalcule:
  // mismo intervalo que había entre el último biberón y la próxima toma estimada.
  if (!complemento && aj.next_at && h === now.h) {
    const bottles = prev.filter((r, i) => !(r.q <= 40 && i > 0 && r.t - prev[i - 1].t <= 120));
    const lb = bottles[bottles.length - 1];
    if (lb) {
      const minsHasta = Math.round((new Date(aj.next_at).getTime() - Date.now()) / 60000);
      const gap = (minutos(now.d, now.h) - lb.t) + minsHasta;
      if (gap >= 60 && gap <= 480) {
        const next = new Date(Math.floor(Date.now() / 60000) * 60000 + gap * 60000);
        const lbl = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(next);
        await admin.from("ajustes").update({ next_at: next.toISOString(), next_label: lbl, last_ml: ml }).eq("id", 1);
      }
    }
  }

  return txt(complemento
    ? `Apuntado: complemento de ${ml} ml a las ${h}.`
    : `Apuntado: biberón de ${ml} ml a las ${h}.`);
});
