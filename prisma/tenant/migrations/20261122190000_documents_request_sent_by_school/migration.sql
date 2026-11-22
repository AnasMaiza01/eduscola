-- Twin of documents plugin migration 0013_request_sent_by_school (feedback #639).
ALTER TABLE documents__document_request
  ADD COLUMN IF NOT EXISTS sent_by_school BOOLEAN NOT NULL DEFAULT false;
