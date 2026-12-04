import { withApi, jsonOk } from '@/server/api'
import { requireOrganization, requirePermission } from '@/server/authz'
import { getDashboardOverview, normalizeTzOffset } from '@/server/services/analytics-service'
import { ensureBackgroundJobs } from '@/server/jobs'

/** Dashboard bundle — every metric computed from the database (spec §39). */
export const GET = withApi(async (req) => {
  ensureBackgroundJobs()
  const ctx = await requireOrganization()
  await requirePermission(ctx, 'analytics:read')
  const params = new URL(req.url).searchParams
  const overview = await getDashboardOverview(
    ctx.organizationId,
    Number(params.get('days')) || 7,
    normalizeTzOffset(params.get('tz')),
  )
  return jsonOk(overview)
})
