// A song keeps one rating and one note however often it plays, so a replay never counts twice.

type Rated<T> = {song: T; rating?: number; note?: string};

/**
 * Keeps one rating and one note per recording (key), on its latest play. The newest rating and
 * note win, and an emptied note clears the earlier one. Returns the same array when nothing moves.
 */
export function oneRatingEach<T, F extends Rated<T>>(history: F[], key: (song: T) => string): F[] {
  const last = new Map<string, number>();
  const kept = new Map<string, {rating?: number; note?: string}>();
  history.forEach((item, index) => {
    const id = key(item.song);
    last.set(id, index);
    const value = kept.get(id) ?? {};
    if (item.rating !== undefined) value.rating = item.rating;
    if (item.note !== undefined) value.note = item.note || undefined;
    kept.set(id, value);
  });
  let changed = false;
  const next = history.map((item, index) => {
    const id = key(item.song);
    const {rating, note} = last.get(id) === index ? kept.get(id)! : {rating:undefined, note:undefined};
    if (item.rating === rating && (item.note || undefined) === note) return item;
    changed = true;
    const rest = {...item};
    delete rest.rating;
    delete rest.note;
    return {...rest, ...(rating !== undefined ? {rating} : {}), ...(note ? {note} : {})};
  });
  return changed ? next : history;
}
