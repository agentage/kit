import { Input } from '@agentage/components/input';
import { Switch } from '@agentage/components/switch';
import type { ReactNode } from 'react';

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="sfield">
    <span>{label}</span>
    {children}
  </label>
);

const Head = ({ title, note }: { title: string; note: string }) => (
  <>
    <div className="shead">
      <h3>{title}</h3>
    </div>
    <p className="muted">{note}</p>
  </>
);

const Only = ({ title, note }: { title: string; note: string }) => (
  <div className="sbody">
    <Head title={title} note={note} />
  </div>
);

const Toggle = ({ label, on }: { label: string; on?: boolean }) => (
  <div className="srow">
    <span className="grow">{label}</span>
    <Switch defaultChecked={on} aria-label={label} />
  </div>
);

interface Who {
  name: string;
  userId?: string;
}

// Short, honest forms: they show the shape of each section; nothing here is saved yet.
export const placeholderSection = (id: string, who: Who): ReactNode => {
  switch (id) {
    case 'account':
      return (
        <div className="sbody">
          <Head title="Account" note="Your name and id as the host knows them." />
          <Field label="Name">
            <Input value={who.name} readOnly />
          </Field>
          <Field label="User id">
            <Input value={who.userId ?? ''} readOnly mono />
          </Field>
        </div>
      );
    case 'tokens':
      return (
        <Only title="Tokens" note="Tokens for agents and scripts. Not built in this preview." />
      );
    case 'appearance':
      return (
        <Only title="Appearance" note="One dark theme. Interface zoom is in the account menu." />
      );
    case 'notifications':
      return (
        <div className="sbody">
          <Head title="Notifications" note="What the shell shows when an app sends a notice." />
          <Toggle label="Show a toast for each notice" on />
          <Toggle label="Mark the inbox read when it opens" on />
        </div>
      );
    case 'privacy':
      return <Only title="Privacy" note="Your data stays on the host you pick. No settings yet." />;
    case 'hosts':
      return (
        <div className="sbody">
          <Head title="Hosts" note="Where your extensions run." />
          <Toggle label="Local (this machine)" on />
          <Toggle label="Cloud" />
        </div>
      );
    default:
      return (
        <Only title="Desktop app" note="The desktop app opens this same page in its own window." />
      );
  }
};
