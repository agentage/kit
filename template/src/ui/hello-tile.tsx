import { useHost } from '@agentage/widget';
import { Card } from '@agentage/widget/ds';

export function HelloTile() {
  const { context } = useHost();
  return (
    <Card title={context.extension}>
      <p>Ready</p>
    </Card>
  );
}
