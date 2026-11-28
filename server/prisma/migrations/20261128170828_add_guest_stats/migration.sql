-- CreateEnum
CREATE TYPE "GuestEventType" AS ENUM ('SESSION_START', 'CONVERSION');

-- CreateTable
CREATE TABLE "guest_stats" (
    "id" TEXT NOT NULL,
    "event_type" "GuestEventType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_stats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "guest_stats_event_type_created_at_idx" ON "guest_stats"("event_type", "created_at");
