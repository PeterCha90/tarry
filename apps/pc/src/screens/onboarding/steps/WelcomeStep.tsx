import { DOG_PRESETS } from '../../../assets/dogs';
import { Icon, type IconName } from '../../../components/Icon';
import { Avatar, Button } from '../../../components/ui';
import { useAuth } from '../../../data/hooks';
import type { StepProps } from '../Onboarding';

const POINTS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'device', title: '이 PC가 Core Device가 돼요', text: 'Claude Code, Codex, Ollama 같은 AI 도구는 이 PC에서만 실행돼요.' },
  { icon: 'key', title: '복구 키를 한 번만 보여드려요', text: '기억 백업을 지키는 열쇠예요. 꼭 안전한 곳에 적어 두세요.' },
  { icon: 'phone', title: '모바일은 QR로 연결해요', text: '마지막 단계에서 폰으로 QR 코드를 스캔하면 끝나요.' },
];

export function WelcomeStep({ next }: StepProps) {
  const { state } = useAuth();
  const email = state.status === 'signedIn' ? state.user.email : '';
  return (
    <div className="step-body">
      <div className="welcome-dogs" aria-hidden="true">
        {DOG_PRESETS.slice(0, 4).map((d) => <Avatar key={d.id} presetId={d.id} size={56} />)}
      </div>
      <h1>환영해요! 먼저 이 PC를 설정할게요</h1>
      <p className="muted"><strong>{email}</strong> 계정으로 로그인했어요. 아래 순서로 차근차근 진행해요.</p>
      <ul className="point-list">
        {POINTS.map((p) => (
          <li key={p.title}>
            <span className="point-icon"><Icon name={p.icon} size={20} /></span>
            <div>
              <strong>{p.title}</strong>
              <p className="muted small">{p.text}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" onClick={next}>시작하기</Button>
      </div>
    </div>
  );
}
