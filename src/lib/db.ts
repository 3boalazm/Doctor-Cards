import { Pool } from 'pg';
import type { Query, TransactionRunner } from './store-pg';
import { pgConnectionConfig } from './pg-ssl';

/** Pooled runtime connection (Neon's pooled endpoint). Migrations use the unpooled URL instead (scripts/db-migrate.mjs). */
export const databaseUrl = () => process.env.POSTGRES_URL || process.env.DATABASE_URL || '';
let pool: Pool | null = null;
// pgConnectionConfig throws INSECURE_DATABASE_TLS for URLs that try to weaken TLS — fail closed, per call.
const getPool = () => (pool ??= new Pool({ ...pgConnectionConfig(databaseUrl()), max: 3 }));

export const pgQuery: Query = async (text, params) => getPool().query(text, params as unknown[]);

/** One transaction on one checked-out pool connection (used for runtime migrations). */
export const pgTransaction: TransactionRunner = async (fn) => {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn((text, params) => client.query(text, params as unknown[]));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined); // the original error is rethrown
    throw error;
  } finally {
    client.release();
  }
};
