import type { NewsResponseT } from '@desk/contracts';
import { apiFetch } from './client.js';

export const getNews = () => apiFetch<NewsResponseT>('/news/stories');
