import { Landing } from '@/components/Landing';
import { ko } from '@/content/copy.ko';
import { landingMetadata } from '@/content/metadata';

export const metadata = landingMetadata(ko);

export default function Home() {
  return <Landing copy={ko} />;
}
