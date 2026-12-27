interface Picture {
  readonly id: string;
  readonly source?: { readonly kind: string } | undefined;
}

/**
 * The pictures of a message that show small, in the order the text names them, then the others.
 * Empty with a snapshot among them, which shows its page and app instead.
 */
export function smallPictures<P extends Picture>(
  pictures: ReadonlyArray<P>,
  named: ReadonlyArray<string>,
): ReadonlyArray<P> {
  if (pictures.some(({ source }) => source?.kind === "snap-shot")) return [];
  const place = (picture: P) => {
    const index = named.indexOf(picture.id);
    return index < 0 ? named.length : index;
  };
  return pictures.toSorted((left, right) => place(left) - place(right));
}

/** One alone needs no number. */
export const pictureNumbers = (pictures: ReadonlyArray<Picture>): ReadonlyMap<string, number> =>
  new Map((pictures.length < 2 ? [] : pictures).map(({ id }, index) => [id, index + 1]));
