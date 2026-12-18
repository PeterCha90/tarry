import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { HIGHLIGHT_COLORS, HIGHLIGHT_SWATCHES, type EditorCommand, type EditorState, type HighlightColor } from '@tarry/notepad-editor/bridge';
import { MaterialIcons } from '@expo/vector-icons';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, Icon, PressableScale, type IconName } from '@/ui/primitives';

/** Height of the bar with the space above it: the page keeps this much free over the first line (see page.css). */
export const NOTE_TOOLBAR_HEIGHT = 44;

interface Tool {
  name: EditorCommand;
  icon?: IconName;
  /** A letter in place of an icon. */
  glyph?: string;
  strike?: boolean;
  underline?: boolean;
  /** Drawn from the Material set: Ionicons has no indent. */
  indent?: 'format-indent-increase' | 'format-indent-decrease';
  /** From the Material set too. */
  page?: boolean;
}

const TOOLS = [
  { name: 'heading', label: 'notepad.toolHeading', glyph: 'H' },
  { name: 'bold', label: 'notepad.toolBold', glyph: 'B' },
  { name: 'underline', label: 'notepad.toolUnderline', glyph: 'U', underline: true },
  { name: 'strike', label: 'notepad.toolStrike', glyph: 'S', strike: true },
  { name: 'highlight', label: 'notepad.toolHighlight', glyph: 'A' },
  { name: 'bulletList', label: 'notepad.toolBullet', icon: 'list' },
  { name: 'taskList', label: 'notepad.toolTask', icon: 'checkbox-outline' },
  { name: 'toggle', label: 'notepad.toolToggle', icon: 'caret-forward' },
  { name: 'quote', label: 'notepad.toolQuote', glyph: '|' },
  { name: 'outdent', label: 'notepad.toolOutdent', indent: 'format-indent-decrease' },
  { name: 'indent', label: 'notepad.toolIndent', indent: 'format-indent-increase' },
  { name: 'pageBreak', label: 'notepad.pageBreak', page: true },
  { name: 'undo', label: 'notepad.toolUndo', icon: 'arrow-undo-outline' },
  { name: 'redo', label: 'notepad.toolRedo', icon: 'arrow-redo-outline' },
] as const satisfies readonly (Tool & { label: string })[];

/**
 * The editing tools of an open note, floating over the top of its text. Slides sideways where the screen is narrow.
 * The highlighter opens its colours in a second bar below.
 */
export function NoteToolbar({ state, onCommand, onPicture }: { state: EditorState; onCommand: (name: EditorCommand, color?: HighlightColor | null) => void; onPicture: () => void }) {
  const { active, highlight } = state;
  const [palette, setPalette] = useState(false);
  const t = useTheme();
  const tr = useTr();
  return (
    <View pointerEvents="box-none" style={styles.slot}>
      <View style={[styles.bar, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
        <ScrollView
          horizontal
          testID="note-toolbar"
          accessibilityRole="toolbar"
          accessibilityLabel={tr('notepad.toolbar')}
          showsHorizontalScrollIndicator={false}
          // a tool acts on the line being written: the keyboard stays
          keyboardShouldPersistTaps="always"
          contentContainerStyle={styles.row}
        >
          <PressableScale testID="note-tool-picture" accessibilityRole="button" accessibilityLabel={tr('notepad.toolPicture')} haptics onPress={onPicture} scaleTo={0.9} style={styles.tool}>
            <Icon name="image-outline" size={20} color={t.colors.primary} />
          </PressableScale>
          <View style={[styles.line, { backgroundColor: t.colors.border }]} />
          {TOOLS.map((entry) => {
            const tool: Tool = entry;
            const on = active.includes(tool.name);
            // only a list item that can move
            const off = (tool.name === 'indent' && !state.canIndent) || (tool.name === 'outdent' && !state.canOutdent);
            const color = on ? t.colors.primary : t.colors.text;
            return (
              <PressableScale
                key={tool.name}
                testID={`note-tool-${tool.name}`}
                accessibilityRole="button"
                accessibilityLabel={tr(entry.label)}
                accessibilityState={off ? { disabled: true } : { selected: on }}
                disabled={off}
                haptics
                onPress={() => {
                  setPalette(tool.name === 'highlight' && !palette);
                  if (tool.name !== 'highlight') onCommand(tool.name);
                }}
                scaleTo={0.9}
                style={[styles.tool, on || (tool.name === 'highlight' && palette) ? { backgroundColor: t.colors.primarySubtle } : null, off ? styles.off : null]}
              >
                {tool.page ? (
                  <MaterialIcons name="insert-page-break" size={20} color={color} accessible={false} accessibilityElementsHidden importantForAccessibility="no" />
                ) : tool.name === 'highlight' ? (
                  <View style={[styles.marker, { backgroundColor: HIGHLIGHT_SWATCHES[highlight ?? HIGHLIGHT_COLORS[0]] }]}>
                    <AppText weight="bold" style={styles.markerGlyph}>
                      {tool.glyph}
                    </AppText>
                  </View>
                ) : tool.indent ? (
                  <MaterialIcons name={tool.indent} size={21} color={color} accessible={false} accessibilityElementsHidden importantForAccessibility="no" />
                ) : tool.icon ? (
                  <Icon name={tool.icon} size={tool.name === 'toggle' ? 17 : 20} color={color} />
                ) : (
                  <AppText weight="bold" style={[styles.glyph, { color }, tool.strike ? styles.strike : null, tool.underline ? styles.underline : null]}>
                    {tool.glyph}
                  </AppText>
                )}
              </PressableScale>
            );
          })}
        </ScrollView>
      </View>
      {palette ? (
        <View testID="note-palette" style={[styles.bar, styles.palette, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
          {HIGHLIGHT_COLORS.map((c) => (
            <PressableScale
              key={c}
              testID={`note-color-${c}`}
              accessibilityRole="button"
              accessibilityLabel={tr(`notepad.color.${c}`)}
              accessibilityState={{ selected: highlight === c }}
              haptics
              scaleTo={0.9}
              onPress={() => {
                setPalette(false);
                // the page takes a colour off when it is asked for again: here it was picked, so it stays
                if (highlight !== c) onCommand('highlight', c);
              }}
              style={styles.swatchTouch}
            >
              <View style={[styles.swatch, { backgroundColor: HIGHLIGHT_SWATCHES[c], borderColor: highlight === c ? t.colors.primary : 'transparent' }]} />
            </PressableScale>
          ))}
          <PressableScale
            testID="note-color-none"
            accessibilityRole="button"
            accessibilityLabel={tr('notepad.highlightNone')}
            haptics
            scaleTo={0.9}
            onPress={() => {
              setPalette(false);
              onCommand('highlight', null);
            }}
            style={styles.swatchTouch}
          >
            <Icon name="close" size={20} color={t.colors.textMuted} />
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { position: 'absolute', top: 6, left: 12, right: 12, alignItems: 'center' },
  bar: {
    maxWidth: '100%',
    height: NOTE_TOOLBAR_HEIGHT,
    borderRadius: NOTE_TOOLBAR_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#2A2622',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  row: { alignItems: 'center', paddingHorizontal: 6, gap: 2 },
  tool: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  line: { width: StyleSheet.hairlineWidth, height: 20, marginHorizontal: 3 },
  off: { opacity: 0.35 },
  glyph: { fontSize: 17, lineHeight: 22 },
  marker: { width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  markerGlyph: { fontSize: 15, lineHeight: 19, color: '#2A2622' },
  palette: { flexDirection: 'row', alignItems: 'center', marginTop: 6, paddingHorizontal: 4 },
  swatchTouch: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 3 },
  strike: { textDecorationLine: 'line-through' },
  underline: { textDecorationLine: 'underline' },
});
