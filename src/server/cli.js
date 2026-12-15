import { createHrHost } from './host.js';

export async function startHrCliServer() {
  const host = await createHrHost();
  console.log(`[NeiGong-HR] AI HR Operating System listening on ${host.url}`);
  const shutdown = async () => {
    console.log('[NeiGong-HR] Shutting down gracefully...');
    await host.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return host;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startHrCliServer().catch((err) => {
    console.error('[NeiGong-HR] Fatal startup error:', err);
    process.exit(1);
  });
}
