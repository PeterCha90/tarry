/**
 * Builds the homepage's demo film as a HyperFrames project (HTML that renders to video), one per language.
 *
 *   node build.mjs            -> dist/ko and dist/en (each a complete HyperFrames project)
 *   npx hyperframes@0.10.23 check  dist/ko
 *   npx hyperframes@0.10.23 render dist/ko --output ../public/video/tarry-ko.mp4
 *
 * The page also uses stills taken from the film (npx hyperframes snapshot --at 0.2,7.3,10.6, saved as WebP):
 * public/video/tarry-<lang>-first.webp (0.2 s) and -done.webp (7.3 s) are the player's still pictures, and
 * calendar-<lang>.webp is the 10.6 s frame cut to rows 100..1116 (the Calendar tab from its title to the saved event).
 *
 * The film is the mobile app's own screens redrawn in HTML at phone size (390 x 780 points, rendered at 2x):
 * the chat, the Calendar tab and the Todo tab, with the app's colours, fonts, icons, dog picture and wording.
 * Sources: apps/mobile/src/app/(tabs), features/chat/MessageBubble.tsx, ui/FloatingAgent.tsx, ui/agentProps,
 * features/todo/TodoRow.tsx and packages/a2ui-native/src/components/tarry-data.tsx (the cards in the chat).
 * If one of those screens changes, change the matching part here and render again.
 *
 * Rows of the chat have fixed heights, so the film can slide the thread by known amounts instead of measuring.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STRINGS } from './strings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const PRETENDARD = join(REPO, 'node_modules/.pnpm/pretendard@1.3.9/node_modules/pretendard/dist/web/static/woff2');

const W = 780;
const H = 1560;

/** Scene lengths in seconds, in playing order. */
const SCENES = [
  { id: 'chat-a', duration: 8.5 },
  { id: 'calendar', duration: 3.8 },
  { id: 'chat-b', duration: 7.9 },
  { id: 'todo', duration: 3.6 },
];

// Ionicons code points (the app's icon set)
const I = {
  chatOn: '&#xf212;', chat: '&#xf213;', todoOn: '&#xf21e;', todo: '&#xf21f;', bookmark: '&#xf1a9;', calOn: '&#xf1cf;', cal: '&#xf1d6;',
  settings: '&#xf56c;', albums: '&#xf110;', add: '&#xf103;', up: '&#xf145;', back: '&#xf229;', fwd: '&#xf23b;', down: '&#xf232;',
  time: '&#xf5de;', trash: '&#xf5f6;', swap: '&#xf5b3;', eye: '&#xf2ea;', sync: '&#xf5ba;', check: '&#xf21d;', wifi: '&#xf631;',
  battery: '&#xf187;', sunny: '&#xf5ae;', cellular: '&#xf208;',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** One span per letter: the film shows them one after another. */
const letters = (s) => [...s].map((ch) => `<span class="ch">${esc(ch)}</span>`).join('');
const ion = (code, cls = '') => `<i class="ion ${cls}">${code}</i>`;

/** Shared look: the app's light theme (packages/shared/src/tokens). Sizes are phone points; `.phone` doubles them. */
const CSS = `
  @font-face { font-family: 'Pretendard'; font-weight: 400; src: url('assets/fonts/Pretendard-Regular.woff2') format('woff2'); }
  @font-face { font-family: 'Pretendard'; font-weight: 500; src: url('assets/fonts/Pretendard-Medium.woff2') format('woff2'); }
  @font-face { font-family: 'Pretendard'; font-weight: 600; src: url('assets/fonts/Pretendard-SemiBold.woff2') format('woff2'); }
  @font-face { font-family: 'Pretendard'; font-weight: 700; src: url('assets/fonts/Pretendard-Bold.woff2') format('woff2'); }
  @font-face { font-family: 'Tarry Title'; src: url('assets/fonts/TarryTitle.ttf') format('truetype'); }
  @font-face { font-family: 'Ionicons'; src: url('assets/fonts/Ionicons.ttf') format('truetype'); }
  #root { position: absolute; inset: 0; background: #FBF8F4; overflow: hidden; }
  .phone { position: absolute; left: 0; top: 0; width: 390px; height: 780px; zoom: 2; font-family: 'Pretendard', sans-serif; font-size: 15px; line-height: 22px; color: #2A2622; }
  .phone * { box-sizing: border-box; margin: 0; padding: 0; }
  .ion { font-family: 'Ionicons'; font-style: normal; font-weight: 400; line-height: 1; display: inline-block; }
  .h { opacity: 0; }
  .ch { display: none; }
  .status { position: absolute; left: 0; right: 0; top: 0; height: 50px; }
  .status .clock { position: absolute; left: 30px; top: 17px; font-size: 16px; font-weight: 600; line-height: 20px; }
  .status .sys { position: absolute; right: 26px; top: 18px; display: flex; gap: 6px; font-size: 17px; }
  .tabs { position: absolute; left: 0; right: 0; bottom: 0; height: 80px; background: #FFFFFF; border-top: 1px solid #E7E0D6; display: flex; padding-top: 7px; }
  .tab { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; color: #6F675D; font-size: 11px; line-height: 14px; font-weight: 600; }
  .tab .ion { font-size: 25px; }
  .tab.on { color: #E8833A; }
  .tap { position: absolute; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; background: rgba(42, 38, 34, 0.2); }
  .title { font-family: 'Tarry Title', 'Pretendard', sans-serif; }

  /* chat */
  .chat-head { position: absolute; left: 0; right: 0; top: 50px; height: 52px; padding: 2px 16px 8px; display: flex; align-items: center; justify-content: space-between; }
  .chat-head .name { font-size: 18px; line-height: 24px; }
  .chat-head .ion { font-size: 24px; width: 40px; text-align: center; }
  .view { position: absolute; left: 0; right: 0; top: 102px; bottom: 136px; overflow: hidden; }
  .thread { position: absolute; left: 0; right: 0; bottom: 12px; display: flex; flex-direction: column; }
  .row { flex: none; padding: 5px 16px 0; display: flex; flex-direction: column; }
  .row.mine { align-items: flex-end; }
  .row.agent { align-items: flex-start; }
  .who { height: 16px; margin: 0 0 3px 4px; font-size: 12px; line-height: 16px; font-weight: 600; color: #6F675D; }
  .bubble { padding: 10px 14px; border-radius: 16px; border: 0.5px solid #E7E0D6; background: #FFFFFF; max-width: 320px; }
  .bubble.mine { background: #E8833A; border-color: #E8833A; color: #FFFFFF; border-bottom-right-radius: 4px; }
  .bubble.agent { border-bottom-left-radius: 4px; }
  .when { height: 16px; margin: 3px 4px 0; font-size: 12px; line-height: 16px; color: #6F675D; }
  .swap { position: relative; height: 42px; align-self: stretch; }
  .swap > * { position: absolute; left: 0; top: 0; white-space: nowrap; }
  .dots { display: flex; gap: 5px; height: 42px; padding: 0 14px; align-items: center; }
  .dots i { width: 7px; height: 7px; border-radius: 50%; background: #6F675D; }
  .caret { color: #E8833A; }
  .steps { height: 20px; margin: 6px 0 0 4px; display: flex; align-items: center; gap: 4px; font-size: 12px; line-height: 16px; font-weight: 600; color: #6F675D; }
  .steps .ion { font-size: 13px; }
  .card { margin-top: 6px; min-width: 214px; padding: 12px; border-radius: 10px; border: 1px solid #E7E0D6; background: #FFFFFF; display: flex; gap: 12px; }
  .card .bar { width: 3px; border-radius: 2px; background: #E8833A; }
  .card .t { font-weight: 600; }
  .card .m { font-size: 13px; line-height: 18px; color: #6F675D; margin-top: 2px; }
  .card .c { font-size: 12px; line-height: 16px; color: #6F675D; margin-top: 2px; }
  .card .ring { flex: none; width: 24px; height: 24px; margin: 2px 0 0 2px; border-radius: 50%; border: 2px solid #CFC6B8; }
  .fade { position: absolute; left: 0; right: 0; top: 102px; height: 100px; background: linear-gradient(#FBF8F4 58%, rgba(251, 248, 244, 0)); }
  .agent-wrap { position: absolute; left: 0; right: 0; top: 70px; display: flex; flex-direction: column; align-items: center; }
  .ringed { padding: 3px; border-radius: 50%; background: #FFFFFF; box-shadow: 0 5px 12px rgba(42, 38, 34, 0.18); }
  .face { position: relative; width: 68px; height: 68px; border-radius: 50%; overflow: hidden; background: #72998E; }
  .face img { display: block; width: 68px; height: 68px; }
  .pupil { position: absolute; border-radius: 50%; background: #1E1A17; }
  .face svg { position: absolute; left: 0; top: 0; width: 68px; height: 68px; }
  .pills { margin-top: -10px; display: grid; justify-items: center; }
  .pill { grid-area: 1 / 1; padding: 4px 11px; border-radius: 999px; border: 0.5px solid #E7E0D6; background: #FFFFFF; box-shadow: 0 2px 6px rgba(42, 38, 34, 0.1); font-size: 12px; line-height: 16px; font-weight: 600; white-space: nowrap; }
  .composer { position: absolute; left: 0; right: 0; bottom: 80px; height: 56px; padding: 8px 12px; border-top: 0.5px solid #E7E0D6; background: #FBF8F4; display: flex; gap: 8px; }
  .round { flex: none; width: 40px; height: 40px; border-radius: 50%; background: #F3EEE7; color: #2A2622; display: flex; align-items: center; justify-content: center; font-size: 22px; }
  .send { position: relative; flex: none; width: 40px; height: 40px; }
  .send .round { position: absolute; left: 0; top: 0; color: #6F675D; }
  .send .round.go { background: #E8833A; color: #FFFFFF; }
  .input { position: relative; flex: 1; height: 40px; border-radius: 22px; border: 1px solid #E7E0D6; background: #FFFFFF; }
  .input > span { position: absolute; left: 14px; top: 9px; white-space: nowrap; }
  .input .ph { color: #6F675D; }

  /* shared screen header (Calendar, Todo) */
  .head { position: absolute; left: 0; right: 0; top: 50px; height: 56px; padding: 0 16px; display: flex; align-items: center; justify-content: space-between; }
  .head h2 { font-size: 26px; line-height: 32px; font-weight: 400; }
  .head .right { display: flex; align-items: center; gap: 6px; }
  .drop { height: 36px; padding: 0 12px; border-radius: 999px; border: 1px solid #E7E0D6; background: #FFFFFF; display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; }
  .drop .ion { font-size: 13px; color: #6F675D; }
  .chip { height: 36px; padding: 0 12px; border-radius: 999px; border: 1px solid #E7E0D6; background: #F3EEE7; display: flex; align-items: center; gap: 6px; font-size: 13px; }
  .plus { width: 40px; height: 40px; border-radius: 50%; background: #E8833A; color: #FFFFFF; display: flex; align-items: center; justify-content: center; font-size: 24px; }

  /* calendar */
  .nav { position: absolute; left: 0; right: 0; top: 106px; height: 40px; padding: 0 16px; display: flex; align-items: center; justify-content: space-between; }
  .nav .ion { font-size: 22px; width: 40px; text-align: center; }
  .nav b { font-size: 17px; line-height: 24px; font-weight: 600; }
  .week { position: absolute; left: 8px; right: 8px; top: 146px; height: 28px; display: grid; grid-template-columns: repeat(7, 1fr); align-items: center; text-align: center; font-size: 12px; font-weight: 600; color: #6F675D; }
  .week .sun { color: #D8453D; }
  .grid { position: absolute; left: 8px; right: 8px; top: 174px; display: grid; grid-template-columns: repeat(7, 1fr); }
  .day { height: 52px; padding-top: 4px; display: flex; flex-direction: column; align-items: center; }
  .day .n { position: relative; width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
  .day.out .n { color: #CFC6B8; }
  .day.sun .n { color: #D8453D; }
  .day .n.now { border: 1.5px solid #E8833A; font-weight: 700; }
  .day .pick { position: absolute; inset: -1.5px; border-radius: 50%; background: #E8833A; color: #FFFFFF; font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .day .n:not(.now) .pick { inset: 0; }
  .day .dot { width: 5px; height: 5px; margin-top: 3px; border-radius: 50%; background: #E8833A; }
  .list { position: absolute; left: 16px; right: 16px; top: 450px; }
  .list .labels { position: relative; height: 18px; font-size: 13px; line-height: 18px; font-weight: 700; color: #6F675D; }
  .list .labels span { position: absolute; left: 0; top: 0; }
  .empty { position: absolute; left: 0; right: 0; top: 46px; display: flex; flex-direction: column; align-items: center; gap: 8px; color: #6F675D; }
  .empty .ion { font-size: 34px; color: #CFC6B8; }
  .empty b { font-weight: 600; color: #2A2622; }
  .event { position: absolute; left: 0; right: 0; top: 26px; height: 68px; border-radius: 16px; border: 1px solid #E7E0D6; background: #FFFFFF; display: flex; align-items: center; gap: 12px; padding: 0 16px 0 12px; }
  .event .bar { width: 4px; height: 44px; border-radius: 2px; background: #E8833A; }
  .event .txt { flex: 1; }
  .event .t { font-weight: 600; }
  .event .c { font-size: 12px; line-height: 16px; color: #6F675D; }
  .event .ion { font-size: 14px; color: #6F675D; }

  /* todo: a ruled notepad */
  .chips { position: absolute; left: 16px; top: 110px; display: flex; gap: 8px; }
  .chips .drop { height: 38px; padding: 0 14px; }
  .chips .ion { font-size: 14px; }
  .pad { position: absolute; left: 16px; right: 16px; top: 176px; background: #FBF6E8; box-shadow: 0 6px 16px rgba(42, 38, 34, 0.08); }
  .pad .margin { position: absolute; left: 47px; top: 0; bottom: -6px; width: 1.5px; background: rgba(215, 95, 95, 0.55); }
  .pad .tape { position: absolute; left: 130px; top: -16px; width: 98px; height: 28px; background: rgba(247, 210, 110, 0.88); transform: rotate(-2deg); }
  .line { position: relative; height: 56px; display: flex; align-items: center; border-bottom: 1px solid rgba(80, 120, 200, 0.28); }
  .line .glow { position: absolute; inset: 0; background: #FDEBDA; }
  .line .cell { position: relative; flex: none; width: 47px; display: flex; justify-content: center; font-size: 20px; color: #6F675D; }
  .box { width: 24px; height: 24px; border-radius: 7px; border: 2px solid #CFC6B8; }
  .box.done { border-color: #E8833A; background: #E8833A; color: #FFFFFF; font-size: 16px; display: flex; align-items: center; justify-content: center; }
  .line .body { position: relative; flex: 1; min-width: 0; padding-left: 14px; }
  .line .t { font-weight: 600; white-space: nowrap; }
  .line .t.done { font-weight: 500; color: #6F675D; text-decoration: line-through; }
  .line .ph { color: #6F675D; font-weight: 400; }
  .line .due { display: flex; align-items: center; gap: 4px; font-size: 12px; line-height: 16px; color: #6F675D; }
  .line .due .ion { font-size: 13px; }
  .line .due.soon { color: #D69200; }
  .cat { position: relative; flex: none; height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid transparent; background: #F3EEE7; display: flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 500; }
  .cat.none { background: transparent; border: 1px dashed #CFC6B8; color: #6F675D; }
  .cat .ion { font-size: 11px; color: #6F675D; }
  .line .bin { position: relative; flex: none; width: 40px; text-align: center; font-size: 17px; color: #6F675D; }
`;

/** Small helpers every scene script starts with. Written without template literals on purpose. */
const HELPERS = String.raw`
  var show = function (tl, sel, t, y) {
    tl.fromTo(sel, { opacity: 0, y: y === undefined ? 8 : y }, { opacity: 1, y: 0, duration: 0.22, ease: 'power2.out' }, t);
  };
  var hide = function (tl, sel, t) {
    tl.to(sel, { opacity: 0, duration: 0.14, ease: 'power1.in' }, t);
  };
  // a finger: a soft dot that lands and fades
  var tap = function (tl, sel, t) {
    tl.fromTo(sel, { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.14, ease: 'power2.out' }, t);
    tl.to(sel, { opacity: 0, scale: 1.3, duration: 0.26, ease: 'power1.out' }, t + 0.16);
  };
`;

function statusBar(S) {
  return `<div class="status"><span class="clock">${S.clock}</span><span class="sys">${ion(I.cellular)}${ion(I.wifi)}${ion(I.battery)}</span></div>`;
}

function tabBar(S, active) {
  const icons = [
    [I.chat, I.chatOn],
    [I.todo, I.todoOn],
    [I.bookmark, I.bookmark],
    [I.cal, I.calOn],
    [I.settings, I.settings],
  ];
  return `<div class="tabs">${S.tabs
    .map((label, i) => `<div class="tab${i === active ? ' on' : ''}">${ion(icons[i][i === active ? 1 : 0])}<span>${esc(label)}</span></div>`)
    .join('')}</div>`;
}

/** Where a finger lands on tab `i` (phone points). */
const tabX = (i) => 39 + 78 * i;
const TAB_Y = 722;

/* The two props the film uses, as in apps/mobile/src/ui/agentProps (100 x 100 drawing, same as the avatar circle). */
function props(p) {
  const INK = '#4A3B2E';
  const PAPER = '#FFF9EF';
  const EDGE = '#E2D9C8';
  return `
    <svg viewBox="0 0 100 100">
      <g id="${p}-think" class="h">
        <circle cx="63" cy="36" r="2.6" fill="${PAPER}" stroke="${EDGE}" stroke-width="0.8" />
        <circle cx="69" cy="29" r="3.8" fill="${PAPER}" stroke="${EDGE}" stroke-width="0.8" />
        <rect x="56" y="10" width="28" height="17" rx="8.5" fill="${PAPER}" stroke="${EDGE}" stroke-width="1" />
        <circle id="${p}-dot0" cx="63" cy="18.5" r="2.1" fill="${INK}" />
        <circle id="${p}-dot1" cx="70" cy="18.5" r="2.1" fill="${INK}" />
        <circle id="${p}-dot2" cx="77" cy="18.5" r="2.1" fill="${INK}" />
      </g>
      <g id="${p}-write" class="h">
        <rect x="18" y="64" width="46" height="42" rx="4" fill="${PAPER}" stroke="${EDGE}" stroke-width="1.5" />
        <circle cx="26" cy="69" r="1.6" fill="${EDGE}" /><circle cx="34" cy="69" r="1.6" fill="${EDGE}" /><circle cx="42" cy="69" r="1.6" fill="${EDGE}" /><circle cx="50" cy="69" r="1.6" fill="${EDGE}" /><circle cx="58" cy="69" r="1.6" fill="${EDGE}" />
        <line x1="25" y1="77" x2="52" y2="77" stroke="#B9AD99" stroke-width="2.2" stroke-linecap="round" />
        <line x1="25" y1="93" x2="57" y2="93" stroke="${EDGE}" stroke-width="2" stroke-linecap="round" />
        <line id="${p}-ink" x1="25" y1="85" x2="55" y2="85" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" />
        <g id="${p}-pencil">
          <g id="${p}-jitter">
            <g transform="translate(25 85) rotate(35)">
              <path d="M0 0 L-3.5 -7 L-3.5 -37 L3.5 -37 L3.5 -7 Z" fill="${PAPER}" stroke="${PAPER}" stroke-width="2" stroke-linejoin="round" />
              <path d="M0 0 L-3.5 -7 L3.5 -7 Z" fill="#F2D0A0" />
              <path d="M0 0 L-1.4 -2.8 L1.4 -2.8 Z" fill="${INK}" />
              <rect x="-3.5" y="-30" width="7" height="23" fill="#F5B93B" />
              <rect x="-3.5" y="-33" width="7" height="3" fill="#C9C4BC" />
              <rect x="-3.5" y="-37" width="7" height="4" rx="1.5" fill="#F08A8A" />
            </g>
          </g>
        </g>
      </g>
    </svg>`;
}

/** The floating avatar: eyeless picture, two pupils (dog-01's eye positions from @tarry/shared), the props, the status pill. */
function agent(p, S) {
  const eyes = [
    { cx: 0.3852, cy: 0.4235, r: 0.0149 },
    { cx: 0.6061, cy: 0.4184, r: 0.0139 },
  ];
  const pupils = eyes
    .map((e, i) => {
      const d = (e.r * 2 * 68).toFixed(2);
      return `<span id="${p}-eye${i}" class="pupil" style="left:${((e.cx - e.r) * 68).toFixed(2)}px;top:${((e.cy - e.r) * 68).toFixed(2)}px;width:${d}px;height:${d}px"></span>`;
    })
    .join('');
  return `
    <div class="agent-wrap">
      <div id="${p}-bob" class="ringed"><div class="face"><img src="assets/dog.webp" alt="" />${pupils}${props(p)}</div></div>
      <div class="pills">
        <span id="${p}-pill-think" class="pill h">${esc(S.think)}</span>
        <span id="${p}-pill-work" class="pill h">${esc(S.work)}</span>
        <span id="${p}-pill-answer" class="pill h">${esc(S.answer)}</span>
      </div>
    </div>`;
}

const eventCard = (S) => `<div class="card"><span class="bar"></span><div><p class="t">${esc(S.eventTitle)}</p><p class="m">${esc(S.eventWhen)}</p></div></div>`;
const todoCard = (S) => `<div class="card"><span class="ring"></span><div><p class="t">${esc(S.todoTitle)}</p><p class="c">${esc(S.todoDue)}</p></div></div>`;

const userRow = (id, text, rows, S, hidden) =>
  `<div id="${id}" class="row mine${hidden ? ' h' : ''}" style="height:${71 + (rows - 1) * 22}px"><p class="bubble mine">${esc(text)}</p><p class="when">${esc(S.sentAt)}</p></div>`;

/** An answer that is already finished (history). */
const doneRows = (S, reply, card, tailHeight) => `
  <div class="row agent" style="height:66px"><p class="who">${esc(S.agent)}</p><p class="bubble agent">${esc(reply)}</p></div>
  <div class="row agent" style="height:${tailHeight}px;padding-top:0"><p class="steps">${esc(S.steps)}${ion(I.down)}</p>${card}<p class="when">${esc(S.sentAt)}</p></div>`;

/**
 * A chat scene: a request is typed and sent, the avatar thinks, works and answers, and a card with the saved item lands.
 * `history` is what is already in the thread; `tab` is the tab the finger opens at the end.
 */
function chatScene({ id, p, S, history, ask, askRows, reply, card, tailHeight, tab, T }) {
  const userH = 71 + (askRows - 1) * 22;
  const offsets = [userH + 66 + tailHeight, 66 + tailHeight, tailHeight, 0];
  const config = { P: p, T, offsets, chars: [...ask].length, replyChars: [...reply].length };
  return `<template>
  <style>${CSS}</style>
  <div id="root" data-composition-id="${id}" data-width="${W}" data-height="${H}">
    <div class="phone">
      ${statusBar(S)}
      <div class="chat-head"><span class="name title">${esc(S.agent)}</span>${ion(I.albums)}</div>
      <div class="view" data-layout-allow-overflow>
        <div id="${p}-thread" class="thread">
          <div class="row agent" style="height:112px"><p class="who">${esc(S.agent)}</p><p class="bubble agent">${esc(S.greeting)}</p><p class="when">${esc(S.sentAt)}</p></div>
          ${history}
          ${userRow(`${p}-user`, ask, askRows, S, true)}
          <div id="${p}-r1" class="row agent h" style="height:66px">
            <p class="who">${esc(S.agent)}</p>
            <div class="swap">
              <div id="${p}-typing" class="bubble agent dots"><i id="${p}-t0"></i><i id="${p}-t1"></i><i id="${p}-t2"></i></div>
              <p id="${p}-reply" class="bubble agent h"><span id="${p}-reply-text">${letters(reply)}</span><span id="${p}-caret" class="caret">▍</span></p>
            </div>
          </div>
          <div id="${p}-r2" class="row agent h" style="height:${tailHeight}px;padding-top:0">
            <p class="steps">${esc(S.steps)}${ion(I.down)}</p>
            <div id="${p}-card">${card}</div>
            <p class="when">${esc(S.sentAt)}</p>
          </div>
        </div>
      </div>
      <div class="fade" data-layout-allow-occlusion></div>
      ${agent(p, S)}
      <div class="composer">
        <span class="round">${ion(I.add)}</span>
        <div class="input"><span id="${p}-ph" class="ph">${esc(S.placeholder)}</span><span id="${p}-typed">${letters(ask)}</span></div>
        <div class="send" data-layout-allow-overlap><span class="round" data-layout-allow-overlap>${ion(I.up)}</span><span id="${p}-go" class="round go h" data-layout-allow-overlap data-layout-allow-occlusion>${ion(I.up)}</span></div>
      </div>
      ${tabBar(S, 0)}
      <span id="${p}-tap-send" class="tap h" style="left:358px;top:672px"></span>
      <span id="${p}-tap-tab" class="tap h" style="left:${tabX(tab)}px;top:${TAB_Y}px"></span>
    </div>
  </div>
  <script>
    (function () {
      var C = ${JSON.stringify(config)};
      var P = '#' + C.P + '-';
      var T = C.T;
      ${HELPERS}
      var tl = gsap.timeline({ paused: true });

      // the avatar breathes for the whole scene and blinks now and then
      tl.fromTo(P + 'bob', { y: 0 }, { y: -3, duration: 2.1, ease: 'sine.inOut', yoyo: true, repeat: 3 }, 0);
      [1.2, 4.4, 7.0].forEach(function (t) {
        tl.fromTo([P + 'eye0', P + 'eye1'], { scaleY: 1 }, { scaleY: 0.1, duration: 0.06, yoyo: true, repeat: 1, ease: 'none' }, t);
      });

      // the request is typed, then sent
      tl.set(P + 'thread', { y: C.offsets[0] }, 0);
      tl.to(P + 'ph', { opacity: 0, duration: 0.01 }, T.type);
      tl.to(P + 'typed .ch', { display: 'inline', duration: 0.001, stagger: T.typeFor / C.chars }, T.type);
      tl.fromTo(P + 'go', { opacity: 0 }, { opacity: 1, duration: 0.12 }, T.type + 0.05);
      tap(tl, P + 'tap-send', T.send - 0.15);
      tl.to([P + 'typed', P + 'go'], { opacity: 0, duration: 0.01 }, T.send);
      tl.to(P + 'ph', { opacity: 1, duration: 0.01 }, T.send);
      tl.to(P + 'thread', { y: C.offsets[1], duration: 0.26, ease: 'power2.out' }, T.send);
      show(tl, P + 'user', T.send);

      // thinking: three dots in the bubble, a thought bubble on the avatar, eyes up
      tl.to(P + 'thread', { y: C.offsets[2], duration: 0.26, ease: 'power2.out' }, T.think);
      show(tl, P + 'r1', T.think);
      var beats = Math.ceil((T.answer - T.think) / 0.4);
      beats += beats % 2 === 0 ? 1 : 0;
      [0, 1, 2].forEach(function (i) {
        tl.fromTo(P + 't' + i, { opacity: 0.3 }, { opacity: 1, duration: 0.4, ease: 'none', yoyo: true, repeat: beats }, T.think + i * 0.15);
      });
      tl.fromTo(P + 'think', { opacity: 0, y: 5 }, { opacity: 1, y: 0, duration: 0.22, ease: 'power2.out' }, T.think);
      var pulses = Math.ceil((T.work - T.think) / 0.32);
      pulses += pulses % 2 === 0 ? 1 : 0;
      [0, 1, 2].forEach(function (i) {
        tl.fromTo(P + 'dot' + i, { opacity: 0.25 }, { opacity: 1, duration: 0.32, ease: 'none', yoyo: true, repeat: pulses }, T.think + i * 0.22);
      });
      show(tl, P + 'pill-think', T.think, 4);
      tl.to([P + 'eye0', P + 'eye1'], { x: 0.3, y: -0.33, duration: 0.26, ease: 'power1.out' }, T.think);

      // working: the notepad and pencil, eyes down following the pencil
      hide(tl, P + 'think', T.work);
      hide(tl, P + 'pill-think', T.work);
      show(tl, P + 'pill-work', T.work + 0.1, 4);
      tl.fromTo(P + 'write', { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.22, ease: 'power2.out' }, T.work);
      var lines = Math.max(0, Math.ceil((T.done - T.work) / 1.55) - 1);
      tl.fromTo(P + 'ink', { scaleX: 0, svgOrigin: '25 85' }, { scaleX: 1, duration: 1.3, ease: 'none', repeat: lines, repeatDelay: 0.25 }, T.work + 0.1);
      tl.fromTo(P + 'pencil', { x: 0 }, { x: 30, duration: 1.3, ease: 'none', repeat: lines, repeatDelay: 0.25 }, T.work + 0.1);
      var shakes = Math.ceil((T.done - T.work) / 0.11);
      tl.fromTo(P + 'jitter', { y: -1.2 }, { y: 1.2, duration: 0.11, ease: 'sine.inOut', yoyo: true, repeat: shakes }, T.work);
      tl.to([P + 'eye0', P + 'eye1'], { x: -0.12, y: 0.36, duration: 0.26, ease: 'power1.out' }, T.work);
      tl.to([P + 'eye0', P + 'eye1'], { x: 0.36, duration: 1.3, ease: 'none', repeat: lines, repeatDelay: 0.25 }, T.work + 0.3);

      // the answer is written into the bubble
      hide(tl, P + 'pill-work', T.answer);
      show(tl, P + 'pill-answer', T.answer + 0.1, 4);
      tl.to(P + 'typing', { opacity: 0, duration: 0.1 }, T.answer);
      tl.fromTo(P + 'reply', { opacity: 0 }, { opacity: 1, duration: 0.12 }, T.answer);
      tl.to(P + 'reply-text .ch', { display: 'inline', duration: 0.001, stagger: (T.done - T.answer - 0.25) / C.replyChars }, T.answer + 0.05);

      // done: the work list and the card with what was saved
      tl.to(P + 'caret', { opacity: 0, duration: 0.01 }, T.done);
      hide(tl, P + 'write', T.done);
      hide(tl, P + 'pill-answer', T.done);
      tl.to([P + 'eye0', P + 'eye1'], { x: 0, y: 0, duration: 0.3, ease: 'power1.out' }, T.done);
      tl.to(P + 'thread', { y: C.offsets[3], duration: 0.3, ease: 'power2.out' }, T.done);
      show(tl, P + 'r2', T.done + 0.05);
      tl.fromTo(P + 'card', { scale: 0.96 }, { scale: 1, duration: 0.3, ease: 'back.out(2)' }, T.done + 0.05);

      // the finger opens the tab where it was saved
      tap(tl, P + 'tap-tab', T.tab);

      window.__timelines = window.__timelines || {};
      window.__timelines['${id}'] = tl;
    })();
  </script>
</template>
`;
}

/** December 2026, Sunday first. The 8th is today, the 9th holds the new event. */
function calendarScene(S) {
  const C = S.calendar;
  const p = 'c';
  const days = [];
  for (let i = 0; i < 35; i++) {
    const n = i - 1; // 29 Nov is the first cell, so cell 2 is 1 Dec
    const date = n < 1 ? 29 + i : n > 31 ? n - 31 : n;
    const out = n < 1 || n > 31;
    const cls = ['day', out ? 'out' : '', i % 7 === 0 && !out ? 'sun' : ''].filter(Boolean).join(' ');
    let inner = `${date}`;
    let ncls = 'n';
    if (!out && date === 8) {
      ncls = 'n now';
      inner += `<span id="${p}-pick8" class="pick">8</span>`;
    }
    if (!out && date === 9) inner += `<span id="${p}-pick9" class="pick h">9</span>`;
    const dot = !out && [9, 15, 23].includes(date) ? '<span class="dot"></span>' : '';
    days.push(`<div class="${cls}"><span class="${ncls}">${inner}</span>${dot}</div>`);
  }
  return `<template>
  <style>${CSS}</style>
  <div id="root" data-composition-id="calendar" data-width="${W}" data-height="${H}">
    <div class="phone">
      ${statusBar(S)}
      <div class="head"><h2 class="title">Calendar</h2><div class="right"><span class="drop">${esc(C.viewMonth)}${ion(I.down)}</span><span class="chip">${esc(C.today)}</span><span class="plus">${ion(I.add)}</span></div></div>
      <div class="nav">${ion(I.back)}<b>${esc(C.month)}</b>${ion(I.fwd)}</div>
      <div class="week">${C.weekdays.map((w, i) => `<span${i === 0 ? ' class="sun"' : ''}>${esc(w)}</span>`).join('')}</div>
      <div class="grid">${days.join('')}</div>
      <div class="list">
        <div class="labels"><span id="${p}-label8">${esc(C.dayToday)}</span><span id="${p}-label9" class="h">${esc(C.dayPicked)}</span></div>
        <div id="${p}-empty" class="empty">${ion(I.sunny)}<b>${esc(C.emptyTitle)}</b></div>
        <div id="${p}-event" class="event h"><span class="bar"></span><div class="txt"><p class="t">${esc(S.eventTitle)}</p><p class="c">${esc(C.eventRange)}</p></div>${ion(I.sync)}</div>
      </div>
      ${tabBar(S, 3)}
      <span id="${p}-tap-day" class="tap h" style="left:195px;top:248px"></span>
      <span id="${p}-tap-tab" class="tap h" style="left:${tabX(0)}px;top:${TAB_Y}px"></span>
    </div>
  </div>
  <script>
    (function () {
      var P = '#${p}-';
      ${HELPERS}
      var tl = gsap.timeline({ paused: true });
      // the finger picks the 9th: the day turns orange and its event is listed underneath
      tap(tl, P + 'tap-day', 1.05);
      tl.to(P + 'pick8', { opacity: 0, duration: 0.12 }, 1.2);
      tl.fromTo(P + 'pick9', { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.2, ease: 'back.out(2)' }, 1.2);
      tl.to([P + 'label8', P + 'empty'], { opacity: 0, duration: 0.12 }, 1.2);
      tl.fromTo(P + 'label9', { opacity: 0 }, { opacity: 1, duration: 0.14 }, 1.28);
      show(tl, P + 'event', 1.3, 10);
      tl.fromTo(P + 'event', { scale: 1 }, { scale: 1.035, duration: 0.2, ease: 'sine.inOut', yoyo: true, repeat: 1 }, 1.75);
      tap(tl, P + 'tap-tab', 3.2);
      window.__timelines = window.__timelines || {};
      window.__timelines['calendar'] = tl;
    })();
  </script>
</template>
`;
}

function todoScene(S) {
  const D = S.todo;
  const p = 't';
  const line = (row) => {
    const r = row.fresh ? { title: S.todoTitle, due: S.todoDue } : row;
    return `<div class="line"${row.fresh ? ` id="${p}-new"` : ''}>
      ${row.fresh ? `<span id="${p}-glow" class="glow"></span>` : ''}
      <span class="cell">${r.done ? `<span class="box done">${ion(I.check)}</span>` : '<span class="box"></span>'}</span>
      <div class="body"><p class="t${r.done ? ' done' : ''}">${esc(r.title)}</p>${r.due ? `<p class="due${r.soon ? ' soon' : ''}">${ion(I.time)}${esc(r.due)}</p>` : ''}</div>
      <span class="cat${r.category ? '' : ' none'}">${esc(r.category ?? D.uncategorized)}${ion(I.down)}</span>
      ${ion(I.trash, 'bin')}
    </div>`;
  };
  return `<template>
  <style>${CSS}</style>
  <div id="root" data-composition-id="todo" data-width="${W}" data-height="${H}">
    <div class="phone">
      ${statusBar(S)}
      <div class="head"><h2 class="title">Todo</h2><div class="right"><span class="drop">${esc(D.all)}${ion(I.down)}</span><span class="plus">${ion(I.add)}</span></div></div>
      <div class="chips"><span class="drop">${ion(I.swap)}${esc(D.sortDue)}</span><span class="drop">${ion(I.eye)}${esc(D.hideDone)}</span></div>
      <div class="pad">
        <div class="line"><span class="cell">${ion(I.add)}</span><div class="body"><p class="t ph">${esc(D.quickPlaceholder)}</p></div></div>
        ${D.rows.map(line).join('')}
        <span class="margin"></span>
        <span class="tape"></span>
      </div>
      ${tabBar(S, 1)}
    </div>
  </div>
  <script>
    (function () {
      var P = '#${p}-';
      var tl = gsap.timeline({ paused: true });
      // the row that was just saved stands out for a moment, then settles into the list
      tl.fromTo(P + 'glow', { opacity: 1 }, { opacity: 0, duration: 0.9, ease: 'power1.inOut' }, 2.0);
      tl.fromTo(P + 'new', { scale: 1 }, { scale: 1.025, duration: 0.22, ease: 'sine.inOut', yoyo: true, repeat: 1 }, 0.45);
      window.__timelines = window.__timelines || {};
      window.__timelines['todo'] = tl;
    })();
  </script>
</template>
`;
}

function indexHtml(S) {
  const total = SCENES.reduce((sum, s) => sum + s.duration, 0);
  let at = 0;
  const hosts = SCENES.map((s) => {
    const host = `      <div id="${s.id}" data-composition-id="${s.id}" data-composition-src="compositions/${s.id}.html" data-start="${at.toFixed(1)}" data-duration="${s.duration}" data-track-index="1" data-track-kind="graphics" data-width="${W}" data-height="${H}"></div>`;
    at += s.duration;
    return host;
  }).join('\n');
  return `<!doctype html>
<html lang="${S.lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: #FBF8F4; }
      #root { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total.toFixed(1)}" data-fps="30" data-width="${W}" data-height="${H}">
${hosts}
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;
}

for (const S of Object.values(STRINGS)) {
  const out = join(HERE, 'dist', S.lang);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'compositions'), { recursive: true });
  mkdirSync(join(out, 'assets/fonts'), { recursive: true });
  for (const weight of ['Regular', 'Medium', 'SemiBold', 'Bold']) cpSync(join(PRETENDARD, `Pretendard-${weight}.woff2`), join(out, `assets/fonts/Pretendard-${weight}.woff2`));
  cpSync(join(REPO, 'apps/mobile/assets/fonts/TarryTitle.ttf'), join(out, 'assets/fonts/TarryTitle.ttf'));
  cpSync(join(REPO, 'apps/mobile/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/Ionicons.ttf'), join(out, 'assets/fonts/Ionicons.ttf'));
  cpSync(join(REPO, 'apps/web/public/dogs/dog-01-base.webp'), join(out, 'assets/dog.webp'));

  const eventTail = 26 + 72 + 19 + 5;
  const todoTail = 26 + 70 + 19 + 5;
  writeFileSync(join(out, 'index.html'), indexHtml(S));
  writeFileSync(
    join(out, 'compositions/chat-a.html'),
    chatScene({ id: 'chat-a', p: 'a', S, history: '', ask: S.ask1, askRows: S.ask1Rows, reply: S.reply1, card: eventCard(S), tailHeight: eventTail, tab: 3, T: { type: 0.6, typeFor: 1.0, send: 2.05, think: 2.6, work: 3.9, answer: 5.3, done: 6.4, tab: 7.75 } }),
  );
  writeFileSync(join(out, 'compositions/calendar.html'), calendarScene(S));
  writeFileSync(
    join(out, 'compositions/chat-b.html'),
    chatScene({
      id: 'chat-b',
      p: 'b',
      S,
      history: userRow('b-old', S.ask1, S.ask1Rows, S, false) + doneRows(S, S.reply1, eventCard(S), eventTail),
      ask: S.ask2,
      askRows: S.ask2Rows,
      reply: S.reply2,
      card: todoCard(S),
      tailHeight: todoTail,
      tab: 1,
      T: { type: 0.4, typeFor: 0.8, send: 1.7, think: 2.2, work: 3.4, answer: 4.7, done: 5.8, tab: 7.15 },
    }),
  );
  writeFileSync(join(out, 'compositions/todo.html'), todoScene(S));
  writeFileSync(join(out, 'meta.json'), JSON.stringify({ id: `tarry-demo-${S.lang}`, name: `tarry-demo-${S.lang}` }, null, 2));
  console.log(`built ${out}`);
}
