import type { Copy } from './types';

/** English copy: the same page as copy.ko.ts, written for English readers (not a word-for-word translation). */
export const en: Copy = {
  locale: 'en',
  meta: {
    title: 'Tarry. The AI dog assistant app you can watch at work',
    description: 'Tarry is a free AI dog assistant app for your to-dos, bookmarks and calendar. It works through Claude Code or Codex on your own PC (Ollama coming soon) and shows the work live.',
  },
  brand: 'Tarry',
  nav: {
    demo: 'Watch it work',
    name: 'The name',
    faq: 'FAQ',
    cta: 'Start free',
    other: { label: '한국어', href: '/', lang: 'ko' },
  },
  hero: {
    headline: 'One assistant is enough.\nIf you can watch it work.',
    sub: 'Tarry is a little dog that looks after your to-dos, bookmarks and calendar, and shows you every step as it works. It is cute. It is also free.',
    secondary: 'Watch it work',
  },
  demo: {
    label: 'A film of the Tarry app. A dentist visit asked for in the chat is saved in the Calendar tab, and a report to write is saved in the Todo tab. It has no sound.',
    caption: 'Ask in the chat. It is saved in your Calendar and Todo tabs.',
  },
  problem: {
    title: 'There are plenty of AI assistants. None of them showed what they saved.',
    body: 'They connect your to-dos, your calendar, your bookmarks. But all you get back is a line saying it was saved. Whether it really went in, and went in right, you only learn by opening that app.',
    ask: 'Dentist tomorrow at 3 PM',
    other: {
      label: 'A typical AI assistant',
      reply: 'Saved.',
      hidden: 'The saved event is not shown here',
      note: 'To know it was saved, and saved correctly, you open the calendar and look for yourself.',
    },
    tarry: {
      label: 'Tarry',
      reply: 'Booked for 3 PM tomorrow.',
      shot: { tab: 'Calendar tab', alt: 'The Calendar tab. Dentist is saved on Wednesday, December 9, from 3 PM to 4 PM.' },
      note: 'Events sit in the Calendar tab, to-dos in the Todo tab. If something is wrong, you see it at once.',
    },
  },
  method: {
    title: 'How to hand your day to one agent',
    bullets: [
      {
        benefit: 'Honestly, one smart assistant used well is enough.',
        meaning: 'Do not build a row of agents and leave them idle.\nRaise one Tarry instead!',
      },
      {
        because: 'Because a request from your phone waits for your PC, even while it is off,',
        benefit: 'you can say it the moment you think of it.',
        meaning: 'Nothing is left to sort out when you get home.',
      },
      {
        tag: 'Todo',
        because: 'Because “Write the report by Friday” becomes a to-do with a due date and reminders,',
        benefit: 'you never open an app just to write it down.',
        meaning: 'No more remembering it alone, the night before.',
        sample: { name: 'Write the report', detail: 'Fri, Dec 11 6:00 PM' },
      },
      {
        tag: 'Bookmark',
        because: 'Because a link plus “save this” is filed with its title, picture and topic,',
        benefit: 'you can find that article again.',
        meaning: 'The pile of links you sent to yourself stops growing.',
        sample: { name: 'React docs', detail: 'react.dev', badge: 'Dev > React' },
      },
      {
        tag: 'Calendar',
        because: 'Because an event you ask for lands in the Calendar tab and in your Google Calendar,',
        benefit: 'you see it booked, right there.',
        meaning: 'No more wondering on the day whether it ever went in.',
        sample: { name: 'Dentist', detail: '3:00 PM - 4:00 PM', badge: 'Google Calendar' },
      },
    ],
  },
  name: {
    title: 'Where the name comes from',
    body: 'Take the word secretary and keep its last four letters, tary.\nThat is where Tarry got its name.',
    aside: 'To tarry also means to stay a while. An assistant that stays by your side works too.',
  },
  dogs: {
    title: 'Pick the face. Pick the name.',
    body: 'Ten dogs are waiting, from a Shiba to a Dachshund. Call yours whatever you like.',
    breeds: ['Shiba Inu', 'Golden Retriever', 'Goldendoodle', 'Dalmatian', 'Husky', 'Poodle', 'Corgi', 'Beagle', 'Border Collie', 'Dachshund'],
  },
  faq: {
    title: 'Questions people ask',
    items: [
      {
        q: 'What kind of app is Tarry?',
        a: 'Tarry (태리) is a free AI assistant app you hand to-dos, bookmarks and calendar events to in a chat. It is being built as a PC app for macOS and Windows and a phone app for iPhone and Android. The work is done by Claude Code or Codex installed on your own PC (Ollama support is coming soon), and Tarry shows it searching, reading and writing, with the saved result sitting in its Todo, Bookmark and Calendar tabs. You pick its face from ten dogs and give it a name.',
      },
      {
        q: 'Is it really free?',
        a: 'Yes. The Tarry apps are free. Claude Code and Codex stay on whatever plan you already have. Support for Ollama, which is free, is coming soon.',
      },
      {
        q: 'What do I need to use it?',
        a: 'A PC with Claude Code or Codex installed (Ollama support is coming soon). Install the Tarry PC app, sign in, and that PC becomes the place where Tarry works.',
      },
      {
        q: 'Is one agent really enough?',
        a: 'Your to-dos, bookmarks, calendar and notes live in one conversation, so there is no deciding who does what. The AI on your PC does the work, and Tarry takes it on and shows it in one place.',
      },
      {
        q: 'Where do my memory and data live?',
        a: 'What Tarry remembers about you is stored only on your PC. Chats, to-dos, bookmarks and events are kept on a server in Seoul so your devices stay in sync. A file sent between devices is removed from the server once every device has it.',
      },
      {
        q: 'What if my PC is off?',
        a: 'Requests wait in line and run in order when the PC is back on. Adding and editing to-dos, bookmarks and events by hand works even while it is off.',
      },
      {
        q: 'Does it work on my phone?',
        a: 'Yes. Ask from your phone, the PC at home does the work, and you watch it on the phone as it happens. The conversation is the same on every device.',
      },
    ],
  },
  start: {
    title: 'Get it for Mac and Windows',
    body: 'The Mac app runs on both Apple silicon and Intel Macs. The Windows app runs on 64-bit Windows 10 and later. If Windows shows "Windows protected your PC" the first time, choose More info, then Run anyway. The iPhone and Android apps are on the way.',
    platforms: { mac: 'macOS', windows: 'Windows', ios: 'iPhone', android: 'Android' },
    get: 'Get',
    soon: 'Coming soon',
    intel: 'On an Intel Mac?',
    intelGet: 'Get the Intel version',
  },
  footer: {
    contact: 'Contact',
    representative: 'Representative',
    businessNumber: 'Business registration no.',
    mailOrderNumber: 'Mail-order business no.',
    privacy: 'Privacy',
    terms: 'Terms',
    font: 'Titles are set in Noonnu Basic Gothic',
  },
  notFound: {
    title: 'Nothing lives here',
    body: 'The address changed, or the page never existed.',
    home: 'Back to the start',
  },
};
