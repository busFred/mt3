/** The picture in the clipboard, read in the window that has the keyboard. */
export async function clipboardPicture(
  view: Window | null,
): Promise<File | "empty" | "unreadable"> {
  const clipboard = view?.navigator.clipboard;
  if (typeof clipboard?.read !== "function") return "unreadable";
  try {
    for (const item of await clipboard.read()) {
      const type = item.types.find((candidate) => candidate.startsWith("image/"));
      if (type === undefined) continue;
      const extension = type.slice("image/".length).replace(/\+.*$/, "");
      return new File([await item.getType(type)], `image.${extension}`, { type });
    }
    return "empty";
  } catch {
    return "unreadable";
  }
}
