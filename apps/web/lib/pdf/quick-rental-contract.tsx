import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";

const styles = StyleSheet.create({
  page: { paddingTop: 34, paddingBottom: 30, paddingHorizontal: 42, fontFamily: "Helvetica", fontSize: 9, color: "#202124" },
  header: { flexDirection: "row", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "#aeb4bc", paddingBottom: 10, marginBottom: 12 },
  title: { fontSize: 19, fontFamily: "Helvetica-Bold" },
  small: { fontSize: 8, color: "#5f6368", marginTop: 3 },
  company: { fontSize: 11, fontFamily: "Helvetica-Bold", textAlign: "right" },
  row: { flexDirection: "row", gap: 10, marginBottom: 10 },
  box: { flexGrow: 1, flexBasis: 0, backgroundColor: "#f1f2f4", borderRadius: 5, padding: 9, minHeight: 63 },
  label: { fontSize: 7, color: "#666b73", fontFamily: "Helvetica-Bold", marginBottom: 4, textTransform: "uppercase" },
  value: { fontSize: 9, marginBottom: 2 },
  section: { fontSize: 10, fontFamily: "Helvetica-Bold", marginTop: 5, marginBottom: 4 },
  terms: { fontSize: 8, lineHeight: 1.35, marginBottom: 3 },
  field: { borderBottomWidth: 1, borderBottomColor: "#777", minHeight: 17, marginBottom: 2 },
  signatures: { flexDirection: "row", gap: 28, marginTop: 14 },
  signature: { flexGrow: 1, borderTopWidth: 1, borderTopColor: "#444", paddingTop: 4, fontSize: 8 },
});
export interface QuickRentalContractData {
  customer: { firstName: string; lastName: string; email: string; phone?: string | null; address?: string | null; postalCode?: string | null; city?: string | null };
  product: { name: string; categoryName?: string | null };
  store: { name: string; address?: string | null; phone?: string | null; email?: string | null };
  startDate: Date;
  endDate: Date;
}
const dateTime = (date: Date) => new Intl.DateTimeFormat("de-CH", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Zurich" }).format(date);
export function QuickRentalContractDocument({ data }: { data: QuickRentalContractData }) {
  const { customer, product, store, startDate, endDate } = data;
  const category = product.categoryName?.toLocaleLowerCase("de-CH") ?? "";
  const contractTitle = category.includes("transport") || category.includes("bus") ? "Mietvertrag – Transporter" : "Auto-Mietvertrag";
  return (
    <Document><Page size="A4" style={styles.page}>
      <View style={styles.header}>
        <View><Text style={styles.title}>{contractTitle}</Text><Text style={styles.small}>Mietvertrag / Anfrage</Text></View>
        <View><Text style={styles.company}>{store.name}</Text>{!!store.address && <Text style={styles.small}>{store.address}</Text>}{!!store.phone && <Text style={styles.small}>{store.phone}</Text>}{!!store.email && <Text style={styles.small}>{store.email}</Text>}</View>
      </View>
      <View style={styles.row}>
        <View style={styles.box}><Text style={styles.label}>Mieter / Kundin oder Kunde</Text><Text style={styles.value}>{customer.firstName || customer.lastName ? `${customer.firstName} ${customer.lastName}` : "Wird vom Kunden ergänzt"}</Text>{!!customer.address && <Text style={styles.value}>{customer.address}</Text>}<Text style={styles.value}>{[customer.postalCode, customer.city].filter(Boolean).join(" ")}</Text><Text style={styles.value}>{customer.email}</Text>{!!customer.phone && <Text style={styles.value}>{customer.phone}</Text>}</View>
        <View style={styles.box}><Text style={styles.label}>Fahrzeug</Text><Text style={styles.value}>{product.name}</Text>{!!product.categoryName && <Text style={styles.value}>Kategorie: {product.categoryName}</Text>}<Text style={styles.value}>Kennzeichen: ________________________</Text><Text style={styles.value}>Km-Stand bei Übergabe: ______________</Text><Text style={styles.value}>Km-Stand bei Rückgabe: ______________</Text></View>
      </View>
      <View style={styles.row}><View style={styles.box}><Text style={styles.label}>Mietzeitraum</Text><Text style={styles.value}>Abholung: {dateTime(startDate)}</Text><Text style={styles.value}>Rückgabe: {dateTime(endDate)}</Text><Text style={styles.value}>Führerausweis Kategorie B geprüft:  □ Ja  □ Nein</Text></View></View>
      <Text style={styles.section}>Mietbedingungen</Text>
      <Text style={styles.terms}>1. Das Fahrzeug bleibt Eigentum des Vermieters. Der Mieter bestätigt, das Fahrzeug und dessen Zustand bei der Übernahme geprüft zu haben.</Text>
      <Text style={styles.terms}>2. Der Mieter haftet für Schäden, die während der Mietdauer durch ihn oder von ihm zugelassene Personen verursacht werden. Schäden und Warnanzeigen sind dem Vermieter unverzüglich zu melden.</Text>
      <Text style={styles.terms}>3. Der Selbstbehalt bei einem Schaden beträgt CHF 2’000.–, soweit keine abweichende schriftliche Vereinbarung besteht. Verkehrs- und Parkbussen gehen zulasten des Mieters.</Text>
      <Text style={styles.terms}>4. Rauchen im Fahrzeug ist untersagt. Das Fahrzeug ist ordentlich und bei starker Verschmutzung gereinigt zurückzugeben. Bei verspäteter Rückgabe können zusätzliche Mietkosten entstehen.</Text>
      <Text style={styles.terms}>5. Der Mieter bestätigt, die geltenden Mietbedingungen und die Allgemeinen Geschäftsbedingungen des Vermieters erhalten und akzeptiert zu haben.</Text>
      <View style={styles.row}><View style={styles.box}><Text style={styles.label}>Vereinbarungen / Hinweise</Text><View style={styles.field} /><View style={styles.field} /></View></View>
      <Text style={styles.small}>Ort und Datum: ____________________________________________</Text>
      <View style={styles.signatures}><Text style={styles.signature}>Unterschrift Mieter/in</Text><Text style={styles.signature}>Unterschrift Vermieter/in</Text></View>
      <Text style={[styles.small, { marginTop: 12 }]}>Der definitive Mietvertrag und die Fahrzeugübernahme werden bei Übergabe gemeinsam geprüft und unterzeichnet.</Text>
    </Page></Document>
  );
}
export async function renderQuickRentalContract(data: QuickRentalContractData): Promise<Buffer> {
  return renderToBuffer(<QuickRentalContractDocument data={data} />);
}
