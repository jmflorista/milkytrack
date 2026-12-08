// Milky Track · widget de pantalla de bloqueo para Scriptable (iOS 16 o superior)
// Muestra cómo va el día: ml y tomas, comparación con lo habitual a esta hora y la última toma.

const ENDPOINT = "https://sprugeomabcgzipewmun.supabase.co/functions/v1/enviar-push";
const SECRET = "PEGA_AQUI_TU_CLAVE"; // Supabase → Table Editor → push_cfg → cron_secret. No la compartas.

const fm = FileManager.local();
const CACHE = fm.joinPath(fm.documentsDirectory(), "milkytrack-estado.json");

async function cargar() {
  try {
    const r = new Request(ENDPOINT);
    r.method = "POST";
    r.headers = { "Content-Type": "application/json", "x-cron-secret": SECRET };
    r.body = JSON.stringify({ action: "estado" });
    r.timeoutInterval = 15;
    const j = await r.loadJSON();
    if (j.error || j.ml == null) throw new Error(j.error || "sin datos");
    fm.writeString(CACHE, JSON.stringify(j));
    return j;
  } catch (e) {
    if (fm.fileExists(CACHE)) return Object.assign(JSON.parse(fm.readString(CACHE)), { viejo: true });
    return null;
  }
}

const sg = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
const hh = (m) => (m < 60 ? Math.round(m) + " min" : Math.floor(m / 60) + "h" + String(Math.round(m) % 60).padStart(2, "0"));

function anillo(progreso, texto) {
  const S = 100, c = S / 2, rad = 40, ctx = new DrawContext();
  ctx.size = new Size(S, S);
  ctx.opaque = false;
  ctx.setLineWidth(9);
  ctx.setStrokeColor(new Color("#ffffff", 0.28));
  ctx.strokeEllipse(new Rect(c - rad, c - rad, rad * 2, rad * 2));
  const p = Math.max(0.02, Math.min(1, progreso)), n = Math.max(2, Math.round(60 * p));
  const trazo = new Path();
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * p * i) / n;
    const pt = new Point(c + rad * Math.cos(a), c + rad * Math.sin(a));
    if (i === 0) trazo.move(pt); else trazo.addLine(pt);
  }
  ctx.addPath(trazo);
  ctx.setStrokeColor(Color.white());
  ctx.strokePath();
  ctx.setTextAlignedCenter();
  ctx.setTextColor(Color.white());
  ctx.setFont(Font.boldSystemFont(texto.length > 3 ? 24 : 28));
  ctx.drawTextInRect(texto, new Rect(0, 33, S, 34));
  return ctx.getImage();
}

function linea(w, texto, negrita) {
  const t = w.addText(texto);
  t.font = negrita ? Font.boldSystemFont(14) : Font.systemFont(12);
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  return t;
}

const d = await cargar();
const familia = config.widgetFamily || "accessoryRectangular";
const w = new ListWidget();
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

if (!d) {
  linea(w, "Milky Track", true);
  linea(w, "Sin datos todavía");
} else if (familia === "accessoryInline") {
  w.addText("🍼 " + d.ml + " ml · " + d.tomas + (d.tomas === 1 ? " toma" : " tomas") +
    (d.dif_ml != null ? " · " + sg(d.dif_ml) + Math.abs(d.dif_ml) : ""));
} else if (familia === "accessoryCircular") {
  const ref = d.tipico_dia_ml || d.esperado_ml || 1;
  const img = w.addImage(anillo(d.ml / ref, String(d.ml)));
  img.centerAlignImage();
} else {
  linea(w, "🍼 " + d.ml + " ml · " + d.tomas + (d.tomas === 1 ? " toma" : " tomas"), true);
  // Próxima: la prevista por la app; si no hay, última + intervalo medio de hoy (~)
  let prox = d.proxima, est = false;
  if (!prox && d.ultima && d.gap_medio_min) {
    const [h, m] = d.ultima.hora.split(":").map(Number);
    const t = (h * 60 + m + d.gap_medio_min) % 1440;
    prox = String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
    est = true;
  }
  let falta = "";
  const mt = prox && /(\d{1,2}):(\d{2})/.exec(prox);
  if (mt) {
    const ahora = new Date();
    let dif = Number(mt[1]) * 60 + Number(mt[2]) - (ahora.getHours() * 60 + ahora.getMinutes());
    if (dif < -720) dif += 1440;
    falta = dif <= 0 ? " (ya toca)" : " (" + hh(dif) + ")";
  }
  linea(w, "Última toma: " + (d.ultima ? d.ultima.hora : "–") + (d.viejo ? " *" : ""));
  linea(w, "Próxima toma: " + (prox ? (est ? "~" : "") + prox + falta : "–"));
}

if (config.runsInWidget) {
  Script.setWidget(w);
} else if (familia === "accessoryCircular") {
  await w.presentAccessoryCircular();
} else if (familia === "accessoryInline") {
  await w.presentAccessoryInline();
} else {
  await w.presentAccessoryRectangular();
}
Script.complete();
