import { AppApiError, useAppHost, type AppUser, type HostKind } from '@agentage/app';
import { Button } from '@agentage/components/button';
import {
  DescriptionDetail,
  DescriptionGroup,
  DescriptionList,
  DescriptionTerm,
} from '@agentage/components/description-list';
import { useState } from 'react';

const KIND: Record<HostKind, string> = { local: 'Local', cloud: 'Cloud', hybrid: 'Hybrid' };
const nameOf = (user: AppUser | null) => (user ? (user.name ?? user.email ?? user.id) : 'none');
const errorOf = (e: unknown) => (e instanceof AppApiError ? `${e.status} ${e.code}` : 'failed');

// What useAppHost() tells an app about where it runs, and the sign-in calls it can make.
export const SessionFacts = () => {
  const { platform, layout, host, user, signOut, api } = useAppHost();
  const [last, setLast] = useState('');
  const call = (path: string) =>
    void api(path).then(
      () => setLast('ok'),
      (e: unknown) => setLast(errorOf(e))
    );
  return (
    <DescriptionGroup title="This session">
      <DescriptionList size="md">
        <DescriptionTerm>Platform</DescriptionTerm>
        <DescriptionDetail>{platform}</DescriptionDetail>
        <DescriptionTerm>Layout</DescriptionTerm>
        <DescriptionDetail>{layout}</DescriptionDetail>
        <DescriptionTerm>Host</DescriptionTerm>
        <DescriptionDetail>{`${KIND[host.kind]}, ${host.url}`}</DescriptionDetail>
        <DescriptionTerm>User</DescriptionTerm>
        <DescriptionDetail>{nameOf(user)}</DescriptionDetail>
      </DescriptionList>
      <p className="demo-bar">
        <Button variant="outline" size="sm" onClick={() => void signOut()}>
          Sign out
        </Button>
        <Button variant="outline" size="sm" onClick={() => call('/expired')}>
          Simulate expired session
        </Button>
        <Button variant="outline" size="sm" onClick={() => call('/denied')}>
          Call a refused api
        </Button>
      </p>
      <p className="muted" role="status">
        {last && `Last api call: ${last}`}
      </p>
    </DescriptionGroup>
  );
};
