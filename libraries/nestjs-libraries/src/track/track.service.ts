import { Injectable } from '@nestjs/common';
import { Request, Response } from 'express';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { trackCookieOptions } from '@gitroom/nestjs-libraries/track/track.cookies';
import { PixelProviderManager } from '@gitroom/nestjs-libraries/track/pixel.provider.manager';
import { PixelEvent } from '@gitroom/nestjs-libraries/track/pixel.provider.interface';
import { PostHog } from 'posthog-node';

export type LifecycleEvent =
  | 'signed_up'
  | 'activated'
  | 'trial_started'
  | 'subscription_activated'
  | 'payment_succeeded'
  | 'subscription_cancelled';

export type PersonProperties = {
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
  $unset?: string[];
};

// The person values every account carries in PostHog.
export const accountPerson = (user: {
  email: string;
  name?: string | null;
  createdAt: Date;
}): PersonProperties => ({
  $set: { email: user.email, ...(user.name ? { name: user.name } : {}) },
  $set_once: { account_created_at: user.createdAt.toISOString() },
});

// What a deleted account keeps in PostHog: its events, under the anonymous id.
export const deletedAccountPerson: PersonProperties = {
  $unset: ['email', 'name'],
};

@Injectable()
export class TrackService {
  // Built on first use rather than at module scope, so the PostHog variables
  // are read when an event is sent.
  private _posthog?: PostHog;
  // posthog-node reports a failed send only through its 'error' event, so the
  // listener counts them for setPersonImmediate.
  private _failedSends = 0;

  constructor(private _pixelProviderManager: PixelProviderManager) {}

  // Sets the visitor cookies and returns the ids the server events are
  // matched with: the visitor id (also the event id the browser pixels get,
  // so the platforms keep one copy) and the ad click / browser ids of every
  // configured platform. Never throws: a cookie or provider failure costs the
  // ids, not the request.
  identify(req: Request, res: Response, body: Record<string, any>) {
    const uniqueId: string = req?.cookies?.track || makeId(10);
    try {
      if (!req?.cookies?.track) {
        res.cookie('track', uniqueId, trackCookieOptions(365, true));
      }

      const identifiers = this._pixelProviderManager
        .getProviders()
        .reduce((all, { name, provider }) => {
          try {
            return { ...all, ...provider.identify(req, res, body || {}) };
          } catch (err) {
            console.error(`Pixel provider ${name} failed to identify:`, err);
            return all;
          }
        }, {} as Record<string, string | undefined>);

      return { uniqueId, identifiers };
    } catch (err) {
      console.error('Pixel failed to identify the visitor:', err);
      return {
        uniqueId,
        identifiers: {} as Record<string, string | undefined>,
      };
    }
  }

  // Sends the event to every configured platform. Never throws and never
  // rejects: a pixel failure (bad token, outage, timeout) must not break the
  // request or the webhook that fired it, so callers fire it in the background.
  async track(event: PixelEvent) {
    // a /t call without an event the app knows has nothing to send
    if (typeof TrackEnum[event?.event] !== 'string') {
      return;
    }

    try {
      await Promise.all(
        this._pixelProviderManager
          .getProviders()
          .map(async ({ name, provider }) => {
            try {
              await provider.track(event);
            } catch (err) {
              console.error(
                `Pixel provider ${name} failed to send ${
                  TrackEnum[event.event]
                }:`,
                err
              );
            }
          })
      );
    } catch (err) {
      console.error(`Pixel failed to send ${TrackEnum[event.event]}:`, err);
    }
  }

  // The client capture() builds on first use, shared by every send;
  // undefined while PostHog is not configured.
  private _client(): PostHog | undefined {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
    if (!key || !host) {
      return undefined;
    }
    if (!this._posthog) {
      this._posthog = new PostHog(key, { host, flushAt: 1 });
      this._posthog.on('error', () => {
        this._failedSends++;
      });
    }
    return this._posthog;
  }

  // Records a lifecycle event in PostHog. Never throws and returns nothing to
  // await: callers make it the step after their database call.
  capture(
    distinctId: string,
    event: LifecycleEvent,
    properties: Record<string, unknown> = {}
  ): void {
    try {
      this._client()?.capture({ distinctId, event, properties });
    } catch {}
  }

  // Sets or removes person properties, queued like capture(). Never throws.
  setPerson(distinctId: string, properties: PersonProperties): void {
    try {
      this._client()?.capture({ distinctId, event: '$set', properties });
    } catch {}
  }

  // The same, sent now and awaited, for the backfill. Resolves true when
  // PostHog answered, false when it is not configured or the send failed.
  // Never rejects. Callers await one call at a time, so a failure counted
  // meanwhile is this call's own.
  async setPersonImmediate(
    distinctId: string,
    properties: PersonProperties
  ): Promise<boolean> {
    try {
      const client = this._client();
      if (!client) {
        return false;
      }
      const failedBefore = this._failedSends;
      await client.captureImmediate({
        distinctId,
        event: '$set',
        properties,
      });
      return this._failedSends === failedBefore;
    } catch {
      return false;
    }
  }
}
