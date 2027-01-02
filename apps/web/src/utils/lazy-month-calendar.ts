/** The Calendar design's month calendar as its own chunk, fetched only under that design
 * (pwa/designsCache.ts keeps it for offline). A panel stands in while it is on the way or failed. */
import { defineAsyncComponent, h, type Component } from 'vue';
import { Button, ErrorState, PanelFrame } from '@desk/ui';

const heading = 'Spending by day';

export const lazyMonthCalendar = (
  loader: () => Promise<Component> = () => import('../components/MonthCalendar.vue'),
) =>
  defineAsyncComponent({
    loader,
    delay: 0,
    loadingComponent: () => h(PanelFrame, { heading, kind: 'loading' }),
    errorComponent: () =>
      h(PanelFrame, { heading }, () =>
        h(ErrorState, null, {
          // A browser remembers a failed import, and a deploy renames the chunk: only a fresh
          // page fetches it again.
          action: () =>
            h(Button, { variant: 'secondary', onClick: () => location.reload() }, () => 'Retry'),
        }),
      ),
  });
