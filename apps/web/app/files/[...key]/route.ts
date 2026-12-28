import { NextResponse } from "next/server";

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { Readable } from "node:stream";

import { UPLOAD_STAGING_PREFIX } from "@louez/api/contracts/uploads";

import { env } from "@/env";
import { getStorageClient, isProxiedStorage } from "@/lib/storage/files";
import { hasPermission, verifyStoreAccess } from "@/lib/store-context";

// Same shape the upload pipeline enforces on keys (lib/storage/files.ts):
// alphanumeric path segments ending in an image extension. Rejecting anything
// else keeps this from becoming a generic bucket browser.
const KEY_PATTERN = /^[a-zA-Z0-9/_-]+\.(?:jpe?g|png|gif|webp)$/;

interface RouteContext {
  params: Promise<{ key: string[] }>;
}

/**
 * Public, same-origin delivery of stored images.
 *
 * Standalone instances run their object store (bundled MinIO) privately
 * inside the compose network and set S3_PUBLIC_URL to the path "/files", so
 * stored image URLs resolve here and stream from the bucket. Objects are
 * public product/logo assets by design — the ACL is set at upload time.
 */
export async function GET(_request: Request, context: RouteContext) {
  // This credentialed proxy only serves when storage is configured to be
  // same-origin (S3_PUBLIC_URL is a path). Deployments that serve assets from
  // a public bucket URL — the multi-tenant cloud — must not gain a bucket-read
  // surface here, so it 404s there.
  if (!isProxiedStorage()) {
    return new NextResponse(null, { status: 404 });
  }

  const { key: segments } = await context.params;
  const key = segments.map((segment) => decodeURIComponent(segment)).join("/");

  // An API upload waits in staging until Louez has checked it: never served.
  if (!KEY_PATTERN.test(key) || key.startsWith(UPLOAD_STAGING_PREFIX)) {
    return new NextResponse(null, { status: 404 });
  }

  // Elvis (T-6): Abnahmefotos (`<store>/inspections/…`) sind Beweismittel,
  // keine Katalogbilder -- nur fuer angemeldete Mitglieder des Ladens, nie
  // zwischengespeichert. Der Kunde bekommt sie im PDF, das aus dem Speicher liest.
  const [storeId, folder] = key.split("/");
  const isInspectionPhoto = folder === "inspections";
  if (isInspectionPhoto) {
    const role = storeId ? await verifyStoreAccess(storeId) : null;
    if (!role || !hasPermission(role, "read")) {
      return new NextResponse(null, {
        status: 404,
        headers: { "Cache-Control": "private, no-store" },
      });
    }
  }

  try {
    const object = await getStorageClient().send(
      new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }),
    );

    if (!object.Body) {
      return new NextResponse(null, { status: 404 });
    }

    const stream = Readable.toWeb(object.Body as Readable) as ReadableStream<Uint8Array>;

    return new NextResponse(stream, {
      headers: {
        "Content-Type": object.ContentType ?? "application/octet-stream",
        ...(object.ContentLength !== undefined
          ? { "Content-Length": String(object.ContentLength) }
          : {}),
        // Keys are content-addressed by the upload pipeline (unique per
        // upload), so aggressive immutable caching is safe.
        "Cache-Control": isInspectionPhoto
          ? "private, no-store, max-age=0"
          : "public, max-age=31536000, immutable",
        ...(isInspectionPhoto ? { Vary: "Cookie" } : {}),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
