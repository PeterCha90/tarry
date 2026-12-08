import { Landing } from '@/components/Landing';
import { en } from '@/content/copy.en';
import { landingMetadata } from '@/content/metadata';

export const metadata = landingMetadata(en);

export default function HomeEn() {
  return <Landing copy={en} />;
}
