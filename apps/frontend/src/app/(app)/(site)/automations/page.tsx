export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { Automations } from '@gitroom/frontend/components/automations/automations';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { getT } from '@gitroom/react/translation/get.translation.service.backend';
import { redirect } from 'next/navigation';
export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t('page_title_automations', 'Sharek Automations'),
    description: '',
  };
}
export default async function Index() {
  // hidden from the menu while automations are off or only the webhooks are
  // answered
  if (!automationsEnabled()) {
    return redirect('/launches');
  }
  return <Automations />;
}
