fn main() {
    tauri_plugin::Builder::new(&["authorize", "disconnect", "request", "load", "play", "pause", "seek", "snapshot", "downloads"]).ios_path("ios").build();
}
