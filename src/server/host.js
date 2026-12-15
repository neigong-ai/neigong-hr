import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createHost } from 'neigong-data';
import { ensureHrSchema } from '../core/hr-schema.js';
import { createHrDomainPlugin } from '../api/hr-domain.js';

const { Pool } = pg;

export const HR_PACKAGE_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const HR_WEBUI_DIST = path.join(HR_PACKAGE_ROOT, 'webui', 'dist');
export const HR_STORAGE_DIR = path.join(HR_PACKAGE_ROOT, '.local', 'uploads');

export async function createHrHost(options = {}) {
  const databaseUrl = options.databaseUrl || process.env.NEIGONG_HR_DATABASE_URL || process.env.NEIGONG_DATABASE_URL || process.env.DATABASE_URL;
  const ownsPool = !options.pool;
  const pool = options.pool || new Pool({ connectionString: databaseUrl });

  await ensureHrSchema(pool);

  const hrExtension = {
    id: 'neigong-hr-core',
    name: 'NeiGong-HR Domain Engine',
    version: '1.0.0',
    register({ ctx, pool: hostPool }) {
      return ctx.plugin(createHrDomainPlugin({ pool: hostPool }));
    },
  };

  const host = await createHost({
    host: options.host || process.env.NEIGONG_HR_HOST || process.env.NEIGONG_HOST || '127.0.0.1',
    port: Number(options.port ?? process.env.NEIGONG_HR_PORT ?? process.env.NEIGONG_PORT ?? 8095),
    jwtSecret: options.jwtSecret || process.env.NEIGONG_HR_JWT_SECRET || process.env.NEIGONG_JWT_SECRET || 'neigong-hr-oss-secret-change-me',
    pool,
    webuiDist: options.webuiDist || process.env.NEIGONG_HR_WEBUI_DIST || HR_WEBUI_DIST,
    storageDir: options.storageDir || process.env.NEIGONG_HR_STORAGE_DIR || HR_STORAGE_DIR,
    serviceLabel: 'NeiGong-HR',
    loadEnvExtensions: false,
    extensions: [hrExtension, ...(options.extensions || [])],
  });

  const origClose = host.close.bind(host);
  return {
    ...host,
    async close() {
      await origClose();
      if (ownsPool) {
        await pool.end();
      }
    },
  };
}
