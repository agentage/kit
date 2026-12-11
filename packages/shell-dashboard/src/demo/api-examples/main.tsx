import { useAppShell } from '@agentage/app';

// The app root is the page (`main`): the shell mounts it and gives its size.
export const App = () => {
  const { route } = useAppShell();
  return <article>The page of {route.path || 'the app root'}</article>;
};
