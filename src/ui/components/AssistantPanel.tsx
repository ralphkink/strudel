import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../core/api';
import { CODE_LIMIT, PROMPT_LIMIT, type AssistResponse } from '../../core/assistant';
import { useController, useStore } from '../context';

type Mode = 'edit' | 'new';

/** Asks the AI assistant (through the app's API) to write or change the pattern. Requires sign-in. */
export function AssistantPanel({ onSignIn, onApplied }: { onSignIn: () => void; onApplied: () => void }) {
  const controller = useController();
  const { user, authChecked } = useStore(controller.store);
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<Mode>(() => (controller.engine.getCode().trim() ? 'edit' : 'new'));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<AssistResponse | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  if (!authChecked) return <p className="empty">Checking sign-in…</p>;

  if (!user) {
    return (
      <div className="assistant form">
        <p>The AI assistant writes and changes Strudel patterns from a short description. Sign in to use it.</p>
        <button type="button" className="button primary" onClick={onSignIn}>
          Sign in
        </button>
        <p className="fine-print">
          Requests are processed by OpenAI. See the <a href="/datenschutz.html">privacy policy</a>.
        </p>
      </div>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!prompt.trim() || busy) return;
    const code = mode === 'edit' ? controller.engine.getCode() : '';
    if (code.length > CODE_LIMIT) {
      setFailure(`The code is too long for the assistant (limit ${CODE_LIMIT.toLocaleString()} characters).`);
      return;
    }
    abort.current?.abort();
    const request = new AbortController();
    abort.current = request;
    setBusy(true);
    setFailure(null);
    setResult(null);
    try {
      setResult(await controller.assistant.assist({ prompt: prompt.trim(), code }, request.signal));
    } catch (err) {
      if (request.signal.aborted) return;
      setFailure(err instanceof ApiError || err instanceof Error ? err.message : 'The assistant failed.');
    } finally {
      if (abort.current === request) {
        abort.current = null;
        setBusy(false);
      }
    }
  };

  const apply = () => {
    if (!result) return;
    controller.applyGeneratedCode(result.code);
    controller.notify('Code replaced. Undo restores the previous version.', 'success');
    onApplied();
  };

  return (
    <div className="assistant">
      <form className="form" onSubmit={submit}>
        <fieldset className="field">
          <legend>Mode</legend>
          <div className="segmented">
            <button type="button" className={mode === 'edit' ? 'active' : ''} aria-pressed={mode === 'edit'} onClick={() => setMode('edit')}>
              Change current code
            </button>
            <button type="button" className={mode === 'new' ? 'active' : ''} aria-pressed={mode === 'new'} onClick={() => setMode('new')}>
              New pattern
            </button>
          </div>
        </fieldset>
        <label className="field">
          <span>Request</span>
          <textarea
            data-autofocus
            rows={4}
            value={prompt}
            maxLength={PROMPT_LIMIT}
            placeholder={mode === 'edit' ? 'e.g. add a hi-hat on every eighth and make the bass darker' : 'e.g. a slow ambient pattern with pads and soft drums'}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void submit(event);
            }}
          />
        </label>
        <div className="button-row">
          <button type="submit" className="button primary" disabled={busy || !prompt.trim()}>
            {busy ? 'Working…' : 'Generate'}
          </button>
          {busy && (
            <button type="button" className="button" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          )}
        </div>
      </form>

      {failure && (
        <p className="assistant-error" role="alert">
          {failure}
        </p>
      )}

      {result && (
        <section className="assistant-result" aria-label="Suggestion">
          <p>{result.explanation}</p>
          <pre className="assistant-code">
            <code>{result.code}</code>
          </pre>
          <div className="button-row">
            <button type="button" className="button primary" onClick={apply}>
              Replace editor code
            </button>
            <button type="button" className="button" onClick={() => setResult(null)}>
              Discard
            </button>
          </div>
          <p className="fine-print">{result.remainingToday} requests left today.</p>
        </section>
      )}

      <p className="fine-print">
        Your request and, in “Change current code”, the code in the editor are sent to OpenAI to generate the answer. Check
        the result before you play it. See the <a href="/datenschutz.html">privacy policy</a>.
      </p>
    </div>
  );
}
