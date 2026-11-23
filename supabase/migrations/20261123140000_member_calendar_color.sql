-- Each team member has a colour on the company Google Calendar, so a glance shows whose meeting it is.
-- 1..11 = Google Calendar's event colours (lavender, sage, grape, flamingo, banana, tangerine, peacock, graphite, blueberry, basil, tomato).
alter table memberships add column if not exists calendar_color smallint check (calendar_color between 1 and 11);
