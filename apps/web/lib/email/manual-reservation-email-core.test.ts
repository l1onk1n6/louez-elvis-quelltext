import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import {
  buildManualReservationEmailFromContext,
  MANUAL_RESERVATION_EMAIL_TEMPLATE_IDS,
  type ManualEmailRenderContext,
} from "./manual-reservation-email-core";

const context: ManualEmailRenderContext = {
  store: {
    name: "Ar Mor Location",
    email: "contact@armor.example",
    phone: "+33 2 98 00 00 00",
    address: "2 quai du Port, 29900 Concarneau",
    theme: { primaryColor: "#0e7490" },
    settings: { currency: "EUR", country: "FR", timezone: "Europe/Paris" },
    emailSettings: null,
  },
  customer: { firstName: "Tanguy", lastName: "Girard", email: "tanguy@example.com" },
  reservation: {
    id: "res_0000000000000000001",
    number: "2026-0365",
    startDate: "2026-08-06T07:00:00.000Z",
    endDate: "2026-08-09T16:00:00.000Z",
    totalAmount: "1158.00",
    depositAmount: "100.00",
    items: [
      { name: "Paddle géant", quantity: 2, totalPrice: "458.00" },
      { name: "Combinaison", quantity: 1, totalPrice: "700.00" },
    ],
  },
  reservationUrl: "https://armor.example/account/reservations/res_1",
  logoUrl: null,
  showPaymentCta: true,
  contractSigned: true,
  confirmation: {
    subtotalAmount: "1158.00",
    discountAmount: null,
    deliveryFee: null,
    taxRate: null,
    subtotalExclTax: null,
    taxAmount: null,
    taxDisplayMode: null,
    itemUnitPrices: ["229.00", "700.00"],
    customContent: null,
    payment: { amount: "1158.00", paidAt: "2026-07-20T09:30:00.000Z", method: "twint" },
  },
};

const build = (
  payload: Parameters<typeof buildManualReservationEmailFromContext>[1],
  options?: Parameters<typeof buildManualReservationEmailFromContext>[2],
) => buildManualReservationEmailFromContext(context, payload, options);

test("every manual template renders a non-empty email addressed to the customer", async () => {
  for (const templateId of MANUAL_RESERVATION_EMAIL_TEMPLATE_IDS) {
    const result = await build({ templateId, customMessage: "Bonjour !" });

    assert.ok(!("error" in result), `${templateId} returned an error`);
    assert.equal(result.to, "tanguy@example.com");
    assert.ok(result.subject.length > 0, `${templateId} has an empty subject`);
    assert.match(result.html, /Tanguy/);
  }
});

test("subjects follow the store locale and carry the store name", async () => {
  const contract = await build({ templateId: "contract" });
  const paymentRequest = await build({ templateId: "payment_request" });
  const custom = await build({ templateId: "custom", customMessage: "Un mot." });

  assert.ok(!("error" in contract) && !("error" in paymentRequest) && !("error" in custom));
  assert.equal(contract.subject, "Votre contrat de location #2026-0365 - Ar Mor Location");
  assert.equal(
    paymentRequest.subject,
    "Paiement demandé pour la réservation #2026-0365 - Ar Mor Location",
  );
  assert.equal(custom.subject, "À propos de votre réservation #2026-0365 - Ar Mor Location");
});

test("a custom subject wins over the default one", async () => {
  for (const templateId of ["contract", "payment_request", "custom"]) {
    const result = await build({
      templateId,
      customSubject: "Objet sur mesure",
      customMessage: "Un mot.",
    });

    assert.ok(!("error" in result));
    assert.equal(result.subject, "Objet sur mesure");
  }
});

test("only the historically logged templates carry a logTemplateType", async () => {
  const expected: Record<string, string | undefined> = {
    contract: undefined,
    payment_request: undefined,
    reminder_pickup: "reminder_pickup",
    reminder_return: "reminder_return",
    access_link: "instant_access",
    custom: undefined,
    reservation_confirmation: "reservation_confirmation",
    payment_confirmation: "payment_confirmation",
  };

  for (const [templateId, logTemplateType] of Object.entries(expected)) {
    const result = await build({ templateId, customMessage: "Bonjour !" });

    assert.ok(!("error" in result));
    assert.equal(result.logTemplateType, logTemplateType, templateId);
  }
});

test("a custom email without a message is rejected", async () => {
  assert.deepEqual(await build({ templateId: "custom" }), { error: "errors.messageRequired" });
  assert.deepEqual(await build({ templateId: "custom", customMessage: "   " }), {
    error: "errors.messageRequired",
  });
});

test("an unknown template id is rejected", async () => {
  assert.deepEqual(await build({ templateId: "nope" }), { error: "errors.invalidEmailTemplate" });
});

test("the store owner message is escaped, never injected as markup", async () => {
  const result = await build({
    templateId: "custom",
    customMessage: '<script>alert("x")</script> & fin',
  });

  assert.ok(!("error" in result));
  assert.doesNotMatch(result.html, /<script>alert/);
  assert.match(result.html, /&lt;script&gt;/);
  assert.match(result.html, /&amp; fin/);
});

test("the payment request asks for the total plus the deposit", async () => {
  const result = await build({ templateId: "payment_request" });

  assert.ok(!("error" in result));
  // 1158.00 + 100.00, fr-FR formatted (any flavor of space between groups).
  assert.match(result.html, /1\s?[  ]?258,00/u);
  // The manual variant points at the reservation page, not a payment link.
  assert.match(result.html, /Voir ma réservation/);
  assert.doesNotMatch(result.html, /Payer\s/);
});

test("preview falls back to the reservation page where a send mints real links", async () => {
  const preview = await build({ templateId: "contract" });
  const send = await build(
    { templateId: "contract" },
    { contractUrl: "https://armor.example/access/token-123" },
  );

  assert.ok(!("error" in preview) && !("error" in send));
  assert.match(preview.html, /href="https:\/\/armor\.example\/account\/reservations\/res_1"/);
  assert.match(send.html, /href="https:\/\/armor\.example\/access\/token-123"/);
});

test("an unsigned contract turns the contract email and the pickup reminder into a request to sign", async () => {
  const signUrl = "https://armor.example/r/res_1?token=sign-123";
  const unsigned = { ...context, contractSigned: false };

  for (const templateId of ["contract", "reminder_pickup"]) {
    const signed = await build({ templateId }, { contractSignatureUrl: signUrl });
    const send = await buildManualReservationEmailFromContext(
      unsigned,
      { templateId },
      { contractSignatureUrl: signUrl },
    );

    assert.ok(!("error" in signed) && !("error" in send));
    assert.doesNotMatch(signed.html, /Signer le contrat/, templateId);
    assert.match(send.html, /Signer le contrat/, templateId);
    assert.match(
      send.html,
      /href="https:\/\/armor\.example\/r\/res_1\?token=sign-123"/,
      templateId,
    );
  }

  const contract = await buildManualReservationEmailFromContext(unsigned, {
    templateId: "contract",
  });
  assert.ok(!("error" in contract));
  assert.doesNotMatch(contract.html, /Télécharger le contrat/);
});

test("the shared shell names the store with its address and contact in the footer", async () => {
  const result = await build({ templateId: "contract" });

  assert.ok(!("error" in result));
  assert.match(result.html, /contact@armor\.example/);
  assert.match(result.html, /29900 Concarneau/);
  assert.match(result.html, /Propulsé par/);
});

test("the browser renderer produces the exact html the server sends", async () => {
  // The exports map only exposes ".", so reach the browser build by file URL —
  // this is the very bundle the dashboard preview ships to the client.
  const require = createRequire(import.meta.url);
  const nodeBuildPath = require.resolve("@react-email/render");
  const browserBuildPath = nodeBuildPath
    .replace("/dist/node/", "/dist/browser/")
    .replace(/\.js$/, ".mjs");
  const browserRender = (await import(pathToFileURL(browserBuildPath).href)) as {
    render: (element: React.ReactElement) => Promise<string>;
  };

  const { composeContractEmail, composeReminderPickupEmail } = await import("./compose");

  const composed = [
    composeContractEmail({
      store: context.store,
      customer: context.customer,
      reservationNumber: context.reservation.number,
      contractUrl: context.reservationUrl,
      additionalMessage: "Pensez au gilet.",
      locale: "fr",
      logoUrl: null,
    }),
    composeReminderPickupEmail({
      store: context.store,
      customer: context.customer,
      reservation: {
        number: context.reservation.number,
        startDate: new Date(context.reservation.startDate),
      },
      reservationUrl: context.reservationUrl,
      locale: "fr",
      logoUrl: null,
    }),
  ];

  const { render } = await import("@react-email/render");

  for (const { element } of composed) {
    assert.equal(await browserRender.render(element), await render(element));
  }
})

test('both resend templates are known to the builder', async () => {
  assert.ok(MANUAL_RESERVATION_EMAIL_TEMPLATE_IDS.includes('reservation_confirmation'))
  assert.ok(MANUAL_RESERVATION_EMAIL_TEMPLATE_IDS.includes('payment_confirmation'))

  for (const templateId of ['reservation_confirmation', 'payment_confirmation']) {
    const result = await build({ templateId })
    assert.ok(!('error' in result), `${templateId} returned ${JSON.stringify(result)}`)
  }
})

test('the resends carry the original subjects and go to the current address', async () => {
  const reservation = await build({ templateId: 'reservation_confirmation' })
  const payment = await build({ templateId: 'payment_confirmation' })

  assert.ok(!('error' in reservation) && !('error' in payment))
  assert.equal(reservation.subject, 'Votre réservation #2026-0365 est confirmée - Ar Mor Location')
  assert.equal(payment.subject, 'Paiement confirmé - Réservation #2026-0365 - Ar Mor Location')

  const corrected = await buildManualReservationEmailFromContext(
    { ...context, customer: { ...context.customer, email: 'tanguy.corrige@example.com' } },
    { templateId: 'payment_confirmation' },
  )
  assert.ok(!('error' in corrected))
  assert.equal(corrected.to, 'tanguy.corrige@example.com')
})

test('the reservation confirmation follows the reservation locale, the payment one the store', async () => {
  const german = { ...context, reservation: { ...context.reservation, locale: 'de' } }
  const reservation = await buildManualReservationEmailFromContext(german, {
    templateId: 'reservation_confirmation',
  })
  const payment = await buildManualReservationEmailFromContext(german, {
    templateId: 'payment_confirmation',
  })

  assert.ok(!('error' in reservation) && !('error' in payment))
  assert.equal(reservation.subject, 'Ihre Buchung #2026-0365 ist bestätigt - Ar Mor Location')
  assert.equal(payment.subject, 'Paiement confirmé - Réservation #2026-0365 - Ar Mor Location')
})

test("the store's confirmation text is used, as in the automatic send", async () => {
  const result = await buildManualReservationEmailFromContext(
    {
      ...context,
      confirmation: { ...context.confirmation!, customContent: { subject: 'Réservation {number} OK' } },
    },
    { templateId: 'reservation_confirmation' },
  )

  assert.ok(!('error' in result))
  assert.equal(result.subject, 'Réservation 2026-0365 OK')
})

test('the resends ignore an additional message: the originals have no slot for it', async () => {
  for (const templateId of ['reservation_confirmation', 'payment_confirmation']) {
    const plain = await build({ templateId })
    const withMessage = await build({ templateId, customMessage: 'Message en trop' })

    assert.ok(!('error' in plain) && !('error' in withMessage))
    assert.equal(withMessage.html, plain.html)
  }
})

test('a payment confirmation without a completed payment is refused', async () => {
  const result = await buildManualReservationEmailFromContext(
    { ...context, confirmation: { ...context.confirmation!, payment: null } },
    { templateId: 'payment_confirmation' },
  )
  assert.deepEqual(result, { error: 'errors.noCompletedPayment' })
})

test('without confirmation data the resends refuse instead of rendering half an email', async () => {
  const { confirmation: _confirmation, ...bare } = context

  for (const templateId of ['reservation_confirmation', 'payment_confirmation']) {
    assert.deepEqual(await buildManualReservationEmailFromContext(bare, { templateId }), {
      error: 'errors.invalidEmailTemplate',
    })
  }
})

test('the signature link reaches the resent email only when the sender mints one', async () => {
  const preview = await build({ templateId: 'reservation_confirmation' })
  const send = await build(
    { templateId: 'reservation_confirmation' },
    { contractSignatureUrl: 'https://armor.example/sign/token-456' },
  )

  assert.ok(!('error' in preview) && !('error' in send))
  assert.doesNotMatch(preview.html, /token-456/)
  assert.match(send.html, /href="https:\/\/armor\.example\/sign\/token-456"/)
})

test('the shared composition is byte-identical to what send.ts rendered inline before', async () => {
  // send.ts used to build both confirmations inline; it now calls these
  // composers. Rendering the templates with the exact props the former inline
  // code passed must give the very same html, or existing senders changed.
  const { render } = await import('@react-email/render')
  const { composePaymentConfirmationEmail, composeReservationConfirmationEmail } = await import(
    './compose'
  )
  const { PaymentConfirmationEmail, ReservationConfirmationEmail } = await import('./templates')

  const store = {
    ...context.store,
    theme: null,
    settings: { country: 'CH', timezone: 'Europe/Zurich' },
  }
  const reservation = {
    number: '2026-0365',
    startDate: new Date('2026-08-06T07:00:00.000Z'),
    endDate: new Date('2026-08-09T16:00:00.000Z'),
    subtotalAmount: 1158,
    depositAmount: 100,
    totalAmount: 1258,
    taxRate: 8.1,
    subtotalExclTax: 1071.23,
    taxAmount: 86.77,
    taxDisplayMode: 'inclusive' as const,
    pickupLocationSnapshot: null,
    returnLocationSnapshot: null,
  }
  const { toReservationEmailProps } = await import('./util.reservation-email-details')
  const items = [{ name: 'Paddle géant', quantity: 2, unitPrice: 229, totalPrice: 458 }]
  const customContent = { greeting: 'Grüezi', message: 'Bis bald.' }

  const composedReservation = composeReservationConfirmationEmail({
    store,
    customer: context.customer,
    reservation,
    items,
    reservationUrl: context.reservationUrl,
    contractSignatureUrl: 'https://armor.example/sign/x',
    customContent,
    locale: 'de',
    logoUrl: null,
  })
  // What send.ts passed inline before (v3: amounts and places through toReservationEmailProps).
  const inlineReservation = ReservationConfirmationEmail({
    storeName: store.name,
    logoUrl: null,
    primaryColor: '#0066FF',
    storeAddress: store.address,
    storePhone: store.phone,
    storeEmail: store.email,
    storeTimezone: 'Europe/Zurich',
    storeCountry: 'CH',
    customerFirstName: context.customer.firstName,
    reservationNumber: reservation.number,
    startDate: reservation.startDate,
    endDate: reservation.endDate,
    items,
    ...toReservationEmailProps(reservation),
    reservationUrl: context.reservationUrl,
    contractSignatureUrl: 'https://armor.example/sign/x',
    customContent,
    locale: 'de',
    currency: 'EUR',
  })
  assert.equal(composedReservation.subject, 'Ihre Buchung #2026-0365 ist bestätigt - Ar Mor Location')
  assert.equal(await render(composedReservation.element), await render(inlineReservation))

  const paymentDate = new Date('2026-07-20T09:30:00.000Z')
  const composedPayment = composePaymentConfirmationEmail({
    store,
    customer: context.customer,
    reservationNumber: reservation.number,
    paymentAmount: 1258,
    paymentDate,
    paymentMethod: 'twint',
    reservationUrl: context.reservationUrl,
    locale: 'de',
    logoUrl: null,
  })
  const inlinePayment = PaymentConfirmationEmail({
    storeName: store.name,
    logoUrl: null,
    primaryColor: '#0066FF',
    storeAddress: store.address,
    storeEmail: store.email,
    storePhone: store.phone,
    storeTimezone: 'Europe/Zurich',
    storeCountry: 'CH',
    customerFirstName: context.customer.firstName,
    reservationNumber: reservation.number,
    paymentAmount: 1258,
    paymentDate,
    paymentMethod: 'twint',
    reservationUrl: context.reservationUrl,
    contractSignatureUrl: undefined,
    locale: 'de',
    currency: 'EUR',
  })
  assert.equal(composedPayment.subject, 'Zahlung bestätigt - Reservierung #2026-0365 - Ar Mor Location')
  assert.equal(await render(composedPayment.element), await render(inlinePayment))
})
