fn main() {
    tauri_plugin::Builder::new(&["authorize", "disconnect", "request", "load", "play", "pause", "seek", "snapshot", "downloads", "upcoming"]).ios_path("ios").build();
}
