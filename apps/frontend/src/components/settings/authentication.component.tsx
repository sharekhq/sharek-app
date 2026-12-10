'use client';

import React from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import clsx from 'clsx';
import { CARD_PADDING } from '@gitroom/frontend/components/ui/page.scroll';

const AuthenticationComponent = () => {
  const t = useT();
  const user = useUser();

  const methods: Record<
    string,
    { label: string; showEmail: boolean; showId?: boolean }
  > = {
    LOCAL: {
      label: t('auth_method_local', 'Email and password'),
      showEmail: true,
    },
    GITHUB: { label: t('auth_method_github', 'GitHub'), showEmail: true },
    GOOGLE: { label: t('auth_method_google', 'Google'), showEmail: true },
    APPLE: { label: t('auth_method_apple', 'Apple'), showEmail: true },
    FARCASTER: {
      label: t('auth_method_farcaster', 'Farcaster'),
      showEmail: false,
      showId: true,
    },
    WALLET: {
      label: t('auth_method_wallet', 'Wallet'),
      showEmail: false,
      showId: true,
    },
    GENERIC: {
      label: t('auth_method_generic', 'Single sign-on'),
      showEmail: false,
      showId: true,
    },
  };

  const method = user?.providerName && methods[user.providerName];

  if (!method) {
    return null;
  }

  return (
    <div
      className={clsx(
        'my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[12px]',
        CARD_PADDING,
        'flex flex-col gap-[24px]'
      )}
    >
      <div className="mt-[4px] font-[600]">
        {t('authentication', 'Authentication')}
      </div>
      <div className="flex items-center justify-between gap-[24px] phone:flex-col phone:items-start phone:gap-[12px]">
        <div className="text-[14px] shrink-0">{method.label}</div>
        {method.showEmail && (
          <div
            className="text-[14px] text-textItemBlur min-w-0 max-w-full truncate"
            dir="ltr"
            title={user.email}
          >
            {user.email}
          </div>
        )}
        {method.showId && (
          <div className="text-[14px] text-textItemBlur">
            {t('user_id', 'User ID')}: {user.id}
          </div>
        )}
      </div>
    </div>
  );
};

export default AuthenticationComponent;
