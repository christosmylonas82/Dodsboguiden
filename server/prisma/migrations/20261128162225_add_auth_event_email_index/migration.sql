-- CreateIndex
CREATE INDEX "auth_events_email_timestamp_idx" ON "auth_events"("email", "timestamp");
