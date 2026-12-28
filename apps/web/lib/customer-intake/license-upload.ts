import "server-only";

const MAX_LICENSE_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_LICENSE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type UploadedLicenseImage = { file: File; data: Buffer };

export type LicenseUploadResult =
  | { status: "none" }
  | { status: "partial" }
  | { status: "invalid" }
  | { status: "complete"; front: UploadedLicenseImage; back: UploadedLicenseImage };

const getFile = (form: FormData, key: string): File | null => {
  const value = form.get(key);
  if (!(value instanceof File)) return null;
  return value.name || value.size > 0 ? value : null;
};

const matchesFileSignature = (file: File, data: Buffer): boolean => {
  if (file.type === "image/jpeg") {
    return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  }
  if (file.type === "image/png") {
    return data.length >= 8 &&
      data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  return file.type === "image/webp" &&
    data.length >= 12 &&
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP";
};

export async function parseLicenseUploads(form: FormData): Promise<LicenseUploadResult> {
  const frontFile = getFile(form, "licenseFront");
  const backFile = getFile(form, "licenseBack");
  if (!frontFile && !backFile) return { status: "none" };
  if (!frontFile || !backFile) return { status: "partial" };

  const files = [frontFile, backFile];
  if (files.some((file) =>
    file.size < 1 || file.size > MAX_LICENSE_IMAGE_BYTES || !ALLOWED_LICENSE_IMAGE_TYPES.has(file.type)
  )) return { status: "invalid" };

  const [frontBuffer, backBuffer] = await Promise.all([
    frontFile.arrayBuffer(),
    backFile.arrayBuffer(),
  ]);
  const frontData = Buffer.from(frontBuffer);
  const backData = Buffer.from(backBuffer);
  if (
    frontData.length !== frontFile.size ||
    backData.length !== backFile.size ||
    !matchesFileSignature(frontFile, frontData) ||
    !matchesFileSignature(backFile, backData)
  ) return { status: "invalid" };

  return {
    status: "complete",
    front: { file: frontFile, data: frontData },
    back: { file: backFile, data: backData },
  };
}
