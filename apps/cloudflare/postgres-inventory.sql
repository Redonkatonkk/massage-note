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
        'identity', a.attidentity,
        'sequence', pg_get_serial_sequence(format('%I.%I', 'public', t.relname), a.attname),
        'enum', (SELECT jsonb_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid)
      ) ORDER BY a.attnum)
      FROM pg_attribute a
      LEFT JOIN pg_attrdef d ON (d.adrelid, d.adnum) = (a.attrelid, a.attnum)
      WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    ), '[]'::jsonb),
    'constraints', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'name', c.conname,
        'kind', c.contype,
        'definition', pg_get_constraintdef(c.oid),
        'columns', (SELECT jsonb_agg(a.attname ORDER BY key.ordinality)
          FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = key.attnum),
        'references', (SELECT pc.relname FROM pg_class pc WHERE pc.oid = c.confrelid),
        'referenceColumns', (SELECT jsonb_agg(a.attname ORDER BY key.ordinality)
          FROM unnest(c.confkey) WITH ORDINALITY AS key(attnum, ordinality)
          JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = key.attnum),
        'match', c.confmatchtype
      ) ORDER BY c.conname)
      FROM pg_constraint c WHERE c.conrelid = t.oid
    ), '[]'::jsonb),
    'indexes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', i.relname, 'definition', pg_get_indexdef(x.indexrelid)) ORDER BY i.relname)
      FROM pg_index x JOIN pg_class i ON x.indexrelid = i.oid
      WHERE x.indrelid = t.oid AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid AND c.contype IN ('p', 'u', 'x'))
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
  'version', 2,
  'tables', COALESCE(jsonb_agg(definition ORDER BY relname), '[]'::jsonb)
) FROM inventory;
