// Decides which persistence backend the app may use. Kept free of imports so tests can load it directly.
//
// - 'postgres'   a connection string is configured (Vercel Production today).
// - 'local-json' no connection string and NOT on a Vercel deployment: the dev/test JSON file adapter.
// - 'missing'    no connection string ON a Vercel deployment (production or preview). The JSON adapter
//                is refused here: on serverless it would write to an ephemeral/read-only filesystem and
//                silently lose data. Store calls fail loudly instead (see store.ts).
export type PersistenceMode = 'postgres' | 'local-json' | 'missing';

export function resolvePersistence(databaseUrl: string, vercelEnv: string | undefined): PersistenceMode {
  if (databaseUrl) return 'postgres';
  return vercelEnv === 'production' || vercelEnv === 'preview' ? 'missing' : 'local-json';
}

export const PERSISTENCE_NOT_CONFIGURED =
  'PERSISTENCE_NOT_CONFIGURED: no POSTGRES_URL / DATABASE_URL on this Vercel deployment. '
  + 'Refusing to fall back to the local JSON file store, which would lose data on serverless.';
