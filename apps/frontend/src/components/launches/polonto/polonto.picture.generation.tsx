'use client';

import React, { useCallback } from 'react';
import { observer } from 'mobx-react-lite';
import { InputGroup } from '@blueprintjs/core';
import { Clean } from '@blueprintjs/icons';
import { SectionTab } from 'polotno/side-panel';
import { getImageSize } from 'polotno/utils/image';
import { ImagesGrid } from 'polotno/side-panel/images-grid';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { isAlreadyAnswered } from '@gitroom/helpers/utils/custom.fetch.func';
import useSWR from 'swr';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
const GenerateTab = observer(({ store }: any) => {
  const inputRef = React.useRef<any>(null);
  const [image, setImage] = React.useState(null);
  const [creditId, setCreditId] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const { billingEnabled } = useVariables();
  const fetch = useFetch();
  const toast = useToaster();
  const user = useUser();
  const loadCredits = useCallback(async () => {
    if (!billingEnabled) {
      return {
        credits: 1000,
      };
    }
    return (
      await fetch(`/copilot/credits`, {
        method: 'GET',
      })
    ).json();
  }, []);
  const { data, mutate } = useSWR('copilot-credits', loadCredits);
  const t = useT();

  const handleGenerate = async () => {
    if (data?.credits <= 0) {
      if (user?.role === 'USER') {
        toast.show(
          t(
            'no_ai_credits_ask_admin',
            'You have no AI credits left. Please ask an admin of your organization.'
          ),
          'warning'
        );
        return;
      }
      window.open('/billing', '_blank');
      return;
    }
    if (!inputRef.current.value) {
      toast.show(t('please_type_your_prompt', 'Please type your prompt'), 'warning');
      return;
    }
    setLoading(true);
    setImage(null);
    try {
      const req = await fetch(`/media/generate-image`, {
        method: 'POST',
        body: JSON.stringify({
          prompt: inputRef.current.value,
        }),
      });
      if (!req.ok) {
        throw new Error();
      }
      mutate();
      const newData = await req.json();
      setImage(newData.output);
      setCreditId(newData.creditId || null);
    } catch (e) {
      // Already answered by the limit modal — a second, blocking message on
      // top of it would say less than the card behind it does.
      if (!isAlreadyAnswered(e)) {
        alert(
          t(
            'something_went_wrong_please_try_again_later',
            'Something went wrong, please try again later...'
          )
        );
      }
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <div
        style={{
          height: '40px',
          paddingTop: '5px',
        }}
      >
        {t('generate_image_with_ai', 'Generate image with AI')}
        {data?.credits ? t('left', '({{credits}} left)', { credits: data?.credits }) : ``}
      </div>
      <InputGroup
        placeholder={t('placeholder_image_generation_prompt', 'Type your image generation prompt here...')}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            handleGenerate();
          }
        }}
        style={{
          marginBottom: '20px',
        }}
        inputRef={inputRef}
      />
      <Button
        onClick={handleGenerate}
        loading={loading}
        innerClassName="invert"
        style={{
          marginBottom: '40px',
        }}
      >
        {data?.credits <= 0
          ? t('click_to_purchase_more_credits', 'Click to purchase more credits')
          : t('generate', 'Generate')}
      </Button>
      {image && (
        <ImagesGrid
          shadowEnabled={false}
          images={image ? [image] : []}
          getPreview={(item) => item}
          isLoading={loading}
          onSelect={async (item, pos, element) => {
            const src = item;
            if (element && element.type === 'svg' && element.contentEditable) {
              element.set({
                maskSrc: src,
                custom: { ...element.custom, creditId },
              });
              return;
            }
            if (
              element &&
              element.type === 'image' &&
              element.contentEditable
            ) {
              element.set({
                src: src,
                custom: { ...element.custom, creditId },
              });
              return;
            }
            const { width, height } = await getImageSize(src);
            const x = (pos?.x || store.width / 2) - width / 2;
            const y = (pos?.y || store.height / 2) - height / 2;
            store.activePage?.addElement({
              type: 'image',
              src: src,
              width,
              height,
              x,
              y,
              custom: { creditId },
            });
          }}
          rowsNumber={1}
        />
      )}
    </>
  );
});
const PictureGeneratorPanel = observer(({ store }: any) => {
  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <GenerateTab store={store} />
    </div>
  );
});

// define the new custom section
export const PictureGeneratorSection = {
  name: 'picture-generator-ai',
  Tab: (props: any) => (
    <SectionTab name="AI Img" {...props}>
      <Clean />
    </SectionTab>
  ),
  // we need observer to update component automatically on any store changes
  Panel: PictureGeneratorPanel,
};
