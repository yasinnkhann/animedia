import * as Sentry from '@sentry/nextjs';
import { initSentry } from './sentry.config';

const isBot =
  typeof navigator !== 'undefined' &&
  /bot|crawl|spider|googleother|meta-webindexer|meta-externalagent|slurp|bingpreview|lighthouse|headless/i.test(
    navigator.userAgent
  );

if (!isBot) {
  initSentry({
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
    integrations: [
      Sentry.replayIntegration({
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
      }),
    ],
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
