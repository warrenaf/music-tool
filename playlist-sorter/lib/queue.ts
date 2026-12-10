// The songs after the current one: the listener's added songs (manual) plus Up next (a request or
// the automatic pick). Up next sits at a position among the added songs. Until the listener moves
// it, a request plays first and the automatic pick plays last.
import type { Song } from "./music";
import type { UpNext } from "./curator";

type Queue = {manual: Song[]; upNext?: UpNext};
type Key = (song: Song) => string;

/** Where Up next plays among the added songs (0 = next), or -1 when there's none. */
export function upNextIndex({manual, upNext}: Queue) {
  if (!upNext) return -1;
  return Math.max(0, Math.min(manual.length, upNext.position ?? (upNext.request ? 0 : manual.length)));
}

/** The queue in play order. */
export function headOf(queue: Queue): Song[] {
  const index = upNextIndex(queue);
  if (index < 0) return queue.manual;
  return [...queue.manual.slice(0, index), queue.upNext!.song, ...queue.manual.slice(index)];
}

/** Stores a play order: songs left out are dropped, Up next included. */
export function arrange<T extends Queue>(queue: T, order: Song[], key: Key): T {
  const up = queue.upNext;
  const upKey = up && key(up.song);
  const index = up ? order.findIndex(song => key(song) === upKey) : -1;
  return {...queue, manual:order.filter(song => key(song) !== upKey), upNext:up && index >= 0 ? {...up, position:index} : undefined};
}

/** Moves one song to a new place in the play order. */
export function moveSong<T extends Queue>(queue: T, songKey: string, to: number, key: Key): T {
  const order = [...headOf(queue)];
  const from = order.findIndex(song => key(song) === songKey);
  if (from < 0) return queue;
  const [song] = order.splice(from, 1);
  order.splice(Math.max(0, Math.min(order.length, to)), 0, song);
  return arrange(queue, order, key);
}

/** Adds a song at the top. A request that hasn't been moved stays ahead of it. */
export function addToTop<T extends Queue>(queue: T, song: Song, key: Key): T {
  if (queue.upNext?.position === undefined) return {...queue, manual:[song, ...queue.manual]};
  return arrange(queue, [song, ...headOf(queue)], key);
}

/** Removes one song, keeping everything else in order. */
export function removeSong<T extends Queue>(queue: T, songKey: string, key: Key): T {
  if (queue.upNext?.position === undefined) return {...queue, manual:queue.manual.filter(song => key(song) !== songKey)};
  return arrange(queue, headOf(queue).filter(song => key(song) !== songKey), key);
}
