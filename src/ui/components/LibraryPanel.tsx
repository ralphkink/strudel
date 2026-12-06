import { useMemo, useState } from 'react';
import { ITEM_KINDS, KIND_LABELS, type ItemKind } from '../../../shared/model';
import { PROVIDERS } from '../../core/auth';
import type { LibraryItem } from '../../core/library';
import { useController, useStore } from '../context';
import { Icon } from './Icon';
import { IconButton } from './IconButton';

type Filter = 'all' | ItemKind;

const SYNC_LABELS: Record<LibraryItem['sync'], string> = {
  local: 'Not uploaded yet',
  synced: 'In your account',
  dirty: 'Changes not uploaded yet',
  conflict: 'Changed on another device',
  deleting: 'Deleting',
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function LibraryPanel({
  onOpen,
  onEdit,
  onDelete,
}: {
  onOpen: (item: LibraryItem) => void;
  onEdit: (item: LibraryItem) => void;
  onDelete: (item: LibraryItem) => void;
}) {
  const controller = useController();
  const library = useStore(controller.library.store);
  const { user, authChecked, doc } = useStore(controller.store);
  const settings = useStore(controller.settings);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return library.items.filter(
      (item) =>
        item.sync !== 'deleting' &&
        (filter === 'all' || item.kind === filter) &&
        (!q || item.title.toLowerCase().includes(q) || item.tags.some((tag) => tag.includes(q))),
    );
  }, [library.items, filter, query]);

  const counts = useMemo(() => {
    const result: Record<Filter, number> = { all: 0, snippet: 0, work: 0, setup: 0 };
    for (const item of library.items) {
      if (item.sync === 'deleting') continue;
      result.all++;
      result[item.kind]++;
    }
    return result;
  }, [library.items]);

  return (
    <div className="library">
      {authChecked && !user && (
        <div className="callout">
          <p>
            Your library is saved on this device. Sign in to keep it in your account and use it on other devices.
          </p>
          <div className="button-row">
            {PROVIDERS.map((provider) => (
              <button key={provider.id} type="button" className="button" onClick={() => controller.signIn(provider.id)}>
                Sign in with {provider.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {user && library.deviceItemCount > 0 && (
        <div className="callout">
          <p>
            {library.deviceItemCount} item{library.deviceItemCount > 1 ? 's were' : ' was'} saved on this device before you
            signed in.
          </p>
          <button
            type="button"
            className="button primary"
            onClick={() => {
              const moved = controller.library.adoptDeviceItems();
              controller.notify(`Moved ${moved} item${moved === 1 ? '' : 's'} to your account.`, 'success');
            }}
          >
            Move to my account
          </button>
        </div>
      )}

      {user && (
        <div className={`sync-line ${library.status}`}>
          <Icon name={library.status === 'offline' ? 'cloudOff' : 'cloud'} size={16} />
          <span>
            {library.status === 'syncing'
              ? 'Syncing…'
              : library.message ??
                (library.lastSync ? `Synced at ${formatDate(library.lastSync)}` : 'Not synced yet')}
          </span>
          <button type="button" className="link-button" onClick={() => void controller.library.sync()}>
            Sync now
          </button>
        </div>
      )}

      <div className="segmented" role="tablist" aria-label="Item type">
        {(['all', ...ITEM_KINDS] as Filter[]).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            className={filter === value ? 'active' : ''}
            onClick={() => setFilter(value)}
          >
            {value === 'all' ? 'All' : `${KIND_LABELS[value]}s`} <span className="count">{counts[value]}</span>
          </button>
        ))}
      </div>

      <label className="search">
        <Icon name="search" size={16} />
        <input
          type="search"
          placeholder="Search titles and tags"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search the library"
        />
      </label>

      {items.length === 0 ? (
        <p className="empty">
          {counts.all === 0
            ? 'Nothing saved yet. Use Save to keep the current pattern as a snippet, a work or a setup.'
            : 'No items match.'}
        </p>
      ) : (
        <ul className="item-list">
          {items.map((item) => {
            const open = expanded === item.id;
            const isCurrent = doc.itemId === item.id;
            const isActiveSetup = settings.activeSetupId === item.id;
            return (
              <li key={item.id} className={`item ${isCurrent ? 'current' : ''} ${item.sync}`}>
                <div className="item-main">
                  <button type="button" className="item-open" onClick={() => onOpen(item)}>
                    <span className="item-title">{item.title}</span>
                    <span className="item-meta">
                      <span className={`badge kind-${item.kind}`}>{KIND_LABELS[item.kind]}</span>
                      {isActiveSetup && <span className="badge active-setup">Active</span>}
                      <span>{formatDate(item.updatedAt)}</span>
                      {user && item.sync !== 'synced' && (
                        <span className={`sync-badge ${item.sync}`}>{SYNC_LABELS[item.sync]}</span>
                      )}
                      {item.tags.map((tag) => (
                        <span key={tag} className="tag">
                          #{tag}
                        </span>
                      ))}
                    </span>
                  </button>
                  <IconButton
                    icon="more"
                    label={open ? 'Hide actions' : 'Show actions'}
                    onClick={() => setExpanded(open ? null : item.id)}
                    pressed={open}
                    variant="ghost"
                  />
                </div>

                {item.sync === 'conflict' && (
                  <div className="conflict">
                    <p>
                      {item.remoteDeleted
                        ? 'This item was deleted on another device, but this device has changes.'
                        : 'This item was changed on another device while this device also had changes.'}
                    </p>
                    <div className="button-row">
                      <button type="button" className="button" onClick={() => controller.library.resolveConflict(item.id, 'mine')}>
                        Keep this device's version
                      </button>
                      <button type="button" className="button" onClick={() => controller.library.resolveConflict(item.id, 'cloud')}>
                        {item.remoteDeleted ? 'Delete it here too' : 'Use the other version'}
                      </button>
                    </div>
                  </div>
                )}

                {open && (
                  <div className="item-actions">
                    <button type="button" className="button" onClick={() => onOpen(item)}>
                      Open
                    </button>
                    <button type="button" className="button" onClick={() => onEdit(item)}>
                      Details
                    </button>
                    <button type="button" className="button" onClick={() => controller.duplicate(item.id)}>
                      Duplicate
                    </button>
                    {item.kind === 'setup' && (
                      <button
                        type="button"
                        className="button"
                        onClick={() => controller.setActiveSetup(isActiveSetup ? null : item.id)}
                      >
                        {isActiveSetup ? 'Deactivate setup' : 'Use as setup'}
                      </button>
                    )}
                    <button type="button" className="button danger" onClick={() => onDelete(item)}>
                      Delete
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="fine-print">All items are private. Sharing and public works are planned for a later release.</p>
    </div>
  );
}
