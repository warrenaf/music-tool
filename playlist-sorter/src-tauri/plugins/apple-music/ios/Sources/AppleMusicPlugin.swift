import AVFAudio
import Foundation
import MusicKit
import Tauri

private func musicErrorMessage(_ error: Error) -> String {
    switch error as? MusicTokenRequestError {
    case .developerTokenRequestFailed:
        return "Apple Music could not issue an app token. Check that MusicKit is enabled for Distillate’s App ID."
    case .userNotSignedIn:
        return "Sign in to Apple Music in the Music app and try again."
    case .permissionDenied, .userTokenRevoked:
        return "Allow Distillate to access Apple Music in Settings and reconnect."
    case .privacyAcknowledgementRequired:
        return "Open the Music app to review Apple’s privacy prompt, then reconnect."
    default:
        if let error = error as? MusicDataRequest.Error {
            return "Apple Music returned \(error.status): \(error.title)."
        }
        return error.localizedDescription
    }
}

private struct ResourceArgs: Decodable { let url: URL; let method: String; let body: String? }
private struct LoadArgs: Decodable { let song: String; let library: Bool; let title: String?; let artist: String? }

private func isOffline(_ error: Error) -> Bool {
    (error as NSError).domain == NSURLErrorDomain || error is URLError
}

private let dayFormatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withFullDate]
    return formatter
}()

/// Song metadata in a flat shape. The web view converts it to the Apple Music API shape.
private func describe(_ song: Song) -> [String: Any] {
    var value: [String: Any] = ["id": song.id.rawValue, "title": song.title, "artist": song.artistName, "genres": song.genreNames]
    if let album = song.albumTitle { value["album"] = album }
    if let composer = song.composerName { value["composer"] = composer }
    if let date = song.releaseDate { value["releaseDate"] = dayFormatter.string(from: date) }
    return value
}
private struct SeekArgs: Decodable { let seconds: Double }

final class AppleMusicPlugin: Plugin {
    @MainActor private var duration = 0.0
    @MainActor private var started = false
    // End-of-song detection. At the end of its queue ApplicationMusicPlayer usually reports
    // .paused (not .stopped) and rewinds to 0, so remember where playback last was.
    @MainActor private var finished = false
    @MainActor private var wasPlaying = false
    @MainActor private var lastPlayingTime = 0.0
    @MainActor private var lastPlayingAt = Date.distantPast
    @MainActor private var ownsAudioSession = false
    @MainActor private var player: ApplicationMusicPlayer { .shared }

    @objc func authorize(_ invoke: Invoke) {
        Task {
            guard await MusicAuthorization.request() == .authorized else {
                invoke.reject("Allow Apple Music access in Settings."); return
            }
            do {
                let url = URL(string: "https://api.music.apple.com/v1/me/storefront")!
                _ = try await MusicDataRequest(urlRequest: URLRequest(url: url, timeoutInterval: 30)).response()
                invoke.resolve()
            } catch let error where isOffline(error) {
                // Authorization is granted. Without a network, Distillate uses downloaded music only.
                invoke.resolve()
            } catch {
                invoke.reject(musicErrorMessage(error))
            }
        }
    }

    @objc func disconnect(_ invoke: Invoke) {
        Task { @MainActor in
            started = false
            resetEndDetection()
            player.stop()
            if ownsAudioSession {
                try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                ownsAudioSession = false
            }
            duration = 0
            invoke.resolve()
        }
    }

    @objc func request(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(ResourceArgs.self)
        let url = args.url
        let validRead = args.method == "GET" && url.path.hasPrefix("/v1/")
        let validWrite = args.method == "POST" && url.path.range(of: #"^/v1/me/library/playlists/[^/]+/tracks$"#, options: .regularExpression) != nil
        guard url.scheme == "https", url.host == "api.music.apple.com", url.port == nil,
              url.user == nil, url.password == nil, validRead || validWrite else {
            invoke.reject("Unsupported Apple Music request."); return
        }
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = args.method
        if validWrite {
            request.httpBody = args.body?.data(using: .utf8)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        Task {
            do {
                let result = try await MusicDataRequest(urlRequest: request).response()
                invoke.resolve(["status": result.urlResponse.statusCode, "body": String(decoding: result.data, as: UTF8.self)])
            } catch let error as MusicDataRequest.Error {
                invoke.resolve(["status":error.status, "body":""])
            } catch { invoke.reject(musicErrorMessage(error)) }
        }
    }

    /// Downloaded songs and playlists from the on-device library. Works without a network.
    @objc func downloads(_ invoke: Invoke) {
        Task {
            do {
                var songRequest = MusicLibraryRequest<Song>()
                songRequest.includeOnlyDownloadedContent = true
                var songs: [[String: Any]] = []
                var songPage = try await songRequest.response().items
                while true {
                    songs.append(contentsOf: songPage.map(describe))
                    guard songPage.hasNextBatch, let next = try await songPage.nextBatch() else { break }
                    songPage = next
                }
                var playlistRequest = MusicLibraryRequest<Playlist>()
                playlistRequest.includeOnlyDownloadedContent = true
                var playlists: [[String: Any]] = []
                var playlistPage = try await playlistRequest.response().items
                while true {
                    for playlist in playlistPage {
                        let detailed = try? await playlist.with([.tracks], preferredSource: .library)
                        let tracks: [[String: Any]] = detailed?.tracks?.compactMap { track in
                            guard case .song(let song) = track else { return nil }
                            return ["id": song.id.rawValue, "title": song.title, "artist": song.artistName]
                        } ?? []
                        playlists.append(["id": playlist.id.rawValue, "name": playlist.name, "tracks": tracks])
                    }
                    guard playlistPage.hasNextBatch, let next = try await playlistPage.nextBatch() else { break }
                    playlistPage = next
                }
                invoke.resolve(["songs": songs, "playlists": playlists])
            } catch { invoke.reject(musicErrorMessage(error)) }
        }
    }

    @objc func load(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(LoadArgs.self)
        Task { @MainActor in
            do {
                let id = MusicItemID(args.song)
                var song: Song?
                do {
                    if args.library {
                        var request = MusicLibraryRequest<Song>()
                        request.filter(matching: \.id, equalTo: id)
                        song = try await request.response().items.first
                    } else {
                        let request = MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: id)
                        song = try await request.response().items.first
                    }
                } catch let error where isOffline(error) && args.title != nil {
                    song = nil
                }
                // Without a network, play the downloaded copy of a catalog or cloud-library song.
                if song == nil, let title = args.title {
                    var request = MusicLibraryRequest<Song>()
                    request.includeOnlyDownloadedContent = true
                    request.filter(text: title)
                    let artist = args.artist?.lowercased()
                    song = try await request.response().items.first {
                        $0.title.lowercased() == title.lowercased() && (artist == nil || $0.artistName.lowercased() == artist)
                    }
                }
                guard let song else { invoke.reject("Song unavailable in this storefront or not downloaded."); return }
                started = false
                resetEndDetection()
                duration = song.duration ?? 0
                player.queue = [song]
                invoke.resolve(["duration":duration])
            } catch { invoke.reject(musicErrorMessage(error)) }
        }
    }

    @objc func play(_ invoke: Invoke) {
        Task { @MainActor in
            do {
                let audio = AVAudioSession.sharedInstance()
                try audio.setCategory(.playback)
                try audio.setActive(true)
                ownsAudioSession = true
                resetEndDetection()
                try await player.play()
                started = true
                invoke.resolve()
            } catch {
                if ownsAudioSession {
                    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                    ownsAudioSession = false
                }
                invoke.reject(musicErrorMessage(error))
            }
        }
    }

    @objc func pause(_ invoke: Invoke) {
        Task { @MainActor in
            player.pause()
            invoke.resolve()
        }
    }

    @objc func seek(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(SeekArgs.self)
        Task { @MainActor in
            player.playbackTime = max(0, args.seconds)
            resetEndDetection()
            invoke.resolve()
        }
    }

    @MainActor private func resetEndDetection() {
        finished = false
        wasPlaying = false
        lastPlayingTime = 0
        lastPlayingAt = .distantPast
    }

    @objc func snapshot(_ invoke: Invoke) {
        Task { @MainActor in
            let status = player.state.playbackStatus
            let time = player.playbackTime
            if status == .playing {
                wasPlaying = true
                lastPlayingTime = time
                lastPlayingAt = Date()
            } else if started && !finished {
                if status == .stopped {
                    finished = true
                } else if wasPlaying {
                    // First sample after playback halted: it ran to the end if the player rewound and
                    // the song would have reached its end since the last sample (covers time in background).
                    let projected = lastPlayingTime + Date().timeIntervalSince(lastPlayingAt)
                    let rewound = time < 1 && time < lastPlayingTime - 3
                    finished = duration > 0 && rewound && projected >= duration - 3
                }
                wasPlaying = false
            }
            let state = finished ? "ended" : status == .playing ? "playing" : "paused"
            invoke.resolve(["state": state, "time": time.isFinite ? time : 0, "duration": duration])
        }
    }
}

@_cdecl("init_plugin_apple_music")
public func initPlugin() -> Plugin { AppleMusicPlugin() }
