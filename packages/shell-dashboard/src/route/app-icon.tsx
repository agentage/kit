import {
  Activity,
  Archive,
  BadgeCheck,
  Bell,
  Bomb,
  Book,
  Box,
  Brain,
  Calendar,
  ChartLine,
  Cloud,
  Database,
  FileText,
  Folder,
  Funnel,
  GitBranch,
  GitPullRequest,
  Globe,
  House,
  KeyRound,
  LayoutDashboard,
  List,
  ListChecks,
  type LucideIcon,
  Mail,
  MessageSquare,
  Network,
  Puzzle,
  Radar,
  Search,
  Server,
  Settings,
  Shield,
  ShoppingCart,
  Store,
  Terminal,
  Users,
  Zap,
} from 'lucide-react';

// The nav icons an app can name: all of lucide is 800 KB or 4700 chunks; a new name is one line.
const COMMON: Record<string, LucideIcon> = {
  activity: Activity,
  archive: Archive,
  'badge-check': BadgeCheck,
  bell: Bell,
  bomb: Bomb,
  book: Book,
  box: Box,
  brain: Brain,
  calendar: Calendar,
  'chart-line': ChartLine,
  cloud: Cloud,
  database: Database,
  'file-text': FileText,
  folder: Folder,
  funnel: Funnel,
  'git-branch': GitBranch,
  'git-pull-request': GitPullRequest,
  globe: Globe,
  house: House,
  'key-round': KeyRound,
  'layout-dashboard': LayoutDashboard,
  list: List,
  'list-checks': ListChecks,
  mail: Mail,
  'message-square': MessageSquare,
  network: Network,
  puzzle: Puzzle,
  radar: Radar,
  search: Search,
  server: Server,
  settings: Settings,
  shield: Shield,
  'shopping-cart': ShoppingCart,
  store: Store,
  terminal: Terminal,
  users: Users,
  zap: Zap,
};

// A nav row icon by its lucide name (`agentage.app.icon`); a name outside the set shows `box`.
// `color` is the manifest colour of the extension (styled in overrides.css); `size="md"` is the app row size.
export const AppIcon = ({
  name = 'box',
  fallback = 'box',
  color,
  size,
}: {
  name?: string;
  fallback?: string;
  color?: string;
  size?: 'md';
}) => {
  const Icon = COMMON[name] ?? COMMON[fallback] ?? Box;
  return (
    <Icon
      className={size === 'md' ? 'i md' : 'i'}
      aria-hidden="true"
      data-icon={name}
      data-color={color}
    />
  );
};
