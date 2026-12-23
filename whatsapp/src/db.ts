import { Pool, QueryResult } from 'pg';
import dotenv from 'dotenv';
import { createLogger } from './logger';

dotenv.config();

const logger = createLogger('db');

let pool: Pool | undefined;

// The pool is created on first use so that importing this module never needs
// a database, and so a missing DATABASE_URL fails closed instead of silently
// falling back to a well-known local credential (see envGuard.ts).
function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (connectionString === undefined || connectionString === '') {
      throw new Error('DATABASE_URL must be set; refusing to use an unsafe database default');
    }
    pool = new Pool({ connectionString });
    pool.on('error', (err): void => { logger.error({ err }, 'pg pool error'); });
  }
  return pool;
}

export const query = (text: string, params?: unknown[]): Promise<QueryResult> => getPool().query(text, params);
