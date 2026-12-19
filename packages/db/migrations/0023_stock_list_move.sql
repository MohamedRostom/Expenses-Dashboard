WITH items AS (
  SELECT w.user_id, e.id AS listing_id, w.position AS wpos, e.ord
  FROM widgets w
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(w.settings->'listings') = 'array' THEN w.settings->'listings' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS e(id, ord)
  JOIN stock_listings l ON l.id = e.id
  WHERE w.kind = 'stocks'
), firsts AS (
  SELECT DISTINCT ON (user_id, listing_id) user_id, listing_id, wpos, ord
  FROM items ORDER BY user_id, listing_id, wpos, ord
), ranked AS (
  SELECT user_id, listing_id, row_number() OVER (PARTITION BY user_id ORDER BY wpos, ord) AS rn
  FROM firsts
)
INSERT INTO stock_list_entries (user_id, listing_id, position)
SELECT user_id, listing_id, (rn - 1)::int FROM ranked WHERE rn <= 15
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE users u SET stocks_period = w.settings->>'period'
FROM (SELECT DISTINCT ON (user_id) user_id, settings FROM widgets
      WHERE kind = 'stocks' ORDER BY user_id, position) w
WHERE u.id = w.user_id AND w.settings->>'period' IN ('1W','1M','6M','1Y');
--> statement-breakpoint
UPDATE widgets SET settings = settings - 'listings' - 'period' WHERE kind = 'stocks' AND jsonb_typeof(settings) = 'object';
