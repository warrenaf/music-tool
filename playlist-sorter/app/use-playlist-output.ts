import { preferences } from "../lib/storage";
import type { MusicAccess } from "../lib/music";
import { useEffect, useRef, useState } from "react";
import { AppleError, type Song } from "../lib/music";
import { outputPlaylists, type Resource } from "../lib/pool";
import { createPlaylistOutput, playlistTrackKey, type PlaylistDestination } from "../lib/playlist-output";

const outputKey = "sleevenote:output";

export function usePlaylistOutput(access: MusicAccess | null, track: Song | undefined, onAuthorizationError: () => void) {
  const [output, setOutput] = useState<PlaylistDestination>();
  const [picker, setPicker] = useState<{playlists: Resource[]; track?: Song}>();
  const [loadingPicker, setLoadingPicker] = useState(false);
  const [notice, setNotice] = useState("");
  const [, setRevision] = useState(0);
  const pendingAdds = useRef(new Set<string>());
  const pickerRequest = useRef(false);
  const library = useRef<{client: ReturnType<typeof createPlaylistOutput>; signal: AbortSignal}>(null);

  useEffect(() => {
    try {
      const value = JSON.parse(preferences.getItem(outputKey) ?? "null");
      if (typeof value?.id === "string" && typeof value.name === "string") setOutput(value);
    } catch { /* Browser storage may be unavailable. */ }
  }, []);

  useEffect(() => {
    if (!access) return;
    const control = new AbortController();
    library.current = {client:createPlaylistOutput(access, control.signal), signal:control.signal};
    return () => {
      control.abort();
      library.current = null;
      pendingAdds.current.clear();
      pickerRequest.current = false;
    };
  }, [access]);

  // Results such as "Added to …" are brief: the status bar shows them only when nothing else is
  // showing, so a notice that stayed would come back after every other message.
  useEffect(() => {
    if (!notice || loadingPicker) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice, loadingPicker]);
  useEffect(() => setNotice(""), [track]);

  const playlistId = output?.id;
  useEffect(() => {
    const api = library.current;
    if (!playlistId || !api) return;
    const id = playlistId;
    let active = true;
    function check() {
      void api?.client.preload(id).then(() => {
        if (active && !api.signal.aborted) setRevision(value => value + 1);
      }).catch(() => {
        // An explicit add will retry the check and report any error.
      });
    }
    check();
    window.addEventListener("focus", check);
    return () => { active = false; window.removeEventListener("focus", check); };
  }, [track, playlistId, access]);

  function showError(error: unknown, signal: AbortSignal) {
    if (signal.aborted) return;
    if (error instanceof AppleError && [401, 403].includes(error.status)) onAuthorizationError();
    else setNotice(error instanceof Error ? error.message : "Could not update your playlist.");
  }

  async function chooseOutput(song?: Song) {
    const api = library.current;
    if (!api || pickerRequest.current || picker) return;
    pickerRequest.current = true;
    setLoadingPicker(true);
    setNotice("Loading output playlists…");
    try {
      const playlists = await outputPlaylists(access, api.signal);
      api.signal.throwIfAborted();
      setNotice("");
      setPicker({playlists, track:song});
    } catch (error) {
      showError(error, api.signal);
    } finally {
      if (!api.signal.aborted) {
        pickerRequest.current = false;
        setLoadingPicker(false);
      }
    }
  }

  async function addTrack(song: Song, destination: PlaylistDestination) {
    const api = library.current;
    const key = playlistTrackKey(song, destination.id);
    if (!api || api.client.contains(song, destination.id) || pendingAdds.current.has(key)) return;
    pendingAdds.current.add(key);
    setRevision(value => value + 1);
    setNotice("");
    try {
      const added = await api.client.add(song, destination.id);
      api.signal.throwIfAborted();
      setNotice(added ? "Added to " + destination.name + "." : "Already in " + destination.name + ".");
    } catch (error) {
      showError(error, api.signal);
    } finally {
      if (!api.signal.aborted) {
        pendingAdds.current.delete(key);
        setRevision(value => value + 1);
      }
    }
  }

  function setDefault(playlist: Resource) {
    const destination = {id:playlist.id, name:playlist.attributes.name};
    try { preferences.setItem(outputKey, JSON.stringify(destination)); }
    catch { /* Keep the selection in memory if browser storage is unavailable. */ }
    setOutput(destination);
    setPicker(undefined);
    if (picker?.track) void addTrack(picker.track, destination);
  }

  return {
    output, picker, loadingPicker, notice, setDefault,
    closePicker: () => setPicker(undefined),
    chooseOutput,
    alreadyAdded: !!(track && playlistId && library.current?.client.contains(track, playlistId)),
    adding: !!(track && playlistId && pendingAdds.current.has(playlistTrackKey(track, playlistId))),
    addCurrent() {
      if (!track) return;
      if (output) void addTrack(track, output);
      else void chooseOutput(track);
    },
  };
}
