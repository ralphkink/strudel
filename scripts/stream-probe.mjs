// Measures when the events of /api/stream-probe arrive. Used by .github/workflows/stream-probe.yml.
// Prints a JSON verdict: "streamed" when events arrive spread over time, "buffered" when they arrive together at the end.
const url = process.argv[2];
const started = Date.now();
const response = await fetch(url, { headers: { Accept: 'text/event-stream' } });
const arrivals = [];
const decoder = new TextDecoder();
let buffer = '';
for await (const chunk of response.body) {
  buffer += decoder.decode(chunk, { stream: true });
  let index;
  while ((index = buffer.indexOf('\n\n')) >= 0) {
    const event = buffer.slice(0, index);
    buffer = buffer.slice(index + 2);
    if (event.startsWith('data: ')) arrivals.push({ ...JSON.parse(event.slice(6)), clientMs: Date.now() - started });
  }
}
const first = arrivals[0]?.clientMs ?? Infinity;
const last = arrivals.at(-1)?.clientMs ?? 0;
const verdict = arrivals.length >= 6 && last - first >= 5000 ? 'streamed' : 'buffered';
console.log(JSON.stringify({ verdict, status: response.status, contentType: response.headers.get('content-type'), arrivals }));
