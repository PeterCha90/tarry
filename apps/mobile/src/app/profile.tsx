import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { agentName, useTr } from '@/i18n';
import { useProfile } from '@/data/hooks';
import { DOG_ART } from '@/assets/dogArt';
import { useTheme } from '@/theme';
import { AppText, Button, IconButton, PressableScale, Screen, ScreenHeader, SectionTitle, TextField } from '@/ui/primitives';
import { AgentAvatar, DogAvatar } from '@/ui/DogAvatar';
import { useToast } from '@/ui/Toast';
import { pickAvatarImage } from '@/native/filePicker';
import { haptic } from '@/native/haptics';

function PresetTile({ id, name, selected, onPress }: { id: string; name: string; selected: boolean; onPress: () => void }) {
  const t = useTheme();
  const style = useAnimatedStyle(() => ({ transform: [{ scale: withSpring(selected ? 1.06 : 1, { duration: 240, dampingRatio: 0.6 }) }] }));
  return (
    <View style={{ width: '20%' }}>
    <PressableScale testID={`preset-${id}`} accessibilityRole="radio" accessibilityState={{ selected }} accessibilityLabel={name} onPress={onPress} style={{ alignItems: 'center', paddingVertical: 6 }}>
      {/* rounded square ring around a rounded-square picture: outer radius = inner radius + padding + border */}
      <Animated.View style={[{ padding: 3, borderRadius: t.radius.md + 5.5, borderWidth: 2.5, borderColor: selected ? t.colors.primary : 'transparent' }, style]}>
        <View style={{ borderRadius: t.radius.md, overflow: 'hidden' }}>
          <DogAvatar presetId={id} size={52} />
        </View>
      </Animated.View>
      <AppText variant="caption" tone={selected ? 'primary' : 'muted'} weight={selected ? 'bold' : 'regular'}>
        {name}
      </AppText>
    </PressableScale>
    </View>
  );
}

/** PROF-1..4: agent name, 10 dog presets, custom photo; and your own display name. */
export default function ProfileScreen() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { agent, profile, updateAgent, updateDisplayName } = useProfile();
  const shownName = agentName(agent.name);
  const [name, setName] = useState(shownName);
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = name.trim() !== shownName || displayName.trim() !== (profile?.display_name ?? '');

  const save = async () => {
    setBusy(true);
    setError(null);
    // the default name is shown translated; only a real rename is stored
    if (name.trim() !== shownName) {
      const a = await updateAgent({ name });
      if (!a.ok) {
        setBusy(false);
        return setError(a.error);
      }
    }
    await updateDisplayName(displayName);
    setBusy(false);
    haptic.success();
    toast.show({ message: tr('profile.saved'), tone: 'success' });
  };

  const choosePreset = async (id: string) => {
    haptic.tap();
    await updateAgent({ presetId: id });
  };

  const upload = async () => {
    const res = await pickAvatarImage();
    if (!res.ok) return toast.show({ message: res.error, tone: 'warning' });
    if (!res.value) return;
    const r = await updateAgent({ imageUri: res.value });
    if (r.ok) {
      haptic.success();
      toast.show({ message: tr('profile.photoChanged'), tone: 'success' });
    } else toast.show({ message: r.error, tone: 'danger' });
  };

  return (
    <Screen edges={['top', 'bottom']} testID="profile-screen">
      <ScreenHeader title={tr('profile.title')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.xxxl }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center', gap: t.spacing.md }}>
            <AgentAvatar presetId={agent.preset_id} imageUrl={agent.image_url} size={112} />
            <Button label={tr('profile.changePhoto')} icon="image-outline" variant="secondary" size="sm" fullWidth={false} onPress={upload} testID="upload-avatar" />
          </View>

          <SectionTitle>{tr('profile.presets')}</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {DOG_ART.map((d) => (
              <PresetTile key={d.id} id={d.id} name={d.label} selected={agent.preset_id === d.id && !agent.image_url} onPress={() => choosePreset(d.id)} />
            ))}
          </View>

          <SectionTitle>{tr('profile.names')}</SectionTitle>
          <View style={{ gap: t.spacing.md }}>
            <TextField label={tr('profile.agentName')} value={name} onChangeText={setName} placeholder={tr('agent.defaultName')} maxLength={20} error={error} testID="agent-name-input" />
            <TextField label={tr('profile.myName')} value={displayName} onChangeText={setDisplayName} placeholder={tr('profile.myNamePlaceholder')} maxLength={30} testID="display-name-input" />
            <Button label={tr('common.save')} onPress={save} loading={busy} disabled={!dirty} testID="save-profile" />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
