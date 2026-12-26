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
  `
  -- 'off': die KI sieht den Kunden nicht, 'propose': sie darf lesen und vorschlagen,
  -- 'log': dazu erledigte Wartungen direkt eintragen
  alter table tenants add ai text not null default 'off' check (ai in ('off', 'propose', 'log'));

  create table proposals (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants,
    source text not null,
    title text not null,
    reason text not null default '',
    status text not null default 'open' check (status in ('open', 'accepted', 'rejected', 'withdrawn')),
    rev int not null default 1,
    steps jsonb not null,
    changes jsonb not null,
    created_at timestamptz not null default now(),
    decided_at timestamptz,
    decided_by text
  );
  create index proposals_by_tenant on proposals (tenant_id, status);
  alter table proposals enable row level security;
  create policy own on proposals to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  grant select, insert, update on proposals to infradesk_tenant;
  `,
  `
  -- Antworten von endoflife.date, für alle Kunden gleich
  create table support_cycles (
    product text primary key,
    cycles jsonb not null,
    fetched_at timestamptz not null default now()
  );
  `,
  `
  create table scan_hosts (
    tenant_id uuid not null references tenants,
    key text not null,
    ip text not null,
    mac text,
    name text,
    ports jsonb not null,
    first_seen timestamptz not null default now(),
    last_seen timestamptz not null default now(),
    ignored boolean not null default false,
    primary key (tenant_id, key)
  );
  create table scans (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants,
    network text not null,
    found int not null,
    error text,
    finished_at timestamptz not null default now()
  );
  alter table scan_hosts enable row level security;
  alter table scans enable row level security;
  create policy own on scan_hosts to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  create policy own on scans to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  grant select, insert, update, delete on scan_hosts to infradesk_tenant;
  grant select, insert on scans to infradesk_tenant;
  `,
  `
  -- Solange niemand ein Passwort hat, arbeitet jeder an diesem Computer als erster Benutzer
  alter table users
    add login text,
    add password text,
    add admin boolean not null default false,
    add disabled boolean not null default false;
  create unique index users_login on users (lower(login));
  update users set admin = true;

  create table members (
    tenant_id uuid not null references tenants,
    user_id uuid not null references users,
    role text not null check (role in ('view', 'edit')),
    primary key (tenant_id, user_id)
  );

  -- Von Sitzungen, Links und Schlüsseln wird nur der Hash gespeichert
  create table sessions (
    hash text primary key,
    user_id uuid not null references users,
    created_at timestamptz not null default now(),
    used_at timestamptz not null default now()
  );
  create table invites (
    hash text primary key,
    user_id uuid not null unique references users,
    expires_at timestamptz not null
  );
  create table ai_keys (
    id uuid primary key default gen_random_uuid(),
    hash text not null unique,
    user_id uuid not null references users,
    name text not null,
    created_at timestamptz not null default now(),
    used_at timestamptz
  );
  create table access_log (
    id bigserial primary key,
    at timestamptz not null default now(),
    actor text not null,
    text text not null
  );
  `,
  `
  -- Zweiter Faktor: Geheimnis der App, der zuletzt benutzte Zeitschritt und Ersatzcodes
  alter table users
    add totp text,
    add totp_new text,
    add totp_step bigint not null default 0;
  create table recovery_codes (
    user_id uuid not null references users,
    hash text not null,
    primary key (user_id, hash)
  );
  `,
  `
  -- Anbindungen an Proxmox, Firewalls und Omada. "access" ist verschlüsselt, der Schlüssel liegt nicht in der Datenbank.
  create table connections (
    id uuid primary key,
    tenant_id uuid not null references tenants,
    kind text not null,
    host text not null,
    port int not null,
    fingerprint text,
    access text not null,
    sites jsonb,
    choices jsonb,
    found jsonb,
    fetched_at timestamptz,
    error text,
    created_at timestamptz not null default now()
  );
  create index connections_by_tenant on connections (tenant_id);
  alter table connections enable row level security;
  create policy own on connections to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  grant select, insert, update, delete on connections to infradesk_tenant;
  `,
  `
  -- Programme, die in den Netzen der Kunden laufen und sich von selbst melden
  create table agents (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants,
    name text not null,
    hash text not null unique,
    computer text,
    version text,
    networks jsonb not null default '[]',
    seen_at timestamptz,
    created_at timestamptz not null default now()
  );
  create index agents_by_tenant on agents (tenant_id);

  -- "every" sind Minuten zwischen zwei Abrufen, 0 heißt nur auf Knopfdruck
  alter table connections
    add agent_id uuid references agents,
    add every int not null default 0,
    add tried_at timestamptz,
    add failures int not null default 0;

  create table service_checks (
    tenant_id uuid not null references tenants,
    service_id text not null,
    open boolean not null,
    -- Hat schon einmal geantwortet
    known boolean not null,
    failures int not null,
    checked_at timestamptz not null default now(),
    primary key (tenant_id, service_id)
  );

  create table alerts (
    tenant_id uuid not null references tenants,
    key text not null,
    level text not null check (level in ('bad', 'warn', 'info')),
    title text not null,
    text text not null,
    target jsonb,
    since timestamptz not null default now(),
    resolved_at timestamptz,
    muted_by text,
    primary key (tenant_id, key)
  );

  alter table agents enable row level security;
  alter table service_checks enable row level security;
  alter table alerts enable row level security;
  create policy own on agents to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  create policy own on service_checks to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  create policy own on alerts to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  grant select, insert, update, delete on agents, service_checks, alerts to infradesk_tenant;
  `,
  `
  -- Anmeldung über einen fremden Anbieter (OpenID Connect). "secret" ist verschlüsselt wie bei den Anbindungen.
  -- "mfa": der Anbieter prüft den zweiten Faktor, InfraDesk fragt dann nicht noch einmal
  create table sso_providers (
    id uuid primary key,
    name text not null,
    issuer text not null,
    client_id text not null,
    secret text not null,
    mfa boolean not null,
    created_at timestamptz not null default now()
  );
  -- "subject" ist die feste Kennung beim Anbieter. "label" (meist die E-Mail-Adresse) dient nur der Anzeige.
  create table sso_identities (
    provider_id uuid not null references sso_providers on delete cascade,
    subject text not null,
    user_id uuid not null references users,
    label text not null,
    primary key (provider_id, subject),
    unique (provider_id, user_id)
  );
  -- "pending": beim Anbieter angemeldet, aber der Code aus der App fehlt noch
  alter table sessions
    add provider_id uuid references sso_providers on delete cascade,
    add pending boolean not null default false;
  `,
  `
  -- Inhalt von Fotos und Dokumenten. Name und Zuordnung stehen im Plan (entities, kind 'file').
  -- "removed_at" ist gesetzt, solange kein Plan darauf verweist. Nach einer Frist wird der Inhalt gelöscht.
  create table files (
    tenant_id uuid not null references tenants,
    id text not null,
    type text not null,
    size int not null,
    data bytea not null,
    created_at timestamptz not null default now(),
    removed_at timestamptz default now(),
    primary key (tenant_id, id)
  );
  -- Fotos und PDFs sind schon komprimiert
  alter table files alter column data set storage external;
  alter table files enable row level security;
  create policy own on files to infradesk_tenant using (tenant_id = current_setting('app.tenant_id')::uuid);
  grant select, insert, update (removed_at), delete on files to infradesk_tenant;
  `,
];
