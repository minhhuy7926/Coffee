CREATE TABLE daily_order_numbers (
    order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
    order_day TEXT NOT NULL,
    sequence INTEGER NOT NULL CHECK(sequence > 0),
    UNIQUE(order_day, sequence)
) STRICT;

-- SQLite serializes writers. The reservation and order commit or roll back together.
-- The timestamp is the one persisted on the order, including at local midnight.
CREATE TRIGGER reserve_daily_order_number AFTER INSERT ON orders
BEGIN
    INSERT INTO daily_order_numbers(order_id, order_day, sequence)
    SELECT NEW.order_id, date(NEW.created_at, '+7 hours'), coalesce(max(sequence), 0) + 1
    FROM daily_order_numbers WHERE order_day = date(NEW.created_at, '+7 hours');
END;

CREATE VIEW orders_for_display AS
SELECT o.*, o.rowid AS creation_rowid,
       coalesce(n.order_day, date(o.created_at, '+7 hours'), '') AS order_day,
       CASE WHEN n.sequence IS NULL THEN o.order_code
            ELSE printf('OR%03d', n.sequence) END AS display_code
FROM orders o LEFT JOIN daily_order_numbers n ON n.order_id = o.order_id;
