import type { DraftImage } from "@/lib/articles/schema";

/** Below the server's limit of 1 MB (lib/articles/media.ts and Nginx), with room for the headers. */
const LIMIT = 950_000;
const LARGEST_INPUT = 60_000_000;
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
export const ACCEPT = TYPES.join(",");

class UploadError extends Error {}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));

/** Photos from a phone or camera are far larger than a web page needs: shrink them before sending. */
async function shrink(file: File): Promise<Blob> {
  if (file.size <= LIMIT) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new UploadError("This image can't be opened. Save it as JPEG or PNG and try again.");
  const canvas = document.createElement("canvas");
  const draw = canvas.getContext("2d");
  if (!draw) throw new UploadError("This browser can't shrink the image. Save a copy under 1 MB and try again.");
  try {
    for (const side of [2400, 2000, 1600]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      for (const quality of [0.9, 0.8, 0.7]) {
        draw.clearRect(0, 0, canvas.width, canvas.height);
        draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        let blob = await toBlob(canvas, "image/webp", quality);
        if (blob?.type !== "image/webp") {
          // Safari can't write WebP. JPEG has no transparency, so put white behind the image.
          draw.globalCompositeOperation = "destination-over";
          draw.fillStyle = "white";
          draw.fillRect(0, 0, canvas.width, canvas.height);
          draw.globalCompositeOperation = "source-over";
          blob = await toBlob(canvas, "image/jpeg", quality);
        }
        if (blob && blob.size <= LIMIT) return blob;
      }
    }
  } finally {
    bitmap.close();
  }
  throw new UploadError("This image is too large. Save a smaller copy and try again.");
}

export async function uploadImage(file: File): Promise<{ image: Pick<DraftImage, "src" | "width" | "height"> } | { error: string }> {
  try {
    if (!TYPES.includes(file.type)) throw new UploadError("Choose a JPEG, PNG, WebP or AVIF image. Photos in HEIC format need to be saved as JPEG first.");
    if (file.size > LARGEST_INPUT) throw new UploadError("This image is too large. Save a smaller copy and try again.");
    const body = await shrink(file);
    const res = await fetch("/admin/articles/upload", {
      method: "POST",
      headers: { "Content-Type": body.type, "X-File-Name": encodeURIComponent(file.name.slice(0, 120)) },
      body,
    });
    if (res.status === 413) throw new UploadError("The server refused the image because of its size. Save a smaller copy and try again.");
    const answer = (await res.json()) as { image?: Pick<DraftImage, "src" | "width" | "height">; error?: string };
    return answer.image ? { image: answer.image } : { error: answer.error ?? "The image was not added. Try again." };
  } catch (error) {
    return { error: error instanceof UploadError ? error.message : "The image was not added. Check the connection and try again." };
  }
}
