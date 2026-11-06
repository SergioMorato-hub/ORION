ALTER TABLE "calendar_events"
    ADD COLUMN "userId" TEXT,
    ADD COLUMN "importSourceId" TEXT,
    ADD COLUMN "externalUid" TEXT,
    ADD COLUMN "recurrenceKey" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "recurrenceId" TIMESTAMP(3),
    ADD COLUMN "description" TEXT,
    ADD COLUMN "location" TEXT,
    ADD COLUMN "recurrenceRule" TEXT,
    ADD COLUMN "sequence" INTEGER,
    ADD COLUMN "lastModified" TIMESTAMP(3),
    ADD COLUMN "contentHash" TEXT,
    ADD COLUMN "locallyEditedFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "calendar_import_sources" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "calendarId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastImportedAt" TIMESTAMP(3),
    CONSTRAINT "calendar_import_sources_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "calendar_import_sources_userId_calendarId_name_key" UNIQUE ("userId", "calendarId", "name")
);

CREATE TABLE "calendar_import_snapshots" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "importSourceId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    CONSTRAINT "calendar_import_snapshots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "calendar_import_snapshots_request_key" UNIQUE ("userId", "importSourceId", "requestKey")
);

CREATE UNIQUE INDEX "calendar_events_import_identity_key"
    ON "calendar_events"("userId", "importSourceId", "externalUid", "recurrenceKey");
CREATE INDEX "calendar_events_importSourceId_startAt_endAt_idx"
    ON "calendar_events"("importSourceId", "startAt", "endAt");
CREATE INDEX "calendar_import_sources_userId_idx"
    ON "calendar_import_sources"("userId");
CREATE INDEX "calendar_import_sources_calendarId_idx"
    ON "calendar_import_sources"("calendarId");
CREATE INDEX "calendar_import_snapshots_expiresAt_idx"
    ON "calendar_import_snapshots"("expiresAt");
CREATE INDEX "calendar_import_snapshots_userId_importSourceId_createdAt_idx"
    ON "calendar_import_snapshots"("userId", "importSourceId", "createdAt");

ALTER TABLE "calendar_events"
    ADD CONSTRAINT "calendar_events_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "calendar_events_importSourceId_fkey"
    FOREIGN KEY ("importSourceId") REFERENCES "calendar_import_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "calendar_events"
    ADD CONSTRAINT "calendar_events_import_identity_complete_check"
    CHECK (
        ("importSourceId" IS NULL AND "userId" IS NULL AND "externalUid" IS NULL)
        OR
        ("importSourceId" IS NOT NULL AND "userId" IS NOT NULL AND "externalUid" IS NOT NULL)
    );

ALTER TABLE "calendar_import_sources"
    ADD CONSTRAINT "calendar_import_sources_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "calendar_import_sources_calendarId_fkey"
    FOREIGN KEY ("calendarId") REFERENCES "calendars"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "calendar_import_snapshots"
    ADD CONSTRAINT "calendar_import_snapshots_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "calendar_import_snapshots_importSourceId_fkey"
    FOREIGN KEY ("importSourceId") REFERENCES "calendar_import_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
