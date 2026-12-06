import { useState, type FormEvent } from 'react';
import { ITEM_KINDS, KIND_LABELS, LIMITS, type ItemKind } from '../../../shared/model';
import type { SaveDetails } from '../../core/app';
import { Dialog } from './Sheet';

const KIND_HINTS: Record<ItemKind, string> = {
  snippet: 'A sketch or a reusable piece of a pattern.',
  work: 'A finished piece.',
  setup: 'Code that runs before your patterns, e.g. to load samples.',
};

export function SaveDialog({
  title: dialogTitle,
  initial,
  submitLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  initial: SaveDetails;
  submitLabel: string;
  onSubmit: (details: SaveDetails) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initial.title);
  const [kind, setKind] = useState<ItemKind>(initial.kind);
  const [tags, setTags] = useState((initial.tags ?? []).join(', '));
  const [description, setDescription] = useState(initial.description ?? '');
  const valid = title.trim().length > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    onSubmit({
      title: title.trim(),
      kind,
      description,
      tags: tags
        .split(/[,\s]+/)
        .map((tag) => tag.replace(/^#/, '').trim())
        .filter(Boolean),
    });
  };

  return (
    <Dialog
      title={dialogTitle}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="save-form" className="button primary" disabled={!valid}>
            {submitLabel}
          </button>
        </>
      }
    >
      <form id="save-form" className="form" onSubmit={submit}>
        <label className="field">
          <span>Title</span>
          <input
            data-autofocus
            value={title}
            maxLength={LIMITS.title}
            onChange={(event) => setTitle(event.target.value)}
            required
            enterKeyHint="done"
          />
        </label>

        <fieldset className="field">
          <legend>Type</legend>
          <div className="segmented">
            {ITEM_KINDS.map((value) => (
              <button
                key={value}
                type="button"
                className={kind === value ? 'active' : ''}
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
              >
                {KIND_LABELS[value]}
              </button>
            ))}
          </div>
          <small>{KIND_HINTS[kind]}</small>
        </fieldset>

        <label className="field">
          <span>Tags</span>
          <input
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            placeholder="techno, ambient"
            autoCapitalize="off"
            autoCorrect="off"
          />
          <small>Separate tags with commas.</small>
        </label>

        <label className="field">
          <span>Notes</span>
          <textarea
            rows={3}
            maxLength={LIMITS.description}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <div className="field">
          <span>Visibility</span>
          <p className="visibility">
            Private: only you can see it. Sharing is planned for a later release.
          </p>
        </div>
      </form>
    </Dialog>
  );
}
