-- The full-time rotation reads each dispatch candidate's latest earlier board by walking back from the date until the
-- candidate appears. Someone with no earlier visible row (a new employee) would walk the store's whole board history;
-- this index answers "has any visible row" first. It holds one entry per visible board row. It is keyed by membership
-- alone so that reads of one board's rows keep using (board_id, membership_id) even without statistics.
CREATE INDEX daily_employee_rows_visible_member ON daily_employee_rows (membership_id) WHERE is_hidden = 0;

-- Statistics for the new index.
ANALYZE;
