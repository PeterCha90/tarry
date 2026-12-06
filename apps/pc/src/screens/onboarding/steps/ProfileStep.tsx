import { useState } from 'react';
import { ProfilePicker } from '../../../components/ProfilePicker';
import { Avatar, Button, Field, Input } from '../../../components/ui';
import { useProfile } from '../../../data/hooks';
import type { StepProps } from '../Onboarding';

export function ProfileStep({ next }: StepProps) {
  const { profile, setAgentName } = useProfile();
  const [name, setName] = useState(profile?.agent.name ?? '태리');

  async function save() {
    await setAgentName(name);
    next();
  }

  return (
    <div className="step-body">
      <h1>비서의 얼굴과 이름을 정해요</h1>
      <p className="muted">귀여운 강아지 10종 중에 고르거나, 좋아하는 이미지를 올려도 돼요. 언제든 설정에서 바꿀 수 있어요.</p>

      <div className="profile-preview">
        <Avatar presetId={profile?.agent.preset_id} imageUrl={profile?.agent.image_url} size={88} alt="미리보기" />
        <Field label="비서 이름" htmlFor="agent-name" hint="기본 이름은 '태리'예요">
          <Input id="agent-name" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>

      <ProfilePicker />

      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" disabled={!name.trim()} onClick={() => void save()}>다음</Button>
      </div>
    </div>
  );
}
