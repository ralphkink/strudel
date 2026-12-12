import { PROVIDERS, providerLabel } from '../../core/auth';
import { useController, useStore } from '../context';
import { AdminPanel } from './AdminPanel';

export function AccountPanel() {
  const controller = useController();
  const { user, authChecked, deniedUser, deniedReason, admin } = useStore(controller.store);

  if (!authChecked) return <p className="empty">Checking sign-in…</p>;

  if (deniedUser) {
    return (
      <div className="account form">
        <p>
          Signed in with {providerLabel(deniedUser.provider)} as <strong>{deniedUser.name}</strong>.
        </p>
        <p className="assistant-error" role="status">
          {deniedReason === 'removed'
            ? 'This account has been removed from Strudel Studio. The library and the AI assistant are not available.'
            : 'This account is not approved for Strudel Studio yet. Ask the administrator to add it. Until then, your work stays on this device.'}
        </p>
        <button type="button" className="button" onClick={() => controller.signOut()}>
          Sign out
        </button>
      </div>
    );
  }

  if (user) {
    return (
      <div className="account form">
        <p>
          Signed in with {providerLabel(user.provider)} as <strong>{user.name}</strong>.
        </p>
        <p className="fine-print">
          Your library syncs to your account. Items stay private. A copy is kept on this device so you can work offline.
        </p>
        <button type="button" className="button" onClick={() => controller.signOut()}>
          Sign out
        </button>
        {admin && <AdminPanel />}
      </div>
    );
  }

  return (
    <div className="account form">
      <p>Sign in to save your snippets, works and setups in your account and use them on all your devices.</p>
      <div className="button-column">
        {PROVIDERS.map((provider) => (
          <button key={provider.id} type="button" className="button primary" onClick={() => controller.signIn(provider.id)}>
            Sign in with {provider.label}
          </button>
        ))}
      </div>
      <p className="fine-print">
        Signing in stores an account identifier from the provider and the items you save. See the{' '}
        <a href="/datenschutz.html">privacy policy</a>. Without an account, everything stays on this device.
      </p>
    </div>
  );
}
