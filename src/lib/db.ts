import { Pool } from 'pg';
import type { Query } from './store-pg';
import { pgSslOption } from './pg-ssl';

/** Pooled runtime connection (Neon's pooled endpoint). Migrations use the unpooled URL instead (scripts/db-migrate.mjs). */
export const databaseUrl = () => process.env.POSTGRES_URL || process.env.DATABASE_URL || '';
let pool: Pool | null = null;
export const pgQuery: Query = async (text, params) => {
  pool ??= new Pool({ connectionString: databaseUrl(), ssl: pgSslOption(databaseUrl()), max: 3 });
  return pool.query(text, params as unknown[]);
};
