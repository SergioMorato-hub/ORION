ALTER TABLE "outbound_messages"
ALTER COLUMN "userId" DROP NOT NULL;

CREATE UNIQUE INDEX "outbound_messages_relatedInboundMessageId_key"
ON "outbound_messages"("relatedInboundMessageId");
