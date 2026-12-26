interface Picture {
  readonly id: string;
  readonly source?: { readonly kind: string } | undefined;
}

/**
 * The pictures of a message in the order of their numbers: as the text names them, then the others.
 * Empty when they get none: one alone needs no number, and a snapshot shows its page and app instead.
 */
export function numberedPictures<P extends Picture>(
  pictures: ReadonlyArray<P>,
  named: ReadonlyArray<string>,
): ReadonlyArray<P> {
  if (pictures.length < 2 || pictures.some(({ source }) => source?.kind === "snap-shot")) return [];
  const place = (picture: P) => {
    const index = named.indexOf(picture.id);
    return index < 0 ? named.length : index;
  };
  return pictures.toSorted((left, right) => place(left) - place(right));
}

export const pictureNumbers = (pictures: ReadonlyArray<Picture>): ReadonlyMap<string, number> =>
  new Map(pictures.map(({ id }, index) => [id, index + 1]));
