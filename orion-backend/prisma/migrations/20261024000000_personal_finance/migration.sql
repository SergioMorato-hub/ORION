CREATE TYPE "FinanceImportStatus" AS ENUM ('success', 'partial', 'error');

CREATE TABLE "finance_accounts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "defaultCurrency" TEXT NOT NULL DEFAULT 'EUR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "finance_accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "finance_import_batches" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "status" "FinanceImportStatus" NOT NULL,
    "errorDetail" TEXT,
    CONSTRAINT "finance_import_batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "finance_transactions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT,
    "operationDate" DATE NOT NULL,
    "valueDate" DATE NOT NULL,
    "concept" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "balanceAfter" DECIMAL(18,2),
    "balanceCurrency" TEXT,
    "bankMovementId" TEXT,
    "officeCode" TEXT,
    "category" TEXT,
    "importBatchId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "finance_transactions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "finance_accounts_userId_idx" ON "finance_accounts"("userId");
CREATE INDEX "finance_import_batches_userId_importedAt_idx" ON "finance_import_batches"("userId", "importedAt");
CREATE UNIQUE INDEX "finance_transactions_userId_bankMovementId_operationDate_amount_key"
    ON "finance_transactions"("userId", "bankMovementId", "operationDate", "amount");
CREATE INDEX "finance_transactions_userId_operationDate_idx" ON "finance_transactions"("userId", "operationDate");
CREATE INDEX "finance_transactions_userId_category_idx" ON "finance_transactions"("userId", "category");

ALTER TABLE "finance_accounts"
    ADD CONSTRAINT "finance_accounts_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "finance_import_batches"
    ADD CONSTRAINT "finance_import_batches_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "finance_transactions"
    ADD CONSTRAINT "finance_transactions_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "finance_transactions_accountId_fkey"
    FOREIGN KEY ("accountId") REFERENCES "finance_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "finance_transactions_importBatchId_fkey"
    FOREIGN KEY ("importBatchId") REFERENCES "finance_import_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
