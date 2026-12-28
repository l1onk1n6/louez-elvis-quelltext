import { NextResponse } from 'next/server'
import { db } from '@louez/db'
import { getCurrentStore } from '@/lib/store-context'
import { inspections, reservations } from '@louez/db'
import { eq, and } from 'drizzle-orm'
import { getInspectionReportPdfBuffer } from '@/lib/pdf/generate-inspection'
import type { SupportedLocale } from '@/lib/pdf/inspection-report'


export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: inspectionId } = await params

  // Get store for user
  const store = await getCurrentStore()

  if (!store) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  // Get inspection
  const inspection = await db.query.inspections.findFirst({
    where: eq(inspections.id, inspectionId),
  })

  if (!inspection) {
    return new NextResponse('Inspection not found', { status: 404 })
  }

  // Verify the inspection belongs to a reservation of this store
  const reservation = await db.query.reservations.findFirst({
    where: and(
      eq(reservations.id, inspection.reservationId),
      eq(reservations.storeId, store.id)
    ),
  })

  if (!reservation) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  // elvis: Protokoll-PDF immer Deutsch (Anlage ist deutschsprachig); ?lang=en|fr
  // bleibt als ausdruecklicher Wunsch moeglich, Accept-Language entscheidet nicht mehr.
  const url = new URL(request.url)
  const langParam = url.searchParams.get('lang')
  const locale: SupportedLocale = langParam === 'en' || langParam === 'fr' ? langParam : 'de'

  // Generate PDF
  const result = await getInspectionReportPdfBuffer(inspectionId, locale)

  if (!result) {
    return new NextResponse('Failed to generate inspection report', { status: 500 })
  }

  // Return PDF
  return new NextResponse(new Uint8Array(result.buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.fileName}"`,
      'Content-Language': locale,
    },
  })
}
