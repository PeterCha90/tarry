import { ko } from '@/content/copy.ko';

export const metadata = { title: ko.notFound.title };

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-xl flex-col items-center justify-center px-6 text-center">
      <img src="/dogs/dog-10.webp" alt="" width={160} height={160} loading="lazy" className="size-40 rounded-3xl" />
      <h1 className="mt-8 font-title text-4xl">{ko.notFound.title}</h1>
      <p className="mt-3 text-muted">{ko.notFound.body}</p>
      <a href="/" className="mt-8 flex min-h-12 items-center rounded-full bg-primary px-6 font-semibold text-on-primary transition hover:bg-primary-hover">
        {ko.notFound.home}
      </a>
    </main>
  );
}
