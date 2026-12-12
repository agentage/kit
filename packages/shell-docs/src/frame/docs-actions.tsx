import type { ActionItem } from '@agentage/app';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
} from '@agentage/components/dropdown-menu';
import { IconButton, iconButtonVariants } from '@agentage/components/icon-button';
import { runAction } from '@agentage/shell-core';
import { Ellipsis } from 'lucide-react';

// A link item is a real anchor in the library icon button look; any other is an IconButton.
const Pinned = ({ item }: { item: ActionItem }) =>
  item.href && !item.disabled ? (
    <a className={iconButtonVariants()} href={item.href} aria-label={item.label} title={item.label}>
      {item.icon}
    </a>
  ) : (
    <IconButton
      label={item.label}
      tooltip={false}
      pressed={item.pressed}
      disabled={item.disabled}
      icon={item.icon}
      onClick={() => runAction(item)}
    />
  );

const Entry = ({ items, i }: { items: ActionItem[]; i: number }) => {
  const it = items[i]!;
  const run = () => runAction(items[i]);
  if (it.pressed === undefined)
    return (
      <DropdownMenuItem icon={it.icon} disabled={it.disabled} onClick={run}>
        {it.label}
      </DropdownMenuItem>
    );
  return (
    <DropdownMenuCheckboxItem
      icon={it.icon}
      checked={it.pressed}
      disabled={it.disabled}
      onCheckedChange={run}
    >
      {it.label}
    </DropdownMenuCheckboxItem>
  );
};

// The page commands in the top bar: pinned items with an icon as buttons, the rest in "...".
export const DocsActions = ({ items }: { items: ActionItem[] }) => {
  const pinned = items.flatMap((it, i) => (it.pinned && it.icon ? [i] : []));
  const menu = items.flatMap((_, i) => (pinned.includes(i) ? [] : [i]));
  if (!items.length) return null;
  return (
    <div className="docs-actions">
      {pinned.map((i) => (
        <Pinned key={items[i]!.label} item={items[i]!} />
      ))}
      {menu.length > 0 && (
        <DropdownMenu
          align="end"
          trigger={
            // The menu's trigger slot adds the open handler.
            <IconButton
              label="More actions"
              tooltip={false}
              icon={<Ellipsis aria-hidden="true" />}
              onClick={() => undefined}
            />
          }
        >
          {menu.map((i) => (
            <Entry key={items[i]!.label} items={items} i={i} />
          ))}
        </DropdownMenu>
      )}
    </div>
  );
};
