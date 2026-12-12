// Sends one minimal Responses API request per allowed model (shared/ai.ts) with the parameters the app uses:
// low reasoning effort with summaries, structured output and store: false. Used by deploy.yml.
// Prints one line per model and emits a warning annotation for each model that fails.
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../shared/ai.ts', import.meta.url), 'utf8');
const models = [...source.matchAll(/\{ id: '([^']+)', label:/g)].map((match) => match[1]);
if (!models.length) throw new Error('No models found in shared/ai.ts');

const schema = {
  type: 'object',
  properties: { explanation: { type: 'string' }, code: { type: 'string' } },
  required: ['explanation', 'code'],
  additionalProperties: false,
};

let failures = 0;
for (const model of models) {
  for (const summary of [true, false]) {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: 'Return a Strudel pattern that plays a kick drum on every beat.',
        reasoning: summary ? { effort: 'low', summary: 'auto' } : { effort: 'low' },
        max_output_tokens: 2000,
        store: false,
        text: { format: { type: 'json_schema', name: 'strudel_code', strict: true, schema } },
      }),
      signal: AbortSignal.timeout(90_000),
    }).catch((err) => ({ ok: false, status: 0, json: async () => ({ error: { message: String(err) } }) }));
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      console.log(`- ${model}: ok (${body.status}${summary ? ', with reasoning summaries' : ', without reasoning summaries'})`);
      break;
    }
    const detail = `${response.status} ${body?.error?.code ?? ''} ${body?.error?.message ?? ''}`.trim().slice(0, 300);
    if (summary && response.status === 400 && /summar/i.test(detail)) {
      console.log(`- ${model}: reasoning summaries refused (${detail}); the app falls back to requests without them.`);
      continue;
    }
    failures++;
    console.log(`- ${model}: FAILED (${detail})`);
    console.log(`::warning title=OpenAI model ${model}::${detail}`);
    break;
  }
}
if (failures) console.log(`${failures} model(s) failed. Remove or replace them in shared/ai.ts.`);
