import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render';

/** With AI off there is no chat and Gmail is not asked for, so nothing may promise either. */
const off = (route: string) => renderApp({ route, mock: { core: 'none', demo: false, googleConnected: false } });
const on = (route: string) => renderApp({ route, mock: { core: 'online', demo: false, googleConnected: false } });

describe('empty states', () => {
  it('says how to add a to-do on this screen while AI is off', async () => {
    off('/todo');
    expect(await screen.findByText('위 입력창에 할 일을 적고 Enter를 눌러 추가해 보세요.')).toBeInTheDocument();
    expect(screen.queryByText(/채팅/)).toBeNull();
  });

  it('offers chat for to-dos with AI on', async () => {
    on('/todo');
    expect(await screen.findByText('위 입력창이나 채팅으로 할 일을 추가해 보세요.')).toBeInTheDocument();
  });

  it('says how to save a link on this screen while AI is off', async () => {
    off('/bookmark');
    expect(await screen.findByText('위 입력칸에 링크를 붙여 넣고 + 버튼을 눌러 저장해 보세요.')).toBeInTheDocument();
    expect(screen.queryByText(/채팅/)).toBeNull();
  });

  it('offers chat for links with AI on', async () => {
    on('/bookmark');
    expect(await screen.findByText('채팅에 링크를 보내면 태리가 제목과 카테고리를 알아서 정리해 줘요.')).toBeInTheDocument();
  });
});

describe('what Google is connected for', () => {
  it('is the calendar only while AI is off', async () => {
    off('/settings');
    expect(await screen.findByText(/한 번 연결하면 캘린더를 쓸 수 있어요/)).toBeInTheDocument();
    expect(screen.queryByText(/Gmail/)).toBeNull();
  });

  it('is the calendar only on the calendar gate while AI is off', async () => {
    off('/calendar');
    expect(await screen.findByText('로그인은 이메일 그대로, Google은 캘린더에만 써요')).toBeInTheDocument();
    expect(screen.queryByText(/Gmail/)).toBeNull();
  });

  it('includes Gmail with AI on', async () => {
    on('/calendar');
    expect(await screen.findByText('로그인은 이메일 그대로, Google은 캘린더와 Gmail에만 써요')).toBeInTheDocument();
  });

  it('includes Gmail in settings with AI on', async () => {
    on('/settings');
    expect(await screen.findByText(/캘린더와 Gmail을 함께 쓸 수 있어요/)).toBeInTheDocument();
  });
});
