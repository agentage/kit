import { useAppShell } from '@agentage/app';

// A page of the app: `navigate('work/plan.md')` goes to `/{id}/work/plan.md`.
export const OpenPlan = () => {
  const shell = useAppShell();
  return <button onClick={() => shell.navigate('work/plan.md')}>Open the plan</button>;
};
