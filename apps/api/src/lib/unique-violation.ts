/** A unique violation on `constraint`; drizzle wraps the driver error, so look one level down too. */
export const isUniqueViolation = (e: unknown, constraint: string) =>
  [e, (e as { cause?: unknown } | null)?.cause].some((x) => {
    const err = x as { code?: string; constraint_name?: string } | null;
    return err?.code === '23505' && err.constraint_name === constraint;
  });
