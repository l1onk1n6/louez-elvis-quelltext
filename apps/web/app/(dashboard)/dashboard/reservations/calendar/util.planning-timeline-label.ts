/**
 * Elvis (planung-handy, elvis.13): splits "Dacia Sandero SG463189" into model and
 * identifier for the phone layout of the planning view. The fleet names end in a plate;
 * anything without one keeps the whole string as the model, so other stock is unaffected.
 */
export const splitProductLabel = (name: string): { model: string; identifier: string | null } => {
  const match = /^(.*\S)\s+([A-Z]{2}[\s-]?\d{3,6})$/.exec(name.trim());
  return match ? { model: match[1], identifier: match[2] } : { model: name, identifier: null };
};
