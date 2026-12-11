import { setTab, useRoute } from '@agentage/shell-core';
import { Frame, type FrameProps } from '../frame/frame.js';

// The frame with the real `?tab=` of the URL, as the shell wires it; a spy sees each write.
export const RoutedFrame = ({ setTab: spy, ...p }: FrameProps) => {
  const route = useRoute();
  const write = (tab: string | null, push?: boolean) => (spy(tab, push), setTab(tab, push));
  return <Frame {...p} tab={route.tab} setTab={write} />;
};
