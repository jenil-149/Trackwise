import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

const EXTENSION_VERSION = "0.1.0";
const ARCHIVE_FILENAME = `trackwise-extension-v${EXTENSION_VERSION}.zip`;

export async function GET() {
  const archivePath = path.join(process.cwd(), "public", "downloads", ARCHIVE_FILENAME);

  try {
    const data = await fs.readFile(archivePath);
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
    return NextResponse.json(
      { error: "Extension archive is not packaged yet." },
      { status: 404 },
    );
  }
}
