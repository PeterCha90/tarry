import { useMemo, type ReactNode } from 'react';
import { Platform, Text } from 'react-native';
import { markdownPreview, type Inline } from '@tarry/a2ui-native';
import { sans } from '@/theme/fonts';
import { AppText, type AppTextProps } from './primitives';

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

function draw(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.text;
      case 'code':
        return (
          <Text key={i} style={{ fontFamily: MONO }}>
            {n.text}
          </Text>
        );
      case 'bold':
        return (
          <Text key={i} style={{ fontFamily: sans.semibold }}>
            {draw(n.children)}
          </Text>
        );
      case 'italic':
        return (
          <Text key={i} style={{ fontStyle: 'italic' }}>
            {draw(n.children)}
          </Text>
        );
      case 'strike':
        return (
          <Text key={i} style={{ textDecorationLine: 'line-through' }}>
            {draw(n.children)}
          </Text>
        );
      case 'link':
        return draw(n.children);
    }
  });
}

/**
 * A bubble's Markdown as running text, for a one- or two-line preview (the 댓글 banner and the quote in a bubble):
 * emphasis and code are drawn, blocks are joined into the line, and nothing in it can be pressed.
 */
export function MarkdownPreview({ content, ...rest }: { content: string } & Omit<AppTextProps, 'children'>) {
  const nodes = useMemo(() => markdownPreview(content), [content]);
  // plain text stays a plain string child
  const only = nodes.length === 1 && nodes[0]!.t === 'text' ? nodes[0]!.text : null;
  return <AppText {...rest}>{only ?? draw(nodes)}</AppText>;
}
