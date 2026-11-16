-- Phase 7 step 6: Class and Location tracking dimensions (CLAUDE.md).

CREATE TABLE "classes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "classes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "classes_company_id_id_key" UNIQUE ("company_id", "id")
);

CREATE UNIQUE INDEX "classes_company_id_parent_id_name_key" ON "classes"("company_id", "parent_id", "name");
CREATE INDEX "classes_company_id_name_idx" ON "classes"("company_id", "name");

ALTER TABLE "classes" ADD CONSTRAINT "classes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "classes" ADD CONSTRAINT "classes_company_id_parent_id_fkey" FOREIGN KEY ("company_id", "parent_id") REFERENCES "classes"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "locations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "locations_company_id_id_key" UNIQUE ("company_id", "id")
);

CREATE UNIQUE INDEX "locations_company_id_name_key" ON "locations"("company_id", "name");
CREATE INDEX "locations_company_id_name_idx" ON "locations"("company_id", "name");

ALTER TABLE "locations" ADD CONSTRAINT "locations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Add tracking columns to documents, document_lines, journal_lines
ALTER TABLE "documents" ADD COLUMN "location_id" UUID;
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_location_id_fkey" FOREIGN KEY ("company_id", "location_id") REFERENCES "locations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "document_lines" ADD COLUMN "class_id" UUID;
ALTER TABLE "document_lines" ADD COLUMN "location_id" UUID;
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_company_id_class_id_fkey" FOREIGN KEY ("company_id", "class_id") REFERENCES "classes"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_company_id_location_id_fkey" FOREIGN KEY ("company_id", "location_id") REFERENCES "locations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "journal_lines" ADD COLUMN "class_id" UUID;
ALTER TABLE "journal_lines" ADD COLUMN "location_id" UUID;
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_class_id_fkey" FOREIGN KEY ("company_id", "class_id") REFERENCES "classes"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_location_id_fkey" FOREIGN KEY ("company_id", "location_id") REFERENCES "locations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON "classes" TO finexerp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "locations" TO finexerp_app;

-- RLS
ALTER TABLE "classes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "classes" USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());

ALTER TABLE "locations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "locations" USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
