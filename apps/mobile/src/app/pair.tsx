import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useTr } from '@/i18n';
import { useDevices } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Chip, Icon, Screen } from '@/ui/primitives';
import { CodeInput } from '@/ui/CodeInput';
import { useToast } from '@/ui/Toast';
import { currentDeviceName, currentPlatform, parsePairingPayload } from '@/native/pairing';
import { haptic } from '@/native/haptics';
import { skipPairing } from '@/state/app';

import { USE_MOCK as MOCK } from '@/data/env';

type Mode = 'scan' | 'code';

/** PRD 4.3: pair this phone with the Core PC by scanning its QR code or typing the 6 digit code. */
export default function PairScreen() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { pairWithCode, paired } = useDevices();
  const params = useLocalSearchParams<{ code?: string }>();
  const [mode, setMode] = useState<Mode>('scan');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scanLock = useRef(false);

  const finish = useCallback(async () => {
    // the push token is registered by `usePushRegistration` as soon as this device shows up as paired
    haptic.success();
    toast.show({ message: tr('pair.paired'), tone: 'success' });
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [toast, tr]);

  const submit = useCallback(
    async (value: string) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        const res = await pairWithCode(value, { name: currentDeviceName(), platform: currentPlatform() });
        if (!res.ok) {
          haptic.error();
          setError(res.error);
          setCode('');
          return;
        }
        await finish();
      } finally {
        setBusy(false);
        scanLock.current = false;
      }
    },
    [busy, finish, pairWithCode],
  );

  // Deep link `tarry://pair?code=XXXXXX` (QR scanned with the system camera).
  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (deepLinkHandled.current || !params.code) return;
    const parsed = parsePairingPayload(String(params.code));
    if (!parsed) return;
    deepLinkHandled.current = true;
    setMode('code');
    setCode(parsed);
    void submit(parsed);
  }, [params.code, submit]);

  const onScanned = useCallback(
    ({ data }: { data: string }) => {
      if (scanLock.current) return;
      const parsed = parsePairingPayload(data);
      if (!parsed) {
        // Ignore unrelated QR codes but tell the user once per second.
        scanLock.current = true;
        setError(tr('pair.notTarryQr'));
        setTimeout(() => (scanLock.current = false), 1500);
        return;
      }
      scanLock.current = true;
      haptic.medium();
      void submit(parsed);
    },
    [submit, tr],
  );

  const close = () => {
    skipPairing();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.xl, gap: t.spacing.lg, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: t.spacing.xs }}>
            <AppText variant="h1" accessibilityRole="header">
              {tr('pair.title')}
            </AppText>
            <AppText tone="muted">
              {tr('pair.body')}
            </AppText>
          </View>

          <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
            <Chip label={tr('pair.scan')} icon="qr-code-outline" selected={mode === 'scan'} onPress={() => setMode('scan')} testID="mode-scan" />
            <Chip label={tr('pair.code')} icon="keypad-outline" selected={mode === 'code'} onPress={() => setMode('code')} testID="mode-code" />
          </View>

          {mode === 'scan' ? (
            <View style={[styles.cameraBox, { borderRadius: t.radius.xl, backgroundColor: t.colors.surfaceSunken }]}>
              {permission?.granted ? (
                <>
                  <CameraView
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onBarcodeScanned={onScanned}
                  />
                  <View pointerEvents="none" style={styles.frameWrap}>
                    <View style={[styles.frame, { borderColor: t.colors.primary }]} />
                  </View>
                </>
              ) : (
                <View style={styles.permission}>
                  <Icon name="camera-outline" size={40} color={t.colors.primary} />
                  <AppText variant="h4" style={{ textAlign: 'center' }}>
                    {tr('pair.cameraNeeded')}
                  </AppText>
                  <AppText tone="muted" style={{ textAlign: 'center' }}>
                    {permission && !permission.canAskAgain ? tr('pair.cameraSettings') : tr('pair.cameraUse')}
                  </AppText>
                  {permission?.canAskAgain !== false ? <Button label={tr('pair.allowCamera')} onPress={requestPermission} fullWidth={false} size="sm" testID="grant-camera" /> : null}
                </View>
              )}
              {busy ? (
                <View style={[StyleSheet.absoluteFill, styles.busy, { backgroundColor: t.colors.overlay }]}>
                  <AppText tone="inverse" weight="semibold">
                    {tr('pair.connecting')}
                  </AppText>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={{ gap: t.spacing.md }}>
              <CodeInput
                value={code}
                onChange={(v) => {
                  setCode(v);
                  setError(null);
                  if (v.length === 6) void submit(v);
                }}
                autoFocus
                error={!!error}
                testID="pair-code-input"
              />
              <Button label={tr('pair.connect')} onPress={() => void submit(code)} loading={busy} disabled={code.length !== 6} testID="pair-submit" />
              {__DEV__ && MOCK ? (
                <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
                  {tr('auth.mockCode')}
                </AppText>
              ) : null}
            </View>
          )}

          {error ? <Banner tone="danger" icon="alert-circle" text={error} /> : null}

          <View style={{ flex: 1 }} />
          <Button label={paired ? tr('common.close') : tr('pair.later')} variant="ghost" onPress={close} testID="pair-skip" />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cameraBox: { height: 320, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  frameWrap: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 200, height: 200, borderWidth: 3, borderRadius: 24 },
  permission: { alignItems: 'center', gap: 10, padding: 24 },
  busy: { alignItems: 'center', justifyContent: 'center' },
});
