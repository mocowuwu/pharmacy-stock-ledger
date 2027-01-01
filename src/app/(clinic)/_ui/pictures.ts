/** A phone's photo, made small enough to send; anything else goes as it is. */
export async function smaller(file: File, limit = 1_500_000, side = 2000): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= limit) return file;
  try {
    const picture = await createImageBitmap(file);
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/u, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}
