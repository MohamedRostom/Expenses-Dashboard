import type { NewsItem } from '@desk/core';

export { SourcePaused, SourceError } from '../open-meteo/index.js';

export interface NewsSource {
  /** The newest stories in these Guardian sections, newest first, at most `limit`. */
  latest(sections: readonly string[], limit: number): Promise<NewsItem[]>;
}
