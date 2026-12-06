import { useEffect } from 'react';
import { useController, useStore } from '../context';

export function Toast() {
  const controller = useController();
  const { notice } = useStore(controller.store);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => controller.dismissNotice(notice.id), notice.tone === 'error' ? 7000 : 4000);
    return () => clearTimeout(timer);
  }, [notice, controller]);

  return (
    <div className="toast-region" aria-live="polite" role="status">
      {notice && (
        <button type="button" className={`toast ${notice.tone}`} onClick={() => controller.dismissNotice(notice.id)}>
          {notice.message}
        </button>
      )}
    </div>
  );
}
