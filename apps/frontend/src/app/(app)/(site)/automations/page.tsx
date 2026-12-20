export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { Automations } from '@gitroom/frontend/components/automations/automations';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { internalFetch } from '@gitroom/helpers/utils/internal.fetch';
import { getT } from '@gitroom/react/translation/get.translation.service.backend';
import { redirect } from 'next/navigation';
export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t('page_title_automations', 'Sharek Automations'),
    description: '',
  };
}
// automations can be on for chosen organizations only, any answer but a clear
// yes counts as no
const organizationHasAutomations = async () => {
  try {
    const { automations } = await (await internalFetch('/user/self')).json();
    return automations === true;
  } catch (err) {
    return false;
  }
};
export default async function Index() {
  // hidden from the menu while automations are off, only the webhooks are
  // answered or the organization has none
  if (!automationsEnabled() || !(await organizationHasAutomations())) {
    return redirect('/launches');
  }
  return <Automations />;
}
