import { app } from '@azure/functions';

// Streamed responses (server-sent events) for the AI assistant. Verified to pass through the Static Web Apps proxy
// with .github/workflows/stream-probe.yml. Must run before functions are registered.
app.setup({ enableHttpStream: true });
