import type { Copy } from './types';

/** English copy: the same page as copy.ko.ts, written for English readers (not a word-for-word translation). */
export const en: Copy = {
  locale: 'en',
  meta: {
    title: 'Tarry. To-dos, calendar, notes and files in one place',
    description: 'Tarry is a free dog app for your to-dos, calendar, notes, files and bookmarks. AI is optional: turn it on and watch Claude Code or Codex on your own PC work.',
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
    headline: 'To-dos, calendar, notes and files,\nall in one place.',
    sub: 'Tarry is a little dog that keeps your to-dos, calendar, notes and bookmarks on phone and PC, and your files on your PC. Just sign in. Cute, and free.',
    secondary: 'Watch it work',
  },
  demo: {
    label: 'A film of the Tarry app with AI on. A dentist visit asked for in the chat is saved in the Calendar tab, and a report to write is saved in the Todo tab. It has no sound.',
    caption: 'With AI on, ask in the chat. It is saved in your Calendar and Todo tabs.',
  },
  problem: {
    title: 'There are plenty of AI assistants. None of them showed what they saved.',
    body: 'AI in Tarry is optional. The app works without it. To turn it on, you need Claude Code or Codex on your PC. A typical AI assistant only says it saved something. Tarry shows you what it saved.',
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
    title: 'With AI on, hand it your day',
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
  more: {
    title: 'It can look after more than that',
    items: [
      {
        head: 'Drag your to-dos into your own order',
        body: 'Sort them into categories and set due dates and reminders. Drag them with the mouse on the PC or with your finger on the phone to put them in the order you want.',
      },
      {
        head: 'Notepad and storage, in the archive',
        body: 'Write text and add pictures in the notepad, and keep files in folders in storage on your PC. With AI on, ask Tarry and it files what it made in storage too.',
      },
      {
        head: 'The same notes on PC and phone',
        body: 'Notes and their pictures follow you across phone and PC. Files stay on your devices, and the server only passes them along, for up to 48 hours.',
      },
      {
        head: 'Your memory, drawn as a map',
        body: 'With AI on, Tarry reads your archive and chats and links people, places and projects into one map. There is a list and a search too, and if you ask it to forget something, it does. What it remembers is stored on your PC.',
      },
      {
        head: 'Add skills and MCP servers',
        body: 'With AI on, register a skill or an MCP server and Tarry can use it. Press / in the chat and commands and skills come up to pick from.',
      },
      {
        head: 'The PC app tells you about new versions',
        body: 'When a new version is out, a card appears in the app. Press it and the app downloads, installs and restarts. It never installs by itself, so what Tarry is working on is not cut off.',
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
    body: 'Ten dogs are waiting, from a Shiba to a Dachshund. Call yours whatever you like, and change it whenever you feel like it.',
    breeds: ['Shiba Inu', 'Golden Retriever', 'Goldendoodle', 'Dalmatian', 'Husky', 'Poodle', 'Corgi', 'Beagle', 'Border Collie', 'Dachshund'],
  },
  faq: {
    title: 'Questions people ask',
    items: [
      {
        q: 'What kind of app is Tarry?',
        a: 'Tarry (태리) is a free app that keeps your to-dos, calendar, notes, files and bookmarks in one place. Sign in and use it. The PC app for macOS and Windows is ready to download, and the phone apps for iPhone and Android are on the way. AI is optional. Turn it on and Claude Code or Codex on your own PC does the work (Ollama support is coming soon), with a chat and a memory screen added. You pick its face from ten dogs and give it a name.',
      },
      {
        q: 'Is it really free?',
        a: 'Yes. The Tarry apps are free, with no subscription. Tipping is optional and only when you feel like it (in the app on a phone, through Buy Me a Coffee on the PC), and a tip unlocks nothing. If you turn AI on, though, Claude Code or Codex runs on your own API key, so what it uses is paid to that company. Support for Ollama, which is free, is coming soon.',
      },
      {
        q: 'What do I need to use it?',
        a: 'Just a sign-in for to-dos, calendar, notes, files and bookmarks. To turn AI on, you need a PC with Claude Code or Codex installed and an API key for it. Turn it on in the PC app settings, and that PC becomes where Tarry\'s AI works. The key is kept only in that PC\'s keychain. Ollama support is coming soon.',
      },
      {
        q: 'Is one agent really enough?',
        a: 'With AI on, your to-dos, bookmarks, calendar and notes live in one conversation, so there is no deciding who does what. The AI on your PC does the work, and Tarry takes it on and shows it in one place.',
      },
      {
        q: 'Where do my memory and data live?',
        a: 'To-dos, bookmarks, events, notes and chats are kept on a server in Seoul so your devices stay in sync. File originals stay on your devices, and files uploaded to the server are deleted after 48 hours. They are encrypted when uploaded. The key is kept with your account on our server, so this is not end-to-end encryption. With AI on, what Tarry remembers about you is stored only on your PC.',
      },
      {
        q: 'What if my PC is off?',
        a: 'To-dos, bookmarks, events and notes work as usual while it is off. If AI is on, what you asked the AI for waits in line and runs in order when the PC is back on.',
      },
      {
        q: 'What are the archive and memory?',
        a: 'The archive is where the text and pictures you write in the notepad and the files you keep in storage live. Memory, there when AI is on, is the screen that shows what Tarry has learned from your archive and chats, as a map and a list. You can look things up by name and have it forget what you want forgotten.',
      },
      {
        q: 'How do I update the PC app?',
        a: 'When a new version is out, a new-version card appears in the app. Press update and it downloads, installs and restarts. It never installs by itself, so what Tarry is working on is not cut off.',
      },
      {
        q: 'Does it work on my phone?',
        a: 'Yes. Sign in on your phone to use to-dos, calendar, notes and bookmarks and to get reminders. AI is turned on from the PC app. After that, ask from your phone, the PC does the work, and you watch it on the phone. The iPhone and Android apps are not out yet.',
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
