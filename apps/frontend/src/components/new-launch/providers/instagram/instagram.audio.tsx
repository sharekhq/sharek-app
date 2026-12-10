'use client';

import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { useCustomProviderFunction } from '@gitroom/frontend/components/launches/helpers/use.custom.provider.function';
import { Select } from '@gitroom/react/form/select';
import { Button } from '@gitroom/react/form/button';
import {
  CloseIconSmall,
  PlayIcon,
  StopIcon,
} from '@gitroom/frontend/components/ui/icons';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import clsx from 'clsx';

interface AudioResult {
  id: string;
  title: string;
  artist: string;
  image: string;
  duration: number;
  previewUrl: string;
}

interface SelectedAudio {
  id: string;
  title?: string;
  artist?: string;
  image?: string;
  audio_volume?: number;
  video_volume?: number;
}

const formatDuration = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(
    2,
    '0'
  )}`;
};

export const InstagramAudioSelector: FC<{
  name: string;
  label: string;
  disabled?: boolean;
  onChange: (event: {
    target: {
      value: SelectedAudio | undefined;
      name: string;
    };
  }) => void;
}> = (props) => {
  const { onChange, name, label, disabled } = props;
  const t = useT();
  const { getValues } = useSettings();
  const customFunc = useCustomProviderFunction();
  const [value, setValue] = useState<SelectedAudio | undefined>();
  const [open, setOpen] = useState(false);
  const [audioType, setAudioType] = useState<'music' | 'original_sound'>(
    'music'
  );
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AudioResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [playingId, setPlayingId] = useState<string>('');
  const [selectedPreview, setSelectedPreview] = useState<
    '' | 'loading' | 'unavailable'
  >('');
  const unmounted = useRef(false);
  const player = useRef<HTMLAudioElement | undefined>(undefined);

  useEffect(() => {
    const settings = getValues()[name];
    if (settings?.id) {
      setValue(settings);
    }
  }, []);

  const stopPreview = useCallback(() => {
    player.current?.pause();
    player.current = undefined;
    setPlayingId('');
  }, []);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      stopPreview();
    };
  }, []);

  const emit = useCallback(
    (newValue: SelectedAudio | undefined) => {
      setValue(newValue);
      onChange({
        target: {
          value: newValue,
          name,
        },
      });
    },
    [onChange, name]
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    const search = setTimeout(async () => {
      try {
        const list = await customFunc.get('audioSearch', {
          q: query,
          type: audioType,
        });
        if (!cancelled) {
          setResults(Array.isArray(list) ? list : []);
        }
      } catch (err) {
        if (!cancelled) {
          setResults([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(search);
    };
  }, [query, audioType, open]);

  const togglePreview = useCallback(
    (audio: AudioResult) => {
      if (playingId === audio.id) {
        stopPreview();
        return;
      }
      stopPreview();
      if (!audio.previewUrl) {
        return;
      }
      const newPlayer = new Audio(audio.previewUrl);
      newPlayer.onended = () => setPlayingId('');
      newPlayer.play().catch(() => {
        if (player.current === newPlayer) {
          player.current = undefined;
          setPlayingId('');
        }
      });
      player.current = newPlayer;
      setPlayingId(audio.id);
    },
    [playingId, stopPreview]
  );

  const playSelected = useCallback(async () => {
    if (!value?.id) {
      return;
    }
    if (playingId === value.id) {
      stopPreview();
      return;
    }
    setSelectedPreview('loading');
    let audio: AudioResult | undefined = results.find((f) => f.id === value.id);
    // audioSearch cannot look up by id, and a title with brackets finds nothing.
    const queries = [
      [(value.title || '').replace(/\(.*?\)/g, ' '), value.artist || '']
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
      '',
    ];
    for (const type of ['music', 'original_sound']) {
      for (const q of queries) {
        if (audio) {
          break;
        }
        try {
          const list = await customFunc.get('audioSearch', { q, type });
          audio = (Array.isArray(list) ? list : []).find(
            (f: AudioResult) => f.id === value.id
          );
        } catch (err) {}
      }
    }
    if (unmounted.current) {
      return;
    }
    if (!audio?.previewUrl) {
      setSelectedPreview('unavailable');
      return;
    }
    setSelectedPreview('');
    togglePreview(audio);
  }, [value, playingId, results, stopPreview, togglePreview]);

  const selectAudio = useCallback(
    (audio: AudioResult) => {
      stopPreview();
      setSelectedPreview('');
      setOpen(false);
      emit({
        id: audio.id,
        title: audio.title,
        artist: audio.artist,
        image: audio.image,
        audio_volume: 100,
        video_volume: 100,
      });
    },
    [emit, stopPreview]
  );

  const removeAudio = useCallback(() => {
    stopPreview();
    setSelectedPreview('');
    emit(undefined);
  }, [emit, stopPreview]);

  const changeVolume = useCallback(
    (key: 'audio_volume' | 'video_volume', volume: number) => {
      if (!value) {
        return;
      }
      emit({
        ...value,
        [key]: volume,
      });
    },
    [emit, value]
  );

  if (disabled) {
    return (
      <div className="flex flex-col gap-[6px]">
        <div className="text-[14px]">{label}</div>
        <div className="flex">
          <span
            data-tooltip-id="tooltip"
            data-tooltip-content={t(
              'instagram_audio_facebook_login_only',
              'Only available on Instagram with Facebook Login'
            )}
            className="inline-flex"
          >
            <Button type="button" variant="secondary" disabled={true}>
              {t('instagram_add_audio', 'Add audio')}
            </Button>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[6px]">
      <div className="flex items-center gap-[6px] text-[14px]">
        {label}
        <svg
          data-tooltip-id="tooltip"
          data-tooltip-class-name="!max-w-[400px] break-words"
          data-tooltip-content={t(
            'instagram_original_sound_not_linked',
            'Instagram links a Reel to the sound\'s page only for music. Reels published with an original sound are labeled "Original audio" under your account.'
          )}
          className="cursor-help text-[#A3A3A3]"
          xmlns="http://www.w3.org/2000/svg"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </svg>
      </div>
      {value?.id ? (
        <div className="flex flex-col gap-[12px] bg-newBgColorInner border-newTableBorder border rounded-[8px] p-[12px]">
          <div className="flex items-center gap-[12px]">
            {!!value.image && (
              <img
                src={value.image}
                className="w-[42px] h-[42px] rounded-[8px] object-cover"
              />
            )}
            <div className="flex-1 flex flex-col">
              <div className="text-[14px]">{value.title}</div>
              {!!value.artist && (
                <div className="text-[12px] opacity-70">{value.artist}</div>
              )}
            </div>
            <button
              type="button"
              aria-label={
                playingId === value.id ? t('stop', 'Stop') : t('play', 'Play')
              }
              disabled={!!selectedPreview}
              className="h-[32px] min-w-[32px] px-[8px] coarse:min-h-[44px] coarse:min-w-[44px] flex items-center justify-center gap-[6px] rounded-[6px] border border-line text-[12px] text-muted hover:text-ink hover:bg-surface2 transition-colors disabled:pointer-events-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={playSelected}
            >
              {selectedPreview === 'loading' ? (
                t('loading', 'Loading...')
              ) : selectedPreview === 'unavailable' ? (
                t('instagram_audio_preview_unavailable', 'Preview unavailable')
              ) : playingId === value.id ? (
                <StopIcon size={14} />
              ) : (
                <PlayIcon size={14} />
              )}
            </button>
            <button
              type="button"
              aria-label={t('remove', 'Remove')}
              className="w-[28px] h-[28px] flex items-center justify-center rounded-[6px] text-muted hover:text-ink hover:bg-surface2 transition-colors"
              onClick={removeAudio}
            >
              <CloseIconSmall />
            </button>
          </div>
          <div className="flex gap-[18px]">
            <div className="flex-1 flex flex-col gap-[6px]">
              <div className="text-[12px]">
                {t('instagram_audio_volume', 'Audio volume')} (
                {value.audio_volume ?? 100})
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={value.audio_volume ?? 100}
                onChange={(e) =>
                  changeVolume('audio_volume', +e.target.value)
                }
              />
            </div>
            <div className="flex-1 flex flex-col gap-[6px]">
              <div className="text-[12px]">
                {t('instagram_video_volume', 'Original video volume')} (
                {value.video_volume ?? 100})
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={value.video_volume ?? 100}
                onChange={(e) =>
                  changeVolume('video_volume', +e.target.value)
                }
              />
            </div>
          </div>
        </div>
      ) : !open ? (
        <div className="flex">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(true)}
          >
            {t('instagram_add_audio', 'Add audio')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-[6px]">
          <div className="flex gap-[6px]">
            <Select
              label=""
              name="instagram_audio_type"
              disableForm={true}
              hideErrors={true}
              value={audioType}
              onChange={(e) =>
                setAudioType(e.target.value as 'music' | 'original_sound')
              }
            >
              <option value="music">{t('instagram_music', 'Music')}</option>
              <option value="original_sound">
                {t('instagram_original_sound', 'Original sound')}
              </option>
            </Select>
            <div className="flex-1 h-[42px] bg-newBgColorInner border-newTableBorder border rounded-[8px] flex items-center">
              <input
                className="h-full w-full bg-transparent outline-none px-[16px] text-[14px] coarse:text-[16px] text-textColor"
                placeholder={t(
                  'instagram_search_audio',
                  'Search audio (empty shows trending)'
                )}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                stopPreview();
                setOpen(false);
              }}
            >
              {t('cancel', 'Cancel')}
            </Button>
          </div>
          <div className="max-h-[250px] overflow-y-auto flex flex-col bg-newBgColorInner border-newTableBorder border rounded-[8px]">
            {loading ? (
              <div className="p-[12px] text-[14px] opacity-70">
                {t('loading', 'Loading...')}
              </div>
            ) : !results.length ? (
              <div className="p-[12px] text-[14px] opacity-70">
                {t('instagram_no_audio_found', 'No audio found')}
              </div>
            ) : (
              results.map((audio) => (
                <div
                  key={audio.id}
                  className="flex items-center gap-[12px] p-[8px] hover:bg-surface2"
                >
                  <button
                    type="button"
                    className="flex-1 min-w-0 flex items-center gap-[12px] text-start coarse:min-h-[44px] focus-visible:ring-2 focus-visible:ring-brand rounded-[6px]"
                    onClick={() => selectAudio(audio)}
                  >
                    {!!audio.image && (
                      <img
                        src={audio.image}
                        className="w-[36px] h-[36px] rounded-[8px] object-cover"
                      />
                    )}
                    <span className="flex-1 flex flex-col min-w-0">
                      <span dir="auto" className="text-[14px]">
                        {audio.title}
                      </span>
                      <span dir="auto" className="text-[12px] opacity-70">
                        {[audio.artist, formatDuration(audio.duration)]
                          .filter((f) => f)
                          .join(' · ')}
                      </span>
                    </span>
                  </button>
                  {!!audio.previewUrl && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="small"
                      className={clsx(
                        'coarse:min-h-[44px]',
                        playingId === audio.id && '!bg-brand !text-white'
                      )}
                      onClick={() => togglePreview(audio)}
                    >
                      {playingId === audio.id ? (
                        <StopIcon size={14} />
                      ) : (
                        <PlayIcon size={14} />
                      )}
                      {playingId === audio.id
                        ? t('stop', 'Stop')
                        : t('play', 'Play')}
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
