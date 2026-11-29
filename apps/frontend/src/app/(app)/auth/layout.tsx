import {
  getT,
  requestLanguage,
} from '@gitroom/react/translation/get.translation.service.backend';

export const dynamic = 'force-dynamic';
import { ReactNode } from 'react';
import loadDynamic from 'next/dynamic';
import { VignettesComponent } from '@gitroom/frontend/components/auth/vignettes.component';
import { AttributionComponent } from '@gitroom/frontend/components/auth/attribution.component';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
const ReturnUrlComponent = loadDynamic(() => import('./return.url.component'));
export default async function AuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  const t = await getT();
  // Resolved here rather than in the marquee so the browser fetches one
  // language's screenshots instead of both, and so they always match the
  // language getT() just rendered the headline in.
  const language = await requestLanguage();

  return (
    <div className="bg-newBgColor flex flex-1 p-[12px] gap-[12px] min-h-screen w-screen text-ink">
      {/*<style>{`html, body {overflow-x: hidden;}`}</style>*/}
      <ReturnUrlComponent />
      <AttributionComponent />
      <div className="flex flex-col py-[40px] px-[20px] flex-1 lg:w-[600px] lg:flex-none rounded-[12px] text-ink p-[12px] bg-newBgColorInner">
        <div className="w-full max-w-[440px] mx-auto justify-center gap-[20px] h-full flex flex-col text-ink">
          <LogoTextComponent />
          <div className="flex">{children}</div>
        </div>
        <div className="w-full max-w-[440px] mx-auto text-center text-[11px] text-muted pb-[8px]">
          {t('auth_copyright', '© 2026 Sharek')}
        </div>
      </div>
      <div className="text-[36px] flex-1 pt-[88px] hidden lg:flex flex-col items-center">
        <div className="text-center">
          {t('auth_headline_lead', 'Create with AI.')}
          <br />
          <span className="text-brand">
            {t('auth_headline_highlight', 'Share everywhere.')}
          </span>
        </div>
        <VignettesComponent language={language} />
      </div>
    </div>
  );
}
