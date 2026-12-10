export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { getT } from '@gitroom/react/translation/get.translation.service.backend';
import { ReviewAskLink } from '@gitroom/frontend/components/launches/review.ask.link';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t('page_title_review', 'Sharek Review'),
    description: '',
  };
}

export default async function Page(props: {
  params: Promise<{
    action: string;
  }>;
}) {
  const { action } = await props.params;
  return <ReviewAskLink action={action} />;
}
