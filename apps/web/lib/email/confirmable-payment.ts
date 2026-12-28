/**
 * Which payment the dashboard's "resend payment confirmation" email is about.
 * Kept apart from the email builder so the reservation page can decide whether
 * to offer that email without loading the templates and their renderer.
 */

export interface ConfirmablePayment {
  id?: string
  type: string
  status: string
  amount: string | number
  paidAt?: Date | string | null
  createdAt?: Date | string | null
  refundOfPaymentId?: string | null
}

/**
 * Deposit movements are not "a payment for the rental": the original payment
 * confirmation is only ever sent for rental, damage and adjustment payments.
 */
const NON_CONFIRMABLE_PAYMENT_TYPES = new Set([
  'deposit',
  'deposit_hold',
  'deposit_capture',
  'deposit_return',
])

const paymentTime = (payment: ConfirmablePayment) => {
  const value = payment.paidAt ?? payment.createdAt
  const time = value ? new Date(value).getTime() : Number.NaN
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY
}

/**
 * The payment a resent payment confirmation is about: the most recent
 * `completed` one. The original confirmation goes out right after a payment is
 * recorded, so the newest settled payment is the one the customer most likely
 * missed — and unlike "the largest" or "the first" it is never a payment the
 * customer has already been told about in a later email. Refunds, non-positive
 * amounts and deposit movements never qualify. Ordered by when the money came
 * in (`paidAt`, falling back to `createdAt`); ties keep the later list entry.
 */
export function selectPaymentForConfirmation<T extends ConfirmablePayment>(
  payments: readonly T[] | null | undefined,
): T | null {
  let selected: T | null = null

  for (const payment of payments ?? []) {
    if (payment.status !== 'completed') continue
    if (NON_CONFIRMABLE_PAYMENT_TYPES.has(payment.type)) continue
    if (payment.refundOfPaymentId) continue
    if (!(Number(payment.amount) > 0)) continue

    if (!selected || paymentTime(payment) >= paymentTime(selected)) {
      selected = payment
    }
  }

  return selected
}
