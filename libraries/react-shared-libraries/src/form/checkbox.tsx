'use client';

import { FC, forwardRef, useCallback, useState } from 'react';
import clsx from 'clsx';
import { useFormContext, useWatch } from 'react-hook-form';
export const Checkbox = forwardRef<
  null,
  {
    checked?: boolean;
    disableForm?: boolean;
    disabled?: boolean;
    name?: string;
    className?: string;
    label?: string;
    onChange?: (event: {
      target: {
        name?: string;
        value: boolean;
      };
    }) => void;
  }
>((props, ref: any) => {
  const { checked, className, label, disableForm, disabled } = props;
  const form = useFormContext();
  const register = disableForm ? {} : form.register(props.name!);
  const watch = disableForm ? false : form.watch(props.name!);
  const val = watch || checked;

  const changeStatus = useCallback(() => {
    // pointer-events-none already blocks the pointer; this guards the programmatic path.
    if (disabled) {
      return;
    }
    props?.onChange?.({
      target: {
        name: props.name!,
        value: !val,
      },
    });
    if (!disableForm) {
      // @ts-ignore
      register?.onChange?.({
        target: {
          name: props.name!,
          value: !val,
        },
      });
    }
  }, [val, disabled, props.onChange, props.name, disableForm]);
  return (
    <div
      className={clsx(
        'flex gap-[10px]',
        // dims the label along with the box, the way a disabled Button dims all of itself
        disabled && 'opacity-50 pointer-events-none'
      )}
    >
      <div
        ref={ref}
        {...disableForm ? {} : form.register(props.name!)}
        onClick={changeStatus}
        aria-disabled={disabled || undefined}
        className={clsx(
          'rounded-[4px] select-none w-[24px] h-[24px] shrink-0 justify-center items-center flex text-white border transition-colors',
          disabled ? 'cursor-default' : 'cursor-pointer',
          val ? 'bg-brand border-brand' : 'bg-surface border-muted',
          className
        )}
      >
        {val && (
          <div>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
          </div>
        )}
      </div>
      {!!label && <div>{label}</div>}
    </div>
  );
});
