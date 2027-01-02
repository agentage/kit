export const sessionText = (name?: string | null): string | null =>
  name ? `${name} session` : null;

// The quiet `Local` or `Cloud` beside the account name; a screen reader hears "Local session".
export const SessionKind = ({ name }: { name?: string | null }) =>
  name ? (
    <span className="skind">
      {name}
      <span className="sr-only"> session</span>
    </span>
  ) : null;
