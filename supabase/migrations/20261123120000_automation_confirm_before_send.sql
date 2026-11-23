-- An automation can ask the agent before it sends: when a lead is moved by a person (a status or a stage),
-- the message opens ready to read / edit / send instead of going out by itself.
alter table automations add column if not exists confirm_before_send boolean not null default false;
