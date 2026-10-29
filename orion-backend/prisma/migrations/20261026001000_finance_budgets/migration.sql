CREATE TABLE "finance_budgets" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "monthlyLimit" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "finance_budgets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "finance_budgets_userId_category_currency_key"
    ON "finance_budgets"("userId", "category", "currency");
CREATE INDEX "finance_budgets_userId_idx"
    ON "finance_budgets"("userId");

ALTER TABLE "finance_budgets"
    ADD CONSTRAINT "finance_budgets_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
