import { app } from '@azure/functions';
import { cosmosStatus, isConfigured, itemsContainer } from '../cosmos';
import { json } from '../http';
import { isAiConfigured } from '../assistant';

declare const __COMMIT__: string;

let cached: { at: number; database: 'ok' | 'error' } | null = null;

/** Public health check used by the deployment workflow. Reports no user data. */
app.http('health', {
  route: 'health',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: async (_request, context) => {
    let database: 'ok' | 'error' | 'unconfigured' = 'unconfigured';
    if (isConfigured()) {
      if (cached && Date.now() - cached.at < 60_000) {
        database = cached.database;
      } else {
        try {
          await itemsContainer().read();
          database = 'ok';
        } catch (err) {
          context.warn('health: database check failed', cosmosStatus(err));
          database = 'error';
        }
        cached = { at: Date.now(), database };
      }
    }
    const ok = database === 'ok';
    return json(ok ? 200 : 503, { ok, app: 'strudel', commit: __COMMIT__, database, ai: isAiConfigured() ? 'configured' : 'unconfigured' });
  },
});
