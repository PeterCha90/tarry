import { useRef, useState } from 'react';
import { DOG_PRESETS } from '../assets/dogs';
import { useProfile } from '../data/hooks';
import { Icon } from './Icon';
import { Avatar, Button, errMessage, useToast } from './ui';

/** 10 dog presets + custom upload (PROF-1, PROF-2). Used by onboarding and settings. */
export function ProfilePicker() {
  const { profile, setPreset, uploadImage } = useProfile();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const custom = !!profile?.agent.image_url;

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      await uploadImage(file);
      toast.show('프로필 이미지를 바꿨어요');
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div className="stack">
      <div className="dog-grid" role="radiogroup" aria-label="프로필 이미지">
        {DOG_PRESETS.map((d) => {
          const active = !custom && profile?.agent.preset_id === d.id;
          return (
            <button key={d.id} type="button" role="radio" aria-checked={active} aria-label={d.label} title={d.label} className={`dog-option${active ? ' dog-active' : ''}`} onClick={() => void setPreset(d.id)}>
              <Avatar presetId={d.id} size={72} />
              <span className="small">{d.label}</span>
              {active && <span className="dog-check"><Icon name="check" size={12} /></span>}
            </button>
          );
        })}
        <button type="button" className={`dog-option dog-upload${custom ? ' dog-active' : ''}`} onClick={() => fileRef.current?.click()} aria-label="내 이미지 올리기">
          {custom ? <Avatar imageUrl={profile?.agent.image_url} size={72} /> : <span className="dog-upload-icon"><Icon name="upload" size={24} /></span>}
          <span className="small">{custom ? '내 이미지' : '직접 올리기'}</span>
          {custom && <span className="dog-check"><Icon name="check" size={12} /></span>}
        </button>
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden data-testid="profile-file" onChange={(e) => void onFile(e.target.files?.[0])} />
      {busy && <p className="muted small">이미지를 올리는 중이에요...</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
      {custom && <div><Button size="sm" variant="ghost" onClick={() => void setPreset(profile?.agent.preset_id ?? 'dog-01')}>기본 강아지로 되돌리기</Button></div>}
    </div>
  );
}
