/** Keeps an error in one part of the puppy's home from taking Tarry's whole window with it. */
import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export class Boundary extends Component<{ fallback: ReactNode; onError?: (error: unknown) => void; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }
  override render() {
    return this.state.broken ? this.props.fallback : this.props.children;
  }
}

/** The home itself could not be read. */
export function LoadFailed() {
  const { t } = useTranslation();
  return (
    <div className="center-fill">
      <p className="muted" role="alert">{t('pet.loadFailed')}</p>
    </div>
  );
}
