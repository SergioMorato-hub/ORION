CREATE TABLE "assistant_pending_operations" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "conversationKey" TEXT NOT NULL,
    "operation" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_pending_operations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "assistant_pending_operations_userId_conversationKey_key"
ON "assistant_pending_operations"("userId", "conversationKey");

CREATE INDEX "assistant_pending_operations_expiresAt_idx"
ON "assistant_pending_operations"("expiresAt");

ALTER TABLE "assistant_pending_operations"
ADD CONSTRAINT "assistant_pending_operations_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
