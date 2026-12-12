import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { UserSummary } from '../../core/account';
import { providerLabel } from '../../core/auth';
import { useController } from '../context';
import { Confirm } from './Confirm';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Administration for the admin account: the allow-list and the accounts that have signed in. */
export function AdminPanel() {
  const controller = useController();
  const [entries, setEntries] = useState<string[] | null>(null);
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<UserSummary | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, accounts] = await Promise.all([controller.account.getAllowlist(), controller.account.users()]);
      setEntries(list);
      setUsers(accounts);
      setFailure(null);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Loading failed.');
    }
  }, [controller]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: string[]) => {
    setBusy(true);
    try {
      setEntries(await controller.account.saveAllowlist(next));
      setUsers(await controller.account.users());
      setFailure(null);
      return true;
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Saving failed.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const values = draft
      .split(/[\s,;]+/)
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (!values.length || !entries) return;
    if (await save([...new Set([...entries, ...values])])) setDraft('');
  };

  const setAccess = async (user: UserSummary, action: 'remove' | 'restore' | 'purge') => {
    setBusy(true);
    setConfirmRemove(null);
    setConfirmPurge(null);
    try {
      const result = await controller.account.setUserAccess(user.ownerId, action);
      setUsers(result.users);
      setEntries(result.entries);
      setFailure(null);
      controller.notify(
        action === 'remove'
          ? `${user.name} removed. Their data is kept.`
          : action === 'purge'
            ? `${user.name} and all their data deleted.`
            : `${user.name} restored.`,
        'success',
      );
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'The change failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin form" aria-label="Administration">
      <h3>Allowed accounts</h3>
      <p className="fine-print">Microsoft accounts by e-mail address, GitHub accounts by user name.</p>
      {entries === null && !failure && <p className="empty">Loading…</p>}
      {entries && (
        <ul className="admin-list">
          {entries.length === 0 && <li className="empty">No accounts allowed yet.</li>}
          {entries.map((entry) => (
            <li key={entry}>
              <span>{entry}</span>
              <button
                type="button"
                className="link-button"
                disabled={busy}
                aria-label={`Remove ${entry} from the allow-list`}
                onClick={() => void save(entries.filter((e) => e !== entry))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="admin-add" onSubmit={add}>
        <label className="field">
          <span>Add</span>
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="name@example.com or github-user"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
          />
        </label>
        <button type="submit" className="button" disabled={busy || !draft.trim() || !entries}>
          Add
        </button>
      </form>

      <h3>Signed-up users</h3>
      {users === null && !failure && <p className="empty">Loading…</p>}
      {users && (
        <ul className="item-list">
          {users.length === 0 && <li className="empty">Nobody has signed in yet.</li>}
          {users.map((user) => (
            <li key={user.ownerId} className="item admin-user">
              <div className="admin-user-info">
                <span className="item-title">{user.name || '(no name)'}</span>
                <span className="item-meta">
                  <span className={`badge status-${user.status.replace(' ', '-')}`}>{user.status}</span>
                  <span>{providerLabel(user.provider)}</span>
                  <span>last {dateFormat.format(new Date(user.lastSeen))}</span>
                </span>
              </div>
              {user.status === 'removed' && (
                <div className="admin-user-actions">
                  <button type="button" className="button" disabled={busy} onClick={() => void setAccess(user, 'restore')}>
                    Restore
                  </button>
                  <button type="button" className="button danger" disabled={busy} onClick={() => setConfirmPurge(user)}>
                    Delete all data
                  </button>
                </div>
              )}
              {user.status !== 'removed' && user.status !== 'admin' && (
                confirmRemove === user.ownerId ? (
                  <button type="button" className="button danger" disabled={busy} onClick={() => void setAccess(user, 'remove')}>
                    Confirm
                  </button>
                ) : (
                  <button type="button" className="button" disabled={busy} onClick={() => setConfirmRemove(user.ownerId)}>
                    Remove
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="fine-print">
        Removing an account blocks the library and the assistant for it and takes it off the allow-list. Its saved items are
        kept until you delete all data of the removed account.
      </p>
      {failure && (
        <p className="assistant-error" role="alert">
          {failure}
        </p>
      )}
      {confirmPurge && (
        <Confirm
          request={{
            title: `Delete ${confirmPurge.name} permanently?`,
            message:
              'All saved items, AI usage and the account entry are deleted for good. This cannot be undone. If the person signs in again, they appear as a new, not approved account.',
            confirmLabel: 'Delete permanently',
            danger: true,
            onConfirm: () => void setAccess(confirmPurge, 'purge'),
          }}
          onClose={() => setConfirmPurge(null)}
        />
      )}
    </section>
  );
}
