import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { app } from './app';
import { migrate } from './db';
import { configured, env } from './env';
import { log } from './log';
import { startDiscovery } from './engines/discovery';
import { startLaunchWatcher } from './engines/launches';
import { startSmartFlowPoller } from './engines/smartFlow';

await migrate();

// In production the API also serves the built web app.
const webDist = resolve(process.cwd(), '../web/dist');
if (existsSync(webDist)) {
  app.use('/*', serveStatic({ root: '../web/dist' }));
  const indexHtml = readFileSync(resolve(webDist, 'index.html'), 'utf8');
  app.get('*', (c) => (c.req.path.startsWith('/api/') ? c.notFound() : c.html(indexHtml)));
}

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  log.info('api.listening', { port: info.port, providers: configured });
});
startDiscovery();
startLaunchWatcher();
startSmartFlowPoller();
