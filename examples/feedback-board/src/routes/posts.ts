import { z } from "@rouret/lyn";
import { and, eq, sql } from "@rouret/lyn/db";
import type { App } from "../app";
import { PRIVATE_POST_COLUMNS } from "../db/public-columns";
import { posts, votes } from "../db/schema";
import { AlreadyVoted, isForeignKeyViolation, isUniqueViolation, PostNotFound, VoteNotFound } from "../errors";

const postParams = z.object({ id: z.uuid() });

export const registerPostRoutes = (app: App) =>
  app
    .get(
      "/posts/:id",
      async ({ db, params }) => {
        const post = await db.query.posts.findFirst({
          columns: PRIVATE_POST_COLUMNS,
          where: eq(posts.id, params.id),
          with: { board: { columns: { slug: true, name: true } } },
        });
        if (!post) throw PostNotFound.build();
        return post;
      },
      { params: postParams }
    )
    .post(
      "/posts/:id/votes",
      async ({ db, params, user }) => {
        try {
          return await db.transaction(async (tx) => {
            await tx
              .insert(votes)
              .values({ postId: params.id, voterId: user.id });
            const [post] = await tx
              .update(posts)
              .set({ voteCount: sql`${posts.voteCount} + 1` })
              .where(eq(posts.id, params.id))
              .returning({ id: posts.id, voteCount: posts.voteCount });
            return post;
          });
        } catch (error) {
          if (isUniqueViolation(error))
            throw AlreadyVoted.build();
          if (isForeignKeyViolation(error))
            throw PostNotFound.build();
          throw error;
        }
      },
      { params: postParams, auth: true }
    )
    .delete(
      "/posts/:id/votes",
      async ({ db, params, user }) => {
        const removed = await db.transaction(async (tx) => {
          const deleted = await tx
            .delete(votes)
            .where(
              and(eq(votes.postId, params.id), eq(votes.voterId, user.id))
            )
            .returning();
          if (deleted.length === 0) return false;
          await tx
            .update(posts)
            .set({ voteCount: sql`${posts.voteCount} - 1` })
            .where(eq(posts.id, params.id));
          return true;
        });
        if (!removed) throw VoteNotFound.build();
      },
      { params: postParams, auth: true }
    );
