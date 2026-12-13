import type { Metadata } from 'next';
import { LegalPage } from '@/components/LegalPage';
import Policy from '@/content/legal/privacy.en.mdx';

export const metadata: Metadata = {
  title: { absolute: 'Privacy Policy | Tarry' },
  description: 'What personal information Tarry processes, why, how long it is kept, and your rights.',
  alternates: { canonical: '/en/privacy', languages: { ko: '/privacy', en: '/en/privacy', 'x-default': '/privacy' } },
};

export default function PrivacyPageEn() {
  return (
    <LegalPage locale="en">
      <Policy />
    </LegalPage>
  );
}
