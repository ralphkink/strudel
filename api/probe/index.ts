// Streaming probe, deployed only to the "probe" staging environment by .github/workflows/stream-probe.yml.
// It answers whether the Static Web Apps proxy in front of managed functions passes a streamed response
// through incrementally or buffers it until the function ends. Never part of the production API.
import { app } from '@azure/functions';

app.setup({ enableHttpStream: true });

app.http('stream-probe', {
  route: 'stream-probe',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: async () => {
    const encoder = new TextEncoder();
    const started = Date.now();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let i = 0; i < 6; i++) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ i, serverMs: Date.now() - started })}\n\n`));
          await new Promise((resolve) => setTimeout(resolve, 1500));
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
