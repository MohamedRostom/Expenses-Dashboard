/** How much of the budget is spent, 0 to 1 (over budget stays full). Null without a budget. */
export const budgetShare = (spent: number, budgeted: number): number | null =>
  budgeted > 0 ? Math.min(Math.max(spent / budgeted, 0), 1) : null;
