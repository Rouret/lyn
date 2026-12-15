const postgresErrorCode = (error: unknown): string | undefined => {
  const cause = error instanceof Error ? error.cause : undefined;
  return (cause as { errno?: string } | undefined)?.errno;
};

export const isUniqueViolation = (error: unknown) =>
  postgresErrorCode(error) === "23505";

export const isForeignKeyViolation = (error: unknown) =>
  postgresErrorCode(error) === "23503";
