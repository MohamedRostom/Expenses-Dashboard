import { defineStory } from '../stories.js';

const total = Array.from({ length: 12 }, (_, i) => ({
  month: `2026-${String(i + 1).padStart(2, '0')}`,
  spent: 90000 + i * 4200 + (i === 5 ? 40000 : 0),
  budgeted: 120000,
}));
const categories = [
  { id: 'rent', name: 'Rent', colour: '#4e79a7', months: Array(12).fill(60000) },
  {
    id: 'groc',
    name: 'Groceries',
    colour: '#e15759',
    months: total.map((_, i) => 18000 + i * 900),
  },
  {
    id: 'trav',
    name: 'Travel',
    colour: '#59a14f',
    months: total.map((_, i) => (i % 4 === 0 ? 30000 : 4000)),
  },
];
const base = { total, categories, currency: 'GBP', currentMonth: '2026-09' };

export default defineStory({
  title: 'YearLines',
  purpose:
    'twelve months of Total and top category lines, with toggle chips and an over-budget legend',
  variants: [
    { name: 'all lines', props: { ...base, visible: ['total', 'rent', 'groc', 'trav'] } },
    { name: 'total only', props: { ...base, visible: ['total'] } },
  ],
  states: [
    { name: 'no categories', props: { ...base, categories: [], visible: ['total'] } },
    { name: 'year not started', props: { ...base, visible: ['total'], currentMonth: '2025-12' } },
  ],
  usage:
    '<YearLines :total="year.months" :categories="year.categories" :visible="on" currency="GBP" current-month="2026-09" />',
});
