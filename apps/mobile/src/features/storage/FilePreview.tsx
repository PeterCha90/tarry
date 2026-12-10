import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { MarkdownText } from '@tarry/a2ui-native';
import { ImageViewer } from '@/features/chat/ImageViewer';
import { useTr } from '@/i18n';
import { readLocalFile, shareReceivedFile } from '@/native/fileTransfer';
import { useTheme } from '@/theme';
import { AppText, IconButton, Separator } from '@/ui/primitives';
import { decodeText, type PreviewKind } from './previewKind';

/** A file that is already on this phone, and how to show it. */
export interface PreviewTarget {
  uri: string;
  name: string;
  kind: PreviewKind;
}

type Load = { status: 'loading' } | { status: 'ready'; text: string; cut: boolean } | { status: 'error' };

/**
 * A look at a file before it goes anywhere: pictures (the chat's viewer), PDFs (the system web view), Markdown and
 * plain text. The share button hands the file to another app, as tapping a file did before there was a preview.
 */
export function FilePreview({ target, onClose }: { target: PreviewTarget | null; onClose: () => void }) {
  // the file stays on screen while its preview leaves
  const [last, setLast] = useState(target);
  if (target && target !== last) setLast(target);
  const shown = target ?? last;
  if (!shown) return null;
  const visible = target !== null;
  if (shown.kind === 'image') return <ImageViewer visible={visible} uri={shown.uri} name={shown.name} size={null} onClose={onClose} />;
  return <DocumentPreview key={shown.uri} target={shown} visible={visible} onClose={onClose} />;
}

function DocumentPreview({ target, visible, onClose }: { target: PreviewTarget; visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const insets = useSafeAreaInsets();
  const { uri, name, kind } = target;
  const [load, setLoad] = useState<Load>({ status: 'loading' });

  // the text is read and decoded here; a PDF is read by the web view itself
  useEffect(() => {
    if (kind === 'pdf' || !visible) return;
    let alive = true;
    setLoad({ status: 'loading' });
    readLocalFile(uri).then(
      (bytes) => alive && setLoad({ status: 'ready', ...decodeText(bytes) }),
      () => alive && setLoad({ status: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [uri, kind, visible]);

  const wait = (
    <View style={[styles.center, { backgroundColor: t.colors.bg }]} accessibilityRole="progressbar" accessibilityLabel={tr('storage.previewLoading')}>
      <ActivityIndicator color={t.colors.primary} />
    </View>
  );
  const failed = (
    <View style={styles.center} testID="file-preview-error">
      <AppText tone="muted" style={{ textAlign: 'center' }}>
        {tr('storage.previewFailed')}
      </AppText>
    </View>
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View testID="file-preview" style={[styles.fill, { backgroundColor: t.colors.bg, paddingTop: insets.top }]}>
        <View style={[styles.bar, { paddingLeft: t.spacing.lg, paddingRight: t.spacing.xs }]}>
          <AppText variant="label" weight="semibold" numberOfLines={1} accessibilityRole="header" style={styles.fill}>
            {name}
          </AppText>
          <IconButton testID="file-preview-share" name="share-outline" label={tr('chat.shareImage')} onPress={() => void shareReceivedFile(uri)} />
          <IconButton testID="file-preview-close" name="close" label={tr('common.close')} onPress={onClose} />
        </View>
        <Separator />
        {kind === 'pdf' ? (
          load.status === 'error' ? (
            failed
          ) : (
            <WebView
              testID="file-preview-pdf"
              source={{ uri }}
              // a local file: the page may read nothing but itself, runs no script and goes nowhere else
              allowingReadAccessToURL={uri}
              originWhitelist={['file://*']}
              javaScriptEnabled={false}
              onShouldStartLoadWithRequest={(r) => r.url.startsWith('file://')}
              startInLoadingState
              renderLoading={() => <View style={StyleSheet.absoluteFill}>{wait}</View>}
              onError={() => setLoad({ status: 'error' })}
              style={[styles.fill, { backgroundColor: t.colors.bg }]}
            />
          )
        ) : load.status === 'loading' ? (
          wait
        ) : load.status === 'error' ? (
          failed
        ) : (
          <ScrollView testID="file-preview-text" contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.lg + insets.bottom }}>
            {kind === 'markdown' ? <MarkdownText content={load.text} /> : <AppText selectable>{load.text}</AppText>}
            {load.cut ? (
              <AppText variant="caption" tone="muted" style={{ marginTop: t.spacing.lg }}>
                {tr('storage.previewTextCut')}
              </AppText>
            ) : null}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 52 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
});
