import { useAppShell } from '@agentage/app';
import { Button } from '@agentage/components/button';
import { CopyButton } from '@agentage/components/copy-button';
import { Progress } from '@agentage/components/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@agentage/components/table';
import { useEffect } from 'react';
import { SessionFacts } from './account-session.js';
import { Page } from './simple-apps.js';

const USER = { name: 'Demo User', id: 'usr_demo_7f3a9c21e4b8', plan: 'Pro' };
const BY_APP: [string, string, string][] = [
  ['memory', '1,840', '412k'],
  ['factory', '512', '1.2M'],
  ['logs', '168', '38k'],
];

const Profile = () => (
  <Page
    label="Account"
    rows={[
      [USER.name, 'demo@example.test', USER.plan],
      [
        USER.id,
        'User id',
        'id',
        <CopyButton
          key="c"
          text={USER.id}
          label="Copy user id"
          iconOnly
          size="sm"
          variant="ghost"
        />,
      ],
    ]}
  >
    <SessionFacts />
  </Page>
);

const Tokens = ({ onCreate }: { onCreate: () => void }) => (
  <Page label="Tokens" rows={[['cli on this machine', 'Created 3 days ago', 'active']]}>
    <p className="demo-bar">
      <Button variant="outline" size="sm" onClick={onCreate}>
        Create token
      </Button>
    </p>
  </Page>
);

const Usage = () => (
  <div className="demo-page">
    <p className="demo-bar">18% of your weekly limit used. Resets Monday 00:00 UTC.</p>
    <Progress value={18} label="Weekly limit" />
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>App</TableHead>
          <TableHead className="text-right">Calls</TableHead>
          <TableHead className="text-right">Tokens</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {BY_APP.map(([app, calls, tokens]) => (
          <TableRow key={app}>
            <TableCell className="mono">{app}</TableCell>
            <TableCell className="text-right">{calls}</TableCell>
            <TableCell className="text-right">{tokens}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </div>
);

// A preinstalled extension: the account, its tokens and usage; its manifest declares a settings page.
export const AccountApp = () => {
  const shell = useAppShell();
  useEffect(() =>
    shell.setPages([
      { title: 'Account', path: '' },
      { title: 'Tokens', path: 'tokens' },
      { title: 'Usage', path: 'usage' },
    ])
  );
  const page = shell.route.path;
  if (page === 'tokens')
    return <Tokens onCreate={() => shell.notify({ text: 'Token created', kind: 'ok' })} />;
  return page === 'usage' ? <Usage /> : <Profile />;
};
