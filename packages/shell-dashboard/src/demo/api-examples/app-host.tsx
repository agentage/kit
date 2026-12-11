import { AppApiError, useAppHost } from '@agentage/app';
import { useState } from 'react';

// Where the app runs and who uses it; the shell owns the session and keeps the token.
export const SessionLine = () => {
  const { platform, layout, host, user, signOut, api } = useAppHost();
  const [error, setError] = useState('');
  // A 401 reaches the app only when the session is still valid; else the shell shows sign-in.
  const save = () =>
    api('/save', { method: 'POST' }).then(
      () => setError(''),
      (e: unknown) => setError(e instanceof AppApiError ? e.code : 'failed')
    );
  return (
    <p>
      {platform} {layout} {host.kind} {user?.name ?? user?.id}
      <button onClick={() => void save()}>Save</button>
      <button onClick={() => void signOut()}>Sign out</button>
      {error}
    </p>
  );
};
