import type { WidgetCauseT } from '@desk/contracts';

export const CAUSE_COPY: Record<WidgetCauseT, string> = {
  rate_unavailable: 'No rate has been published for this date yet.',
  source_unreachable: 'Data source unreachable. Showing the last reading.',
  source_limit_reached: 'Data source limit reached. Showing the last reading.',
  place_not_found: "This widget's place can't be found. Choose it again in settings.",
};
