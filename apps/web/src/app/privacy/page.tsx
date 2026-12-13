import type { Metadata } from 'next';
import { LegalPage } from '@/components/LegalPage';
import Policy from '@/content/legal/privacy.ko.mdx';

export const metadata: Metadata = {
  title: { absolute: '개인정보처리방침 | 태리(Tarry)' },
  description: '태리(Tarry)가 처리하는 개인정보와 그 목적, 보관 기간, 이용자의 권리를 안내합니다.',
  alternates: { canonical: '/privacy', languages: { ko: '/privacy', en: '/en/privacy', 'x-default': '/privacy' } },
};

export default function PrivacyPage() {
  return (
    <LegalPage locale="ko">
      <Policy />
    </LegalPage>
  );
}
