import { PrismaClient } from "@prisma/client";
import {
  classifyDbConnectionError,
  redactConnectionUrl,
} from "./connection-errors";

/**
 * Retry only transient database connection failures.
 */
const CONNECTION_RETRIES = 2;
const RETRY_DELAY_MS = 150;

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function createPrismaClient() {
  const client = new PrismaClient({
    log: ["error"],
  });

  return client.$extends({
    query: {
      async $allOperations({ args, query, model, operation }) {
        for (let attempt = 0; ; attempt++) {
          try {
            return await query(args);
          } catch (error) {
            const failure = classifyDbConnectionError(error);

            if (!failure?.retryable || attempt >= CONNECTION_RETRIES) {
              throw error;
            }

            console.warn("[DB] retrying after a connection failure", {
              target: `${model ?? "raw"}.${operation}`,
              prismaCode: failure.code,
              attempt: attempt + 1,
              of: CONNECTION_RETRIES,
            });

            await sleep(RETRY_DELAY_MS * (attempt + 1));
          }
        }
      },
    },
  });
}

type ExtendedPrismaClient = ReturnType<typeof createPrismaClient>;

declare global {
  // eslint-disable-next-line no-var
  var prisma: ExtendedPrismaClient | undefined;

  // eslint-disable-next-line no-var
  var prismaUrl: string | undefined;
}

const isDevelopment = process.env.NODE_ENV !== "production";

if (
  !globalThis.prisma ||
  (isDevelopment && globalThis.prismaUrl !== process.env.DATABASE_URL)
) {
  void globalThis.prisma?.$disconnect().catch(() => {});

  globalThis.prisma = createPrismaClient();
  globalThis.prismaUrl = process.env.DATABASE_URL;

  if (isDevelopment) {
    console.info(
      "[DB] client ready ->",
      redactConnectionUrl(process.env.DATABASE_URL)
    );
  }
}

export const prisma: ExtendedPrismaClient = globalThis.prisma!;