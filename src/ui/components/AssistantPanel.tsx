import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../core/api';
import {
  AI_EFFORTS,
  AI_MODELS,
  DEFAULT_AI_MODEL,
  EFFORT_LABELS,
  findModel,
  partialJsonString,
  requestCredits,
} from '../../../shared/ai';
import type { AssistTarget } from '../../core/app';
import { CODE_LIMIT, PROMPT_LIMIT, type AssistResponse } from '../../core/assistant';
import type { EditorSelection } from '../../core/engine';
import { useController, useStore } from '../context';

/**
 * What the request is about: the selection (or, without one, the cursor position, where the answer is inserted),
 * the whole document, or nothing (a new pattern).
 */
type Context = 'selection' | 'document' | 'new';

const sameSelection = (a: EditorSelection | null, b: EditorSelection | null) =>
  a === b || (a !== null && b !== null && a.from === b.from && a.to === b.to);

interface Answer extends AssistResponse {
  target: AssistTarget;
}

/** Asks the AI assistant (through the app's API) to write or change the pattern. Requires sign-in. */
export function AssistantPanel({ onSignIn }: { onSignIn: () => void }) {
  const controller = useController();
  const { user, authChecked, deniedUser } = useStore(controller.store);
  const settings = useStore(controller.settings);
  const model = findModel(settings.aiModel) ?? findModel(DEFAULT_AI_MODEL)!;
  const effort = settings.aiEffort;
  const credits = requestCredits(model, effort);
  const [prompt, setPrompt] = useState('');
  // The selection is the default context; without one, the answer is inserted at the cursor. The user can
  // override the choice until the selection changes.
  const [selection, setSelection] = useState<EditorSelection | null>(() => controller.engine.getSelection());
  const [cursor, setCursor] = useState(() => controller.engine.getCursor());
  const [override, setOverride] = useState<Context | null>(() => (controller.engine.getCode().trim() ? null : 'new'));
  const context: Context = override ?? 'selection';
  const inserting = context === 'selection' && !selection;
  const lastSelection = useRef(selection);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<Answer | null>(null);
  const [reasoning, setReasoning] = useState('');
  const [output, setOutput] = useState('');
  const [creditsLeft, setCreditsLeft] = useState<number | null>(null);
  const [canReset, setCanReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  useEffect(
    () =>
      controller.engine.onSelectionChange((next) => {
        setSelection(next);
        setCursor(controller.engine.getCursor());
        // Moving the cursor keeps the choice; a new or cleared selection ends the override.
        if (sameSelection(lastSelection.current, next)) return;
        lastSelection.current = next;
        setOverride((current) => (current === 'new' ? current : null));
      }),
    [controller],
  );

  // Credits left today, and whether this account may reset them (decided by the API).
  useEffect(() => {
    if (!user) return;
    let current = true;
    controller.assistant
      .credits()
      .then((info) => {
        if (!current) return;
        setCreditsLeft(info.creditsLeft);
        setCanReset(info.canReset);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [controller, user]);

  if (!authChecked) return <p className="empty">Checking sign-in…</p>;

  if (!user && deniedUser) {
    return <p className="assistant-error">This account is not approved for the AI assistant. See Account for details.</p>;
  }

  if (!user) {
    return (
      <div className="assistant form">
        <p>The AI assistant writes and changes Strudel patterns from a short description. Sign in to use it.</p>
        <button type="button" className="button primary" onClick={onSignIn}>
          Sign in
        </button>
      </div>
    );
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!prompt.trim() || busy) return;
    const code = context === 'new' ? '' : controller.engine.getCode();
    const at = controller.engine.getCursor()?.pos ?? code.length;
    const target: AssistTarget =
      context !== 'selection'
        ? { kind: 'document' }
        : selection
          ? { kind: 'selection', from: selection.from, to: selection.to, text: selection.text }
          : { kind: 'insert', at, before: code.slice(0, at), after: code.slice(at) };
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
    setReasoning('');
    setOutput('');
    try {
      const answer = await controller.assistant.assist(
        {
          prompt: prompt.trim(),
          code,
          selection: target.kind === 'selection' ? target.text : undefined,
          cursor: target.kind === 'insert' ? target.at : undefined,
          model: model.id,
          effort,
        },
        { onReasoning: (delta) => setReasoning((text) => text + delta), onOutput: (delta) => setOutput((text) => text + delta) },
        request.signal,
      );
      setResult({ ...answer, target });
      setCreditsLeft(answer.creditsLeft);
    } catch (err) {
      if (request.signal.aborted) return;
      const left = err instanceof ApiError ? (err.body as { creditsLeft?: unknown } | undefined)?.creditsLeft : undefined;
      if (typeof left === 'number') setCreditsLeft(left);
      setFailure(err instanceof ApiError || err instanceof Error ? err.message : 'The assistant failed.');
    } finally {
      if (abort.current === request) {
        abort.current = null;
        setBusy(false);
      }
    }
  };

  const resetCredits = async () => {
    setResetting(true);
    try {
      const info = await controller.assistant.resetCredits();
      setCreditsLeft(info.creditsLeft);
      setFailure(null);
      controller.notify(`Credits reset to ${info.creditsLeft}.`, 'success');
    } catch (err) {
      controller.notify(err instanceof Error ? err.message : 'Resetting the credits failed.', 'error');
    } finally {
      setResetting(false);
    }
  };

  const apply = () => {
    if (!result) return;
    if (!controller.applyGeneratedCode(result.code, result.target)) {
      setFailure(
        result.target.kind === 'insert'
          ? 'The code around the cursor has changed since the request. Generate a new answer.'
          : 'The selected code has changed since the request. Select it again and generate a new answer.',
      );
      return;
    }
    controller.notify(
      result.target.kind === 'selection'
        ? 'Selection replaced. Undo restores it.'
        : result.target.kind === 'insert'
          ? 'Code inserted. Undo removes it.'
          : 'Code replaced. Undo restores the previous version.',
      'success',
    );
    setResult(null);
  };

  return (
    <div className="assistant">
      <form className="form" onSubmit={submit}>
        <fieldset className="field">
          <legend>Context</legend>
          <div className="segmented">
            {(['selection', 'document', 'new'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={context === value ? 'active' : ''}
                aria-pressed={context === value}
                disabled={busy}
                onClick={() => setOverride(value)}
              >
                {value === 'selection'
                  ? selection
                    ? `Selection (${selection.lines} ${selection.lines === 1 ? 'line' : 'lines'})`
                    : cursor
                      ? `Insert (line ${cursor.line})`
                      : 'Insert'
                  : value === 'document'
                    ? 'Document'
                    : 'New pattern'}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="assistant-options">
          <label className="field">
            <span>Model</span>
            <select value={model.id} onChange={(event) => controller.settings.set({ aiModel: event.target.value })} disabled={busy}>
              {AI_MODELS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} ({option.description})
                </option>
              ))}
            </select>
          </label>
          <fieldset className="field">
            <legend>Effort</legend>
            <div className="segmented">
              {AI_EFFORTS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={effort === value ? 'active' : ''}
                  aria-pressed={effort === value}
                  disabled={busy}
                  onClick={() => controller.settings.set({ aiEffort: value })}
                >
                  {EFFORT_LABELS[value]}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        <label className="field">
          <span>Request</span>
          <textarea
            data-autofocus
            rows={4}
            value={prompt}
            maxLength={PROMPT_LIMIT}
            placeholder={
              inserting
                ? 'e.g. add a hi-hat line here'
                : context === 'selection'
                ? 'e.g. make this part swing'
                : context === 'document'
                  ? 'e.g. add a hi-hat on every eighth and make the bass darker'
                  : 'e.g. a slow ambient pattern with pads and soft drums'
            }
            enterKeyHint="send"
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              // Enter submits, Shift+Enter adds a line (the convention for all prompt fields).
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void submit();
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
          <span className="fine-print">
            {credits} {credits === 1 ? 'credit' : 'credits'}
            {creditsLeft !== null && ` · ${creditsLeft} left today`}
          </span>
          {canReset && (
            <button type="button" className="link-button" onClick={() => void resetCredits()} disabled={resetting}>
              {resetting ? 'Resetting…' : 'Reset credits'}
            </button>
          )}
        </div>
      </form>

      {busy && <Progress reasoning={reasoning} output={output} />}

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
              {result.target.kind === 'selection' ? 'Replace selection' : result.target.kind === 'insert' ? 'Insert at cursor' : 'Replace editor code'}
            </button>
            <button type="button" className="button" onClick={() => setResult(null)}>
              Discard
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/** Live view while the assistant works: its reasoning summary, then the answer as it is written. */
function Progress({ reasoning, output }: { reasoning: string; output: string }) {
  const explanation = partialJsonString(output, 'explanation');
  const code = partialJsonString(output, 'code');
  const thinking = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = thinking.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [reasoning]);
  return (
    <section className="assistant-progress" aria-live="polite" aria-label="Progress">
      <p className="assistant-status">
        <span className="assistant-spinner" aria-hidden="true" />
        {code !== null ? 'Writing code…' : explanation !== null ? 'Answering…' : reasoning ? 'Thinking…' : 'Waiting for the assistant…'}
      </p>
      {reasoning.trim() && (
        <div className="assistant-thinking" ref={thinking}>
          {reasoning.trim()}
        </div>
      )}
      {explanation && <p>{explanation}</p>}
      {code !== null && (
        <pre className="assistant-code">
          <code>{code}</code>
        </pre>
      )}
    </section>
  );
}
