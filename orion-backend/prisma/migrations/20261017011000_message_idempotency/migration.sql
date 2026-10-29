CREATE UNIQUE INDEX "messages_userId_externalMessageId_key"
ON "messages"("userId", "externalMessageId");
