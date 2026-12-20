import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createBrowserNative } from '../native/bridge';
import { renderApp } from '../test/render';
import type { ModelsPort, ModelsState } from '../data/ports';
import { defaultChoice, isListed, modelChoices } from './settings/ModelSelect';

describe('settings', () => {
  it('lists devices and revokes a non-Core device', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('연동된 기기', { selector: 'section, div' });
    expect(within(section).getByText('iPhone 16')).toBeInTheDocument();
    expect(within(section).getByText('Core')).toBeInTheDocument();
    await user.click(within(section).getAllByRole('button', { name: '연동 해제' })[0]!);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '해제' }));
    await waitFor(() => expect(client.devices.getSnapshot().devices.some((d) => d.name === 'iPhone 16')).toBe(false));
  });

  it('force release dialog: submit is disabled until a code is requested and filled in', async () => {
    const { user, client } = renderApp({ route: '/settings', mock: { password: 'password1', core: 'elsewhere' } });
    const win = client.devices.getSnapshot().devices.find((d) => d.name === '사무실 Windows PC')!;
    await screen.findByLabelText('연동된 기기', { selector: 'section, div' });
    const banner = await screen.findByText('Core PC를 쓸 수 없나요?');
    expect(banner).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '강제 해제' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: '강제 해제' });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByLabelText('비밀번호'), 'password1');
    expect(submit).toBeDisabled(); // no code requested yet
    await user.click(within(dialog).getByRole('button', { name: '코드 받기' }));
    await user.type(within(dialog).getByLabelText('이메일 인증 코드'), '123456');
    expect(submit).toBeEnabled();
    await user.click(submit);
    await waitFor(() => expect(client.devices.getSnapshot().devices.some((d) => d.id === win.id)).toBe(false));
  });

  it('force release with a wrong code shows an error and keeps the Core', async () => {
    const { user, client } = renderApp({ route: '/settings', mock: { password: 'password1', core: 'elsewhere' } });
    const win = client.devices.getSnapshot().devices.find((d) => d.name === '사무실 Windows PC')!;
    await user.click(await screen.findByRole('button', { name: '강제 해제' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('비밀번호'), 'password1');
    await user.click(within(dialog).getByRole('button', { name: '코드 받기' }));
    await user.type(within(dialog).getByLabelText('이메일 인증 코드'), '000000');
    await user.click(within(dialog).getByRole('button', { name: '강제 해제' }));
    expect(await within(dialog).findByText(/맞지 않아요/)).toBeInTheDocument();
    expect(client.devices.getSnapshot().devices.some((d) => d.id === win.id)).toBe(true);
  });

  it('delete account asks for a confirmation phrase', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    await user.click((await screen.findAllByRole('button', { name: '계정 삭제' }))[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '영구 삭제' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('확인 문구');
    expect(client.auth.getSnapshot().status).toBe('signedIn');
    await user.type(within(dialog).getByLabelText('삭제 확인'), '삭제');
    await user.click(within(dialog).getByRole('button', { name: '영구 삭제' }));
    await waitFor(() => expect(client.auth.getSnapshot().status).toBe('signedOut'));
  });

  it('profile: rename the agent', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const input = await screen.findByLabelText('비서 이름');
    await user.clear(input);
    await user.type(input, '뭉치');
    await user.click(within(input.closest('.field') as HTMLElement).getByRole('button', { name: '저장' }));
    expect(client.profile.getSnapshot()?.agent.name).toBe('뭉치');
  });

  it('reminder defaults can be changed (NOTI-3)', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('알림 기본값', { selector: 'section, div' });
    await user.selectOptions(within(section).getByLabelText('알림 시간 선택'), '30');
    await user.click(within(section).getAllByRole('button', { name: '추가' })[0]!);
    expect(client.reminders.getSnapshot().defaults.offsets_min).toEqual([120, 30]);
  });

  it('workspace folder allowlist add and remove', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('작업 폴더 허용 목록', { selector: 'section, div' });
    await user.type(within(section).getByLabelText('폴더 경로'), '/Users/peter/notes{Enter}');
    expect(client.settings.getSnapshot().workspaceFolders).toContain('/Users/peter/notes');
    await user.click(within(section).getByRole('button', { name: '/Users/peter/notes 제거' }));
    expect(client.settings.getSnapshot().workspaceFolders).not.toContain('/Users/peter/notes');
  });

  it('API keys go to the native keychain and the UI only learns that a key exists', async () => {
    const native = createBrowserNative();
    const { user } = renderApp({ route: '/settings', native });
    const section = await screen.findByLabelText('엔진 API 키', { selector: 'section, div' });
    const input = within(section).getByLabelText('claude-code API 키');
    await user.type(input, 'sk-ant-secret');
    await user.click(within(input.closest('.key-field') as HTMLElement).getByRole('button', { name: '저장' }));
    await waitFor(async () => expect(await native.engineKeyExists('claude-code')).toBe(true));
    expect(await within(section).findByText('키체인에 저장됨')).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(document.body.textContent).not.toContain('sk-ant-secret');
  });

  it('Core PC section controls the runtime and ai-memory', async () => {
    const native = createBrowserNative();
    const { user } = renderApp({ route: '/settings', native });
    const section = await screen.findByLabelText('Core PC', { selector: 'section, div' });
    await user.click(await within(section).findByRole('button', { name: '시작' }));
    expect(await within(section).findByText('실행 중')).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: '멈추기' }));
    expect(await within(section).findByText('멈춤')).toBeInTheDocument();
    await user.click(within(section).getByRole('switch', { name: '기억 켜기' }));
    expect(await within(section).findByText('사용할 수 없음')).toBeInTheDocument();
  });

  describe('skills and MCP', () => {
    const open = async (opts: Parameters<typeof renderApp>[0] = {}) => {
      const utils = renderApp({ route: '/settings', ...opts });
      const section = await screen.findByLabelText('스킬 & MCP', { selector: 'section, div' });
      await within(section).findByText('meeting-notes');
      return { ...utils, section };
    };

    it('shows the four groups', async () => {
      const { section } = await open();
      expect(within(section).getByText(/스킬은 엔진이 스크립트를 실행하게 할 수 있어요/)).toBeInTheDocument();
      for (const g of ['기본 제공', '스킬', 'MCP 서버']) expect(within(section).getByRole('heading', { name: g })).toBeInTheDocument();
      // what was found on this computer lives on its own page: here it is one row that opens it
      expect(within(section).queryByRole('heading', { name: '이 컴퓨터에서 발견' })).not.toBeInTheDocument();
      expect(within(section).getByRole('link', { name: /이 컴퓨터에서 발견.*스킬 1개.*MCP 서버 1개/ })).toHaveAttribute('href', '/settings/found');
      expect(within(section).queryByRole('button', { name: 'pdf-tools 가져오기' })).not.toBeInTheDocument();
      expect(within(section).getByText('todos')).toBeInTheDocument();
      expect(within(section).getByRole('switch', { name: 'meeting-notes' })).toBeChecked();
      expect(within(section).getByText('자동 (ego lite)')).toBeInTheDocument();
      expect(within(section).getByText('폴더 없음')).toBeInTheDocument();
      expect(within(section).getByRole('switch', { name: 'ha' })).toBeInTheDocument();
      expect(within(section).getByText('http://homeassistant.local:8123/mcp')).toBeInTheDocument();
      expect(within(section).getByText('Codex 미지원')).toBeInTheDocument();
    });

    it('toggles and removes', async () => {
      const { user, client, section } = await open();
      const setEnabled = vi.spyOn(client.catalog, 'setEnabled');
      const removeSkill = vi.spyOn(client.catalog, 'removeSkill');
      const get = vi.spyOn(client.catalog, 'get');
      await user.click(within(section).getByRole('switch', { name: 'meeting-notes' }));
      expect(setEnabled).toHaveBeenCalledWith('skill', 'meeting-notes', false);
      await waitFor(() => expect(within(section).getByRole('switch', { name: 'meeting-notes' })).not.toBeChecked());
      expect(get).toHaveBeenCalledTimes(1);
      await user.click(within(section).getByRole('button', { name: 'meeting-notes 제거' }));
      expect(removeSkill).toHaveBeenCalledWith('meeting-notes');
      await waitFor(() => expect(within(section).queryByText('meeting-notes')).not.toBeInTheDocument());
      expect(get).toHaveBeenCalledTimes(2);
    });

    it('opens the found page, searches it, imports from it and goes back', async () => {
      const { user, client, section } = await open();
      const importFound = vi.spyOn(client.catalog, 'importFound');
      await user.click(within(section).getByRole('link', { name: /이 컴퓨터에서 발견/ }));
      expect(await screen.findByRole('heading', { level: 1, name: '이 컴퓨터에서 발견' })).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'pdf-tools 가져오기' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'github 가져오기' })).toBeInTheDocument();

      const search = screen.getByRole('searchbox', { name: '이름이나 설명으로 검색' });
      await user.type(search, 'GIT');
      expect(screen.queryByRole('button', { name: 'pdf-tools 가져오기' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'github 가져오기' })).toBeInTheDocument();
      await user.clear(search);
      await user.type(search, 'no-such-thing');
      expect(screen.getByText('검색 결과가 없어요')).toBeInTheDocument();
      await user.clear(search);

      await user.click(screen.getByRole('button', { name: 'pdf-tools 가져오기' }));
      expect(importFound).toHaveBeenCalledWith('skill', 'pdf-tools');
      await waitFor(() => expect(screen.queryByRole('button', { name: 'pdf-tools 가져오기' })).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'github 가져오기' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '설정으로 돌아가기' }));
      const back = await screen.findByLabelText('스킬 & MCP', { selector: 'section, div' });
      expect(await within(back).findByRole('switch', { name: 'pdf-tools' })).toBeInTheDocument();
      expect(within(back).getByRole('link', { name: /이 컴퓨터에서 발견.*스킬 0개.*MCP 서버 1개/ })).toBeInTheDocument();
    });

    it('found page: says so when nothing is left, and failures reach the person', async () => {
      const { user, client } = renderApp({ route: '/settings/found' });
      const importFound = vi.spyOn(client.catalog, 'importFound');
      importFound.mockRejectedValueOnce(new Error('이미 있는 이름이에요'));
      await user.click(await screen.findByRole('button', { name: 'github 가져오기' }));
      expect(await screen.findByText('이미 있는 이름이에요')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'github 가져오기' })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: 'github 가져오기' }));
      await user.click(await screen.findByRole('button', { name: 'pdf-tools 가져오기' }));
      expect(await screen.findByText('가져올 수 있는 항목이 없어요')).toBeInTheDocument();
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    });

    it('adds a skill from a path or GitHub URL', async () => {
      const { user, client, section } = await open();
      const install = vi.spyOn(client.catalog, 'installSkill');
      const input = within(section).getByLabelText('스킬 경로 또는 GitHub 주소');
      await user.type(input, 'https://github.com/acme/skills/tree/main/pdf');
      await user.click(within(section).getByRole('button', { name: '스킬 추가' }));
      expect(install).toHaveBeenCalledWith('https://github.com/acme/skills/tree/main/pdf');
      await waitFor(() => expect(input).toHaveValue(''));
      install.mockRejectedValueOnce(new Error('SKILL.md가 없어요'));
      await user.type(input, '/nope');
      await user.click(within(section).getByRole('button', { name: '스킬 추가' }));
      expect(await screen.findByText('SKILL.md가 없어요')).toBeInTheDocument();
      expect(input).toHaveValue('/nope');
    });

    it('adds an MCP server', async () => {
      const { user, client, section } = await open();
      const add = vi.spyOn(client.catalog, 'addMcp').mockResolvedValue(undefined);
      await user.type(within(section).getByLabelText('MCP 이름'), 'ha');
      await user.selectOptions(within(section).getByLabelText('MCP 종류'), 'http');
      await user.type(within(section).getByLabelText('MCP 주소'), 'https://ha.local/mcp');
      await user.click(within(section).getByRole('button', { name: '헤더 추가' }));
      await user.type(within(section).getByLabelText('헤더 이름 1'), 'Authorization');
      const value = within(section).getByLabelText('헤더 값 1');
      expect(value).toHaveAttribute('type', 'password');
      await user.type(value, 'Bearer x');
      await user.click(within(section).getByRole('button', { name: 'MCP 서버 추가' }));
      expect(add).toHaveBeenCalledWith('ha', { type: 'http', url: 'https://ha.local/mcp', headers: { Authorization: 'Bearer x' } });
      await waitFor(() => expect(within(section).queryByLabelText('헤더 값 1')).not.toBeInTheDocument());
      expect(within(section).getByLabelText('MCP 이름')).toHaveValue('');
      expect(document.body.textContent).not.toContain('Bearer x');
    });

    it('adds a stdio MCP server with env', async () => {
      const { user, client, section } = await open();
      const add = vi.spyOn(client.catalog, 'addMcp').mockResolvedValue(undefined);
      await user.type(within(section).getByLabelText('MCP 이름'), 'files');
      await user.selectOptions(within(section).getByLabelText('MCP 종류'), 'stdio');
      await user.type(within(section).getByLabelText('실행 명령'), 'npx');
      await user.type(within(section).getByLabelText('인자'), '-y @acme/files');
      await user.click(within(section).getByRole('button', { name: '환경 변수 추가' }));
      await user.type(within(section).getByLabelText('환경 변수 이름 1'), 'TOKEN');
      await user.type(within(section).getByLabelText('환경 변수 값 1'), 's3');
      await user.click(within(section).getByRole('button', { name: 'MCP 서버 추가' }));
      expect(add).toHaveBeenCalledWith('files', { type: 'stdio', command: 'npx', args: ['-y', '@acme/files'], env: { TOKEN: 's3' } });
      await waitFor(() => expect(within(section).queryByLabelText('환경 변수 값 1')).not.toBeInTheDocument());
      expect(within(section).getByLabelText('MCP 이름')).toHaveValue('');
    });

    it('keeps the MCP form and says why when a value has no name', async () => {
      const { user, client, section } = await open();
      const add = vi.spyOn(client.catalog, 'addMcp');
      await user.type(within(section).getByLabelText('MCP 이름'), 'ha');
      await user.type(within(section).getByLabelText('MCP 주소'), 'https://ha.local/mcp');
      await user.click(within(section).getByRole('button', { name: '헤더 추가' }));
      await user.type(within(section).getByLabelText('헤더 값 1'), 'secret');
      await user.click(within(section).getByRole('button', { name: 'MCP 서버 추가' }));
      expect(await within(section).findByText('값을 넣은 헤더에는 이름도 입력하세요')).toBeInTheDocument();
      expect(add).not.toHaveBeenCalled();
      expect(within(section).getByRole('button', { name: '헤더 1 제거' })).toBeInTheDocument();
    });

    it('shows a message when the list cannot be reloaded after an action', async () => {
      const { user, client, section } = await open();
      vi.spyOn(client.catalog, 'get').mockRejectedValue(new Error('runtime offline'));
      await user.click(within(section).getByRole('switch', { name: 'meeting-notes' }));
      expect(await within(section).findByText(/runtime offline/)).toBeInTheDocument();
    });

    it('only on the core PC', async () => {
      renderApp({ route: '/settings', mock: { core: 'elsewhere' } });
      await screen.findByLabelText('연동된 기기', { selector: 'section, div' });
      expect(screen.queryByLabelText('스킬 & MCP', { selector: 'section, div' })).not.toBeInTheDocument();
    });

    it('file write switch in the engine section', async () => {
      const { user, client } = renderApp({ route: '/settings' });
      const section = await screen.findByLabelText('AI 엔진', { selector: 'section, div' });
      expect(within(section).getByText('엔진이 작업 폴더 안에서만 파일을 만들고 고쳐요.')).toBeInTheDocument();
      await user.click(within(section).getByRole('switch', { name: '파일 쓰기 허용' }));
      await waitFor(() => expect(client.settings.getSnapshot().allowWrites).toBe(false));
    });

    it('model and thinking level of the engine in use', async () => {
      const { user, client } = renderApp({ route: '/settings' });
      const section = await screen.findByLabelText('AI 엔진', { selector: 'section, div' });
      await user.selectOptions(within(section).getByRole('combobox', { name: '대화' }), 'sonnet');
      await user.selectOptions(within(section).getByRole('combobox', { name: '생각 깊이 (Thinking)' }), 'high');
      await waitFor(() => expect(client.settings.getSnapshot().engineOptions['claude-code']).toEqual({ model: 'sonnet', thinking: 'high' }));
      // a model that is not in the list is typed in
      await user.selectOptions(within(section).getByRole('combobox', { name: '대화' }), 'custom');
      const input = within(section).getByRole('textbox', { name: '대화 모델 이름' });
      await user.clear(input);
      await user.type(input, 'my-model{Enter}');
      await waitFor(() => expect(client.settings.getSnapshot().engineOptions['claude-code']?.model).toBe('my-model'));
      await user.selectOptions(within(section).getByRole('combobox', { name: '대화' }), '');
      await waitFor(() => expect(client.settings.getSnapshot().engineOptions['claude-code']).toEqual({ thinking: 'high' }));
    });

    describe('models per task', () => {
      // the mock's store can be written to; the port type hides that
      type MockModels = ModelsPort & { set(v: ModelsState): void; update(f: (m: ModelsState) => ModelsState): void };
      const models = (c: { models: ModelsPort }) => c.models as MockModels;
      const open = async () => {
        const r = renderApp({ route: '/settings' });
        const section = await screen.findByLabelText('AI 엔진', { selector: 'section, div' });
        return { ...r, section };
      };

      it('has a row each for chat, wiki sorting and light tasks', async () => {
        const { section } = await open();
        for (const name of ['대화', '위키 정리', '가벼운 작업']) expect(within(section).getByRole('combobox', { name })).toBeInTheDocument();
      });

      it('saves the wiki model, and null for the default', async () => {
        const { user, client, section } = await open();
        const opts = () => client.settings.getSnapshot().engineOptions['claude-code'];
        await user.selectOptions(within(section).getByRole('combobox', { name: '위키 정리' }), 'haiku');
        await waitFor(() => expect(opts()).toEqual({ wikiModel: 'haiku' }));
        await user.selectOptions(within(section).getByRole('combobox', { name: '위키 정리' }), '');
        await waitFor(() => expect(opts() ?? {}).toEqual({}));
      });

      it('marks the model an empty setting runs on, with no separate default row', async () => {
        const { section } = await open();
        const names = (name: string) => within(within(section).getByRole('combobox', { name })).getAllByRole('option').map((o) => o.textContent);
        expect(names('대화')).toEqual(['Opus (기본값)', 'Sonnet', 'Haiku', '직접 입력']);
        expect(names('위키 정리')).toEqual(['Opus', 'Sonnet (기본값)', 'Haiku', '직접 입력']);
        expect(names('가벼운 작업')).toEqual(['Opus', 'Sonnet', 'Haiku (기본값)', '직접 입력']);
        expect(within(section).getByRole('combobox', { name: '가벼운 작업' })).toHaveDisplayValue('Haiku (기본값)');
      });

      it('a saved model outside the list shows as custom with a note', async () => {
        const { user, client, section } = await open();
        await client.settings.setEngineOption('claude-code', { lightModel: 'claude-old-1' });
        expect(await within(section).findByRole('textbox', { name: '가벼운 작업 모델 이름' })).toHaveValue('claude-old-1');
        expect(within(section).getByRole('combobox', { name: '가벼운 작업' })).toHaveValue('custom');
        expect(within(section).getByText('목록에 없는 모델이에요.')).toBeInTheDocument();
        void user;
      });

      it('warns about a gone model only while it is the saved one', async () => {
        const { client, section } = await open();
        await client.settings.setEngineOption('claude-code', { lightModel: 'gone' });
        models(client).update((m) => ({ ...m, unavailable: [{ engine: 'claude-code', model: 'gone', slot: 'light' }] }));
        expect(await within(section).findByText(/모델 gone를 더 이상 쓸 수 없어서/)).toBeInTheDocument();
        await client.settings.setEngineOption('claude-code', { lightModel: 'haiku' });
        await waitFor(() => expect(within(section).queryByText(/더 이상 쓸 수 없어서/)).not.toBeInTheDocument());
      });

      it('Codex without a list has only input boxes, no warning', async () => {
        const { client, section } = await open();
        await client.core.selectEngine('codex');
        models(client).set({ catalog: {}, unavailable: [] });
        await client.settings.setEngineOption('codex', { model: 'whatever' });
        expect(await within(section).findByRole('textbox', { name: '대화 모델 이름' })).toHaveValue('whatever');
        expect(within(section).queryByRole('combobox', { name: '대화' })).not.toBeInTheDocument();
        expect(within(section).queryByText('목록에 없는 모델이에요.')).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      it('refresh button calls refresh', async () => {
        const { user, client, section } = await open();
        const refresh = vi.fn(async () => undefined);
        models(client).refresh = refresh;
        models(client).update((m) => ({ ...m }));
        await user.click(await within(section).findByRole('button', { name: '목록 새로 고침' }));
        expect(refresh).toHaveBeenCalled();
      });
    });

    it('a failed write switch shows a toast and keeps the old value', async () => {
      const { user, client } = renderApp({ route: '/settings' });
      vi.spyOn(client.settings, 'setAllowWrites').mockRejectedValue(new Error('runtime unreachable'));
      const section = await screen.findByLabelText('AI 엔진', { selector: 'section, div' });
      await user.click(within(section).getByRole('switch', { name: '파일 쓰기 허용' }));
      expect(await screen.findByText('runtime unreachable')).toBeInTheDocument();
      expect(client.settings.getSnapshot().allowWrites).toBe(true);
    });
  });

  it('turns the own calendar off and on again, with a hint while it is off', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const mine = () => client.calendar.getSnapshot().calendars.find((c) => c.is_primary)!;
    const sw = await screen.findByRole('switch', { name: mine().summary });
    expect(sw).toBeEnabled();
    expect(screen.queryByText(/내 캘린더를 끄면/)).not.toBeInTheDocument();
    await user.click(sw);
    await waitFor(() => expect(mine().selected).toBe(false));
    expect(await screen.findByText(/내 캘린더를 끄면/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: mine().summary }));
    await waitFor(() => expect(mine().selected).toBe(true));
    expect(screen.queryByText(/내 캘린더를 끄면/)).not.toBeInTheDocument();
  });
});

describe('model list helpers', () => {
  it('isListed accepts ids, resolved ids and the fixed Claude aliases', () => {
    const cat = { 'claude-code': { fetchedAt: 't', models: [{ id: 'claude-sonnet-5', name: 'Sonnet 5' }, { id: 'opus', name: 'Opus', resolved: 'claude-opus-5-5' }] } };
    expect(isListed('claude-code', 'claude-sonnet-5', cat)).toBe(true);
    expect(isListed('claude-code', 'claude-opus-5-5', cat)).toBe(true);
    expect(isListed('claude-code', 'sonnet', cat)).toBe(true);
    expect(isListed('claude-code', 'claude-old-1', cat)).toBe(false);
    expect(isListed('codex', 'anything', {})).toBe(true);
  });
  it('defaultChoice names the model an empty setting runs on, or null when unknown', () => {
    const cat = { 'claude-code': { fetchedAt: '', models: [{ id: 'default', name: 'Default (recommended)', resolved: 'claude-opus-5-5' }, { id: 'opus', name: 'Opus', resolved: 'claude-opus-5-5' }, { id: 'sonnet', name: 'Sonnet' }, { id: 'haiku', name: 'Haiku' }] } };
    expect(modelChoices('claude-code', cat).map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku']);
    expect(defaultChoice('claude-code', 'chat', cat)).toBe('opus');
    expect(defaultChoice('claude-code', 'wiki', cat)).toBe('sonnet');
    expect(defaultChoice('claude-code', 'light', cat)).toBe('haiku');
    expect(defaultChoice('claude-code', 'chat', {})).toBeNull(); // no list: the plain default row stays
    expect(defaultChoice('codex', 'chat', { codex: { fetchedAt: '', models: [{ id: 'gpt-x', name: 'GPT-X' }] } })).toBeNull();
  });
  it('modelChoices falls back to the fixed list', () => {
    expect(modelChoices('claude-code', {}).map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku']);
    expect(modelChoices('codex', {})).toEqual([]);
  });
});
