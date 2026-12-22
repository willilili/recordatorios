const ZONA = "Europe/Madrid"; // La misma que usa el servidor de avisos.
const CONFIG = window.CONFIG || {};
const DEMO = !CONFIG.url || !CONFIG.clavePublica
  || (location.hostname === "localhost" && location.search === "?demo");
const $ = (id) => document.getElementById(id);

// ---------- Fechas ----------

const formato = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function partes(fecha = new Date()) {
  const p = Object.fromEntries(formato.formatToParts(fecha).map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}
function sumarDias(fecha, dias) {
  const d = new Date(fecha + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
function fechaLarga(fecha) {
  const t = new Date(fecha + "T12:00:00Z").toLocaleDateString("es-ES",
    { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return t[0].toUpperCase() + t.slice(1);
}

// ---------- Pautas (el servidor de avisos usa las mismas reglas) ----------

const DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
function toca(m, fecha) {
  const d = new Date(fecha + "T12:00:00Z");
  if (m.frecuencia === "semanal") return m.dias_semana.includes(d.getUTCDay() || 7);
  if (m.frecuencia === "mensual") {
    const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return d.getUTCDate() === Math.min(m.dia_mes, ultimo);
  }
  return true;
}
function textoPauta(m) {
  if (m.frecuencia === "semanal") return "Cada " + m.dias_semana.map((n) => DIAS[n - 1]).join(", ");
  if (m.frecuencia === "mensual") return `El día ${m.dia_mes} de cada mes`;
  return "Todos los días";
}

// ---------- Datos ----------

let sb = null;

function comprobar({ data, error }) {
  if (error) throw error;
  return data;
}

const nube = {
  async sesion() { return comprobar(await sb.auth.getSession()).session; },
  async entrar(email, password) { comprobar(await sb.auth.signInWithPassword({ email, password })); },
  async salir() { comprobar(await sb.auth.signOut({ scope: "local" })); },
  async cambiarClave(password) { comprobar(await sb.auth.updateUser({ password })); },
  async medicamentos() {
    return comprobar(await sb.from("medicamentos").select("*").eq("activo", true).order("nombre"));
  },
  async guardarMedicamento(id, datos) {
    comprobar(id
      ? await sb.from("medicamentos").update(datos).eq("id", id).select().single()
      : await sb.from("medicamentos").insert(datos).select().single());
  },
  async quitarMedicamento(id) {
    comprobar(await sb.from("medicamentos").update({ activo: false }).eq("id", id).select().single());
  },
  async tomasDesde(fecha) {
    return comprobar(await sb.from("tomas").select("*").gte("fecha", fecha)
      .order("fecha", { ascending: false }).order("hora"));
  },
  async marcar(t) {
    comprobar(await sb.from("tomas").upsert(t, { onConflict: "medicamento_id,fecha,hora", ignoreDuplicates: true }));
  },
  async desmarcar(id) { comprobar(await sb.from("tomas").delete().eq("id", id)); },
};

const demo = {
  leer: () => JSON.parse(localStorage.getItem("mis-tomas-demo") || '{"meds":[],"tomas":[]}'),
  cambiar(f) { const d = this.leer(); f(d); localStorage.setItem("mis-tomas-demo", JSON.stringify(d)); },
  async sesion() { return { user: { email: "Demostración" } }; },
  async medicamentos() {
    return this.leer().meds.filter((m) => m.activo).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  },
  async guardarMedicamento(id, datos) {
    this.cambiar((d) => id
      ? Object.assign(d.meds.find((m) => m.id === id), datos)
      : d.meds.push({ ...datos, id: crypto.randomUUID(), activo: true, creado_en: new Date().toISOString() }));
  },
  async quitarMedicamento(id) { this.cambiar((d) => { d.meds.find((m) => m.id === id).activo = false; }); },
  async tomasDesde(fecha) {
    return this.leer().tomas.filter((t) => t.fecha >= fecha)
      .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.hora.localeCompare(b.hora));
  },
  async marcar(t) {
    this.cambiar((d) => d.tomas.push({ ...t, id: crypto.randomUUID(), tomada_en: new Date().toISOString() }));
  },
  async desmarcar(id) { this.cambiar((d) => { d.tomas = d.tomas.filter((t) => t.id !== id); }); },
};

const datos = DEMO ? demo : nube;

// ---------- Utilidades de pantalla ----------

// Crea elementos sin interpretar nunca texto como HTML.
function el(etiqueta, props = {}, ...hijos) {
  const e = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...hijos.filter((h) => h !== null && h !== undefined && h !== false));
  return e;
}
let relojMensaje;
function avisar(texto) {
  $("mensaje").textContent = texto;
  $("mensaje").classList.add("visible");
  clearTimeout(relojMensaje);
  relojMensaje = setTimeout(() => $("mensaje").classList.remove("visible"), 3500);
}
function explicar(e) {
  console.error(e);
  if (!navigator.onLine) return "No hay conexión. Inténtalo cuando vuelvas a tener internet.";
  return "No se ha podido completar. Inténtalo otra vez.";
}
// Ejecuta una acción de un botón, evitando dobles pulsaciones y mostrando los errores.
const accion = (f) => async (ev) => {
  const b = ev.currentTarget;
  if (b.disabled) return;
  b.disabled = true;
  try { await f(ev); } catch (e) { avisar(explicar(e)); } finally { b.disabled = false; }
};
function marcaVisual() {
  const m = el("span", { className: "marca" });
  m.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  return m;
}

// ---------- Notificaciones ----------

const instalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const admitePush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let registro = null;
let push = null; // { endpoint, mostrar_nombre } cuando los avisos están activos

function bytes(base64url) {
  const b = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
async function suscribir() {
  const clave = comprobar(await sb.rpc("clave_publica_push"));
  if (!clave) throw new Error("Falta la clave de avisos en el servidor");
  let s = await registro.pushManager.getSubscription();
  const actual = s?.options?.applicationServerKey;
  if (actual && String(new Uint8Array(actual)) !== String(bytes(clave))) {
    await s.unsubscribe();
    s = null;
  }
  s ??= await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(clave) });
  const { endpoint, keys } = s.toJSON();
  push = comprobar(await sb.from("suscripciones")
    .upsert({ endpoint, p256dh: keys.p256dh, auth: keys.auth }, { onConflict: "endpoint" })
    .select("endpoint, mostrar_nombre").single());
}
// Al abrir la app se renueva la suscripción, por si el iPhone la ha caducado.
async function revisarPush() {
  if (DEMO || !admitePush || !registro || Notification.permission !== "granted") return;
  try { await suscribir(); } catch (e) { console.error(e); push = null; }
}
const activarPush = accion(async () => {
  const permiso = await Notification.requestPermission();
  if (permiso !== "granted") {
    avisar("El iPhone no ha dado permiso. Puedes activarlo en Ajustes > Notificaciones > Mis tomas.");
    return;
  }
  await suscribir();
  avisar("Avisos activados");
  await pintar();
});
async function desactivarPush() {
  const s = await registro?.pushManager?.getSubscription();
  if (!s) return;
  comprobar(await sb.from("suscripciones").delete().eq("endpoint", s.endpoint));
  await s.unsubscribe();
  push = null;
}
function bloqueAvisos() {
  if (DEMO) return el("div", { className: "aviso" }, el("p", {}, "Modo demostración: los datos se guardan solo aquí y no hay notificaciones."));
  if (push) return null;
  if (esIOS && !instalada) {
    return el("div", { className: "aviso" }, el("p", {},
      "Para recibir avisos, añade la app a la pantalla de inicio: en Safari, toca Compartir y luego «Añadir a pantalla de inicio». Después ábrela desde el icono."));
  }
  if (!admitePush) {
    return el("div", { className: "aviso" }, el("p", {}, "Este dispositivo no admite avisos. En iPhone hace falta iOS 16.4 o posterior."));
  }
  if (Notification.permission === "denied") {
    return el("div", { className: "aviso" }, el("p", {}, "Los avisos están bloqueados. Actívalos en Ajustes > Notificaciones > Mis tomas."));
  }
  return el("div", { className: "aviso" },
    el("p", {}, "Los avisos están desactivados en este móvil."),
    el("button", { className: "boton", onclick: activarPush }, "Activar avisos"));
}

// ---------- Vistas ----------

let vista = "hoy";
let turno = 0;

const vistas = {
  async hoy() {
    const { fecha: hoy, hora: ahora } = partes();
    const [meds, tomas] = await Promise.all([datos.medicamentos(), datos.tomasDesde(sumarDias(hoy, -3))]);
    const buscar = (m, fecha, hora) => tomas.find((t) => t.medicamento_id === m.id && t.fecha === fecha && t.hora === hora);

    const previstas = (fecha) => meds.filter((m) => toca(m, fecha)).flatMap((m) => m.horas.map((hora) => ({ m, fecha, hora, toma: buscar(m, fecha, hora) })));
    const deHoy = previstas(hoy);
    // Siguen a la vista sin marcar: las diarias de anoche, de madrugada; las semanales y mensuales, 3 días.
    const atrasadas = [-3, -2, -1].map((n) => {
      const fecha = sumarDias(hoy, n);
      return { fecha, lista: previstas(fecha).filter((x) => {
        const c = partes(new Date(x.m.creado_en));
        if (x.toma || `${c.fecha} ${c.hora}` > `${fecha} ${x.hora}`) return false;
        const diaria = !["semanal", "mensual"].includes(x.m.frecuencia);
        return diaria ? n === -1 && ahora < "06:00" && x.hora >= "18:00" : true;
      }) };
    }).filter((d) => d.lista.length > 0);

    const grupos = (lista, esAyer) => [...new Set(lista.map((x) => x.hora))].sort().map((hora) => {
      const delGrupo = lista.filter((x) => x.hora === hora);
      const pasada = esAyer || hora <= ahora;
      return el("section", { className: "grupo" + (pasada && delGrupo.some((x) => !x.toma) ? " pasada" : "") },
        el("h2", {}, hora),
        el("div", {}, ...delGrupo.map((x) => filaToma(x, pasada))));
    });

    const hechas = deHoy.filter((x) => x.toma).length;
    return [
      el("header", { className: "cabecera" },
        el("div", {}, el("p", {}, fechaLarga(hoy)), el("h1", {}, "Hoy")),
        deHoy.length > 0 && el("span", { className: "cuenta" }, `${hechas} de ${deHoy.length}`)),
      bloqueAvisos(),
      ...atrasadas.flatMap((d) => [el("h2", { className: "seccion" }, `${fechaLarga(d.fecha)}, sin marcar`), ...grupos(d.lista, true)]),
      atrasadas.length > 0 && deHoy.length > 0 && el("h2", { className: "seccion" }, "Hoy"),
      meds.length > 0 && deHoy.length === 0 && el("p", { className: "vacio" }, "Hoy no toca ninguna."),
      ...grupos(deHoy, false),
      meds.length === 0 && el("div", { className: "vacio" },
        el("p", {}, "Añade tu medicación y sus horas para ver aquí las tomas de cada día."),
        el("button", { className: "boton", onclick: () => abrirFicha() }, "Añadir medicación")),
    ];
  },

  async medicacion() {
    const meds = await datos.medicamentos();
    return [
      el("header", { className: "cabecera" }, el("h1", {}, "Medicación")),
      meds.length > 0
        ? el("div", { className: "lista" }, ...meds.map((m) =>
          el("button", { className: "fila", onclick: () => abrirFicha(m) },
            el("span", {}, el("strong", {}, m.nombre),
              ...[m.dosis, textoPauta(m), m.notas].filter(Boolean).flatMap((t) => [el("br"), el("small", {}, t)])),
            el("span", { className: "derecha" }, m.horas.join(", ")))))
        : el("p", { className: "vacio" }, "Todavía no hay ninguna."),
      el("button", { className: "boton", style: "margin-top:18px", onclick: () => abrirFicha() }, "Añadir medicación"),
    ];
  },

  async historial() {
    const tomas = await datos.tomasDesde(sumarDias(partes().fecha, -29));
    const dias = [...new Set(tomas.map((t) => t.fecha))];
    return [
      el("header", { className: "cabecera" }, el("div", {}, el("h1", {}, "Historial"), el("p", {}, "Tomas marcadas en los últimos 30 días"))),
      dias.length === 0 && el("p", { className: "vacio" }, "Aquí aparecerán las tomas que marques."),
      ...dias.flatMap((d) => [
        el("h2", { className: "seccion" }, fechaLarga(d)),
        el("div", { className: "lista" }, ...tomas.filter((t) => t.fecha === d).map((t) =>
          el("div", { className: "fila" },
            el("span", {}, el("strong", {}, t.nombre), t.dosis && el("br"), t.dosis && el("small", {}, t.dosis)),
            el("span", { className: "derecha" }, `Toma de las ${t.hora}`, el("br"), el("small", {}, `Marcada a las ${partes(new Date(t.tomada_en)).hora}`))))),
      ]),
    ];
  },

  async ajustes() {
    const sesion = await datos.sesion();
    const nombre = push && el("input", {
      type: "checkbox", checked: push.mostrar_nombre,
      onchange: async (ev) => {
        const valor = ev.target.checked;
        try {
          comprobar(await sb.from("suscripciones").update({ mostrar_nombre: valor }).eq("endpoint", push.endpoint).select().single());
          push.mostrar_nombre = valor;
        } catch (e) { ev.target.checked = !valor; avisar(explicar(e)); }
      },
    });
    return [
      el("header", { className: "cabecera" }, el("div", {}, el("h1", {}, "Ajustes"), el("p", {}, sesion.user.email))),
      bloqueAvisos(),
      push && el("h2", { className: "seccion" }, "Avisos"),
      push && el("div", { className: "lista" },
        el("label", { className: "fila", style: "font-weight:400" }, el("span", {}, "Mostrar el nombre del medicamento"), nombre),
        el("button", { className: "fila enlace", onclick: accion(async () => {
          const r = comprobar(await sb.functions.invoke("avisos", { body: {} }));
          avisar(r.enviados ? "Aviso de prueba enviado" : "No se ha podido entregar el aviso");
        }) }, "Enviar aviso de prueba")),
      push && el("p", { className: "nota" }, "Avisa a la hora y otra vez a los 15 minutos si no has marcado la toma. Un aviso puede retrasarse o fallar: si una medicación es crítica, pon también una alarma en el iPhone."),
      !DEMO && el("h2", { className: "seccion" }, "Cuenta"),
      !DEMO && el("form", { onsubmit: async (ev) => {
        ev.preventDefault();
        const campo = ev.target.elements.clave;
        if (campo.value.length < 10) return avisar("La contraseña debe tener al menos 10 caracteres");
        const b = ev.submitter ?? ev.target.querySelector("button");
        b.disabled = true;
        try { await datos.cambiarClave(campo.value); campo.value = ""; avisar("Contraseña cambiada"); }
        catch (e) { avisar(explicar(e)); }
        finally { b.disabled = false; }
      } },
        el("label", {}, "Contraseña nueva", el("input", { type: "password", name: "clave", autocomplete: "new-password" })),
        el("button", { className: "boton" }, "Cambiar contraseña")),
      !DEMO && el("button", { className: "peligro", style: "margin-top:14px", onclick: accion(async () => {
        if (!confirm("¿Cerrar sesión? Este móvil dejará de recibir avisos.")) return;
        await desactivarPush();
        await datos.salir();
        await pintar();
      }) }, "Cerrar sesión"),
    ];
  },
};

function filaToma({ m, fecha, hora, toma }, pasada) {
  const estado = toma ? `Marcada a las ${partes(new Date(toma.tomada_en)).hora}` : pasada ? "Sin marcar" : "";
  return el("button", {
    className: "toma" + (toma ? " hecha" : pasada ? " pasada" : ""),
    "aria-pressed": String(!!toma),
    onclick: accion(async () => {
      if (toma) {
        if (!confirm(`¿Desmarcar ${m.nombre} de las ${hora}?`)) return;
        await datos.desmarcar(toma.id);
      } else {
        await datos.marcar({ medicamento_id: m.id, fecha, hora, nombre: m.nombre, dosis: m.dosis });
      }
      await pintar();
    }),
  },
    el("span", { className: "datos" }, el("strong", {}, m.nombre),
      ...[m.dosis, m.notas, estado].filter(Boolean).map((t) => el("span", { className: "estado" }, t))),
    marcaVisual());
}

function vistaEntrar() {
  const error = el("p", { className: "error", role: "alert" });
  return [el("div", { className: "entrar" },
    el("h1", {}, "Mis tomas"),
    el("p", {}, "Entra para ver tu medicación."),
    el("form", { onsubmit: async (ev) => {
      ev.preventDefault();
      const { email, clave } = ev.target.elements;
      const b = ev.target.querySelector("button");
      b.disabled = true;
      error.textContent = "";
      try {
        await datos.entrar(email.value.trim(), clave.value);
        await revisarPush();
        vista = "hoy";
        await pintar();
      } catch (e) {
        error.textContent = e.code === "invalid_credentials" ? "El correo o la contraseña no son correctos." : explicar(e);
      } finally { b.disabled = false; }
    } },
      el("label", {}, "Correo", el("input", { type: "email", name: "email", autocomplete: "username", required: true })),
      el("label", {}, "Contraseña", el("input", { type: "password", name: "clave", autocomplete: "current-password", required: true })),
      error,
      el("button", { className: "boton" }, "Entrar")))];
}

async function pintar() {
  const mio = ++turno;
  let contenido;
  let dentro = true;
  try {
    dentro = !!(await datos.sesion());
    contenido = dentro ? await vistas[vista]() : vistaEntrar();
  } catch (e) {
    contenido = [el("div", { className: "vacio" }, el("p", {}, explicar(e)),
      el("button", { className: "boton", onclick: () => pintar() }, "Reintentar"))];
  }
  if (mio !== turno) return; // Ya hay otra pantalla más reciente en camino.
  $("pantalla").replaceChildren(...contenido.filter(Boolean));
  $("pestanas").hidden = !dentro;
  for (const b of $("pestanas").children) {
    if (b.dataset.vista === vista) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
}

// ---------- Ficha de medicación ----------

let editando = null;

function mostrarPauta() {
  const v = $("ficha-form").elements.frecuencia.value;
  $("ficha-semana").hidden = v !== "semanal";
  $("ficha-mes").hidden = v !== "mensual";
}
$("ficha-semana").append(...DIAS.map((d, i) => el("label", {},
  el("input", { type: "checkbox", name: "dia", value: String(i + 1), "aria-label": d }), el("span", {}, d.slice(0, 2)))));
$("ficha-form").elements.frecuencia.onchange = mostrarPauta;

function filaHora(valor) {
  const f = el("div", { className: "hora" },
    el("input", { type: "time", value: valor, "aria-label": "Hora", required: true }),
    el("button", { type: "button", onclick: () => { if ($("ficha-horas").children.length > 1) f.remove(); else avisar("Hace falta al menos una hora"); } }, "Quitar"));
  return f;
}
function abrirFicha(m = null) {
  editando = m;
  const f = $("ficha-form");
  f.reset();
  $("ficha-titulo").textContent = m ? "Editar medicación" : "Añadir medicación";
  $("ficha-quitar").hidden = !m;
  $("ficha-error").textContent = "";
  f.elements.nombre.value = m?.nombre ?? "";
  f.elements.dosis.value = m?.dosis ?? "";
  f.elements.notas.value = m?.notas ?? "";
  f.elements.frecuencia.value = m?.frecuencia ?? "diaria";
  for (const c of f.elements.dia) c.checked = (m?.dias_semana ?? []).includes(Number(c.value));
  f.elements.dia_mes.value = m?.dia_mes ?? "";
  mostrarPauta();
  $("ficha-horas").replaceChildren(...(m?.horas ?? ["09:00"]).map(filaHora));
  $("ficha").showModal();
}
$("ficha-otra").onclick = () => {
  if ($("ficha-horas").children.length < 12) $("ficha-horas").append(filaHora("21:00"));
};
$("ficha-cancelar").onclick = () => $("ficha").close();
$("ficha-form").onsubmit = async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const horas = [...new Set([...$("ficha-horas").querySelectorAll("input")].map((i) => i.value.slice(0, 5)))].sort();
  const nombre = f.elements.nombre.value.trim();
  if (!nombre) { $("ficha-error").textContent = "Escribe el nombre."; return; }
  if (horas.includes("")) { $("ficha-error").textContent = "Completa todas las horas."; return; }
  const frecuencia = f.elements.frecuencia.value;
  const dias_semana = frecuencia === "semanal" ? [...f.elements.dia].filter((c) => c.checked).map((c) => Number(c.value)) : [];
  const dia_mes = frecuencia === "mensual" ? Number(f.elements.dia_mes.value) : null;
  if (frecuencia === "semanal" && !dias_semana.length) { $("ficha-error").textContent = "Elige al menos un día de la semana."; return; }
  if (frecuencia === "mensual" && !(Number.isInteger(dia_mes) && dia_mes >= 1 && dia_mes <= 31)) { $("ficha-error").textContent = "Escribe un día del mes, del 1 al 31."; return; }
  const b = f.querySelector('[type="submit"]');
  b.disabled = true;
  try {
    await datos.guardarMedicamento(editando?.id, {
      nombre, horas, frecuencia, dias_semana, dia_mes, dosis: f.elements.dosis.value.trim(), notas: f.elements.notas.value.trim(),
    });
    $("ficha").close();
    await pintar();
  } catch (e) { $("ficha-error").textContent = explicar(e); } finally { b.disabled = false; }
};
$("ficha-quitar").onclick = accion(async () => {
  if (!confirm(`¿Quitar ${editando.nombre}? Dejará de avisar. Las tomas ya marcadas siguen en el historial.`)) return;
  await datos.quitarMedicamento(editando.id);
  $("ficha").close();
  await pintar();
});

// ---------- Arranque ----------

$("pestanas").onclick = (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  vista = b.dataset.vista;
  scrollTo(0, 0);
  pintar();
};
let listo = false;
// Al volver a la app o pasar el tiempo, la pantalla de hoy se pone al día.
const refrescar = () => {
  if (listo && !document.hidden && vista === "hoy" && !$("ficha").open && !$("pantalla").querySelector("form")) pintar();
};
document.addEventListener("visibilitychange", refrescar);
setInterval(refrescar, 60000);

async function arrancar() {
  try {
    if (!DEMO) {
      const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm");
      sb = createClient(CONFIG.url, CONFIG.clavePublica);
    }
    if ("serviceWorker" in navigator) {
      await navigator.serviceWorker.register("sw.js");
      registro = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 4000, null))]);
    }
    if (!DEMO && await datos.sesion()) await revisarPush();
  } catch (e) {
    console.error(e);
    if (!DEMO && !sb) {
      $("pantalla").replaceChildren(el("div", { className: "vacio" }, el("p", {}, explicar(e)),
        el("button", { className: "boton", onclick: () => location.reload() }, "Reintentar")));
      return;
    }
  }
  listo = true;
  await pintar();
}
arrancar();
