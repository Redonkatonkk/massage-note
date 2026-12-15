-- Emit schema metadata only. Run against a migrated PostgreSQL database.
WITH business_tables AS (
  SELECT c.oid, c.relname, c.relacl
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'
), inventory AS (
  SELECT t.relname, jsonb_build_object(
    'table', t.relname,
    'columns', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'column', a.attname,
        'type', format_type(a.atttypid, a.atttypmod),
        'required', a.attnotnull,
        'default', pg_get_expr(d.adbin, d.adrelid),
        'identity', a.attidentity
      ) ORDER BY a.attnum)
      FROM pg_attribute a
      LEFT JOIN pg_attrdef d ON (d.adrelid, d.adnum) = (a.attrelid, a.attnum)
      WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    ), '[]'::jsonb),
    'constraints', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', c.conname, 'definition', pg_get_constraintdef(c.oid)) ORDER BY c.conname)
      FROM pg_constraint c WHERE c.conrelid = t.oid
    ), '[]'::jsonb),
    'indexes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', i.indexname, 'definition', i.indexdef) ORDER BY i.indexname)
      FROM pg_indexes i WHERE i.schemaname = 'public' AND i.tablename = t.relname
    ), '[]'::jsonb),
    'triggers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'name', g.tgname, 'definition', pg_get_triggerdef(g.oid), 'function', pg_get_functiondef(g.tgfoid)
      ) ORDER BY g.tgname)
      FROM pg_trigger g WHERE g.tgrelid = t.oid AND NOT g.tgisinternal
    ), '[]'::jsonb),
    'grants', COALESCE((
      SELECT jsonb_agg(permission::text ORDER BY permission::text) FROM unnest(t.relacl) permission
    ), '[]'::jsonb)
  ) AS definition FROM business_tables t
)
SELECT jsonb_build_object(
  'version', 1,
  'tables', COALESCE(jsonb_agg(definition ORDER BY relname), '[]'::jsonb)
) FROM inventory;
