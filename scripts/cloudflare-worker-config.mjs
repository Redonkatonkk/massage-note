// The generated production Worker configuration. It is rebuilt from the committed apps/cloudflare/wrangler.jsonc on
// every deployment, so every production setting must be set here: a setting only edited into the generated
// (gitignored) wrangler.production.jsonc is dropped by the next deployment.
export function productionWorkerConfig(
  base,
  { workerName, databaseName, databaseId, origin, routes },
) {
  return {
    ...base,
    $schema: "../../node_modules/wrangler/config-schema.json",
    name: workerName,
    workers_dev: true,
    preview_urls: false,
    observability: { enabled: true },
    // Smart Placement runs the Worker next to the D1 primary, so each sequential D1 call costs a short hop instead of
    // a round trip from the visitor's edge.
    placement: { mode: "smart" },
    d1_databases: [
      {
        binding: "DB",
        database_name: databaseName,
        database_id: databaseId,
        migrations_dir: "migrations",
      },
    ],
    vars: { ...(origin && { WEB_ORIGIN: origin }) },
    ...(routes && { routes }),
  };
}
