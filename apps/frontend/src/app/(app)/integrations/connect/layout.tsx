import { Metadata } from 'next';
import { ReactNode } from 'react';
import { getT } from '@gitroom/react/translation/get.translation.service.backend';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t('page_title_connect_channel', 'Connect Channel'),
  };
}

export default async function ConnectLinkLayout({
  children,
}: {
  children: ReactNode;
}) {
  // w-full: the page can be taller than a small window, and w-screen then adds
  // a horizontal scrollbar next to the vertical one
  return (
    <div className="bg-newBgColor flex flex-1 min-h-screen w-full">
      {children}
    </div>
  );
}
