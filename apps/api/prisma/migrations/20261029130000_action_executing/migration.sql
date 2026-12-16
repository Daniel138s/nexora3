-- Distinguish an action that has been claimed for execution from one that has
-- actually completed. This avoids reporting success before the tool succeeds.
ALTER TYPE "ActionStatus" ADD VALUE IF NOT EXISTS 'executing';
