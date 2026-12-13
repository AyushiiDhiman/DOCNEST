-- DocNest schema. Idempotent: the server runs this at startup.
-- Relationships are enforced by foreign keys, so deleting a document
-- cleans up its versions, share entries and checklist links in one step.

create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null,
  name          text not null default '',
  password_hash text not null,
  created_at    timestamptz not null default now()
);
create unique index if not exists users_email_key on users (lower(email));

create table if not exists documents (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references users(id) on delete cascade,
  name             text not null check (char_length(name) between 1 and 200),
  category         text not null default 'Uncategorised' check (char_length(category) between 1 and 60),
  doc_type         text not null default 'other',
  class_confidence real not null default 0,
  class_matched    text[] not null default '{}',
  tags             text[] not null default '{}',
  storage_key      text not null,
  wrapped_key      text not null,
  sha256           char(64) not null,
  hmac             text not null,
  size             bigint not null check (size >= 0),
  mime_type        text not null check (mime_type in ('application/pdf','image/jpeg','image/png')),
  original_name    text not null default '',
  file_uploaded_at timestamptz not null default now(),
  ocr_text         text not null default '',
  ocr_status       text not null default 'pending' check (ocr_status in ('pending','done','skipped','failed')),
  ocr_note         text not null default '',
  issue_date       date,
  expiry_date      date,
  ambiguous_dates  boolean not null default false,
  confirmed        boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint dates_in_order check (issue_date is null or expiry_date is null or expiry_date >= issue_date),
  search tsvector generated always as (
    to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(category,'') || ' ' || coalesce(ocr_text,''))
  ) stored
);
create unique index if not exists documents_owner_sha_key on documents (owner_id, sha256);
create index if not exists documents_owner_updated on documents (owner_id, updated_at desc);
create index if not exists documents_search on documents using gin (search);

create table if not exists document_versions (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null references documents(id) on delete cascade,
  version_no    int  not null,
  storage_key   text not null,
  wrapped_key   text not null,
  sha256        char(64) not null,
  hmac          text not null,
  size          bigint not null,
  mime_type     text not null,
  original_name text not null default '',
  uploaded_at   timestamptz not null,
  unique (document_id, version_no)
);

create table if not exists bundles (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 120),
  template_id text,
  deadline    date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists bundles_owner on bundles (owner_id, updated_at desc);

create table if not exists bundle_items (
  bundle_id   uuid not null references bundles(id) on delete cascade,
  key         text not null,
  position    int  not null,
  label       text not null,
  doc_types   text[] not null default '{}',
  profile     text not null default 'original',
  document_id uuid references documents(id) on delete set null,
  primary key (bundle_id, key)
);

create table if not exists share_links (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references users(id) on delete cascade,
  token_hash   text not null unique,
  purpose      text not null check (char_length(purpose) between 3 and 200),
  permission   text not null default 'view' check (permission in ('view','download')),
  expires_at   timestamptz not null,
  revoked      boolean not null default false,
  access_count int not null default 0,
  created_at   timestamptz not null default now()
);
create index if not exists share_links_owner on share_links (owner_id, created_at desc);

create table if not exists share_link_docs (
  share_id    uuid not null references share_links(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  primary key (share_id, document_id)
);

create table if not exists share_access_log (
  id          bigserial primary key,
  share_id    uuid not null references share_links(id) on delete cascade,
  at          timestamptz not null default now(),
  ip          text not null default '',
  action      text not null,
  document_id uuid
);
create index if not exists share_access_share on share_access_log (share_id, at desc);

-- Hash-chained activity log. (user_id, seq) is unique, so two writers can
-- never claim the same position in a user's chain.
create table if not exists audit_log (
  user_id     uuid not null references users(id) on delete cascade,
  seq         int  not null,
  action      text not null,
  target_type text not null default '',
  target_id   text not null default '',
  meta        jsonb not null default '{}',
  ts          timestamptz not null,
  prev_hash   text not null default '',
  hash        text not null,
  primary key (user_id, seq)
);
