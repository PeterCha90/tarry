import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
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
    toast.show({ message: 'PC와 연결됐어요', tone: 'success' });
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [toast]);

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
        setError('Tarry 연결 QR 코드가 아니에요');
        setTimeout(() => (scanLock.current = false), 1500);
        return;
      }
      scanLock.current = true;
      haptic.medium();
      void submit(parsed);
    },
    [submit],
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
              PC와 연결하기
            </AppText>
            <AppText tone="muted">
              PC의 Tarry 앱에 표시된 QR 코드를 스캔하거나, 6자리 코드를 입력해 주세요.
            </AppText>
          </View>

          <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
            <Chip label="QR 스캔" icon="qr-code-outline" selected={mode === 'scan'} onPress={() => setMode('scan')} testID="mode-scan" />
            <Chip label="코드 입력" icon="keypad-outline" selected={mode === 'code'} onPress={() => setMode('code')} testID="mode-code" />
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
                    카메라 권한이 필요해요
                  </AppText>
                  <AppText tone="muted" style={{ textAlign: 'center' }}>
                    {permission && !permission.canAskAgain ? '설정 앱에서 카메라를 허용해 주세요. 아니면 코드를 직접 입력할 수 있어요.' : 'QR 코드를 읽는 데만 사용해요.'}
                  </AppText>
                  {permission?.canAskAgain !== false ? <Button label="카메라 허용" onPress={requestPermission} fullWidth={false} size="sm" testID="grant-camera" /> : null}
                </View>
              )}
              {busy ? (
                <View style={[StyleSheet.absoluteFill, styles.busy, { backgroundColor: t.colors.overlay }]}>
                  <AppText tone="inverse" weight="semibold">
                    연결하는 중...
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
              <Button label="연결하기" onPress={() => void submit(code)} loading={busy} disabled={code.length !== 6} testID="pair-submit" />
              {__DEV__ && MOCK ? (
                <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
                  목업 어댑터: 코드는 123456
                </AppText>
              ) : null}
            </View>
          )}

          {error ? <Banner tone="danger" icon="alert-circle" text={error} /> : null}

          <View style={{ flex: 1 }} />
          <Button label={paired ? '닫기' : '나중에 할게요'} variant="ghost" onPress={close} testID="pair-skip" />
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
