/** Wird der Reihe nach ausgeführt. Bestehende Einträge nie ändern, nur neue anhängen. */
export const migrations = [
  `
  do $$ begin
    if not exists (select from pg_roles where rolname = 'infradesk_tenant') then
      create role infradesk_tenant nologin;
    end if;
    -- Ein Datenbankbenutzer ohne Superuser-Rechte braucht die Mitgliedschaft für "set role"
    execute format('grant infradesk_tenant to %I', current_user);
  end $$;

  create table users (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz not null default now()
  );

  create table tenants (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    seq int not null default 0,
    created_at timestamptz not null default now()
  );

  create table entities (
    tenant_id uuid not null references tenants,
    kind text not null,
    id text not null,
    ord bigserial,
    rev int not null,
    data jsonb not null,
    primary key (tenant_id, kind, id)
  );

  create table changes (
    id bigserial primary key,
    tenant_id uuid not null references tenants,
    seq int not null,
    at timestamptz not null default now(),
    actor_id uuid not null,
    actor_name text not null,
    source text not null,
    kind text not null,
    entity_id text not null,
    before jsonb,
    after jsonb
  );
  create index changes_by_tenant on changes (tenant_id, seq desc, id);

  alter table tenants enable row level security;
  alter table entities enable row level security;
  alter table changes enable row level security;
  create policy own on tenants to infradesk_tenant using (id = current_setting('app.tenant_id')::uuid);
  create policy own on entities to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  create policy own on changes to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);

  grant select, update (name, seq) on tenants to infradesk_tenant;
  grant select, insert, update, delete on entities to infradesk_tenant;
  -- Das Protokoll lässt sich nur ergänzen, nicht ändern oder löschen
  grant select, insert on changes to infradesk_tenant;
  grant usage on sequence entities_ord_seq, changes_id_seq to infradesk_tenant;
  `,
];
