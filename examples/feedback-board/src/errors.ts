import { ErrorBuilder } from "@rouret/lyn";

export const BoardNotFound = ErrorBuilder.notFound("BOARD_NOT_FOUND", "Board not found");
export const PostNotFound = ErrorBuilder.notFound("POST_NOT_FOUND", "Post not found");
export const AlreadyVoted = ErrorBuilder.conflict("ALREADY_VOTED", "You already voted for this post");
export const VoteNotFound = ErrorBuilder.notFound("VOTE_NOT_FOUND", "No vote to remove");

const postgresErrorCode = (error: unknown): string | undefined => {
  const cause = error instanceof Error ? error.cause : undefined;
  return (cause as { errno?: string } | undefined)?.errno;
};

export const isUniqueViolation = (error: unknown) =>
  postgresErrorCode(error) === "23505";

export const isForeignKeyViolation = (error: unknown) =>
  postgresErrorCode(error) === "23503";
