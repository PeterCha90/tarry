import { Redirect } from 'expo-router';
import { useCoreStatus } from '@/data/hooks';
import { ChatTab } from '@/features/chat/ChatTab';
import { Screen } from '@/ui/primitives';

/** `/`: the chat for an account with AI on, else Todo. The chat only mounts with AI, so nothing else makes a conversation. */
export default function Home() {
  const { aiEnabled } = useCoreStatus();
  // not known yet (first read still out): show nothing and go nowhere
  if (aiEnabled === null) return <Screen testID="home-pending">{null}</Screen>;
  return aiEnabled ? <ChatTab /> : <Redirect href="/todo" />;
}
