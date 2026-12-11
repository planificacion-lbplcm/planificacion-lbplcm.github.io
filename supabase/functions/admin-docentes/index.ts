// LBPLCM · Cuentas de docentes creadas por UTP o administración.
// Acciones: "crear" (cuenta nueva o, si ya existe, restablece su clave) y "restablecer".
// La clave queda marcada como provisoria: el docente debe cambiarla al primer ingreso.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DOMINIO = "@slepm.cl";
const ROLES = ["docente", "utp", "admin"];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  // 1. Quién llama: debe ser UTP o administrador
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: quien, error: eQuien } = await admin.auth.getUser(token);
  if (eQuien || !quien?.user?.email) return json({ error: "Sesión no válida. Vuelve a ingresar." }, 401);
  const mio = quien.user.email.toLowerCase();
  const { data: p } = await admin.from("perfiles").select("rol").eq("email", mio).maybeSingle();
  const rolQuien = p?.rol;
  if (rolQuien !== "utp" && rolQuien !== "admin") return json({ error: "Solo UTP o administración pueden gestionar cuentas." }, 403);

  // 2. Datos pedidos
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Solicitud inválida" }, 400); }
  const accion = String(body.accion || "");
  const lista: any[] = Array.isArray(body.docentes) ? body.docentes : [body];
  if (!["crear", "restablecer"].includes(accion)) return json({ error: "Acción desconocida" }, 400);
  if (lista.length > 200) return json({ error: "Máximo 200 docentes por vez" }, 400);

  // Usuarios existentes (por correo)
  const existentes = new Map<string, string>();
  for (let page = 1; page < 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return json({ error: "No se pudo leer la lista de cuentas" }, 500);
    data.users.forEach((u) => u.email && existentes.set(u.email.toLowerCase(), u.id));
    if (data.users.length < 1000) break;
  }

  const resultados: any[] = [];
  for (const d of lista) {
    const email = String(d.email || "").trim().toLowerCase();
    const clave = String(d.clave || "");
    const nombre = d.nombre ? String(d.nombre).trim().slice(0, 120) : null;
    let rol = ROLES.includes(d.rol) ? d.rol : "docente";
    const r: any = { email };
    try {
      if (!email.endsWith(DOMINIO) || !/^[^@\s]+@slepm\.cl$/.test(email)) throw new Error("Solo correos " + DOMINIO);
      if (clave.length < 8) throw new Error("La clave provisoria debe tener al menos 8 caracteres");
      if (email === mio && accion === "restablecer") throw new Error("No puedes restablecer tu propia clave aquí");
      if (rol !== "docente" && rolQuien !== "admin") rol = "docente";

      // Perfil (UTP no puede tocar a un administrador)
      const { data: actual } = await admin.from("perfiles").select("rol,nombre").eq("email", email).maybeSingle();
      if (actual && actual.rol === "admin" && rolQuien !== "admin") throw new Error("Solo un administrador puede modificar a otro administrador");
      if (accion === "crear") {
        const fila: any = { email, rol: actual && rolQuien !== "admin" ? actual.rol : rol };
        if (nombre) fila.nombre = nombre; else if (actual) fila.nombre = actual.nombre;
        const { error } = await admin.from("perfiles").upsert(fila, { onConflict: "email" });
        if (error) throw new Error("No se pudo guardar el perfil");
      } else if (!actual) throw new Error("Ese correo no está registrado");

      // Cuenta de acceso con clave provisoria
      const meta = { debe_cambiar: true, clave_por: mio, clave_fecha: new Date().toISOString() };
      const id = existentes.get(email);
      if (id) {
        const { error } = await admin.auth.admin.updateUserById(id, { password: clave, email_confirm: true, user_metadata: meta });
        if (error) throw new Error(error.message);
        r.estado = accion === "crear" ? "existía: clave restablecida" : "clave restablecida";
      } else {
        if (accion === "restablecer") throw new Error("Ese docente aún no tiene cuenta. Usa «Agregar».");
        const { error } = await admin.auth.admin.createUser({ email, password: clave, email_confirm: true, user_metadata: meta });
        if (error) throw new Error(error.message);
        r.estado = "cuenta creada";
      }
      r.ok = true;
    } catch (e) {
      r.ok = false; r.error = (e as Error).message;
    }
    resultados.push(r);
  }
  return json({ resultados });
});
