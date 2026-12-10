import { Progress } from '@agentage/components/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@agentage/components/table';
import type { UsageData } from '../frame/frame.types.js';

const Week = ({ days }: { days: UsageData['days'] }) => {
  const max = Math.max(1, ...days.map((d) => d.calls));
  return (
    <div className="week" role="img" aria-label="Calls per day this week">
      {days.map((d) => (
        <div className="wcol" key={d.day}>
          <div className="wbar" style={{ height: `${Math.round((d.calls / max) * 100)}%` }} />
          <span>{d.day}</span>
        </div>
      ))}
    </div>
  );
};

export const UsageSection = ({ usage, plan }: { usage?: UsageData; plan?: string }) => {
  if (!usage) return <p className="muted sbody">No usage is recorded on this host yet.</p>;
  return (
    <div className="sbody">
      <div className="shead">
        <h3>Your usage</h3>
        {plan && <span className="muted">{plan}</span>}
      </div>
      <p className="lead-line">{usage.percent}% of your weekly limit used.</p>
      <div className="srow">
        <div>
          <b>This week</b>
          <div className="muted small">Resets {usage.resets}</div>
        </div>
        <Progress value={usage.percent} className="grow" label="Weekly limit" />
        <span className="muted small">{usage.percent}% used</span>
      </div>
      <Week days={usage.days} />
      <h4>By app</h4>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>App</TableHead>
            <TableHead className="text-right">Calls</TableHead>
            <TableHead className="text-right">Tokens</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {usage.byApp.map((r) => (
            <TableRow key={r.app}>
              <TableCell className="mono">{r.app}</TableCell>
              <TableCell className="text-right">{r.calls.toLocaleString('en')}</TableCell>
              <TableCell className="text-right">{r.tokens}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
};
