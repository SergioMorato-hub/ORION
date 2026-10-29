CREATE TABLE "finance_category_rules" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "normalizedConcept" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "finance_category_rules_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "finance_category_rules_userId_normalizedConcept_key"
    ON "finance_category_rules"("userId", "normalizedConcept");
CREATE INDEX "finance_category_rules_userId_idx"
    ON "finance_category_rules"("userId");

ALTER TABLE "finance_category_rules"
    ADD CONSTRAINT "finance_category_rules_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
