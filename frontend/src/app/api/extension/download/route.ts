import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

const EXTENSION_VERSION = "0.1.0";
const ARCHIVE_FILENAME = `trackwise-extension-v${EXTENSION_VERSION}.zip`;

export async function GET() {
  const candidates = [
    path.join(process.cwd(), "public", "downloads", ARCHIVE_FILENAME),
    path.join(process.cwd(), "..", "extension", "release", ARCHIVE_FILENAME),
  ];

  for (const candidate of candidates) {
    try {
      const data = await fs.readFile(candidate);
      return new NextResponse(data, {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${ARCHIVE_FILENAME}"`,
          "Content-Length": String(data.byteLength),
          "Cache-Control": "public, max-age=300",
        },
      });
    } catch {
      // Try next location cleanly
    }
  }

  return NextResponse.json(
    { error: "Extension archive is not packaged yet." },
    { status: 404 },
  );
}
