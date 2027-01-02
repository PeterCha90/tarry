/** The puppy's home. It works whether or not the dog is out on the desktop. */
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { describeError, TarryError } from '@tarry/client';
import { growthScale, type PetAction } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Button, Card, PageHeader, Switch, useToast } from '../../components/ui';
import { usePet, useStore } from '../../data/hooks';
import { currentLanguage } from '../../i18n';
import { petSwitch } from '../../pet/petSwitch';
import { Boundary } from './Boundary';
import { RoomCanvas } from './RoomCanvas';
import type { RoomPlay } from './roomPlay';
import './pet.css';

export default function PetHomeScreen() {
  const { t } = useTranslation();
  const { view, online, care } = usePet();
  const toast = useToast();
  const on = useStore(petSwitch);
  const play = useRef<RoomPlay | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Something is on its way to the dog or in the air. */
  const [busy, setBusy] = useState(false);
  /** What the treat on its way is: the meal or a treat. */
  const given = useRef<'feed' | 'treat'>('treat');

  const count = useRef<(action: PetAction) => Promise<void>>(async () => {});
  count.current = (action) => {
    return care(action).catch((e: unknown) => {
      const offline = e instanceof TarryError && e.code === 'pet_offline';
      toast.show(offline ? t('pet.offline') : describeError(e, currentLanguage()), 'danger');
    });
  };

  const onReady = useCallback(() => setReady(true), []);
  const onFail = useCallback((error: unknown) => {
    console.error('the puppy cannot be shown', error);
    setFailed(true);
    // what was on its way is given up
    setBusy(false);
  }, []);
  const onEvent = useCallback((event: 'fed' | 'fetched') => {
    setBusy(false);
    void count.current(event === 'fed' ? given.current : 'play');
  }, []);

  // without a picture of the dog there is nothing to wait for: the care is counted at once, one at a time
  const countAlone = (action: PetAction) => {
    setBusy(true);
    void count.current(action).finally(() => setBusy(false));
  };
  const give = (what: 'feed' | 'treat') => {
    if (failed) return countAlone(what);
    if (!play.current?.toss()) return;
    given.current = what;
    setBusy(true);
  };
  const throwIt = () => {
    if (failed) return countAlone('play');
    if (play.current?.throwBoomerang()) setBusy(true);
  };

  const can = (ready || failed) && !busy && online && view !== null;

  const bar = (name: 'fullness' | 'mood', value: number) => (
    <div className="pet-bar">
      <div className="pet-bar-head">
        <strong>{t(`pet.${name}`)}</strong>
        <span className="muted small">{value}</span>
      </div>
      <div className="pet-bar-track" role="progressbar" aria-label={t(`pet.${name}`)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
        <div className="pet-bar-fill" style={{ width: `${value}%` }} />
      </div>
    </div>
  );

  const check = (name: 'feed' | 'play', done: boolean) => (
    <div className="pet-check" data-testid={`pet-check-${name}`}>
      <span className={done ? 'pet-check-done' : 'muted'}>
        <Icon name={done ? 'check' : 'minus'} size={16} />
      </span>
      <span>{t(`pet.${name}`)}</span>
      <span className={done ? 'small pet-check-done' : 'small muted'}>{t(done ? 'pet.done' : 'pet.notDone')}</span>
    </div>
  );

  return (
    <div className="page">
      <PageHeader title={t('pet.title')} />
      <div className="pet-home">
        {/* the gems, the shop and the wardrobe go here */}
        <div className="pet-home-extra" data-testid="pet-home-extra" />
        <div className="pet-home-grid">
          <div className="pet-home-column">
            {failed ? (
              <div className="pet-room" style={{ height: 300 }}>
                <p className="pet-room-failed muted" role="alert">{t('pet.loadFailed')}</p>
              </div>
            ) : (
              <div role="img" aria-label={t('pet.room')}>
                {/* where there is no WebGL at all, making the picture throws */}
                <Boundary fallback={null} onError={onFail}>
                  <RoomCanvas scale={view?.scale ?? growthScale(0)} play={play} onReady={onReady} onFail={onFail} onEvent={onEvent} />
                </Boundary>
              </div>
            )}
            <div className="pet-buttons">
              <Button variant="primary" disabled={!can || view.fed} onClick={() => give('feed')}>{t('pet.feed')}</Button>
              <Button variant="secondary" disabled={!can || view.treats === 0} onClick={() => give('treat')}>{t('pet.treat')}</Button>
              <Button variant="secondary" disabled={!can} onClick={throwIt}>{t('pet.play')}</Button>
            </div>
            {!online && <p className="muted small">{view ? t('pet.offline') : t('pet.loadFailed')}</p>}
          </div>
          <div className="pet-home-column">
            {view && (
              <>
                <Card className="stack">
                  {bar('fullness', view.fullness)}
                  {bar('mood', view.mood)}
                </Card>
                <Card className="stack">
                  {check('feed', view.fed)}
                  {check('play', view.played)}
                  <p className="muted small">{t('pet.treats', { count: view.treats })}</p>
                  <p className="small">{t('pet.careDays', { count: view.careDays })}</p>
                </Card>
              </>
            )}
            <Card>
              <div className="setting-row">
                <div className="grow">
                  <strong>{t('settings.pet.show')}</strong>
                  <p className="muted small">{t('settings.pet.hint')}</p>
                </div>
                <Switch label={t('settings.pet.show')} checked={on} onChange={petSwitch.set} />
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
