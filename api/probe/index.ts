// Streaming probe, deployed only to the "probe" staging environment by .github/workflows/stream-probe.yml.
// It answers whether the Static Web Apps proxy in front of managed functions passes a streamed response
// through incrementally or buffers it until the function ends. Never part of the production API.
import { app } from '@azure/functions';

app.setup({ enableHttpStream: true });

app.http('stream-probe', {
  route: 'stream-probe',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: async (request) => {
    // ?count=&interval= (ms) allow a long run, to see whether the ~45 s limit of managed functions ends a stream.
    const count = Math.min(Math.max(Number(request.query.get('count')) || 6, 1), 60);
    const interval = Math.min(Math.max(Number(request.query.get('interval')) || 1500, 100), 10_000);
    const encoder = new TextEncoder();
    const started = Date.now();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let i = 0; i < count; i++) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ i, serverMs: Date.now() - started })}\n\n`));
          await new Promise((resolve) => setTimeout(resolve, interval));
        }
        controller.close();
      },
    });
    return {
      status: 200,
      body,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
    };
  },
});
