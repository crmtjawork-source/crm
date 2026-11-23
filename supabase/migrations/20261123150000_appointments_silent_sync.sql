-- Meetings brought in from an old calendar: sync them to Google without inviting anyone.
alter table appointments add column if not exists silent_sync boolean not null default false;
