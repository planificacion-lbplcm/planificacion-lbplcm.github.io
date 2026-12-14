-- ════════════════════════════════════════════════════════════════
--  LBPLCM · Planillas Curriculares en Supabase
--  Ejecutar completo en: Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1. Perfiles (roles). Solo el administrador los edita desde el panel de Supabase.
create table if not exists public.perfiles (
  email      text primary key,
  nombre     text,
  rol        text not null default 'docente' check (rol in ('docente','utp','admin')),
  created_at timestamptz not null default now()
);

-- 2. Planillas: una fila por docente + planilla + curso + año
create table if not exists public.planillas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email       text not null default (auth.jwt() ->> 'email'),
  planilla    text not null,              -- ej: LenguaLiteratura_1Medio
  asignatura  text,
  nivel       text,
  curso       text not null,              -- ej: 1° Medio A
  anio        int  not null,
  data        jsonb not null,
  version     int  not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, planilla, curso, anio)
);
create index if not exists planillas_email_idx on public.planillas (email);

-- 3. Historial de versiones (copia automática, máx. 1 cada 15 min, se guardan las últimas 40)
create table if not exists public.planillas_versiones (
  id          bigserial primary key,
  planilla_id uuid not null references public.planillas(id) on delete cascade,
  version     int,
  data        jsonb not null,
  guardado    timestamptz not null default now()
);
create index if not exists versiones_planilla_idx on public.planillas_versiones (planilla_id, guardado desc);

-- 4. Funciones de apoyo
create or replace function public.es_slepm() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'email', '') ilike '%@slepm.cl'
$$;

-- (es_utp se movió al esquema privado: ver migración es_utp_schema_privado)
create or replace function public.es_utp() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles
                 where email = auth.jwt() ->> 'email' and rol in ('utp','admin'))
$$;

create or replace function public.planillas_antes_de_actualizar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.version    := old.version + 1;
  new.user_id    := old.user_id;   -- nadie puede cambiar el dueño
  new.email      := old.email;
  if not exists (select 1 from planillas_versiones
                 where planilla_id = old.id and guardado > now() - interval '15 minutes') then
    insert into planillas_versiones (planilla_id, version, data) values (old.id, old.version, old.data);
    delete from planillas_versiones where planilla_id = old.id and id not in (
      select id from planillas_versiones where planilla_id = old.id order by guardado desc limit 40);
  end if;
  return new;
end $$;

drop trigger if exists trg_planillas_update on public.planillas;
create trigger trg_planillas_update before update on public.planillas
for each row execute function public.planillas_antes_de_actualizar();

-- 5. Seguridad por filas (RLS)
alter table public.perfiles            enable row level security;
alter table public.planillas           enable row level security;
alter table public.planillas_versiones enable row level security;

drop policy if exists "perfil propio o utp"   on public.perfiles;
create policy "perfil propio o utp" on public.perfiles for select
  using (email = auth.jwt() ->> 'email' or public.es_utp());

drop policy if exists "ver planillas"        on public.planillas;
drop policy if exists "crear planillas"      on public.planillas;
drop policy if exists "editar planillas"     on public.planillas;
drop policy if exists "borrar planillas"     on public.planillas;
create policy "ver planillas" on public.planillas for select
  using (public.es_slepm() and (user_id = auth.uid() or public.es_utp()));
create policy "crear planillas" on public.planillas for insert
  with check (public.es_slepm() and user_id = auth.uid());
create policy "editar planillas" on public.planillas for update
  using (public.es_slepm() and user_id = auth.uid())
  with check (user_id = auth.uid());
create policy "borrar planillas" on public.planillas for delete
  using (user_id = auth.uid());

drop policy if exists "ver versiones" on public.planillas_versiones;
create policy "ver versiones" on public.planillas_versiones for select
  using (exists (select 1 from public.planillas p where p.id = planilla_id
                 and (p.user_id = auth.uid() or public.es_utp())));

-- 6. Vista de avance para UTP / jefatura (respeta RLS de planillas)
create or replace view public.avance_planillas with (security_invoker = true) as
select email, planilla, asignatura, nivel, curso, anio, version, updated_at,
       jsonb_array_length(coalesce(data->'sesiones', '[]'::jsonb)) as sesiones
from public.planillas;

-- 7. Primer administrador
insert into public.perfiles (email, nombre, rol)
values ('cesar.maldonado@slepm.cl', 'César Maldonado', 'admin')
on conflict (email) do update set rol = 'admin';

-- ════════════════════════════════════════════════════════════════
--  Diciembre 2026 · asignaciones de UTP, roles y fecha de inicio
--  (ya aplicado en el proyecto planificacion-lbplcm)
-- ════════════════════════════════════════════════════════════════
create or replace function privado.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles
                 where email = lower(auth.jwt() ->> 'email') and rol = 'admin')
$$;
alter table public.planillas add column if not exists fecha_inicio date;
create table if not exists public.asignaciones (
  id uuid primary key default gen_random_uuid(),
  anio int not null, planilla text not null, asignatura text not null,
  modulo text not null default '', nivel text not null, curso text not null,
  docente_email text not null references public.perfiles(email) on update cascade on delete cascade
                check (docente_email ilike '%@slepm.cl'),
  asignado_por text not null default lower(auth.jwt() ->> 'email'),
  created_at timestamptz not null default now(),
  unique (anio, planilla, modulo, curso));
alter table public.asignaciones enable row level security;
-- Reglas: el docente ve sus asignaciones; UTP/admin crean, editan y borran.
-- UTP agrega docentes; solo admin otorga roles utp/admin o quita perfiles.
-- Un docente solo puede crear planillas de un curso que UTP le asignó.
insert into public.perfiles (email, nombre, rol) values
 ('cesar.maldonado@slepm.cl','César Maldonado','admin'),
 ('direccion.lbplcm@slepm.cl','Dirección LBPLCM','admin'),
 ('utp.lbplcm@slepm.cl','UTP LBPLCM','admin')
on conflict (email) do update set rol = 'admin';

-- ═══ Horarios y co-docencia (dic 2026) ═══
alter table public.asignaciones drop constraint if exists asignaciones_anio_planilla_modulo_curso_key;
alter table public.asignaciones add constraint asignaciones_slot_docente_key unique (anio, planilla, modulo, curso, docente_email);
alter table public.asignaciones add column if not exists origen text not null default 'manual';
alter table public.asignaciones add column if not exists horas_semana numeric;
create table if not exists public.horarios (
  id uuid primary key default gen_random_uuid(), anio integer not null, hoja text not null,
  docente_nombre text not null, docente_email text references public.perfiles(email) on update cascade on delete set null,
  bloques jsonb not null default '[]'::jsonb, carga jsonb not null default '[]'::jsonb,
  importado_por text not null default (lower(auth.jwt() ->> 'email')), updated_at timestamptz not null default now(),
  unique (anio, hoja));
alter table public.horarios enable row level security;
create policy "ver horario propio o utp" on public.horarios for select to authenticated using (docente_email = (select lower(auth.jwt() ->> 'email')) or (select privado.es_utp()));
create policy "utp crea horarios" on public.horarios for insert to authenticated with check ((select privado.es_utp()));
create policy "utp edita horarios" on public.horarios for update to authenticated using ((select privado.es_utp())) with check ((select privado.es_utp()));
create policy "utp borra horarios" on public.horarios for delete to authenticated using ((select privado.es_utp()));

-- ═══ Titular / reemplazo (dic 2026) ═══
alter table public.asignaciones add column if not exists tipo text not null default 'titular' check (tipo in ('titular','reemplazo'));
create or replace function public.perfiles_sin_cuenta() returns table(email text, nombre text) language sql stable security definer set search_path = '' as $$
  select p.email, p.nombre from public.perfiles p where (select privado.es_utp()) and not exists (select 1 from auth.users u where lower(u.email) = lower(p.email)) order by p.nombre; $$;
revoke all on function public.perfiles_sin_cuenta() from public, anon; grant execute on function public.perfiles_sin_cuenta() to authenticated;

-- ═══ Puesta en marcha de cuentas (dic 2026) ═══
-- Para UTP: quién ya ingresó y creó su contraseña, quién sigue con la clave provisoria y su último ingreso.
create or replace function public.perfiles_estado_cuenta() returns table(email text, debe_cambiar boolean, ultimo_ingreso timestamptz, clave_fecha timestamptz) language sql stable security definer set search_path = '' as $$
  select lower(u.email)::text,
         coalesce((u.raw_user_meta_data ->> 'debe_cambiar')::boolean, false),
         u.last_sign_in_at,
         nullif(u.raw_user_meta_data ->> 'clave_fecha', '')::timestamptz
  from auth.users u
  where (select privado.es_utp()) and u.email is not null; $$;
revoke all on function public.perfiles_estado_cuenta() from public, anon; grant execute on function public.perfiles_estado_cuenta() to authenticated;
