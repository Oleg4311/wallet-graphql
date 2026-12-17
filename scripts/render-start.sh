#!/bin/sh
# Start command for the single-replica public demo (see render.yaml).
# The free Render plan has no pre-deploy step, so migrations and the idempotent seed run first.
# Safe only with ONE replica: several replicas must run these two steps as a separate one-shot job.
set -e
npx prisma migrate deploy
node dist/seed/seed.js
exec node dist/main.js
