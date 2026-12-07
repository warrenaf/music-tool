use tauri::{plugin::{Builder, TauriPlugin}, Runtime};

tauri::ios_plugin_binding!(init_plugin_apple_music);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("apple-music")
        .setup(|_, api| {
            api.register_ios_plugin(init_plugin_apple_music)?;
            Ok(())
        })
        .build()
}
