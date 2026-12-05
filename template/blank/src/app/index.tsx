import { EmptyState } from '@agentage/components/empty-state';

// The shell page of the extension: call its own api with useAppHost().api, never fetch.
export default function App() {
  return (
    <section className="flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">template</h1>
      <EmptyState title="Nothing here yet" />
    </section>
  );
}
